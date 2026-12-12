/**
 * SUMO 0.5 tahap 1 — Avatar anggota tiga lapis.
 *
 * Pola diadopsi dari pelajaran bedah Muse Multi (implementasi orisinal):
 *   1. Foto dari galeri via pemilih sistem (<input type=file accept=image>),
 *      tanpa izin tambahan. Foto diperkecil <= 256px, JPEG, disimpan di
 *      folder internal aplikasi (app_data/avatars/) lewat perintah backend
 *      save_avatar_image — bukan di localStorage, bukan di cadangan.
 *   2. Preset ikon bawaan (inisial/orang/wajah/petir/kode/kerja/headphone).
 *   3. Aksen warna yang mewarnai avatar + kartu akun.
 * Render berjenjang: foto -> preset -> inisial di atas aksen. Tidak pernah
 * kosong.
 *
 * Pengaturan per akun/anggota disimpan lokal (localStorage `sumo_avatar_v1`)
 * dengan field persis: avatarRef (nama berkas foto internal, atau null),
 * avatarPresetId, accentId. Kunci: `providerId:uuid` untuk akun,
 * `api:<id>`/`cli:<id>` untuk anggota API/CLI — sama dengan kunci inventaris
 * panel Kantor.
 *
 * Ekspor cadangan: hanya avatarRef/avatarPresetId/accentId yang ikut
 * (allowlist di backup.ts); berkas foto TIDAK ikut. Di perangkat tujuan
 * avatar tampil sebagai preset/inisial sampai foto dipilih ulang — UI
 * lembar avatar menyatakan ini jujur.
 */

import "./avatar.css";

export interface AvatarSetting {
  avatarRef: string | null;
  avatarPresetId: string | null;
  accentId: string | null;
}

export interface AvatarDeps {
  invoke: (cmd: string, args?: any) => Promise<any>;
  onChanged?: () => void;
}

const LS_AVATAR = "sumo_avatar_v1";
const LS_TERAKHIR_AKTIF = "sumo_slot_terakhir_aktif_v1";

let deps: AvatarDeps | null = null;
/** Cache data-URL foto yang sudah dimuat dari folder internal. */
const fotoCache = new Map<string, string>();
const fotoMemuat = new Set<string>();

/* ------------------------------------------------------------------ */
/* Preset ikon (SVG orisinal, garis sederhana)                          */
/* ------------------------------------------------------------------ */

const svg = (isi: string): string =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${isi}</svg>`;

export const PRESET_AVATAR: { id: string; label: string; ikon: string | null }[] = [
  { id: "inisial", label: "Inisial", ikon: null },
  {
    id: "orang",
    label: "Orang",
    ikon: svg(`<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/>`),
  },
  {
    id: "wajah",
    label: "Wajah",
    ikon: svg(
      `<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8"/><circle cx="9" cy="10" r="0.6" fill="currentColor"/><circle cx="15" cy="10" r="0.6" fill="currentColor"/>`,
    ),
  },
  {
    id: "petir",
    label: "Petir",
    ikon: svg(`<path d="M13 2 4.5 13.5H11L9.5 22 19 10h-6.5L13 2z"/>`),
  },
  {
    id: "kode",
    label: "Kode",
    ikon: svg(`<path d="m8 8-4 4 4 4"/><path d="m16 8 4 4-4 4"/><path d="m13.5 5-3 14"/>`),
  },
  {
    id: "kerja",
    label: "Kerja",
    ikon: svg(
      `<rect x="3" y="7.5" width="18" height="12" rx="2.5"/><path d="M9 7.5V6a3 3 0 0 1 3-3h0a3 3 0 0 1 3 3v1.5"/><path d="M3 13h18"/>`,
    ),
  },
  {
    id: "headphone",
    label: "Headphone",
    ikon: svg(
      `<path d="M4 15v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4" height="7" rx="1.8"/><rect x="17" y="14" width="4" height="7" rx="1.8"/><path d="M19 21a4 4 0 0 1-4 2h-2"/>`,
    ),
  },
];

/* ------------------------------------------------------------------ */
/* Aksen warna                                                          */
/* ------------------------------------------------------------------ */

export const AKSEN_AVATAR: { id: string; label: string; warna: string; lembut: string }[] = [
  { id: "biru", label: "Biru", warna: "#0064e0", lembut: "#e6f0ff" },
  { id: "hijau", label: "Hijau", warna: "#15803d", lembut: "#e7f6ec" },
  { id: "ungu", label: "Ungu", warna: "#7c3aed", lembut: "#f0eaff" },
  { id: "oranye", label: "Oranye", warna: "#ea580c", lembut: "#fdeee2" },
  { id: "merah", label: "Merah", warna: "#dc2626", lembut: "#fdeaea" },
  { id: "pink", label: "Pink", warna: "#db2777", lembut: "#fde7f1" },
  { id: "toska", label: "Toska", warna: "#0f766e", lembut: "#e0f4f1" },
  { id: "emas", label: "Emas", warna: "#b45309", lembut: "#fdf0dc" },
  { id: "abu", label: "Abu", warna: "#475569", lembut: "#eef2f7" },
];

export function aksenDariId(id: string | null | undefined) {
  return AKSEN_AVATAR.find((a) => a.id === id) || null;
}

export function presetDariId(id: string | null | undefined) {
  return PRESET_AVATAR.find((p) => p.id === id) || null;
}

/* ------------------------------------------------------------------ */
/* Penyimpanan pengaturan                                               */
/* ------------------------------------------------------------------ */

export function kunciAvatarAkun(providerId: string, uuid: string): string {
  return `${providerId}:${uuid}`;
}

export function kunciAvatarEksternal(kind: string, id: string): string {
  // Sama dengan kunci anggota grup: providerId "api"/"cli" + id eksternal.
  return `${kind === "local_cli" ? "cli" : "api"}:${id}`;
}

function bacaSemua(): Record<string, AvatarSetting> {
  try {
    const mentah = localStorage.getItem(LS_AVATAR);
    const parsed = mentah ? JSON.parse(mentah) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function tulisSemua(semua: Record<string, AvatarSetting>): void {
  try {
    localStorage.setItem(LS_AVATAR, JSON.stringify(semua));
  } catch {
    /* penyimpanan penuh/ditolak — abaikan, avatar kembali ke inisial */
  }
}

export function ambilPengaturanAvatar(kunci: string): AvatarSetting {
  const s = bacaSemua()[kunci];
  return {
    avatarRef: typeof s?.avatarRef === "string" && s.avatarRef ? s.avatarRef : null,
    avatarPresetId: typeof s?.avatarPresetId === "string" ? s.avatarPresetId : null,
    accentId: typeof s?.accentId === "string" ? s.accentId : null,
  };
}

/** Seluruh pengaturan untuk ekspor cadangan (allowlist field saja). */
export function semuaPengaturanAvatar(): Record<string, AvatarSetting> {
  const hasil: Record<string, AvatarSetting> = {};
  for (const [kunci, s] of Object.entries(bacaSemua())) {
    hasil[kunci] = {
      avatarRef: typeof s?.avatarRef === "string" && s.avatarRef ? s.avatarRef : null,
      avatarPresetId: typeof s?.avatarPresetId === "string" ? s.avatarPresetId : null,
      accentId: typeof s?.accentId === "string" ? s.accentId : null,
    };
  }
  return hasil;
}

/**
 * Terapkan pengaturan avatar dari impor cadangan (gabung, yang sudah ada
 * tidak ditimpa). Berkas foto tidak ikut cadangan, jadi avatarRef hasil
 * impor hanya referensi — tampil preset/inisial sampai foto dipilih ulang.
 * Mengembalikan jumlah pengaturan baru yang masuk.
 */
export function terapkanImporAvatar(
  masuk: Record<string, AvatarSetting> | undefined | null,
): number {
  if (!masuk || typeof masuk !== "object") return 0;
  const semua = bacaSemua();
  let baru = 0;
  for (const [kunci, s] of Object.entries(masuk)) {
    if (!kunci || semua[kunci]) continue;
    semua[kunci] = {
      avatarRef: typeof s?.avatarRef === "string" && s.avatarRef ? s.avatarRef : null,
      avatarPresetId: presetDariId(s?.avatarPresetId)?.id ?? null,
      accentId: aksenDariId(s?.accentId)?.id ?? null,
    };
    baru++;
  }
  if (baru) tulisSemua(semua);
  return baru;
}

function simpanPengaturan(kunci: string, s: AvatarSetting): void {
  const semua = bacaSemua();
  if (!s.avatarRef && !s.avatarPresetId && !s.accentId) {
    delete semua[kunci];
  } else {
    semua[kunci] = s;
  }
  tulisSemua(semua);
  window.dispatchEvent(new CustomEvent("sumo-avatar-berubah"));
  deps?.onChanged?.();
}

/* ------------------------------------------------------------------ */
/* Foto internal (backend)                                              */
/* ------------------------------------------------------------------ */

export function initAvatar(d: AvatarDeps): void {
  deps = d;
  // Muat foto yang sudah tersimpan agar render pertama langsung berfoto.
  for (const s of Object.values(bacaSemua())) {
    if (s.avatarRef) void muatFoto(s.avatarRef);
  }
}

async function muatFoto(ref: string): Promise<void> {
  if (!deps || fotoCache.has(ref) || fotoMemuat.has(ref)) return;
  fotoMemuat.add(ref);
  try {
    const dataUrl = await deps.invoke("load_avatar_image", { avatarRef: ref });
    if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
      fotoCache.set(ref, dataUrl);
      window.dispatchEvent(new CustomEvent("sumo-avatar-berubah"));
      deps?.onChanged?.();
    }
  } catch {
    /* berkas foto tidak ada (mis. hasil impor) — fallback preset/inisial */
  } finally {
    fotoMemuat.delete(ref);
  }
}

export function fotoAvatarUrl(ref: string | null | undefined): string | null {
  if (!ref) return null;
  const ada = fotoCache.get(ref);
  if (ada) return ada;
  void muatFoto(ref);
  return null;
}

/* ------------------------------------------------------------------ */
/* Render komponen avatar bersama                                       */
/* ------------------------------------------------------------------ */

function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function inisialDariNama(nama: string): string {
  const bersih = (nama || "").trim();
  const pertama = Array.from(bersih)[0];
  return pertama ? pertama.toUpperCase() : "#";
}

/**
 * HTML avatar satu anggota. `kelasDasar` mengikuti konteks pemanggil
 * (mis. "avatar", "avatar mini", "wx-chat-avatar") agar ukuran tetap
 * milik CSS lama; aksen diterapkan sebagai gaya inline.
 * `fotoBawaanUrl` = avatarUrl dari layanan (mis. foto profil akun) —
 * dipakai hanya bila pengguna belum memilih foto/preset sendiri.
 */
export function htmlAvatar(
  kunci: string,
  nama: string,
  kelasDasar = "avatar",
  fotoBawaanUrl?: string | null,
): string {
  const s = ambilPengaturanAvatar(kunci);
  const aksen = aksenDariId(s.accentId);
  const gayaAksen = aksen
    ? ` style="background:${aksen.lembut};color:${aksen.warna};box-shadow:inset 0 0 0 1.5px ${aksen.warna}33"`
    : "";
  const foto = fotoAvatarUrl(s.avatarRef);
  if (foto) {
    return `<span class="${esc(kelasDasar)} sumo-avatar has-photo" data-avatar-kunci="${esc(kunci)}"><img src="${esc(foto)}" class="sumo-avatar-foto" alt="" draggable="false" /></span>`;
  }
  const preset = presetDariId(s.avatarPresetId);
  if (preset?.ikon) {
    return `<span class="${esc(kelasDasar)} sumo-avatar sumo-avatar-preset" data-avatar-kunci="${esc(kunci)}"${gayaAksen}>${preset.ikon}</span>`;
  }
  if (!s.avatarPresetId && fotoBawaanUrl) {
    return `<span class="${esc(kelasDasar)} sumo-avatar has-photo" data-avatar-kunci="${esc(kunci)}"><img src="${esc(fotoBawaanUrl)}" class="sumo-avatar-foto" alt="" draggable="false" /></span>`;
  }
  return `<span class="${esc(kelasDasar)} sumo-avatar" data-avatar-kunci="${esc(kunci)}"${gayaAksen}>${esc(inisialDariNama(nama))}</span>`;
}

/** Gaya aksen untuk kartu akun (garis kiri + latar lembut). */
export function gayaKartuAksen(kunci: string): string {
  const aksen = aksenDariId(ambilPengaturanAvatar(kunci).accentId);
  return aksen ? `box-shadow:inset 3px 0 0 ${aksen.warna}` : "";
}

/* ------------------------------------------------------------------ */
/* Indikator status slot (usulan Otak)                                  */
/* ------------------------------------------------------------------ */

function bacaTerakhirAktif(): Record<string, number> {
  try {
    const mentah = localStorage.getItem(LS_TERAKHIR_AKTIF);
    const parsed = mentah ? JSON.parse(mentah) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** Catat slot sedang aktif (dipanggil saat akun terpilih/terbuka). */
export function catatSlotAktif(kunci: string): void {
  const semua = bacaTerakhirAktif();
  const kini = Date.now();
  if (semua[kunci] && kini - semua[kunci] < 60_000) return;
  semua[kunci] = kini;
  try {
    localStorage.setItem(LS_TERAKHIR_AKTIF, JSON.stringify(semua));
  } catch {
    /* abaikan */
  }
}

export function labelStatusSlot(kunci: string, sedangAktif: boolean): string {
  if (sedangAktif) return "Aktif";
  const ms = bacaTerakhirAktif()[kunci];
  if (!ms) return "";
  const tgl = new Date(ms);
  const hariIni = new Date();
  const samaHari =
    tgl.getFullYear() === hariIni.getFullYear() &&
    tgl.getMonth() === hariIni.getMonth() &&
    tgl.getDate() === hariIni.getDate();
  const jam = `${String(tgl.getHours()).padStart(2, "0")}.${String(tgl.getMinutes()).padStart(2, "0")}`;
  if (samaHari) return `Terakhir aktif ${jam}`;
  const bulan = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  return `Terakhir aktif ${tgl.getDate()} ${bulan[tgl.getMonth()]} ${jam}`;
}

/* ------------------------------------------------------------------ */
/* Lembar "Ganti Avatar & Warna"                                        */
/* ------------------------------------------------------------------ */

async function perkecilFoto(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const maks = 256;
  const skala = Math.min(1, maks / Math.max(bitmap.width, bitmap.height));
  const lebar = Math.max(1, Math.round(bitmap.width * skala));
  const tinggi = Math.max(1, Math.round(bitmap.height * skala));
  const kanvas = document.createElement("canvas");
  kanvas.width = lebar;
  kanvas.height = tinggi;
  const ctx = kanvas.getContext("2d");
  if (!ctx) throw new Error("Kanvas gambar tidak tersedia di perangkat ini.");
  ctx.drawImage(bitmap, 0, 0, lebar, tinggi);
  bitmap.close?.();
  return kanvas.toDataURL("image/jpeg", 0.85);
}

export function bukaLembarAvatar(kunci: string, nama: string): void {
  document.getElementById("sumo-avatar-lembar")?.remove();
  const awal = ambilPengaturanAvatar(kunci);
  let pilihan: AvatarSetting = { ...awal };
  let fotoBaruDataUrl: string | null = null;
  let hapusFoto = false;

  const latar = document.createElement("div");
  latar.id = "sumo-avatar-lembar";
  latar.className = "sumo-avatar-latar";
  latar.setAttribute("role", "dialog");
  latar.setAttribute("aria-modal", "true");
  latar.setAttribute("aria-label", `Ganti Avatar dan Warna ${nama}`);

  const render = () => {
    const aksen = aksenDariId(pilihan.accentId);
    const preset = presetDariId(pilihan.avatarPresetId);
    const fotoTampil =
      fotoBaruDataUrl || (!hapusFoto ? fotoAvatarUrl(pilihan.avatarRef) : null);
    const pratinjau = fotoTampil
      ? `<span class="sumo-avatar-pratinjau has-photo"><img src="${esc(fotoTampil)}" alt="" /></span>`
      : preset?.ikon
        ? `<span class="sumo-avatar-pratinjau" ${aksen ? `style="background:${aksen.lembut};color:${aksen.warna}"` : ""}>${preset.ikon}</span>`
        : `<span class="sumo-avatar-pratinjau" ${aksen ? `style="background:${aksen.lembut};color:${aksen.warna}"` : ""}>${esc(inisialDariNama(nama))}</span>`;
    latar.innerHTML = `
      <div class="sumo-avatar-kartu">
        <div class="sumo-avatar-kepala">
          <div>
            <div class="sumo-avatar-judul">Ganti Avatar &amp; Warna</div>
            <div class="sumo-avatar-sub">${esc(nama)}</div>
          </div>
          <button type="button" class="sumo-avatar-tutup" data-aksi="tutup" aria-label="Tutup">×</button>
        </div>
        <div class="sumo-avatar-pratinjau-baris">${pratinjau}</div>
        <label class="sumo-avatar-label" for="sumo-avatar-berkas">Foto dari galeri</label>
        <input id="sumo-avatar-berkas" type="file" accept="image/*" class="sumo-avatar-berkas" />
        <p class="sumo-avatar-catatan">Foto diperkecil maks 256px dan disimpan di folder internal aplikasi ini saja. Berkas foto tidak ikut ekspor cadangan — di HP lain avatar tampil sebagai preset/inisial sampai foto dipilih ulang.</p>
        ${
          pilihan.avatarRef || fotoBaruDataUrl
            ? `<button type="button" class="sumo-avatar-tombol" data-aksi="hapus-foto">Hapus foto</button>`
            : ""
        }
        <div class="sumo-avatar-label">Preset ikon</div>
        <div class="sumo-avatar-grid">
          ${PRESET_AVATAR.map(
            (p) => `<button type="button" class="sumo-avatar-pilihan${(pilihan.avatarPresetId || "inisial") === p.id ? " terpilih" : ""}" data-preset="${p.id}" aria-label="Preset ${p.label}" title="${p.label}">${p.ikon || esc(inisialDariNama(nama))}</button>`,
          ).join("")}
        </div>
        <div class="sumo-avatar-label">Aksen warna kartu</div>
        <div class="sumo-avatar-grid">
          <button type="button" class="sumo-avatar-aksen${!pilihan.accentId ? " terpilih" : ""}" data-aksen="" aria-label="Tanpa aksen" title="Tanpa aksen">—</button>
          ${AKSEN_AVATAR.map(
            (a) => `<button type="button" class="sumo-avatar-aksen${pilihan.accentId === a.id ? " terpilih" : ""}" data-aksen="${a.id}" aria-label="Aksen ${a.label}" title="${a.label}" style="background:${a.lembut};color:${a.warna};border-color:${a.warna}"><span class="sumo-avatar-aksen-titik" style="background:${a.warna}"></span></button>`,
          ).join("")}
        </div>
        <p class="sumo-avatar-pesan" id="sumo-avatar-pesan" role="status"></p>
        <div class="sumo-avatar-aksi">
          <button type="button" class="sumo-avatar-tombol" data-aksi="batal">Batal</button>
          <button type="button" class="sumo-avatar-tombol sumo-avatar-utama" data-aksi="simpan">Simpan</button>
        </div>
      </div>`;
    pasang();
  };

  const pesan = (teks: string) => {
    const el = document.getElementById("sumo-avatar-pesan");
    if (el) el.textContent = teks;
  };

  const tutup = () => latar.remove();

  const pasang = () => {
    latar.querySelectorAll<HTMLElement>("[data-preset]").forEach((el) => {
      el.addEventListener("click", () => {
        pilihan.avatarPresetId = el.dataset.preset === "inisial" ? null : el.dataset.preset || null;
        render();
      });
    });
    latar.querySelectorAll<HTMLElement>("[data-aksen]").forEach((el) => {
      el.addEventListener("click", () => {
        pilihan.accentId = el.dataset.aksen || null;
        render();
      });
    });
    latar.querySelectorAll<HTMLElement>("[data-aksi]").forEach((el) => {
      el.addEventListener("click", () => void tangani(el.dataset.aksi || ""));
    });
    const berkas = document.getElementById("sumo-avatar-berkas") as HTMLInputElement | null;
    berkas?.addEventListener("change", () => {
      const file = berkas.files?.[0];
      if (!file) return;
      void (async () => {
        try {
          fotoBaruDataUrl = await perkecilFoto(file);
          hapusFoto = false;
          render();
        } catch {
          pesan("Foto tidak bisa dibaca. Coba foto lain dari galeri.");
        }
      })();
    });
  };

  const tangani = async (aksi: string): Promise<void> => {
    if (aksi === "tutup" || aksi === "batal") return tutup();
    if (aksi === "hapus-foto") {
      fotoBaruDataUrl = null;
      hapusFoto = true;
      return render();
    }
    if (aksi !== "simpan") return;
    try {
      if (fotoBaruDataUrl) {
        if (!deps) throw new Error("Penyimpanan foto belum siap.");
        const ref = await deps.invoke("save_avatar_image", {
          kunci,
          dataUrl: fotoBaruDataUrl,
        });
        if (typeof ref !== "string" || !ref) throw new Error("Foto gagal disimpan.");
        if (pilihan.avatarRef && pilihan.avatarRef !== ref) {
          void deps.invoke("delete_avatar_image", { avatarRef: pilihan.avatarRef }).catch(() => undefined);
        }
        pilihan.avatarRef = ref;
        fotoCache.set(ref, fotoBaruDataUrl);
      } else if (hapusFoto && pilihan.avatarRef) {
        void deps?.invoke("delete_avatar_image", { avatarRef: pilihan.avatarRef }).catch(() => undefined);
        fotoCache.delete(pilihan.avatarRef);
        pilihan.avatarRef = null;
      }
      simpanPengaturan(kunci, pilihan);
      tutup();
    } catch (e) {
      pesan(e instanceof Error ? e.message : "Avatar gagal disimpan. Coba lagi.");
    }
  };

  latar.addEventListener("click", (ev) => {
    if (ev.target === latar) tutup();
  });
  document.body.appendChild(latar);
  render();
}
