import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const source = new URL("../src-tauri/icons/android/", import.meta.url);
const destination = new URL("../src-tauri/gen/android/app/src/main/res/", import.meta.url);
const configPath = new URL("../src-tauri/tauri.conf.json", import.meta.url);
const { productName } = JSON.parse(readFileSync(configPath, "utf8"));
const zhAppLabel = (productName || "SUMO").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const enAppLabel = "SUMO";

cpSync(source, destination, { recursive: true });

const stringsPath = new URL("values/strings.xml", destination);
const strings = readFileSync(stringsPath, "utf8");
const replaceLabels = (xml, label) =>
  xml.replace(
    /(<string name="(?:app_name|main_activity_title)">)[^<]*(<\/string>)/g,
    (_match, openingTag, closingTag) => `${openingTag}"${label}"${closingTag}`,
  );

const defaultStrings = replaceLabels(strings, enAppLabel);
if (defaultStrings !== strings) {
  writeFileSync(stringsPath, defaultStrings);
}

const inDir = new URL("values-in/", destination);
mkdirSync(inDir, { recursive: true });
writeFileSync(new URL("strings.xml", inDir), replaceLabels(strings, enAppLabel));

const zhDir = new URL("values-zh/", destination);
mkdirSync(zhDir, { recursive: true });
const zhStringsPath = new URL("strings.xml", zhDir);
writeFileSync(zhStringsPath, replaceLabels(strings, zhAppLabel));

// Kunci allowBackup=false: data akun/sesi tidak boleh ikut cadangan
// Android (adb backup / Auto Backup). Manifest gen dibuat ulang tiap
// build, jadi tambalan dipasang di sini, bukan di berkas gen.
const manifestPath = new URL(
  "../src-tauri/gen/android/app/src/main/AndroidManifest.xml",
  import.meta.url,
);
try {
  const manifest = readFileSync(manifestPath, "utf8");
  if (!manifest.includes("android:allowBackup")) {
    const patched = manifest.replace(
      /(<application\b[^>]*?)(\/?>)/,
      '$1 android:allowBackup="false"$2',
    );
    if (patched !== manifest) writeFileSync(manifestPath, patched);
  }
} catch {
  // gen/android belum ada (build desktop): lewati diam-diam.
}
