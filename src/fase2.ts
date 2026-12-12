/**
 * SUMO Fase 2 — panel Kantor / Skill / Template / API / Keamanan.
 *
 * KONTRAK INTEGRASI (untuk koordinator di main.ts):
 *
 *   import { initFase2 } from "./fase2";
 *   initFase2({ invoke, getSnapshot });
 *
 * - `invoke(cmd, args?)` : fungsi invoke dari @tauri-apps/api/core, diteruskan
 *   apa adanya. Modul ini hanya memanggil perintah PIN backend:
 *     invoke("app_pin_status")            -> { set: boolean, unlocked: boolean }
 *     invoke("app_pin_set", { pin })      -> (hasil tidak diasumsikan)
 *     invoke("app_pin_unlock", { pin })   -> boolean
 *     invoke("app_pin_lock")              -> (hasil tidak diasumsikan)
 *     invoke("app_pin_remove", { pin })   -> boolean
 *   Bila perintah backend belum ada / gagal, UI menampilkan pesan jujur,
 *   tidak pura-pura berhasil.
 * - `getSnapshot()` : mengembalikan ManagerSnapshot terakhir (lihat
 *   src/types.ts) atau null bila belum ada. Modul membaca secara defensif:
 *   accounts, providers, groupChats (members, commander, memberRoles,
 *   messages), externalAgents, promptTemplates, settings, activeGroupId.
 *   Dipanggil ulang setiap panel dibuka / tab diganti / tombol muat ulang,
 *   jadi snapshot boleh berubah di belakang layar.
 * - Panggil initFase2 SATU kali setelah DOM siap. Panggilan berikutnya
 *   diabaikan (idempoten). Modul memasang sendiri:
 *     tombol melayang  #sumo-fase2-fab    ("Kantor")
 *     panel layar-penuh #sumo-fase2-panel (tersembunyi secara bawaan)
 *     layar kunci      #sumo-fase2-lock   (hanya bila toggle "kunci saat
 *                       mulai" aktif DAN PIN terpasang di backend)
 * - Styling sepenuhnya dari src/fase2.css lewat class berawalan `f2-`
 *   (termasuk class `f2-mode-lancar` di <html> untuk mode lancar).
 *   Modul ini tidak menyuntikkan <style> sendiri.
 * - Semua data Fase 2 lokal di localStorage berawalan `sumo_fase2_`.
 *   Tidak ada data yang dikirim ke mana pun; API provider TIDAK dipanggil.
 *   Kunci API disimpan terenkripsi AES-GCM (PBKDF2 dari frasa sandi vault
 *   pengguna; frasa tidak pernah disimpan).
 */

import "./fase2.css";
import {
  bangunMuatan,
  dekripsiCadangan,
  enkripsiCadangan,
  parseImporLama065,
  type MuatanCadangan,
} from "./backup";
import {
  bukaLembarAvatar,
  htmlAvatar,
  semuaPengaturanAvatar,
  terapkanImporAvatar,
} from "./avatar";

const VERSI_APLIKASI = "0.6.0";

export interface Fase2Deps {
  invoke: (cmd: string, args?: any) => Promise<any>;
  getSnapshot: () => any;
}

/* ------------------------------------------------------------------ */
/* Tipe data lokal                                                     */
/* ------------------------------------------------------------------ */

type TabId = "kantor" | "statistik" | "skill" | "template" | "api" | "keamanan";
type KolomTugas = "belum" | "jalan" | "selesai";

interface Tugas {
  id: string;
  judul: string;
  kolom: KolomTugas;
  dibuatMs: number;
}

interface SkillLokal {
  id: string;
  nama: string;
  jenis: "md" | "txt" | "zip";
  ukuran: number;
  sha256: string;
  isi: string; // kosong untuk .zip (hanya metadata, tidak diekstrak)
  terpotong: boolean;
  diimporMs: number;
}

interface TransferSkill {
  id: string;
  skillNama: string;
  akunLabel: string;
  status: string;
  waktuMs: number;
}

interface InventarisAkun {
  skillIds: string[];
  dilaporkanMs: number | null;
  ringkasan: string;
}

interface TemplateSendiri {
  id: string;
  judul: string;
  kategori: string;
  isi: string;
  dibuatMs: number;
}

interface RiwayatUnduhan {
  id: string;
  nama: string;
  ukuran: number;
  waktuMs: number;
}

interface KunciTerenkripsi {
  saltB64: string;
  ivB64: string;
  dataB64: string;
}

interface PesertaApi {
  id: string;
  nama: string;
  provider: string;
  baseUrl: string;
  model: string;
  empatTerakhir: string;
  enkripsi: KunciTerenkripsi | null;
  dibuatMs: number;
}

interface PresetApi {
  provider: string;
  baseUrl: string;
  modelContoh: string;
  catatan: string;
}

/* ------------------------------------------------------------------ */
/* Konstanta                                                           */
/* ------------------------------------------------------------------ */

const LS = {
  tugas: "sumo_fase2_tugas",
  skill: "sumo_fase2_skill",
  transfer: "sumo_fase2_transfer_skill",
  inventaris: "sumo_fase2_inventaris",
  template: "sumo_fase2_template_sendiri",
  unduhan: "sumo_fase2_riwayat_unduhan",
  api: "sumo_fase2_peserta_api",
  modeLancar: "sumo_fase2_mode_lancar",
  kunciSaatMulai: "sumo_fase2_kunci_saat_mulai",
} as const;

const MAKS_BERKAS_SKILL = 2 * 1024 * 1024; // 2 MB
const MAKS_KARAKTER_SKILL = 60000;

const PRESET_API: PresetApi[] = [
  { provider: "DeepSeek", baseUrl: "https://api.deepseek.com", modelContoh: "deepseek-chat", catatan: "Endpoint resmi DeepSeek (kompatibel OpenAI)." },
  { provider: "OpenAI", baseUrl: "https://api.openai.com/v1", modelContoh: "gpt-4o-mini", catatan: "Endpoint resmi OpenAI." },
  { provider: "Anthropic", baseUrl: "https://api.anthropic.com", modelContoh: "claude-3-5-sonnet-latest", catatan: "Endpoint resmi Anthropic (Messages API)." },
  { provider: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta", modelContoh: "gemini-2.0-flash", catatan: "Endpoint resmi Google AI (Gemini API)." },
  { provider: "Grok", baseUrl: "https://api.x.ai/v1", modelContoh: "grok-4", catatan: "Endpoint resmi xAI (kompatibel OpenAI)." },
];

interface TemplateBawaan {
  id: string;
  kategori: "AI" | "Sosial" | "Flow";
  judul: string;
  isi: string;
}

const TEMPLATE_BAWAAN: TemplateBawaan[] = [
  {
    id: "bawaan-ai-riset-ide",
    kategori: "AI",
    judul: "Riset ide konten",
    isi: "Kamu periset konten. Topik: [topik]. Target penonton: [penonton].\n\nTugas:\n1. Beri 10 ide konten dari sudut yang belum jenuh, masing-masing 1 kalimat hook + alasan kenapa orang akan berhenti menonton.\n2. Tandai 3 ide terkuat dan jelaskan risikonya (sudah sering dibahas / sulit dibuktikan / butuh visual khusus).\n3. Untuk ide terkuat, beri kerangka 5 poin isi.\n\nJujur bila data tidak kamu ketahui — jangan mengarang angka atau sumber.",
  },
  {
    id: "bawaan-ai-bedah-masalah",
    kategori: "AI",
    judul: "Bedah masalah & rencana",
    isi: "Masalahku: [jelaskan masalah]. Kondisi saat ini: [fakta yang sudah pasti]. Batasan: [waktu/dana/alat].\n\nBantu aku:\n1. Pisahkan fakta, dugaan, dan hal yang belum diketahui.\n2. Beri 3 pilihan jalan keluar beserta untung-rugi dan risiko masing-masing.\n3. Rekomendasikan satu pilihan dan buat langkah pertama yang bisa kukerjakan hari ini dalam 30 menit.\n\nJangan memberi nasihat generik; semua langkah harus konkret dan bisa dicek selesai/tidak.",
  },
  {
    id: "bawaan-ai-ringkas",
    kategori: "AI",
    judul: "Ringkas & poin aksi",
    isi: "Ringkas teks berikut untuk orang sibuk:\n\n[tempel teks di sini]\n\nFormat jawaban:\n- Inti dalam 2 kalimat.\n- Maksimal 5 poin penting (angka dan nama persis seperti sumbernya).\n- Poin aksi: apa yang harus dilakukan, oleh siapa, kapan.\n- Hal yang tidak jelas / perlu diverifikasi dari teks ini.\n\nJangan menambah informasi di luar teks.",
  },
  {
    id: "bawaan-sosial-caption",
    kategori: "Sosial",
    judul: "Caption hook + pertanyaan",
    isi: "Buat caption untuk konten tentang [topik]. Isi kontennya: [ringkasan isi].\n\nSyarat:\n- Baris pertama hook maksimal 8 kata, memancing penasaran tanpa clickbait bohong.\n- 2-3 kalimat isi yang memberi nilai, bukan mengulang judul.\n- Akhiri dengan SATU pertanyaan yang gampang dijawab penonton di komentar.\n- Maksimal 6 hashtag relevan di baris terakhir.\n- Bahasa Indonesia santai, tanpa kata berlebihan.\n\nBeri 3 varian dengan gaya berbeda: penasaran, kontroversial sopan, dan personal.",
  },
  {
    id: "bawaan-sosial-hook",
    kategori: "Sosial",
    judul: "Hook 3 detik pertama",
    isi: "Video pendek tentang [topik]. Fakta paling mengejutkan di dalamnya: [fakta].\n\nBuat 10 pilihan hook lisan untuk 3 detik pertama (maksimal 10 kata per hook):\n- 3 hook berupa pertanyaan.\n- 3 hook berupa pernyataan mengejutkan yang tetap benar.\n- 2 hook berupa kesalahan umum penonton.\n- 2 hook berupa janji hasil di akhir video.\n\nUntuk tiap hook, tulis teks layar pendampingnya (maksimal 5 kata). Tandai 1 hook terkuat dan alasannya.",
  },
  {
    id: "bawaan-sosial-balas-komentar",
    kategori: "Sosial",
    judul: "Balas komentar penonton",
    isi: "Aku kreator konten [niche]. Berikut komentar penonton:\n\n\"[tempel komentar]\"\n\nBuat 3 pilihan balasan:\n1. Singkat dan ramah (maksimal 2 kalimat).\n2. Menambah nilai: jawab + beri 1 fakta/tips tambahan.\n3. Memancing diskusi lanjutan dengan pertanyaan balik.\n\nTetap sopan walau komentarnya menyerang. Jangan defensif, jangan menjanjikan yang tidak bisa kupenuhi.",
  },
  {
    id: "bawaan-flow-storyboard",
    kategori: "Flow",
    judul: "Storyboard untuk Flow",
    isi: "Buat storyboard video vertikal 9:16 durasi [durasi] detik tentang [topik]. Narasi per adegan:\n\n[tempel naskah narasi, pisahkan per kalimat]\n\nUntuk tiap adegan beri:\n- Kalimat narasi yang sedang diucapkan.\n- Deskripsi visual satu gambar utuh (latar + karakter menyatu, skala dan perspektif wajar).\n- Gerak kamera (diam / zoom pelan / geser) — karakter tidak dianimasikan.\n- Prompt siap tempel ke Flow dalam Bahasa Inggris.\n\nVisual harus persis mengikuti kalimat yang diucapkan; jangan menampilkan objek sebelum disebut narasi.",
  },
  {
    id: "bawaan-flow-gambar-konsisten",
    kategori: "Flow",
    judul: "Prompt gambar konsisten",
    isi: "Aku membuat seri gambar dengan karakter yang sama. Kunci karakter (jangan diubah): [ciri wajah, rambut, pakaian, gaya gambar].\n\nBuat prompt gambar Bahasa Inggris untuk adegan: [adegan].\n\nSyarat prompt:\n- Ulangi kunci karakter kata per kata di awal prompt.\n- Satu gambar utuh: latar dan karakter menyatu, skala manusia terhadap properti wajar.\n- Sebutkan pencahayaan, sudut kamera, dan rasio 9:16.\n- Tanpa teks, tanpa watermark, tanpa UI.\n\nBeri juga negative prompt singkatnya.",
  },
  {
    id: "bawaan-flow-video",
    kategori: "Flow",
    judul: "Prompt video Flow",
    isi: "Buat prompt video untuk Flow dari gambar awal yang kulampirkan. Adegan: [adegan]. Durasi [durasi] detik, vertikal 9:16.\n\nSyarat:\n- Gerakan hanya: [gerak kamera / gerak lingkungan yang diinginkan]. Wajah dan kostum karakter tetap sama persis dengan gambar awal.\n- Sebutkan suasana cahaya dan ritme gerak (pelan/cepat).\n- Tanpa teks muncul, tanpa perubahan wajah, tanpa anggota tubuh tambahan.\n\nTulis prompt final dalam Bahasa Inggris, lalu jelaskan dalam Bahasa Indonesia kenapa tiap frasa dipakai.",
  },
];

/* ------------------------------------------------------------------ */
/* Util                                                                */
/* ------------------------------------------------------------------ */

function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function uid(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `id-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  }
}

function lsBaca<T>(kunci: string, bawaan: T): T {
  try {
    const mentah = localStorage.getItem(kunci);
    if (!mentah) return bawaan;
    const hasil = JSON.parse(mentah) as T;
    return hasil ?? bawaan;
  } catch {
    return bawaan;
  }
}

function lsTulis(kunci: string, nilai: unknown): boolean {
  try {
    localStorage.setItem(kunci, JSON.stringify(nilai));
    return true;
  } catch {
    return false;
  }
}

function lsBool(kunci: string): boolean {
  try {
    return localStorage.getItem(kunci) === "1";
  } catch {
    return false;
  }
}

function lsSetBool(kunci: string, nilai: boolean): void {
  try {
    localStorage.setItem(kunci, nilai ? "1" : "0");
  } catch {
    /* abaikan */
  }
}

function fmtWaktu(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return "—";
  try {
    return new Date(ms).toLocaleString("id-ID", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return new Date(ms).toISOString();
  }
}

function fmtUkuran(byte: number): string {
  if (!Number.isFinite(byte) || byte < 0) return "—";
  if (byte < 1024) return `${byte} B`;
  if (byte < 1024 * 1024) return `${(byte / 1024).toFixed(1)} KB`;
  return `${(byte / (1024 * 1024)).toFixed(2)} MB`;
}

function potong(teks: string, maks: number): string {
  const t = String(teks ?? "").trim();
  return t.length > maks ? `${t.slice(0, maks)}…` : t;
}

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

async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/* ------------------------------------------------------------------ */
/* Keadaan modul                                                       */
/* ------------------------------------------------------------------ */

let deps: Fase2Deps | null = null;
let sudahInit = false;
let tabAktif: TabId = "kantor";
let grupTerpilihId: string | null = null;
let panelEl: HTMLElement | null = null;
let isiEl: HTMLElement | null = null;
let toastTimer: number | undefined;

function snapshot(): any {
  try {
    return deps?.getSnapshot() ?? null;
  } catch {
    return null;
  }
}

function toast(pesan: string): void {
  let el = document.getElementById("sumo-fase2-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "sumo-fase2-toast";
    el.className = "f2-toast";
    el.setAttribute("role", "status");
    document.body.appendChild(el);
  }
  el.textContent = pesan;
  el.classList.add("f2-toast-tampil");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el?.classList.remove("f2-toast-tampil"), 3200);
}

async function salinTeks(teks: string, pesanSukses: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(teks);
    toast(pesanSukses);
    return;
  } catch {
    /* lanjut ke cara lama */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = teks;
    ta.className = "f2-salin-bantu";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    toast(pesanSukses);
  } catch {
    toast("Gagal menyalin otomatis. Salin manual dari teks yang tampil.");
  }
}

function catatUnduhan(nama: string, ukuran: number): void {
  const daftar = lsBaca<RiwayatUnduhan[]>(LS.unduhan, []);
  daftar.unshift({ id: uid(), nama, ukuran, waktuMs: Date.now() });
  lsTulis(LS.unduhan, daftar.slice(0, 100));
}

/**
 * Simpan berkas ekspor lewat backend native (save_backup_file):
 * di Android berkas masuk folder Unduhan lewat MediaStore, sama
 * seperti ekspor chat. Cara lama (blob + anchor download) di
 * WebView Android hilang diam-diam — berkas tidak pernah tersimpan
 * tapi UI mengklaim berhasil (bug ekspor cadangan 0.4.0/0.4.1).
 * Mengembalikan nama + lokasi tersimpan; gagal = lempar error
 * beralasan, tidak pura-pura berhasil.
 */
async function unduhTeks(
  namaBerkas: string,
  isi: string,
): Promise<{ nama: string; lokasi: string }> {
  if (!deps) throw new Error("Backend aplikasi belum siap, berkas belum tersimpan.");
  const hasil = await deps.invoke("save_backup_file", { filename: namaBerkas, content: isi });
  const nama = String(hasil?.filename || namaBerkas);
  const lokasi = String(hasil?.savedPath || "");
  if (!lokasi) throw new Error("Backend tidak melaporkan lokasi berkas tersimpan.");
  catatUnduhan(nama, new Blob([isi]).size);
  return { nama, lokasi };
}

function namaBerkasAman(nama: string): string {
  const bersih = nama.replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, "-").slice(0, 80);
  return bersih || "berkas";
}

/* ------------------------------------------------------------------ */
/* Pembacaan snapshot (defensif)                                       */
/* ------------------------------------------------------------------ */

interface AnggotaInfo {
  kunci: string; // providerId:uuid
  nama: string;
  provider: string;
  peran: string;
  status: "Siap" | "Sibuk";
  jumlahSkill: number;
  mandor: boolean;
}

function kunciAkun(k: any): string {
  return `${String(k?.providerId ?? "?")}:${String(k?.uuid ?? "?")}`;
}

function daftarAkun(snap: any): any[] {
  return Array.isArray(snap?.accounts) ? snap.accounts : [];
}

function daftarGrup(snap: any): any[] {
  return Array.isArray(snap?.groupChats) ? snap.groupChats : [];
}

function namaProvider(snap: any, providerId: string): string {
  const providers = Array.isArray(snap?.providers) ? snap.providers : [];
  const p = providers.find((x: any) => x?.id === providerId);
  return p?.name || p?.shortName || providerId;
}

function infoAnggota(snap: any, grup: any, member: any): AnggotaInfo {
  const kunci = kunciAkun(member);
  const akun = daftarAkun(snap).find(
    (a: any) => a?.providerId === member?.providerId && a?.uuid === member?.uuid,
  );
  const eksternal = (Array.isArray(snap?.externalAgents) ? snap.externalAgents : []).find(
    (e: any) => e?.id === member?.uuid || e?.id === kunci,
  );
  const pesan: any[] = Array.isArray(grup?.messages) ? grup.messages : [];
  const pesanTerakhir = [...pesan]
    .reverse()
    .find((m: any) => m?.sender && kunciAkun(m.sender) === kunci);
  const namaDariPesan = pesanTerakhir?.senderName ? String(pesanTerakhir.senderName) : "";
  const nama =
    akun?.alias || eksternal?.name || namaDariPesan || `${member?.providerId ?? "Akun"} ${String(member?.uuid ?? "").slice(0, 8)}`;
  const provider = eksternal
    ? eksternal.kind === "local_cli"
      ? "CLI lokal"
      : "API eksternal"
    : namaProvider(snap, String(member?.providerId ?? ""));
  const peran =
    (Array.isArray(grup?.memberRoles) ? grup.memberRoles : []).find(
      (r: any) => r?.member && kunciAkun(r.member) === kunci,
    )?.role || "Anggota";
  const statusMentah = String(pesanTerakhir?.status ?? "");
  const status: "Siap" | "Sibuk" = ["queued", "sending", "streaming", "waiting_approval"].includes(
    statusMentah,
  )
    ? "Sibuk"
    : "Siap";
  const inventaris = lsBaca<Record<string, InventarisAkun>>(LS.inventaris, {});
  const jumlahSkill = inventaris[kunci]?.skillIds?.length ?? 0;
  const mandor = !!grup?.commander && kunciAkun(grup.commander) === kunci;
  return { kunci, nama: String(nama), provider: String(provider), peran: String(peran), status, jumlahSkill, mandor };
}

function labelAkun(snap: any, akun: any): string {
  return `${akun?.alias || akun?.uuid || "Akun"} (${namaProvider(snap, String(akun?.providerId ?? ""))})`;
}

function semuaPilihanAkun(snap: any): { kunci: string; label: string }[] {
  const dariAkun = daftarAkun(snap).map((a: any) => ({
    kunci: kunciAkun(a),
    label: labelAkun(snap, a),
  }));
  const dariEksternal = (Array.isArray(snap?.externalAgents) ? snap.externalAgents : []).map(
    (e: any) => ({
      kunci: `eksternal:${String(e?.id ?? "")}`,
      label: `${e?.name || "Agen eksternal"} (${e?.kind === "local_cli" ? "CLI lokal" : "API eksternal"})`,
    }),
  );
  return [...dariAkun, ...dariEksternal];
}

/* ------------------------------------------------------------------ */
/* Tab KANTOR                                                          */
/* ------------------------------------------------------------------ */

function grupAktif(snap: any): any | null {
  const grup = daftarGrup(snap);
  if (!grup.length) return null;
  return (
    grup.find((g: any) => g?.id === grupTerpilihId) ||
    grup.find((g: any) => g?.id === snap?.activeGroupId) ||
    grup[0]
  );
}

function htmlKartuAnggota(a: AnggotaInfo): string {
  return `<div class="f2-anggota${a.mandor ? " f2-anggota-mandor" : ""}">
    ${a.mandor ? `<span class="f2-lencana-mandor">MANDOR</span>` : ""}
    ${htmlAvatar(a.kunci, a.nama, "f2-anggota-avatar")}
    <div class="f2-anggota-nama">${esc(a.nama)}</div>
    <div class="f2-anggota-meta">${esc(a.provider)} · ${esc(a.peran)}</div>
    <div class="f2-anggota-meta">
      <span class="f2-status ${a.status === "Sibuk" ? "f2-status-sibuk" : "f2-status-siap"}">${a.status}</span>
      <span class="f2-anggota-skill">${a.jumlahSkill} skill tercatat</span>
    </div>
    <button type="button" class="f2-tombol-kecil" data-aksi="avatar-ganti" data-kunci="${esc(a.kunci)}" data-nama="${esc(a.nama)}">Ganti Avatar &amp; Warna</button>
  </div>`;
}

function renderKantor(snap: any): string {
  const grup = daftarGrup(snap);
  const aktif = grupAktif(snap);
  const akun = daftarAkun(snap);

  // Monitor ringan
  const awalHari = new Date();
  awalHari.setHours(0, 0, 0, 0);
  let pesanHariIni = 0;
  let adaDataPesan = false;
  for (const g of grup) {
    for (const m of Array.isArray(g?.messages) ? g.messages : []) {
      adaDataPesan = true;
      if (Number(m?.createdAtMs) >= awalHari.getTime()) pesanHariIni++;
    }
  }

  let bagan = "";
  let riwayatPerintah = "";
  if (!aktif) {
    bagan = `<p class="f2-kosong">Belum ada grup kantor di data aplikasi. Buat grup dulu di layar utama, lalu kembali ke sini.</p>`;
    riwayatPerintah = `<p class="f2-kosong">Belum ada grup, jadi belum ada riwayat perintah.</p>`;
  } else {
    const anggota: AnggotaInfo[] = (Array.isArray(aktif.members) ? aktif.members : []).map(
      (m: any) => infoAnggota(snap, aktif, m),
    );
    const mandor = anggota.find((a) => a.mandor) || null;
    const bawahan = anggota.filter((a) => a !== mandor);
    bagan = `
      <div class="f2-bagan">
        ${mandor ? htmlKartuAnggota(mandor) : `<p class="f2-kosong">Grup ini belum punya mandor (commander). Atur mandor di pengaturan grup layar utama.</p>`}
        ${bawahan.length ? `<div class="f2-bagan-garis" aria-hidden="true"></div>
        <div class="f2-bagan-bawahan">${bawahan.map(htmlKartuAnggota).join("")}</div>` : ""}
      </div>`;

    const pesan: any[] = Array.isArray(aktif.messages) ? aktif.messages : [];
    const kunciMandor = aktif.commander ? kunciAkun(aktif.commander) : null;
    let perintah = pesan.filter((m: any) => {
      const label = String(m?.stageLabel ?? "").toLowerCase();
      const dariMandor = kunciMandor && m?.sender && kunciAkun(m.sender) === kunciMandor;
      return label.includes("mandor") || label.includes("commander") || dariMandor;
    });
    let sumberPerintah = "Pesan bertahap Mandor/commander dan pesan dari mandor grup ini.";
    if (!perintah.length) {
      perintah = pesan.filter((m: any) => m?.role === "user");
      sumberPerintah = "Tidak ada pesan bertanda mandor, jadi yang ditampilkan pesan pengguna terakhir di grup ini sebagai perintah.";
    }
    const terakhir = perintah.slice(-20).reverse();
    riwayatPerintah = terakhir.length
      ? `<p class="f2-catatan">${esc(sumberPerintah)}</p>
         <ul class="f2-daftar">${terakhir
           .map(
             (m: any) => `<li class="f2-butir">
               <div class="f2-butir-judul">${m?.sender ? htmlAvatar(kunciAkun(m.sender), String(m?.senderName || "Anggota"), "f2-butir-avatar") : ""}${esc(m?.senderName || (m?.role === "user" ? "Pengguna" : "Anggota"))}
                 <span class="f2-butir-waktu">${esc(fmtWaktu(Number(m?.createdAtMs)))}</span>
                 ${m?.stageLabel ? `<span class="f2-lencana">${esc(m.stageLabel)}</span>` : ""}
               </div>
               <div class="f2-butir-isi">${esc(potong(String(m?.content ?? ""), 400))}</div>
               <div class="f2-tugas-aksi"><button type="button" class="f2-tombol-kecil" data-aksi="tugas-dari-perintah" data-judul="${esc(potong(String(m?.content ?? "").replace(/\s+/g, " ").trim(), 120))}">Jadikan tugas (masuk Jalan)</button></div>
             </li>`,
           )
           .join("")}</ul>`
      : `<p class="f2-kosong">Belum ada perintah tercatat di grup ini.</p>`;
  }

  // Papan tugas lokal
  const tugas = lsBaca<Tugas[]>(LS.tugas, []);
  const kolomDef: { id: KolomTugas; judul: string }[] = [
    { id: "belum", judul: "Belum" },
    { id: "jalan", judul: "Jalan" },
    { id: "selesai", judul: "Selesai" },
  ];
  const papan = kolomDef
    .map((k) => {
      const isi = tugas.filter((t) => t.kolom === k.id);
      return `<div class="f2-kolom">
        <div class="f2-kolom-judul">${k.judul} <span class="f2-lencana">${isi.length}</span></div>
        ${isi.length ? isi.map((t) => `<div class="f2-tugas">
            <div class="f2-tugas-judul">${esc(t.judul)}</div>
            <div class="f2-tugas-aksi">
              ${k.id === "jalan" ? `<button type="button" class="f2-tombol-kecil" data-aksi="tugas-kiri" data-id="${esc(t.id)}">← Belum</button>` : ""}
              ${k.id === "selesai" ? `<button type="button" class="f2-tombol-kecil" data-aksi="tugas-kiri" data-id="${esc(t.id)}">← Jalan</button>` : ""}
              ${k.id === "belum" ? `<button type="button" class="f2-tombol-kecil f2-tombol-utama" data-aksi="tugas-kanan" data-id="${esc(t.id)}">Mulai →</button>` : ""}
              ${k.id === "jalan" ? `<button type="button" class="f2-tombol-kecil f2-tombol-utama" data-aksi="tugas-kanan" data-id="${esc(t.id)}">Selesai ✓</button>` : ""}
              <button type="button" class="f2-tombol-kecil f2-tombol-bahaya" data-aksi="tugas-hapus" data-id="${esc(t.id)}">Hapus</button>
            </div>
          </div>`).join("") : `<p class="f2-kosong">Kosong</p>`}
      </div>`;
    })
    .join("");

  return `
  <section class="f2-bagian">
    <div class="f2-monitor">
      <div class="f2-monitor-kartu"><span class="f2-monitor-angka">${akun.length}</span><span class="f2-monitor-label">Akun</span></div>
      <div class="f2-monitor-kartu"><span class="f2-monitor-angka">${grup.length}</span><span class="f2-monitor-label">Grup kantor</span></div>
      <div class="f2-monitor-kartu"><span class="f2-monitor-angka">${adaDataPesan ? pesanHariIni : "—"}</span><span class="f2-monitor-label">Pesan hari ini</span></div>
    </div>
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Bagan anggota</h3>
    ${grup.length ? `<label class="f2-label" for="f2-pilih-grup">Grup</label>
    <select id="f2-pilih-grup" class="f2-input">
      ${grup.map((g: any) => `<option value="${esc(g?.id)}" ${aktif && g?.id === aktif.id ? "selected" : ""}>${esc(g?.name || "Grup tanpa nama")} (${Array.isArray(g?.members) ? g.members.length : 0} anggota)</option>`).join("")}
    </select>` : ""}
    ${bagan}
    <p class="f2-catatan">Status Siap/Sibuk dibaca dari pesan terakhir tiap anggota (antre/terkirim/streaming = Sibuk). Jumlah skill dari inventaris lokal di tab Skill.</p>
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Papan tugas</h3>
    <p class="f2-catatan">Papan manual untuk mencatat pekerjaan kantor — tugas tidak bergerak sendiri. Ketuk <strong>Mulai</strong> untuk memindah Belum → Jalan, lalu <strong>Selesai</strong> bila beres. Perintah mandor di bawah bisa dijadikan tugas yang langsung masuk Jalan.</p>
    <div class="f2-baris">
      <input id="f2-tugas-baru" class="f2-input f2-tumbuh" type="text" placeholder="Tugas baru, mis. Riset ide episode besok" maxlength="200">
      <button type="button" class="f2-tombol f2-tombol-utama" data-aksi="tugas-tambah">Tambah</button>
    </div>
    <div class="f2-papan">${papan}</div>
    <p class="f2-catatan">Papan tugas tersimpan lokal di perangkat ini saja.</p>
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Riwayat perintah mandor</h3>
    ${riwayatPerintah}
  </section>`;
}

/* ------------------------------------------------------------------ */
/* Tab STATISTIK — aktivitas 7 hari + cek IP + mode jaga slot (0.6.0)  */
/* ------------------------------------------------------------------ */

interface HasilIp {
  ip: string | null;
  lokasi: string | null;
  latensiMs: number | null;
  ok: boolean;
  waktuMs: number;
  galat: string | null;
}

let hasilIpPerangkat: HasilIp | null = null;
let memuatIpPerangkat = false;
const hasilIpAkun = new Map<string, HasilIp>();
const memuatIpAkun = new Set<string>();

/* Mode jaga slot: selama aplikasi berjalan, sinkron kuota berkala
   menjaga sesi akun tetap hangat + WakeLock layar bila WebView
   mendukung. Jujur: ini bukan foreground service Android — bila
   aplikasi ditutup/dibunuh sistem, penjagaan berhenti. */
const LS_JAGA_SLOT = "sumo_fase2_jaga_slot";
const LS_ONBOARDING = "sumo_fase2_onboarding_selesai";
let timerJagaSlot: number | undefined;
let wakeLockJaga: any = null;
let jagaTerakhirMs: number | null = null;
let jagaGalatTerakhir = "";

async function denyutJagaSlot(): Promise<void> {
  if (!deps) return;
  try {
    await deps.invoke("trigger_quota_sync");
    jagaTerakhirMs = Date.now();
    jagaGalatTerakhir = "";
  } catch {
    jagaGalatTerakhir = "Sinkron kuota terakhir gagal; dicoba lagi pada denyut berikutnya.";
  }
  if (panelEl && !panelEl.classList.contains("f2-panel-sembunyi") && tabAktif === "statistik") {
    renderIsi(true);
  }
}

async function terapkanJagaSlot(): Promise<void> {
  const aktif = lsBool(LS_JAGA_SLOT);
  window.clearInterval(timerJagaSlot);
  timerJagaSlot = undefined;
  if (!aktif) {
    try { await wakeLockJaga?.release?.(); } catch { /* abaikan */ }
    wakeLockJaga = null;
    return;
  }
  try {
    wakeLockJaga = await (navigator as any).wakeLock?.request?.("screen");
  } catch {
    wakeLockJaga = null; // WebView tidak mendukung; penjagaan tetap jalan tanpa WakeLock
  }
  void denyutJagaSlot();
  timerJagaSlot = window.setInterval(() => void denyutJagaSlot(), 5 * 60 * 1000);
}

function labelHari(tanggal: Date, hariIni: boolean): string {
  const teks = tanggal.toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short" });
  return hariIni ? `Hari ini · ${teks}` : teks;
}

function renderStatistik(snap: any): string {
  const grup = daftarGrup(snap);
  const sekarang = new Date();
  const awalHariIni = new Date(sekarang.getFullYear(), sekarang.getMonth(), sekarang.getDate());
  const hari: { awalMs: number; label: string; pesan: number; perintah: number }[] = [];
  for (let i = 6; i >= 0; i--) {
    const t = new Date(awalHariIni.getTime() - i * 24 * 60 * 60 * 1000);
    hari.push({ awalMs: t.getTime(), label: labelHari(t, i === 0), pesan: 0, perintah: 0 });
  }
  const awalJendela = hari[0].awalMs;
  let pesanTerawalMs: number | null = null;
  let totalPesan = 0;
  let totalPerintah = 0;
  const perPengirim = new Map<string, { nama: string; jumlah: number }>();
  for (const g of grup) {
    for (const m of Array.isArray(g?.messages) ? g.messages : []) {
      const ms = Number(m?.createdAtMs);
      if (!Number.isFinite(ms) || ms <= 0) continue;
      if (pesanTerawalMs === null || ms < pesanTerawalMs) pesanTerawalMs = ms;
      if (ms < awalJendela) continue;
      const idx = Math.min(6, Math.floor((ms - awalJendela) / (24 * 60 * 60 * 1000)));
      hari[idx].pesan++;
      totalPesan++;
      const label = String(m?.stageLabel ?? "").toLowerCase();
      if (label.includes("mandor") || label.includes("commander")) {
        hari[idx].perintah++;
        totalPerintah++;
      }
      const kunci = m?.sender ? kunciAkun(m.sender) : "pengguna";
      const nama = String(m?.senderName || (m?.role === "user" ? "Bagus (pengguna)" : "Anggota"));
      const ada = perPengirim.get(kunci);
      if (ada) ada.jumlah++;
      else perPengirim.set(kunci, { nama, jumlah: 1 });
    }
  }
  const maksHari = Math.max(0, ...hari.map((h) => h.pesan));
  const tersibuk = hari.reduce((a, b) => (b.pesan > a.pesan ? b : a), hari[0]);
  const rataRata = (totalPesan / 7).toLocaleString("id-ID", { maximumFractionDigits: 1 });
  const awalCatatanMs = pesanTerawalMs === null
    ? null
    : new Date(new Date(pesanTerawalMs).getFullYear(), new Date(pesanTerawalMs).getMonth(), new Date(pesanTerawalMs).getDate()).getTime();

  const batangHari = hari.map((h) => {
    const belumTercatat = awalCatatanMs === null || h.awalMs < awalCatatanMs;
    const pct = maksHari > 0 ? Math.round((h.pesan / maksHari) * 100) : 0;
    return `<div class="f2-stat-baris">
      <span class="f2-stat-label">${esc(h.label)}</span>
      <span class="f2-stat-rel"><span class="f2-stat-isian" data-bar-pct="${pct}"></span></span>
      <span class="f2-stat-angka">${belumTercatat && h.pesan === 0 ? "belum tercatat" : `${h.pesan} pesan${h.perintah ? ` · ${h.perintah} perintah` : ""}`}</span>
    </div>`;
  }).join("");

  const pengirimUrut = [...perPengirim.entries()].sort((a, b) => b[1].jumlah - a[1].jumlah).slice(0, 8);
  const maksPengirim = Math.max(0, ...pengirimUrut.map(([, v]) => v.jumlah));
  const batangPengirim = pengirimUrut.length
    ? pengirimUrut.map(([kunci, v]) => {
        const pct = maksPengirim > 0 ? Math.round((v.jumlah / maksPengirim) * 100) : 0;
        return `<div class="f2-stat-baris">
          <span class="f2-stat-label">${kunci !== "pengguna" ? htmlAvatar(kunci, v.nama, "f2-butir-avatar") : ""}${esc(v.nama)}</span>
          <span class="f2-stat-rel"><span class="f2-stat-isian f2-stat-isian-anggota" data-bar-pct="${pct}"></span></span>
          <span class="f2-stat-angka">${v.jumlah} pesan</span>
        </div>`;
      }).join("")
    : `<p class="f2-kosong">Belum ada pesan grup tercatat dalam 7 hari terakhir.</p>`;

  const akun = daftarAkun(snap);
  const barisIpAkun = akun.length
    ? akun.map((a: any) => {
        const kunci = kunciAkun(a);
        const hasil = hasilIpAkun.get(kunci);
        const memuat = memuatIpAkun.has(kunci);
        const jalur = a?.proxyPoolId
          ? "Kolam proxy"
          : String(a?.proxyUrl ?? "").trim()
            ? `Proxy mandiri${a?.proxyViaRelay ? " via relay" : ""}`
            : "Jaringan langsung (tanpa proxy)";
        return `<li class="f2-butir">
          <div class="f2-butir-judul">${htmlAvatar(kunci, String(a?.alias || "Akun"), "f2-butir-avatar")}${esc(a?.alias || a?.uuid || "Akun")}
            <span class="f2-lencana">${esc(namaProvider(snap, String(a?.providerId ?? "")))}</span></div>
          <div class="f2-butir-meta">Jalur: ${esc(jalur)}</div>
          ${hasil ? htmlHasilIp(hasil) : `<div class="f2-butir-meta">IP keluar belum diperiksa.</div>`}
          <div class="f2-baris">
            <button type="button" class="f2-tombol-kecil" data-aksi="ip-akun" data-kunci="${esc(kunci)}" ${memuat ? "disabled" : ""}>${memuat ? "Memeriksa…" : hasil ? "Periksa ulang IP akun" : "Cek IP akun"}</button>
          </div>
        </li>`;
      }).join("")
    : `<p class="f2-kosong">Belum ada akun di data aplikasi.</p>`;

  const jagaAktif = lsBool(LS_JAGA_SLOT);
  return `
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Statistik aktivitas 7 hari</h3>
    <div class="f2-monitor">
      <div class="f2-monitor-kartu"><span class="f2-monitor-angka">${totalPesan}</span><span class="f2-monitor-label">Pesan grup 7 hari</span></div>
      <div class="f2-monitor-kartu"><span class="f2-monitor-angka">${rataRata}</span><span class="f2-monitor-label">Rata-rata pesan/hari</span></div>
      <div class="f2-monitor-kartu"><span class="f2-monitor-angka">${totalPerintah}</span><span class="f2-monitor-label">Perintah mandor</span></div>
      <div class="f2-monitor-kartu"><span class="f2-monitor-angka">${maksHari}</span><span class="f2-monitor-label">Hari tersibuk (${esc(tersibuk.label)})</span></div>
    </div>
    <h4 class="f2-judul-kecil">Pesan per hari</h4>
    ${batangHari}
    <h4 class="f2-judul-kecil">Per anggota (7 hari)</h4>
    ${batangPengirim}
    <p class="f2-catatan">Sumber: pesan grup yang tersimpan di perangkat ini saja. Hari sebelum pesan pertama tercatat ditandai "belum tercatat" — bukan nol karangan. Pesan yang dihapus dan chat 1-lawan-1 di luar grup tidak ikut terhitung.</p>
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Cek IP</h3>
    <p class="f2-catatan">Pemeriksaan hanya berjalan saat tombol ditekan. Backend aplikasi bertanya ke <strong>ipinfo.io</strong> (cadangan <strong>api.ipify.org</strong>) — layanan itu melihat IP yang diperiksa, begitulah IP publik diketahui. Hasil hanya tampil di perangkat ini dan tidak disimpan. Untuk akun berproxy, yang terlihat layanan adalah IP keluar proxy-nya.</p>
    <div class="f2-butir">
      <div class="f2-butir-judul">IP publik perangkat ini</div>
      ${hasilIpPerangkat ? htmlHasilIp(hasilIpPerangkat) : `<div class="f2-butir-meta">Belum diperiksa.</div>`}
      <div class="f2-baris">
        <button type="button" class="f2-tombol-kecil f2-tombol-utama" data-aksi="ip-perangkat" ${memuatIpPerangkat ? "disabled" : ""}>${memuatIpPerangkat ? "Memeriksa…" : hasilIpPerangkat ? "Periksa ulang" : "Periksa IP perangkat"}</button>
      </div>
    </div>
    <h4 class="f2-judul-kecil">IP keluar per akun</h4>
    <ul class="f2-daftar">${barisIpAkun}</ul>
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Mode jaga slot</h3>
    <label class="f2-cek">
      <input type="checkbox" id="f2-jaga-slot" ${jagaAktif ? "checked" : ""}>
      <span>Jaga slot tetap hangat (sinkron kuota tiap 5 menit selama aplikasi berjalan)</span>
    </label>
    <p class="f2-catatan">Jujur soal batasnya: penjagaan berjalan selama proses aplikasi hidup — sinkron kuota berkala menyentuh sesi tiap akun dan WakeLock layar diminta bila WebView mendukung. Ini <strong>bukan</strong> foreground service Android; bila aplikasi ditutup atau dibunuh sistem, penjagaan berhenti dan slot bisa dingin lagi.</p>
    ${jagaAktif ? `<p class="f2-catatan">Status: menyala${jagaTerakhirMs ? ` · denyut terakhir ${esc(fmtWaktu(jagaTerakhirMs))}` : " · denyut pertama berjalan"}${jagaGalatTerakhir ? ` · ${esc(jagaGalatTerakhir)}` : ""}</p>` : `<p class="f2-catatan">Status: mati.</p>`}
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Panduan mulai 5 menit</h3>
    <p class="f2-catatan">Baru pertama kali memakai SUMO? Buka panduan singkat Bahasa Indonesia: tambah akun, buat grup + mandor, avatar &amp; skill, PIN + cadangan.</p>
    <button type="button" class="f2-tombol" data-aksi="onboarding-buka">Buka panduan mulai</button>
  </section>`;
}

function htmlHasilIp(h: HasilIp): string {
  if (h.galat) {
    return `<div class="f2-butir-meta">Gagal memeriksa: ${esc(h.galat)} · ${esc(fmtWaktu(h.waktuMs))}</div>`;
  }
  if (!h.ip) {
    return `<div class="f2-butir-meta">Layanan cek IP tidak menjawab IP keluar${h.latensiMs !== null ? ` (latensi ${h.latensiMs} ms)` : ""}. Coba lagi — angka tidak dikarang. · ${esc(fmtWaktu(h.waktuMs))}</div>`;
  }
  return `<div class="f2-butir-meta"><strong class="f2-mono">${esc(h.ip)}</strong>${h.lokasi ? ` · ${esc(h.lokasi)}` : ""}${h.latensiMs !== null ? ` · latensi ${h.latensiMs} ms` : ""} · diperiksa ${esc(fmtWaktu(h.waktuMs))}</div>`;
}

async function periksaIpBackend(args: Record<string, unknown>): Promise<HasilIp> {
  if (!deps) {
    return { ip: null, lokasi: null, latensiMs: null, ok: false, waktuMs: Date.now(), galat: "Backend aplikasi belum siap." };
  }
  try {
    const r = await deps.invoke("test_account_proxy", args);
    return {
      ip: r?.exitIp ? String(r.exitIp) : null,
      lokasi: r?.exitLocation ? String(r.exitLocation) : null,
      latensiMs: Number.isFinite(Number(r?.latencyMs)) ? Number(r.latencyMs) : null,
      ok: !!r?.ok,
      waktuMs: Date.now(),
      galat: null,
    };
  } catch {
    return { ip: null, lokasi: null, latensiMs: null, ok: false, waktuMs: Date.now(), galat: "Backend menolak/gagal menjalankan pemeriksaan (jaringan atau proxy tidak terjangkau)." };
  }
}

async function cekIpPerangkat(): Promise<void> {
  if (memuatIpPerangkat) return;
  memuatIpPerangkat = true;
  renderIsi(true);
  const snap = snapshot();
  const providerId = String(daftarAkun(snap)[0]?.providerId || snap?.providers?.[0]?.id || "muse");
  hasilIpPerangkat = await periksaIpBackend({
    providerId,
    proxyUrl: "",
    accountUuid: null,
    proxyPoolId: null,
    proxyPoolNodeId: null,
    proxyViaRelay: false,
  });
  memuatIpPerangkat = false;
  renderIsi(true);
}

async function cekIpAkun(kunci: string): Promise<void> {
  if (memuatIpAkun.has(kunci)) return;
  const snap = snapshot();
  const akun = daftarAkun(snap).find((a: any) => kunciAkun(a) === kunci);
  if (!akun) {
    toast("Akun tidak ditemukan di data aplikasi.");
    return;
  }
  memuatIpAkun.add(kunci);
  renderIsi(true);
  const hasil = await periksaIpBackend({
    providerId: String(akun.providerId ?? "muse"),
    proxyUrl: String(akun.proxyUrl ?? ""),
    accountUuid: String(akun.uuid ?? ""),
    proxyPoolId: akun.proxyPoolId || null,
    proxyPoolNodeId: akun.proxyPoolNodeId || null,
    proxyViaRelay: !!akun.proxyViaRelay,
  });
  hasilIpAkun.set(kunci, hasil);
  memuatIpAkun.delete(kunci);
  renderIsi(true);
}

/* Onboarding 5 menit — lapisan panduan Bahasa Indonesia. */
let langkahOnboarding = 0;
const LANGKAH_ONBOARDING: { judul: string; isi: string }[] = [
  {
    judul: "Selamat datang di SUMO",
    isi: "SUMO adalah kantor multi-AI di HP kamu: banyak akun AI, satu meja kerja. Panduan ini ±5 menit, 4 langkah. Kamu bisa melewatinya dan membukanya lagi dari Kantor → Statistik.",
  },
  {
    judul: "1 · Tambah akun",
    isi: "Di tab Kontak, ketuk + untuk menambah akun AI (Muse, ChatGPT, Gemini, API, dan lain-lain). Akun utama sebaiknya tetap mode Web; mode Langsung (Direct Protocol) hanya untuk akun pekerja karena jalurnya tidak resmi dan ada risiko pembatasan akun.",
  },
  {
    judul: "2 · Buat grup + pilih mandor",
    isi: "Buat grup kantor, masukkan anggota, lalu pilih satu mandor. Mandor membagi tugasmu ke anggota, memeriksa laporan mereka, dan merangkum hasilnya untukmu. Sebut @nama anggota untuk memanggilnya langsung; mode Paralel untuk jawaban cepat tanpa mandor.",
  },
  {
    judul: "3 · Avatar, skill, dan token",
    isi: "Ketuk avatar akun untuk mengganti foto/preset/warna supaya anggota tidak tertukar. Ketuk bilah kuota akun untuk Monitor Token. Skill dipasang lewat perintah /pasang-skill di grup atau dicatat di Kantor → Skill.",
  },
  {
    judul: "4 · Keamanan: PIN + cadangan",
    isi: "Atur PIN di Kantor → Keamanan, lalu ekspor cadangan terenkripsi (.sumo-backup) dan simpan berkas + frasa sandinya terpisah. Cadangan tidak pernah membawa sesi login atau kunci API — di HP baru kamu login ulang, itu disengaja demi keamanan.",
  },
];

function bukaOnboarding(): void {
  langkahOnboarding = 0;
  renderOnboarding();
}

function renderOnboarding(): void {
  document.getElementById("sumo-fase2-onboarding")?.remove();
  const langkah = LANGKAH_ONBOARDING[langkahOnboarding];
  const terakhir = langkahOnboarding >= LANGKAH_ONBOARDING.length - 1;
  const el = document.createElement("div");
  el.id = "sumo-fase2-onboarding";
  el.className = "f2-layar-kunci";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Panduan mulai SUMO");
  el.innerHTML = `<div class="f2-kunci-kartu f2-onboarding-kartu">
    <div class="f2-panel-judul">${esc(langkah.judul)}</div>
    <p class="f2-catatan">${esc(langkah.isi)}</p>
    <p class="f2-catatan">Langkah ${langkahOnboarding + 1} dari ${LANGKAH_ONBOARDING.length}</p>
    <div class="f2-baris">
      ${langkahOnboarding > 0 ? `<button type="button" class="f2-tombol-kecil" data-onboarding="mundur">← Kembali</button>` : ""}
      <button type="button" class="f2-tombol-kecil" data-onboarding="lewati">Lewati</button>
      <button type="button" class="f2-tombol-kecil f2-tombol-utama" data-onboarding="lanjut">${terakhir ? "Selesai, mulai bekerja" : "Lanjut →"}</button>
    </div>
  </div>`;
  document.body.appendChild(el);
  el.addEventListener("click", (ev) => {
    const tombol = (ev.target as HTMLElement).closest<HTMLElement>("[data-onboarding]");
    if (!tombol) return;
    const aksi = tombol.dataset.onboarding;
    if (aksi === "mundur") {
      langkahOnboarding = Math.max(0, langkahOnboarding - 1);
      renderOnboarding();
    } else if (aksi === "lewati" || terakhir) {
      lsSetBool(LS_ONBOARDING, true);
      el.remove();
    } else {
      langkahOnboarding++;
      renderOnboarding();
    }
  });
}

/* ------------------------------------------------------------------ */
/* Tab SKILL                                                           */
/* ------------------------------------------------------------------ */

function validasiNamaBerkas(nama: string): string | null {
  if (!nama || nama.trim() !== nama) return "Nama berkas kosong atau tidak wajar.";
  if (nama.includes("..") || nama.includes("/") || nama.includes("\\")) {
    return "Nama berkas mengandung jalur (../ atau /) — ditolak demi keamanan.";
  }
  if (/^[a-zA-Z]:/.test(nama) || nama.startsWith("~")) {
    return "Nama berkas absolut — ditolak demi keamanan.";
  }
  if (!/\.(md|txt|zip)$/i.test(nama)) return "Hanya berkas .md, .txt, atau .zip yang diterima.";
  return null;
}

async function imporSkill(berkasList: FileList): Promise<void> {
  const daftar = lsBaca<SkillLokal[]>(LS.skill, []);
  let berhasil = 0;
  const gagal: string[] = [];
  for (const berkas of Array.from(berkasList)) {
    const salahNama = validasiNamaBerkas(berkas.name);
    if (salahNama) {
      gagal.push(`${berkas.name}: ${salahNama}`);
      continue;
    }
    if (berkas.size > MAKS_BERKAS_SKILL) {
      gagal.push(`${berkas.name}: ukuran ${fmtUkuran(berkas.size)} melebihi batas 2 MB.`);
      continue;
    }
    try {
      const buffer = await berkas.arrayBuffer();
      const sha256 = await sha256Hex(buffer);
      const jenis = berkas.name.toLowerCase().endsWith(".zip")
        ? "zip"
        : berkas.name.toLowerCase().endsWith(".txt")
          ? "txt"
          : "md";
      let isi = "";
      let terpotong = false;
      if (jenis !== "zip") {
        isi = new TextDecoder("utf-8", { fatal: false }).decode(buffer);
        if (isi.length > MAKS_KARAKTER_SKILL) {
          isi = isi.slice(0, MAKS_KARAKTER_SKILL);
          terpotong = true;
        }
      }
      daftar.unshift({
        id: uid(),
        nama: berkas.name,
        jenis,
        ukuran: berkas.size,
        sha256,
        isi,
        terpotong,
        diimporMs: Date.now(),
      });
      berhasil++;
    } catch {
      gagal.push(`${berkas.name}: gagal dibaca.`);
    }
  }
  if (!lsTulis(LS.skill, daftar)) {
    toast("Penyimpanan lokal penuh — skill tidak tersimpan. Hapus skill lama dulu.");
    return;
  }
  renderIsi();
  if (berhasil) toast(`${berhasil} skill diimpor ke perpustakaan lokal.`);
  if (gagal.length) toast(gagal[0]);
}

function renderSkill(snap: any): string {
  const daftar = lsBaca<SkillLokal[]>(LS.skill, []);
  const transfer = lsBaca<TransferSkill[]>(LS.transfer, []);
  const inventaris = lsBaca<Record<string, InventarisAkun>>(LS.inventaris, {});
  const pilihanAkun = semuaPilihanAkun(snap);

  const daftarHtml = daftar.length
    ? `<ul class="f2-daftar">${daftar.map((s) => `<li class="f2-butir">
        <div class="f2-butir-judul">${esc(s.nama)} <span class="f2-lencana">.${esc(s.jenis)}</span></div>
        <div class="f2-butir-meta">${fmtUkuran(s.ukuran)} · diimpor ${esc(fmtWaktu(s.diimporMs))}${s.terpotong ? " · isi dipotong di 60.000 karakter" : ""}</div>
        <div class="f2-butir-meta f2-mono">SHA-256 ${esc(s.sha256.slice(0, 16))}…</div>
        ${s.jenis === "zip"
          ? `<div class="f2-butir-isi">Arsip .zip hanya dicatat metadatanya — isinya tidak diekstrak dan tidak dijalankan.</div>`
          : `<div class="f2-butir-isi">${esc(potong(s.isi, 240))}</div>`}
        <div class="f2-baris">
          <button type="button" class="f2-tombol-kecil" data-aksi="skill-ekspor" data-id="${esc(s.id)}">Ekspor .md</button>
          <button type="button" class="f2-tombol-kecil f2-tombol-bahaya" data-aksi="skill-hapus" data-id="${esc(s.id)}">Hapus</button>
        </div>
      </li>`).join("")}</ul>`
    : `<p class="f2-kosong">Perpustakaan masih kosong. Impor berkas skill .md/.txt/.zip dari perangkat.</p>`;

  const transferHtml = transfer.length
    ? `<ul class="f2-daftar">${transfer.slice(0, 30).map((t) => `<li class="f2-butir">
        <div class="f2-butir-judul">${esc(t.skillNama)} → ${esc(t.akunLabel)}</div>
        <div class="f2-butir-meta">${esc(fmtWaktu(t.waktuMs))} · status: ${esc(t.status)}</div>
      </li>`).join("")}</ul>`
    : `<p class="f2-kosong">Belum ada riwayat transfer tercatat.</p>`;

  const inventarisHtml = pilihanAkun.length
    ? pilihanAkun.map((akun) => {
        const inv = inventaris[akun.kunci] || { skillIds: [], dilaporkanMs: null, ringkasan: "" };
        const kotak = daftar.length
          ? daftar.map((s) => `<label class="f2-cek">
              <input type="checkbox" data-inventaris-akun="${esc(akun.kunci)}" data-inventaris-skill="${esc(s.id)}" ${inv.skillIds.includes(s.id) ? "checked" : ""}>
              <span>${esc(s.nama)}</span>
            </label>`).join("")
          : `<p class="f2-kosong">Impor skill dulu agar bisa ditandai terpasang.</p>`;
        return `<details class="f2-rincian">
          <summary class="f2-rincian-judul">${esc(akun.label)} — ${inv.skillIds.length} skill terpasang
            <span class="f2-butir-waktu">terakhir dilaporkan: ${esc(fmtWaktu(inv.dilaporkanMs))}</span>
          </summary>
          <div class="f2-rincian-isi">
            ${kotak}
            <div class="f2-baris">
              <button type="button" class="f2-tombol-kecil" data-aksi="inventaris-lapor" data-akun="${esc(akun.kunci)}">Catat laporan inventaris</button>
              ${inv.ringkasan ? `<button type="button" class="f2-tombol-kecil" data-aksi="inventaris-salin" data-akun="${esc(akun.kunci)}">Salin ringkasan</button>` : ""}
            </div>
            ${inv.ringkasan ? `<textarea class="f2-input f2-area" rows="4" readonly>${esc(inv.ringkasan)}</textarea>` : ""}
          </div>
        </details>`;
      }).join("")
    : `<p class="f2-kosong">Belum ada akun di data aplikasi.</p>`;

  return `
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Perpustakaan skill lokal</h3>
    <p class="f2-catatan">Impor .md/.txt/.zip maksimal 2 MB. Isi teks disimpan maksimal 60.000 karakter. Berkas .zip hanya dicatat nama, ukuran, dan hash SHA-256 — isinya tidak diekstrak dan tidak dijalankan.</p>
    <label class="f2-label" for="f2-impor-skill">Pilih berkas skill</label>
    <input id="f2-impor-skill" class="f2-input" type="file" accept=".md,.txt,.zip" multiple>
    ${daftarHtml}
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Catat transfer skill</h3>
    <p class="f2-catatan">Pencatatan manual: panel ini tidak mengirim skill ke akun mana pun. Catat di sini setelah kamu mengirimnya sendiri, supaya riwayatnya rapi.</p>
    <label class="f2-label" for="f2-transfer-skill">Skill</label>
    <select id="f2-transfer-skill" class="f2-input">
      ${daftar.length ? daftar.map((s) => `<option value="${esc(s.id)}">${esc(s.nama)}</option>`).join("") : `<option value="">(perpustakaan kosong)</option>`}
    </select>
    <label class="f2-label" for="f2-transfer-akun">Kirim ke akun</label>
    <select id="f2-transfer-akun" class="f2-input">
      ${pilihanAkun.length ? pilihanAkun.map((a) => `<option value="${esc(a.kunci)}">${esc(a.label)}</option>`).join("") : `<option value="">(belum ada akun)</option>`}
    </select>
    <label class="f2-label" for="f2-transfer-status">Status</label>
    <select id="f2-transfer-status" class="f2-input">
      <option value="Tercatat">Tercatat</option>
      <option value="Terkirim manual">Terkirim manual</option>
      <option value="Selesai">Selesai</option>
      <option value="Gagal">Gagal</option>
    </select>
    <button type="button" class="f2-tombol f2-tombol-utama" data-aksi="transfer-catat">Catat transfer</button>
    <h4 class="f2-judul-kecil">Riwayat transfer</h4>
    ${transferHtml}
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Inventaris skill per akun</h3>
    <p class="f2-catatan">Jujur: inventaris ini dicatat lokal dari laporan anggota/pengguna, bukan dibaca otomatis dari akun. Centang skill yang terpasang, lalu tekan "Catat laporan inventaris" untuk memperbarui stempel waktu dan ringkasan siap salin.</p>
    ${inventarisHtml}
  </section>`;
}

/* ------------------------------------------------------------------ */
/* Tab TEMPLATE                                                        */
/* ------------------------------------------------------------------ */

function htmlKartuTemplate(opts: {
  id: string;
  judul: string;
  kategori: string;
  isi: string;
  sumber: "bawaan" | "aplikasi" | "sendiri";
}): string {
  return `<li class="f2-butir">
    <div class="f2-butir-judul">${esc(opts.judul)} <span class="f2-lencana">${esc(opts.kategori)}</span></div>
    <div class="f2-butir-isi">${esc(potong(opts.isi, 220))}</div>
    <div class="f2-baris">
      <button type="button" class="f2-tombol-kecil f2-tombol-utama" data-aksi="template-salin" data-sumber="${opts.sumber}" data-id="${esc(opts.id)}">Salin template</button>
      <button type="button" class="f2-tombol-kecil" data-aksi="template-ekspor" data-sumber="${opts.sumber}" data-id="${esc(opts.id)}">Ekspor .md</button>
      ${opts.sumber === "sendiri" ? `<button type="button" class="f2-tombol-kecil f2-tombol-bahaya" data-aksi="template-hapus" data-id="${esc(opts.id)}">Hapus</button>` : ""}
    </div>
  </li>`;
}

function cariTemplate(snap: any, sumber: string, id: string): { judul: string; isi: string } | null {
  if (sumber === "bawaan") {
    const t = TEMPLATE_BAWAAN.find((x) => x.id === id);
    return t ? { judul: t.judul, isi: t.isi } : null;
  }
  if (sumber === "aplikasi") {
    const daftar = Array.isArray(snap?.promptTemplates) ? snap.promptTemplates : [];
    const t = daftar.find((x: any) => String(x?.id) === id);
    return t ? { judul: String(t.title || t.shortcut || "Template"), isi: String(t.content ?? "") } : null;
  }
  const t = lsBaca<TemplateSendiri[]>(LS.template, []).find((x) => x.id === id);
  return t ? { judul: t.judul, isi: t.isi } : null;
}

function renderTemplate(snap: any): string {
  const dariAplikasi = Array.isArray(snap?.promptTemplates) ? snap.promptTemplates : [];
  const sendiri = lsBaca<TemplateSendiri[]>(LS.template, []);
  const unduhan = lsBaca<RiwayatUnduhan[]>(LS.unduhan, []);
  const kategori = ["AI", "Sosial", "Flow"] as const;

  return `
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Template bawaan</h3>
    <p class="f2-catatan">Klik "Salin template", lalu tempel di chat mana pun dan ganti bagian dalam kurung siku.</p>
    ${kategori.map((k) => `<h4 class="f2-judul-kecil">Kategori ${k}</h4>
      <ul class="f2-daftar">${TEMPLATE_BAWAAN.filter((t) => t.kategori === k)
        .map((t) => htmlKartuTemplate({ id: t.id, judul: t.judul, kategori: t.kategori, isi: t.isi, sumber: "bawaan" }))
        .join("")}</ul>`).join("")}
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Template dari aplikasi</h3>
    ${dariAplikasi.length
      ? `<ul class="f2-daftar">${dariAplikasi.map((t: any) => htmlKartuTemplate({
          id: String(t?.id ?? ""),
          judul: String(t?.title || t?.shortcut || "Template tanpa judul"),
          kategori: t?.shortcut ? `/${t.shortcut}` : "Aplikasi",
          isi: String(t?.content ?? ""),
          sumber: "aplikasi",
        })).join("")}</ul>`
      : `<p class="f2-kosong">Belum ada template prompt di data aplikasi.</p>`}
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Template sendiri</h3>
    ${sendiri.length
      ? `<ul class="f2-daftar">${sendiri.map((t) => htmlKartuTemplate({ id: t.id, judul: t.judul, kategori: t.kategori, isi: t.isi, sumber: "sendiri" })).join("")}</ul>`
      : `<p class="f2-kosong">Belum ada template sendiri. Tambah di bawah, tersimpan lokal.</p>`}
    <label class="f2-label" for="f2-template-judul">Judul</label>
    <input id="f2-template-judul" class="f2-input" type="text" maxlength="120" placeholder="Mis. Prompt thumbnail">
    <label class="f2-label" for="f2-template-kategori">Kategori</label>
    <select id="f2-template-kategori" class="f2-input">
      <option value="AI">AI</option>
      <option value="Sosial">Sosial</option>
      <option value="Flow">Flow</option>
      <option value="Lainnya">Lainnya</option>
    </select>
    <label class="f2-label" for="f2-template-isi">Isi template</label>
    <textarea id="f2-template-isi" class="f2-input f2-area" rows="5" placeholder="Tulis template prompt di sini. Pakai [kurung siku] untuk bagian yang diganti."></textarea>
    <button type="button" class="f2-tombol f2-tombol-utama" data-aksi="template-tambah">Tambah template</button>
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Riwayat unduhan panel</h3>
    <p class="f2-catatan">Hanya ekspor/unduhan yang dilakukan dari panel Fase 2 ini (ekspor skill dan template). Unduhan dari layar lain tidak tercatat di sini.</p>
    ${unduhan.length
      ? `<ul class="f2-daftar">${unduhan.slice(0, 30).map((u) => `<li class="f2-butir">
          <div class="f2-butir-judul">${esc(u.nama)}</div>
          <div class="f2-butir-meta">${esc(fmtWaktu(u.waktuMs))} · ${fmtUkuran(u.ukuran)}</div>
        </li>`).join("")}</ul>
        <button type="button" class="f2-tombol-kecil f2-tombol-bahaya" data-aksi="unduhan-bersihkan">Bersihkan riwayat</button>`
      : `<p class="f2-kosong">Belum ada unduhan dari panel ini.</p>`}
  </section>`;
}

/* ------------------------------------------------------------------ */
/* Tab API — vault lokal terenkripsi                                   */
/* ------------------------------------------------------------------ */

async function kunciDariFrasa(frasa: string, salt: ArrayBuffer): Promise<CryptoKey> {
  const bahan = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(frasa),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 210000, hash: "SHA-256" },
    bahan,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function enkripsiKunciApi(kunciApi: string, frasa: string): Promise<KunciTerenkripsi> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const kunci = await kunciDariFrasa(frasa, salt.buffer);
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    kunci,
    new TextEncoder().encode(kunciApi),
  );
  return { saltB64: b64DariBuffer(salt.buffer), ivB64: b64DariBuffer(iv.buffer), dataB64: b64DariBuffer(data) };
}

async function dekripsiKunciApi(enkr: KunciTerenkripsi, frasa: string): Promise<string> {
  const kunci = await kunciDariFrasa(frasa, bufferDariB64(enkr.saltB64));
  const hasil = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: new Uint8Array(bufferDariB64(enkr.ivB64)) },
    kunci,
    bufferDariB64(enkr.dataB64),
  );
  return new TextDecoder().decode(hasil);
}

function renderApi(): string {
  const peserta = lsBaca<PesertaApi[]>(LS.api, []);
  return `
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Peserta API multi-provider</h3>
    <p class="f2-catatan">Daftar peserta API untuk kantor. Panel ini TIDAK memanggil API provider mana pun — hanya mencatat peserta dan menyimpan kuncinya dengan aman di perangkat.</p>
    <p class="f2-catatan">Vault lokal: kunci API dienkripsi AES-GCM dengan kunci turunan PBKDF2 dari frasa sandi vault yang kamu masukkan saat menyimpan/membuka. Frasa tidak pernah disimpan. Ini vault lokal terenkripsi frasa sandi, BUKAN Android Keystore — bila frasa lupa, kunci tidak bisa dibuka lagi. Kunci utuh tidak pernah ditampilkan, hanya 4 karakter terakhir.</p>
    ${peserta.length
      ? `<ul class="f2-daftar">${peserta.map((p) => `<li class="f2-butir">
          <div class="f2-butir-judul">${esc(p.nama)} <span class="f2-lencana">${esc(p.provider)}</span></div>
          <div class="f2-butir-meta f2-mono">${esc(p.baseUrl)}</div>
          <div class="f2-butir-meta">Model: ${esc(p.model || "—")} · Kunci: ${p.enkripsi ? `••••${esc(p.empatTerakhir)} (terenkripsi)` : "belum diisi"} · ditambah ${esc(fmtWaktu(p.dibuatMs))}</div>
          <div class="f2-baris">
            ${p.enkripsi ? `<button type="button" class="f2-tombol-kecil" data-aksi="api-salin-kunci" data-id="${esc(p.id)}">Salin kunci (perlu frasa)</button>` : ""}
            <button type="button" class="f2-tombol-kecil f2-tombol-bahaya" data-aksi="api-hapus" data-id="${esc(p.id)}">Hapus</button>
          </div>
        </li>`).join("")}</ul>`
      : `<p class="f2-kosong">Belum ada peserta API. Tambah dari preset atau kustom di bawah.</p>`}
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Tambah peserta</h3>
    <label class="f2-label" for="f2-api-preset">Preset provider</label>
    <select id="f2-api-preset" class="f2-input">
      ${PRESET_API.map((p, i) => `<option value="${i}">${esc(p.provider)} — ${esc(p.baseUrl)}</option>`).join("")}
      <option value="kustom">Kustom (isi sendiri)</option>
    </select>
    <p class="f2-catatan" id="f2-api-preset-catatan">${esc(PRESET_API[0].catatan)} Model contoh: ${esc(PRESET_API[0].modelContoh)}.</p>
    <label class="f2-label" for="f2-api-nama">Nama peserta</label>
    <input id="f2-api-nama" class="f2-input" type="text" maxlength="80" placeholder="Mis. DeepSeek utama">
    <label class="f2-label" for="f2-api-base">Base URL</label>
    <input id="f2-api-base" class="f2-input" type="url" value="${esc(PRESET_API[0].baseUrl)}">
    <label class="f2-label" for="f2-api-model">Model</label>
    <input id="f2-api-model" class="f2-input" type="text" value="${esc(PRESET_API[0].modelContoh)}">
    <label class="f2-label" for="f2-api-kunci">Kunci API (boleh kosong, diisi nanti)</label>
    <input id="f2-api-kunci" class="f2-input" type="password" autocomplete="off" placeholder="Tempel kunci API di sini">
    <label class="f2-label" for="f2-api-frasa">Frasa sandi vault (wajib bila mengisi kunci; dipakai juga untuk menyalin kunci)</label>
    <input id="f2-api-frasa" class="f2-input" type="password" autocomplete="off" placeholder="Frasa sandi vault kamu">
    <button type="button" class="f2-tombol f2-tombol-utama" data-aksi="api-tambah">Simpan peserta</button>
  </section>`;
}

/* ------------------------------------------------------------------ */
/* Tab KEAMANAN                                                        */
/* ------------------------------------------------------------------ */

interface StatusPin {
  set: boolean;
  unlocked: boolean;
}

let galatPinTerakhir = "";
function teksGalat(e: unknown): string {
  const t = typeof e === "string" ? e : (e as any)?.message ?? String(e ?? "");
  return t.trim().slice(0, 200);
}
async function ambilStatusPin(): Promise<StatusPin | null> {
  if (!deps) return null;
  try {
    const hasil = await deps.invoke("app_pin_status");
    galatPinTerakhir = "";
    return { set: !!hasil?.set, unlocked: !!hasil?.unlocked };
  } catch (e) {
    galatPinTerakhir = teksGalat(e);
    return null;
  }
}

function renderKeamanan(snap: any): string {
  const kunciSaatMulai = lsBool(LS.kunciSaatMulai);
  const modeLancar = lsBool(LS.modeLancar);
  const suaraAktif = snap?.settings?.replySoundEnabled === true;
  return `
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">PIN aplikasi</h3>
    <p class="f2-catatan" id="f2-pin-status">Memeriksa status PIN ke backend…</p>
    <label class="f2-label" for="f2-pin-baru">PIN baru (minimal 6 digit angka)</label>
    <input id="f2-pin-baru" class="f2-input" type="password" inputmode="numeric" autocomplete="new-password" placeholder="PIN baru">
    <label class="f2-label" for="f2-pin-konfirmasi">Ulangi PIN baru</label>
    <input id="f2-pin-konfirmasi" class="f2-input" type="password" inputmode="numeric" autocomplete="new-password" placeholder="Ulangi PIN baru">
    <button type="button" class="f2-tombol f2-tombol-utama" data-aksi="pin-atur">Atur PIN</button>
    <label class="f2-label" for="f2-pin-masuk">PIN untuk buka kunci / hapus PIN</label>
    <input id="f2-pin-masuk" class="f2-input" type="password" inputmode="numeric" autocomplete="current-password" placeholder="PIN kamu">
    <div class="f2-baris">
      <button type="button" class="f2-tombol-kecil" data-aksi="pin-buka">Buka kunci</button>
      <button type="button" class="f2-tombol-kecil" data-aksi="pin-kunci">Kunci sekarang</button>
      <button type="button" class="f2-tombol-kecil f2-tombol-bahaya" data-aksi="pin-hapus">Hapus PIN</button>
    </div>
    <label class="f2-cek">
      <input type="checkbox" id="f2-kunci-saat-mulai" ${kunciSaatMulai ? "checked" : ""}>
      <span>Kunci aplikasi saat mulai (layar PIN tampil sebelum panel bisa dibuka, bila PIN terpasang)</span>
    </label>
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Biometrik</h3>
    <p class="f2-catatan">Mencoba WebAuthn platform (sidik jari/wajah perangkat) bila tersedia. Biometrik belum terhubung ke PIN aplikasi, jadi PIN tetap cara utama membuka kunci — panel ini tidak pura-pura berhasil.</p>
    <button type="button" class="f2-tombol" data-aksi="biometrik">Coba biometrik</button>
    <p class="f2-catatan" id="f2-biometrik-hasil"></p>
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Mode lancar</h3>
    <label class="f2-cek">
      <input type="checkbox" id="f2-mode-lancar" ${modeLancar ? "checked" : ""}>
      <span>Mode lancar (matikan blur &amp; animasi berat)</span>
    </label>
    <p class="f2-catatan">Untuk HP kentang: mode lancar menambah class <span class="f2-mono">f2-mode-lancar</span> ke dokumen sehingga CSS mematikan efek blur dan animasi berat. Gerbang performa Fase 2: panel harus tetap ringan dibuka di HP kelas bawah — bila masih terasa berat, laporkan sebagai bug performa, bukan ditambal efek baru.</p>
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Keamanan token</h3>
    <p class="f2-catatan">Lapisan yang benar-benar berjalan di versi ini:</p>
    <ul class="f2-daftar">
      <li class="f2-butir"><div class="f2-butir-isi"><strong>Data akun &amp; token sesi</strong> tersimpan terenkripsi AES-256-GCM di perangkat (berkas data akun tidak plaintext; berkas plaintext lama dimigrasi lalu ditulis ulang terenkripsi).</div></li>
      <li class="f2-butir"><div class="f2-butir-isi"><strong>Kunci API peserta</strong> terenkripsi AES-GCM dari frasa sandi vault kamu; frasa tidak disimpan, kunci utuh tidak pernah ditampilkan.</div></li>
      <li class="f2-butir"><div class="f2-butir-isi"><strong>PIN aplikasi</strong> hanya disimpan sebagai hash PBKDF2 + salt, bukan PIN plaintext.</div></li>
      <li class="f2-butir"><div class="f2-butir-isi"><strong>Cadangan ekspor</strong> memakai daftar-izin: sesi/cookie, kunci API mentah, PIN, token sinkronisasi, dan konfigurasi proxy tidak pernah ikut berkas.</div></li>
    </ul>
    <p class="f2-catatan"><strong>Batas jujur:</strong> kunci enkripsi data akun masih berkas kunci perangkat di folder data yang sama, <strong>belum Android Keystore</strong>. Artinya enkripsi ini melindungi berkas data yang tersalin sendiri, tetapi bukan pengganti kunci layar HP dan PIN. Pembungkusan kunci dengan Android Keystore adalah pekerjaan lanjutan yang dinyatakan terbuka, bukan diklaim sudah ada.</p>
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Cadangan konfigurasi terenkripsi</h3>
    <p class="f2-catatan">Ekspor daftar akun, grup kantor + mandor, template, perpustakaan skill, inventaris, dan pengaturan aman ke satu berkas <span class="f2-mono">.sumo-backup</span> terenkripsi frasa sandi (PBKDF2 600.000 iterasi + AES-256-GCM). Berkas hasil ekspor tersimpan di folder <strong>Unduhan</strong> dengan nama <span class="f2-mono">sumo-backup-TANGGAL-JAM.sumo-backup</span> — nama dan lokasinya ditampilkan setelah ekspor. Pindah HP tidak lagi mulai dari nol.</p>
    <p class="f2-catatan"><strong>Tidak pernah ikut ekspor:</strong> semua bentuk kredensial — sesi login/cookie, kunci API mentah (hanya nama provider + label), PIN, token sinkronisasi, kata sandi WebDAV, frasa sync, dan konfigurasi/langganan proxy. Di perangkat baru kamu login ulang dan menempel kunci API lagi.</p>
    <p class="f2-catatan"><strong>Frasa sandi tidak disimpan dan tidak ada jalur pemulihan.</strong> Lupa frasa sandi = berkas cadangan tidak bisa dibuka, selamanya. Simpan frasanya di tempat aman.</p>
    <label class="f2-label" for="f2-cadangan-frasa">Frasa sandi cadangan (minimal 12 karakter)</label>
    <input id="f2-cadangan-frasa" class="f2-input" type="password" autocomplete="new-password" placeholder="Frasa sandi cadangan">
    <label class="f2-label" for="f2-cadangan-frasa-ulang">Ulangi frasa sandi (untuk ekspor)</label>
    <input id="f2-cadangan-frasa-ulang" class="f2-input" type="password" autocomplete="new-password" placeholder="Ulangi frasa sandi">
    <button type="button" class="f2-tombol f2-tombol-utama" data-aksi="cadangan-ekspor">Ekspor cadangan terenkripsi</button>
    <label class="f2-label" for="f2-cadangan-berkas">Berkas cadangan untuk impor (.sumo-backup, atau konfigurasi lama v0.6.5)</label>
    <input id="f2-cadangan-berkas" class="f2-input" type="file">
    <button type="button" class="f2-tombol" data-aksi="cadangan-impor">Impor cadangan</button>
    <p class="f2-catatan" id="f2-cadangan-hasil"></p>
  </section>
  <section class="f2-bagian">
    <h3 class="f2-judul-bagian">Info Fase 2</h3>
    <ul class="f2-daftar">
      <li class="f2-butir"><div class="f2-butir-judul">Suara balasan</div>
        <div class="f2-butir-isi">Status saat ini: ${suaraAktif ? "menyala (diatur di pengaturan aplikasi)" : "mati (bawaan)"}. Suara balasan memang mati secara bawaan agar tidak mengganggu.</div></li>
      <li class="f2-butir"><div class="f2-butir-judul">Bahasa antarmuka</div>
        <div class="f2-butir-isi">Label native Bahasa Indonesia di seluruh panel Fase 2: Kantor, Skill, Template, API, Keamanan.</div></li>
    </ul>
  </section>`;
}

async function segarkanStatusPin(): Promise<void> {
  const el = document.getElementById("f2-pin-status");
  if (!el) return;
  const status = await ambilStatusPin();
  if (!document.body.contains(el)) return;
  el.textContent = status
    ? status.set
      ? `Status: PIN terpasang, aplikasi ${status.unlocked ? "sedang terbuka" : "sedang terkunci"}.`
      : "Status: PIN belum terpasang. Atur PIN di bawah untuk mengaktifkan kunci aplikasi."
    : `Status PIN tidak bisa dibaca. Alasan backend: ${galatPinTerakhir || "tidak diketahui"}`;
}

async function cobaBiometrik(targetHasil: HTMLElement | null): Promise<void> {
  const lapor = (pesan: string) => {
    if (targetHasil) targetHasil.textContent = pesan;
    toast(pesan);
  };
  try {
    if (!window.PublicKeyCredential || !navigator.credentials?.get) {
      lapor("Biometrik WebAuthn tidak tersedia di perangkat/browser ini. Pakai PIN.");
      return;
    }
    const tersedia = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable?.();
    if (!tersedia) {
      lapor("Tidak ada autentikator biometrik platform yang tersedia. Pakai PIN.");
      return;
    }
    const tantangan = crypto.getRandomValues(new Uint8Array(32));
    await navigator.credentials.get({
      publicKey: {
        challenge: tantangan.buffer,
        timeout: 60000,
        userVerification: "required",
      },
    });
    lapor("Biometrik perangkat terverifikasi, tetapi belum terhubung ke PIN aplikasi. Masukkan PIN untuk membuka kunci.");
  } catch {
    lapor("Biometrik gagal atau dibatalkan (belum ada kredensial terdaftar untuk aplikasi ini). Pakai PIN.");
  }
}

/* ------------------------------------------------------------------ */
/* Kerangka panel                                                      */
/* ------------------------------------------------------------------ */

const TAB_DEF: { id: TabId; label: string }[] = [
  { id: "kantor", label: "Kantor" },
  { id: "statistik", label: "Statistik" },
  { id: "skill", label: "Skill" },
  { id: "template", label: "Template" },
  { id: "api", label: "API" },
  { id: "keamanan", label: "Keamanan" },
];

function renderIsi(jagaGulir = false): void {
  if (!isiEl || !panelEl) return;
  const gulirSebelum = jagaGulir ? isiEl.scrollTop : 0;
  const snap = snapshot();
  panelEl.querySelectorAll<HTMLElement>("[data-tab]").forEach((tombol) => {
    const aktif = tombol.dataset.tab === tabAktif;
    tombol.classList.toggle("f2-tab-aktif", aktif);
    tombol.setAttribute("aria-selected", aktif ? "true" : "false");
  });
  isiEl.innerHTML =
    tabAktif === "kantor"
      ? renderKantor(snap)
      : tabAktif === "statistik"
        ? renderStatistik(snap)
        : tabAktif === "skill"
        ? renderSkill(snap)
        : tabAktif === "template"
          ? renderTemplate(snap)
          : tabAktif === "api"
            ? renderApi()
            : renderKeamanan(snap);
  isiEl.scrollTop = gulirSebelum;
  if (tabAktif === "keamanan") void segarkanStatusPin();
}

function nilaiInput(id: string): string {
  const el = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
  return el ? el.value : "";
}

function kosongkanInput(id: string): void {
  const el = document.getElementById(id) as HTMLInputElement | null;
  if (el) el.value = "";
}

async function tanganiKlik(aksi: string, tombol: HTMLElement): Promise<void> {
  const id = tombol.dataset.id || "";
  const snap = snapshot();

  if (aksi === "tutup-panel") {
    panelEl?.classList.add("f2-panel-sembunyi");
    return;
  }
  if (aksi === "avatar-ganti") {
    bukaLembarAvatar(tombol.dataset.kunci || "", tombol.dataset.nama || "Anggota");
    return;
  }
  if (aksi === "muat-ulang") {
    renderIsi();
    toast("Data dimuat ulang dari aplikasi.");
    return;
  }
  if (aksi === "ip-perangkat") { void cekIpPerangkat(); return; }
  if (aksi === "ip-akun") { void cekIpAkun(tombol.dataset.kunci || ""); return; }
  if (aksi === "onboarding-buka") { bukaOnboarding(); return; }

  /* --- Kantor: papan tugas --- */
  if (aksi === "tugas-tambah") {
    const judul = nilaiInput("f2-tugas-baru").trim();
    if (!judul) return toast("Isi judul tugas dulu.");
    const tugas = lsBaca<Tugas[]>(LS.tugas, []);
    tugas.unshift({ id: uid(), judul, kolom: "belum", dibuatMs: Date.now() });
    lsTulis(LS.tugas, tugas);
    renderIsi();
    return;
  }
  if (aksi === "tugas-dari-perintah") {
    const judul = String(tombol.dataset.judul || "").trim();
    if (!judul) return toast("Perintah ini kosong, tidak bisa dijadikan tugas.");
    const tugas = lsBaca<Tugas[]>(LS.tugas, []);
    if (tugas.some((t) => t.judul === judul && t.kolom !== "selesai")) {
      return toast("Tugas dari perintah ini sudah ada di papan.");
    }
    tugas.unshift({ id: uid(), judul, kolom: "jalan", dibuatMs: Date.now() });
    lsTulis(LS.tugas, tugas);
    renderIsi();
    toast("Tugas ditambahkan ke kolom Jalan.");
    return;
  }
  if (aksi === "tugas-kiri" || aksi === "tugas-kanan" || aksi === "tugas-hapus") {
    const urutan: KolomTugas[] = ["belum", "jalan", "selesai"];
    let tugas = lsBaca<Tugas[]>(LS.tugas, []);
    if (aksi === "tugas-hapus") {
      tugas = tugas.filter((t) => t.id !== id);
    } else {
      const t = tugas.find((x) => x.id === id);
      if (t) {
        const i = urutan.indexOf(t.kolom) + (aksi === "tugas-kanan" ? 1 : -1);
        if (i >= 0 && i < urutan.length) t.kolom = urutan[i];
      }
    }
    lsTulis(LS.tugas, tugas);
    renderIsi();
    return;
  }

  /* --- Skill --- */
  if (aksi === "skill-hapus") {
    lsTulis(LS.skill, lsBaca<SkillLokal[]>(LS.skill, []).filter((s) => s.id !== id));
    renderIsi();
    toast("Skill dihapus dari perpustakaan lokal.");
    return;
  }
  if (aksi === "skill-ekspor") {
    const s = lsBaca<SkillLokal[]>(LS.skill, []).find((x) => x.id === id);
    if (!s) return;
    const isi =
      s.jenis === "zip"
        ? `# ${s.nama}\n\nArsip .zip — hanya metadata yang dicatat panel Fase 2.\n\n- Ukuran: ${fmtUkuran(s.ukuran)}\n- SHA-256: ${s.sha256}\n- Diimpor: ${fmtWaktu(s.diimporMs)}\n\nIsi arsip tidak diekstrak dan tidak dijalankan oleh panel.\n`
        : s.isi;
    try {
      const tersimpan = await unduhTeks(
        `${namaBerkasAman(s.nama.replace(/\.(md|txt|zip)$/i, ""))}.md`,
        isi,
      );
      toast(`Skill tersimpan: ${tersimpan.nama} di ${tersimpan.lokasi}`);
    } catch (e) {
      toast(`Gagal menyimpan skill. Alasan: ${teksGalat(e) || "tidak diketahui"}`);
    }
    return;
  }
  if (aksi === "transfer-catat") {
    const skillId = nilaiInput("f2-transfer-skill");
    const akunKunci = nilaiInput("f2-transfer-akun");
    const status = nilaiInput("f2-transfer-status") || "Tercatat";
    const skill = lsBaca<SkillLokal[]>(LS.skill, []).find((s) => s.id === skillId);
    const akun = semuaPilihanAkun(snap).find((a) => a.kunci === akunKunci);
    if (!skill) return toast("Pilih skill dulu (impor bila perpustakaan kosong).");
    if (!akun) return toast("Pilih akun tujuan dulu.");
    const daftar = lsBaca<TransferSkill[]>(LS.transfer, []);
    daftar.unshift({ id: uid(), skillNama: skill.nama, akunLabel: akun.label, status, waktuMs: Date.now() });
    lsTulis(LS.transfer, daftar.slice(0, 100));
    renderIsi();
    toast(`Transfer "${skill.nama}" ke ${akun.label} dicatat (${status}).`);
    return;
  }
  if (aksi === "inventaris-lapor" || aksi === "inventaris-salin") {
    const akunKunci = tombol.dataset.akun || "";
    const inventaris = lsBaca<Record<string, InventarisAkun>>(LS.inventaris, {});
    const inv = inventaris[akunKunci] || { skillIds: [], dilaporkanMs: null, ringkasan: "" };
    if (aksi === "inventaris-salin") {
      if (inv.ringkasan) await salinTeks(inv.ringkasan, "Ringkasan inventaris disalin.");
      return;
    }
    const akun = semuaPilihanAkun(snap).find((a) => a.kunci === akunKunci);
    const namaSkill = inv.skillIds
      .map((sid) => lsBaca<SkillLokal[]>(LS.skill, []).find((s) => s.id === sid)?.nama)
      .filter(Boolean) as string[];
    inv.dilaporkanMs = Date.now();
    inv.ringkasan = [
      `Inventaris skill — ${akun?.label || akunKunci}`,
      `Terakhir dilaporkan: ${fmtWaktu(inv.dilaporkanMs)}`,
      `Jumlah skill terpasang: ${namaSkill.length}`,
      ...namaSkill.map((n, i) => `${i + 1}. ${n}`),
      "(Dicatat lokal dari laporan anggota, bukan dibaca otomatis dari akun.)",
    ].join("\n");
    inventaris[akunKunci] = inv;
    lsTulis(LS.inventaris, inventaris);
    renderIsi();
    toast("Laporan inventaris dicatat. Ringkasan siap disalin.");
    return;
  }

  /* --- Template --- */
  if (aksi === "template-salin" || aksi === "template-ekspor") {
    const t = cariTemplate(snap, tombol.dataset.sumber || "", id);
    if (!t) return toast("Template tidak ditemukan.");
    if (aksi === "template-salin") {
      await salinTeks(t.isi, `Template "${t.judul}" disalin. Tempel dan ganti kurung sikunya.`);
    } else {
      try {
        const tersimpan = await unduhTeks(
          `${namaBerkasAman(t.judul)}.md`,
          `# ${t.judul}\n\n${t.isi}\n`,
        );
        toast(`Template tersimpan: ${tersimpan.nama} di ${tersimpan.lokasi}`);
      } catch (e) {
        toast(`Gagal menyimpan template. Alasan: ${teksGalat(e) || "tidak diketahui"}`);
      }
      renderIsi();
    }
    return;
  }
  if (aksi === "template-tambah") {
    const judul = nilaiInput("f2-template-judul").trim();
    const kategori = nilaiInput("f2-template-kategori") || "Lainnya";
    const isi = nilaiInput("f2-template-isi").trim();
    if (!judul || !isi) return toast("Judul dan isi template wajib diisi.");
    const daftar = lsBaca<TemplateSendiri[]>(LS.template, []);
    daftar.unshift({ id: uid(), judul, kategori, isi, dibuatMs: Date.now() });
    lsTulis(LS.template, daftar);
    renderIsi();
    toast("Template sendiri tersimpan lokal.");
    return;
  }
  if (aksi === "template-hapus") {
    lsTulis(LS.template, lsBaca<TemplateSendiri[]>(LS.template, []).filter((t) => t.id !== id));
    renderIsi();
    toast("Template sendiri dihapus.");
    return;
  }
  if (aksi === "unduhan-bersihkan") {
    lsTulis(LS.unduhan, []);
    renderIsi();
    toast("Riwayat unduhan panel dibersihkan.");
    return;
  }

  /* --- API --- */
  if (aksi === "api-tambah") {
    const presetPilih = nilaiInput("f2-api-preset");
    const preset = presetPilih === "kustom" ? null : PRESET_API[Number(presetPilih)] || PRESET_API[0];
    const provider = preset ? preset.provider : "Kustom";
    const nama = nilaiInput("f2-api-nama").trim() || provider;
    const baseUrl = nilaiInput("f2-api-base").trim();
    const model = nilaiInput("f2-api-model").trim();
    const kunciApi = nilaiInput("f2-api-kunci").trim();
    const frasa = nilaiInput("f2-api-frasa");
    if (!/^https?:\/\//i.test(baseUrl)) return toast("Base URL harus diawali https:// (atau http:// untuk lokal).");
    let enkripsi: KunciTerenkripsi | null = null;
    if (kunciApi) {
      if (frasa.length < 8) return toast("Frasa sandi vault minimal 8 karakter untuk menyimpan kunci.");
      try {
        enkripsi = await enkripsiKunciApi(kunciApi, frasa);
      } catch {
        return toast("Gagal mengenkripsi kunci di perangkat ini. Peserta tidak disimpan.");
      }
    }
    const daftar = lsBaca<PesertaApi[]>(LS.api, []);
    daftar.unshift({
      id: uid(),
      nama,
      provider,
      baseUrl,
      model,
      empatTerakhir: kunciApi ? kunciApi.slice(-4) : "",
      enkripsi,
      dibuatMs: Date.now(),
    });
    if (!lsTulis(LS.api, daftar)) return toast("Penyimpanan lokal penuh — peserta tidak tersimpan.");
    kosongkanInput("f2-api-kunci");
    kosongkanInput("f2-api-frasa");
    renderIsi();
    toast(enkripsi ? "Peserta tersimpan, kunci terenkripsi di vault lokal." : "Peserta tersimpan tanpa kunci.");
    return;
  }
  if (aksi === "api-hapus") {
    lsTulis(LS.api, lsBaca<PesertaApi[]>(LS.api, []).filter((p) => p.id !== id));
    renderIsi();
    toast("Peserta API dihapus dari daftar lokal.");
    return;
  }
  if (aksi === "api-salin-kunci") {
    const peserta = lsBaca<PesertaApi[]>(LS.api, []).find((p) => p.id === id);
    if (!peserta?.enkripsi) return toast("Peserta ini belum punya kunci tersimpan.");
    const frasa = nilaiInput("f2-api-frasa");
    if (!frasa) return toast("Isi frasa sandi vault dulu di formulir tambah peserta, lalu tekan salin lagi.");
    try {
      const kunciApi = await dekripsiKunciApi(peserta.enkripsi, frasa);
      kosongkanInput("f2-api-frasa");
      await salinTeks(kunciApi, "Kunci API disalin ke clipboard (tidak ditampilkan di layar).");
    } catch {
      toast("Frasa sandi salah atau data rusak — kunci tidak bisa dibuka.");
    }
    return;
  }

  /* --- Keamanan --- */
  if (aksi === "pin-atur") {
    const pin = nilaiInput("f2-pin-baru").trim();
    const konfirmasi = nilaiInput("f2-pin-konfirmasi").trim();
    if (!/^\d{6,}$/.test(pin)) return toast("PIN harus angka, minimal 6 digit.");
    if (pin !== konfirmasi) return toast("PIN baru dan ulangannya tidak sama.");
    try {
      await deps?.invoke("app_pin_set", { pin });
      kosongkanInput("f2-pin-baru");
      kosongkanInput("f2-pin-konfirmasi");
      toast("PIN aplikasi terpasang.");
      await segarkanStatusPin();
    } catch (e) {
      toast(`Gagal memasang PIN. Alasan backend: ${teksGalat(e) || "tidak diketahui"}`);
    }
    return;
  }
  if (aksi === "pin-buka" || aksi === "pin-hapus") {
    const pin = nilaiInput("f2-pin-masuk").trim();
    if (!pin) return toast("Masukkan PIN dulu.");
    try {
      const ok = await deps?.invoke(aksi === "pin-buka" ? "app_pin_unlock" : "app_pin_remove", { pin });
      kosongkanInput("f2-pin-masuk");
      toast(
        ok
          ? aksi === "pin-buka"
            ? "Kunci aplikasi dibuka."
            : "PIN aplikasi dihapus."
          : "PIN salah.",
      );
      await segarkanStatusPin();
    } catch (e) {
      toast(`Perintah PIN gagal. Alasan backend: ${teksGalat(e) || "tidak diketahui"}`);
    }
    return;
  }
  if (aksi === "pin-kunci") {
    try {
      await deps?.invoke("app_pin_lock");
      toast("Aplikasi dikunci. Buka dengan PIN untuk melanjutkan.");
      await segarkanStatusPin();
    } catch (e) {
      toast(`Perintah PIN gagal. Alasan backend: ${teksGalat(e) || "tidak diketahui"}`);
    }
    return;
  }
  if (aksi === "biometrik") {
    await cobaBiometrik(document.getElementById("f2-biometrik-hasil"));
    return;
  }

  /* --- Cadangan konfigurasi terenkripsi (0.4) --- */
  if (aksi === "cadangan-ekspor") {
    const frasa = nilaiInput("f2-cadangan-frasa");
    const ulang = nilaiInput("f2-cadangan-frasa-ulang");
    if (frasa.length < 12) return toast("Frasa sandi cadangan minimal 12 karakter.");
    if (frasa !== ulang) return toast("Frasa sandi dan ulangannya tidak sama.");
    try {
      const muatan = bangunMuatan(snap, {
        skill: lsBaca(LS.skill, []),
        templateSendiri: lsBaca(LS.template, []),
        inventaris: lsBaca(LS.inventaris, {}),
        pesertaApi: lsBaca(LS.api, []),
        avatar: semuaPengaturanAvatar(),
        tugas: lsBaca(LS.tugas, []),
        modeLancar: lsBool(LS.modeLancar),
        kunciSaatMulai: lsBool(LS.kunciSaatMulai),
      });
      const isi = await enkripsiCadangan(muatan, frasa, VERSI_APLIKASI);
      kosongkanInput("f2-cadangan-frasa");
      kosongkanInput("f2-cadangan-frasa-ulang");
      const kini = new Date();
      const pad = (n: number) => String(n).padStart(2, "0");
      const capWaktu =
        `${kini.getFullYear()}${pad(kini.getMonth() + 1)}${pad(kini.getDate())}` +
        `-${pad(kini.getHours())}${pad(kini.getMinutes())}`;
      const tersimpan = await unduhTeks(`sumo-backup-${capWaktu}.sumo-backup`, isi);
      const pesan =
        `Cadangan tersimpan: ${tersimpan.nama} di ${tersimpan.lokasi}. ` +
        `Isi: ${muatan.akun.length} akun, ${muatan.grup.length} grup, ` +
        `${muatan.skill.length} skill, ${muatan.template.length} template. ` +
        `Tanpa kredensial apa pun. Untuk impor, pilih berkas itu di bawah.`;
      const hasilEl = document.getElementById("f2-cadangan-hasil");
      if (hasilEl) hasilEl.textContent = pesan;
      toast(pesan);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Gagal membuat cadangan.");
    }
    return;
  }
  if (aksi === "cadangan-impor") {
    const masukan = document.getElementById("f2-cadangan-berkas") as HTMLInputElement | null;
    const berkas = masukan?.files?.[0];
    const hasilEl = document.getElementById("f2-cadangan-hasil");
    const lapor = (pesan: string) => {
      if (hasilEl) hasilEl.textContent = pesan;
      toast(pesan);
    };
    if (!berkas) return lapor("Pilih berkas cadangan dulu.");
    if (berkas.size > 20 * 1024 * 1024) return lapor("Berkas cadangan terlalu besar (maks 20 MB).");
    let isiBerkas: string;
    try {
      isiBerkas = await berkas.text();
    } catch {
      return lapor("Berkas tidak bisa dibaca.");
    }
    // Jalur 1: cadangan SUMO terenkripsi.
    let muatan: MuatanCadangan | null = null;
    try {
      muatan = await dekripsiCadangan(isiBerkas, nilaiInput("f2-cadangan-frasa"));
    } catch (e) {
      // Jalur 2: konfigurasi lama v0.6.5 (akun + template saja).
      const lama = parseImporLama065(isiBerkas);
      if (!lama) {
        return lapor(e instanceof Error ? e.message : "Impor gagal.");
      }
      muatan = {
        akun: lama.akun,
        grup: [],
        template: lama.template,
        skill: [],
        inventaris: {},
        pesertaApi: [],
        avatar: {},
        tugas: [],
        pengaturan: {},
      };
      lapor("Konfigurasi lama v0.6.5 terbaca: hanya daftar akun + template yang diambil, sesi/kredensial lama tidak disentuh.");
    }
    kosongkanInput("f2-cadangan-frasa");
    kosongkanInput("f2-cadangan-frasa-ulang");
    const ringkasan = terapkanImporCadangan(muatan);
    if (hasilEl) hasilEl.textContent = ringkasan;
    toast("Impor cadangan selesai. Lihat ringkasannya di panel.");
    return;
  }
}

/**
 * Terapkan muatan impor ke data lokal panel (gabung, tanpa menimpa yang
 * sudah ada). Akun/grup/pengaturan aplikasi tidak bisa ditulis balik dari
 * panel — diringkas untuk ditambah manual + login ulang (jujur di UI).
 */
function terapkanImporCadangan(m: MuatanCadangan): string {
  const skillAda = lsBaca<SkillLokal[]>(LS.skill, []);
  const namaAda = new Set(skillAda.map((s) => s.nama));
  let skillBaru = 0;
  for (const s of m.skill) {
    if (!s.nama || namaAda.has(s.nama)) continue;
    skillAda.unshift({
      id: uid(),
      nama: s.nama,
      jenis: (["md", "txt", "zip"].includes(s.jenis) ? s.jenis : "md") as SkillLokal["jenis"],
      ukuran: s.ukuran,
      sha256: s.sha256,
      isi: s.isi,
      terpotong: s.terpotong,
      diimporMs: Date.now(),
    });
    namaAda.add(s.nama);
    skillBaru++;
  }
  lsTulis(LS.skill, skillAda);

  const templateAda = lsBaca<TemplateSendiri[]>(LS.template, []);
  const judulAda = new Set(templateAda.map((t) => t.judul));
  let templateBaru = 0;
  for (const t of m.template) {
    if (!t.judul || !t.isi || judulAda.has(t.judul)) continue;
    templateAda.unshift({
      id: uid(),
      judul: t.judul,
      kategori: t.kategori || "Impor",
      isi: t.isi,
      dibuatMs: Date.now(),
    });
    judulAda.add(t.judul);
    templateBaru++;
  }
  lsTulis(LS.template, templateAda);

  const tugasAda = lsBaca<Tugas[]>(LS.tugas, []);
  const tugasJudul = new Set(tugasAda.map((t) => t.judul));
  let tugasBaru = 0;
  for (const t of m.tugas) {
    if (!t.judul || tugasJudul.has(t.judul)) continue;
    tugasAda.unshift({
      id: uid(),
      judul: t.judul,
      kolom: (["belum", "jalan", "selesai"].includes(t.kolom) ? t.kolom : "belum") as KolomTugas,
      dibuatMs: Date.now(),
    });
    tugasJudul.add(t.judul);
    tugasBaru++;
  }
  lsTulis(LS.tugas, tugasAda);

  const inventarisAda = lsBaca<Record<string, InventarisAkun>>(LS.inventaris, {});
  for (const [kunci, v] of Object.entries(m.inventaris)) {
    if (!inventarisAda[kunci]) inventarisAda[kunci] = v;
  }
  lsTulis(LS.inventaris, inventarisAda);

  const pesertaAda = lsBaca<PesertaApi[]>(LS.api, []);
  const pesertaNama = new Set(pesertaAda.map((p) => `${p.nama}|${p.provider}`));
  let pesertaBaru = 0;
  for (const p of m.pesertaApi) {
    const kunci = `${p.nama}|${p.provider}`;
    if (!p.nama || pesertaNama.has(kunci)) continue;
    pesertaAda.unshift({
      id: uid(),
      nama: p.nama,
      provider: p.provider,
      baseUrl: p.baseUrl,
      model: p.model,
      empatTerakhir: "",
      enkripsi: null, // kunci API ditempel ulang manual — tidak ikut cadangan
      dibuatMs: Date.now(),
    });
    pesertaNama.add(kunci);
    pesertaBaru++;
  }
  lsTulis(LS.api, pesertaAda);

  if (typeof m.pengaturan.modeLancar === "boolean") {
    lsSetBool(LS.modeLancar, m.pengaturan.modeLancar);
    document.documentElement.classList.toggle("f2-mode-lancar", m.pengaturan.modeLancar);
  }
  if (typeof m.pengaturan.kunciSaatMulai === "boolean") {
    lsSetBool(LS.kunciSaatMulai, m.pengaturan.kunciSaatMulai);
  }

  const avatarBaru = terapkanImporAvatar(m.avatar);

  const daftarAkun = m.akun.map((a) => `${a.alias || a.uuid} (${a.providerNama})`).join(", ");
  const daftarGrup = m.grup
    .map((g) => `${g.nama} [${g.modeKerja}, ${g.anggota.length} anggota${g.mandor ? ", mandor tercatat" : ""}]`)
    .join(", ");
  return [
    `Impor selesai. Masuk ke panel: ${skillBaru} skill baru, ${templateBaru} template baru, ${tugasBaru} tugas baru, ${pesertaBaru} peserta API baru (tanpa kunci — tempel ulang di tab API), ${avatarBaru} pengaturan avatar (preset/aksen saja — berkas foto tidak ikut cadangan, pilih ulang foto di lembar avatar).`,
    m.akun.length
      ? `Akun dari cadangan (${m.akun.length}): ${daftarAkun}. Tambahkan akun ini di layar akun lalu login ulang satu per satu — sesi tidak ikut cadangan.`
      : "",
    m.grup.length
      ? `Grup dari cadangan (${m.grup.length}): ${daftarGrup}. Buat ulang grupnya setelah akunnya login, mandor dan peran mengikuti catatan ini.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function tanganiUbah(target: HTMLElement): void {
  if (target.id === "f2-pilih-grup") {
    grupTerpilihId = (target as HTMLSelectElement).value || null;
    renderIsi();
    return;
  }
  if (target.id === "f2-impor-skill") {
    const berkas = (target as HTMLInputElement).files;
    if (berkas && berkas.length) void imporSkill(berkas);
    return;
  }
  if (target.id === "f2-api-preset") {
    const nilai = (target as HTMLSelectElement).value;
    const catatan = document.getElementById("f2-api-preset-catatan");
    const base = document.getElementById("f2-api-base") as HTMLInputElement | null;
    const model = document.getElementById("f2-api-model") as HTMLInputElement | null;
    if (nilai === "kustom") {
      if (catatan) catatan.textContent = "Provider kustom: isi base URL dan model sendiri.";
      if (base) base.value = "";
      if (model) model.value = "";
    } else {
      const preset = PRESET_API[Number(nilai)] || PRESET_API[0];
      if (catatan) catatan.textContent = `${preset.catatan} Model contoh: ${preset.modelContoh}.`;
      if (base) base.value = preset.baseUrl;
      if (model) model.value = preset.modelContoh;
    }
    return;
  }
  if (target.id === "f2-kunci-saat-mulai") {
    const aktif = (target as HTMLInputElement).checked;
    lsSetBool(LS.kunciSaatMulai, aktif);
    toast(aktif ? "Kunci saat mulai aktif (berlaku bila PIN terpasang)." : "Kunci saat mulai dimatikan.");
    return;
  }
  if (target.id === "f2-jaga-slot") {
    const aktif = (target as HTMLInputElement).checked;
    lsSetBool(LS_JAGA_SLOT, aktif);
    void terapkanJagaSlot();
    toast(aktif ? "Mode jaga slot menyala selama aplikasi berjalan." : "Mode jaga slot dimatikan.");
    renderIsi(true);
    return;
  }
  if (target.id === "f2-mode-lancar") {
    const aktif = (target as HTMLInputElement).checked;
    lsSetBool(LS.modeLancar, aktif);
    document.documentElement.classList.toggle("f2-mode-lancar", aktif);
    toast(aktif ? "Mode lancar aktif — blur & animasi berat dimatikan." : "Mode lancar dimatikan.");
    return;
  }
  const akunInventaris = target.dataset?.inventarisAkun;
  const skillInventaris = target.dataset?.inventarisSkill;
  if (akunInventaris && skillInventaris) {
    const inventaris = lsBaca<Record<string, InventarisAkun>>(LS.inventaris, {});
    const inv = inventaris[akunInventaris] || { skillIds: [], dilaporkanMs: null, ringkasan: "" };
    const dicentang = (target as HTMLInputElement).checked;
    inv.skillIds = dicentang
      ? Array.from(new Set([...inv.skillIds, skillInventaris]))
      : inv.skillIds.filter((s) => s !== skillInventaris);
    inventaris[akunInventaris] = inv;
    lsTulis(LS.inventaris, inventaris);
    return;
  }
}

/* ------------------------------------------------------------------ */
/* Layar kunci saat mulai                                              */
/* ------------------------------------------------------------------ */

async function pasangLayarKunciBilaPerlu(): Promise<void> {
  if (!lsBool(LS.kunciSaatMulai)) return;
  const status = await ambilStatusPin();
  if (!status?.set) return;
  if (document.getElementById("sumo-fase2-lock")) return;

  const layar = document.createElement("div");
  layar.id = "sumo-fase2-lock";
  layar.className = "f2-layar-kunci";
  layar.innerHTML = `
    <div class="f2-kunci-kartu">
      <div class="f2-kunci-judul">SUMO terkunci</div>
      <p class="f2-catatan">Masukkan PIN aplikasi untuk membuka panel Kantor.</p>
      <label class="f2-label" for="f2-kunci-pin">PIN</label>
      <input id="f2-kunci-pin" class="f2-input" type="password" inputmode="numeric" autocomplete="current-password" placeholder="PIN kamu">
      <button type="button" class="f2-tombol f2-tombol-utama" data-kunci-aksi="buka">Buka kunci</button>
      <button type="button" class="f2-tombol" data-kunci-aksi="biometrik">Coba biometrik</button>
      <p class="f2-catatan" id="f2-kunci-pesan"></p>
    </div>`;
  document.body.appendChild(layar);

  const pesan = layar.querySelector<HTMLElement>("#f2-kunci-pesan");
  const cobaBuka = async () => {
    const pin = (layar.querySelector<HTMLInputElement>("#f2-kunci-pin")?.value || "").trim();
    if (!pin) {
      if (pesan) pesan.textContent = "Masukkan PIN dulu.";
      return;
    }
    try {
      const ok = await deps?.invoke("app_pin_unlock", { pin });
      if (ok) {
        layar.remove();
        toast("Kunci dibuka. Selamat bekerja.");
      } else if (pesan) {
        pesan.textContent = "PIN salah. Coba lagi.";
      }
    } catch {
      if (pesan) pesan.textContent = "Perintah backend PIN gagal. Coba lagi.";
    }
  };
  layar.addEventListener("click", (ev) => {
    const tombol = (ev.target as HTMLElement).closest<HTMLElement>("[data-kunci-aksi]");
    if (!tombol) return;
    if (tombol.dataset.kunciAksi === "buka") void cobaBuka();
    if (tombol.dataset.kunciAksi === "biometrik") void cobaBiometrik(pesan);
  });
  layar.querySelector<HTMLInputElement>("#f2-kunci-pin")?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") void cobaBuka();
  });
  layar.querySelector<HTMLInputElement>("#f2-kunci-pin")?.focus();
}

/* ------------------------------------------------------------------ */
/* Titik masuk                                                         */
/* ------------------------------------------------------------------ */

export function initFase2(depsMasuk: {
  invoke: (cmd: string, args?: any) => Promise<any>;
  getSnapshot: () => any;
}): void {
  if (sudahInit) return;
  sudahInit = true;
  deps = depsMasuk;

  if (lsBool(LS.modeLancar)) {
    document.documentElement.classList.add("f2-mode-lancar");
  }
  window.addEventListener("sumo-avatar-berubah", () => {
    if (panelEl && !panelEl.classList.contains("f2-panel-sembunyi")) renderIsi();
  });

  const fab = document.createElement("button");
  fab.id = "sumo-fase2-fab";
  fab.type = "button";
  fab.className = "f2-fab";
  fab.textContent = "Kantor";
  fab.setAttribute("aria-label", "Buka panel Kantor Fase 2");
  document.body.appendChild(fab);

  panelEl = document.createElement("div");
  panelEl.id = "sumo-fase2-panel";
  panelEl.className = "f2-panel f2-panel-sembunyi";
  panelEl.setAttribute("role", "dialog");
  panelEl.setAttribute("aria-label", "Panel Kantor SUMO Fase 2");
  panelEl.innerHTML = `
    <div class="f2-panel-kepala">
      <div class="f2-panel-judul">Kantor SUMO <span class="f2-lencana">Fase 2</span></div>
      <div class="f2-baris">
        <button type="button" class="f2-tombol-kecil" data-aksi="muat-ulang">Muat ulang data</button>
        <button type="button" class="f2-tombol-kecil" data-aksi="tutup-panel">Tutup</button>
      </div>
      <nav class="f2-tab-bar" role="tablist" aria-label="Tab Fase 2">
        ${TAB_DEF.map((t) => `<button type="button" class="f2-tab" role="tab" data-tab="${t.id}">${t.label}</button>`).join("")}
      </nav>
    </div>
    <div class="f2-panel-isi" id="sumo-fase2-isi"></div>`;
  document.body.appendChild(panelEl);
  isiEl = panelEl.querySelector<HTMLElement>("#sumo-fase2-isi");

  fab.addEventListener("click", () => {
    if (document.getElementById("sumo-fase2-lock")) {
      toast("Aplikasi terkunci. Masukkan PIN dulu.");
      return;
    }
    panelEl?.classList.toggle("f2-panel-sembunyi");
    if (panelEl && !panelEl.classList.contains("f2-panel-sembunyi")) renderIsi();
  });

  panelEl.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement;
    const tabTombol = target.closest<HTMLElement>("[data-tab]");
    if (tabTombol?.dataset.tab) {
      tabAktif = tabTombol.dataset.tab as TabId;
      renderIsi();
      return;
    }
    const tombol = target.closest<HTMLElement>("[data-aksi]");
    if (tombol?.dataset.aksi) void tanganiKlik(tombol.dataset.aksi, tombol);
  });
  panelEl.addEventListener("change", (ev) => tanganiUbah(ev.target as HTMLElement));
  panelEl.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && (ev.target as HTMLElement).id === "f2-tugas-baru") {
      ev.preventDefault();
      void tanganiKlik("tugas-tambah", ev.target as HTMLElement);
    }
    if (ev.key === "Escape") panelEl?.classList.add("f2-panel-sembunyi");
  });

  void pasangLayarKunciBilaPerlu();
  if (lsBool(LS_JAGA_SLOT)) void terapkanJagaSlot();
  if (!lsBool(LS_ONBOARDING)) {
    // Beri layar utama kesempatan tampil dulu; panduan tidak mengunci apa pun.
    window.setTimeout(() => { if (!document.getElementById("sumo-fase2-lock")) bukaOnboarding(); }, 1200);
  }
}
