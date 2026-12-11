# CI SUMO — Build APK Android

Build APK hanya jalan di GitHub Actions (VM lokal tidak punya Rust/JDK/Android
SDK). Repo target: `fadingnotes9-cmd/sumo` (publik, menit CI gratis).

## Workflow yang ada

| Workflow | Pemicu | Fungsi |
|---|---|---|
| `.github/workflows/android-apk.yml` | Manual (`workflow_dispatch`) + push tag `v*` | **Jalur resmi Fase 0.** Build APK Android arm64, upload artifact; pada tag juga membuat GitHub Release berisi APK. |
| `.github/workflows/release.yml` | Manual saja | Warisan upstream: desktop macOS/Windows + Android universal + iOS + `latest.json`. Pemicu tag dimatikan agar tidak membakar CI dan tidak berebut Release dengan `android-apk.yml`. Jangan dipakai sebelum nama artefak disesuaikan dan secret keystore diisi. |
| `.github/workflows/sync-server-docker.yml` | Manual saja | Warisan upstream: image Docker sync-server, sekarang diarahkan ke `ghcr.io/fadingnotes9-cmd/sumo-sync-server` (bukan lagi namespace penulis). Jalankan hanya bila relay self-host diputuskan dipakai. |

## Cara memicu build

Catatan: tombol manual hanya muncul setelah `android-apk.yml` ada di branch
default repo GitHub.

**Manual (untuk uji build):**

1. Buka repo di GitHub → tab **Actions** → **Android APK** → **Run workflow**.
2. Pilih tipe build: `release` (bawaan, dioptimasi — ini yang dipasang di HP)
   atau `debug` (hanya troubleshooting, terasa lemot).
3. Tunggu run hijau (±belasan menit pada build pertama; cache Rust membuat
   run berikutnya lebih cepat).

**Lewat tag (untuk rilis yang dibagikan):**

```bash
git tag v0.1.0
git push origin v0.1.0
```

Build tag selalu tipe `release` dan otomatis membuat GitHub Release
`SUMO v0.1.0` berisi `sumo-android-arm64.apk` + `SHA256SUMS.txt`.

## Cara Bagus mengunduh dan memasang APK

- **Dari Release (paling gampang):** buka halaman **Releases** repo →
  rilis terbaru → unduh `sumo-android-arm64.apk` langsung dari HP.
- **Dari artifact run manual:** Actions → run yang hijau → bagian
  **Artifacts** → `sumo-android-arm64-<nomor>` (berisi APK, `signing.txt`,
  `SHA256SUMS.txt`; tersimpan 30 hari; unduh artifact butuh login GitHub).
- Pasang: buka berkas APK di HP, izinkan "pasang dari sumber ini" bila
  diminta. Bila Android menolak karena tanda tangan berbeda dari versi
  terpasang, uninstall SUMO lama dulu lalu pasang yang baru (data lama
  hilang) — lihat soal penandatanganan di bawah.

## Penandatanganan

- **Fase 0 (sekarang):** belum ada keystore rilis. APK `release` tetap
  dioptimasi, lalu ditandatangani keystore debug *ephemeral* yang dibuat di
  runner. Akibatnya tanda tangan berubah tiap build: APK baru tidak bisa
  menimpa instalasi lama, harus uninstall dulu. Cukup untuk uji di HP
  sendiri, **bukan** untuk distribusi.
- **Jalur rilis asli (Fase 3):** buat keystore sekali, simpan aman di luar
  repo (jangan pernah commit `*.keystore`), lalu isi 4 secret repo
  (Settings → Secrets and variables → Actions):
  `ANDROID_KEYSTORE_BASE64` (isi keystore di-base64),
  `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
  Workflow yang sama otomatis memakai keystore asli begitu secret ada —
  tidak perlu mengubah workflow. Sejak saat itu update bisa menimpa
  instalasi lama, dan keystore yang sama wajib dipakai selamanya
  (kehilangan keystore = pengguna harus uninstall untuk update).

## Isi build (ringkas)

Runner `ubuntu-24.04`: Node 22, JDK 17 (Temurin), Go 1.25 (wajib untuk
`mobile-sing-box` yang dibangun task Gradle plugin), Android SDK
platform 36/37 + build-tools 37.0.0 + NDK 28.2.13676358 (mengikuti
`release.yml` upstream yang terbukti), Rust stable target
`aarch64-linux-android` saja (arm64; armv7 ditambah hanya bila ada HP
32-bit nyata). Urutan: `npm ci` → generate ikon PNG dari
`public/logos/app-logo.svg` (`tauri icon`; gagal = peringatan, lanjut dengan
ikon ter-commit) → `tauri android init` bila `src-tauri/gen/android` belum
ada (memang tidak di-commit) → `tauri android build --apk --target aarch64`
(`beforeBuildCommand` menjalankan `scripts/sync-android-resources.mjs` +
`npm run build`) → tanda tangan + `apksigner verify` → artifact/Release.
