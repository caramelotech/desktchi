//! Opening a note in the app the person chose: Obsidian, VS Code or the system's default app.
//! The webview only sends the choice, never a path, a URL or a command.

use std::path::Path;

use serde::{Deserialize, Serialize};

#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum OpenWith {
    Obsidian,
    Vscode,
    Default,
}

/// Opens the note and says which app was used: Obsidian falls back to the default app
/// when the note is not inside a vault or Obsidian is not installed.
pub fn open_note(path: &Path, with: OpenWith) -> Result<OpenWith, String> {
    let uri = match with {
        OpenWith::Obsidian if in_vault(path) => Some(obsidian_uri(path)),
        OpenWith::Vscode => Some(vscode_uri(path)),
        _ => None,
    };
    if let Some(uri) = uri {
        if open_uri(&uri) {
            return Ok(with);
        }
    }
    open_path(path).map(|()| OpenWith::Default)
}

/// A folder with `.obsidian` in it, or in a folder above it, is a vault.
pub fn in_vault(path: &Path) -> bool {
    path.ancestors().skip(1).any(|dir| dir.join(".obsidian").is_dir())
}

fn obsidian_uri(path: &Path) -> String {
    format!("obsidian://open?path={}", encode(&slashes(path), false))
}

fn vscode_uri(path: &Path) -> String {
    let p = slashes(path);
    // Windows paths start with the drive (C:/...); URIs need a slash before it.
    let p = if p.starts_with('/') { p } else { format!("/{p}") };
    format!("vscode://file{}", encode(&p, true))
}

fn slashes(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// Percent-encoding of everything but unreserved characters (and `/` and `:` in a URI path).
fn encode(s: &str, path: bool) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        let keep = b.is_ascii_alphanumeric() || b"-._~".contains(&b) || (path && b"/:".contains(&b));
        if keep {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// True when the system found an app for the URI.
#[cfg(target_os = "macos")]
fn open_uri(uri: &str) -> bool {
    std::process::Command::new("open").arg(uri).status().is_ok_and(|s| s.success())
}

#[cfg(target_os = "windows")]
fn open_uri(uri: &str) -> bool {
    // explorer.exe hands the URI to its registered app without a shell. Its exit code says
    // nothing, so a missing app shows the system's "get an app" dialog instead of a fallback.
    std::process::Command::new("explorer").arg(uri).spawn().is_ok()
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn open_uri(_uri: &str) -> bool {
    false
}

#[cfg(target_os = "macos")]
pub fn open_path(path: &Path) -> Result<(), String> {
    std::process::Command::new("open").arg(path).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(target_os = "windows")]
pub fn open_path(path: &Path) -> Result<(), String> {
    // explorer.exe opens a file with its default app without going through a shell.
    std::process::Command::new("explorer").arg(path).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub fn open_path(_path: &Path) -> Result<(), String> {
    Err("Opening notes is not supported on this system.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_paths_for_each_app() {
        let p = Path::new("/Users/ana/Vault/Reuniões/2027-01-15 daily & #1.md");
        assert_eq!(
            obsidian_uri(p),
            "obsidian://open?path=%2FUsers%2Fana%2FVault%2FReuni%C3%B5es%2F2027-01-15%20daily%20%26%20%231.md"
        );
        assert_eq!(vscode_uri(p), "vscode://file/Users/ana/Vault/Reuni%C3%B5es/2027-01-15%20daily%20%26%20%231.md");
        assert_eq!(vscode_uri(Path::new(r"C:\Users\ana\n.md")), "vscode://file/C:/Users/ana/n.md");
    }

    #[test]
    fn finds_the_vault_above_the_note() {
        let root = std::env::temp_dir().join(format!("desktchi-open-{}", std::process::id()));
        let notes = root.join("vault").join("Reuniões");
        std::fs::create_dir_all(&notes).unwrap();
        let note = notes.join("n.md");
        assert!(!in_vault(&note));
        std::fs::create_dir_all(root.join("vault").join(".obsidian")).unwrap();
        assert!(in_vault(&note));
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn takes_only_known_choices() {
        assert_eq!(serde_json::from_str::<OpenWith>("\"obsidian\"").unwrap(), OpenWith::Obsidian);
        assert!(serde_json::from_str::<OpenWith>("\"/bin/sh\"").is_err());
    }
}
