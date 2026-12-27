import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BGM_CATALOG, ensureBgmTrackCached } from './bgmCatalog.js';
import { getVideoDuration } from './ffmpeg.js';
import { buildSceneFilename, slugify } from './flowRunner.js';

const execFileAsync = promisify(execFile);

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
      // continue
    }
  }
  return null;
}

function shortHash(obj) {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0, 10);
}

function formatSrtTime(sec) {
  const totalMs = Math.max(0, Math.round((Number(sec) || 0) * 1000));
  const ms = totalMs % 1000;
  const totalS = Math.floor(totalMs / 1000);
  const ss = totalS % 60;
  const mm = Math.floor(totalS / 60) % 60;
  const hh = Math.floor(totalS / 3600);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function formatAssTime(sec) {
  const totalCs = Math.max(0, Math.round((Number(sec) || 0) * 100));
  const cs = totalCs % 100;
  const totalS = Math.floor(totalCs / 100);
  const ss = totalS % 60;
  const mm = Math.floor(totalS / 60) % 60;
  const h = Math.floor(totalS / 3600);
  return `${h}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function formatYtTimestamp(sec) {
  const s = Math.max(0, Math.round(sec));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

/**
 * Spawns a child process WITHOUT shell: true so paths with spaces (e.g. "D:\Konten Video\...")
 * and "C:\Program Files\..." never break argument quoting on Windows.
 */
function runCommandWithLogs(cmd, args, cwd, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      windowsHide: true,
      shell: false,
    });
    let tail = '';
    const handle = (chunk) => {
      const txt = chunk.toString();
      tail = (tail + txt).slice(-4000);
      for (const line of txt.split(/\r?\n/)) {
        const clean = line.trim();
        if (clean && onLine) onLine(clean);
      }
    };
    child.stdout.on('data', handle);
    child.stderr.on('data', handle);
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(tail);
      else reject(new Error(`Command ${path.basename(cmd)} exited with code ${code}: ${tail.slice(-600)}`));
    });
  });
}

async function mapConcurrent(items, limit, workerFn) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = cursor++;
      if (i >= items.length) break;
      results[i] = await workerFn(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * Probes a clip with FFmpeg silencedetect in a single fast pass to extract:
 * 1. Whether an audio stream exists (hasAudio)
 * 2. Safe trim bounds [trimStart, trimEnd] (when autoTrimSilence is enabled)
 * 3. Active voice islands [{ start, end }] relative to the trimmed clip for accurate subtitle timing
 */
async function detectTrimAndSpeech(mp4Path, durationSec, autoTrimSilence = true) {
  try {
    const { stderr } = await execFileAsync(
      'ffmpeg',
      ['-i', mp4Path, '-af', 'silencedetect=noise=-35dB:d=0.26', '-f', 'null', '-'],
      { windowsHide: true }
    );
    const hasAudio = /Stream #\d+:\d+.*Audio:/i.test(stderr);
    if (!hasAudio) {
      return {
        hasAudio: false,
        trimStart: 0,
        trimEnd: durationSec,
        speechIslands: [],
      };
    }

    const events = [];
    const re = /silence_(start|end):\s*([0-9.]+)/g;
    let m;
    while ((m = re.exec(stderr)) !== null) {
      events.push({ type: m[1], t: Number(m[2]) });
    }

    const silences = [];
    let openStart = null;
    for (const ev of events) {
      if (ev.type === 'start') {
        openStart = ev.t;
      } else if (ev.type === 'end') {
        const s = openStart !== null ? openStart : 0;
        if (ev.t > s) silences.push([Math.max(0, s), Math.min(durationSec, ev.t)]);
        openStart = null;
      }
    }
    if (openStart !== null && durationSec > openStart) {
      silences.push([Math.max(0, openStart), durationSec]);
    }

    let trimStart = 0;
    let trimEnd = durationSec;

    if (autoTrimSilence && silences.length > 0) {
      const first = silences[0];
      if (first[0] <= 0.12 && first[1] > 0.55 && first[1] < durationSec * 0.45) {
        trimStart = Math.max(0, Number((first[1] - 0.2).toFixed(2)));
      }
      const last = silences[silences.length - 1];
      if (last[1] >= durationSec - 0.08 && durationSec - last[0] > 0.7 && last[0] > trimStart + 2.0) {
        trimEnd = Math.min(durationSec, Number((last[0] + 0.25).toFixed(2)));
      }
      if (trimEnd - trimStart < 2.0) {
        trimStart = 0;
        trimEnd = durationSec;
      }
    }

    // Compute active voice islands inside [trimStart, trimEnd], shifted to 0-based trimmed timeline
    const speechIslands = [];
    let cur = trimStart;
    for (const [sRaw, eRaw] of silences) {
      if (eRaw <= trimStart || sRaw >= trimEnd) continue;
      const s = Math.max(trimStart, sRaw);
      const e = Math.min(trimEnd, eRaw);
      if (s - cur >= 0.2) {
        speechIslands.push({
          start: Number((cur - trimStart).toFixed(3)),
          end: Number((s - trimStart).toFixed(3)),
        });
      }
      cur = Math.max(cur, e);
    }
    if (trimEnd - cur >= 0.2) {
      speechIslands.push({
        start: Number((cur - trimStart).toFixed(3)),
        end: Number((trimEnd - trimStart).toFixed(3)),
      });
    }

    return { hasAudio: true, trimStart, trimEnd, speechIslands };
  } catch {
    return {
      hasAudio: true,
      trimStart: 0,
      trimEnd: durationSec,
      speechIslands: [],
    };
  }
}

/**
 * Pure-JS fallback subtitle builder in case Python is unavailable on a machine.
 */
function buildSubtitlesFallbackJs(clips) {
  const out = {};
  for (const clip of clips) {
    const dlg = clip.dialogue || '';
    if (!dlg || /tanpa dialog/i.test(dlg)) {
      out[clip.id] = [];
      continue;
    }
    const dur = Number(clip.trimmedDurationSec) || 10;
    const parts = dlg
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    const items = [];
    for (const p of parts) {
      const m = p.match(/^([A-Za-zÀ-ÿ0-9_\s]{1,24}?):\s*"?(.*?)"?$/);
      const speaker = m ? m[1].trim() : '';
      const text = (m ? m[2] : p).trim().replace(/^"|"$/g, '').trim();
      if (text && !(text.startsWith('(') && text.endsWith(')'))) {
        items.push({ speaker, text });
      }
    }
    if (items.length === 0) {
      out[clip.id] = [];
      continue;
    }

    const islands =
      clip.speechIslands && clip.speechIslands.length > 0
        ? clip.speechIslands
        : [{ start: 0.25, end: Math.max(1.0, dur - 0.3) }];
    const s0 = Math.max(0.1, islands[0].start);
    const e0 = Math.min(dur - 0.1, islands[islands.length - 1].end);
    const span = Math.max(0.8, e0 - s0);

    const chunks = [];
    for (const it of items) {
      const words = it.text.split(/\s+/).filter(Boolean);
      for (let i = 0; i < words.length; i += 8) {
        const slice = words.slice(i, i + 8);
        chunks.push({ speaker: it.speaker, text: slice.join(' '), weight: slice.join(' ').length + 2 });
      }
    }
    const totalW = chunks.reduce((a, c) => a + c.weight, 0) || 1;
    let cur = s0;
    out[clip.id] = chunks.map((ch, idx) => {
      const d = span * (ch.weight / totalW);
      const start = Number(cur.toFixed(3));
      const end = Number(Math.min(dur - 0.08, cur + d - (idx < chunks.length - 1 ? 0.05 : 0)).toFixed(3));
      cur += d;
      return { speaker: ch.speaker, text: ch.text, start, end: Math.max(start + 0.6, end) };
    });
  }
  return out;
}

function escapeAssText(str) {
  return String(str || '')
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}');
}

function estimateTextPx(str, fontSize) {
  let w = 0;
  for (const ch of String(str || '')) {
    if (' .,;:!\'"|iIljt1'.includes(ch)) w += fontSize * 0.3;
    else if ('mMwW@%'.includes(ch)) w += fontSize * 0.82;
    else if (/[A-Z0-9]/.test(ch)) w += fontSize * 0.64;
    else w += fontSize * 0.54;
  }
  return w;
}

function wrapSubtitleLines(text, maxChars = 42) {
  const words = String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.join(' ').length <= maxChars || words.length <= 4) {
    return [words.join(' ')];
  }
  const totalLen = words.join(' ').length;
  const target = totalLen / 2;
  let bestSplit = Math.ceil(words.length / 2);
  let bestDiff = Infinity;
  let acc = 0;
  for (let i = 1; i < words.length; i++) {
    acc += words[i - 1].length + (i > 1 ? 1 : 0);
    const diff = Math.abs(acc - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestSplit = i;
    }
  }
  return [words.slice(0, bestSplit).join(' '), words.slice(bestSplit).join(' ')];
}

/**
 * Builds an anti-aliased ASS vector rounded rectangle path (0..W, 0..H) with corner radius R.
 * Used with \an5 so its center aligns identically with \an5 text on Layer 1.
 */
function buildAssRoundedRectPath(width, height, radius) {
  const W = Math.round(width);
  const H = Math.round(height);
  const R = Math.min(Math.round(radius), Math.floor(W / 2), Math.floor(H / 2));
  const k = Math.round(R * 0.552);
  return [
    `m ${R} 0`,
    `l ${W - R} 0`,
    `b ${W - R + k} 0 ${W} ${R - k} ${W} ${R}`,
    `l ${W} ${H - R}`,
    `b ${W} ${H - R + k} ${W - R + k} ${H} ${W - R} ${H}`,
    `l ${R} ${H}`,
    `b ${R - k} ${H} 0 ${H - R + k} 0 ${H - R}`,
    `l 0 ${R}`,
    `b 0 ${R - k} ${R - k} 0 ${R} 0`,
  ].join(' ');
}

/**
 * Generates a 1920x1080 ASS overlay script for one clip containing:
 * - Bottom animated rounded-pill Indonesian subtitles (speaker tag + 1-2 lines)
 * - Top-left animated Babak Chapter Badge (first 3.1s of each Babak)
 * - Top-center animated "TAMAT — Terima Kasih Ayah & Ibu" (final 4.5s of last clip)
 */
function buildSegmentAss({ clip, cues, enableSubtitles, enableChapterBadges }) {
  const events = [];
  const dur = clip.trimmedDurationSec;

  // 1. Top-Left Chapter Badge on first shot of each Babak
  if (enableChapterBadges && clip.isFirstInAct && dur >= 2.2) {
    const bStart = formatAssTime(0.14);
    const bEnd = formatAssTime(Math.min(dur - 0.15, 3.25));
    const actTxt = escapeAssText(clip.act);
    const titleTxt = escapeAssText(clip.title);
    const rawPlain = `●  ${clip.act}  •  ${clip.title}`;
    const pillW = Math.max(280, Math.min(1040, Math.ceil(estimateTextPx(rawPlain, 24) + 64)));
    const pillH = 54;
    const cx = 56 + Math.round(pillW / 2);
    const cy = 74;
    const rectPath = buildAssRoundedRectPath(pillW, pillH, 27);
    const animTag = `\\an5\\move(${cx},${cy - 14},${cx},${cy},0,180)\\fad(180,240)`;

    events.push(
      `Dialogue: 0,${bStart},${bEnd},PillBox,,0,0,0,,{${animTag}\\1c&H190F0B&\\1a&H2C&\\3c&H8B7464&\\3a&H88&\\bord1.5\\shad0\\p1}${rectPath}{\\p0}`
    );
    events.push(
      `Dialogue: 1,${bStart},${bEnd},BadgeText,,0,0,0,,{${animTag}\\bord2\\shad0}{\\1c&H0B9EF5&}●  {\\1c&HFCFAF8&\\b1}${actTxt}{\\b0\\1c&HE1D5CB&}  •  ${titleTxt}`
    );
  }

  // 2. Top-Center "TAMAT" End Title on final shot
  if (clip.isLastClip && dur >= 3.0) {
    const tStartSec = Math.max(0.6, dur - 4.5);
    const tEndSec = Math.max(tStartSec + 1.0, dur - 0.12);
    const tStart = formatAssTime(tStartSec);
    const tEnd = formatAssTime(tEndSec);
    const endLabel = 'TAMAT — Terima Kasih Ayah & Ibu';
    const pillW = Math.ceil(estimateTextPx(endLabel, 50) + 96);
    const pillH = 88;
    const cx = 960;
    const cy = 114;
    const rectPath = buildAssRoundedRectPath(pillW, pillH, 44);
    const animTag = `\\an5\\move(${cx},${cy - 18},${cx},${cy},0,300)\\fad(340,260)`;

    events.push(
      `Dialogue: 0,${tStart},${tEnd},PillBox,,0,0,0,,{${animTag}\\1c&H190F0B&\\1a&H46&\\3c&H24BFFB&\\3a&H88&\\bord1.6\\shad0\\p1}${rectPath}{\\p0}`
    );
    events.push(
      `Dialogue: 1,${tStart},${tEnd},EndTitle,,0,0,0,,{${animTag}\\bord2.8\\shad1.5\\1c&HFCFAF8&}${escapeAssText(endLabel)}`
    );
  }

  // 3. Bottom Rounded-Pill Indonesian Subtitles
  if (enableSubtitles && Array.isArray(cues) && cues.length > 0) {
    for (const cue of cues) {
      const sSec = Math.max(0.04, Number(cue.start) || 0);
      const eSec = Math.min(dur - 0.04, Math.max(sSec + 0.5, (Number(cue.end) || sSec + 1.0) + 0.08));
      const sAss = formatAssTime(sSec);
      const eAss = formatAssTime(eSec);

      const lines = wrapSubtitleLines(cue.text, 43);
      const hasSpeaker = Boolean(cue.speaker && cue.speaker.trim());
      const spkUpper = hasSpeaker ? cue.speaker.trim().toUpperCase() : '';

      const maxTextPx = Math.max(
        ...lines.map((l) => estimateTextPx(l, 40)),
        hasSpeaker ? estimateTextPx(spkUpper, 22) + 24 : 0
      );
      const pillW = Math.max(300, Math.min(1640, Math.ceil(maxTextPx + 88)));
      const pillH = hasSpeaker
        ? lines.length === 1
          ? 104
          : 152
        : lines.length === 1
        ? 78
        : 126;

      // Keep bottom edge anchored cleanly at y = 1032 (48px safe bottom margin)
      const cx = 960;
      const cy = 1032 - Math.round(pillH / 2);
      const rectPath = buildAssRoundedRectPath(pillW, pillH, 24);
      const animTag = `\\an5\\move(${cx},${cy + 14},${cx},${cy},0,145)\\fad(125,110)`;

      events.push(
        `Dialogue: 0,${sAss},${eAss},PillBox,,0,0,0,,{${animTag}\\1c&H190F0B&\\1a&H28&\\3c&H8B7464&\\3a&H88&\\bord1.6\\shad0\\p1}${rectPath}{\\p0}`
      );

      const escapedBody = lines.map((l) => escapeAssText(l)).join('\\N');
      const fullAssText = hasSpeaker
        ? `{\\fs21\\b1\\1c&HF8BD38&\\fsp2}${escapeAssText(spkUpper)}{\\fsp0}\\N{\\fs40\\b1\\1c&HFCFAF8&}${escapedBody}`
        : `{\\fs40\\b1\\1c&HFCFAF8&}${escapedBody}`;

      events.push(
        `Dialogue: 1,${sAss},${eAss},SubText,,0,0,0,,{${animTag}\\bord2.4\\shad0}${fullAssText}`
      );
    }
  }

  if (events.length === 0) return null;

  return `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: PillBox,Segoe UI,20,&H00190F0B,&H00190F0B,&H008B7464,&H00000000,0,0,0,0,100,100,0,0,1,1.5,0,5,0,0,0,1
Style: SubText,Segoe UI,40,&H00FCFAF8,&H0024BFFB,&H00120A07,&H80000000,-1,0,0,0,100,100,0,0,1,2.4,0,5,40,40,40,1
Style: BadgeText,Segoe UI,24,&H00FCFAF8,&H0024BFFB,&H00120A07,&H80000000,0,0,0,0,100,100,0,0,1,2.0,0,5,20,20,20,1
Style: EndTitle,Segoe UI,50,&H00FCFAF8,&H0024BFFB,&H00120A07,&H60000000,-1,0,0,0,100,100,1,0,1,2.8,1.5,5,40,40,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join('\n')}
`;
}

export class PostProducer {
  constructor({ rootDir, outputDir, logger, onProgress }) {
    this.rootDir = rootDir;
    this.outputDir = outputDir;
    this.remotionDir = path.join(rootDir, 'remotion-studio');
    this.bgmCacheDir = path.join(rootDir, 'bgm-cache');
    this.logger = logger || (() => {});
    this.onProgress = onProgress || (() => {});
    this.running = false;
    this.progress = { running: false, percent: 0, step: '' };
    this.lastResult = null;
  }

  log(level, message) {
    this.logger(level, message);
  }

  reportProgress(percent, step) {
    const pct = Math.max(0, Math.min(100, Math.round(percent)));
    this.progress = { running: this.running, percent: pct, step };
    this.onProgress(this.progress);
  }

  /**
   * Auto-detects an already-rendered FINAL_<slug>_1080p.mp4 on disk so the UI
   * shows valid playback/download links immediately across server restarts.
   */
  async detectExistingResult(project) {
    if (this.lastResult) return this.lastResult;
    if (!project) return null;

    const projectSlug = slugify(project.name || 'film_anak');
    const projectOutDir = path.join(this.outputDir, projectSlug);
    const finalMp4Name = `FINAL_${projectSlug}_1080p.mp4`;
    const finalMp4Path = path.join(projectOutDir, finalMp4Name);

    try {
      const st = await fs.stat(finalMp4Path);
      if (st.size < 100_000) return null;

      const finalDur = (await getVideoDuration(finalMp4Path)) || 0;
      const finalSrtName = `FINAL_${projectSlug}.srt`;
      const finalSrtPath = path.join(projectOutDir, finalSrtName);
      const thumbPath = path.join(projectOutDir, 'THUMBNAIL_16x9.png');
      const uploadKitPath = path.join(projectOutDir, 'YOUTUBE_UPLOAD_KIT.md');

      let clipCount = 0;
      for (let i = 0; i < (project.scenes || []).length; i++) {
        const fn = buildSceneFilename(i, project.scenes[i].title);
        try {
          const cst = await fs.stat(path.join(projectOutDir, fn));
          if (cst.size > 50_000) clipCount++;
        } catch {
          // ignore
        }
      }

      const result = {
        finalMp4Path,
        finalMp4Url: `/output/${encodeURIComponent(projectSlug)}/${encodeURIComponent(finalMp4Name)}`,
        srtPath: finalSrtPath,
        srtUrl: `/output/${encodeURIComponent(projectSlug)}/${encodeURIComponent(finalSrtName)}`,
        thumbPath,
        thumbUrl: `/output/${encodeURIComponent(projectSlug)}/THUMBNAIL_16x9.png`,
        uploadKitPath,
        uploadKitUrl: `/output/${encodeURIComponent(projectSlug)}/YOUTUBE_UPLOAD_KIT.md`,
        durationSec: Number(finalDur.toFixed(2)),
        sizeMb: Number((st.size / (1024 * 1024)).toFixed(2)),
        clipCount: clipCount || (project.scenes || []).length,
      };
      this.lastResult = result;
      return result;
    } catch {
      return null;
    }
  }

  async ensureSfxAssets() {
    const sfxOut = path.join(this.remotionDir, 'public', 'sfx');
    await fs.mkdir(sfxOut, { recursive: true });
    const skillSfx = 'C:\\Users\\KudusDev\\.gemini\\config\\skills\\sound-effects\\sfx\\kit';
    const mapping = [
      { src: path.join(skillSfx, 'whoosh.ogg'), dst: path.join(sfxOut, 'whoosh.wav') },
      { src: path.join(skillSfx, 'pop.ogg'), dst: path.join(sfxOut, 'pop.wav') },
    ];
    for (const item of mapping) {
      try {
        await fs.access(item.dst);
      } catch {
        await execFileAsync(
          'ffmpeg',
          ['-y', '-i', item.src, '-ar', '48000', '-ac', '2', item.dst],
          { windowsHide: true }
        );
      }
    }
    return sfxOut;
  }

  async renderRemotionSegmentCached({ compositionId, props, outMp4Path, workDir, chromeExe, label }) {
    try {
      const st = await fs.stat(outMp4Path);
      if (st.size > 30_000) {
        this.log('info', `⚡ Menggunakan cache animasi Remotion ${label} (${(st.size / 1024).toFixed(0)} KB).`);
        return outMp4Path;
      }
    } catch {
      // render fresh
    }

    const propsFile = path.join(workDir, `_${compositionId}_props.json`);
    await fs.writeFile(propsFile, JSON.stringify(props, null, 2), 'utf8');

    const remotionCliJs = path.join(this.remotionDir, 'node_modules', '@remotion', 'cli', 'remotion-cli.js');
    const args = [
      remotionCliJs,
      'render',
      'src/index.ts',
      compositionId,
      outMp4Path,
      '--props',
      propsFile,
      '--codec',
      'h264',
      '--crf',
      '17',
      '--concurrency',
      '2',
      '--overwrite',
    ];
    if (chromeExe) {
      args.push('--browser-executable', chromeExe);
    }

    this.log('info', `🎨 Merender animasi Remotion ${label} (1920×1080 @ 24fps)...`);
    let lastPct = -25;
    await runCommandWithLogs(process.execPath, args, this.remotionDir, (line) => {
      const m = line.match(/(\d{1,3})%/);
      if (m) {
        const pct = Number(m[1]);
        if (pct - lastPct >= 25 || pct === 100) {
          lastPct = pct;
          this.log('info', `⏳ Remotion ${label}: ${pct}%`);
        }
      }
    });
    return outMp4Path;
  }

  /**
   * Normalizes an Intro or Outro MP4 into uniform 1920x1080 @ 24fps H.264 + 48kHz stereo PCM MKV
   * so lossless stream-copy concatenation matches scene segments 100%.
   */
  async normalizeBookendToMkv({ srcMp4, dstMkv, durationSec, fadeOutVideo = false, fadeInVideo = false }) {
    try {
      const st = await fs.stat(dstMkv);
      if (st.size > 30_000) return dstMkv;
    } catch {
      // encode below
    }

    const vf = ['scale=1920:1080:flags=bicubic', 'setsar=1', 'fps=24', 'format=yuv420p'];
    if (fadeInVideo) vf.push('fade=t=in:st=0:d=0.30');
    if (fadeOutVideo) vf.push(`fade=t=out:st=${Math.max(0, durationSec - 0.30).toFixed(2)}:d=0.30`);

    const af = [
      'aresample=48000',
      'aformat=sample_rates=48000:channel_layouts=stereo',
      `apad=whole_dur=${durationSec.toFixed(3)}`,
    ];

    await execFileAsync(
      'ffmpeg',
      [
        '-y',
        '-i',
        srcMp4,
        '-t',
        durationSec.toFixed(3),
        '-vf',
        vf.join(','),
        '-af',
        af.join(','),
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '18',
        '-profile:v',
        'high',
        '-level',
        '4.0',
        '-pix_fmt',
        'yuv420p',
        '-r',
        '24',
        '-g',
        '48',
        '-bf',
        '2',
        '-c:a',
        'pcm_s16le',
        '-ar',
        '48000',
        '-ac',
        '2',
        dstMkv,
      ],
      { windowsHide: true }
    );
    return dstMkv;
  }

  async buildDynamicBgmTrack(resolvedSuite, clipRanges, totalDurationSec, destWavPath) {
    const segFiles = [];
    const segSpecs = [];

    const findRange = (predicate) => {
      const matched = clipRanges.filter(predicate);
      if (matched.length === 0) return null;
      return {
        start: matched[0].startSec,
        end: matched[matched.length - 1].endSec,
      };
    };

    const r1 = findRange((c) => /babak\s*1/i.test(c.act));
    const r2Night = findRange(
      (c) => /babak\s*2/i.test(c.act) && /malam|hujan|robot|seragam|mata hati/i.test(c.title)
    );
    const r2Morning3 = findRange(
      (c) =>
        (/babak\s*2/i.test(c.act) && !/malam|hujan|robot|seragam|mata hati/i.test(c.title)) ||
        /babak\s*3/i.test(c.act)
    );
    const r4 = findRange((c) => /babak\s*4/i.test(c.act));

    const end1 = r1 ? r1.end : totalDurationSec * 0.22;
    const end2 = r2Night && r2Night.end > end1 ? r2Night.end : Math.max(end1 + 2, totalDurationSec * 0.42);
    const end3 =
      r2Morning3 && r2Morning3.end > end2 ? r2Morning3.end : Math.max(end2 + 2, totalDurationSec * 0.82);

    const parts = [
      { key: 'Babak 1', track: resolvedSuite.tracksByAct['Babak 1'].localPath, start: 0, end: end1 },
      {
        key: 'Babak 2 Malam',
        track: resolvedSuite.tracksByAct['Babak 2_night'].localPath,
        start: end1,
        end: end2,
      },
      {
        key: 'Babak 2 Pagi & 3',
        track: resolvedSuite.tracksByAct['Babak 2_morning'].localPath,
        start: end2,
        end: end3,
      },
      {
        key: 'Babak 4',
        track: resolvedSuite.tracksByAct['Babak 4'].localPath,
        start: end3,
        end: totalDurationSec,
      },
    ].filter((p) => p.end - p.start > 1.0);

    const tmpDir = path.dirname(destWavPath);
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const segDur = Math.max(2, p.end - p.start);
      const outSeg = path.join(tmpDir, `_bgm_seg_${i}.wav`);
      const fadeOutStart = Math.max(0, segDur - 1.5);
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-stream_loop',
          '-1',
          '-i',
          p.track,
          '-t',
          segDur.toFixed(3),
          '-af',
          `afade=t=in:st=0:d=1.2,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=1.5`,
          '-ar',
          '48000',
          '-ac',
          '2',
          outSeg,
        ],
        { windowsHide: true }
      );
      segFiles.push(outSeg);
      segSpecs.push(p);
    }

    const concatList = path.join(tmpDir, '_bgm_concat.txt');
    await fs.writeFile(
      concatList,
      segFiles.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'),
      'utf8'
    );

    await execFileAsync(
      'ffmpeg',
      ['-y', '-f', 'concat', '-safe', '0', '-i', concatList, '-ar', '48000', '-ac', '2', destWavPath],
      { windowsHide: true }
    );
    return segSpecs;
  }

  async produceFinalFilm(project, options = {}) {
    if (this.running) {
      throw new Error('Proses Auto-Edit & Export Film Final sedang berjalan.');
    }
    this.running = true;
    this.reportProgress(2, 'Menyiapkan workspace Auto-Edit & aset SFX...');

    const {
      bgmId = 'storybook-dynamic',
      customBgmPath = null,
      bgmVolumeDb = -22,
      enableIntro = true,
      enableOutro = true,
      enableSubtitles = true,
      enableChapterBadges = true,
      enableSfx = true,
      autoTrimSilence = true,
    } = options;

    const fps = 24;
    const introFrames = 96; // 4.0s
    const outroFrames = 144; // 6.0s
    const introDurSec = introFrames / fps;
    const outroDurSec = outroFrames / fps;

    const projectSlug = slugify(project.name || 'film_anak');
    const projectOutDir = path.join(this.outputDir, projectSlug);
    const workDir = path.join(projectOutDir, '_postprod');
    await fs.mkdir(workDir, { recursive: true });

    // Ensure remotion-studio/public/clips is absent so Remotion bundles stay <100 KB
    await fs.rm(path.join(this.remotionDir, 'public', 'clips'), { recursive: true, force: true }).catch(() => {});

    try {
      this.log('info', `🎞️ Memulai Auto-Edit & Export Film Final 1080p untuk "${project.name}"...`);
      const sfxDir = await this.ensureSfxAssets();
      const whooshWavPath = path.join(sfxDir, 'whoosh.wav');

      // 1. Locate all available scene MP4s & probe durations + silence/speech islands in parallel
      this.reportProgress(5, 'Memeriksa klip adegan & mendeteksi batas suara...');
      const scenes = project.scenes || [];
      const candidateScenes = [];

      for (let idx = 0; idx < scenes.length; idx++) {
        const scene = scenes[idx];
        const filename = buildSceneFilename(idx, scene.title);
        const fullPath = path.join(projectOutDir, filename);
        try {
          const st = await fs.stat(fullPath);
          if (st.size >= 50_000) {
            candidateScenes.push({ scene, idx, filename, fullPath, fileSize: st.size, mtimeMs: Math.round(st.mtimeMs) });
          }
        } catch {
          this.log('warn', `Melewati Shot ${idx + 1} (${filename}) karena belum ada di folder output.`);
        }
      }

      if (candidateScenes.length === 0) {
        throw new Error('Belum ada file video MP4 scene di folder output untuk diedit.');
      }

      const probedClips = await mapConcurrent(candidateScenes, 4, async (item) => {
        const rawDur = (await getVideoDuration(item.fullPath)) || Number(item.scene.durationSec) || 12;
        const probe = await detectTrimAndSpeech(item.fullPath, rawDur, autoTrimSilence);
        const rawTrimDur = Math.max(2.0, probe.trimEnd - probe.trimStart);
        const durationInFrames = Math.max(48, Math.round(rawTrimDur * fps));
        const exactSegDur = Number((durationInFrames / fps).toFixed(3));
        return {
          id: item.scene.id,
          order: item.idx + 1,
          title: item.scene.title,
          act: item.scene.act || 'Babak 1',
          dialogue: item.scene.dialogue || '',
          filename: item.filename,
          sourceMp4Path: item.fullPath,
          fileSize: item.fileSize,
          mtimeMs: item.mtimeMs,
          hasAudio: probe.hasAudio,
          rawDurationSec: rawDur,
          trimStart: probe.trimStart,
          trimEnd: Number((probe.trimStart + exactSegDur).toFixed(3)),
          trimmedDurationSec: exactSegDur,
          durationInFrames,
          speechIslands: probe.speechIslands,
        };
      });

      let prevAct = null;
      const availableClips = probedClips.map((clip, i) => {
        const isFirstInAct = clip.act !== prevAct;
        prevAct = clip.act;
        return {
          ...clip,
          isFirstInAct,
          isLastClip: i === probedClips.length - 1,
          nextIsNewAct: i < probedClips.length - 1 ? probedClips[i + 1].act !== clip.act : false,
        };
      });

      this.log(
        'success',
        `✅ ${availableClips.length} klip adegan terdeteksi & dianalisis (auto-trim hening: ${autoTrimSilence ? 'Aktif' : 'Mati'}).`
      );

      // 2. Synchronize Indonesian subtitles with detected voice islands
      this.reportProgress(14, 'Menyinkronkan subtitle Bahasa Indonesia...');
      let subtitlesByClip = {};
      if (enableSubtitles) {
        const whisperManifest = path.join(workDir, 'whisper_manifest.json');
        const subsOut = path.join(workDir, 'subtitles.json');
        await fs.writeFile(whisperManifest, JSON.stringify(availableClips, null, 2), 'utf8');

        const pyScript = path.join(this.rootDir, 'src', 'transcribe_subtitles.py');
        try {
          await runCommandWithLogs('python', [pyScript, whisperManifest, subsOut], this.rootDir, (line) =>
            this.log('info', line)
          );
          subtitlesByClip = JSON.parse(await fs.readFile(subsOut, 'utf8'));
        } catch (pyErr) {
          this.log('warn', `Python subtitle sync fallback ke JS internal (${pyErr.message}).`);
          subtitlesByClip = buildSubtitlesFallbackJs(availableClips);
          await fs.writeFile(subsOut, JSON.stringify(subtitlesByClip, null, 2), 'utf8');
        }
      }

      // 3. Keep Remotion src/manifest.json clean (clips: [] so no missing staticFile refs)
      const lessons = [
        '1. Selalu bicara lembut dan sopan kepada orang tua',
        '2. Bantu pekerjaan kecil di rumah dengan hati gembira',
        '3. Selalu doakan Ayah & Ibu setiap hari',
      ];
      const closingNote = 'Yuk peluk Ayah & Ibu hari ini ya!';
      const projectTitle = project.name || 'Pahlawan Super di Rumah Bima';
      const projectSubtitle = 'Kisah Hangat Berbakti kepada Ayah & Ibu';

      await fs.writeFile(
        path.join(this.remotionDir, 'src', 'manifest.json'),
        JSON.stringify(
          {
            projectTitle,
            projectSubtitle,
            fps,
            introFrames,
            outroFrames,
            transitionFrames: 12,
            enableIntro,
            enableOutro,
            enableSubtitles,
            enableChapterBadges,
            enableSfx,
            clips: [],
            lessons,
            closingNote,
          },
          null,
          2
        ),
        'utf8'
      );

      // 4. Render Remotion IntroOnly & OutroOnly (1920x1080 @ 24fps, cached by props hash)
      const chromeExe = await findChromeExecutable();
      const allSegmentMkvs = [];

      if (enableIntro) {
        this.reportProgress(20, 'Merender animasi Pembuka / Intro Judul (Remotion 1080p)...');
        const introProps = { projectTitle, projectSubtitle, enableSfx };
        const introHash = shortHash({ introProps, introFrames, fps });
        const introRawMp4 = path.join(workDir, `intro_raw_${introHash}.mp4`);
        const introMkv = path.join(workDir, `seg_000_intro_${introHash}.mkv`);
        await this.renderRemotionSegmentCached({
          compositionId: 'IntroOnly',
          props: introProps,
          outMp4Path: introRawMp4,
          workDir,
          chromeExe,
          label: 'Intro Pembuka',
        });
        await this.normalizeBookendToMkv({
          srcMp4: introRawMp4,
          dstMkv: introMkv,
          durationSec: introDurSec,
          fadeOutVideo: true,
        });
        allSegmentMkvs.push(introMkv);
      }

      if (enableOutro) {
        this.reportProgress(33, 'Merender animasi Penutup & 3 Pesan Kebaikan (Remotion 1080p)...');
        const outroProps = {
          title: 'Terima Kasih, Ayah & Ibu',
          lessons,
          closingNote,
          enableSfx,
        };
        const outroHash = shortHash({ outroProps, outroFrames, fps });
        const outroRawMp4 = path.join(workDir, `outro_raw_${outroHash}.mp4`);
        const outroMkv = path.join(workDir, `seg_999_outro_${outroHash}.mkv`);
        await this.renderRemotionSegmentCached({
          compositionId: 'OutroOnly',
          props: outroProps,
          outMp4Path: outroRawMp4,
          workDir,
          chromeExe,
          label: 'Outro Penutup',
        });
        await this.normalizeBookendToMkv({
          srcMp4: outroRawMp4,
          dstMkv: outroMkv,
          durationSec: outroDurSec,
          fadeInVideo: true,
        });
        this._cachedOutroMkv = outroMkv;
      }

      // 5. Encode / assemble all 24 scene segments in 1920x1080 @ 24fps with libass overlays & act SFX
      this.reportProgress(45, `Mengolah ${availableClips.length} adegan ke Full HD 1080p + Subtitle...`);
      let finishedScenes = 0;

      const sceneMkvs = await mapConcurrent(availableClips, 2, async (clip, idx) => {
        const cues = subtitlesByClip[clip.id] || [];
        const assContent = buildSegmentAss({
          clip,
          cues,
          enableSubtitles,
          enableChapterBadges,
        });

        const useWhooshSfx = idx > 0 && clip.isFirstInAct && enableSfx;
        const fadeInVideo = (idx === 0 && enableIntro) || (idx > 0 && clip.isFirstInAct);
        const fadeOutVideo = clip.nextIsNewAct || (clip.isLastClip && enableOutro);

        const segHash = shortHash({
          src: clip.filename,
          size: clip.fileSize,
          mtime: clip.mtimeMs,
          ts: clip.trimStart,
          dur: clip.trimmedDurationSec,
          ass: assContent || '',
          useWhooshSfx,
          fadeInVideo,
          fadeOutVideo,
        });

        const segBase = `seg_${String(idx + 1).padStart(3, '0')}_${segHash}`;
        const assFilename = `${segBase}.ass`;
        const dstMkv = path.join(workDir, `${segBase}.mkv`);

        let cachedOk = false;
        try {
          const st = await fs.stat(dstMkv);
          cachedOk = st.size > 30_000;
        } catch {
          cachedOk = false;
        }

        if (!cachedOk) {
          if (assContent) {
            await fs.writeFile(path.join(workDir, assFilename), assContent, 'utf8');
          }

          const segDur = clip.trimmedDurationSec;
          const vfParts = ['scale=1920:1080:flags=bicubic', 'setsar=1', `fps=${fps}`, 'format=yuv420p'];
          if (assContent) {
            // Relative filename with cwd=workDir avoids Windows "D:" colon escaping issues in libass!
            vfParts.push(`ass=${assFilename}`);
          }
          if (fadeInVideo) vfParts.push('fade=t=in:st=0:d=0.28');
          if (fadeOutVideo) vfParts.push(`fade=t=out:st=${Math.max(0, segDur - 0.28).toFixed(2)}:d=0.28`);

          const ffArgs = ['-y', '-ss', String(clip.trimStart), '-t', segDur.toFixed(3), '-i', clip.sourceMp4Path];

          if (!clip.hasAudio) {
            ffArgs.push('-f', 'lavfi', '-t', segDur.toFixed(3), '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
          } else if (useWhooshSfx) {
            ffArgs.push('-i', whooshWavPath);
          }

          ffArgs.push('-vf', vfParts.join(','));

          const fadeOutAudioSt = Math.max(0, segDur - 0.10).toFixed(2);
          if (!clip.hasAudio) {
            ffArgs.push('-map', '0:v:0', '-map', '1:a:0');
          } else if (useWhooshSfx) {
            const fc = [
              `[0:a]aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,afade=t=in:st=0:d=0.10,afade=t=out:st=${fadeOutAudioSt}:d=0.10,apad=whole_dur=${segDur.toFixed(3)}[vo]`,
              `[1:a]aresample=48000,aformat=sample_rates=48000:channel_layouts=stereo,volume=0.38,apad=whole_dur=${segDur.toFixed(3)}[sfx]`,
              `[vo][sfx]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]`,
            ].join(';');
            ffArgs.push('-filter_complex', fc, '-map', '0:v:0', '-map', '[aout]');
          } else {
            const af = [
              'aresample=48000',
              'aformat=sample_rates=48000:channel_layouts=stereo',
              'afade=t=in:st=0:d=0.06',
              `afade=t=out:st=${fadeOutAudioSt}:d=0.10`,
              `apad=whole_dur=${segDur.toFixed(3)}`,
            ].join(',');
            ffArgs.push('-af', af, '-map', '0:v:0', '-map', '0:a:0');
          }

          ffArgs.push(
            '-t',
            segDur.toFixed(3),
            '-threads',
            '2',
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '18',
            '-profile:v',
            'high',
            '-level',
            '4.0',
            '-pix_fmt',
            'yuv420p',
            '-r',
            String(fps),
            '-g',
            '48',
            '-bf',
            '2',
            '-c:a',
            'pcm_s16le',
            '-ar',
            '48000',
            '-ac',
            '2',
            dstMkv
          );

          await execFileAsync('ffmpeg', ffArgs, { cwd: workDir, windowsHide: true });
        }

        finishedScenes += 1;
        const pct = 45 + Math.round((finishedScenes / availableClips.length) * 39);
        this.reportProgress(
          pct,
          `Mengolah adegan Full HD 1080p (${finishedScenes}/${availableClips.length}): ${clip.title}`
        );
        if (finishedScenes % 6 === 0 || finishedScenes === availableClips.length) {
          this.log('info', `🎞️ Segmen 1080p siap: ${finishedScenes}/${availableClips.length} adegan.`);
        }
        return dstMkv;
      });

      allSegmentMkvs.push(...sceneMkvs);
      if (enableOutro && this._cachedOutroMkv) {
        allSegmentMkvs.push(this._cachedOutroMkv);
      }

      // 6. Compute exact additive timeline ranges & write global FINAL_<slug>.srt
      const clipRanges = [];
      let cursorFrames = enableIntro ? introFrames : 0;
      for (const c of availableClips) {
        const startFrame = cursorFrames;
        const endFrame = cursorFrames + c.durationInFrames;
        clipRanges.push({
          ...c,
          startFrame,
          endFrame,
          startSec: Number((startFrame / fps).toFixed(3)),
          endSec: Number((endFrame / fps).toFixed(3)),
        });
        cursorFrames = endFrame;
      }
      const totalVideoFrames = cursorFrames + (enableOutro ? outroFrames : 0);
      const totalDurationSec = Number((totalVideoFrames / fps).toFixed(2));

      const srtEntries = [];
      let srtIdx = 1;
      for (const cr of clipRanges) {
        const cues = subtitlesByClip[cr.id] || [];
        for (const cue of cues) {
          const gStart = cr.startSec + cue.start;
          const gEnd = cr.startSec + cue.end;
          const label = cue.speaker ? `[${cue.speaker}] ${cue.text}` : cue.text;
          srtEntries.push(`${srtIdx++}\n${formatSrtTime(gStart)} --> ${formatSrtTime(gEnd)}\n${label}\n`);
        }
      }
      const finalSrtPath = path.join(projectOutDir, `FINAL_${projectSlug}.srt`);
      await fs.writeFile(finalSrtPath, srtEntries.join('\n'), 'utf8');

      // 7. Prepare BGM & Mix with Lossless Video Concat + Auto-Ducking + -14 LUFS Normalization
      this.reportProgress(87, 'Menyiapkan musik latar (BGM) & mixing Auto-Ducking (-14 LUFS)...');
      const concatListPath = path.join(workDir, '_segments_concat.txt');
      await fs.writeFile(
        concatListPath,
        allSegmentMkvs.map((f) => `file '${f.replace(/\\/g, '/')}'`).join('\n'),
        'utf8'
      );

      const finalMp4Path = path.join(projectOutDir, `FINAL_${projectSlug}_1080p.mp4`);
      let bgmInfoForCredits = 'Tanpa BGM (Audio Asli)';
      let bgmWavPath = null;

      if (customBgmPath) {
        bgmWavPath = path.join(workDir, 'bgm_master.wav');
        const fadeOutStart = Math.max(0, totalDurationSec - 2.5);
        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-stream_loop',
            '-1',
            '-i',
            customBgmPath,
            '-t',
            String(totalDurationSec),
            '-af',
            `afade=t=in:st=0:d=1.5,afade=t=out:st=${fadeOutStart.toFixed(2)}:d=2.5`,
            '-ar',
            '48000',
            '-ac',
            '2',
            bgmWavPath,
          ],
          { windowsHide: true }
        );
        bgmInfoForCredits = `Custom BGM (${path.basename(customBgmPath)})`;
      } else if (bgmId && bgmId !== 'none') {
        const cached = await ensureBgmTrackCached(bgmId, this.bgmCacheDir, (lvl, msg) => this.log(lvl, msg));
        bgmWavPath = path.join(workDir, 'bgm_master.wav');
        if (cached.entry.isDynamicSuite) {
          await this.buildDynamicBgmTrack(cached, clipRanges, totalDurationSec, bgmWavPath);
          const uniqueTracks = new Map();
          for (const t of Object.values(cached.tracksByAct)) {
            uniqueTracks.set(
              t.entry.id,
              `"${t.entry.name}" by ${t.entry.artist} (${t.entry.license} - ${t.entry.licenseUrl})`
            );
          }
          bgmInfoForCredits = Array.from(uniqueTracks.values()).join('\n  - ');
        } else {
          const fadeOutStart = Math.max(0, totalDurationSec - 2.5);
          await execFileAsync(
            'ffmpeg',
            [
              '-y',
              '-stream_loop',
              '-1',
              '-i',
              cached.localPath,
              '-t',
              String(totalDurationSec),
              '-af',
              `afade=t=in:st=0:d=1.5,afade=t=out:st=${fadeOutStart.toFixed(2)}:d=2.5`,
              '-ar',
              '48000',
              '-ac',
              '2',
              bgmWavPath,
            ],
            { windowsHide: true }
          );
          bgmInfoForCredits = `"${cached.entry.name}" by ${cached.entry.artist} (${cached.entry.license} - ${cached.entry.licenseUrl})`;
        }
      }

      this.reportProgress(92, 'Merangkai master MP4 1080p & normalisasi loudness -14 LUFS...');
      if (bgmWavPath) {
        const filterComplex = [
          `[0:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=2[vo_sc][vo_mix]`,
          `[1:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${bgmVolumeDb}dB[bgm_base]`,
          `[bgm_base][vo_sc]sidechaincompress=threshold=0.025:ratio=4.5:attack=40:release=380:makeup=1[bgm_ducked]`,
          `[vo_mix][bgm_ducked]amix=inputs=2:duration=first:dropout_transition=2:normalize=0,loudnorm=I=-14:TP=-1.5:LRA=11[aout]`,
        ].join(';');

        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-f',
            'concat',
            '-safe',
            '0',
            '-i',
            concatListPath,
            '-i',
            bgmWavPath,
            '-filter_complex',
            filterComplex,
            '-map',
            '0:v:0',
            '-map',
            '[aout]',
            '-c:v',
            'copy',
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-ar',
            '48000',
            '-movflags',
            '+faststart',
            finalMp4Path,
          ],
          { windowsHide: true }
        );
      } else {
        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-f',
            'concat',
            '-safe',
            '0',
            '-i',
            concatListPath,
            '-c:v',
            'copy',
            '-af',
            'loudnorm=I=-14:TP=-1.5:LRA=11',
            '-c:a',
            'aac',
            '-b:a',
            '192k',
            '-ar',
            '48000',
            '-movflags',
            '+faststart',
            finalMp4Path,
          ],
          { windowsHide: true }
        );
      }

      // 8. Generate clean subtitle-free Thumbnail 16:9 (1920x1080), QA frames, Credits & YouTube Upload Kit
      this.reportProgress(97, 'Membuat Thumbnail 16:9 & YouTube Upload Kit...');
      const thumbPath = path.join(projectOutDir, 'THUMBNAIL_16x9.png');
      const heroClip =
        availableClips.find((c) => /jubah pahlawan|penutup hangat/i.test(c.title)) || availableClips[0];
      const heroSampleSec = Math.min(Math.max(1.0, heroClip.rawDurationSec * 0.45), heroClip.rawDurationSec - 0.5);
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-ss',
          heroSampleSec.toFixed(2),
          '-i',
          heroClip.sourceMp4Path,
          '-vf',
          'scale=1920:1080:flags=lanczos',
          '-frames:v',
          '1',
          thumbPath,
        ],
        { windowsHide: true }
      );

      const qaFrame1 = path.join(workDir, 'qa_intro.png');
      const qaFrame2 = path.join(workDir, 'qa_mid.png');
      const qaFrame3 = path.join(workDir, 'qa_outro.png');
      await execFileAsync(
        'ffmpeg',
        ['-y', '-ss', '2.2', '-i', finalMp4Path, '-frames:v', '1', qaFrame1],
        { windowsHide: true }
      ).catch(() => {});
      await execFileAsync(
        'ffmpeg',
        ['-y', '-ss', String(((enableIntro ? introDurSec : 0) + 1.5).toFixed(1)), '-i', finalMp4Path, '-frames:v', '1', qaFrame2],
        { windowsHide: true }
      ).catch(() => {});
      await execFileAsync(
        'ffmpeg',
        ['-y', '-ss', String(Math.max(1, totalDurationSec - 2.5).toFixed(1)), '-i', finalMp4Path, '-frames:v', '1', qaFrame3],
        { windowsHide: true }
      ).catch(() => {});

      const chapterLines = [];
      if (enableIntro) chapterLines.push(`00:00 Pembukaan — ${projectTitle}`);
      for (const cr of clipRanges) {
        if (cr.isFirstInAct) {
          chapterLines.push(`${formatYtTimestamp(cr.startSec)} ${cr.act}: ${cr.title}`);
        }
      }
      if (enableOutro) {
        const outroStart = Math.max(0, totalDurationSec - outroDurSec);
        chapterLines.push(`${formatYtTimestamp(outroStart)} Pesan Kebaikan & Penutup`);
      }

      const uploadKitPath = path.join(projectOutDir, 'YOUTUBE_UPLOAD_KIT.md');
      const uploadKitMd = `# Paket Upload YouTube — ${project.name}

## 1. File Siap Upload
- **Video Final (Full HD 1080p, -14 LUFS):** \`FINAL_${projectSlug}_1080p.mp4\`
- **Subtitle Indonesia (Closed Captions):** \`FINAL_${projectSlug}.srt\`
- **Thumbnail 16:9:** \`THUMBNAIL_16x9.png\`

## 2. Pilihan Judul Video (Ramah Anak & Orang Tua)
1. **Pahlawan Super di Rumah Bima! | Cerita Anak Pentingnya Berbakti kepada Ayah & Ibu**
2. **Rahasia Kekuatan Ayah & Ibu — Animasi Edukasi Anak Usia Dini**
3. **3 Cara Sederhana Berbakti ke Orang Tua | Film Animasi Anak Indonesia**

## 3. Deskripsi YouTube Siap Copy-Paste
Ternyata pahlawan super sesungguhnya bukan cuma di televisi—mereka ada di rumah kita sendiri: **Ayah dan Ibu**! ❤️

Lewat kisah **Bima** dan kucing lucunya **Milo**, adik-adik usia 5–10 tahun diajak memahami kenapa menyayangi dan berbakti kepada kedua orang tua itu penting, lengkap dengan **3 cara sederhana** yang bisa langsung dilakukan setiap hari:
1. Selalu bicara lembut dan sigap saat dipanggil
2. Membantu pekerjaan kecil dengan hati gembira
3. Selalu mendoakan Ayah dan Ibu setiap hari

### Chapters
${chapterLines.join('\n')}

### Tags
\`cerita anak islami, film animasi anak indonesia, berbakti kepada orang tua, edukasi anak usia dini, dongeng anak sebelum tidur, pahlawan super di rumah bima\`

## 4. Lisensi Audio & Musik (Bebas Klaim)
- **BGM:**
  - ${bgmInfoForCredits}
- **SFX Transisi:**
  - Whoosh ("Whoosh" by qubodup) & Pop ("POP SFX Neutral" by ethernel0) — CC0 1.0 Universal
`;
      await fs.writeFile(uploadKitPath, uploadKitMd, 'utf8');

      const creditsPath = path.join(projectOutDir, 'CREDITS.txt');
      await fs.writeFile(
        creditsPath,
        `AUDIO CREDITS — ${project.name}\n\nBGM:\n  - ${bgmInfoForCredits}\n\nSFX:\n  - Whoosh by qubodup (CC0 1.0)\n  - POP SFX Neutral by ethernel0 (CC0 1.0)\n`,
        'utf8'
      );

      const finalStat = await fs.stat(finalMp4Path);
      const finalDur = await getVideoDuration(finalMp4Path);
      const result = {
        finalMp4Path,
        finalMp4Url: `/output/${encodeURIComponent(projectSlug)}/${encodeURIComponent(`FINAL_${projectSlug}_1080p.mp4`)}`,
        srtPath: finalSrtPath,
        srtUrl: `/output/${encodeURIComponent(projectSlug)}/${encodeURIComponent(`FINAL_${projectSlug}.srt`)}`,
        thumbPath,
        thumbUrl: `/output/${encodeURIComponent(projectSlug)}/THUMBNAIL_16x9.png`,
        uploadKitPath,
        uploadKitUrl: `/output/${encodeURIComponent(projectSlug)}/YOUTUBE_UPLOAD_KIT.md`,
        durationSec: Number((finalDur || totalDurationSec).toFixed(2)),
        sizeMb: Number((finalStat.size / (1024 * 1024)).toFixed(2)),
        clipCount: availableClips.length,
        chapters: chapterLines,
        qaFrames: [qaFrame1, qaFrame2, qaFrame3],
      };

      this.lastResult = result;
      this.reportProgress(100, 'Film Final 1080p selesai & siap diupload!');
      this.log(
        'success',
        `🎉 FILM FINAL SIAP UPLOAD! ${path.basename(finalMp4Path)} (${result.sizeMb} MB, ${result.durationSec} dtk) + .srt + Thumbnail + YouTube Kit!`
      );
      return result;
    } finally {
      this.running = false;
      this.progress = { ...this.progress, running: false };
    }
  }
}

export { BGM_CATALOG };
