import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { extractLastFrame, getVideoDuration } from './ffmpeg.js';
import { adaptPromptForRetry, sanitizePromptLevel1 } from './promptSanitizer.js';
import { loadSelectors, saveSelectors, suggestSelectorsFromInspection } from './selectors.js';

const SLEEP = (ms) => new Promise((r) => setTimeout(r, ms));
const CHROME_DEBUG_PORT = Number(process.env.CHROME_DEBUG_PORT || 9222);
const CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
];

async function findChromeExecutable() {
  for (const p of CHROME_PATHS) {
    if (!p) continue;
    try {
      await fs.access(p);
      return p;
    } catch {
      // try next
    }
  }
  throw new Error('Google Chrome tidak ditemukan di folder instalasi standar Windows.');
}

async function isCdpReady(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

export function slugify(text) {
  return String(text || 'scene')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_-]+/g, '_')
    .slice(0, 42) || 'scene';
}

export function buildSceneFilename(index, title) {
  const num = String(index + 1).padStart(2, '0');
  return `${num}_${slugify(title)}.mp4`;
}

export class FlowRunner extends EventEmitter {
  constructor({ rootDir, dataDir, outputDir }) {
    super();
    this.rootDir = rootDir;
    this.dataDir = dataDir;
    this.outputDir = outputDir;
    this.downloadsDir = path.join(os.homedir(), 'Downloads');
    this.profileDir = path.join(rootDir, 'chrome-profile');
    this.browser = null;
    this.context = null;
    this.page = null;

    this.state = {
      browserOpen: false,
      currentUrl: null,
      running: false,
      paused: false,
      stopRequested: false,
      skipCurrentRequested: false,
      promptFailurePaused: false,
      pauseReason: null,
      currentSceneId: null,
      currentSceneIndex: -1,
      totalScenes: 0,
      completedScenes: 0,
      sceneStatuses: {}, // sceneId -> { status, filePath, framePath, duration, error, updatedAt }
    };
    this.loadProjectFn = null;
  }

  log(level, message, extra = {}) {
    const entry = {
      time: new Date().toISOString(),
      level,
      message,
      ...extra,
    };
    this.emit('log', entry);
    return entry;
  }

  emitState() {
    this.emit('state', { ...this.state });
  }

  setSceneStatus(sceneId, patch) {
    const prev = this.state.sceneStatuses[sceneId] || {};
    this.state.sceneStatuses[sceneId] = {
      ...prev,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.emitState();
  }

  async ensureBrowserPage(openIfClosed = false, initialUrl = 'https://flow.google.com') {
    if (this.context) {
      try {
        const pages = this.context.pages().filter((p) => !p.isClosed());
        if (pages.length > 0) {
          // Prefer an active Flow project tab (/project/) over landing/about tabs
          const flowTab =
            pages.find((p) => /flow\.google\.com.*\/project\//i.test(p.url())) ||
            pages.find((p) => /flow\.google\.com|labs\.google/i.test(p.url())) ||
            pages[pages.length - 1];
          this.page = flowTab;
          this.state.browserOpen = true;
          this.state.currentUrl = flowTab.url();
          this.emitState();
          return flowTab;
        }
      } catch {
        this.browser = null;
        this.context = null;
        this.page = null;
      }
    }

    // Try connecting if Chrome CDP is already running on port 9222
    let cdpReady = await isCdpReady(CHROME_DEBUG_PORT);

    if (!cdpReady && !openIfClosed) {
      throw new Error('Browser Chrome belum terbuka. Klik "1. Buka Chrome ke Google Flow" terlebih dahulu.');
    }

    if (!cdpReady) {
      await fs.mkdir(this.profileDir, { recursive: true });
      const chromeExe = await findChromeExecutable();
      this.log('info', `Membuka jendela Google Chrome baru (profil lokal tersimpan, port debug ${CHROME_DEBUG_PORT})...`);

      const chromeArgs = [
        `--remote-debugging-port=${CHROME_DEBUG_PORT}`,
        `--user-data-dir=${this.profileDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--new-window',
        '--window-size=1360,860',
        initialUrl,
      ];

      const child = spawn(chromeExe, chromeArgs, {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      });
      child.unref();

      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        if (await isCdpReady(CHROME_DEBUG_PORT)) {
          cdpReady = true;
          break;
        }
        await SLEEP(400);
      }
      if (!cdpReady) {
        throw new Error(
          `Chrome diluncurkan tetapi belum merespons di port ${CHROME_DEBUG_PORT}. Tutup Chrome profil studio yang menggantung lalu coba lagi.`
        );
      }
    }

    this.browser = await chromium.connectOverCDP(`http://127.0.0.1:${CHROME_DEBUG_PORT}`);
    this.browser.on('disconnected', () => {
      this.browser = null;
      this.context = null;
      this.page = null;
      this.state.browserOpen = false;
      this.state.currentUrl = null;
      if (this.state.running) {
        this.state.paused = true;
        this.state.pauseReason = 'Jendela Chrome ditutup oleh pengguna.';
      }
      this.log('warn', 'Koneksi ke jendela Chrome terputus / Chrome ditutup.');
      this.emitState();
    });

    const contexts = this.browser.contexts();
    this.context = contexts[0] || (await this.browser.newContext({ acceptDownloads: true }));
    const pages = this.context.pages().filter((p) => !p.isClosed());
    this.page =
      pages.find((p) => /flow\.google\.com.*\/project\//i.test(p.url())) ||
      pages.find((p) => /flow\.google\.com|labs\.google/i.test(p.url())) ||
      pages[0] ||
      (await this.context.newPage());

    this.state.browserOpen = true;
    this.state.currentUrl = this.page.url();
    this.emitState();
    return this.page;
  }

  async openGoogleFlow(targetUrl = 'https://flow.google.com') {
    const page = await this.ensureBrowserPage(true, targetUrl);
    await page.bringToFront();
    const cur = page.url();
    if (!cur || cur === 'about:blank' || !/flow\.google\.com/i.test(cur)) {
      this.log('info', `Membuka ${targetUrl} ...`);
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
    }
    this.state.currentUrl = page.url();
    this.emitState();
    this.log('success', `Chrome terbuka & terhubung di ${page.url()}. Silakan login manual lalu buka/buat 1 proyek Google Flow.`);
    return { url: page.url() };
  }

  /**
   * Read-only inspection of the live Google Flow workspace DOM (0 credits spent).
   */
  async inspectWorkspace() {
    const page = await this.ensureBrowserPage(false);
    await page.bringToFront();
    const url = page.url();
    const title = await page.title();
    this.state.currentUrl = url;

    this.log('info', `Memindai elemen UI aktif di: ${url} (read-only, tanpa klik Generate)...`);

    const screenshotPath = path.join(this.dataDir, 'last-inspect.png');
    await fs.mkdir(this.dataDir, { recursive: true });
    await page.screenshot({ path: screenshotPath, fullPage: false });

    const elements = await page.evaluate(() => {
      const results = [];
      const selectorQuery = [
        'textarea',
        '[contenteditable="true"]',
        'input[type="file"]',
        'input[type="text"]',
        'button',
        '[role="button"]',
        '[role="combobox"]',
        '[role="listbox"]',
        '[role="tab"]',
        'video',
      ].join(',');

      const nodes = Array.from(document.querySelectorAll(selectorQuery));
      const cssEscape = (s) => String(s).replace(/["\\]/g, '\\$&');

      for (const el of nodes) {
        const rect = el.getBoundingClientRect();
        const isFile = el.tagName.toLowerCase() === 'input' && el.getAttribute('type') === 'file';
        if (!isFile && (rect.width === 0 || rect.height === 0)) continue;

        const tag = el.tagName.toLowerCase();
        const role = el.getAttribute('role') || '';
        const ariaLabel = el.getAttribute('aria-label') || '';
        const placeholder = el.getAttribute('placeholder') || '';
        const testId = el.getAttribute('data-testid') || '';
        const id = el.id || '';
        const type = el.getAttribute('type') || '';
        const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 100);
        const contentEditable = el.getAttribute('contenteditable') === 'true';

        let bestSelector = '';
        if (testId) bestSelector = `[data-testid="${cssEscape(testId)}"]`;
        else if (ariaLabel) bestSelector = `${tag}[aria-label="${cssEscape(ariaLabel)}"]`;
        else if (placeholder) bestSelector = `${tag}[placeholder="${cssEscape(placeholder)}"]`;
        else if (id && !/^\d/.test(id)) bestSelector = `#${cssEscape(id)}`;
        else if (isFile) bestSelector = 'input[type="file"]';
        else if (text && text.length <= 36 && (tag === 'button' || role === 'button')) {
          bestSelector = `${tag}:has-text("${cssEscape(text)}")`;
        } else if (contentEditable) {
          bestSelector = '[contenteditable="true"]';
        } else {
          bestSelector = tag;
        }

        results.push({
          tag,
          role,
          type,
          id,
          testId,
          ariaLabel,
          placeholder,
          text,
          contentEditable,
          bestSelector,
          rect: {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
          },
        });
      }
      return results;
    });

    const inspection = {
      inspectedAt: new Date().toISOString(),
      url,
      title,
      totalElements: elements.length,
      elements,
      screenshotUrl: `/api/inspect-screenshot?t=${Date.now()}`,
    };

    await fs.writeFile(
      path.join(this.dataDir, 'dom-inspection.json'),
      JSON.stringify(inspection, null, 2),
      'utf8'
    );

    const currentSelectors = await loadSelectors(this.dataDir);
    const suggested = suggestSelectorsFromInspection(inspection, currentSelectors);
    const saved = await saveSelectors(this.dataDir, suggested);

    this.log('success', `Pemindaian selesai: ditemukan ${elements.length} elemen interaktif & selector otomatis diperbarui.`);
    this.emitState();
    return { inspection, selectors: saved };
  }

  async findFirstVisible(page, selectorList, timeoutMs = 4000) {
    const deadline = Date.now() + timeoutMs;
    const list = Array.isArray(selectorList) ? selectorList : [selectorList];
    while (Date.now() < deadline) {
      for (const sel of list) {
        if (!sel) continue;
        try {
          const loc = page.locator(sel).first();
          if (await loc.isVisible({ timeout: 250 })) {
            return { locator: loc, selector: sel };
          }
        } catch {
          // continue trying next candidate
        }
      }
      await SLEEP(250);
    }
    return null;
  }

  async checkHumanGate(page) {
    const url = page.url();
    if (/accounts\.google\.com|signin|challenge/i.test(url)) {
      return 'Halaman berpindah ke Login Google. Silakan selesaikan login di jendela Chrome lalu klik "Lanjutkan".';
    }
    try {
      const bodyText = await page.evaluate(() => (document.body?.innerText || '').slice(0, 2000).toLowerCase());
      if (
        bodyText.includes('verify you are human') ||
        bodyText.includes('unusual traffic') ||
        bodyText.includes("i'm not a robot")
      ) {
        return 'Terdeteksi verifikasi keamanan / CAPTCHA. Silakan selesaikan manual di jendela Chrome lalu klik "Lanjutkan".';
      }
    } catch {
      // ignore evaluation errors during navigation
    }
    return null;
  }

  async waitIfPaused() {
    while (this.state.paused && !this.state.stopRequested) {
      await SLEEP(400);
    }
    if (this.state.stopRequested) {
      throw new Error('BATCH_STOPPED');
    }
  }

  pause(reason = 'Dijeda oleh sutradara.', isPromptFailure = false) {
    this.state.paused = true;
    this.state.promptFailurePaused = Boolean(isPromptFailure);
    this.state.pauseReason = reason;
    this.log('warn', `⏸️ ${reason}`);
    this.emitState();
  }

  resume() {
    this.state.paused = false;
    this.state.promptFailurePaused = false;
    this.state.pauseReason = null;
    this.log('info', '▶️ Melanjutkan proses batch render...');
    this.emitState();
  }

  skipCurrent() {
    this.state.skipCurrentRequested = true;
    this.state.paused = false;
    this.state.promptFailurePaused = false;
    this.state.pauseReason = null;
    this.log('warn', '⏭️ Melewati scene saat ini atas perintah sutradara & lanjut ke scene berikutnya...');
    this.emitState();
  }

  stop() {
    this.state.stopRequested = true;
    this.state.paused = false;
    this.log('warn', '⏹️ Permintaan berhenti diterima. Menghentikan antrean dengan aman...');
    this.emitState();
  }

  async snapshotVideoUrls(page) {
    return page.evaluate(() => {
      const urls = new Set();
      document.querySelectorAll('video').forEach((v) => {
        if (v.currentSrc) urls.add(v.currentSrc);
        if (v.src) urls.add(v.src);
        v.querySelectorAll('source').forEach((s) => {
          if (s.src) urls.add(s.src);
        });
      });
      return Array.from(urls);
    });
  }

  async findSettingsPopover(page, selectors) {
    // Prefer the topmost visible overlay popover that contains Video/Image, x1/x2, Length/Durasi, or Ingredients/Bahan
    const candidates = selectors.settingsPopover || [
      '.cdk-overlay-pane',
      '[role="dialog"]',
      '[role="menu"]',
      '[data-radix-popper-content-wrapper]',
    ];
    for (const sel of candidates) {
      const list = page.locator(sel);
      const count = await list.count().catch(() => 0);
      for (let i = count - 1; i >= 0; i--) {
        const loc = list.nth(i);
        if (!(await loc.isVisible({ timeout: 250 }).catch(() => false))) continue;
        const txt = (await loc.innerText().catch(() => '')).toLowerCase();
        if (
          txt.includes('video') ||
          txt.includes('x1') ||
          txt.includes('length') ||
          txt.includes('durasi') ||
          txt.includes('panjang') ||
          txt.includes('ingredients') ||
          txt.includes('bahan') ||
          txt.includes('frames') ||
          txt.includes('bingkai')
        ) {
          return loc;
        }
      }
    }
    return page;
  }

  /**
   * Clicks a segmented toggle / option button inside a container, tolerant of
   * Material Symbol icon ligature text (e.g. "videocam Video" or "crop_16_9 16:9").
   */
  async clickOptionByPattern(scope, regex, labelForLog) {
    const clickable = scope.locator('button, [role="tab"], [role="radio"], [role="option"], [role="menuitem"]');
    const count = await clickable.count().catch(() => 0);

    let bestIdx = -1;
    let bestLen = Infinity;
    for (let i = 0; i < count; i++) {
      const el = clickable.nth(i);
      if (!(await el.isVisible({ timeout: 150 }).catch(() => false))) continue;
      const rawText = (await el.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      const aria = (await el.getAttribute('aria-label').catch(() => '')) || '';
      const combined = `${rawText} ${aria}`.trim();
      if (regex.test(combined) && combined.length < bestLen) {
        bestLen = combined.length;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      await clickable.nth(bestIdx).click();
      await SLEEP(260);
      return true;
    }

    this.log('warn', `Opsi "${labelForLog}" tidak ditemukan di panel Settings Flow.`);
    return false;
  }

  async setLengthSlider(page, popover, targetSec) {
    const sec = Math.min(15, Math.max(4, Number(targetSec) || 15));
    const rangeInput = popover.locator('input[type="range"]').first();
    const roleSlider = popover.locator('[role="slider"]').first();

    const readCurrentSec = async () => {
      const txt = await popover.innerText().catch(() => '');
      const m = txt.match(/(\d+)\s*(?:sec|dtk|detik|s)\b/i);
      return m ? Number(m[1]) : null;
    };

    const currentBefore = await readCurrentSec();
    if (currentBefore === sec) {
      return true;
    }

    // Approach 1: native <input type="range"> (Angular mat-slider / standard HTML)
    if ((await rangeInput.count().catch(() => 0)) > 0) {
      const info = await rangeInput.evaluate((el, target) => {
        const min = Number(el.min || 4);
        const max = Number(el.max || 15);
        const clamped = Math.min(max, Math.max(min, target));
        const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        if (proto?.set) proto.set.call(el, String(clamped));
        else el.value = String(clamped);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { min, max, clamped, val: el.value };
      }, sec).catch(() => null);

      await SLEEP(250);
      if ((await readCurrentSec()) === sec) return true;

      // Fallback: focus input and use keyboard End / Arrow keys
      try {
        await rangeInput.focus();
        if (info && sec >= info.max) {
          await page.keyboard.press('End');
        } else {
          let cur = await readCurrentSec();
          for (let tries = 0; tries < 20 && cur !== null && cur !== sec; tries++) {
            await page.keyboard.press(cur < sec ? 'ArrowRight' : 'ArrowLeft');
            await SLEEP(80);
            cur = await readCurrentSec();
          }
        }
        await SLEEP(200);
        if ((await readCurrentSec()) === sec) return true;
      } catch {
        // continue to mouse fallback
      }
    }

    // Approach 2: ARIA [role="slider"] or track click fallback
    const sliderTarget = (await roleSlider.count().catch(() => 0)) > 0 ? roleSlider : rangeInput;
    if ((await sliderTarget.count().catch(() => 0)) > 0) {
      try {
        const box = await sliderTarget.boundingBox();
        if (box && box.width > 10) {
          const minAttr = Number((await sliderTarget.getAttribute('aria-valuemin').catch(() => null)) ?? 5);
          const maxAttr = Number((await sliderTarget.getAttribute('aria-valuemax').catch(() => null)) ?? 15);
          const ratio = maxAttr > minAttr ? Math.min(1, Math.max(0, (sec - minAttr) / (maxAttr - minAttr))) : 1;
          const clickX = box.x + Math.max(2, Math.min(box.width - 2, box.width * ratio));
          const clickY = box.y + box.height / 2;
          await page.mouse.click(clickX, clickY);
          await SLEEP(220);

          let cur = await readCurrentSec();
          if (cur !== sec) {
            await sliderTarget.focus().catch(() => {});
            for (let tries = 0; tries < 20 && cur !== null && cur !== sec; tries++) {
              await page.keyboard.press(cur < sec ? 'ArrowRight' : 'ArrowLeft');
              await SLEEP(80);
              cur = await readCurrentSec();
            }
          }
          if ((await readCurrentSec()) === sec) return true;
        }
      } catch (err) {
        this.log('warn', `Gagal menggeser slider Length: ${err.message}`);
      }
    }

    const afterSec = await readCurrentSec();
    this.log('warn', `Length slider saat ini ${afterSec ?? '?'} Sec (target ${sec} Sec).`);
    return afterSec === sec;
  }

  async ensureFlowAgentOff(page, selectors) {
    const toggle = await this.findFirstVisible(page, selectors.flowAgentToggle || ['button[aria-label="Flow Agent"]'], 1200);
    if (!toggle) return;
    const info = await toggle.locator.evaluate((el) => ({
      text: (el.innerText || '').trim().toLowerCase(),
      pressed: el.getAttribute('aria-pressed'),
      checked: el.getAttribute('aria-checked'),
    })).catch(() => ({ text: '', pressed: null, checked: null }));

    const isOn = info.pressed === 'true' || info.checked === 'true' || (info.text && !info.text.includes('off') && info.text.includes('spark'));
    if (isOn) {
      await toggle.locator.click();
      await SLEEP(250);
      this.log('info', 'Flow Agent dimatikan (OFF) agar langsung render video.');
    }
  }

  /**
   * Automates the Google Flow pre-generate Settings popover:
   * Media (Video) -> Mode (Ingredients / Frames) -> Aspect Ratio (16:9 / 9:16)
   * -> Model (Omni 1.2 Flash) -> Resolution (720p / 360p) -> Length (15 Sec) -> Count (x1).
   */
  async configureFlowSettings(page, selectors, flowSetup = {}) {
    const setup = {
      mediaType: flowSetup.mediaType || 'Video',
      mode: flowSetup.mode || 'Ingredients', // 'Ingredients' | 'Frames'
      aspectRatio: flowSetup.aspectRatio || '16:9',
      model: flowSetup.model || 'Omni 1.2 Flash',
      resolution: flowSetup.resolution || '720p',
      lengthSec: Number(flowSetup.lengthSec) || 15,
      outputCount: flowSetup.outputCount || 'x1',
    };

    this.log(
      'info',
      `🎛️ Menerapkan setup Google Flow: ${setup.mediaType} • ${setup.mode} • ${setup.aspectRatio} • ${setup.model} • ${setup.resolution} • ${setup.lengthSec}s • ${setup.outputCount}`
    );

    await this.ensureFlowAgentOff(page, selectors);

    const settingsBtn = await this.findFirstVisible(page, selectors.settingsButton, 4000);
    if (!settingsBtn) {
      throw new Error('Tombol "Settings trigger" Google Flow tidak ditemukan. Pastikan proyek Google Flow terbuka.');
    }

    await settingsBtn.locator.click();
    await SLEEP(450);

    const popover = await this.findSettingsPopover(page, selectors);

    // 1. Media Type: Video (or Image / Gambar)
    const mediaRx =
      setup.mediaType.toLowerCase() === 'image'
        ? /\b(image|gambar)\b/i
        : new RegExp(`\\b${setup.mediaType}\\b`, 'i');
    await this.clickOptionByPattern(popover, mediaRx, setup.mediaType);
    await SLEEP(300);

    // 2. Mode: Ingredients/Bahan or Frames/Bingkai
    if (setup.mediaType.toLowerCase() === 'video') {
      const modeRx =
        setup.mode.toLowerCase() === 'frames'
          ? /\b(frames?|bingkai)\b/i
          : /\b(ingredients?|bahan|elemen)\b/i;
      await this.clickOptionByPattern(popover, modeRx, setup.mode);
      await SLEEP(250);
    }

    // 3. Aspect Ratio: 16:9 or 9:16
    await this.clickOptionByPattern(
      popover,
      new RegExp(setup.aspectRatio.replace(':', '\\:'), 'i'),
      setup.aspectRatio
    );

    // 4. Model Dropdown (e.g., Omni 1.2 Flash)
    if (setup.model) {
      const modelDrop = popover.locator('button, [role="combobox"], mat-select').filter({
        hasText: /(omni|veo|nano|flash|pro|fast|quality)/i,
      }).first();

      if (await modelDrop.isVisible({ timeout: 1200 }).catch(() => false)) {
        const curModel = (await modelDrop.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        if (!curModel.toLowerCase().includes(setup.model.toLowerCase())) {
          await modelDrop.click();
          await SLEEP(350);
          const escaped = setup.model.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const picked = await this.clickOptionByPattern(page, new RegExp(escaped, 'i'), setup.model);
          if (!picked) {
            await page.keyboard.press('Escape');
          }
          await SLEEP(300);
        }
      }
    }

    // 5. Resolution: 720p or 360p
    if (setup.mediaType.toLowerCase() === 'video' && setup.resolution) {
      await this.clickOptionByPattern(
        popover,
        new RegExp(`\\b${setup.resolution}\\b`, 'i'),
        setup.resolution
      );
    }

    // 6. Length Slider: 15 Sec (or target seconds)
    if (setup.mediaType.toLowerCase() === 'video' && setup.lengthSec) {
      await this.setLengthSlider(page, popover, setup.lengthSec);
    }

    // 7. Output Count: x1 / x2 / x3 / x4
    const countLabel = String(setup.outputCount).startsWith('x') ? setup.outputCount : `x${setup.outputCount}`;
    await this.clickOptionByPattern(
      popover,
      new RegExp(`\\b${countLabel}\\b`, 'i'),
      countLabel
    );

    // Close settings popover cleanly
    await SLEEP(250);
    await page.keyboard.press('Escape');
    await SLEEP(350);

    // Read updated pill summary to confirm
    const summaryText = (await settingsBtn.locator.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    this.log('success', `✅ Setup Google Flow aktif: "${summaryText || `${setup.mediaType} · ${setup.resolution} · ${setup.lengthSec}s · ${countLabel}`}"`);
    return { summary: summaryText, setup };
  }

  async applySetupOnly(flowSetup = {}) {
    const page = await this.ensureBrowserPage(false);
    await page.bringToFront();
    const selectors = await loadSelectors(this.dataDir);
    return this.configureFlowSettings(page, selectors, flowSetup);
  }

  async getPromptBoxThumbnails(page) {
    return page
      .evaluate(() => {
        const promptEl =
          document.querySelector('div[aria-label="Apa yang ingin Anda buat?"]') ||
          document.querySelector('div[aria-label="What do you want to create?"]') ||
          document.querySelector('[contenteditable="true"][role="textbox"]') ||
          document.querySelector('textarea');
        if (!promptEl) return { count: 0, thumbs: [], closeBtn: null };

        // Walk up to the prompt bar container (usually ~320-900px wide, <260px tall at bottom of screen)
        let box = promptEl;
        for (let i = 0; i < 6 && box.parentElement; i++) {
          const r = box.parentElement.getBoundingClientRect();
          if (r.width >= 380 && r.height <= 280 && r.top > window.innerHeight * 0.45) {
            box = box.parentElement;
          } else if (i >= 2) {
            break;
          } else {
            box = box.parentElement;
          }
        }

        const boxRect = box.getBoundingClientRect();
        const imgs = Array.from(box.querySelectorAll('img')).filter((img) => {
          const r = img.getBoundingClientRect();
          return (
            r.width >= 24 &&
            r.height >= 24 &&
            r.width <= 160 &&
            r.height <= 160 &&
            img.complete &&
            img.naturalWidth > 0 &&
            !(img.src || '').startsWith('data:image/svg')
          );
        });

        let closeBtn = null;
        const btns = Array.from(box.querySelectorAll('button, [role="button"]'));
        for (const b of btns) {
          const r = b.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const txt = (b.innerText || '').trim().toLowerCase();
          const aria = (b.getAttribute('aria-label') || '').toLowerCase();
          if (txt === 'close' || txt === '✕' || txt === '×' || aria.includes('remove') || aria.includes('clear')) {
            closeBtn = { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
            break;
          }
        }

        return {
          count: imgs.length,
          thumbs: imgs.map((i) => ({ src: (i.currentSrc || i.src || '').slice(0, 80), w: Math.round(i.getBoundingClientRect().width) })),
          closeBtn,
          boxTop: Math.round(boxRect.top),
        };
      })
      .catch(() => ({ count: 0, thumbs: [], closeBtn: null }));
  }

  async clearPromptAttachments(page) {
    for (let i = 0; i < 3; i++) {
      const info = await this.getPromptBoxThumbnails(page);
      if (info.count === 0) return true;
      if (info.closeBtn) {
        await page.mouse.click(info.closeBtn.x, info.closeBtn.y);
        await SLEEP(350);
      } else {
        break;
      }
    }
    return false;
  }

  /**
   * 4-step Estafet Start Frame upload for Google Flow (Frames mode):
   * 1. Ensure Frames mode -> click "Start" slot in prompt box -> opens "Select a frame image" dialog
   * 2. Click "Upload media" -> supply framePngPath via filechooser
   * 3. Wait until upload spinner finishes, preview <img> loads, and "Add to prompt" becomes enabled
   * 4. Click "Add to prompt" and verify the reference thumbnail appears inside the prompt box
   */
  async attachStartFrame(page, selectors, framePngPath) {
    this.log('info', `🖼️ Memulai upload Estafet Start Frame: ${path.basename(framePngPath)} ...`);

    // Clear any leftover thumbnail in prompt box first so the "Start" slot is fresh
    await this.clearPromptAttachments(page);

    const findStartSlotButton = async () => {
      return page.evaluate(() => {
        const nodes = Array.from(document.querySelectorAll('button, [role="button"], div'));
        const matches = [];
        for (const el of nodes) {
          if (el.closest('.cdk-overlay-pane, [role="dialog"], [role="menu"]')) continue;
          const r = el.getBoundingClientRect();
          if (r.top < window.innerHeight * 0.5 || r.width < 32 || r.height < 28 || r.width > 130 || r.height > 110) continue;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') continue;

          const txt = (el.innerText || '').replace(/\s+/g, ' ').trim().toLowerCase();
          const aria = (el.getAttribute('aria-label') || '').toLowerCase();
          if (el.getAttribute('type') === 'submit' || aria.includes('generation') || aria.includes('pembuatan')) continue;
          if (
            txt === 'start' ||
            txt === 'awal' ||
            txt === 'mulai' ||
            aria === 'start' ||
            aria.includes('start frame') ||
            aria.includes('first frame') ||
            aria.includes('bingkai awal')
          ) {
            matches.push({
              x: Math.round(r.left + r.width / 2),
              y: Math.round(r.top + r.height / 2),
              area: r.width * r.height,
              isBtn: el.tagName.toLowerCase() === 'button' || el.getAttribute('role') === 'button' ? 0 : 1,
            });
          }
        }
        if (matches.length === 0) return null;
        matches.sort((a, b) => a.isBtn - b.isBtn || a.area - b.area);
        return matches[0];
      });
    };

    // Step 1: Click "Start" button in prompt box
    let startSlot = await findStartSlotButton();
    if (!startSlot) {
      this.log('info', 'Slot "Start" belum terlihat, memastikan mode Frames aktif...');
      await this.configureFlowSettings(page, selectors, { mode: 'Frames', mediaType: 'Video' });
      await SLEEP(400);
      startSlot = await findStartSlotButton();
    }

    if (!startSlot) {
      this.log('warn', 'Tombol "Start" di mode Frames tidak ditemukan otomatis.');
      this.pause(`Silakan klik tombol "Start" dan unggah manual ${framePngPath}, lalu klik Lanjutkan.`);
      await this.waitIfPaused();
      return false;
    }

    await page.mouse.click(startSlot.x, startSlot.y);
    await SLEEP(550);

    // Wait for "Select a frame image" dialog / "Upload media" button
    const findUploadMediaControl = async () => {
      return page.evaluate(() => {
        const nodes = Array.from(document.querySelectorAll('button, [role="button"], label, span, div'));
        const matches = [];
        for (const el of nodes) {
          const r = el.getBoundingClientRect();
          if (r.width < 40 || r.height < 18 || r.width > 340 || r.height > 80) continue;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          const txt = (el.innerText || '').replace(/\s+/g, ' ').trim();
          if (/^(upload|unggah)(\s*media)?$/i.test(txt) || (/(upload|unggah)\s*media/i.test(txt) && txt.length <= 32)) {
            const target = el.closest('button, [role="button"], label') || el;
            const tr = target.getBoundingClientRect();
            matches.push({
              x: Math.round(tr.left + tr.width / 2),
              y: Math.round(tr.top + tr.height / 2),
              area: tr.width * tr.height,
              tag: target.tagName.toLowerCase(),
            });
          }
        }
        if (matches.length === 0) return null;
        matches.sort((a, b) => a.area - b.area);
        return matches[0];
      });
    };

    let uploadBtn = null;
    for (let i = 0; i < 12; i++) {
      uploadBtn = await findUploadMediaControl();
      if (uploadBtn) break;
      await SLEEP(300);
    }

    if (!uploadBtn) {
      throw new Error('Dialog "Select a frame image" atau tombol "Upload media" tidak muncul setelah klik Start.');
    }

    // Step 2: Click "Upload media" and feed framePngPath to OS file chooser
    this.log('info', `Mengklik "Upload media" dan memilih file ${path.basename(framePngPath)}...`);
    let uploadedViaChooser = false;
    try {
      const [chooser] = await Promise.all([
        page.waitForEvent('filechooser', { timeout: 9000 }),
        page.mouse.click(uploadBtn.x, uploadBtn.y),
      ]);
      await chooser.setFiles(framePngPath);
      uploadedViaChooser = true;
    } catch (err) {
      // Fallback: check hidden <input type="file"> inside dialog
      for (const sel of selectors.startFrameFileInput || ['input[type="file"]']) {
        const fileInput = page.locator(sel).last();
        if ((await fileInput.count()) > 0) {
          await fileInput.setInputFiles(framePngPath);
          uploadedViaChooser = true;
          break;
        }
      }
      if (!uploadedViaChooser) {
        throw new Error(`Gagal memilih file frame via "Upload media": ${err.message}`);
      }
    }

    // Step 3: Wait for upload loading indicator to finish & "Add to prompt" button to become enabled
    this.log('info', '⏳ Menunggu proses upload frame selesai (loading indicator hilang & tombol Add to prompt aktif)...');
    await SLEEP(900);

    const inspectUploadModalState = async () => {
      return page.evaluate(() => {
        // Find "Add to prompt" button
        const btns = Array.from(document.querySelectorAll('button, [role="button"]'));
        let addBtnEl = null;
        let addBtn = null;
        for (const b of btns) {
          const r = b.getBoundingClientRect();
          if (r.width < 60 || r.height < 24) continue;
          const style = window.getComputedStyle(b);
          if (style.display === 'none' || style.visibility === 'hidden') continue;
          const txt = (b.innerText || '').replace(/\s+/g, ' ').trim();
          if (/^(add\s+to\s+prompt|tambahkan\s+ke\s+(prompt|perintah))$/i.test(txt)) {
            const isDisabled =
              Boolean(b.disabled) ||
              b.getAttribute('aria-disabled') === 'true' ||
              b.classList.contains('disabled') ||
              style.pointerEvents === 'none' ||
              Number(style.opacity) < 0.65;
            addBtnEl = b;
            addBtn = {
              x: Math.round(r.left + r.width / 2),
              y: Math.round(r.top + r.height / 2),
              disabled: isDisabled,
              bg: style.backgroundColor,
            };
            break;
          }
        }

        // Scope strictly to the "Select a frame image" modal container (walk up from addBtnEl)
        let modalRoot =
          document.querySelector('[role="dialog"]') ||
          document.querySelector('.cdk-overlay-pane');
        if (!modalRoot && addBtnEl) {
          let cur = addBtnEl;
          for (let i = 0; i < 8 && cur && cur.parentElement; i++) {
            cur = cur.parentElement;
            const r = cur.getBoundingClientRect();
            if (r.width >= 520 && r.height >= 340 && r.width <= window.innerWidth * 0.96) {
              modalRoot = cur;
            }
          }
        }

        if (!modalRoot) {
          return { modalOpen: false, addBtn: null, hasProgress: false, previewCount: 0 };
        }

        // Check active loading spinners/progressbars strictly inside modalRoot
        const hasProgress = Array.from(
          modalRoot.querySelectorAll('[role="progressbar"], mat-progress-spinner, mat-spinner, .animate-spin, svg')
        ).some((el) => {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) return false;
          if (el.tagName.toLowerCase() === 'svg') {
            const cls = String(el.getAttribute('class') || '');
            const anim = window.getComputedStyle(el).animationName;
            return /spin|loader|progress|circle/i.test(cls) || (anim && anim !== 'none');
          }
          return true;
        });

        // Detect large right-hand preview <img> loaded strictly inside modalRoot
        const previewImgs = Array.from(modalRoot.querySelectorAll('img')).filter((img) => {
          const r = img.getBoundingClientRect();
          return (
            r.width >= 140 &&
            r.height >= 80 &&
            img.complete &&
            img.naturalWidth > 80 &&
            !(img.src || '').startsWith('data:image/svg')
          );
        });

        return {
          modalOpen: true,
          addBtn,
          hasProgress,
          previewCount: previewImgs.length,
        };
      });
    };

    let readyAddBtn = null;
    const uploadDeadline = Date.now() + 75000;
    while (Date.now() < uploadDeadline) {
      await this.waitIfPaused();
      const st = await inspectUploadModalState();
      if (st.addBtn && !st.addBtn.disabled && !st.hasProgress && st.previewCount > 0) {
        readyAddBtn = st.addBtn;
        break;
      }
      await SLEEP(500);
    }

    if (!readyAddBtn) {
      throw new Error('Timeout menunggu proses upload frame selesai / tombol "Add to prompt" aktif.');
    }

    await SLEEP(400);

    // Step 4: Click "Add to prompt" and verify reference thumbnail appears inside the prompt box
    this.log('info', 'Upload selesai! Mengklik "Add to prompt"...');
    await page.mouse.click(readyAddBtn.x, readyAddBtn.y);

    // Wait for modal to close and thumbnail to appear inside prompt box
    let verified = false;
    const verifyDeadline = Date.now() + 10000;
    while (Date.now() < verifyDeadline) {
      await SLEEP(400);
      const modalState = await inspectUploadModalState();
      const boxState = await this.getPromptBoxThumbnails(page);
      if (!modalState.modalOpen && boxState.count > 0) {
        verified = true;
        break;
      }
    }

    if (!verified) {
      throw new Error('Sudah klik "Add to prompt", tetapi gambar referensi belum tampil di kotak prompt.');
    }

    this.log('success', `✅ Estafet Start Frame (${path.basename(framePngPath)}) terpasang & terverifikasi di kotak prompt!`);
    return true;
  }

  async fillPrompt(page, selectors, promptText) {
    const found = await this.findFirstVisible(page, selectors.promptInput, 6000);
    if (!found) {
      throw new Error('Kolom input prompt tidak ditemukan. Jalankan "Pindai UI Google Flow" saat proyek terbuka.');
    }

    await found.locator.click();
    await SLEEP(200);
    // Select all & replace reliably for both <textarea> and contenteditable
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Backspace');
    await SLEEP(150);

    const tagName = await found.locator.evaluate((el) => el.tagName.toLowerCase());
    if (tagName === 'textarea' || tagName === 'input') {
      await found.locator.fill(promptText);
    } else {
      await page.keyboard.insertText(promptText);
    }
    await SLEEP(300);
    return found.selector;
  }

  /**
   * Snapshots rendered media cards in Google Flow's gallery, deduplicating <img> and <video>
   * inside the same tile and stripping signed query params so existing cards never false-trigger.
   */
  async snapshotGalleryCards(page) {
    return page.evaluate(() => {
      const rawItems = [];

      const findCardContainer = (el) => {
        let cur = el;
        for (let depth = 0; depth < 7 && cur && cur.parentElement; depth++) {
          const r = cur.getBoundingClientRect();
          if (r.width >= 150 && r.height >= 90 && r.width <= 950 && r.height <= 650) {
            const hasBtn = cur.querySelector('button, [role="button"]');
            if (hasBtn && depth >= 1) return cur;
          }
          cur = cur.parentElement;
        }
        return el.parentElement || el;
      };

      const normalizeKey = (u) => {
        if (!u) return '';
        try {
          const parsed = new URL(u, window.location.origin);
          return `${parsed.origin}${parsed.pathname}`;
        } catch {
          return String(u).split('?')[0];
        }
      };

      const mediaNodes = Array.from(document.querySelectorAll('img, video'));
      for (const el of mediaNodes) {
        const rect = el.getBoundingClientRect();
        if (rect.top < 64 || rect.width < 150 || rect.height < 85) continue;
        if (el.closest('.cdk-overlay-pane, [role="dialog"], [role="menu"]')) continue;
        // Exclude tiny attachment preview inside the bottom prompt box
        if (
          el.closest('[aria-label="What do you want to create?"], [aria-label="Apa yang ingin Anda buat?"]') ||
          (rect.width < 120 && rect.top > window.innerHeight - 180)
        ) {
          continue;
        }

        let rawSrc = '';
        let loaded = false;
        if (el.tagName.toLowerCase() === 'img') {
          rawSrc = el.currentSrc || el.src || '';
          loaded = Boolean(el.complete && el.naturalWidth >= 140 && rawSrc && !rawSrc.startsWith('data:image/svg'));
        } else {
          rawSrc = el.currentSrc || el.src || el.getAttribute('poster') || '';
          loaded = Boolean(rawSrc);
        }
        if (!loaded || !rawSrc) continue;

        const container = findCardContainer(el);
        const cRect = container.getBoundingClientRect();
        const containerText = (container.innerText || '').replace(/\s+/g, ' ').trim();
        const isGenerating =
          Boolean(container.querySelector('[role="progressbar"], mat-progress-bar, mat-spinner')) ||
          /\b\d{1,3}\s*%/.test(containerText) ||
          /\b(generating|queued|rendering|membuat|antrean|merender)\b/i.test(containerText);

        rawItems.push({
          key: normalizeKey(rawSrc),
          tag: el.tagName.toLowerCase(),
          title: containerText.slice(0, 80),
          isGenerating,
          rect: {
            x: Math.round(rect.x),
            y: Math.round(rect.y),
            width: Math.round(rect.width),
            height: Math.round(rect.height),
            cx: Math.round(rect.x + rect.width / 2),
            cy: Math.round(rect.y + rect.height / 2),
          },
          containerRect: {
            x: Math.round(cRect.x),
            y: Math.round(cRect.y),
            width: Math.round(cRect.width),
            height: Math.round(cRect.height),
          },
        });
      }

      // Deduplicate overlapping <img> and <video> belonging to the SAME gallery card tile
      const cards = [];
      for (const item of rawItems) {
        const duplicateTile = cards.find(
          (c) => Math.abs(c.rect.cx - item.rect.cx) < 70 && Math.abs(c.rect.cy - item.rect.cy) < 70
        );
        if (!duplicateTile) {
          cards.push(item);
        } else if (item.isGenerating) {
          duplicateTile.isGenerating = true;
        }
      }

      // Sort top-to-bottom, left-to-right so cards[0] is always the newest top-left card
      cards.sort((a, b) => (Math.abs(a.rect.y - b.rect.y) > 40 ? a.rect.y - b.rect.y : a.rect.x - b.rect.x));

      // Detect Google Flow "Failed — Sorry, this video failed to generate" cards + their Trash/Delete button
      const failedCards = [];
      const candidateBoxes = Array.from(document.querySelectorAll('div, article, section'));
      for (const box of candidateBoxes) {
        const r = box.getBoundingClientRect();
        if (r.top < 60 || r.width < 180 || r.height < 90 || r.width > 980 || r.height > 680) continue;
        const txt = (box.innerText || '').replace(/\s+/g, ' ').trim();
        if (!txt || txt.length > 420) continue;
        if (
          /failed to generate|gagal membuat|gagal menghasilkan/i.test(txt) ||
          /you will be refunded|dana anda akan dikembalikan|kredit.*dikembalikan/i.test(txt) ||
          (/^(failed|gagal)\b/i.test(txt) && /(refunded|dikembalikan)/i.test(txt))
        ) {
          // Avoid matching outer parent wrappers if an inner card already matched
          const overlapsExisting = failedCards.some(
            (fc) => Math.abs(fc.x - r.left) < 40 && Math.abs(fc.y - r.top) < 40
          );
          if (overlapsExisting) continue;

          // Locate the Trash/Delete button (rightmost icon button in the bottom-right corner of the Failed card)
          const btns = Array.from(box.querySelectorAll('button, [role="button"]')).filter((b) => {
            const br = b.getBoundingClientRect();
            return br.width > 0 && br.height > 0;
          });
          let deleteBtn = null;
          for (const b of btns) {
            const bTxt = (b.innerText || '').trim().toLowerCase();
            const bAria = (b.getAttribute('aria-label') || '').toLowerCase();
            if (bTxt.includes('delete') || bAria.includes('delete') || bAria.includes('trash') || bAria.includes('remove')) {
              const br = b.getBoundingClientRect();
              deleteBtn = { x: Math.round(br.left + br.width / 2), y: Math.round(br.top + br.height / 2) };
              break;
            }
          }
          if (!deleteBtn && btns.length >= 2) {
            // In Flow's Failed card ([↻] [↩] [🗑]), the rightmost bottom button is Delete
            btns.sort((a, b) => b.getBoundingClientRect().left - a.getBoundingClientRect().left);
            const br = btns[0].getBoundingClientRect();
            deleteBtn = { x: Math.round(br.left + br.width / 2), y: Math.round(br.top + br.height / 2) };
          }

          failedCards.push({
            x: Math.round(r.left),
            y: Math.round(r.top),
            width: Math.round(r.width),
            height: Math.round(r.height),
            text: txt.slice(0, 140),
            deleteBtn,
          });
        }
      }

      const mainText = (document.body?.innerText || '').slice(0, 6000);
      const pctMatch = mainText.match(/\b(\d{1,3})\s*%/);
      const hasProgressBar = Boolean(document.querySelector('[role="progressbar"], mat-progress-bar, mat-spinner'));
      const generatingPhrase = /\b(generating|in queue|queued|creating video|membuat video|dalam antrean|mengantre)\b/i.test(mainText);
      const anyCardGenerating = cards.some((c) => c.isGenerating);

      let fatalErrorText = null;
      const fatalPatterns = [
        /not enough credits/i,
        /out of credits/i,
        /kredit tidak cukup/i,
        /kehabisan kredit/i,
        /kredit habis/i,
      ];
      for (const rx of fatalPatterns) {
        if (rx.test(mainText)) {
          fatalErrorText = mainText.match(rx)?.[0] || 'Out of credits';
          break;
        }
      }

      const completedCards = cards.filter((c) => !c.isGenerating);

      return {
        cards,
        completedCards,
        completedCount: completedCards.length,
        failedCards,
        failedCount: failedCards.length,
        inProgress: hasProgressBar || generatingPhrase || Boolean(pctMatch) || anyCardGenerating,
        progressText: pctMatch ? `${pctMatch[1]}%` : generatingPhrase ? 'Generating...' : hasProgressBar ? 'Rendering...' : null,
        fatalErrorText,
      };
    });
  }

  async dismissFailedCards(page) {
    try {
      const snap = await this.snapshotGalleryCards(page);
      if (!snap.failedCards || snap.failedCards.length === 0) return 0;
      let removed = 0;
      for (const fc of snap.failedCards) {
        if (fc.deleteBtn) {
          await page.mouse.click(fc.deleteBtn.x, fc.deleteBtn.y);
          removed += 1;
          await SLEEP(450);
        }
      }
      if (removed > 0) {
        this.log('info', `🧹 Membersihkan ${removed} kartu "Failed" dari galeri Google Flow.`);
      }
      return removed;
    } catch {
      return 0;
    }
  }

  async snapshotDirFiles(dirPath, onlyPlaywrightSubdirs = false) {
    try {
      const entries = await fs.readdir(dirPath, { withFileTypes: true });
      const map = new Map();
      for (const ent of entries) {
        const full = path.join(dirPath, ent.name);
        if (ent.isDirectory()) {
          if (ent.name.startsWith('playwright-artifacts-')) {
            const sub = await fs.readdir(full).catch(() => []);
            for (const s of sub) {
              const sf = path.join(full, s);
              const st = await fs.stat(sf).catch(() => null);
              if (st?.isFile()) map.set(sf, { size: st.size, mtimeMs: st.mtimeMs });
            }
          }
        } else if (ent.isFile() && !onlyPlaywrightSubdirs) {
          const st = await fs.stat(full).catch(() => null);
          if (st) map.set(full, { size: st.size, mtimeMs: st.mtimeMs });
        }
      }
      return map;
    } catch {
      return new Map();
    }
  }

  async moveFileSafe(srcPath, destPath) {
    await fs.mkdir(path.dirname(destPath), { recursive: true });
    try {
      await fs.rename(srcPath, destPath);
    } catch {
      await fs.copyFile(srcPath, destPath);
      await fs.unlink(srcPath).catch(() => {});
    }
  }

  /**
   * Watches stagingDir, Playwright's %TEMP%/playwright-artifacts-* folders, AND Windows Downloads
   * for any newly completed >50KB video file (even UUID filenames without .mp4 extension!).
   */
  async waitForDownloadedVideoFile(watchDirs, beforeSnapshots, stopSignal, timeoutMs = 90000) {
    const deadline = Date.now() + timeoutMs;
    const partialExt = /\.(crdownload|tmp|part)$/i;

    while (Date.now() < deadline && !stopSignal.done) {
      await this.waitIfPaused();

      const candidates = [];
      let anyPartial = false;

      for (let i = 0; i < watchDirs.length; i++) {
        const { dir, onlyPlaywrightSubdirs } = watchDirs[i];
        const before = beforeSnapshots[i];
        const current = await this.snapshotDirFiles(dir, onlyPlaywrightSubdirs);
        for (const [fullPath, info] of current.entries()) {
          const base = path.basename(fullPath);
          if (partialExt.test(base)) {
            const prev = before.get(fullPath);
            if (!prev || info.mtimeMs > prev.mtimeMs) anyPartial = true;
            continue;
          }
          if (/\.(png|jpg|jpeg|json|txt|log|html|ini|db)$/i.test(base)) continue;

          const prev = before.get(fullPath);
          const isNew = !prev || info.mtimeMs > prev.mtimeMs + 300;
          if (isNew && info.size > 50_000) {
            candidates.push({ fullPath, name: base, size: info.size, mtimeMs: info.mtimeMs });
          }
        }
      }

      if (candidates.length > 0 && !anyPartial) {
        candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
        const newest = candidates[0];
        await SLEEP(800);
        const st2 = await fs.stat(newest.fullPath).catch(() => null);
        if (st2 && st2.size === newest.size && st2.size > 50_000) {
          return newest;
        }
      }

      await SLEEP(700);
    }
    return null;
  }

  async detectDownloadToast(page) {
    return page
      .evaluate(() => {
        const nodes = Array.from(document.querySelectorAll('div, span, p, [role="status"], [role="alert"], .mat-mdc-snack-bar-container, [data-sonner-toast]'));
        for (const el of nodes) {
          const r = el.getBoundingClientRect();
          if (r.width < 80 || r.height < 20 || r.top > 280 || r.left < window.innerWidth * 0.35) continue;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;
          const txt = (el.innerText || '').replace(/\s+/g, ' ').trim();
          if (!txt || txt.length > 140) continue;
          if (/video anda telah didownload|telah didownload|telah diunduh|berhasil didownload|berhasil diunduh|your video has been downloaded|has been downloaded|video downloaded/i.test(txt)) {
            return txt;
          }
        }
        return null;
      })
      .catch(() => null);
  }

  /**
   * Hovers the target media card -> clicks its ⋮ (more_vert) menu ->
   * moves cleanly along an L-path into Download -> clicks "720p Original size" ->
   * verifies the top-right notification ("Video Anda telah didownload") + captures & renames file.
   */
  async downloadCard720pAndMove(page, card, outputPath) {
    await fs.mkdir(path.dirname(outputPath), { recursive: true });

    const watchDirs = [
      { dir: os.tmpdir(), onlyPlaywrightSubdirs: true },
      { dir: this.downloadsDir, onlyPlaywrightSubdirs: false },
    ];
    const beforeSnapshots = await Promise.all(
      watchDirs.map((w) => this.snapshotDirFiles(w.dir, w.onlyPlaywrightSubdirs))
    );

    const findVisibleMenuRow = async (mode) => {
      return page.evaluate((m) => {
        const all = Array.from(
          document.querySelectorAll('[role="menuitem"], [role="option"], button, li, a, div, span')
        );
        const matches = [];

        for (const el of all) {
          if (el.closest('button[aria-label="Settings trigger"]')) continue;

          const r = el.getBoundingClientRect();
          if (r.width < 8 || r.height < 10 || r.width > 420 || r.height > 110) continue;
          if (r.bottom < 0 || r.top > window.innerHeight || r.right < 0 || r.left > window.innerWidth) continue;

          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) continue;

          const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
          if (!text || text.length > 80) continue;

          if (m === 'download') {
            if (r.top < 50) continue;
            if (!/\b(download|unduh)\b/i.test(text)) continue;
            if (/favorite|favorit|reuse|gunakan|rename|ganti nama|share|bagikan|trash|sampah|youtube|720p|1080p|270p/i.test(text)) continue;
          } else if (m === '720p') {
            if (!(/\b720p\b/i.test(text) || /original size|ukuran asli/i.test(text))) continue;
            if (/270p|1080p|4k|animated gif|upscaled|ditingkatkan|video\s*·/i.test(text)) continue;
          }

          let target = el;
          const row = el.closest('[role="menuitem"], [role="option"], button, li, a');
          if (row) {
            const rowText = (row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim();
            const rowRect = row.getBoundingClientRect();
            const validSingleRow =
              m === 'download'
                ? !/favorite|favorit|reuse|gunakan|rename|ganti nama|share|bagikan|trash|sampah|720p/i.test(rowText)
                : !/270p|1080p|4k/i.test(rowText);
            if (validSingleRow && rowRect.width > 0 && rowRect.height <= 110) {
              target = row;
            }
          }

          const tr = target.getBoundingClientRect();
          matches.push({
            x: Math.round(tr.left + tr.width / 2),
            y: Math.round(tr.top + tr.height / 2),
            left: Math.round(tr.left),
            right: Math.round(tr.right),
            top: Math.round(tr.top),
            width: Math.round(tr.width),
            height: Math.round(tr.height),
            area: tr.width * tr.height,
            hasRole: target.hasAttribute('role') || target.tagName.toLowerCase() === 'button' ? 0 : 1,
            text: (target.innerText || target.textContent || text).replace(/\s+/g, ' ').trim().slice(0, 60),
            tag: target.tagName.toLowerCase(),
          });
        }

        if (matches.length === 0) return null;
        matches.sort((a, b) => a.hasRole - b.hasRole || b.area - a.area);
        return matches[0];
      }, mode);
    };

    const openAndClick720p = async (attemptIdx) => {
      await page.keyboard.press('Escape').catch(() => {});
      await SLEEP(250);

      this.log(
        'info',
        `Membuka menu ⋮ pada kartu video ("${card.title || 'baru'}") untuk unduh 720p Original size (percobaan ${attemptIdx}/3)...`
      );

      // 1. Hover card center & top-right corner so floating toolbar (♡ ↩ ⋮) appears
      await page.mouse.move(card.rect.cx, card.rect.cy, { steps: 3 });
      await SLEEP(300);
      await page.mouse.move(card.rect.x + card.rect.width - 28, card.rect.y + 24, { steps: 4 });
      await SLEEP(400);

      // 2. Locate ⋮ button inside card box
      const moreBtnPos = await page.evaluate((box) => {
        const btns = Array.from(document.querySelectorAll('button, [role="button"]'));
        for (const b of btns) {
          const r = b.getBoundingClientRect();
          if (r.width === 0 || r.height === 0 || r.top < 64) continue;
          const txt = (b.innerText || '').trim().toLowerCase();
          const aria = (b.getAttribute('aria-label') || '').toLowerCase();
          if (!(txt.includes('more_vert') || txt === '⋮' || aria.includes('more'))) continue;
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          if (cx >= box.x - 24 && cx <= box.x + box.width + 24 && cy >= box.y - 24 && cy <= box.y + box.height + 24) {
            return { x: Math.round(cx), y: Math.round(cy) };
          }
        }
        return null;
      }, card.rect);

      if (!moreBtnPos) {
        throw new Error('Tombol menu titik tiga (⋮) pada kartu video tidak ditemukan saat hover.');
      }

      await page.mouse.click(moreBtnPos.x, moreBtnPos.y);
      await SLEEP(500);

      // 3. Find Download row
      let downloadRow = null;
      for (let i = 0; i < 7; i++) {
        downloadRow = await findVisibleMenuRow('download');
        if (downloadRow) break;
        await SLEEP(250);
      }
      if (!downloadRow) {
        throw new Error('Menu "Download" tidak muncul setelah klik tombol ⋮ pada kartu video.');
      }

      // Hover Download cleanly
      await page.mouse.move(downloadRow.x, downloadRow.y, { steps: 5 });
      await SLEEP(550);

      let row720p = await findVisibleMenuRow('720p');
      if (!row720p) {
        await page.keyboard.press('ArrowRight');
        await SLEEP(450);
        row720p = await findVisibleMenuRow('720p');
      }
      if (!row720p) {
        await page.mouse.click(downloadRow.x, downloadRow.y);
        await SLEEP(500);
        row720p = await findVisibleMenuRow('720p');
      }
      if (!row720p) {
        throw new Error('Submenu "720p Original size" tidak muncul di bawah menu Download.');
      }

      // 4. Move along a SAFE L-PATH (horizontally first into submenu panel, THEN vertically down to 720p)
      // so the cursor NEVER crosses "Copy" or "Rename" in the parent menu!
      const bridgeX = Math.max(downloadRow.right + 16, row720p.left + 20);
      await page.mouse.move(bridgeX, downloadRow.y, { steps: 6 });
      await SLEEP(120);
      await page.mouse.move(row720p.x, downloadRow.y, { steps: 4 });
      await SLEEP(100);
      await page.mouse.move(row720p.x, row720p.y, { steps: 6 });
      await SLEEP(180);

      // Verify 720p button is STILL open under the cursor right before clicking!
      const verified720p = await findVisibleMenuRow('720p');
      if (verified720p) {
        this.log('info', `Mengklik "${verified720p.text}" (<${verified720p.tag}>) di posisi (${verified720p.x}, ${verified720p.y})...`);
        await page.mouse.click(verified720p.x, verified720p.y);
        // Also dispatch DOM click if first mouse click didn't close the menu within 350ms
        await SLEEP(350);
        const stillOpen = await findVisibleMenuRow('720p');
        if (stillOpen) {
          await page.evaluate(({ x, y }) => {
            const el = document.elementFromPoint(x, y);
            const btn = el?.closest('button, [role="menuitem"]') || el;
            if (btn) btn.click();
          }, stillOpen);
        }
      } else {
        // Submenu closed during move: reopen via ArrowRight and trigger direct DOM click on the 720p element
        await page.mouse.move(downloadRow.x, downloadRow.y, { steps: 4 });
        await SLEEP(450);
        await page.keyboard.press('ArrowRight').catch(() => {});
        await SLEEP(450);
        const reopened = await findVisibleMenuRow('720p');
        if (!reopened) throw new Error('Submenu 720p tertutup saat kursor bergerak.');
        this.log('info', `Mengklik langsung "${reopened.text}" (<${reopened.tag}>)...`);
        await page.evaluate(({ x, y }) => {
          const el = document.elementFromPoint(x, y);
          const btn = el?.closest('button, [role="menuitem"]') || el;
          if (btn) btn.click();
        }, reopened);
      }
    };

    let pwDownloadEvent = null;
    const stopSignal = { done: false };
    let toastTextSeen = null;

    // Continuously watch for Playwright download event
    const onDownload = (dl) => {
      pwDownloadEvent = dl;
    };
    page.on('download', onDownload);

    // Continuously poll for the top-right notification toast ("Video Anda telah didownload")
    const toastWatcher = (async () => {
      while (!stopSignal.done) {
        if (!toastTextSeen) {
          const found = await this.detectDownloadToast(page);
          if (found) {
            toastTextSeen = found;
            this.log('success', `🔔 Notifikasi kanan atas terdeteksi: "${found}"`);
          }
        }
        await SLEEP(400);
      }
    })();

    const fsPromise = this.waitForDownloadedVideoFile(watchDirs, beforeSnapshots, stopSignal, 95000).then(
      async (found) => {
        if (!found || stopSignal.done) return null;
        stopSignal.done = true;
        await this.moveFileSafe(found.fullPath, outputPath);
        return { source: 'folder', origName: found.name, path: outputPath, size: found.size };
      }
    );

    try {
      let winner = null;

      for (let attempt = 1; attempt <= 3 && !winner; attempt++) {
        await openAndClick720p(attempt);

        // Wait up to 22 seconds per attempt for EITHER:
        // (a) top-right toast "Video Anda telah didownload", OR (b) Playwright download event, OR (c) file in temp/Downloads
        const attemptDeadline = Date.now() + 22000;
        while (Date.now() < attemptDeadline) {
          if (pwDownloadEvent) {
            await pwDownloadEvent.saveAs(outputPath);
            const st = await fs.stat(outputPath).catch(() => null);
            if (st && st.size > 50_000) {
              stopSignal.done = true;
              winner = { source: 'playwright', path: outputPath, size: st.size };
              break;
            }
          }

          // Check if fsPromise resolved or toast appeared
          const racePeek = await Promise.race([fsPromise.then((r) => ({ fs: r })), SLEEP(450).then(() => null)]);
          if (racePeek?.fs) {
            winner = racePeek.fs;
            break;
          }

          if (toastTextSeen) {
            // Toast appeared! Wait patiently up to 45s more for the file transfer to finish
            this.log('info', 'Notifikasi download sudah muncul — menunggu file selesai tersimpan...');
            const extraDeadline = Date.now() + 45000;
            while (Date.now() < extraDeadline && !winner) {
              if (pwDownloadEvent) {
                await pwDownloadEvent.saveAs(outputPath);
                const st = await fs.stat(outputPath).catch(() => null);
                if (st && st.size > 50_000) {
                  stopSignal.done = true;
                  winner = { source: 'playwright', path: outputPath, size: st.size };
                  break;
                }
              }
              const extraPeek = await Promise.race([fsPromise.then((r) => ({ fs: r })), SLEEP(500).then(() => null)]);
              if (extraPeek?.fs) {
                winner = extraPeek.fs;
                break;
              }
            }
            break;
          }
        }

        if (!winner && !toastTextSeen && attempt < 3) {
          this.log('warn', `⚠️ Notifikasi "Video Anda telah didownload" belum muncul setelah klik 720p (percobaan ${attempt}). Mengulang klik 720p...`);
        }
      }

      stopSignal.done = true;
      await toastWatcher.catch(() => {});

      if (winner) {
        // Give 2.5s brief check if toast appears right after file save
        if (!toastTextSeen) {
          for (let i = 0; i < 5; i++) {
            const found = await this.detectDownloadToast(page);
            if (found) {
              toastTextSeen = found;
              this.log('success', `🔔 Notifikasi kanan atas terdeteksi: "${found}"`);
              break;
            }
            await SLEEP(400);
          }
        }
        const sizeMb = (winner.size / (1024 * 1024)).toFixed(2);
        this.log(
          'success',
          `📥 Video 720p berhasil diunduh (${sizeMb} MB${toastTextSeen ? ', notif terkonfirmasi' : ''}) & di-rename -> ${path.basename(outputPath)}`
        );
        await page.keyboard.press('Escape').catch(() => {});
        return outputPath;
      }

      if (!toastTextSeen) {
        throw new Error(
          'Gagal klik tombol "720p Original size": notifikasi "Video Anda telah didownload" di kanan atas tidak muncul setelah 3 kali percobaan.'
        );
      }

      throw new Error(
        'Notifikasi "Video Anda telah didownload" muncul, tetapi file video baru tidak terdeteksi di folder temp/Downloads.'
      );
    } finally {
      stopSignal.done = true;
      page.off('download', onDownload);
    }
  }

  /**
   * Monitors Google Flow gallery until the newly triggered video genuinely finishes rendering
   * (strictly requiring completedCount to increase, and immediately detecting Failed/Refunded cards).
   */
  async waitForNewVideoAndDownload(page, beforeSnapshot, outputPath, timeoutSec) {
    const startTime = Date.now();
    const deadline = startTime + timeoutSec * 1000;
    const beforeCompletedCount = beforeSnapshot.completedCount || 0;
    const beforeFailedCount = beforeSnapshot.failedCount || 0;
    const knownKeys = new Set((beforeSnapshot.completedCards || []).map((c) => c.key));

    let lastHeartbeatAt = startTime;
    let lastProgressMsg = '';
    let stableHits = 0;

    this.log(
      'info',
      `📡 Monitoring render Google Flow aktif (kartu selesai awal: ${beforeCompletedCount}, timeout: ${timeoutSec} dtk)...`
    );

    // Give Google Flow 5 seconds to register the job and mount the 0% generating card
    await SLEEP(5000);

    while (Date.now() < deadline) {
      await this.waitIfPaused();

      const gateMsg = await this.checkHumanGate(page);
      if (gateMsg) {
        this.pause(gateMsg);
        await this.waitIfPaused();
      }

      const snap = await this.snapshotGalleryCards(page);

      if (snap.fatalErrorText) {
        throw new Error(`FATAL_CREDITS: Google Flow melaporkan "${snap.fatalErrorText}"`);
      }

      // Detect newly appeared "Failed — Sorry, this video failed to generate" card immediately!
      if (!snap.inProgress && snap.failedCount > beforeFailedCount) {
        const failInfo = snap.failedCards[0]?.text || 'Sorry, this video failed to generate.';
        const err = new Error(`RENDER_FAILED_REFUNDED: ${failInfo}`);
        err.code = 'RENDER_FAILED_REFUNDED';
        throw err;
      }

      if (snap.inProgress) {
        stableHits = 0;
      }

      const now = Date.now();
      const elapsedSec = Math.round((now - startTime) / 1000);

      // Strictly require total completed cards to increase (never false-trigger on 4 -> 4 when a job fails!)
      const countIncreased = snap.completedCount > beforeCompletedCount;
      const freshCard = snap.completedCards.find((c) => !knownKeys.has(c.key));
      const genuinelyDone = elapsedSec >= 12 && !snap.inProgress && countIncreased;

      if (genuinelyDone && snap.completedCards.length > 0) {
        stableHits += 1;
        if (stableHits >= 2) {
          const targetCard = freshCard || snap.completedCards[0];
          this.log(
            'success',
            `✅ Render selesai dalam ${elapsedSec} detik! (Total kartu selesai: ${beforeCompletedCount} -> ${snap.completedCount})`
          );
          return this.downloadCard720pAndMove(page, targetCard, outputPath);
        }
      } else if (!snap.inProgress) {
        stableHits = 0;
      }

      const progNote = snap.progressText ? ` (${snap.progressText})` : '';
      if (now - lastHeartbeatAt >= 12000 || (snap.progressText && snap.progressText !== lastProgressMsg)) {
        this.log('info', `⏳ [Monitoring ${elapsedSec} dtk] Masih merender di Google Flow${progNote}...`);
        lastHeartbeatAt = now;
        lastProgressMsg = snap.progressText || '';
      }

      await SLEEP(2200);
    }

    throw new Error(`Timeout ${timeoutSec} detik menunggu kartu video baru selesai dirender di Google Flow.`);
  }

  /**
   * 0-credit helper: Downloads the newest already-rendered card (top-left in gallery)
   * at 720p Original size, moves it from Downloads, and renames it as the target scene file.
   */
  async downloadLatestRenderedCard(project, sceneIndex = 0) {
    const page = await this.ensureBrowserPage(false);
    await page.bringToFront();

    const snap = await this.snapshotGalleryCards(page);
    const readyCards = snap.cards.filter((c) => !c.isGenerating);
    if (readyCards.length === 0) {
      throw new Error('Tidak ada kartu video yang sudah selesai dirender di layar proyek Google Flow saat ini.');
    }

    const targetCard = readyCards[0];
    const scene = (project.scenes || [])[sceneIndex] || { id: `shot-${sceneIndex + 1}`, title: `scene_${sceneIndex + 1}` };
    const projectSlug = slugify(project.name || 'film_anak');
    const projectOutDir = path.join(this.outputDir, projectSlug);
    const filename = buildSceneFilename(sceneIndex, scene.title);
    const outputPath = path.join(projectOutDir, filename);

    await this.downloadCard720pAndMove(page, targetCard, outputPath);
    const duration = await getVideoDuration(outputPath);

    // Also extract last frame if next scene uses estafet
    let extractedFramePath = null;
    const nextScene = (project.scenes || [])[sceneIndex + 1];
    if (nextScene && nextScene.transitionFromPrev === 'last-frame') {
      const framesDir = path.join(projectOutDir, '_frames');
      extractedFramePath = path.join(framesDir, `${String(sceneIndex + 1).padStart(2, '0')}_last.png`);
      await extractLastFrame(outputPath, extractedFramePath);
      this.log('success', `🖼️ Frame terakhir diekstrak otomatis: ${path.basename(extractedFramePath)}`);
    }

    this.setSceneStatus(scene.id, {
      status: 'done',
      filePath: outputPath,
      framePath: extractedFramePath,
      duration,
      error: null,
    });
    return { filename, outputPath, duration };
  }

  async runBatch(project, options = {}) {
    if (this.state.running) {
      throw new Error('Batch render sedang berjalan.');
    }

    const {
      dryRun = false,
      skipExisting = true,
      renderTimeoutSec = 420,
      cooldownSec = 8,
      selectedSceneIds = null,
      flowSetup = {},
      autoSanitizePrompts = true,
      maxPromptRetries = 2,
      onRenderError = 'pause', // 'pause' (Edit/Retry/Skip) | 'skip' (Auto-skip & continue)
    } = options;

    const baseSetup = {
      mediaType: flowSetup.mediaType || 'Video',
      mode: flowSetup.mode || 'Ingredients',
      aspectRatio: flowSetup.aspectRatio || '16:9',
      model: flowSetup.model || 'Omni 1.2 Flash',
      resolution: flowSetup.resolution || '720p',
      lengthMode: flowSetup.lengthMode || 'per-scene', // 'per-scene' | 'fixed' (15s)
      lengthSec: Number(flowSetup.lengthSec) || 15,
      outputCount: flowSetup.outputCount || 'x1',
    };

    const page = await this.ensureBrowserPage(false);
    await page.bringToFront();

    const selectors = await loadSelectors(this.dataDir);
    const projectSlug = slugify(project.name || 'film_anak');
    const projectOutDir = path.join(this.outputDir, projectSlug);
    const framesDir = path.join(projectOutDir, '_frames');
    await fs.mkdir(projectOutDir, { recursive: true });
    await fs.mkdir(framesDir, { recursive: true });

    const allScenes = project.scenes || [];
    const targetIndices = allScenes
      .map((s, idx) => ({ scene: s, idx }))
      .filter(({ scene }) => !selectedSceneIds || selectedSceneIds.includes(scene.id));

    this.state.running = true;
    this.state.paused = false;
    this.state.stopRequested = false;
    this.state.pauseReason = null;
    this.state.totalScenes = targetIndices.length;
    this.state.completedScenes = 0;
    this.emitState();

    this.log(
      'info',
      `🎬 Memulai ${dryRun ? '[DRY-RUN / SIMULASI 0 KREDIT]' : 'BATCH RENDER'} untuk "${project.name}" (${targetIndices.length} scene) -> folder: ${projectOutDir}`
    );

    let lastAppliedSignature = null;

    try {
      // Clean up any leftover "Failed" cards before starting batch so gallery counts are spotless
      if (!dryRun) {
        await this.dismissFailedCards(page);
      }

      for (let step = 0; step < targetIndices.length; step++) {
        await this.waitIfPaused();

        const { scene, idx } = targetIndices[step];
        const filename = buildSceneFilename(idx, scene.title);
        const outputPath = path.join(projectOutDir, filename);

        this.state.currentSceneId = scene.id;
        this.state.currentSceneIndex = idx;
        this.state.skipCurrentRequested = false;
        this.emitState();

        // Check existing output for resume support
        if (skipExisting && !dryRun) {
          try {
            const st = await fs.stat(outputPath);
            if (st.size > 50_000) {
              const duration = await getVideoDuration(outputPath);
              this.setSceneStatus(scene.id, {
                status: 'done',
                filePath: outputPath,
                duration,
                error: null,
              });
              this.state.completedScenes += 1;
              this.log('info', `⏭️ Melewati Shot ${idx + 1} (${filename}) — file sudah ada.`);

              const nextScene = allScenes[idx + 1];
              if (nextScene && nextScene.transitionFromPrev === 'last-frame') {
                const framePath = path.join(framesDir, `${String(idx + 1).padStart(2, '0')}_last.png`);
                try {
                  await fs.access(framePath);
                } catch {
                  await extractLastFrame(outputPath, framePath);
                  this.setSceneStatus(scene.id, { framePath });
                }
              }
              continue;
            }
          } catch {
            // File does not exist yet
          }
        }

        const gateMsg = await this.checkHumanGate(page);
        if (gateMsg) {
          this.pause(gateMsg);
          await this.waitIfPaused();
        }

        this.setSceneStatus(scene.id, { status: 'running', error: null });
        this.log('info', `🎥 Memproses Shot ${String(idx + 1).padStart(2, '0')}: "${scene.title}" (${scene.durationSec} dtk)...`);

        // Apply pre-generate Google Flow setup (Video, Ingredients/Frames, 16:9, Omni 1.2 Flash, 720p, Length, x1)
        const usesEstafet = scene.transitionFromPrev === 'last-frame' && idx > 0;
        const sceneSetup = {
          ...baseSetup,
          mode: usesEstafet ? 'Frames' : baseSetup.mode,
          lengthSec:
            baseSetup.lengthMode === 'per-scene'
              ? Math.min(15, Math.max(5, Number(scene.durationSec) || 15))
              : baseSetup.lengthSec,
        };
        const setupSignature = JSON.stringify(sceneSetup);
        if (setupSignature !== lastAppliedSignature) {
          await this.configureFlowSettings(page, selectors, sceneSetup);
          lastAppliedSignature = setupSignature;
        }

        // Handle Last-Frame -> Start-Frame continuity if requested
        let estafetFramePath = null;
        if (usesEstafet) {
          const prevFilename = buildSceneFilename(idx - 1, allScenes[idx - 1].title);
          const prevVideoPath = path.join(projectOutDir, prevFilename);
          const prevFramePath = path.join(framesDir, `${String(idx).padStart(2, '0')}_last.png`);

          let hasPrevFrame = false;
          try {
            await fs.access(prevFramePath);
            hasPrevFrame = true;
          } catch {
            try {
              await fs.access(prevVideoPath);
              this.log('info', `Mengekstrak frame terakhir dari ${prevFilename} via FFmpeg...`);
              await extractLastFrame(prevVideoPath, prevFramePath);
              hasPrevFrame = true;
            } catch {
              this.log('warn', `Video sebelumnya (${prevFilename}) belum tersedia untuk estafet frame. Melanjutkan tanpa Start Frame.`);
            }
          }

          if (hasPrevFrame) {
            estafetFramePath = prevFramePath;
            await this.attachStartFrame(page, selectors, estafetFramePath);
          }
        } else {
          // Non-estafet shot: ensure no stale frame thumbnail remains from previous shot
          await this.clearPromptAttachments(page);
        }

        if (dryRun) {
          const dryPrompt = autoSanitizePrompts ? sanitizePromptLevel1(scene.prompt) : scene.prompt;
          await this.fillPrompt(page, selectors, dryPrompt);
          this.setSceneStatus(scene.id, { status: 'dry_run_ok', error: null });
          this.state.completedScenes += 1;
          this.log('success', `✅ [DRY-RUN] Shot ${idx + 1} siap generate (${dryPrompt.length} karakter).`);
          await SLEEP(1500);
          continue;
        }

        // Smart Multi-Attempt Render Loop (auto-adapts prompt on Google Flow "Failed to generate" & allows live Edit/Retry/Skip)
        let sceneRendered = false;
        let skipThisScene = false;
        let basePrompt = scene.prompt;

        while (!sceneRendered && !skipThisScene) {
          let lastAttemptError = null;
          const totalAttempts = Math.max(1, Number(maxPromptRetries) + 1);

          for (let attempt = 0; attempt < totalAttempts; attempt++) {
            await this.waitIfPaused();
            if (this.state.skipCurrentRequested) {
              skipThisScene = true;
              break;
            }

            // Reload latest prompt from disk in case the director edited it during pause
            if (typeof this.loadProjectFn === 'function') {
              const latestProj = await this.loadProjectFn().catch(() => null);
              const latestScene = latestProj?.scenes?.find((s) => s.id === scene.id);
              if (latestScene?.prompt) basePrompt = latestScene.prompt;
            }

            let activePrompt = basePrompt;
            if (attempt === 0 && autoSanitizePrompts) {
              activePrompt = sanitizePromptLevel1(basePrompt);
              if (activePrompt !== basePrompt.trim()) {
                this.log('info', `🛡️ Auto-optimasi prompt Shot ${idx + 1} (membersihkan kata pemicu filter IP/usia).`);
              }
            } else if (attempt > 0) {
              const adapted = adaptPromptForRetry(basePrompt, attempt, scene);
              activePrompt = adapted.prompt;
              this.log('warn', `🔄 Percobaan ulang #${attempt} untuk Shot ${idx + 1} memakai ${adapted.strategy}...`);
            }

            await this.dismissFailedCards(page);

            // On retry attempts for an Estafet shot, verify the Start Frame thumbnail is still attached in prompt box
            if (attempt > 0 && estafetFramePath) {
              const boxState = await this.getPromptBoxThumbnails(page);
              if (boxState.count === 0) {
                this.log('info', 'Referensi Start Frame hilang setelah percobaan gagal — mengunggah ulang frame estafet...');
                await this.attachStartFrame(page, selectors, estafetFramePath);
              }
            }

            await this.fillPrompt(page, selectors, activePrompt);
            this.log('info', `Prompt Shot ${idx + 1} diisikan (${activePrompt.length} karakter).`);

            const beforeSnapshot = await this.snapshotGalleryCards(page);

            const genBtn = await this.findFirstVisible(page, selectors.generateButton, 5000);
            if (!genBtn) {
              throw new Error('Tombol Generate tidak ditemukan. Pastikan proyek Google Flow terbuka.');
            }

            this.setSceneStatus(scene.id, { status: 'waiting_render', error: null });
            await genBtn.locator.click();
            this.log('info', `🚀 Tombol Generate diklik untuk Shot ${idx + 1} (Percobaan ${attempt + 1}/${totalAttempts}).`);

            try {
              await this.waitForNewVideoAndDownload(page, beforeSnapshot, outputPath, renderTimeoutSec);
              sceneRendered = true;
              break;
            } catch (err) {
              if (err.message === 'BATCH_STOPPED') throw err;
              if (err.message.startsWith('FATAL_CREDITS:')) throw err;

              lastAttemptError = err;
              const isFlowFailed = err.code === 'RENDER_FAILED_REFUNDED' || /RENDER_FAILED_REFUNDED/i.test(err.message);

              if (isFlowFailed) {
                this.log(
                  'warn',
                  `⚠️ Google Flow gagal merender Shot ${idx + 1} (kredit otomatis di-refund Google). Membersihkan kartu Failed...`
                );
                await this.dismissFailedCards(page);
                if (attempt < totalAttempts - 1) {
                  await SLEEP(3500);
                  continue;
                }
              } else {
                // Non-prompt error (e.g. download or UI error) — break to director decision
                break;
              }
            }
          }

          if (sceneRendered || skipThisScene) break;

          // All automatic retries exhausted — apply director's policy ('pause' vs 'skip')
          const errMsg = lastAttemptError?.message || 'Gagal merender video.';
          this.setSceneStatus(scene.id, { status: 'error', error: errMsg });

          if (onRenderError === 'skip') {
            this.log('warn', `⏭️ Shot ${idx + 1} tetap gagal setelah ${totalAttempts} percobaan. Melewati otomatis & lanjut ke scene berikutnya.`);
            skipThisScene = true;
            break;
          }

          // Default 'pause': let the director edit the prompt in UI and click Retry/Resume, OR click Skip Shot
          this.pause(
            `Shot ${idx + 1} ("${scene.title}") gagal dirender: ${errMsg}. Silakan klik "✏️ Edit Prompt Shot Ini", simpan, lalu klik "🔄 Coba Lagi" — atau klik "⏭️ Lewati Shot Ini".`,
            true
          );
          await this.waitIfPaused();
          if (this.state.skipCurrentRequested) {
            skipThisScene = true;
            break;
          }
          // Director clicked Resume/Retry -> loop runs again with the newly edited prompt!
        }

        if (skipThisScene) {
          this.setSceneStatus(scene.id, {
            status: 'error',
            error: 'Dilewati (perlu penyesuaian prompt)',
          });
          continue;
        }

        const duration = await getVideoDuration(outputPath);
        this.log('success', `💾 Tersimpan & ter-rename otomatis: ${filename}${duration ? ` (${duration} dtk)` : ''}`);

        // Extract last frame if next scene requires estafet
        let extractedFramePath = null;
        const nextScene = allScenes[idx + 1];
        if (nextScene && nextScene.transitionFromPrev === 'last-frame') {
          this.setSceneStatus(scene.id, { status: 'extracting_frame', filePath: outputPath, duration });
          extractedFramePath = path.join(framesDir, `${String(idx + 1).padStart(2, '0')}_last.png`);
          this.log('info', `🖼️ Mengekstrak frame terakhir via FFmpeg untuk estafet ke Shot ${idx + 2}...`);
          await extractLastFrame(outputPath, extractedFramePath);
          this.log('success', `Frame estafet siap: ${path.basename(extractedFramePath)}`);
        }

        this.setSceneStatus(scene.id, {
          status: 'done',
          filePath: outputPath,
          framePath: extractedFramePath,
          duration,
          error: null,
        });
        this.state.completedScenes += 1;

        // Polite cooldown between scenes
        if (step < targetIndices.length - 1 && cooldownSec > 0) {
          this.log('info', `⏳ Jeda aman ${cooldownSec} detik sebelum lanjut ke scene berikutnya...`);
          for (let c = 0; c < cooldownSec; c++) {
            await this.waitIfPaused();
            await SLEEP(1000);
          }
        }
      }

      this.log('success', `🎉 Selesai! Semua klip tersimpan berurutan di folder: ${projectOutDir}`);
    } catch (err) {
      if (err.message === 'BATCH_STOPPED') {
        this.log('warn', 'Batch render dihentikan oleh sutradara.');
      } else {
        this.log('error', `❌ Error pada Shot ${this.state.currentSceneIndex + 1}: ${err.message}`);
        if (this.state.currentSceneId) {
          this.setSceneStatus(this.state.currentSceneId, {
            status: 'error',
            error: err.message,
          });
        }
      }
    } finally {
      this.state.running = false;
      this.state.paused = false;
      this.state.stopRequested = false;
      this.state.currentSceneId = null;
      this.emitState();
    }
  }
}
