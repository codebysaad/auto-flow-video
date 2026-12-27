# Flow Director Studio

Aplikasi lokal untuk sutradara film animasi yang mengotomatiskan proses produksi **scene per scene** di **Google Flow** menggunakan **Playwright + profil Google Chrome lokal** serta **FFmpeg** untuk estafet *Last Frame → Start Frame*.

## Fitur Utama
- **Antarmuka Web Lokal (`http://localhost:3456`)**: Tambah/edit/hapus scene, impor CSV/JSON, ekspor JSON, dan sudah dilengkapi preset 24 shot film *"Pahlawan Super di Rumah Bima"* (±5 menit).
- **1 Output per Scene (Hemat Token)**: Pengaturan otomatis memastikan output = 1 video per prompt dengan prompt super mendetail (voice, latar tempat, waktu, adegan, ekspresi, kamera, dialog).
- **Unduh & Rename Otomatis Berurutan**: Seluruh video tersimpan rapi di `output/<nama-proyek>/01_...mp4`, `02_...mp4`, dst.
- **Estafet *Last Frame → Start Frame* Otomatis (FFmpeg)**: Untuk scene yang ditandai `Estafet Frame`, frame terakhir video sebelumnya otomatis diekstrak ke `_frames/<NN>_last.png` lalu diunggah sebagai *Start Frame* scene berikutnya.
- **Kalibrasi UI Tanpa Menghabiskan Kredit (`Pindai UI`)**: Memindai tombol & input aktual di *workspace* proyek Google Flow yang sudah login (0 kredit) dan menyimpan ke `data/selectors.json`.
- **Mode Dry-Run, Resume, Jeda/Lanjut, & Proteksi Verifikasi Manual**: Jika muncul halaman login/CAPTCHA, antrean otomatis jeda dan menunggu Anda menyelesaikannya di jendela Chrome.
- **Auto-Edit & Export Film Final (Remotion + FFmpeg 1080p)**:
  - Auto-trim hening awal/akhir klip (`silencedetect`),
  - Animasi Intro judul, Badge Babak, & Outro pesan kebaikan berbasis **Remotion** (`1920×1080 @ 24fps`),
  - Subtitle Bahasa Indonesia tersinkronisasi ucapan via **Whisper** (`faster-whisper`) + ekspor file `.srt`,
  - 5 pilihan BGM bebas copyright (**Mixkit Stock Music Free License**) + Paket Dinamis 4 Babak dengan preview audio langsung & **auto-ducking** (`sidechaincompress`) + normalisasi **`-14 LUFS`**,
  - Menghasilkan `FINAL_<proyek>_1080p.mp4`, `FINAL_<proyek>.srt`, `THUMBNAIL_16x9.png`, `CREDITS.txt`, dan `YOUTUBE_UPLOAD_KIT.md` (termasuk timestamps YouTube Chapters).

## Cara Menjalankan
1. Jalankan `Start_Flow_Director_Studio.bat` atau lewat terminal:
   ```powershell
   npm start
   ```
2. Buka `http://localhost:3456`.
3. **Langkah 1:** Klik **Buka Chrome ke Google Flow**, login manual dengan akun Google Anda, lalu buka/buat 1 proyek Google Flow.
4. **Langkah 2:** Klik **Pindai UI (0 Kredit)** untuk mengkalibrasi tombol prompt, settings, start frame, dan download.
5. **Langkah 3:** Uji dulu dengan **Dry-Run (0 Kredit)** atau tombol **▶ 1 Shot** pada Shot 01, lalu klik **Mulai Render Semua**.
