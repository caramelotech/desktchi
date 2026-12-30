//! What the pet needs from the meeting notes to help during the day: each note's title, date
//! and the tasks still open (`- [ ]`). Read-only, from the notes folder only.
//!
//! The person can edit the notes, so their text is untrusted: the webview shows it with
//! `textContent`, and here lines are only matched, never interpreted.

use std::path::Path;

use serde::Serialize;

/// Notes read per call, newest first by file name (they start with the date).
const MAX_NOTES: usize = 200;
/// Bigger files are not meeting notes Desktchi wrote.
const MAX_BYTES: u64 = 1_000_000;

#[derive(Debug, Serialize, PartialEq)]
pub struct NoteDigest {
    pub title: String,
    /// `YYYY-MM-DD`.
    pub date: String,
    pub open: Vec<OpenTask>,
    /// All tasks, open or done, for the end-of-day count.
    pub tasks: usize,
    /// Items under "## Decisões".
    pub decisions: usize,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct OpenTask {
    pub text: String,
    /// Empty when the task has no `([[owner]])`.
    pub owner: String,
}

fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10 && b[4] == b'-' && b[7] == b'-' && s.chars().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// Reads one note. `file_name` gives the date when the properties don't.
pub fn parse(file_name: &str, text: &str) -> Option<NoteDigest> {
    let mut date = String::new();
    let mut title = String::new();
    let mut open = Vec::new();
    let mut tasks = 0;
    let mut decisions = 0;
    let mut section = "";
    let mut lines = text.lines().peekable();
    if lines.peek() == Some(&"---") {
        lines.next();
        for line in lines.by_ref() {
            if line == "---" {
                break;
            }
            if let Some(v) = line.strip_prefix("data:") {
                let v = v.trim().trim_matches('"');
                if is_date(v) {
                    date = v.to_string();
                }
            }
        }
    }
    for line in lines {
        if title.is_empty() {
            if let Some(t) = line.strip_prefix("# ") {
                title = t.trim().to_string();
                continue;
            }
        }
        if let Some(h) = line.strip_prefix("## ") {
            section = h.trim();
            continue;
        }
        if let Some(task) = line.strip_prefix("- [ ] ") {
            open.push(task_line(task));
            tasks += 1;
        } else if line.starts_with("- [x] ") || line.starts_with("- [X] ") {
            tasks += 1;
        } else if section == "Decisões" && line.starts_with("- ") {
            decisions += 1;
        }
    }
    if date.is_empty() {
        date = file_name.get(..10).filter(|d| is_date(d))?.to_string();
    }
    (!title.is_empty()).then_some(NoteDigest { title, date, open, tasks, decisions })
}

/// "preparar o roteiro ([[Carlos]])" → text and owner.
fn task_line(task: &str) -> OpenTask {
    let task = task.trim();
    if let Some(rest) = task.strip_suffix("]])") {
        if let Some(i) = rest.rfind(" ([[") {
            return OpenTask { text: rest[..i].trim().to_string(), owner: rest[i + 4..].trim().to_string() };
        }
    }
    OpenTask { text: task.to_string(), owner: String::new() }
}

/// The newest notes in `dir`. Files that can't be read are skipped.
pub fn read_dir(dir: &Path) -> Vec<NoteDigest> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut files: Vec<_> = entries
        .filter_map(Result::ok)
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
        .filter(|e| e.metadata().is_ok_and(|m| m.len() <= MAX_BYTES))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        // Summaries written next to an edited note are copies: skip them.
        .filter(|n| n.ends_with(".md") && !n.ends_with("-resumo.md"))
        .collect();
    files.sort_unstable_by(|a, b| b.cmp(a));
    files
        .into_iter()
        .take(MAX_NOTES)
        .filter_map(|name| parse(&name, &std::fs::read_to_string(dir.join(&name)).ok()?))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOTE: &str = "---\ndata: 2026-12-22\ninicio: \"10:00\"\n---\n\n# Planejamento\n\nDia: [[2026-12-22]]\n\n## Decisões\n\n- Migrar no sábado\n- Outbox\n\n## Tarefas\n\n- [ ] preparar o roteiro ([[Carlos]])\n- [x] desenhar a tabela ([[Ana]])\n- [ ] avisar o cliente\n\n## Transcrição\n\n- **00:00:05** - [ ] isto é fala, não tarefa\n";

    #[test]
    fn reads_title_date_and_open_tasks() {
        let d = parse("x.md", NOTE).unwrap();
        assert_eq!(d.title, "Planejamento");
        assert_eq!(d.date, "2026-12-22");
        assert_eq!((d.tasks, d.decisions), (3, 2));
        assert_eq!(
            d.open,
            vec![
                OpenTask { text: "preparar o roteiro".into(), owner: "Carlos".into() },
                OpenTask { text: "avisar o cliente".into(), owner: String::new() },
            ]
        );
    }

    #[test]
    fn date_falls_back_to_the_file_name() {
        let d = parse("2026-12-01-daily.md", "# Daily\n").unwrap();
        assert_eq!(d.date, "2026-12-01");
        assert!(parse("daily.md", "# Daily\n").is_none());
        assert!(parse("2026-12-01-x.md", "no title").is_none());
    }

    #[test]
    fn reads_the_newest_notes_of_a_folder() {
        let dir = std::env::temp_dir().join(format!("desktchi-digest-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("2026-12-01-a.md"), "# A\n").unwrap();
        std::fs::write(dir.join("2026-12-02-b.md"), "# B\n- [ ] x\n").unwrap();
        std::fs::write(dir.join("2026-12-02-b-resumo.md"), "# B copy\n").unwrap();
        std::fs::write(dir.join("2026-12-02-b.excalidraw"), "{}").unwrap();
        let notes = read_dir(&dir);
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(notes.iter().map(|n| n.title.as_str()).collect::<Vec<_>>(), ["B", "A"]);
        assert!(read_dir(Path::new("/nonexistent/desktchi")).is_empty());
    }
}
