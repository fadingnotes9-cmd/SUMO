# SUMO

**SUMO** adalah aplikasi manajer multi-akun AI: banyak akun AI dalam satu
aplikasi, dengan grup antar-AI yang saling sadar siapa saja anggota grupnya.
Besar dan kuat — satu ring untuk semua akun AI kamu.

Layanan yang didukung:

- **Muse** — WebView resmi per akun, plus jalur protokol native (lihat
  peringatan risiko di bawah).
- **ChatGPT** — jalur ChatGPT Dot dan/atau situs kustom chatgpt.com yang
  terisolasi per akun.
- **Claude** — situs kustom claude.ai terisolasi per akun (WebView resmi).
- **Gemini** — situs kustom gemini.google.com terisolasi per akun (WebView
  resmi).
- **API / CLI eksternal** — API OpenAI-compatible dengan kunci API milik
  sendiri (mis. OpenAI, DeepSeek, OpenRouter, Google AI Studio) dan CLI
  lokal; bisa ikut grup.
- **Situs kustom** — situs apa pun sebagai profil WebView terisolasi.

Hark, Cue, dan Doubao **tidak** didukung di SUMO.

## Kantor SUMO (Fase 1)

- **Bahasa Indonesia** adalah bahasa bawaan aplikasi (Inggris dan Mandarin
  tetap bisa dipilih di Pengaturan).
- **Kesadaran grup**: tiap anggota menerima daftar anggota + peran + siapa
  mandornya, plus transkrip berlabel nama sejak giliran terakhirnya, jadi
  perintah "anggota B, tanggapi anggota A" benar-benar bekerja.
- **Mandor**: mode grup "Mandor" punya satu mandor tetap pilihan pemilik
  (bisa diganti kapan saja; pergantian diumumkan di grup). Mandor memecah
  perintah pemilik, menugaskan anggota, memeriksa laporan, dan merangkum.
  Pemilik tetap bisa menyela dan menugaskan anggota langsung dengan @mention.
- **Install skill antar-anggota**: simpan paket skill di "Skill bersama"
  grup, lalu kirim `/pasang-skill <nama> @anggota`. Anggota memasang di
  ruangnya, menguji, dan melaporkan TERPASANG/GAGAL ke grup. Paket yang
  terdeteksi mengandung kredensial ditolak; kunci API disiapkan per akun.
- **Anggota campuran**: Muse, API OpenAI-compatible (mis. DeepSeek),
  ChatGPT, Claude, dan Gemini bisa satu grup. Anggota WebView
  (Claude/Gemini) di HP terbatas: grup mobile hanya menerima anggota
  Protokol Langsung atau API.

## Asal dan atribusi

SUMO adalah fork yang dirombak dari
[multi-agent-account-manager](https://github.com/ldjx7/multi-agent-account-manager)
oleh **ldjx7**, berlisensi **Apache License 2.0**. Terima kasih kepada penulis
upstream atas fondasinya. Teks lisensi lengkap ada di `LICENSE`; atribusi dan
penanda perubahan ada di `NOTICE`. SUMO bukan produk ldjx7 dan tidak
berafiliasi dengan penulis upstream, Meta, OpenAI, Anthropic, maupun Google.

## Peringatan risiko — baca sebelum login

- **Jalur protokol native** (Muse, ChatGPT Dot) adalah klien tidak resmi yang
  meniru klien web. Risiko deteksi/pembatasan akun itu nyata dan tidak bisa
  dihilangkan selama jalur ini dipakai — apalagi digabung multi-akun dan
  proxy/rotasi IP. Untuk akun utama, gunakan mode WebView resmi saja;
  nyalakan jalur native per akun hanya dengan sadar risikonya.
- **Multi-akun** sendiri bisa melanggar ketentuan layanan sebagian penyedia
  AI. Keputusan dan akibatnya ada di tangan pengguna.
- Fitur berisiko (auto-approve, computer-use/browser bridge, proxy/rotasi IP,
  sync) dipertahankan dari upstream dengan pengerasan bertahap dan default
  mati. Jangan menyalakannya untuk akun yang tidak siap kamu relakan.

## Kepercayaan dan update

SUMO tidak menumpang infrastruktur penulis upstream: updater hanya percaya
rilis repo SUMO sendiri
([fadingnotes9-cmd/sumo](https://github.com/fadingnotes9-cmd/sumo)), paket
update hanya dipasang bila SHA-256-nya ada dan cocok, cek update bisa
dimatikan dari toggle di aplikasi (atau total lewat
`SUMO_DISABLE_UPDATE_CHECK=1`), dan konten komunitas bersifat statis tanpa
QR/tautan pihak luar. Verifikasi tanda tangan kriptografis dengan kunci
tertanam belum siap dan masih jadi pekerjaan sebelum distribusi publik.

## Status: Fase 0

Versi `0.1.0`, identifier `id.bagus.sumo`. Fase 0 adalah tahap pemutusan
kepercayaan ke infrastruktur penulis, penggantian identitas menjadi SUMO,
dan pengerasan keamanan (enkripsi penyimpanan secret, gerbang PIN untuk
fitur berisiko, dan seterusnya). **Belum siap untuk akun penting** sampai
seluruh pengerasan Fase 0 selesai dan terverifikasi. Ikon saat ini masih
placeholder (`public/logos/app-logo.svg`); PNG ikon digenerate saat build CI.

## Lisensi

Apache License 2.0 — lihat `LICENSE` dan `NOTICE`.
