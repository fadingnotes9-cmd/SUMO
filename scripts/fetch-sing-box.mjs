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
// Catatan Fase 2 (11 Des 2026): hash masih kosong karena digest aset belum
// berhasil diverifikasi — GitHub API tanpa autentikasi menjawab 403
// (rate limit) dan upstream tidak menerbitkan berkas checksum. Fetch tetap
// fail-closed sampai maintainer memin digest resmi ketiga target desktop.
const SING_BOX_VERSION = "1.11.4";
const EXPECTED_ARCHIVE_SHA256 = {
  "aarch64-apple-darwin": "",
  "x86_64-apple-darwin": "",
  "x86_64-pc-windows-msvc": "",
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
