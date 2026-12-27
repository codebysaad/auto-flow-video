import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Curated kid-friendly & family storybook BGM catalog (Mixkit Stock Music Free License).
 * Verified from Mixkit JSON-LD & https://mixkit.co/license/#musicFree:
 * Free for YouTube, social media, education, commercial & non-commercial videos.
 */
export const BGM_CATALOG = [
  {
    id: 'storybook-dynamic',
    name: 'Paket Dinamis 4 Babak (Rekomendasi Utama)',
    artist: 'Ahjay Stelino, Diego Nava & Michael Ramir C.',
    mood: 'Otomatis berganti mood tiap babak: Ceria -> Piano Haru Malam -> Akustik Pagi -> Penutup Hangat',
    durationLabel: 'Auto-fit 5 menit',
    license: 'Mixkit Stock Music Free License',
    licenseUrl: 'https://mixkit.co/license/#musicFree',
    isDynamicSuite: true,
    actMap: {
      'Babak 1': 'playful',
      'Babak 2_night': 'forever-love',
      'Babak 2_morning': 'walking-in-the-park',
      'Babak 3': 'walking-in-the-park',
      'Babak 4': 'my-little-star',
    },
    previewId: 'my-little-star',
  },
  {
    id: 'my-little-star',
    name: 'My Little Star (Ceria Hangat Dongeng Anak)',
    artist: 'Michael Ramir C.',
    mood: 'Children, Uplifting, Keyboard & Mallets — hangat penuh harapan',
    durationLabel: '2:16 (loop halus)',
    url: 'https://assets.mixkit.co/music/1037/1037.mp3',
    sourceUrl: 'https://mixkit.co/free-stock-music/children/',
    license: 'Mixkit Stock Music Free License',
    licenseUrl: 'https://mixkit.co/license/#musicFree',
  },
  {
    id: 'playful',
    name: 'Playful (Ceria & Lincah Anak-Anak)',
    artist: 'Ahjay Stelino',
    mood: 'Children, Bright, Happy — cocok untuk cerita anak penuh energi',
    durationLabel: '2:31 (loop halus)',
    url: 'https://assets.mixkit.co/music/10/10.mp3',
    sourceUrl: 'https://mixkit.co/free-stock-music/children/',
    license: 'Mixkit Stock Music Free License',
    licenseUrl: 'https://mixkit.co/license/#musicFree',
  },
  {
    id: 'forever-love',
    name: 'Forever Love (Haru & Menyentuh Keluarga)',
    artist: 'Ahjay Stelino',
    mood: 'Film Score, Warm Flute & Mallets — emosional lembut tentang kasih orang tua',
    durationLabel: '1:51 (loop halus)',
    url: 'https://assets.mixkit.co/music/38/38.mp3',
    sourceUrl: 'https://mixkit.co/free-stock-music/lullabies/',
    license: 'Mixkit Stock Music Free License',
    licenseUrl: 'https://mixkit.co/license/#musicFree',
  },
  {
    id: 'walking-in-the-park',
    name: 'Walking in the Park (Akustik Santai Pagi)',
    artist: 'Diego Nava',
    mood: 'Folk Pop, Acoustic Guitar & Piano — cerah, santai, ramah keluarga',
    durationLabel: '1:35 (loop halus)',
    url: 'https://assets.mixkit.co/music/529/529.mp3',
    sourceUrl: 'https://mixkit.co/free-stock-music/warm/',
    license: 'Mixkit Stock Music Free License',
    licenseUrl: 'https://mixkit.co/license/#musicFree',
  },
  {
    id: 'lullaby-night',
    name: 'Lullaby Night (Tenang Pengantar Tidur)',
    artist: 'Diego Nava',
    mood: 'Acoustic Guitar & Soft Piano — sangat kalem, cocok agar dialog 100% menonjol',
    durationLabel: '1:43 (loop halus)',
    url: 'https://assets.mixkit.co/music/531/531.mp3',
    sourceUrl: 'https://mixkit.co/free-stock-music/warm/',
    license: 'Mixkit Stock Music Free License',
    licenseUrl: 'https://mixkit.co/license/#musicFree',
  },
  {
    id: 'none',
    name: 'Tanpa BGM (Audio & Foley Asli Saja)',
    artist: '-',
    mood: 'Hanya suara dialog & ambient natural hasil Google Flow + normalisasi -14 LUFS',
    durationLabel: '-',
    license: 'Original Output',
  },
];

export async function ensureBgmTrackCached(trackId, cacheDir, logger = () => {}) {
  if (!trackId || trackId === 'none') return null;

  const entry = BGM_CATALOG.find((t) => t.id === trackId);
  if (!entry) {
    throw new Error(`Track BGM "${trackId}" tidak ditemukan di katalog.`);
  }

  if (entry.isDynamicSuite) {
    const resolved = {};
    for (const [actKey, subId] of Object.entries(entry.actMap)) {
      resolved[actKey] = await ensureBgmTrackCached(subId, cacheDir, logger);
    }
    return { entry, tracksByAct: resolved };
  }

  await fs.mkdir(cacheDir, { recursive: true });
  const localPath = path.join(cacheDir, `${entry.id}.mp3`);

  try {
    const st = await fs.stat(localPath);
    if (st.size > 50_000) {
      return { entry, localPath };
    }
  } catch {
    // download below
  }

  logger('info', `🎵 Mengunduh BGM "${entry.name}" (${entry.license})...`);
  const res = await fetch(entry.url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  if (!res.ok) {
    throw new Error(`Gagal mengunduh BGM "${entry.name}": HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 50_000) {
    throw new Error(`File BGM "${entry.name}" terlalu kecil atau rusak.`);
  }
  await fs.writeFile(localPath, buf);
  logger('success', `🎵 BGM "${entry.name}" tersimpan (${(buf.length / (1024 * 1024)).toFixed(2)} MB).`);
  return { entry, localPath };
}
