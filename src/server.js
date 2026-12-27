import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkFfmpeg } from './ffmpeg.js';
import { DEFAULT_PROJECT } from './presets.js';
import { sanitizePromptLevel1 } from './promptSanitizer.js';
import { loadSelectors, saveSelectors } from './selectors.js';
import { FlowRunner, buildSceneFilename, slugify } from './flowRunner.js';
import { BGM_CATALOG, ensureBgmTrackCached } from './bgmCatalog.js';
import { PostProducer } from './postProducer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const OUTPUT_DIR = path.join(ROOT_DIR, 'output');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const PROJECT_FILE = path.join(DATA_DIR, 'project.json');
const PORT = Number(process.env.PORT || 3456);

await fs.mkdir(DATA_DIR, { recursive: true });
await fs.mkdir(OUTPUT_DIR, { recursive: true });

const runner = new FlowRunner({
  rootDir: ROOT_DIR,
  dataDir: DATA_DIR,
  outputDir: OUTPUT_DIR,
});

const postProducer = new PostProducer({
  rootDir: ROOT_DIR,
  outputDir: OUTPUT_DIR,
  logger: (level, message) => runner.log(level, message),
  onProgress: (prog) => broadcast('postprod_progress', prog),
});

const recentLogs = [];
const sseClients = new Set();

function broadcast(event, payload) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    res.write(frame);
  }
}

runner.on('log', (entry) => {
  recentLogs.push(entry);
  if (recentLogs.length > 250) recentLogs.shift();
  broadcast('log', entry);
});

runner.on('state', (state) => {
  broadcast('state', state);
});

async function loadProject() {
  try {
    const raw = await fs.readFile(PROJECT_FILE, 'utf8');
    return JSON.parse(raw);
  } catch {
    await fs.writeFile(PROJECT_FILE, JSON.stringify(DEFAULT_PROJECT, null, 2), 'utf8');
    return structuredClone(DEFAULT_PROJECT);
  }
}

async function saveProject(project) {
  await fs.writeFile(PROJECT_FILE, JSON.stringify(project, null, 2), 'utf8');
  return project;
}

runner.loadProjectFn = loadProject;

async function enrichProjectWithFiles(project) {
  const projectSlug = slugify(project.name || 'film_anak');
  const projectOutDir = path.join(OUTPUT_DIR, projectSlug);
  const framesDir = path.join(projectOutDir, '_frames');

  const scenes = await Promise.all(
    (project.scenes || []).map(async (scene, idx) => {
      const filename = buildSceneFilename(idx, scene.title);
      const fullPath = path.join(projectOutDir, filename);
      const frameFilename = `${String(idx + 1).padStart(2, '0')}_last.png`;
      const frameFullPath = path.join(framesDir, frameFilename);

      let exists = false;
      let fileSizeBytes = 0;
      try {
        const st = await fs.stat(fullPath);
        exists = st.size > 0;
        fileSizeBytes = st.size;
      } catch {
        // not rendered yet
      }

      let hasLastFrame = false;
      try {
        const fst = await fs.stat(frameFullPath);
        hasLastFrame = fst.size > 0;
      } catch {
        // no extracted frame yet
      }

      return {
        ...scene,
        order: idx + 1,
        outputFilename: filename,
        outputUrl: exists ? `/output/${encodeURIComponent(projectSlug)}/${encodeURIComponent(filename)}` : null,
        lastFrameUrl: hasLastFrame
          ? `/output/${encodeURIComponent(projectSlug)}/_frames/${encodeURIComponent(frameFilename)}`
          : null,
        fileExists: exists,
        fileSizeBytes,
      };
    })
  );

  return {
    ...project,
    projectSlug,
    outputFolder: projectOutDir,
    scenes,
  };
}

/**
 * RFC-4180 aware lightweight CSV parser (supports quoted commas & newlines).
 */
function parseCsv(csvText) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v.length > 0));
}

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.static(PUBLIC_DIR));
app.use('/output', express.static(OUTPUT_DIR));

app.get('/api/health', async (_req, res) => {
  const ffmpeg = await checkFfmpeg();
  res.json({
    ok: true,
    port: PORT,
    ffmpeg,
    outputDir: OUTPUT_DIR,
    profileDir: runner.profileDir,
    state: runner.state,
  });
});

app.get('/api/events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  sseClients.add(res);
  res.write(
    `event: init\ndata: ${JSON.stringify({
      state: runner.state,
      logs: recentLogs,
      postprod: {
        running: postProducer.running,
        progress: postProducer.progress,
        lastResult: postProducer.lastResult,
      },
    })}\n\n`
  );

  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 20000);

  req.on('close', () => {
    clearInterval(keepAlive);
    sseClients.delete(res);
  });
});

app.get('/api/project', async (_req, res) => {
  const project = await loadProject();
  res.json(await enrichProjectWithFiles(project));
});

app.put('/api/project', async (req, res) => {
  const incoming = req.body;
  if (!incoming || !Array.isArray(incoming.scenes)) {
    return res.status(400).json({ error: 'Format proyek tidak valid (scenes harus array).' });
  }
  const clean = {
    id: incoming.id || slugify(incoming.name || 'film_anak'),
    name: String(incoming.name || 'Proyek Film Anak').trim(),
    description: String(incoming.description || '').trim(),
    styleAnchor: String(incoming.styleAnchor || '').trim(),
    scenes: incoming.scenes.map((s, idx) => ({
      id: s.id || `shot-${String(idx + 1).padStart(2, '0')}`,
      title: String(s.title || `Scene ${idx + 1}`).trim(),
      act: String(s.act || 'Babak 1').trim(),
      durationSec: Math.min(15, Math.max(3, Number(s.durationSec) || 12)),
      transitionFromPrev: s.transitionFromPrev === 'last-frame' ? 'last-frame' : 'cut',
      camera: String(s.camera || 'Medium Shot').trim(),
      ingredients: Array.isArray(s.ingredients)
        ? s.ingredients
        : String(s.ingredients || '')
            .split(',')
            .map((x) => x.trim())
            .filter(Boolean),
      dialogue: String(s.dialogue || '').trim(),
      prompt: String(s.prompt || '').trim(),
    })),
  };
  await saveProject(clean);
  res.json(await enrichProjectWithFiles(clean));
});

app.post('/api/project/reset-preset', async (_req, res) => {
  await saveProject(structuredClone(DEFAULT_PROJECT));
  runner.log('info', 'Preset film "Pahlawan Super di Rumah Bima" (24 shot) dimuat ulang.');
  res.json(await enrichProjectWithFiles(DEFAULT_PROJECT));
});

app.post('/api/project/import-csv', async (req, res) => {
  const { csvText, projectName } = req.body || {};
  if (!csvText || typeof csvText !== 'string') {
    return res.status(400).json({ error: 'Isi CSV kosong.' });
  }
  const rows = parseCsv(csvText);
  if (rows.length < 2) {
    return res.status(400).json({ error: 'CSV harus memiliki minimal 1 baris header dan 1 baris data.' });
  }
  const headers = rows[0].map((h) => h.toLowerCase());
  const col = (r, ...names) => {
    for (const n of names) {
      const i = headers.indexOf(n);
      if (i !== -1 && r[i] !== undefined) return r[i];
    }
    return '';
  };

  const scenes = rows.slice(1).map((r, idx) => ({
    id: `shot-${String(idx + 1).padStart(2, '0')}`,
    title: col(r, 'title', 'judul', 'scene') || `Scene ${idx + 1}`,
    act: col(r, 'act', 'babak') || 'Babak 1',
    durationSec: Math.min(15, Math.max(3, Number(col(r, 'durationsec', 'duration', 'durasi')) || 12)),
    transitionFromPrev:
      /last|frame|estafet|extend/i.test(col(r, 'transitionfromprev', 'transition', 'sambungan'))
        ? 'last-frame'
        : 'cut',
    camera: col(r, 'camera', 'kamera') || 'Medium Shot',
    ingredients: col(r, 'ingredients', 'karakter', 'aset')
      .split(/[;|]/)
      .map((x) => x.trim())
      .filter(Boolean),
    dialogue: col(r, 'dialogue', 'dialog') || '',
    prompt: col(r, 'prompt') || '',
  }));

  const current = await loadProject();
  const updated = {
    ...current,
    name: projectName ? String(projectName).trim() : current.name,
    scenes,
  };
  await saveProject(updated);
  runner.log('success', `Berhasil mengimpor ${scenes.length} scene dari CSV.`);
  res.json(await enrichProjectWithFiles(updated));
});

app.post('/api/browser/open', async (req, res) => {
  try {
    const targetUrl = req.body?.url || 'https://flow.google.com';
    const result = await runner.openGoogleFlow(targetUrl);
    res.json({ ok: true, ...result });
  } catch (err) {
    runner.log('error', `Gagal membuka Chrome: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/inspect', async (_req, res) => {
  try {
    const result = await runner.inspectWorkspace();
    res.json({ ok: true, ...result });
  } catch (err) {
    runner.log('error', `Gagal memindai UI: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/apply-setup', async (req, res) => {
  try {
    const result = await runner.applySetupOnly(req.body || {});
    res.json({ ok: true, ...result });
  } catch (err) {
    runner.log('error', `Gagal menerapkan setup Flow: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/browser/download-latest', async (req, res) => {
  try {
    const project = await loadProject();
    const sceneIndex = Math.max(0, Number(req.body?.sceneIndex) || 0);
    const result = await runner.downloadLatestRenderedCard(project, sceneIndex);
    res.json({ ok: true, ...result });
  } catch (err) {
    runner.log('error', `Gagal mengunduh kartu video terbaru: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/inspect-screenshot', async (_req, res) => {
  const img = path.join(DATA_DIR, 'last-inspect.png');
  try {
    await fs.access(img);
    res.sendFile(img);
  } catch {
    res.status(404).json({ error: 'Belum ada screenshot pemindaian.' });
  }
});

app.get('/api/inspect-report', async (_req, res) => {
  const report = path.join(DATA_DIR, 'dom-inspection.json');
  try {
    const raw = await fs.readFile(report, 'utf8');
    res.json(JSON.parse(raw));
  } catch {
    res.json(null);
  }
});

app.get('/api/selectors', async (_req, res) => {
  res.json(await loadSelectors(DATA_DIR));
});

app.put('/api/selectors', async (req, res) => {
  try {
    const saved = await saveSelectors(DATA_DIR, req.body || {});
    runner.log('success', 'Konfigurasi selector Google Flow disimpan.');
    res.json(saved);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/batch/start', async (req, res) => {
  try {
    const project = await loadProject();
    const options = req.body || {};
    // Fire-and-forget async batch while reporting real-time status over SSE
    runner.runBatch(project, options).catch((err) => {
      runner.log('error', `Batch berhenti dengan error: ${err.message}`);
    });
    res.json({ ok: true, started: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/batch/pause', (_req, res) => {
  runner.pause('Dijeda manual oleh sutradara.');
  res.json({ ok: true });
});

app.post('/api/batch/resume', (_req, res) => {
  runner.resume();
  res.json({ ok: true });
});

app.post('/api/batch/skip-current', (_req, res) => {
  runner.skipCurrent();
  res.json({ ok: true });
});

app.post('/api/project/sanitize-prompts', async (_req, res) => {
  const project = await loadProject();
  let changed = 0;
  project.scenes = (project.scenes || []).map((s) => {
    const cleaned = sanitizePromptLevel1(s.prompt);
    if (cleaned !== s.prompt) changed += 1;
    return { ...s, prompt: cleaned };
  });
  project.styleAnchor = sanitizePromptLevel1(project.styleAnchor || '');
  await saveProject(project);
  runner.log('success', `🛡️ Optimasi prompt selesai: ${changed} scene disesuaikan agar aman dari filter Google Flow.`);
  res.json(await enrichProjectWithFiles(project));
});

app.post('/api/batch/stop', (_req, res) => {
  runner.stop();
  res.json({ ok: true });
});

app.post('/api/output/open-folder', async (_req, res) => {
  const project = await loadProject();
  const folder = path.join(OUTPUT_DIR, slugify(project.name || 'film_anak'));
  await fs.mkdir(folder, { recursive: true });
  execFile('explorer.exe', [folder], { windowsHide: true }, () => {});
  res.json({ ok: true, folder });
});

app.get('/api/postprod/bgm-catalog', async (_req, res) => {
  const project = await loadProject().catch(() => null);
  const lastResult = postProducer.lastResult || (await postProducer.detectExistingResult(project));
  res.json({
    catalog: BGM_CATALOG,
    running: postProducer.running,
    progress: postProducer.progress,
    lastResult,
  });
});

app.get('/api/postprod/bgm-preview/:id', async (req, res) => {
  try {
    const id = req.params.id;
    const item = BGM_CATALOG.find((t) => t.id === id);
    if (!item || id === 'none') {
      return res.status(404).json({ error: 'Track BGM tidak tersedia untuk preview.' });
    }
    const targetId = item.isDynamicSuite ? item.previewId : item.id;
    const cached = await ensureBgmTrackCached(targetId, postProducer.bgmCacheDir, (lvl, msg) =>
      runner.log(lvl, msg)
    );
    res.sendFile(cached.localPath);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/postprod/render-final', async (req, res) => {
  if (postProducer.running) {
    return res.status(409).json({ error: 'Render film final sedang berjalan.' });
  }
  try {
    const project = await loadProject();
    const opts = req.body || {};
    let customBgmPath = null;
    if (opts.customBgmBase64 && opts.customBgmName) {
      const customDir = path.join(postProducer.bgmCacheDir, 'custom');
      await fs.mkdir(customDir, { recursive: true });
      const safeName = path.basename(opts.customBgmName).replace(/[^\w.-]/g, '_');
      customBgmPath = path.join(customDir, safeName);
      await fs.writeFile(customBgmPath, Buffer.from(opts.customBgmBase64, 'base64'));
    }

    postProducer
      .produceFinalFilm(project, {
        ...opts,
        customBgmPath,
      })
      .then((result) => {
        broadcast('postprod_done', result);
      })
      .catch((err) => {
        runner.log('error', `❌ Render Film Final gagal: ${err.message}`);
        broadcast('postprod_error', { error: err.message });
      });

    res.json({ ok: true, started: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`\n🎬 Flow Director Studio berjalan di: http://localhost:${PORT}`);
  console.log(`📁 Folder output video: ${OUTPUT_DIR}`);
  console.log(`👤 Profil Chrome persisten: ${runner.profileDir}\n`);
});
