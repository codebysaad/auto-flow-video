import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);

export async function checkFfmpeg() {
  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-version'], { windowsHide: true });
    const firstLine = stdout.split(/\r?\n/)[0] || 'ffmpeg available';
    return { available: true, version: firstLine.trim() };
  } catch {
    return { available: false, version: null };
  }
}

export async function getVideoDuration(videoPath) {
  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v', 'error',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        videoPath,
      ],
      { windowsHide: true }
    );
    const parsed = Number.parseFloat(stdout.trim());
    return Number.isFinite(parsed) ? Number(parsed.toFixed(2)) : null;
  } catch {
    return null;
  }
}

/**
 * Extracts the crisp last frame of an MP4 clip as PNG for Google Flow
 * "Last Frame -> Start Frame" continuity.
 */
export async function extractLastFrame(videoPath, outputPngPath) {
  await fs.mkdir(path.dirname(outputPngPath), { recursive: true });

  const offsets = ['-0.12', '-0.35', '-0.8'];
  let lastError = null;

  for (const offset of offsets) {
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-sseof', offset,
          '-i', videoPath,
          '-update', '1',
          '-frames:v', '1',
          '-q:v', '2',
          outputPngPath,
        ],
        { windowsHide: true }
      );
      const stat = await fs.stat(outputPngPath);
      if (stat.size > 0) {
        return outputPngPath;
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(
    `Gagal mengekstrak frame terakhir dari ${path.basename(videoPath)}: ${lastError?.message || 'unknown error'}`
  );
}
