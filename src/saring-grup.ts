/* SUMO 0.6.2 — Saringan pesan grup di tab pribadi.
 *
 * Masalah: pesan grup kantor dikirim ke tiap akun anggota sebagai chat
 * pribadi (server Muse tidak tahu ada grup), sehingga prompt grup dan
 * balasannya ikut muncul di tab pribadi akun itu. Bagus ingin chat grup
 * hanya terlihat di grup.
 *
 * Cara kerja (frontend saja, tanpa mengubah data):
 * 1. Indeks asal-grup dibangun dari transkrip grup yang tersimpan lokal
 *    (groupChats di snapshot): sidik jari isi balasan asisten per akun
 *    pengirim + isi pesan pengguna grup. Ini juga menjangkau pesan grup
 *    lama sebelum fitur ini ada, selama transkripnya masih tersimpan.
 * 2. Prompt gabungan yang dikirim ke anggota dikenali dari penandanya
 *    ("[SUMO — Kantor grup", "[Pertanyaan Bagus]", dst — persis teks yang
 *    disusun backend di session_manager.rs).
 * 3. Logika pasangan: balasan asisten tepat setelah prompt grup adalah
 *    balasan grup, walau isinya belum/tidak persis sama dengan transkrip
 *    (mis. masih streaming atau terpotong).
 * 4. Sidik jari (hash isi + kunci akun + waktu pertama terlihat) dicatat
 *    lokal di localStorage, dibatasi jumlahnya, supaya saringan tetap
 *    bekerja walau grupnya kelak dihapus. Catatan ini TIDAK ikut backup
 *    ekspor-impor: isinya turunan transkrip, bisa dibangun ulang, dan
 *    menambah data baru ke backup tanpa alasan melanggar allowlist 0.4.
 *
 * Batas jujur: ini penyaringan TAMPILAN di SUMO saja. Di muse.ai resmi
 * pesan grup tetap ada sebagai chat pribadi. Pesan grup lama yang
 * transkripnya sudah tidak tersimpan dan tanpa penanda mungkin tidak
 * kena saring — dinyatakan di UI, tidak diklaim sempurna.
 */
import "./saring-grup.css";

export interface PesanSaring {
  role: string;
  content: string;
  createdAtMs: number;
  sender?: { providerId: string; uuid: string } | null;
}

export interface GrupSaring {
  id: string;
  messages: PesanSaring[];
}

const KUNCI_SAKLAR = "sumo.sembunyiPesanGrup.v1";
const KUNCI_INFO = "sumo.infoSaringanGrup.v1";
const KUNCI_SIDIK = "sumo.sidikJariGrup.v1";
const MAKS_SIDIK = 3000;
/* Isi terlalu pendek ("Siap.") tidak dipakai untuk pencocokan isi —
 * rawan salah saring chat pribadi. Balasan pendek grup tetap kena lewat
 * logika pasangan setelah prompt grup. */
const MIN_PANJANG_COCOK = 20;

/* Penanda prompt gabungan grup, persis dari penyusun prompt backend.
 * Sengaja spesifik: frasa ini tidak wajar ditulis Bagus di chat pribadi. */
const PENANDA_GRUP: RegExp[] = [
  /\[SUMO — Kantor grup/,
  /\[Pertanyaan Bagus\]/,
  /\[Pertanyaan saat ini\][\s\S]*Jawab langsung pertanyaan ini/,
  /\[Balasan terbaru anggota lain\]/,
  /\[Ringkasan diskusi sebelumnya\]/,
  /\[Estafet A2A\]/,
  /Transkrip grup terakhir:/,
  /Anggota kantor:\n- Bagus \(pemilik kantor\)/,
  /Mandor kantor ini adalah .+ Tugas dari mandor kerjakan lalu laporkan hasilnya di grup ini\./,
  /Kamu adalah MANDOR kantor ini: Bagus memberi perintah kepadamu/,
];

export function normalisasiIsi(s: string): string {
  return (s ?? "").replace(/\s+/g, " ").trim();
}

/* Hash FNV-1a 32-bit atas isi ternormalisasi + panjangnya. Cukup untuk
 * sidik jari lokal; bukan untuk keamanan. */
export function sidikJariIsi(s: string): string {
  const n = normalisasiIsi(s);
  let h = 0x811c9dc5;
  for (let i = 0; i < n.length; i++) {
    h ^= n.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${(h >>> 0).toString(16)}:${n.length}`;
}

export function adaPenandaGrup(content: string): boolean {
  const c = content ?? "";
  return PENANDA_GRUP.some((re) => re.test(c));
}

interface CatatanSidik {
  k: string; // kunci akun "provider:uuid" atau "umum"
  h: string; // sidik jari isi
  t: number; // waktu pertama tercatat (ms)
}

function muatCatatanSidik(): CatatanSidik[] {
  try {
    const raw = localStorage.getItem(KUNCI_SIDIK);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is CatatanSidik =>
        Boolean(x) &&
        typeof (x as CatatanSidik).k === "string" &&
        typeof (x as CatatanSidik).h === "string"
    );
  } catch {
    return [];
  }
}

let catatanSidik: CatatanSidik[] | null = null;
let catatanKotor = false;

function simpanCatatanSidik(): void {
  if (!catatanKotor || !catatanSidik) return;
  try {
    localStorage.setItem(KUNCI_SIDIK, JSON.stringify(catatanSidik.slice(-MAKS_SIDIK)));
    catatanKotor = false;
  } catch {
    /* penyimpanan penuh/ditolak: saringan tetap jalan dari transkrip */
  }
}

function catatSidik(kunciAkun: string, hash: string, waktuMs: number): void {
  if (!catatanSidik) catatanSidik = muatCatatanSidik();
  if (catatanSidik.some((c) => c.k === kunciAkun && c.h === hash)) return;
  catatanSidik.push({ k: kunciAkun, h: hash, t: waktuMs || Date.now() });
  if (catatanSidik.length > MAKS_SIDIK) {
    catatanSidik = catatanSidik.slice(-MAKS_SIDIK);
  }
  catatanKotor = true;
}

export interface IndeksGrup {
  /** sidik jari balasan asisten per kunci akun pengirim */
  sidikAsistenPerAkun: Map<string, Set<string>>;
  /** isi ternormalisasi balasan asisten per akun (untuk cocok awalan/streaming) */
  isiAsistenPerAkun: Map<string, string[]>;
  /** sidik jari semua balasan asisten grup (cadangan lintas akun) */
  sidikAsistenUmum: Set<string>;
  /** sidik jari pesan pengguna grup */
  sidikPengguna: Set<string>;
}

/* Bangun indeks dari transkrip grup lokal + catatan sidik jari tersimpan.
 * Sekaligus mencatat sidik jari baru ke penyimpanan lokal. */
export function bangunIndeksGrup(groupChats: GrupSaring[]): IndeksGrup {
  const indeks: IndeksGrup = {
    sidikAsistenPerAkun: new Map(),
    isiAsistenPerAkun: new Map(),
    sidikAsistenUmum: new Set(),
    sidikPengguna: new Set(),
  };
  for (const g of groupChats ?? []) {
    for (const m of g.messages ?? []) {
      const isi = normalisasiIsi(m.content);
      if (isi.length < MIN_PANJANG_COCOK) continue;
      const hash = sidikJariIsi(m.content);
      if (m.role === "user") {
        indeks.sidikPengguna.add(hash);
        catatSidik("umum", hash, m.createdAtMs);
      } else if (m.role === "assistant") {
        indeks.sidikAsistenUmum.add(hash);
        const kunci = m.sender ? `${m.sender.providerId}:${m.sender.uuid}` : "umum";
        if (!indeks.sidikAsistenPerAkun.has(kunci)) {
          indeks.sidikAsistenPerAkun.set(kunci, new Set());
          indeks.isiAsistenPerAkun.set(kunci, []);
        }
        indeks.sidikAsistenPerAkun.get(kunci)!.add(hash);
        indeks.isiAsistenPerAkun.get(kunci)!.push(isi);
        catatSidik(kunci, hash, m.createdAtMs);
      }
    }
  }
  /* Gabungkan catatan lama (grup mungkin sudah dihapus). */
  if (!catatanSidik) catatanSidik = muatCatatanSidik();
  for (const c of catatanSidik) {
    if (c.k === "umum") {
      indeks.sidikPengguna.add(c.h);
      indeks.sidikAsistenUmum.add(c.h);
    } else {
      if (!indeks.sidikAsistenPerAkun.has(c.k)) {
        indeks.sidikAsistenPerAkun.set(c.k, new Set());
        indeks.isiAsistenPerAkun.set(c.k, []);
      }
      indeks.sidikAsistenPerAkun.get(c.k)!.add(c.h);
      indeks.sidikAsistenUmum.add(c.h);
    }
  }
  simpanCatatanSidik();
  return indeks;
}

function cocokAwalan(isi: string, daftar: string[] | undefined): boolean {
  if (!daftar || isi.length < MIN_PANJANG_COCOK) return false;
  for (const lain of daftar) {
    if (lain.length < MIN_PANJANG_COCOK) continue;
    if (isi.startsWith(lain) || lain.startsWith(isi)) return true;
  }
  return false;
}

/* Tandai tiap pesan chat pribadi: true bila asal grup.
 * Berurutan, karena balasan setelah prompt grup ikut grup (pasangan). */
export function tandaiPesanGrup(
  messages: PesanSaring[],
  kunciAkun: string,
  indeks: IndeksGrup
): boolean[] {
  const hasil: boolean[] = [];
  let pasanganGrup = false;
  for (const m of messages ?? []) {
    const isi = normalisasiIsi(m.content);
    const hash = isi ? sidikJariIsi(m.content) : "";
    let grup = false;
    if (m.role === "user") {
      grup =
        adaPenandaGrup(m.content) ||
        (isi.length >= MIN_PANJANG_COCOK && indeks.sidikPengguna.has(hash));
      pasanganGrup = grup;
      if (grup && isi.length >= MIN_PANJANG_COCOK) {
        /* Prompt gabungan tercatat supaya tetap kena walau penanda berubah. */
        catatSidik(kunciAkun, hash, m.createdAtMs);
      }
    } else if (m.role === "assistant") {
      grup =
        pasanganGrup ||
        (isi.length >= MIN_PANJANG_COCOK &&
          ((indeks.sidikAsistenPerAkun.get(kunciAkun)?.has(hash) ?? false) ||
            indeks.sidikAsistenUmum.has(hash) ||
            cocokAwalan(isi, indeks.isiAsistenPerAkun.get(kunciAkun))));
      /* Pasangan hanya untuk balasan pertama setelah prompt grup;
       * balasan lanjutan dinilai dari isinya sendiri. */
      pasanganGrup = false;
      if (grup && isi.length >= MIN_PANJANG_COCOK) {
        catatSidik(kunciAkun, hash, m.createdAtMs);
      }
    } else {
      pasanganGrup = false;
    }
    hasil.push(grup);
  }
  simpanCatatanSidik();
  return hasil;
}

/* Cocokkan potongan isi (mis. cuplikan notifikasi balasan) dengan indeks
 * grup: penanda prompt, sidik jari persis, atau awalan isi balasan grup.
 * Dipakai agar balasan grup yang tersinkron ke chat pribadi tidak ikut
 * menaikkan hitungan belum-dibaca akun pribadi saat saringan menyala. */
export function cocokIsiGrup(
  content: string,
  kunciAkun: string,
  indeks: IndeksGrup
): boolean {
  if (adaPenandaGrup(content)) return true;
  const isi = normalisasiIsi(content);
  if (isi.length < MIN_PANJANG_COCOK) return false;
  const hash = sidikJariIsi(content);
  if (indeks.sidikAsistenPerAkun.get(kunciAkun)?.has(hash)) return true;
  if (indeks.sidikAsistenUmum.has(hash)) return true;
  if (indeks.sidikPengguna.has(hash)) return true;
  const daftar = indeks.isiAsistenPerAkun.get(kunciAkun);
  if (daftar) {
    for (const lain of daftar) {
      if (lain.length >= MIN_PANJANG_COCOK && lain.startsWith(isi)) return true;
    }
  }
  return false;
}

/* Saklar: default sembunyikan, sesuai keinginan Bagus. */
export function sembunyikanPesanGrup(): boolean {
  try {
    return localStorage.getItem(KUNCI_SAKLAR) !== "0";
  } catch {
    return true;
  }
}

export function aturSembunyikanPesanGrup(sembunyi: boolean): void {
  try {
    localStorage.setItem(KUNCI_SAKLAR, sembunyi ? "1" : "0");
  } catch {
    /* abaikan */
  }
}

export function labelGrupHtml(): string {
  return `<span class="sg-label-grup" title="Pesan dari grup kantor">Grup</span>`;
}

/* Catatan batas jujur dilipat secara bawaan (umpan balik Bagus 12 Des
 * 19:56: bar peringatan 0.6.2 "besar banget"). Yang dirampingkan
 * peringatannya, bukan fungsinya: saklar tetap satu baris dan mudah
 * ditemukan; penjelasan lengkap dibuka lewat tombol info ⓘ dan pilihan
 * buka/tutupnya diingat. */
export function infoSaringanTerbuka(): boolean {
  try {
    return localStorage.getItem(KUNCI_INFO) === "1";
  } catch {
    return false;
  }
}

function aturInfoSaringan(terbuka: boolean): void {
  try {
    localStorage.setItem(KUNCI_INFO, terbuka ? "1" : "0");
  } catch {
    /* abaikan */
  }
}

/* Bar saklar ramping satu baris. jumlahGrup = pesan grup terdeteksi
 * di konteks ini. */
export function barSaringanGrupHtml(jumlahGrup: number): string {
  const sembunyi = sembunyikanPesanGrup();
  const info = infoSaringanTerbuka();
  const status = sembunyi
    ? jumlahGrup > 0
      ? `${jumlahGrup} pesan grup disembunyikan`
      : "Pesan grup disembunyikan"
    : jumlahGrup > 0
      ? `${jumlahGrup} pesan grup ditampilkan`
      : "Pesan grup ditampilkan";
  return `
    <div class="sg-bar" role="group" aria-label="Saringan pesan grup">
      <span class="sg-bar-teks">${status}</span>
      <button class="sg-bar-info" data-saring-grup-info type="button" aria-expanded="${info}" aria-label="Penjelasan saringan pesan grup" title="Penjelasan">ⓘ</button>
      <button class="sg-bar-tombol" data-saring-grup-toggle type="button" aria-pressed="${sembunyi}">${sembunyi ? "Tampilkan" : "Sembunyikan"}</button>
      ${info ? `<span class="sg-bar-catatan">Penyaringan hanya tampilan di SUMO — di muse.ai resmi pesan grup tetap ada sebagai chat pribadi. <button class="sg-bar-tutup" data-saring-grup-info type="button" aria-label="Tutup penjelasan">×</button></span>` : ""}
    </div>
  `;
}

let saringTerpasang = false;

/* Delegasi klik saklar; onChanged = render ulang oleh pemanggil. */
export function initSaringGrup(onChanged: () => void): void {
  if (saringTerpasang) return;
  saringTerpasang = true;
  document.addEventListener("click", (ev) => {
    const target = ev.target as HTMLElement | null;
    const info = target?.closest?.("[data-saring-grup-info]");
    if (info) {
      ev.preventDefault();
      ev.stopPropagation();
      aturInfoSaringan(!infoSaringanTerbuka());
      onChanged();
      return;
    }
    const el = target?.closest?.("[data-saring-grup-toggle]");
    if (!el) return;
    ev.preventDefault();
    ev.stopPropagation();
    aturSembunyikanPesanGrup(!sembunyikanPesanGrup());
    onChanged();
  });
}
