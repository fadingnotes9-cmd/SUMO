/**
 * SUMO 0.5 tahap 2 — Monitor token ketuk-kartu.
 *
 * Ketuk area kuota pada kartu akun (daftar pesan / kontak) membuka lembar
 * monitor token akun itu dari data lokal yang sudah hidup di aplikasi
 * (quotaDetail/quotaText/quotaPercent dari snapshot) — tampil seketika,
 * tanpa menunggu jaringan (target daftar periksa Otak: terbuka < 2 detik).
 * Tombol Segarkan memakai jalur yang sudah ada (trigger_quota_sync) dan
 * tidak memblokir tampilan awal.
 *
 * Kejujuran data: angka tidak pernah dikarang. Cap "terakhir diperbarui"
 * dicatat lokal saat sidik data kuota berubah / setelah segarkan berhasil;
 * sebelum pernah tercatat, lembar menyatakan cap belum tercatat.
 */

import "./monitor.css";

export interface DataMonitorToken {
  kunci: string;
  nama: string;
  penyedia: string;
  avatarHtml: string;
  aksenGaya: string | null;
  statusSlot: string | null;
  statusKuota: string;
  rencanaLabel: string | null;
  rencanaNilai: string | null;
  rencanaSub: string | null;
  rencanaTerpakaiPersen: number | null;
  ekstraLabel: string | null;
  ekstraNilai: string | null;
  ekstraSub: string | null;
  ekstraTerpakaiPersen: number | null;
  teksKuota: string | null;
  persenSisa: number | null;
  sidik: string;
}

export interface MonitorDeps {
  segarkan: () => Promise<DataMonitorToken | null>;
  bukaChat: () => void;
}

const LS_CAP = "sumo_monitor_cap_v1";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

type CapMap = Record<string, { sidik: string; ms: number }>;

function bacaCap(): CapMap {
  try {
    const raw = localStorage.getItem(LS_CAP);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as CapMap) : {};
  } catch {
    return {};
  }
}

function tulisCap(peta: CapMap): void {
  try {
    localStorage.setItem(LS_CAP, JSON.stringify(peta));
  } catch {
    /* penyimpanan penuh/ditolak: cap hanya keterangan, bukan data inti */
  }
}

/**
 * Catat sidik data kuota akun. Mengembalikan cap ms bila data pernah
 * berubah tercatat di perangkat ini; null bila baru pertama terlihat
 * (umur data belum diketahui — jangan diklaim segar).
 */
export function catatCapKuota(kunci: string, sidik: string): number | null {
  const peta = bacaCap();
  const lama = peta[kunci];
  if (!lama) {
    peta[kunci] = { sidik, ms: 0 };
    tulisCap(peta);
    return null;
  }
  if (lama.sidik !== sidik) {
    const sekarang = Date.now();
    peta[kunci] = { sidik, ms: sekarang };
    tulisCap(peta);
    return sekarang;
  }
  return lama.ms > 0 ? lama.ms : null;
}

/** Setelah segarkan berhasil, data dianggap segar sekarang. */
export function tandaiCapSegar(kunci: string, sidik: string): number {
  const peta = bacaCap();
  const sekarang = Date.now();
  peta[kunci] = { sidik, ms: sekarang };
  tulisCap(peta);
  return sekarang;
}

function labelCap(ms: number | null): string {
  if (!ms) {
    return "Cap waktu data belum tercatat di perangkat ini — ketuk Segarkan untuk data terbaru.";
  }
  const tgl = new Date(ms);
  const jam = `${String(tgl.getHours()).padStart(2, "0")}.${String(tgl.getMinutes()).padStart(2, "0")}`;
  const hariIni = new Date();
  const samaHari =
    tgl.getFullYear() === hariIni.getFullYear() &&
    tgl.getMonth() === hariIni.getMonth() &&
    tgl.getDate() === hariIni.getDate();
  if (samaHari) return `Terakhir diperbarui hari ini ${jam}.`;
  const bulan = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  return `Terakhir diperbarui ${tgl.getDate()} ${bulan[tgl.getMonth()]} ${jam}.`;
}

function jepitPersen(n: number): number {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function bagianKuota(
  judul: string,
  nilai: string | null,
  sub: string | null,
  terpakai: number | null
): string {
  if (!judul && !nilai && terpakai === null) return "";
  const persen = terpakai === null ? null : jepitPersen(terpakai);
  const nada = persen === null ? "" : persen >= 100 ? " habis" : persen >= 80 ? " rendah" : "";
  return `
    <section class="sumo-monitor-bagian">
      <div class="sumo-monitor-bagian-kepala">
        <span class="sumo-monitor-bagian-judul">${esc(judul)}</span>
        ${persen !== null ? `<span class="sumo-monitor-persen${nada}">Terpakai ${persen}% · sisa ${100 - persen}%</span>` : ""}
      </div>
      ${
        persen !== null
          ? `<div class="sumo-monitor-rel" role="progressbar" aria-valuenow="${persen}" aria-valuemin="0" aria-valuemax="100" aria-label="${esc(judul)} terpakai ${persen} persen"><span class="sumo-monitor-isi${nada}" data-bar-pct="${persen}"></span></div>`
          : ""
      }
      ${nilai ? `<div class="sumo-monitor-nilai">${esc(nilai)}</div>` : ""}
      ${sub ? `<div class="sumo-monitor-sub">${esc(sub)}</div>` : ""}
    </section>`;
}

export function bukaMonitorToken(dataAwal: DataMonitorToken, deps: MonitorDeps): void {
  document.getElementById("sumo-monitor-lembar")?.remove();
  let data = dataAwal;
  let capMs = catatCapKuota(data.kunci, data.sidik);
  let menyegarkan = false;
  let pesan = "";

  const latar = document.createElement("div");
  latar.id = "sumo-monitor-lembar";
  latar.className = "sumo-monitor-latar";
  latar.setAttribute("role", "dialog");
  latar.setAttribute("aria-modal", "true");
  latar.setAttribute("aria-label", `Monitor token ${data.nama}`);

  const render = () => {
    const adaRincian = Boolean(
      data.rencanaLabel || data.ekstraLabel || data.rencanaTerpakaiPersen !== null
    );
    const badan = adaRincian
      ? [
          bagianKuota(
            data.rencanaLabel || "Kuota utama",
            data.rencanaNilai,
            data.rencanaSub,
            data.rencanaTerpakaiPersen
          ),
          bagianKuota(
            data.ekstraLabel || "",
            data.ekstraNilai,
            data.ekstraSub,
            data.ekstraTerpakaiPersen
          ),
        ].join("")
      : data.teksKuota || data.persenSisa !== null
        ? bagianKuota(
            "Kuota",
            data.teksKuota,
            null,
            data.persenSisa === null ? null : 100 - jepitPersen(data.persenSisa)
          )
        : `<p class="sumo-monitor-kosong">Data kuota akun ini belum tersedia. Ketuk Segarkan, atau buka chat akun ini dulu supaya kuotanya tersinkron.</p>`;

    latar.innerHTML = `
      <div class="sumo-monitor-kartu" ${data.aksenGaya ? `style="${esc(data.aksenGaya)}"` : ""}>
        <div class="sumo-monitor-kepala">
          <span class="sumo-monitor-avatar">${data.avatarHtml}</span>
          <div class="sumo-monitor-identitas">
            <div class="sumo-monitor-judul">Monitor Token</div>
            <div class="sumo-monitor-subjudul">${esc(data.nama)} · ${esc(data.penyedia)}</div>
            <div class="sumo-monitor-lencana-baris">
              <span class="sumo-monitor-lencana">${esc(data.statusKuota)}</span>
              ${data.statusSlot ? `<span class="sumo-monitor-lencana redup">${esc(data.statusSlot)}</span>` : ""}
            </div>
          </div>
          <button type="button" class="sumo-monitor-tutup" data-aksi="tutup" aria-label="Tutup">×</button>
        </div>
        ${badan}
        <p class="sumo-monitor-cap">${esc(labelCap(capMs))}</p>
        <p class="sumo-monitor-pesan" role="status">${esc(pesan)}</p>
        <div class="sumo-monitor-aksi">
          <button type="button" class="sumo-monitor-tombol" data-aksi="segarkan" ${menyegarkan ? "disabled" : ""}>${menyegarkan ? "Menyegarkan…" : "Segarkan"}</button>
          <button type="button" class="sumo-monitor-tombol sumo-monitor-utama" data-aksi="buka-chat">Buka chat</button>
        </div>
      </div>`;
    pasang();
  };

  const tutup = () => latar.remove();

  const pasang = () => {
    latar.querySelectorAll<HTMLElement>("[data-aksi]").forEach((el) => {
      el.addEventListener("click", () => void tangani(el.dataset.aksi || ""));
    });
  };

  const tangani = async (aksi: string): Promise<void> => {
    if (aksi === "tutup") return tutup();
    if (aksi === "buka-chat") {
      tutup();
      deps.bukaChat();
      return;
    }
    if (aksi !== "segarkan" || menyegarkan) return;
    menyegarkan = true;
    pesan = "";
    render();
    try {
      const segar = await deps.segarkan();
      if (segar) {
        data = segar;
        capMs = tandaiCapSegar(data.kunci, data.sidik);
        pesan = "Data token sudah disegarkan.";
      } else {
        pesan = "Penyegaran belum menghasilkan data baru — angka di atas tetap data terakhir yang tercatat.";
      }
    } catch {
      pesan = "Segarkan gagal. Angka di atas tetap data terakhir yang tercatat.";
    } finally {
      menyegarkan = false;
      if (document.body.contains(latar)) render();
    }
  };

  latar.addEventListener("click", (ev) => {
    if (ev.target === latar) tutup();
  });
  latar.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") tutup();
  });
  document.body.appendChild(latar);
  render();
}
