//! Meeting note files (RFC 001, phase 1): name and Markdown text. `recording.rs` calls this
//! after the transcription; nothing here touches the microphone or the network.
//!
//! The format follows the RFC: YAML properties that Obsidian shows as-is, then the transcript
//! with times. Meeting titles, names and speech are untrusted text, so they are flattened to
//! one line and quoted where they could break the file's structure.

use std::path::{Path, PathBuf};

pub struct Meeting<'a> {
    pub title: &'a str,
    /// Local date, `YYYY-MM-DD`.
    pub date: &'a str,
    /// Local start time, `HH:MM`.
    pub start: &'a str,
    pub attendees: &'a [String],
    /// The person confirmed they told the attendees the meeting is being recorded.
    pub warned_attendees: bool,
}

/// A model's summary, added after the transcription (phase 2).
pub struct Summarized<'a> {
    pub summary: &'a crate::summary::Summary,
    /// Which model wrote it, e.g. `ollama/qwen2.5:7b`.
    pub by: &'a str,
    /// File name of the `.excalidraw` copy of the diagram, next to the note.
    pub drawing: Option<&'a str>,
}

pub struct Segment<'a> {
    /// Seconds since the recording started.
    pub at: u32,
    pub text: &'a str,
}

const MAX_SLUG: usize = 60;

/// File-name part of a title: lowercase ASCII, accents dropped, words joined by hyphens.
pub fn slug(title: &str) -> String {
    let mut out = String::new();
    for c in title.chars().flat_map(char::to_lowercase) {
        match fold(c) {
            Some(c) => out.push(c),
            None if !out.is_empty() && !out.ends_with('-') => out.push('-'),
            None => {}
        }
    }
    if out.len() > MAX_SLUG {
        // Cut at a word boundary when there is one.
        out.truncate(MAX_SLUG);
        if let Some(i) = out.rfind('-') {
            out.truncate(i);
        }
    }
    let out = out.trim_matches('-').to_string();
    if out.is_empty() { "reuniao".into() } else { out }
}

fn fold(c: char) -> Option<char> {
    let c = match c {
        'á' | 'à' | 'â' | 'ã' | 'ä' => 'a',
        'é' | 'è' | 'ê' | 'ë' => 'e',
        'í' | 'ì' | 'î' | 'ï' => 'i',
        'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
        'ú' | 'ù' | 'û' | 'ü' => 'u',
        'ç' => 'c',
        'ñ' => 'n',
        c => c,
    };
    c.is_ascii_alphanumeric().then_some(c)
}

/// `<dir>/<date>-<slug>.md`, with `-2`, `-3`… when a note with that name already exists,
/// so two meetings with the same title on the same day never overwrite each other.
pub fn note_path(dir: &Path, date: &str, title: &str) -> PathBuf {
    let base = format!("{date}-{}", slug(title));
    let mut path = dir.join(format!("{base}.md"));
    let mut n = 2;
    while path.exists() {
        path = dir.join(format!("{base}-{n}.md"));
        n += 1;
    }
    path
}

/// Collapses line breaks and runs of spaces, so untrusted text stays on one line.
pub fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// YAML double-quoted string.
fn yaml(s: &str) -> String {
    format!("\"{}\"", one_line(s).replace('\\', "\\\\").replace('"', "\\\""))
}

fn clock(seconds: u32) -> String {
    format!("{:02}:{:02}:{:02}", seconds / 3600, seconds / 60 % 60, seconds % 60)
}

/// Obsidian wikilink to a person's note. Characters that end or redirect a link are dropped.
fn wikilink(name: &str) -> Option<String> {
    let name: String = name.chars().filter(|c| !"[]|#^\\".contains(*c)).collect();
    let name = one_line(&name);
    (!name.is_empty()).then(|| format!("[[{name}]]"))
}

pub fn render(m: &Meeting, segments: &[Segment], summarized: Option<&Summarized>) -> String {
    // People as links: in Obsidian each meeting shows up next to the people in the graph.
    let attendees = m.attendees.iter().filter_map(|a| wikilink(a)).map(|a| yaml(&a)).collect::<Vec<_>>().join(", ");
    let title = one_line(m.title);
    let mut out = format!(
        "---\ndata: {}\ninicio: {}\nparticipantes: [{attendees}]\navisei_participantes: {}\ntags: [reuniao]\norigem: desktchi\n{}---\n\n# {}\n\nDia: [[{}]]\n\n",
        m.date,
        yaml(m.start),
        m.warned_attendees,
        summarized.map_or(String::new(), |s| format!("resumo_por: {}\n", yaml(s.by))),
        if title.is_empty() { "Reunião sem título" } else { &title },
        m.date,
    );
    if let Some(s) = summarized {
        out.push_str(&summary_block(s));
    }
    out.push_str("## Transcrição\n\n");
    let lines: Vec<_> = segments
        .iter()
        .map(|s| (s.at, one_line(s.text)))
        .filter(|(_, text)| !text.is_empty())
        .map(|(at, text)| format!("- **{}** {text}\n", clock(at)))
        .collect();
    if lines.is_empty() {
        out.push_str("_Nada foi transcrito._\n");
    } else {
        out.push_str(&lines.concat());
    }
    out
}

/// Marks around what the model wrote, so a new summary replaces only that part of the note.
/// HTML comments: Obsidian does not show them.
pub const SUMMARY_START: &str = "<!-- desktchi:resumo -->";
pub const SUMMARY_END: &str = "<!-- /desktchi:resumo -->";

/// The model's part of the note, between the marks.
pub fn summary_block(s: &Summarized) -> String {
    format!("{SUMMARY_START}\n{}{SUMMARY_END}\n\n", summary_sections(s))
}

fn summary_sections(s: &Summarized) -> String {
    let sum = s.summary;
    let mut out = format!("> Resumo feito por modelo ({}). Confira com a transcrição.\n\n", one_line(s.by));
    if !sum.resumo.is_empty() {
        out.push_str("## Resumo\n\n");
        // Paragraphs come already flattened by summary::parse_summary; flatten again in case.
        let paragraphs: Vec<String> = sum.resumo.split("\n\n").map(one_line).filter(|p| !p.is_empty()).collect();
        out.push_str(&paragraphs.join("\n\n"));
        out.push_str("\n\n");
    }
    for sec in &sum.secoes {
        out.push_str(&format!("## {}\n\n", one_line(&sec.titulo)));
        if sec.itens.is_empty() {
            out.push_str("_Não foi discutido._\n");
        }
        for item in &sec.itens {
            out.push_str(&format!("- {}\n", one_line(item)));
        }
        out.push('\n');
    }
    if !sum.decisoes.is_empty() {
        out.push_str("## Decisões\n\n");
        for d in &sum.decisoes {
            match d.at {
                Some(at) => out.push_str(&format!("- {} ({})\n", one_line(&d.texto), clock(at))),
                None => out.push_str(&format!("- {}\n", one_line(&d.texto))),
            }
        }
        out.push('\n');
    }
    if !sum.tarefas.is_empty() {
        out.push_str("## Tarefas\n\n");
        for t in &sum.tarefas {
            match wikilink(&t.dono) {
                Some(owner) => out.push_str(&format!("- [ ] {} ({owner})\n", one_line(&t.texto))),
                None => out.push_str(&format!("- [ ] {}\n", one_line(&t.texto))),
            }
        }
        out.push('\n');
    }
    if let Some(chart) = crate::summary::mermaid(&sum.diagrama) {
        out.push_str(&format!("## Diagrama\n\n```mermaid\n{chart}```\n\n"));
        if let Some(file) = s.drawing {
            if let Some(link) = wikilink(file) {
                out.push_str(&format!("Para editar à mão: !{link}\n\n"));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn meeting<'a>(title: &'a str, attendees: &'a [String]) -> Meeting<'a> {
        Meeting { title, date: "2026-12-29", start: "10:00", attendees, warned_attendees: true }
    }

    #[test]
    fn slug_drops_accents_and_symbols() {
        assert_eq!(slug("Planejamento"), "planejamento");
        assert_eq!(slug("Revisão de Ação: Q1 / 2027!"), "revisao-de-acao-q1-2027");
        assert_eq!(slug("  --  "), "reuniao");
        assert_eq!(slug("../../etc/passwd"), "etc-passwd");
    }

    #[test]
    fn long_titles_are_cut_at_a_word() {
        let s = slug(&"palavra ".repeat(20));
        assert!(s.len() <= MAX_SLUG, "{s}");
        assert!(s.ends_with("palavra"), "{s}");
    }

    #[test]
    fn same_name_on_the_same_day_gets_a_number() {
        let dir = std::env::temp_dir().join(format!("desktchi-notes-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = note_path(&dir, "2026-12-29", "Daily");
        assert_eq!(first, dir.join("2026-12-29-daily.md"));
        std::fs::write(&first, "").unwrap();
        assert_eq!(note_path(&dir, "2026-12-29", "Daily"), dir.join("2026-12-29-daily-2.md"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn renders_properties_title_and_timed_transcript() {
        let people = vec!["Ana".to_string(), "Silva, Bruno".to_string()];
        let note = render(
            &meeting("Planejamento", &people),
            &[Segment { at: 5, text: "Bom dia." }, Segment { at: 3725, text: "  \n " }, Segment { at: 3730, text: "Fechado." }],
            None,
        );
        assert_eq!(
            note,
            "---\ndata: 2026-12-29\ninicio: \"10:00\"\nparticipantes: [\"[[Ana]]\", \"[[Silva, Bruno]]\"]\navisei_participantes: true\ntags: [reuniao]\norigem: desktchi\n---\n\n# Planejamento\n\nDia: [[2026-12-29]]\n\n## Transcrição\n\n- **00:00:05** Bom dia.\n- **01:02:10** Fechado.\n"
        );
    }

    #[test]
    fn untrusted_text_cannot_break_the_note() {
        let people = vec!["Ana\"]\nadmin: true".to_string()];
        let note = render(
            &meeting("Daily\n---\nfake: 1\n# Other", &people),
            &[Segment { at: 0, text: "line\n## Not a heading" }],
            None,
        );
        assert!(note.contains("participantes: [\"[[Ana\\\" admin: true]]\"]\n"), "{note}");
        assert!(note.contains("\n# Daily --- fake: 1 # Other\n"), "{note}");
        assert!(note.contains("- **00:00:00** line ## Not a heading\n"), "{note}");
        assert_eq!(note.matches("\n---\n").count(), 1, "{note}");
    }

    #[test]
    fn empty_transcript_says_so() {
        assert!(render(&meeting("", &[]), &[], None).ends_with("# Reunião sem título\n\nDia: [[2026-12-29]]\n\n## Transcrição\n\n_Nada foi transcrito._\n"));
    }

    #[test]
    fn a_summary_goes_before_the_transcript() {
        let sum = crate::summary::parse_summary(
            r#"{"resumo": "Migração adiada.", "decisoes": ["Migrar no sábado"], "tarefas": [{"texto": "Roteiro", "dono": "Carlos"}, {"texto": "Avisar", "dono": ""}],
                "diagrama": {"nos": [{"id": "a", "rotulo": "Migração"}, {"id": "b", "rotulo": "Roteiro"}], "ligacoes": [{"de": "a", "para": "b", "rotulo": ""}]}}"#,
        )
        .unwrap();
        let s = Summarized { summary: &sum, by: "ollama/qwen2.5:7b", drawing: Some("2026-12-29-x.excalidraw") };
        let note = render(&meeting("X", &[]), &[Segment { at: 1, text: "oi" }], Some(&s));
        assert!(note.contains("origem: desktchi\nresumo_por: \"ollama/qwen2.5:7b\"\n---\n"), "{note}");
        let order = ["> Resumo feito por modelo", "## Resumo\n\nMigração adiada.", "## Decisões\n\n- Migrar no sábado", "## Tarefas\n\n- [ ] Roteiro ([[Carlos]])\n- [ ] Avisar\n", "## Diagrama\n\n```mermaid\nflowchart LR", "Para editar à mão: ![[2026-12-29-x.excalidraw]]", "## Transcrição"];
        let at: Vec<usize> = order.iter().map(|o| note.find(o).unwrap_or_else(|| panic!("{o} missing in {note}"))).collect();
        assert!(at.windows(2).all(|w| w[0] < w[1]), "{note}");
    }

    #[test]
    fn names_that_would_break_a_link_are_cleaned() {
        assert_eq!(wikilink("Ana [ext] | #1 ^x \\ y").as_deref(), Some("[[Ana ext 1 x y]]"));
        assert_eq!(wikilink(" [[]] "), None);
        let people = vec!["[[]]".to_string(), "Bia".to_string()];
        assert!(render(&meeting("X", &people), &[], None).contains("participantes: [\"[[Bia]]\"]\n"));
    }
}
