use crate::providers::ProviderId;
use crate::storage::AccountKey;
use serde::Deserialize;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommanderWorker {
  pub key: AccountKey,
  pub slot: String,
  pub alias: String,
  pub provider_short: String,
  pub display_tag: String,
  pub role: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommanderDispatch {
  pub target_member: AccountKey,
  pub target_slot: String,
  pub target_alias: String,
  pub target_display_tag: String,
  pub instruction: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CommanderPlan {
  Dispatch {
    summary: String,
    tasks: Vec<CommanderDispatch>,
  },
  FinalAnswer(String),
}

#[derive(Debug, Deserialize)]
struct DispatchEnvelope {
  #[serde(default)]
  summary: Option<String>,
  #[serde(default)]
  tasks: Vec<DispatchItem>,
}

#[derive(Debug, Deserialize)]
struct DispatchItem {
  #[serde(default, alias = "target", alias = "name")]
  member: String,
  #[serde(default, alias = "instruction", alias = "prompt")]
  task: String,
}

const MAX_DISPATCHES_PER_ROUND: usize = 6;

/// Alasan anggota pasti gagal dikirim dari HP (mobile), bila ada.
///
/// Klasifikasi ini sengaja konservatif — hanya anggota yang di jalur
/// session_manager memang selalu berakhir error di mobile:
/// - anggota CLI lokal (`cli`): proses CLI hanya ada di desktop;
/// - anggota WebView murni (`instinct`, `grok`, situs kustom `custom-*`):
///   tidak punya Protokol Langsung, dan WebView latar belakang tidak bisa
///   mengirim di HP.
/// Anggota API dan anggota berprotokol (Muse/Dot/Hark/Cue/Doubao) tidak
/// diblokir di sini: mereka bisa jalan di HP bila protokol/login siap, dan
/// kegagalan kesiapan itu sudah dilaporkan jalur pengiriman apa adanya.
pub fn mobile_dispatch_block_reason(provider_id: &ProviderId) -> Option<String> {
  if provider_id.is_cli() {
    return Some(
      "anggota CLI lokal tidak bisa berjalan di HP (hanya desktop); gunakan anggota API atau jalankan dari desktop"
        .to_string(),
    );
  }
  if matches!(provider_id.as_str(), "instinct" | "grok") || provider_id.is_custom() {
    return Some(
      "anggota WebView murni tidak bisa mengirim dari latar belakang di HP; gunakan anggota API atau anggota Protokol Langsung (Muse/Dot)"
        .to_string(),
    );
  }
  None
}

/// Alasan blokir dispatch untuk platform yang sedang berjalan. Di desktop
/// tidak ada yang diblokir, jadi mode Mandor/Parallel desktop tidak berubah.
fn dispatch_block_reason_on_this_platform(key: &AccountKey) -> Option<String> {
  if cfg!(not(desktop)) {
    mobile_dispatch_block_reason(&key.provider_id)
  } else {
    None
  }
}

fn worker_display_label(w: &CommanderWorker) -> String {
  let tag = w.display_tag.trim().trim_start_matches('@');
  if !tag.is_empty() {
    return tag.to_string();
  }
  let alias = w.alias.trim();
  if !alias.is_empty() {
    alias.to_string()
  } else {
    w.provider_short.trim().to_string()
  }
}

/// Pisahkan pekerja yang bisa ditugaskan dari yang pasti gagal di platform
/// ini, beserta catatan lewati berbahasa Indonesia untuk transkrip/prompt.
fn partition_dispatchable_workers(
  workers: &[CommanderWorker],
) -> (Vec<CommanderWorker>, Vec<String>) {
  let mut usable = Vec::new();
  let mut skipped_notes = Vec::new();
  for w in workers {
    match dispatch_block_reason_on_this_platform(&w.key) {
      Some(reason) => skipped_notes.push(format!("@{}: {reason}", worker_display_label(w))),
      None => usable.push(w.clone()),
    }
  }
  (usable, skipped_notes)
}

/// Saring tugas Mandor ke anggota yang pasti gagal di platform ini: tugas
/// itu dilewati (tidak dikirim buta) dan alasannya dicatat di ringkasan.
/// Bila semua tugas terblokir, hasilnya Dispatch kosong — pemanggil berhenti
/// tanpa mengirim apa pun, bukan menganggapnya jawaban akhir.
fn filter_blocked_dispatches(summary: String, tasks: Vec<CommanderDispatch>) -> CommanderPlan {
  let mut kept = Vec::with_capacity(tasks.len());
  let mut skipped_notes = Vec::new();
  for task in tasks {
    match dispatch_block_reason_on_this_platform(&task.target_member) {
      Some(reason) => {
        let label = {
          let tag = task.target_display_tag.trim().trim_start_matches('@');
          if !tag.is_empty() {
            tag.to_string()
          } else {
            task.target_alias.trim().to_string()
          }
        };
        skipped_notes.push(format!("@{label}: {reason}"));
      }
      None => kept.push(task),
    }
  }
  if skipped_notes.is_empty() {
    return CommanderPlan::Dispatch {
      summary,
      tasks: kept,
    };
  }
  let note = format!(
    "Anggota berikut dilewati karena pasti gagal di perangkat ini:\n{}",
    skipped_notes
      .iter()
      .map(|n| format!("- {n}"))
      .collect::<Vec<_>>()
      .join("\n")
  );
  let summary = if summary.trim().is_empty() {
    note
  } else {
    format!("{}\n\n{note}", summary.trim())
  };
  CommanderPlan::Dispatch {
    summary,
    tasks: kept,
  }
}

/// Tambahkan catatan anggota yang dilewati ke prompt Mandor, supaya Mandor
/// tidak menugaskan mereka dan menyebutkannya singkat ke pemilik.
fn append_skipped_members_note(prompt: String, skipped_notes: &[String]) -> String {
  if skipped_notes.is_empty() {
    return prompt;
  }
  format!(
    "{prompt}\n\nAnggota berikut DILEWATI di perangkat ini dan tidak boleh ditugaskan:\n{}\nSebutkan singkat dalam balasanmu bahwa mereka dilewati beserta alasannya.",
    skipped_notes
      .iter()
      .map(|n| format!("- {n}"))
      .collect::<Vec<_>>()
      .join("\n")
  )
}

pub fn slot_label(index: usize) -> String {
  if index < 26 {
    ((b'A' + index as u8) as char).to_string()
  } else {
    format!("M{}", index + 1)
  }
}

pub fn build_commander_system_instruction(
  round: u8,
  max_rounds: u8,
  user_goal: &str,
  workers: &[CommanderWorker],
  is_hark: bool,
) -> String {
  let goal_trim = user_goal.trim();
  if workers.is_empty() {
    return goal_trim.to_string();
  }
  // Saring anggota yang pasti gagal di perangkat ini (di HP: CLI lokal dan
  // WebView murni) sebelum daftar ditawarkan ke Mandor.
  let (usable_workers, skipped_notes) = partition_dispatchable_workers(workers);
  if usable_workers.is_empty() {
    return append_skipped_members_note(
      format!(
        "Kamu adalah MANDOR kantor SUMO ini. Semua anggota lain pasti gagal dikirim dari perangkat ini, jadi kerjakan sendiri perintah pemilik berikut dan jawab lengkap dalam Bahasa Indonesia:\n\n{goal_trim}"
      ),
      &skipped_notes,
    );
  }
  let workers: &[CommanderWorker] = &usable_workers;

  let worker_tag = |w: &CommanderWorker| -> String {
    let tag = w.display_tag.trim().trim_start_matches('@');
    if !tag.is_empty() {
      return tag.to_string();
    }
    let alias = w.alias.trim();
    if !alias.is_empty() {
      alias.to_string()
    } else {
      w.provider_short.trim().to_string()
    }
  };

  if is_hark {
    let first_slot = workers[0].slot.as_str();
    let example_lines = if workers.len() >= 2 {
      let second_slot = workers[1].slot.as_str();
      format!(
        "@{first_slot}: tugas konkret untuk anggota {first_slot} beserta hasil yang diminta\n@{second_slot}: tugas konkret untuk anggota {second_slot} beserta hasil yang diminta"
      )
    } else {
      format!("@{first_slot}: tugas konkret untuk anggota {first_slot} beserta hasil yang diminta")
    };
    let roster = workers
      .iter()
      .map(|w| match w.role.as_deref().map(str::trim).filter(|r| !r.is_empty()) {
        Some(r) => format!("- Anggota{} (keahlian: {})", w.slot, r),
        None => format!("- Anggota{}", w.slot),
      })
      .collect::<Vec<_>>()
      .join("\n");

    let prompt = format!(
      "Kamu adalah MANDOR kantor SUMO ini. Tolong pecah kebutuhan berikut menjadi tugas-tugas yang bisa dikerjakan sejajar, lalu bagikan ke rekan-rekanmu:\n\nKebutuhan pemilik:\n{goal_trim}\n\nRekan yang bisa membantu:\n{roster}\n\nAturan:\n1. Langkah ini cukup memecah dan membagi tugas; jangan kerjakan sendiri seluruh hasil akhirnya.\n2. Hemat kuota: panggil anggota hanya bila memang perlu; tugas kecil cukup kamu jawab sendiri.\n3. Tulis tugas tiap orang dalam format persis berikut, satu baris per orang:\n{example_lines}\n4. Hanya bila pemilik sekadar menyapa (misalnya \"halo\") tanpa kebutuhan nyata, balas singkat saja.\n5. Jawab dalam Bahasa Indonesia."
    );
    return append_skipped_members_note(prompt, &skipped_notes);
  }

  let first_tag = worker_tag(&workers[0]);
  let example_lines = if workers.len() >= 2 {
    let second_tag = worker_tag(&workers[1]);
    format!(
      "@{first_tag}: tugas konkret untuk {first_tag} beserta hasil yang diminta\n@{second_tag}: tugas konkret untuk {second_tag} beserta hasil yang diminta"
    )
  } else {
    format!("@{first_tag}: tugas konkret untuk {first_tag} beserta hasil yang diminta")
  };

  let roster = workers
    .iter()
    .map(|w| {
      let tag = worker_tag(w);
      match w.role.as_deref().map(str::trim).filter(|r| !r.is_empty()) {
        Some(r) => format!("- @{tag} (peran: {r})"),
        None => format!("- @{tag}"),
      }
    })
    .collect::<Vec<_>>()
    .join("\n");

  let prompt = format!(
    "Kamu adalah MANDOR kantor SUMO ini (putaran {round}/{max_rounds}). Pemilik memberi perintah di bawah; tugasmu memecahnya menjadi subtugas sejajar dan menugaskannya ke anggota yang tepat.\n\nPerintah pemilik:\n{goal_trim}\n\nAnggota yang bisa ditugaskan:\n{roster}\n\nAturan:\n1. Fokus memecah dan membagi tugas; jangan kerjakan sendiri seluruh hasil akhir.\n2. Hemat kuota: panggil anggota hanya bila perlu; tugas kecil cukup kamu jawab sendiri tanpa membagi tugas.\n3. Untuk tiap anggota yang ditugaskan, tulis satu baris perintah dengan format persis berikut (pertahankan identitas anggota setelah @ apa adanya, jangan diganti huruf A/B):\n{example_lines}\n4. Hanya bila pemilik sekadar menyapa (misalnya \"halo\") tanpa tugas nyata, balas singkat saja.\n5. Jawab dalam Bahasa Indonesia."
  );
  append_skipped_members_note(prompt, &skipped_notes)
}

pub fn build_worker_task_instruction(
  commander_alias: &str,
  user_goal: &str,
  subtask: &str,
  is_hark: bool,
) -> String {
  let goal_clip: String = user_goal.trim().chars().take(1200).collect();
  let task_clip: String = subtask.trim().chars().take(3000).collect();
  let mandor = commander_alias.trim();
  let mandor_line = if mandor.is_empty() {
    "Mandor kantor menugaskanmu tugas berikut.".to_string()
  } else {
    format!("Mandor kantor (@{mandor}) menugaskanmu tugas berikut.")
  };
  if is_hark {
    format!(
      "{mandor_line}\n\nKebutuhan keseluruhan:\n{goal_clip}\n\nBagian yang menjadi tanggung jawabmu:\n{task_clip}\n\nKerjakan bagianmu dan laporkan hasilnya dengan lengkap dan jelas dalam Bahasa Indonesia. Bila gagal atau terhalang, laporkan apa adanya beserta alasannya."
    )
  } else {
    format!(
      "{mandor_line}\n\nTujuan keseluruhan:\n{goal_clip}\n\nSubtugas khususmu:\n{task_clip}\n\nFokus kerjakan subtugasmu, lalu laporkan hasil yang jelas dan lengkap dalam Bahasa Indonesia. Bila gagal atau terhalang, laporkan apa adanya beserta alasannya."
    )
  }
}

pub fn build_commander_synthesis_instruction(
  round: u8,
  max_rounds: u8,
  user_goal: &str,
  results: &[(String, String, Result<String, String>)],
  is_hark: bool,
) -> String {
  let goal_clip: String = user_goal.trim().chars().take(1000).collect();
  let mut parts = Vec::with_capacity(results.len());
  for (slot, label, res) in results {
    let header = if is_hark {
      format!("### Laporan Anggota{slot}")
    } else {
      let clean_label = label.trim().trim_start_matches('@');
      if clean_label.is_empty() {
        format!("### Laporan @{slot}")
      } else {
        format!("### Laporan @{clean_label}")
      }
    };
    match res {
      Ok(txt) => {
        let body: String = txt.trim().chars().take(2800).collect();
        parts.push(format!("{header}\n{body}"));
      }
      Err(err) => {
        parts.push(format!("{header}\n[Gagal dikerjakan: {err}]"));
      }
    }
  }
  let joined = parts.join("\n\n");

  if is_hark {
    let round_hint = if round < max_rounds {
      "Periksa laporan di atas. Bila sudah cukup menjawab kebutuhan pemilik, rangkum menjadi jawaban akhir yang lengkap untuk pemilik (jangan menulis baris pembagian tugas `@A:` lagi). Hanya bila ada anggota yang gagal atau informasi penting masih kurang, tugaskan perbaikan dengan format `@A: tugas tambahan`."
    } else {
      "Periksa laporan di atas, lalu rangkum menjadi jawaban akhir yang lengkap untuk pemilik (jangan menulis baris pembagian tugas `@A:` lagi). Sebutkan jujur bagian yang gagal bila ada."
    };
    return format!(
      "Kamu MANDOR kantor SUMO. Kebutuhan pemilik:\n{goal_clip}\n\nLaporan anggota:\n{joined}\n\n{round_hint}\nJawab dalam Bahasa Indonesia."
    );
  }

  let first_example = results
    .first()
    .map(|(_, lbl, _)| lbl.trim().trim_start_matches('@'))
    .filter(|s| !s.is_empty())
    .unwrap_or("nama-anggota");
  let round_hint = if round < max_rounds {
    format!(
      "Ini pemeriksaan laporan putaran {round}/{max_rounds}: bila hasil sudah lengkap, rangkum langsung menjadi jawaban akhir untuk pemilik (jangan menulis baris pembagian tugas `@{first_example}:` lagi); hanya bila ada anggota yang gagal atau informasi penting masih kurang, tugaskan perbaikan dengan format `@{first_example}: tugas tambahan`."
    )
  } else {
    format!(
      "Batas putaran tercapai ({round}/{max_rounds}). Rangkum laporan anggota menjadi kesimpulan akhir yang lengkap untuk pemilik (jangan menulis baris pembagian tugas `@{first_example}:` lagi). Sebutkan jujur bagian yang gagal bila ada."
    )
  };
  format!(
    "Kamu MANDOR kantor SUMO. Perintah pemilik:\n{goal_clip}\n\nLaporan anggota:\n{joined}\n\n{round_hint}\nJawab dalam Bahasa Indonesia."
  )
}

/// Instruksi perintah install skill/tools ke anggota (Kantor SUMO §5A.2).
/// Paket skill dikirim sebagai lampiran pesan grup; fungsi ini hanya
/// menyusun teks perintahnya. Paket tidak boleh membawa rahasia.
pub fn build_install_skill_instruction(
  skill_name: &str,
  skill_description: &str,
  has_attachment: bool,
) -> String {
  let name = skill_name.trim();
  let desc = skill_description.trim();
  let desc_line = if desc.is_empty() {
    String::new()
  } else {
    format!("\nKeterangan paket: {desc}")
  };
  let source_line = if has_attachment {
    "Paket skill terlampir pada pesan ini (folder berisi SKILL.md + berkas pendukung).".to_string()
  } else {
    "Paket skill ada di pengetahuan bersama grup ini (lihat bagian skill bersama di konteksmu).".to_string()
  };
  format!(
    "[Perintah install skill — Kantor SUMO]\nPasang skill \"{name}\" di ruang kerjamu sendiri.{desc_line}\n{source_line}\nLangkah:\n1. Baca SKILL.md paket itu dan ikuti petunjuk pemasangannya di ruangmu (folder skill kustommu).\n2. Jalankan uji verifikasi singkat yang disebut paket (atau uji paling sederhana yang membuktikan skill terbaca).\n3. Laporkan ke grup: TERPASANG atau GAGAL, lokasi pemasangan, dan hasil uji singkatnya.\nBila terhalang izin/kartu persetujuan, berkas kurang, atau uji gagal: laporkan apa adanya, jangan mengarang keberhasilan. Paket ini tidak membawa kredensial; bila skill butuh kunci API/login, sebutkan kebutuhannya dalam laporan."
  )
}

fn strip_trailing_parens(raw: &str) -> &str {
  let trimmed = raw.trim();
  for (open, close) in [('（', '）'), ('(', ')')] {
    if trimmed.ends_with(close) {
      if let Some(pos) = trimmed.rfind(open) {
        let prefix = trimmed[..pos].trim();
        if !prefix.is_empty() {
          return prefix;
        }
      }
    }
  }
  trimmed
}

fn normalize_parens(raw: &str) -> String {
  raw.replace('（', "(").replace('）', ")")
}

fn match_worker<'a>(
  raw_name: &str,
  workers: &'a [CommanderWorker],
  commander_key: &AccountKey,
  allow_bare_slot: bool,
) -> Option<&'a CommanderWorker> {
  let trimmed = raw_name
    .trim()
    .trim_matches(['*', '_', '`'])
    .trim();
  if trimmed.is_empty() {
    return None;
  }

  let has_at = trimmed.starts_with('@');
  let clean = trimmed.trim_start_matches('@').trim();
  if clean.is_empty() {
    return None;
  }

  let norm_clean = normalize_parens(clean);
  if let Some(found) = workers.iter().find(|w| {
    if w.key == *commander_key {
      return false;
    }
    let tag = w.display_tag.trim().trim_start_matches('@');
    !tag.is_empty()
      && (tag.eq_ignore_ascii_case(clean)
        || normalize_parens(tag).eq_ignore_ascii_case(&norm_clean))
  }) {
    return Some(found);
  }

  let base_candidate = strip_trailing_parens(clean);
  let slot_candidate = if let Some(rest) = base_candidate.strip_prefix("协作者").or_else(|| base_candidate.strip_prefix("Anggota")) {
    Some(rest.trim())
  } else if has_at || allow_bare_slot {
    Some(base_candidate)
  } else {
    None
  };

  // 1. Unique slot match (e.g. @A, 协作者A, @协作者A, or bare A when allow_bare_slot=true)
  if let Some(slot_cand) = slot_candidate {
    if !slot_cand.is_empty() {
      if let Some(found) = workers
        .iter()
        .find(|w| w.key != *commander_key && w.slot.eq_ignore_ascii_case(slot_cand))
      {
        return Some(found);
      }
    }
  }

  // 2. Exact alias match
  if let Some(found) = workers.iter().find(|w| {
    w.key != *commander_key
      && (w.alias.trim().eq_ignore_ascii_case(clean)
        || w.alias.trim().eq_ignore_ascii_case(base_candidate))
  }) {
    return Some(found);
  }

  // 3. Unique prefix match (e.g. Cue role name before "·" or partial unique prefix)
  let lower = base_candidate.to_ascii_lowercase();
  if lower.chars().count() >= 2 {
    let prefix_matches: Vec<&CommanderWorker> = workers
      .iter()
      .filter(|w| {
        if w.key == *commander_key {
          return false;
        }
        let a_trim = w.alias.trim();
        let a_low = a_trim.to_ascii_lowercase();
        !a_low.is_empty() && a_low.starts_with(&lower)
      })
      .collect();
    if prefix_matches.len() == 1 {
      return Some(prefix_matches[0]);
    }
  }
  None
}

fn strip_list_prefix(line: &str) -> &str {
  let mut s = line.trim_start();
  loop {
    let before = s;
    for marker in ["- ", "* ", "• "] {
      if let Some(rest) = s.strip_prefix(marker) {
        s = rest.trim_start();
      }
    }
    let digit_len = s.bytes().take_while(|b| b.is_ascii_digit()).count();
    if digit_len > 0 && digit_len <= 2 {
      let after_digits = &s[digit_len..];
      if let Some(rest) = after_digits
        .strip_prefix('.')
        .or_else(|| after_digits.strip_prefix(')'))
        .or_else(|| after_digits.strip_prefix('、'))
      {
        if !rest.is_empty() {
          s = rest.trim_start();
        }
      }
    }
    if s == before {
      break;
    }
  }
  s
}

fn parse_directive_line<'a>(
  raw_line: &str,
  workers: &'a [CommanderWorker],
  commander_key: &AccountKey,
) -> Option<(&'a CommanderWorker, String)> {
  let after_list = strip_list_prefix(raw_line);
  let s = after_list.trim_start_matches(['*', '_', '`']).trim_start();
  if !(s.starts_with('@') || s.starts_with("协作者") || s.starts_with("Anggota")) {
    return None;
  }

  let (colon_pos, colon_len) = match (s.find(':'), s.find('：')) {
    (Some(a), Some(b)) => {
      if a < b {
        (a, 1)
      } else {
        (b, '：'.len_utf8())
      }
    }
    (Some(a), None) => (a, 1),
    (None, Some(b)) => (b, '：'.len_utf8()),
    (None, None) => return None,
  };

  let before = s[..colon_pos].trim().trim_end_matches(['*', '_', '`']).trim();
  if before.is_empty()
    || before.chars().count() > 96
    || before.contains(['。', '！', '？', '，', ','])
  {
    return None;
  }

  let worker = match_worker(before, workers, commander_key, false)?;
  let after = s[colon_pos + colon_len..]
    .trim_start_matches(['*', '_', '`'])
    .trim();
  Some((worker, after.to_string()))
}

fn extract_dispatch_fenced_block(reply: &str) -> Option<(&str, &str)> {
  let mut fenced: Vec<(usize, String, &str)> = Vec::new();
  let mut offset = 0usize;
  while let Some(rel_start) = reply[offset..].find("```") {
    let start = offset + rel_start;
    let after_open = &reply[start + 3..];
    let Some(nl) = after_open.find('\n') else {
      break;
    };
    let lang = after_open[..nl].trim().to_ascii_lowercase();
    let body_offset = start + 3 + nl + 1;
    let Some(rel_end) = reply[body_offset..].find("```") else {
      break;
    };
    let block = reply[body_offset..body_offset + rel_end].trim();
    fenced.push((start, lang, block));
    offset = body_offset + rel_end + 3;
  }

  for target_lang in ["dispatch", "json", ""] {
    for (pos, lang, block) in fenced.iter().rev() {
      if lang == target_lang && serde_json::from_str::<DispatchEnvelope>(block).is_ok() {
        return Some((reply[..*pos].trim(), *block));
      }
    }
  }
  None
}

pub fn parse_commander_plan(
  reply: &str,
  workers: &[CommanderWorker],
  commander_key: &AccountKey,
) -> CommanderPlan {
  let trimmed = reply.trim();
  if trimmed.is_empty() {
    return CommanderPlan::FinalAnswer(String::new());
  }

  let mut tasks: Vec<CommanderDispatch> = Vec::new();
  let mut seen_keys: Vec<AccountKey> = Vec::new();

  // Strategy 1: Structured JSON ```dispatch``` / ```json``` block
  if let Some((lead_text, json_block)) = extract_dispatch_fenced_block(trimmed) {
    if let Ok(env) = serde_json::from_str::<DispatchEnvelope>(json_block) {
      for item in env.tasks {
        let inst = item.task.trim().to_string();
        if inst.is_empty() {
          continue;
        }
        if let Some(w) = match_worker(&item.member, workers, commander_key, true) {
          if !seen_keys.contains(&w.key) {
            seen_keys.push(w.key.clone());
            tasks.push(CommanderDispatch {
              target_member: w.key.clone(),
              target_slot: w.slot.clone(),
              target_alias: w.alias.clone(),
              target_display_tag: w.display_tag.clone(),
              instruction: inst,
            });
            if tasks.len() >= MAX_DISPATCHES_PER_ROUND {
              break;
            }
          }
        }
      }
      if !tasks.is_empty() {
        let summary = env
          .summary
          .as_deref()
          .map(str::trim)
          .filter(|s| !s.is_empty())
          .unwrap_or(lead_text)
          .to_string();
        return filter_blocked_dispatches(summary, tasks);
      }
    }
  }

  // Strategy 2: Inline slot / collaborator / alias directives (including markdown & multi-line continuation)
  let mut summary_lines: Vec<String> = Vec::new();
  let mut active_directive_open = false;
  let mut in_code_fence = false;

  for line in trimmed.lines() {
    let l = line.trim();
    if l.starts_with("```") {
      in_code_fence = !in_code_fence;
      active_directive_open = false;
      summary_lines.push(l.to_string());
      continue;
    }
    if in_code_fence {
      summary_lines.push(line.to_string());
      continue;
    }
    if l.is_empty() {
      active_directive_open = false;
      continue;
    }

    if let Some((w, body)) = parse_directive_line(l, workers, commander_key) {
      active_directive_open = false;
      if !seen_keys.contains(&w.key) && tasks.len() < MAX_DISPATCHES_PER_ROUND {
        seen_keys.push(w.key.clone());
        tasks.push(CommanderDispatch {
          target_member: w.key.clone(),
          target_slot: w.slot.clone(),
          target_alias: w.alias.clone(),
          target_display_tag: w.display_tag.clone(),
          instruction: body,
        });
        active_directive_open = true;
      }
      continue;
    }

    if active_directive_open {
      if let Some(last) = tasks.last_mut() {
        if last.instruction.is_empty() {
          last.instruction.push_str(l);
        } else {
          last.instruction.push('\n');
          last.instruction.push_str(l);
        }
        continue;
      }
    }

    summary_lines.push(l.to_string());
  }

  tasks.retain(|t| !t.instruction.trim().is_empty());

  if !tasks.is_empty() {
    return filter_blocked_dispatches(summary_lines.join("\n"), tasks);
  }

  CommanderPlan::FinalAnswer(trimmed.to_string())
}

fn is_word_boundary_char(ch: char) -> bool {
  ch.is_ascii_alphanumeric() || ch == '_'
}

pub fn replace_slot_mentions_for_display(reply: &str, workers: &[CommanderWorker]) -> String {
  if reply.is_empty() || workers.is_empty() {
    return reply.to_string();
  }
  let mut ordered: Vec<(&str, String)> = workers
    .iter()
    .filter_map(|w| {
      let slot = w.slot.trim();
      if slot.is_empty() {
        return None;
      }
      let tag = w.display_tag.trim().trim_start_matches('@');
      let label = if !tag.is_empty() {
        tag.to_string()
      } else {
        w.alias.trim().to_string()
      };
      if label.is_empty() {
        return None;
      }
      Some((slot, format!("@{label}")))
    })
    .collect();
  ordered.sort_by(|a, b| b.0.len().cmp(&a.0.len()));

  let mut out = String::with_capacity(reply.len() + 32);
  let mut idx = 0;
  let bytes = reply.as_bytes();
  while idx < bytes.len() {
    let rest = &reply[idx..];
    let mut matched = false;
    if rest.starts_with('@') {
      let prev_ok = reply[..idx]
        .chars()
        .next_back()
        .map(|c| !is_word_boundary_char(c))
        .unwrap_or(true);
      if prev_ok {
        let after_at = &rest[1..];
        for prefix in ["协作者", "Anggota", ""] {
          if let Some(after_prefix) = after_at.strip_prefix(prefix) {
            for (slot, rep) in &ordered {
              if after_prefix.starts_with(slot) {
                let after_slot = &after_prefix[slot.len()..];
                let next_ok = after_slot
                  .chars()
                  .next()
                  .map(|c| !is_word_boundary_char(c))
                  .unwrap_or(true);
                if next_ok {
                  out.push_str(rep);
                  idx += 1 + prefix.len() + slot.len();
                  matched = true;
                  break;
                }
              }
            }
          }
          if matched {
            break;
          }
        }
      }
    } else if let Some(after_prefix) = rest.strip_prefix("协作者").or_else(|| rest.strip_prefix("Anggota")) {
      for (slot, rep) in &ordered {
        if after_prefix.starts_with(slot) {
          let after_slot = &after_prefix[slot.len()..];
          let next_ok = after_slot
            .chars()
            .next()
            .map(|c| !is_word_boundary_char(c))
            .unwrap_or(true);
          if next_ok {
            out.push_str(rep);
            idx += rest.len() - after_prefix.len() + slot.len();
            matched = true;
            break;
          }
        }
      }
    }

    if !matched {
      if let Some(ch) = rest.chars().next() {
        out.push(ch);
        idx += ch.len_utf8();
      } else {
        break;
      }
    }
  }
  out
}

#[cfg(test)]
mod tests {
  use super::*;
  use crate::providers::ProviderId;

  fn mk(pid: ProviderId, id: &str) -> AccountKey {
    AccountKey {
      provider_id: pid,
      uuid: format!("00000000-0000-4000-8000-00000000000{id}"),
    }
  }

  fn cw(key: AccountKey, slot: &str, alias: &str, provider_short: &str, role: Option<&str>) -> CommanderWorker {
    CommanderWorker {
      key,
      slot: slot.to_string(),
      alias: alias.to_string(),
      provider_short: provider_short.to_string(),
      display_tag: alias.to_string(),
      role: role.map(ToString::to_string),
    }
  }

  fn cwd(
    key: AccountKey,
    slot: &str,
    alias: &str,
    provider_short: &str,
    display_tag: &str,
    role: Option<&str>,
  ) -> CommanderWorker {
    CommanderWorker {
      key,
      slot: slot.to_string(),
      alias: alias.to_string(),
      provider_short: provider_short.to_string(),
      display_tag: display_tag.to_string(),
      role: role.map(ToString::to_string),
    }
  }

  #[test]
  fn parse_json_dispatch_block_extracts_tasks_dedups_and_excludes_commander() {
    let cmd = mk(ProviderId::muse(), "1");
    let w1 = mk(ProviderId::hark(), "2");
    let w2 = mk(ProviderId::cue(), "3#role_code");
    let workers = vec![
      cw(w1.clone(), "A", "Hark调研", "Hark", None),
      cw(w2.clone(), "B", "代码助手·Cue1", "Cue", None),
    ];

    let reply = r#"我将把任务拆分为两块并行推进。
```dispatch
{
  "tasks": [
    {"member": "@Muse主帅", "task": "不该派给自己"},
    {"member": "Hark调研", "task": "调研竞品价格"},
    {"member": "@代码助手·Cue1", "task": "编写解析脚本"},
    {"member": "Hark调研", "task": "重复派单应被忽略"}
  ]
}
```"#;

    let CommanderPlan::Dispatch { summary, tasks } = parse_commander_plan(reply, &workers, &cmd) else {
      panic!("expected dispatch");
    };
    assert_eq!(summary, "我将把任务拆分为两块并行推进。");
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks[0].target_member, w1);
    assert_eq!(tasks[0].target_slot, "A");
    assert_eq!(tasks[0].instruction, "调研竞品价格");
    assert_eq!(tasks[1].target_member, w2);
    assert_eq!(tasks[1].target_slot, "B");
    assert_eq!(tasks[1].instruction, "编写解析脚本");
  }

  #[test]
  fn parse_inline_at_lines_fallback_works() {
    let cmd = mk(ProviderId::muse(), "1");
    let w1 = mk(ProviderId::hark(), "2");
    let w2 = mk(ProviderId::dot(), "3");
    let workers = vec![
      cw(w1.clone(), "A", "检索员", "Hark", None),
      cw(w2.clone(), "B", "翻译官", "Dot", None),
    ];

    let reply = "分工如下：\n- @检索员：整理 2026 Q4 关键数据\n@翻译官: 把摘要译成地道英文";
    let CommanderPlan::Dispatch { summary, tasks } = parse_commander_plan(reply, &workers, &cmd) else {
      panic!("expected inline dispatch");
    };
    assert_eq!(summary, "分工如下：");
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks[0].target_member, w1);
    assert_eq!(tasks[0].instruction, "整理 2026 Q4 关键数据");
    assert_eq!(tasks[1].target_member, w2);
    assert_eq!(tasks[1].instruction, "把摘要译成地道英文");
  }

  #[test]
  fn parse_slot_directives_disambiguates_same_alias_workers_and_multiline_bullets() {
    let cmd = mk(ProviderId::cue(), "1");
    let w_muse = mk(ProviderId::muse(), "2");
    let w_hark = mk(ProviderId::hark(), "3");
    let workers = vec![
      cw(w_muse.clone(), "A", "brave.heart.jie@gmail.com", "Muse", Some("框架搭建")),
      cw(w_hark.clone(), "B", "brave.heart.jie@gmail.com", "Hark", Some("资料检索")),
    ];

    let reply = r#"拆解思路：先把框架搭出来，同时补充资料。

1. **@A（Muse）**：
- 搭建 Rust CLI 骨架
- 设计目录结构
- **协作者B**：搜集主流 Rust 学习路径与踩坑点

请按分工推进。"#;

    let CommanderPlan::Dispatch { summary, tasks } = parse_commander_plan(reply, &workers, &cmd) else {
      panic!("expected slot dispatch");
    };
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks[0].target_member, w_muse);
    assert_eq!(tasks[0].target_slot, "A");
    assert_eq!(tasks[0].instruction, "- 搭建 Rust CLI 骨架\n- 设计目录结构");
    assert_eq!(tasks[1].target_member, w_hark);
    assert_eq!(tasks[1].target_slot, "B");
    assert_eq!(tasks[1].instruction, "搜集主流 Rust 学习路径与踩坑点");
    assert_eq!(summary, "拆解思路：先把框架搭出来，同时补充资料。\n请按分工推进。");
  }

  #[test]
  fn hark_commander_prompt_avoids_wrapper_jargon_and_emails() {
    let w1 = mk(ProviderId::muse(), "2");
    let w2 = mk(ProviderId::cue(), "3");
    let workers = vec![
      cw(w1, "A", "brave.heart.jie@gmail.com", "Muse", Some("结构设计")),
      cw(w2, "B", "ldjx.tc@gmail.com", "Cue", None),
    ];

    let prompt = build_commander_system_instruction(1, 2, "帮我做一份Rust学习计划", &workers, true);
    assert!(!prompt.contains("群聊"));
    assert!(!prompt.contains("指挥官"));
    assert!(!prompt.contains("派单"));
    assert!(!prompt.contains("调度"));
    assert!(!prompt.contains("dispatch"));
    assert!(!prompt.contains("@gmail.com"));
    assert!(!prompt.contains("Muse"));
    assert!(!prompt.contains("Cue"));
    assert!(prompt.contains("AnggotaA (keahlian: 结构设计)"));
    assert!(prompt.contains("AnggotaB"));
    assert!(prompt.contains("@A:"));
    assert!(prompt.contains("帮我做一份Rust学习计划"));
  }

  #[test]
  fn plain_reply_with_bare_letter_colon_returns_final_answer() {
    let cmd = mk(ProviderId::muse(), "1");
    let w1 = mk(ProviderId::hark(), "2");
    let workers = vec![cw(w1, "A", "执行者", "Hark", None)];
    let reply = "综合各方意见：\nA: 方案一更稳妥\n建议选方案一。";
    assert_eq!(
      parse_commander_plan(reply, &workers, &cmd),
      CommanderPlan::FinalAnswer(reply.to_string())
    );
  }

  #[test]
  fn non_hark_commander_prompt_uses_display_tags_instead_of_slot_letters() {
    let w1 = mk(ProviderId::muse(), "2");
    let w2 = mk(ProviderId::hark(), "3");
    let workers = vec![
      cwd(
        w1,
        "A",
        "brave.heart.jie@gmail.com",
        "Muse",
        "brave.heart.jie@gmail.com(Muse)",
        Some("架构设计"),
      ),
      cwd(w2, "B", "小张", "Hark", "小张", None),
    ];

    let prompt = build_commander_system_instruction(1, 2, "设计后端", &workers, false);
    assert!(prompt.contains("@brave.heart.jie@gmail.com(Muse)"));
    assert!(prompt.contains("@小张"));
    assert!(!prompt.contains("@A:"));
    assert!(!prompt.contains("@B:"));
  }

  #[test]
  fn parse_commander_plan_matches_disambiguated_display_tags_and_fullwidth_parens() {
    let cmd = mk(ProviderId::cue(), "1");
    let w1 = mk(ProviderId::muse(), "aa1122");
    let w2 = mk(ProviderId::muse(), "bb3344");
    let w3 = mk(ProviderId::hark(), "cc5566");
    let workers = vec![
      cwd(
        w1.clone(),
        "A",
        "brave.heart.jie@gmail.com",
        "Muse",
        "brave.heart.jie@gmail.com(Muse#000000)",
        None,
      ),
      cwd(
        w2.clone(),
        "B",
        "brave.heart.jie@gmail.com",
        "Muse",
        "brave.heart.jie@gmail.com(Muse#000000-2)",
        None,
      ),
      cwd(w3.clone(), "C", "我的研究号", "Hark", "我的研究号(Hark)", None),
    ];

    let reply = "拆解如下：\n@brave.heart.jie@gmail.com(Muse#000000): 写主模块\n- **@我的研究号（Hark）**：查资料";
    let CommanderPlan::Dispatch { tasks, .. } = parse_commander_plan(reply, &workers, &cmd) else {
      panic!("expected dispatch");
    };
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks[0].target_member, w1);
    assert_eq!(tasks[0].target_display_tag, "brave.heart.jie@gmail.com(Muse#000000)");
    assert_eq!(tasks[0].instruction, "写主模块");
    assert_eq!(tasks[1].target_member, w3);
    assert_eq!(tasks[1].target_display_tag, "我的研究号(Hark)");
    assert_eq!(tasks[1].instruction, "查资料");
  }

  #[test]
  fn replace_slot_mentions_rewrites_hark_slots_safely() {
    let w1 = mk(ProviderId::muse(), "2");
    let w2 = mk(ProviderId::cue(), "3");
    let workers = vec![
      cwd(w1, "A", "brave.heart.jie@gmail.com", "Muse", "brave.heart.jie@gmail.com(Muse)", None),
      cwd(w2, "B", "小李", "Cue", "小李", None),
    ];

    let raw = "安排如下：\n@A: 负责框架\n@协作者B：负责文档\n请协作者A注意保留 @API 和 user@A.com 原样。";
    let out = replace_slot_mentions_for_display(raw, &workers);
    assert_eq!(
      out,
      "安排如下：\n@brave.heart.jie@gmail.com(Muse): 负责框架\n@小李：负责文档\n请@brave.heart.jie@gmail.com(Muse)注意保留 @API 和 user@A.com 原样。"
    );
  }

  #[test]
  fn commander_prompt_berbahasa_indonesia_dan_menyebut_mandor() {
    let w1 = mk(ProviderId::muse(), "2");
    let w2 = mk(ProviderId::dot(), "3");
    let workers = vec![
      cwd(w1, "A", "wangsityt", "Muse", "wangsityt", Some("peneliti")),
      cwd(w2, "B", "DeepSeek", "API", "DeepSeek", None),
    ];
    let prompt = build_commander_system_instruction(1, 2, "riset judul episode VS", &workers, false);
    assert!(prompt.contains("MANDOR"));
    assert!(prompt.contains("@wangsityt (peran: peneliti)"));
    assert!(prompt.contains("Bahasa Indonesia"));
    assert!(!prompt.contains("协作者"));
    let worker = build_worker_task_instruction("MuseUtama", "tujuan", "subtugas", false);
    assert!(worker.contains("Mandor kantor (@MuseUtama)"));
    let synth = build_commander_synthesis_instruction(
      1,
      1,
      "tujuan",
      &[("A".to_string(), "wangsityt".to_string(), Ok("hasil".to_string()))],
      false,
    );
    assert!(synth.contains("Laporan @wangsityt"));
    assert!(synth.contains("jawaban akhir"));
  }

  #[test]
  fn install_skill_instruction_jujur_tanpa_rahasia() {
    let txt = build_install_skill_instruction("yt-viral", "riset outlier", true);
    assert!(txt.contains("TERPASANG atau GAGAL"));
    assert!(txt.contains("tidak membawa kredensial"));
    assert!(txt.contains("terlampir"));
  }

  #[test]
  fn anggota_pasti_gagal_di_hp_terklasifikasi() {
    // CLI lokal dan WebView murni pasti gagal di HP.
    assert!(mobile_dispatch_block_reason(&ProviderId::cli())
      .is_some_and(|r| r.contains("CLI lokal")));
    for raw in ["instinct", "grok", "custom-gemini1"] {
      let pid = ProviderId::parse(raw).expect("provider valid");
      assert!(
        mobile_dispatch_block_reason(&pid).is_some_and(|r| r.contains("WebView murni")),
        "{raw} harus terblokir di HP"
      );
    }
    // API dan anggota berprotokol tidak diblokir klasifikasi ini.
    for pid in [
      ProviderId::api(),
      ProviderId::muse(),
      ProviderId::dot(),
      ProviderId::hark(),
      ProviderId::cue(),
      ProviderId::xiaodou(),
    ] {
      assert!(mobile_dispatch_block_reason(&pid).is_none());
    }
  }
}
