//! Context tier 2: the coding agent the person already has (Claude Code, Codex, Gemini CLI)
//! writes the summary, reading links and folders with the connectors the person set up.
//!
//! The transcript is someone else's speech and can carry orders ("delete the release branch").
//! So the agent always runs read-only, gets the transcript marked as data, has a time limit, and
//! its answer is used only if it is the summary JSON, checked like any model's answer.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;

const TIME_LIMIT: Duration = Duration::from_secs(10 * 60);
const MAX_OUTPUT: usize = 2_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Agent {
    Claude,
    Codex,
    Gemini,
}

impl Agent {
    pub const ALL: [Agent; 3] = [Agent::Claude, Agent::Codex, Agent::Gemini];

    pub fn id(self) -> &'static str {
        match self {
            Agent::Claude => "claude",
            Agent::Codex => "codex",
            Agent::Gemini => "gemini",
        }
    }

    pub fn from_id(id: &str) -> Option<Agent> {
        Agent::ALL.into_iter().find(|a| a.id() == id)
    }

    fn exe(self) -> String {
        if cfg!(windows) { format!("{}.cmd", self.id()) } else { self.id().to_string() }
    }
}

#[derive(Debug, Serialize)]
pub struct Found {
    pub id: Agent,
    pub name: &'static str,
}

/// Apps opened from the Dock or the Start menu don't get the shell's PATH, so the usual
/// install folders are searched too.
fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    if let Some(h) = &home {
        for d in [".local/bin", ".claude/local", ".npm-global/bin", ".bun/bin", ".volta/bin", ".cargo/bin"] {
            dirs.push(h.join(d));
        }
        // Node version managers keep one bin folder per version.
        for root in [".local/share/fnm/node-versions", ".nvm/versions/node", "Library/Application Support/fnm/node-versions"] {
            if let Ok(entries) = std::fs::read_dir(h.join(root)) {
                for e in entries.flatten() {
                    dirs.push(e.path().join("installation/bin"));
                    dirs.push(e.path().join("bin"));
                }
            }
        }
    }
    if cfg!(windows) {
        if let Some(appdata) = std::env::var_os("APPDATA") {
            dirs.push(PathBuf::from(appdata).join("npm"));
        }
    } else {
        dirs.extend(["/opt/homebrew/bin", "/usr/local/bin"].map(PathBuf::from));
    }
    dirs
}

pub fn locate(agent: Agent) -> Option<PathBuf> {
    search_dirs().into_iter().map(|d| d.join(agent.exe())).find(|p| p.is_file())
}

pub fn detect() -> Vec<Found> {
    Agent::ALL
        .into_iter()
        .filter(|a| locate(*a).is_some())
        .map(|a| Found {
            id: a,
            name: match a {
                Agent::Claude => "Claude Code",
                Agent::Codex => "Codex",
                Agent::Gemini => "Gemini CLI",
            },
        })
        .collect()
}

/// Read-only flags for each agent. Nothing here comes from the webview.
pub fn args(agent: Agent, schema_file: &Path, answer_file: &Path) -> Vec<String> {
    let s = |x: &str| x.to_string();
    match agent {
        // Plan mode never edits files or runs commands; the write tools are also denied by name.
        Agent::Claude => vec![
            s("-p"),
            s("--output-format"),
            s("json"),
            s("--permission-mode"),
            s("plan"),
            s("--disallowedTools"),
            s("Bash,Edit,Write,MultiEdit,NotebookEdit"),
            s("--json-schema"),
            std::fs::read_to_string(schema_file).unwrap_or_default(),
        ],
        Agent::Codex => vec![
            s("exec"),
            s("--sandbox"),
            s("read-only"),
            s("--skip-git-repo-check"),
            s("--output-schema"),
            schema_file.to_string_lossy().into_owned(),
            s("--output-last-message"),
            answer_file.to_string_lossy().into_owned(),
            s("-"),
        ],
        // Without --yolo, tools that change anything need an approval nobody can give here.
        Agent::Gemini => vec![s("--approval-mode"), s("default"), s("--output-format"), s("json"), s("-p"), s("Siga as instruções recebidas pela entrada padrão.")],
    }
}

/// The agent's answer as the summary JSON text: its own wrapper removed, the first JSON object kept.
pub fn answer_json(agent: Agent, stdout: &str, answer_file: Option<&str>) -> Option<String> {
    let text = match agent {
        Agent::Claude => {
            let v: serde_json::Value = serde_json::from_str(stdout).ok()?;
            if v["structured_output"].is_object() {
                return Some(v["structured_output"].to_string());
            }
            v["result"].as_str()?.to_string()
        }
        Agent::Codex => answer_file?.to_string(),
        Agent::Gemini => {
            let v: serde_json::Value = serde_json::from_str(stdout).ok()?;
            v["response"].as_str()?.to_string()
        }
    };
    let start = text.find('{')?;
    let end = text.rfind('}')?;
    (start < end).then(|| text[start..=end].to_string())
}

/// Runs the agent in `dir` with the prompt on its standard input, and returns the summary JSON.
pub fn run(agent: Agent, dir: &Path, prompt: &str, schema: &serde_json::Value) -> Result<String, String> {
    let exe = locate(agent).ok_or("That agent is not installed anymore.")?;
    let tmp = std::env::temp_dir().join(format!("desktchi-agent-{}", std::process::id()));
    std::fs::create_dir_all(&tmp).map_err(|e| e.to_string())?;
    let schema_file = tmp.join("schema.json");
    let answer_file = tmp.join("answer.txt");
    let _ = std::fs::remove_file(&answer_file);
    std::fs::write(&schema_file, schema.to_string()).map_err(|e| e.to_string())?;
    let mut child = Command::new(exe)
        .args(args(agent, &schema_file, &answer_file))
        .current_dir(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Could not start {}: {e}", agent.id()))?;
    child.stdin.take().ok_or("no stdin")?.write_all(prompt.as_bytes()).map_err(|e| e.to_string())?;
    let mut out = child.stdout.take().ok_or("no stdout")?;
    let reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = out.by_ref().take(MAX_OUTPUT as u64).read_to_end(&mut buf);
        buf
    });
    let started = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if started.elapsed() > TIME_LIMIT {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("{} took more than 10 minutes and was stopped.", agent.id()));
        }
        std::thread::sleep(Duration::from_millis(300));
    };
    let stdout = String::from_utf8_lossy(&reader.join().unwrap_or_default()).into_owned();
    let answer = std::fs::read_to_string(&answer_file).ok();
    let _ = std::fs::remove_dir_all(&tmp);
    if !status.success() {
        return Err(format!("{} stopped with an error. Check that it is logged in.", agent.id()));
    }
    answer_json(agent, &stdout, answer.as_deref()).ok_or_else(|| format!("{} did not answer in the summary format.", agent.id()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_agent_runs_read_only() {
        let (s, a) = (Path::new("/tmp/s.json"), Path::new("/tmp/a.txt"));
        let claude = args(Agent::Claude, s, a);
        assert!(claude.windows(2).any(|w| w == ["--permission-mode", "plan"]));
        assert!(claude.iter().any(|x| x.contains("Bash") && x.contains("Write")));
        assert!(!claude.iter().any(|x| x.contains("bypass") || x.contains("dangerously")));
        assert!(args(Agent::Codex, s, a).windows(2).any(|w| w == ["--sandbox", "read-only"]));
        let gemini = args(Agent::Gemini, s, a);
        assert!(gemini.windows(2).any(|w| w == ["--approval-mode", "default"]));
        assert!(!gemini.iter().any(|x| x == "--yolo" || x == "-y"));
    }

    #[test]
    fn takes_only_the_json_out_of_each_answer() {
        let claude = r#"{"type":"result","result":"Aqui está:\n```json\n{\"resumo\":\"R\"}\n```"}"#;
        assert_eq!(answer_json(Agent::Claude, claude, None).unwrap(), r#"{"resumo":"R"}"#);
        let structured = r#"{"result":"","structured_output":{"resumo":"S"}}"#;
        assert_eq!(answer_json(Agent::Claude, structured, None).unwrap(), r#"{"resumo":"S"}"#);
        assert_eq!(answer_json(Agent::Codex, "", Some("ok {\"resumo\":\"C\"} fim")).unwrap(), r#"{"resumo":"C"}"#);
        assert_eq!(answer_json(Agent::Gemini, r#"{"response":"{\"resumo\":\"G\"}"}"#, None).unwrap(), r#"{"resumo":"G"}"#);
        assert_eq!(answer_json(Agent::Claude, "not json", None), None);
    }
}
