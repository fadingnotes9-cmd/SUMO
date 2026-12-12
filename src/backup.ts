/**
 * SUMO 0.4 — ekspor-impor konfigurasi terenkripsi (.sumo-backup).
 *
 * Desain final hasil audit Otak mode pro (12 Des 2026):
 * - Amplop JSON berversi: header terbuka minimal (versi format, tanggal,
 *   versi aplikasi, parameter KDF) + muatan terenkripsi.
 * - Frasa sandi minimal 12 karakter, tidak pernah disimpan.
 *   PBKDF2-HMAC-SHA256 600.000 iterasi (patokan OWASP), salt acak 16 byte
 *   per berkas, parameter KDF disimpan di header terbuka.
 *   AES-256-GCM nonce acak; frasa salah / berkas diubah ditolak utuh
 *   lewat tag autentikasi GCM. Tidak ada jalur pemulihan.
 * - DAFTAR HARAM = klausa umum: SEMUA bentuk kredensial tidak ikut
 *   ekspor. Diterapkan sebagai ALLOWLIST field di bangunMuatan() —
 *   hanya field yang disebut eksplisit di bawah yang disalin; field lain
 *   (sesi login/cookie, kunci API mentah, PIN+verifier, token sync,
 *   kata sandi WebDAV, frasa sync, konfigurasi/langganan proxy, dan
 *   bentuk kredensial lain apa pun) tidak pernah dibaca.
 * - Impor memeriksa versi format; berkas versi lebih baru ditolak
 *   dengan pesan jelas. Impor dari v0.6.5 hanya daftar akun + template
 *   yang terbaca aman (allowlist yang sama).
 *
 * Modul ini murni (tanpa DOM) agar bisa diuji bolak-balik di Node.
 */

export const VERSI_FORMAT_CADANGAN = 1;
export const ITERASI_KDF = 600000;
const ITERASI_MIN_DITERIMA = 600000;
const ITERASI_MAKS_DITERIMA = 5000000;

export interface AkunCadangan {
  providerId: string;
  providerNama: string;
  uuid: string;
  alias: string;
  zonaWaktu: string | null;
}

export interface AnggotaCadangan {
  providerId: string;
  uuid: string;
  peran: string;
}

export interface GrupCadangan {
  id: string;
  nama: string;
  modeKerja: string;
  mandor: { providerId: string; uuid: string } | null;
  anggota: AnggotaCadangan[];
  skillBersama: { nama: string; deskripsi: string; isi: string; aktif: boolean }[];
}

export interface TemplateCadangan {
  judul: string;
  kategori: string;
  isi: string;
  pintasan?: string;
}

export interface SkillCadangan {
  nama: string;
  jenis: string;
  ukuran: number;
  sha256: string;
  isi: string;
  terpotong: boolean;
}

export interface PesertaApiCadangan {
  nama: string;
  provider: string;
  baseUrl: string;
  model: string;
  // Kunci API TIDAK ikut — hanya nama provider + label peserta.
}

export interface AvatarCadangan {
  // Hanya referensi/preset/aksen — berkas foto TIDAK ikut cadangan.
  avatarRef: string | null;
  avatarPresetId: string | null;
  accentId: string | null;
}

export interface MuatanCadangan {
  akun: AkunCadangan[];
  grup: GrupCadangan[];
  template: TemplateCadangan[];
  skill: SkillCadangan[];
  inventaris: Record<string, { skillIds: string[]; dilaporkanMs: number | null; ringkasan: string }>;
  pesertaApi: PesertaApiCadangan[];
  avatar: Record<string, AvatarCadangan>;
  tugas: { judul: string; kolom: string }[];
  pengaturan: Record<string, string | number | boolean | string[]>;
}

/** Data lokal panel (localStorage) yang boleh ikut, sudah berbentuk aman. */
export interface DataLokalCadangan {
  skill?: any[];
  templateSendiri?: any[];
  inventaris?: Record<string, any>;
  pesertaApi?: any[];
  avatar?: Record<string, any>;
  tugas?: any[];
  modeLancar?: boolean;
  kunciSaatMulai?: boolean;
}

const teks = (v: unknown, maks = 500): string =>
  typeof v === "string" ? v.slice(0, maks) : v == null ? "" : String(v).slice(0, maks);

const daftar = (v: unknown): any[] => (Array.isArray(v) ? v : []);

/**
 * Bangun muatan dari snapshot aplikasi + data lokal panel.
 * ALLOWLIST: hanya field di bawah yang disalin, satu per satu.
 */
export function bangunMuatan(snapshot: any, lokal: DataLokalCadangan): MuatanCadangan {
  const providers = daftar(snapshot?.providers);
  const namaProvider = (id: string): string => {
    const p = providers.find((x: any) => x?.id === id);
    return teks(p?.name || p?.shortName || id, 80);
  };

  const akun: AkunCadangan[] = daftar(snapshot?.accounts).map((a: any) => ({
    providerId: teks(a?.providerId, 80),
    providerNama: namaProvider(teks(a?.providerId, 80)),
    uuid: teks(a?.uuid, 120),
    alias: teks(a?.alias, 120),
    zonaWaktu: typeof a?.timezone === "string" ? teks(a.timezone, 60) : null,
    // proxyUrl, cookie*, authState, quota*, cueAgents: TIDAK disalin.
  }));

  const grup: GrupCadangan[] = daftar(snapshot?.groupChats).map((g: any) => {
    const peranDari = (m: any): string =>
      teks(
        daftar(g?.memberRoles).find(
          (r: any) => r?.member?.providerId === m?.providerId && r?.member?.uuid === m?.uuid,
        )?.role || "Anggota",
        80,
      );
    return {
      id: teks(g?.id, 120),
      nama: teks(g?.name, 160),
      modeKerja: teks(g?.workflowMode || "parallel", 40),
      mandor: g?.commander
        ? { providerId: teks(g.commander.providerId, 80), uuid: teks(g.commander.uuid, 120) }
        : null,
      anggota: daftar(g?.members).map((m: any) => ({
        providerId: teks(m?.providerId, 80),
        uuid: teks(m?.uuid, 120),
        peran: peranDari(m),
      })),
      skillBersama: daftar(g?.sharedSkills).map((s: any) => ({
        nama: teks(s?.name, 160),
        deskripsi: teks(s?.description, 500),
        isi: teks(s?.content, 60000),
        aktif: s?.enabled !== false,
      })),
      // messages & sharedContext TIDAK disalin (bisa memuat rahasia ketikan).
    };
  });

  const template: TemplateCadangan[] = [
    ...daftar(snapshot?.promptTemplates).map((t: any) => ({
      judul: teks(t?.title, 160),
      kategori: "Aplikasi",
      isi: teks(t?.content, 20000),
      pintasan: teks(t?.shortcut, 60),
    })),
    ...daftar(lokal.templateSendiri).map((t: any) => ({
      judul: teks(t?.judul, 160),
      kategori: teks(t?.kategori || "Lainnya", 60),
      isi: teks(t?.isi, 20000),
    })),
  ].filter((t) => t.judul && t.isi);

  const skill: SkillCadangan[] = daftar(lokal.skill).map((s: any) => ({
    nama: teks(s?.nama, 200),
    jenis: teks(s?.jenis, 10),
    ukuran: Number(s?.ukuran) || 0,
    sha256: teks(s?.sha256, 80),
    isi: teks(s?.isi, 60000),
    terpotong: !!s?.terpotong,
  }));

  const inventaris: MuatanCadangan["inventaris"] = {};
  for (const [kunci, v] of Object.entries(lokal.inventaris ?? {})) {
    inventaris[teks(kunci, 200)] = {
      skillIds: daftar((v as any)?.skillIds).map((x) => teks(x, 120)),
      dilaporkanMs: typeof (v as any)?.dilaporkanMs === "number" ? (v as any).dilaporkanMs : null,
      ringkasan: teks((v as any)?.ringkasan, 4000),
    };
  }

  const pesertaApi: PesertaApiCadangan[] = [
    ...daftar(lokal.pesertaApi).map((p: any) => ({
      nama: teks(p?.nama, 120),
      provider: teks(p?.provider, 80),
      baseUrl: teks(p?.baseUrl, 300),
      model: teks(p?.model, 120),
      // enkripsi & empatTerakhir TIDAK disalin.
    })),
    ...daftar(snapshot?.externalAgents)
      .filter((e: any) => e?.kind === "openai_api")
      .map((e: any) => ({
        nama: teks(e?.name, 120),
        provider: teks(e?.providerPreset || "API eksternal", 80),
        baseUrl: teks(e?.baseUrl, 300),
        model: teks(e?.model, 120),
        // apiKey, command, args, workdir TIDAK disalin.
      })),
  ];

  const s = snapshot?.settings ?? {};
  const pengaturan: MuatanCadangan["pengaturan"] = {};
  // Allowlist pengaturan aman — tanpa webdav/browserBridge/mcp/imChannels/
  // relayProxy/computerUse (semuanya bisa memuat kredensial).
  if (typeof s.minimizeToTray === "boolean") pengaturan.minimizeToTray = s.minimizeToTray;
  if (typeof s.uiZoomPercent === "number") pengaturan.uiZoomPercent = s.uiZoomPercent;
  if (typeof s.replyNotificationEnabled === "boolean")
    pengaturan.replyNotificationEnabled = s.replyNotificationEnabled;
  if (typeof s.replySoundEnabled === "boolean") pengaturan.replySoundEnabled = s.replySoundEnabled;
  if (typeof s.replySoundPreset === "string") pengaturan.replySoundPreset = teks(s.replySoundPreset, 40);
  if (typeof s.replySoundVolume === "number") pengaturan.replySoundVolume = s.replySoundVolume;
  if (typeof s.notifyOnlyWhenBackground === "boolean")
    pengaturan.notifyOnlyWhenBackground = s.notifyOnlyWhenBackground;
  if (Array.isArray(s.providerOrder))
    pengaturan.providerOrder = s.providerOrder.map((x: unknown) => teks(x, 80));
  if (typeof lokal.modeLancar === "boolean") pengaturan.modeLancar = lokal.modeLancar;
  if (typeof lokal.kunciSaatMulai === "boolean") pengaturan.kunciSaatMulai = lokal.kunciSaatMulai;

  // Avatar 0.5: allowlist tiga field saja. avatarRef yang berbentuk
  // data-URL/jalur ditolak — berkas foto tidak pernah ikut ekspor.
  const avatar: Record<string, AvatarCadangan> = {};
  for (const [kunci, v] of Object.entries(lokal.avatar ?? {})) {
    const ref = typeof (v as any)?.avatarRef === "string" ? (v as any).avatarRef : null;
    avatar[teks(kunci, 200)] = {
      avatarRef:
        ref && /^[A-Za-z0-9._-]+\.jpg$/.test(ref) && !ref.includes("..") ? teks(ref, 120) : null,
      avatarPresetId:
        typeof (v as any)?.avatarPresetId === "string" ? teks((v as any).avatarPresetId, 40) : null,
      accentId: typeof (v as any)?.accentId === "string" ? teks((v as any).accentId, 40) : null,
    };
  }

  const tugas = daftar(lokal.tugas)
    .map((t: any) => ({ judul: teks(t?.judul, 300), kolom: teks(t?.kolom || "belum", 20) }))
    .filter((t) => t.judul);

  return { akun, grup, template, skill, inventaris, pesertaApi, avatar, tugas, pengaturan };
}

/* ------------------------------------------------------------------ */
/* Enkripsi / dekripsi amplop                                          */
/* ------------------------------------------------------------------ */

function b64DariBuffer(buf: ArrayBuffer): string {
  const byte = new Uint8Array(buf);
  let biner = "";
  for (let i = 0; i < byte.length; i += 0x8000) {
    biner += String.fromCharCode(...byte.subarray(i, i + 0x8000));
  }
  return btoa(biner);
}

function bufferDariB64(b64: string): ArrayBuffer {
  const biner = atob(b64);
  const byte = new Uint8Array(biner.length);
  for (let i = 0; i < biner.length; i++) byte[i] = biner.charCodeAt(i);
  return byte.buffer;
}

async function kunciDariFrasa(
  frasa: string,
  salt: ArrayBuffer,
  iterasi: number,
): Promise<CryptoKey> {
  const bahan = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(frasa),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: iterasi, hash: "SHA-256" },
    bahan,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function enkripsiCadangan(
  muatan: MuatanCadangan,
  frasa: string,
  versiAplikasi: string,
): Promise<string> {
  if (frasa.length < 12) throw new Error("Frasa sandi minimal 12 karakter.");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const kunci = await kunciDariFrasa(frasa, salt.buffer, ITERASI_KDF);
  const terenkripsi = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce },
    kunci,
    new TextEncoder().encode(JSON.stringify(muatan)),
  );
  const amplop = {
    format: "sumo-backup",
    versiFormat: VERSI_FORMAT_CADANGAN,
    dibuatPada: new Date().toISOString(),
    versiAplikasi,
    kdf: {
      algoritma: "PBKDF2-HMAC-SHA256",
      iterasi: ITERASI_KDF,
      saltB64: b64DariBuffer(salt.buffer),
    },
    enkripsi: { algoritma: "AES-256-GCM", nonceB64: b64DariBuffer(nonce.buffer) },
    muatanB64: b64DariBuffer(terenkripsi),
  };
  return JSON.stringify(amplop, null, 2);
}

export async function dekripsiCadangan(
  isiBerkas: string,
  frasa: string,
): Promise<MuatanCadangan> {
  let amplop: any;
  try {
    amplop = JSON.parse(isiBerkas);
  } catch {
    throw new Error("Berkas bukan .sumo-backup yang valid (bukan JSON).");
  }
  if (amplop?.format !== "sumo-backup") {
    throw new Error("Berkas ini bukan cadangan SUMO (.sumo-backup).");
  }
  const versi = Number(amplop.versiFormat);
  if (!Number.isFinite(versi) || versi < 1) {
    throw new Error("Versi format cadangan tidak dikenal.");
  }
  if (versi > VERSI_FORMAT_CADANGAN) {
    throw new Error(
      `Cadangan ini dibuat format versi ${versi}, aplikasi ini hanya mendukung sampai versi ${VERSI_FORMAT_CADANGAN}. Perbarui SUMO dulu, lalu impor lagi.`,
    );
  }
  const iterasi = Number(amplop?.kdf?.iterasi);
  if (
    amplop?.kdf?.algoritma !== "PBKDF2-HMAC-SHA256" ||
    !Number.isInteger(iterasi) ||
    iterasi < ITERASI_MIN_DITERIMA ||
    iterasi > ITERASI_MAKS_DITERIMA ||
    typeof amplop?.kdf?.saltB64 !== "string" ||
    amplop?.enkripsi?.algoritma !== "AES-256-GCM" ||
    typeof amplop?.enkripsi?.nonceB64 !== "string" ||
    typeof amplop?.muatanB64 !== "string"
  ) {
    throw new Error("Header cadangan rusak atau parameter keamanannya tidak memenuhi syarat.");
  }
  let hasil: ArrayBuffer;
  try {
    const kunci = await kunciDariFrasa(frasa, bufferDariB64(amplop.kdf.saltB64), iterasi);
    hasil = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(bufferDariB64(amplop.enkripsi.nonceB64)) },
      kunci,
      bufferDariB64(amplop.muatanB64),
    );
  } catch {
    // Tag GCM gagal: frasa salah ATAU berkas diubah — ditolak utuh.
    throw new Error("Frasa sandi salah atau berkas cadangan sudah diubah/rusak. Impor dibatalkan, tidak ada data yang masuk.");
  }
  const muatan = JSON.parse(new TextDecoder().decode(hasil)) as MuatanCadangan;
  // Normalisasi defensif: bentuk yang tidak dikenal menjadi kosong.
  return {
    akun: daftar(muatan?.akun),
    grup: daftar(muatan?.grup),
    template: daftar(muatan?.template),
    skill: daftar(muatan?.skill),
    inventaris: muatan?.inventaris && typeof muatan.inventaris === "object" ? muatan.inventaris : {},
    pesertaApi: daftar(muatan?.pesertaApi),
    avatar: (() => {
      // Allowlist ulang saat impor: hanya tiga field, ref foto harus
      // nama berkas .jpg polos (berkas foto sendiri tidak ikut cadangan).
      const bersih: Record<string, AvatarCadangan> = {};
      const mentah =
        muatan?.avatar && typeof muatan.avatar === "object" ? muatan.avatar : {};
      for (const [kunci, v] of Object.entries(mentah)) {
        const ref = typeof (v as any)?.avatarRef === "string" ? (v as any).avatarRef : null;
        bersih[teks(kunci, 200)] = {
          avatarRef:
            ref && /^[A-Za-z0-9._-]+\.jpg$/.test(ref) && !ref.includes("..")
              ? teks(ref, 120)
              : null,
          avatarPresetId:
            typeof (v as any)?.avatarPresetId === "string"
              ? teks((v as any).avatarPresetId, 40)
              : null,
          accentId:
            typeof (v as any)?.accentId === "string" ? teks((v as any).accentId, 40) : null,
        };
      }
      return bersih;
    })(),
    tugas: daftar(muatan?.tugas),
    pengaturan:
      muatan?.pengaturan && typeof muatan.pengaturan === "object" ? muatan.pengaturan : {},
  };
}

/**
 * Impor dari aplikasi lama v0.6.5: hanya daftar akun + template yang
 * terbaca aman, allowlist yang sama. Sesi/kredensial lama tidak disentuh.
 * Mengembalikan null bila bentuknya tidak dikenal.
 */
export function parseImporLama065(
  isiBerkas: string,
): { akun: AkunCadangan[]; template: TemplateCadangan[] } | null {
  let data: any;
  try {
    data = JSON.parse(isiBerkas);
  } catch {
    return null;
  }
  const akunMentah = daftar(data?.accounts ?? data?.akun ?? (Array.isArray(data) ? data : []));
  const templateMentah = daftar(data?.promptTemplates ?? data?.templates ?? data?.template);
  const akun: AkunCadangan[] = akunMentah
    .filter((a: any) => a && (a.providerId || a.provider) && (a.uuid || a.id))
    .map((a: any) => ({
      providerId: teks(a.providerId ?? a.provider, 80),
      providerNama: teks(a.providerName ?? a.providerId ?? a.provider, 80),
      uuid: teks(a.uuid ?? a.id, 120),
      alias: teks(a.alias ?? a.name, 120),
      zonaWaktu: typeof a.timezone === "string" ? teks(a.timezone, 60) : null,
    }));
  const template: TemplateCadangan[] = templateMentah
    .map((t: any) => ({
      judul: teks(t?.title ?? t?.judul, 160),
      kategori: teks(t?.category ?? t?.kategori ?? "Impor v0.6.5", 60),
      isi: teks(t?.content ?? t?.isi, 20000),
      pintasan: teks(t?.shortcut, 60),
    }))
    .filter((t) => t.judul && t.isi);
  if (!akun.length && !template.length) return null;
  return { akun, template };
}
