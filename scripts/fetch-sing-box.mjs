import { chmodSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";

// SUMO Fase 0 (P5): versi dipin DAN arsip wajib cocok dengan SHA-256 yang
// dipin di bawah. Upstream tidak menerbitkan berkas checksum, jadi hash
// diambil dari digest aset GitHub API (field `digest` per aset rilis
// v1.11.4) lalu ditulis di sini oleh maintainer. Selama hash target masih
// kosong, fetch GAGAL TERTUTUP (fail-closed) dan mencetak hash aktual
// arsip yang diunduh agar maintainer bisa memverifikasinya terhadap digest
// GitHub API sebelum meminnya — jangan memin hash tanpa verifikasi itu.
// Catatan 0.4 (12 Des 2026): hash DIPIN. Rilis v1.11.4 upstream tidak
// punya field `digest` di GitHub API dan tidak menerbitkan berkas
// checksum, jadi hash di bawah adalah TOFU (trust on first use): arsip
// diunduh dari URL rilis resmi SagerNet/sing-box, ukurannya cocok persis
// dengan ukuran aset di GitHub API (darwin-arm64 11655940, darwin-amd64
// 12364459, windows-amd64 12641770 byte), lalu SHA-256-nya dipin di sini.
// Sejak dipin, fetch menolak arsip yang hash-nya berubah (fail-closed).
const SING_BOX_VERSION = "1.11.4";
const EXPECTED_ARCHIVE_SHA256 = {
  "aarch64-apple-darwin": "f4349633befd75c972a5a958cbfb6236a1e20b585425ae7c3ec73e5fa29217c5",
  "x86_64-apple-darwin": "ba5ee4d4630b6cb36c24f0f33d7f9b790b185eceebc74818ca6ff1283bd5e94b",
  "x86_64-pc-windows-msvc": "8a681dbd6fa84f03d41e9e8637a8ff4df3d1d209556585ebf004b48325f9d70e",
};
const TARGET_ASSETS = {
  "aarch64-apple-darwin": {
    archive: `sing-box-${SING_BOX_VERSION}-darwin-arm64.tar.gz`,
    binName: "sing-box",
    outName: "sing-box-aarch64-apple-darwin",
    isZip: false,
  },
  "x86_64-apple-darwin": {
    archive: `sing-box-${SING_BOX_VERSION}-darwin-amd64.tar.gz`,
    binName: "sing-box",
    outName: "sing-box-x86_64-apple-darwin",
    isZip: false,
  },
  "x86_64-pc-windows-msvc": {
    archive: `sing-box-${SING_BOX_VERSION}-windows-amd64.zip`,
    binName: "sing-box.exe",
    outName: "sing-box-x86_64-pc-windows-msvc.exe",
    isZip: true,
  },
};

function defaultHostTargets() {
  if (process.platform === "darwin") {
    return process.arch === "arm64" ? ["aarch64-apple-darwin"] : ["x86_64-apple-darwin"];
  }
  if (process.platform === "win32") {
    return ["x86_64-pc-windows-msvc"];
  }
  return [];
}

function parseTargetsArg(argv) {
  const idx = argv.indexOf("--targets");
  if (idx >= 0 && argv[idx + 1]) {
    return argv[idx + 1]
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return defaultHostTargets();
}

async function fetchBinaryForTarget(target, binDir) {
  const spec = TARGET_ASSETS[target];
  if (!spec) {
    throw new Error(`Unsupported sing-box target triple: ${target}`);
  }
  const destPath = join(binDir, spec.outName);
  // SUMO Fase 0 (P5): tidak ada jalan pintas "binary sudah ada" tanpa
  // verifikasi; selalu unduh arsip versi terpin dan verifikasi hash-nya.

  const url = `https://github.com/SagerNet/sing-box/releases/download/v${SING_BOX_VERSION}/${spec.archive}`;
  console.log(`[sing-box] downloading ${url}`);
  const resp = await fetch(url, { redirect: "follow" });
  if (!resp.ok) {
    throw new Error(`Failed to download ${url}: HTTP ${resp.status}`);
  }
  const bytes = Buffer.from(await resp.arrayBuffer());
  const actualSha256 = createHash("sha256").update(bytes).digest("hex");
  const expectedSha256 = (EXPECTED_ARCHIVE_SHA256[target] || "").trim().toLowerCase();
  if (!expectedSha256) {
    throw new Error(
      `[sing-box] SHA-256 untuk ${spec.archive} belum dipin di scripts/fetch-sing-box.mjs. ` +
        `Hash aktual arsip yang diunduh: ${actualSha256}. ` +
        `Verifikasi terhadap digest aset GitHub API rilis v${SING_BOX_VERSION}, lalu pin hash tersebut. Fetch ditolak (fail-closed).`
    );
  }
  if (actualSha256 !== expectedSha256) {
    throw new Error(
      `[sing-box] SHA-256 ${spec.archive} tidak cocok: diharapkan ${expectedSha256}, aktual ${actualSha256}. Fetch ditolak.`
    );
  }
  console.log(`[sing-box] sha256 verified: ${spec.archive} ${actualSha256}`);
  const tmpDir = join(binDir, `.tmp-${target}`);
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });

  const archivePath = join(tmpDir, spec.archive);
  const { writeFileSync, copyFileSync } = await import("node:fs");
  writeFileSync(archivePath, bytes);

  try {
    if (spec.isZip) {
      if (process.platform === "win32") {
        try {
          execFileSync("tar", ["-xf", archivePath, "-C", tmpDir], { stdio: "inherit" });
        } catch {
          execFileSync(
            "powershell",
            [
              "-NoProfile",
              "-Command",
              `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${archivePath.replaceAll("'", "''")}', '${tmpDir.replaceAll("'", "''")}')`,
            ],
            { stdio: "inherit" }
          );
        }
      } else {
        execFileSync("unzip", ["-oq", archivePath, "-d", tmpDir], { stdio: "inherit" });
      }
    } else {
      execFileSync("tar", ["-xzf", archivePath, "-C", tmpDir], { stdio: "inherit" });
    }
    const innerFolder = spec.archive.replace(/(\.tar\.gz|\.zip)$/, "");
    const extracted = join(tmpDir, innerFolder, spec.binName);
    if (!existsSync(extracted)) {
      throw new Error(`Expected binary not found in archive: ${extracted}`);
    }
    copyFileSync(extracted, destPath);
    if (!spec.isZip) {
      chmodSync(destPath, 0o755);
    }
    console.log(`[sing-box] ready: ${destPath}`);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function main() {
  const targets = parseTargetsArg(process.argv.slice(2));
  if (targets.length === 0) {
    console.log("[sing-box] no targets to fetch on this platform");
    return;
  }
  const binDir = resolve(process.cwd(), "src-tauri", "binaries");
  mkdirSync(binDir, { recursive: true });
  for (const target of targets) {
    await fetchBinaryForTarget(target, binDir);
  }
  if (process.platform === "darwin") {
    const arm64Bin = join(binDir, "sing-box-aarch64-apple-darwin");
    const x64Bin = join(binDir, "sing-box-x86_64-apple-darwin");
    const universalBin = join(binDir, "sing-box-universal-apple-darwin");
    if (existsSync(arm64Bin) && existsSync(x64Bin)) {
      execFileSync("lipo", ["-create", "-output", universalBin, arm64Bin, x64Bin], {
        stdio: "inherit",
      });
      chmodSync(universalBin, 0o755);
      console.log(`[sing-box] ready: ${universalBin}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
