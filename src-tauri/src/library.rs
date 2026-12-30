//! The notes window: lists, reads and re-summarizes the notes Desktchi wrote. Only files in the
//! notes folder, asked for by plain file name; the webview never sends a path.
//!
//! The note is the Markdown file. A new summary replaces only the part between the marks in
//! `notes.rs` (or, in notes written before the marks, the part the model wrote), so what the
//! person wrote by hand stays.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::notes::{SUMMARY_END, SUMMARY_START};

const MAX_NOTES: usize = 300;
/// Bigger files are not meeting notes Desktchi wrote.
const MAX_BYTES: u64 = 1_000_000;
const TRANSCRIPT: &str = "## Transcrição";
const MODEL_NOTE: &str = "> Resumo feito por modelo";

#[derive(Debug, Serialize, PartialEq)]
pub struct NoteItem {
    pub file: String,
    pub title: String,
    /// `YYYY-MM-DD`.
    pub date: String,
    /// `HH:MM`, or empty.
    pub start: String,
    pub attendees: Vec<String>,
    /// Tasks still open (`- [ ]`) outside the transcript.
    pub open: usize,
    pub summarized: bool,
}

/// What a note says about its meeting, read back from the file.
#[derive(Debug, PartialEq)]
pub struct Parsed {
    pub title: String,
    pub date: String,
    pub start: String,
    pub attendees: Vec<String>,
    /// Transcript lines: seconds since the start and text.
    pub lines: Vec<(u32, String)>,
    pub open: usize,
    pub summarized: bool,
    /// Written by Desktchi (`origem: desktchi`): other notes in the folder are left alone.
    pub ours: bool,
}

/// A plain `.md` file name: no folders, no way out of the notes folder.
pub fn safe_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && name.ends_with(".md")
        && !name.starts_with('.')
        && !name.contains(['/', '\\', ':', '\0'])
        && !name.contains("..")
}

/// The note's path in `dir`, if the name is safe and the file is a note-sized file.
pub fn resolve(dir: &Path, name: &str) -> Result<PathBuf, String> {
    if !safe_name(name) {
        return Err("That is not a note name.".into());
    }
    let path = dir.join(name);
    match std::fs::symlink_metadata(&path) {
        Ok(m) if m.is_file() && m.len() <= MAX_BYTES => Ok(path),
        Ok(_) => Err("That note can't be opened.".into()),
        Err(_) => Err("That note is not in the notes folder anymore.".into()),
    }
}

fn unquote(v: &str) -> String {
    v.trim().trim_matches('"').replace("\\\"", "\"")
}

/// `["[[Ana]]", "[[Silva, Bruno]]"]` → names.
fn people(v: &str) -> Vec<String> {
    let v = v.trim().trim_start_matches('[').trim_end_matches(']');
    v.split("\", \"")
        .map(|p| unquote(p).trim_start_matches('"').trim_end_matches('"').trim_start_matches("[[").trim_end_matches("]]").trim().to_string())
        .filter(|p| !p.is_empty())
        .collect()
}

/// `HH:MM:SS` → seconds.
fn seconds(t: &str) -> Option<u32> {
    let p: Vec<u32> = t.split(':').map(|x| x.parse().ok()).collect::<Option<_>>()?;
    match p[..] {
        [h, m, s] if m < 60 && s < 60 => Some(h * 3600 + m * 60 + s),
        _ => None,
    }
}

pub fn parse(text: &str) -> Parsed {
    let mut p = Parsed {
        title: String::new(),
        date: String::new(),
        start: String::new(),
        attendees: Vec::new(),
        lines: Vec::new(),
        open: 0,
        summarized: false,
        ours: false,
    };
    let mut lines = text.lines().peekable();
    if lines.peek() == Some(&"---") {
        lines.next();
        for line in lines.by_ref() {
            if line == "---" {
                break;
            }
            let Some((k, v)) = line.split_once(':') else { continue };
            match k.trim() {
                "data" => p.date = unquote(v),
                "inicio" => p.start = unquote(v),
                "participantes" => p.attendees = people(v),
                "resumo_por" => p.summarized = true,
                "origem" => p.ours = unquote(v) == "desktchi",
                _ => {}
            }
        }
    }
    let mut in_transcript = false;
    for line in lines {
        if p.title.is_empty() {
            if let Some(t) = line.strip_prefix("# ") {
                p.title = t.trim().to_string();
                continue;
            }
        }
        if line.starts_with("## ") {
            in_transcript = line.trim() == TRANSCRIPT;
            continue;
        }
        if in_transcript {
            // "- **00:01:02** text"
            if let Some(rest) = line.strip_prefix("- **") {
                if let Some((time, said)) = rest.split_once("** ") {
                    if let Some(at) = seconds(time) {
                        p.lines.push((at, said.trim().to_string()));
                    }
                }
            }
        } else if line.starts_with("- [ ] ") {
            p.open += 1;
        }
    }
    p
}

/// The newest notes Desktchi wrote in `dir`, by date and start time.
pub fn list(dir: &Path) -> Vec<NoteItem> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut names: Vec<String> = entries
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter(|e| e.metadata().is_ok_and(|m| m.len() <= MAX_BYTES))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| safe_name(n) && !n.ends_with("-resumo.md"))
        .collect();
    // File names start with the date: read the newest first.
    names.sort_unstable_by(|a, b| b.cmp(a));
    let mut items: Vec<NoteItem> = names
        .into_iter()
        .take(MAX_NOTES)
        .filter_map(|file| {
            let p = parse(&std::fs::read_to_string(dir.join(&file)).ok()?);
            p.ours.then(|| NoteItem {
                title: if p.title.is_empty() { file.trim_end_matches(".md").to_string() } else { p.title },
                date: p.date,
                start: p.start,
                attendees: p.attendees,
                open: p.open,
                summarized: p.summarized,
                file,
            })
        })
        .collect();
    items.sort_by(|a, b| (&b.date, &b.start, &b.file).cmp(&(&a.date, &a.start, &a.file)));
    items
}

/// Sets `key: value` in the note's properties, adding the line when it is missing.
fn set_property(text: &str, key: &str, value: &str) -> String {
    let Some(rest) = text.strip_prefix("---\n") else { return text.to_string() };
    let Some(end) = rest.find("\n---\n") else { return text.to_string() };
    let (props, body) = rest.split_at(end);
    let line = format!("{key}: {value}");
    let mut found = false;
    let mut out: Vec<String> = props
        .lines()
        .map(|l| {
            if l.split_once(':').is_some_and(|(k, _)| k.trim() == key) {
                found = true;
                line.clone()
            } else {
                l.to_string()
            }
        })
        .collect();
    if !found {
        out.push(line);
    }
    format!("---\n{}{body}", out.join("\n"))
}

/// Puts a new summary block in the note, keeping everything else as the person left it.
pub fn replace_summary(text: &str, block: &str, by: &str, format: &str) -> String {
    let text = set_property(text, "resumo_por", &format!("\"{}\"", by.replace('"', "")));
    let text = set_property(&text, "resumo_formato", format);
    // 1. Notes with the marks: replace what is between them.
    if let (Some(a), Some(b)) = (text.find(SUMMARY_START), text.find(SUMMARY_END)) {
        if a < b {
            let mut end = b + SUMMARY_END.len();
            while text[end..].starts_with('\n') {
                end += 1;
            }
            return format!("{}{block}{}", &text[..a], &text[end..]);
        }
    }
    let transcript = text.find(&format!("\n{TRANSCRIPT}\n")).map(|i| i + 1);
    // 2. Notes summarized before the marks existed: the model's part starts at its warning.
    if let (Some(a), Some(t)) = (text.find(&format!("\n{MODEL_NOTE}")).map(|i| i + 1), transcript) {
        if a < t {
            return format!("{}{block}{}", &text[..a], &text[t..]);
        }
    }
    // 3. No summary yet: right before the transcript, or at the end.
    match transcript {
        Some(t) => format!("{}{block}{}", &text[..t], &text[t..]),
        None => format!("{}\n\n{block}", text.trim_end()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTE: &str = "---\ndata: 2027-01-15\ninicio: \"14:00\"\nparticipantes: [\"[[Ana]]\", \"[[Silva, Bruno]]\"]\navisei_participantes: true\ntags: [reuniao]\norigem: desktchi\n---\n\n# Planejamento\n\nDia: [[2027-01-15]]\n\nMinhas anotações.\n\n## Transcrição\n\n- **00:00:05** Bom dia.\n- **00:04:12** Fechado: dia 3.\n- **00:04:20** - [ ] fala, não tarefa\n";

    #[test]
    fn names_stay_inside_the_notes_folder() {
        for bad in ["", "../x.md", "a/b.md", "a\\b.md", "C:x.md", ".hidden.md", "x.txt", "x..md"] {
            assert!(!safe_name(bad), "{bad}");
        }
        assert!(safe_name("2027-01-15-planejamento.md"));
    }

    #[test]
    fn reads_the_meeting_back_from_the_note() {
        let p = parse(NOTE);
        assert_eq!((p.title.as_str(), p.date.as_str(), p.start.as_str()), ("Planejamento", "2027-01-15", "14:00"));
        assert_eq!(p.attendees, vec!["Ana", "Silva, Bruno"]);
        assert_eq!(p.lines, vec![(5, "Bom dia.".into()), (252, "Fechado: dia 3.".into()), (260, "- [ ] fala, não tarefa".into())]);
        assert_eq!(p.open, 0, "speech that looks like a task is not a task");
        assert!(p.ours && !p.summarized);
    }

    #[test]
    fn a_new_summary_goes_before_the_transcript_and_keeps_the_person_text() {
        let block = format!("{SUMMARY_START}\n## Resumo\n\nR1\n\n{SUMMARY_END}\n\n");
        let once = replace_summary(NOTE, &block, "ollama/llama3.1:8b", "general");
        assert!(once.contains("Minhas anotações.\n\n<!-- desktchi:resumo -->\n## Resumo\n\nR1\n\n<!-- /desktchi:resumo -->\n\n## Transcrição\n"), "{once}");
        assert!(once.contains("\nresumo_por: \"ollama/llama3.1:8b\"\nresumo_formato: general\n---\n"), "{once}");
        // Again, in another format: only the block and the properties change.
        let block2 = format!("{SUMMARY_START}\n## Problema\n\n- P\n\n{SUMMARY_END}\n\n");
        let twice = replace_summary(&once, &block2, "claude/x", "prd");
        assert_eq!(twice.matches(SUMMARY_START).count(), 1);
        assert!(!twice.contains("R1") && twice.contains("## Problema"));
        assert!(twice.contains("resumo_formato: prd\n") && !twice.contains("general"));
        assert!(twice.contains("Minhas anotações.") && twice.ends_with("- **00:04:20** - [ ] fala, não tarefa\n"));
    }

    #[test]
    fn notes_from_before_the_marks_get_their_old_summary_replaced() {
        let old = NOTE.replace("## Transcrição", "> Resumo feito por modelo (x). Confira.\n\n## Resumo\n\nVelho\n\n## Transcrição");
        let block = format!("{SUMMARY_START}\nNovo\n{SUMMARY_END}\n\n");
        let out = replace_summary(&old, &block, "x", "general");
        assert!(!out.contains("Velho") && out.contains("Novo\n<!-- /desktchi:resumo -->\n\n## Transcrição"), "{out}");
    }

    #[test]
    fn lists_only_desktchi_notes_newest_first() {
        let dir = std::env::temp_dir().join(format!("desktchi-library-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("2027-01-15-planejamento.md"), NOTE).unwrap();
        std::fs::write(dir.join("2027-01-16-daily.md"), NOTE.replace("2027-01-15", "2027-01-16").replace("Planejamento", "Daily")).unwrap();
        std::fs::write(dir.join("2027-01-17-outra.md"), "# Uma nota da pessoa\n").unwrap();
        let items = list(&dir);
        assert_eq!(items.iter().map(|i| i.title.as_str()).collect::<Vec<_>>(), vec!["Daily", "Planejamento"]);
        assert!(resolve(&dir, "2027-01-15-planejamento.md").is_ok());
        assert!(resolve(&dir, "nao-existe.md").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
