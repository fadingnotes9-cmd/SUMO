# SUMO 0.6.1 — Catatan Rilis (Paket Final 0.5)

Tanggal: 12 Desember 2026 · Android (arm64) · Pasang menimpa versi
sebelumnya, data utuh, tanpa uninstall.

## Yang baru

- **Statistik aktivitas 7 hari** (Kantor → Statistik): total pesan grup,
  rata-rata per hari, perintah mandor, hari tersibuk, grafik batang pesan
  per hari dan per anggota. Hari sebelum pencatatan pertama ditandai
  "belum tercatat", bukan nol karangan.
- **Cek IP** (Kantor → Statistik): IP publik perangkat dan IP keluar per
  akun (termasuk lewat proxy/kolam proxy akun itu), dengan lokasi dan
  latensi. Pemeriksaan hanya berjalan saat tombol ditekan; backend
  bertanya ke ipinfo.io (cadangan api.ipify.org) dan hasil hanya tampil
  di perangkat, tidak disimpan.
- **Mode jaga slot**: sinkron kuota tiap 5 menit selama aplikasi berjalan
  + WakeLock layar bila didukung. Bukan foreground service Android —
  penjagaan berhenti bila aplikasi ditutup/dibunuh sistem.
- **Panduan mulai 5 menit** Bahasa Indonesia untuk pengguna baru
  (tambah akun, grup + mandor, avatar/skill/token, PIN + cadangan),
  bisa dibuka lagi dari Kantor → Statistik.
- **Keamanan token dijelaskan apa adanya** di Kantor → Keamanan:
  data akun terenkripsi AES-256-GCM di perangkat, kunci API peserta
  terenkripsi frasa vault, PIN tersimpan sebagai hash, cadangan ekspor
  daftar-izin tanpa kredensial. Batas jujur: kunci data akun belum
  Android Keystore.

## Yang sudah ada dari tahap 0.5 sebelumnya

- Avatar anggota tiga lapis (foto galeri, preset, aksen warna).
- Monitor Token ketuk-kartu (mingguan + tambahan, cap terakhir diperbarui).
- Ekspor-impor cadangan terenkripsi `.sumo-backup`.
- Panel Kantor pekat di mode ringan, panel bawah grup ramping.

## Risiko yang dinyatakan terbuka

- Jalur protokol native Muse (Direct Protocol) adalah klien tidak resmi;
  ada risiko pembatasan akun. Akun utama disarankan tetap mode Web,
  Direct Protocol hanya untuk akun pekerja.
- Uji kestabilan 7 hari pemakaian harian sedang berjalan dan belum
  dinyatakan lolos.

## Unduh

APK resmi hanya dari halaman Releases repo ini:
https://github.com/fadingnotes9-cmd/SUMO/releases
