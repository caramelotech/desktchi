//! Context tier 3: reads a link the person pasted in Improve (a GitHub or GitLab issue, a Jira or
//! Azure DevOps card, a Figma file) with a token saved in the system keychain.
//!
//! A token goes only to its service's own API host, built from the parsed link: the link never
//! chooses where a token is sent. What comes back is untrusted text for the model's prompt.

use std::time::Duration;

use serde_json::Value;

const MAX_TEXT: usize = 8000;
pub const MAX_REFS: usize = 5;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Service {
    GitHub,
    GitLab,
    Jira,
    Azure,
    Figma,
}

impl Service {
    pub const ALL: [Service; 5] = [Service::GitHub, Service::GitLab, Service::Jira, Service::Azure, Service::Figma];

    pub fn id(self) -> &'static str {
        match self {
            Service::GitHub => "github",
            Service::GitLab => "gitlab",
            Service::Jira => "jira",
            Service::Azure => "azure",
            Service::Figma => "figma",
        }
    }

    pub fn from_id(id: &str) -> Option<Service> {
        Service::ALL.into_iter().find(|s| s.id() == id)
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Link {
    /// `kind` is `issues` or `pull`; `None` number: the repository (its README).
    GitHub { owner: String, repo: String, kind: String, number: Option<u64> },
    /// gitlab.com only: `kind` is `issues` or `merge_requests`.
    GitLab { project: String, kind: String, number: u64 },
    Jira { site: String, key: String },
    Azure { org: String, project: String, id: u64 },
    Figma { key: String },
}

impl Link {
    pub fn service(&self) -> Service {
        match self {
            Link::GitHub { .. } => Service::GitHub,
            Link::GitLab { .. } => Service::GitLab,
            Link::Jira { .. } => Service::Jira,
            Link::Azure { .. } => Service::Azure,
            Link::Figma { .. } => Service::Figma,
        }
    }
}

fn segment_ok(s: &str) -> bool {
    !s.is_empty() && s.len() <= 100 && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) && s != "." && s != ".."
}

/// Reads a link into a known service. Anything else is `None` and is not fetched.
pub fn parse(url: &str) -> Option<Link> {
    let rest = url.trim().strip_prefix("https://")?;
    let rest = rest.split(['?', '#']).next()?;
    let (host, path) = rest.split_once('/').unwrap_or((rest, ""));
    let host = host.to_ascii_lowercase();
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    match host.as_str() {
        "github.com" | "www.github.com" => match parts[..] {
            [o, r] if segment_ok(o) && segment_ok(r) => Some(Link::GitHub { owner: o.into(), repo: r.into(), kind: String::new(), number: None }),
            [o, r, k, n, ..] if segment_ok(o) && segment_ok(r) && (k == "issues" || k == "pull") => {
                Some(Link::GitHub { owner: o.into(), repo: r.into(), kind: k.into(), number: Some(n.parse().ok()?) })
            }
            _ => None,
        },
        "gitlab.com" => {
            let dash = parts.iter().position(|p| *p == "-")?;
            let (project, tail) = parts.split_at(dash);
            let [_, kind, n, ..] = tail else { return None };
            if project.is_empty() || !project.iter().all(|p| segment_ok(p)) || !(*kind == "issues" || *kind == "merge_requests") {
                return None;
            }
            Some(Link::GitLab { project: project.join("/"), kind: (*kind).into(), number: n.parse().ok()? })
        }
        "dev.azure.com" => match parts[..] {
            [org, project, "_workitems", "edit", id, ..] if segment_ok(org) && segment_ok(project) => {
                Some(Link::Azure { org: org.into(), project: project.into(), id: id.parse().ok()? })
            }
            _ => None,
        },
        "figma.com" | "www.figma.com" => match parts[..] {
            ["file" | "design" | "board" | "proto", key, ..] if segment_ok(key) => Some(Link::Figma { key: key.into() }),
            _ => None,
        },
        h if h.ends_with(".atlassian.net") && segment_ok(h.trim_end_matches(".atlassian.net")) => match parts[..] {
            ["browse", key] if is_jira_key(key) => Some(Link::Jira { site: h.into(), key: key.into() }),
            _ => None,
        },
        _ => None,
    }
}

fn is_jira_key(k: &str) -> bool {
    let Some((p, n)) = k.split_once('-') else { return false };
    !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric()) && !n.is_empty() && n.chars().all(|c| c.is_ascii_digit())
}

fn encode(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

fn base64(input: &str) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let b = input.as_bytes();
    let mut out = String::new();
    for chunk in b.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(T[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// Jira and Azure DevOps descriptions come as HTML or as Atlassian's document JSON: plain text.
pub fn strip_html(s: &str) -> String {
    let mut out = String::new();
    let mut tag = false;
    for c in s.chars() {
        match c {
            '<' => tag = true,
            '>' if tag => {
                tag = false;
                out.push(' ');
            }
            _ if !tag => out.push(c),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn adf_text(v: &Value) -> String {
    let mut out = Vec::new();
    fn walk(v: &Value, out: &mut Vec<String>) {
        if let Some(t) = v["text"].as_str() {
            out.push(t.to_string());
        }
        for c in v["content"].as_array().into_iter().flatten() {
            walk(c, out);
        }
    }
    walk(v, &mut out);
    out.join(" ")
}

fn cut(s: String) -> String {
    s.chars().take(MAX_TEXT).collect()
}

/// What the request needs: the API address and the Authorization header value.
fn request(link: &Link, token: &str) -> (String, String) {
    match link {
        Link::GitHub { owner, repo, number: None, .. } => (format!("https://api.github.com/repos/{owner}/{repo}/readme"), format!("Bearer {token}")),
        Link::GitHub { owner, repo, number: Some(n), .. } => (format!("https://api.github.com/repos/{owner}/{repo}/issues/{n}"), format!("Bearer {token}")),
        Link::GitLab { project, kind, number } => (format!("https://gitlab.com/api/v4/projects/{}/{kind}/{number}", encode(project)), format!("Bearer {token}")),
        // Jira tokens are saved as "email:token" (Atlassian's basic auth).
        Link::Jira { site, key } => (format!("https://{site}/rest/api/3/issue/{key}?fields=summary,status,description,comment"), format!("Basic {}", base64(token))),
        Link::Azure { org, project, id } => (format!("https://dev.azure.com/{org}/{project}/_apis/wit/workitems/{id}?api-version=7.1"), format!("Basic {}", base64(&format!(":{token}")))),
        Link::Figma { key } => (format!("https://api.figma.com/v1/files/{key}?depth=1"), String::new()),
    }
}

/// The parts of the answer worth reading, as plain text.
pub fn text_of(link: &Link, v: &Value) -> String {
    let s = |p: &Value| p.as_str().unwrap_or_default().to_string();
    cut(match link {
        Link::GitHub { number: None, .. } => {
            // The README comes base64-encoded.
            let raw: String = s(&v["content"]).split_whitespace().collect();
            decode64(&raw).unwrap_or_default()
        }
        Link::GitHub { .. } | Link::GitLab { .. } => {
            format!("{} [{}]\n{}", s(&v["title"]), s(&v["state"]), s(if v["body"].is_string() { &v["body"] } else { &v["description"] }))
        }
        Link::Jira { key, .. } => {
            let f = &v["fields"];
            let comments: Vec<String> = f["comment"]["comments"].as_array().into_iter().flatten().rev().take(5).map(|c| adf_text(&c["body"])).collect();
            format!("{key}: {} [{}]\n{}\nComentários: {}", s(&f["summary"]), s(&f["status"]["name"]), adf_text(&f["description"]), comments.join(" | "))
        }
        Link::Azure { id, .. } => {
            let f = &v["fields"];
            format!("#{id}: {} [{}]\n{}", s(&f["System.Title"]), s(&f["System.State"]), strip_html(&s(&f["System.Description"])))
        }
        Link::Figma { .. } => {
            let pages: Vec<String> = v["document"]["children"].as_array().into_iter().flatten().map(|p| s(&p["name"])).collect();
            format!("Figma: {} (páginas: {})", s(&v["name"]), pages.join(", "))
        }
    })
}

fn decode64(s: &str) -> Option<String> {
    let val = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        } as u32)
    };
    let mut out = Vec::new();
    for chunk in s.trim_end_matches('=').as_bytes().chunks(4) {
        let mut n = 0u32;
        for (i, &c) in chunk.iter().enumerate() {
            n |= val(c)? << (18 - 6 * i);
        }
        for i in 0..chunk.len().saturating_sub(1) {
            out.push((n >> (16 - 8 * i) & 0xff) as u8);
        }
    }
    String::from_utf8(out).ok()
}

/// Fetches one link. The token is never part of an error message.
pub fn fetch(link: &Link, token: &str) -> Result<String, String> {
    let (url, auth) = request(link, token);
    let agent = ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(10)).timeout(Duration::from_secs(30)).build();
    let mut req = agent.get(&url).set("Accept", "application/json").set("User-Agent", "desktchi");
    req = match link {
        Link::Figma { .. } => req.set("X-Figma-Token", token),
        _ => req.set("Authorization", &auth),
    };
    let name = link.service().id();
    let body = req.call().map_err(|e| match e {
        ureq::Error::Status(401 | 403, _) => format!("{name}: the token was refused or has no access to this link."),
        ureq::Error::Status(404, _) => format!("{name}: not found, or the token can't see it."),
        ureq::Error::Status(code, _) => format!("{name}: the service answered {code}."),
        ureq::Error::Transport(_) => format!("{name}: could not reach the service."),
    })?;
    let v: Value = serde_json::from_str(&body.into_string().map_err(|_| format!("{name}: unreadable answer."))?).map_err(|_| format!("{name}: unreadable answer."))?;
    Ok(text_of(link, &v))
}

// ---- Tokens: one keychain entry per service, never sent back to the webview ----

fn entry(s: Service) -> Result<keyring::Entry, String> {
    keyring::Entry::new("io.github.caramelotech.desktchi", &format!("token-{}", s.id())).map_err(|e| e.to_string())
}

pub fn token(s: Service) -> Option<String> {
    entry(s).ok()?.get_password().ok().filter(|t| !t.is_empty())
}

pub fn set_token(s: Service, value: &str) -> Result<(), String> {
    let e = entry(s)?;
    let value = value.trim();
    if value.is_empty() {
        return match e.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(err.to_string()),
        };
    }
    if value.len() > 500 || value.chars().any(char::is_whitespace) {
        return Err("That does not look like a token.".into());
    }
    if s == Service::Jira && !value.contains(':') {
        return Err("For Jira, paste your e-mail, a colon and the API token: ana@empresa.com:ATATT…".into());
    }
    e.set_password(value).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_links_of_each_service() {
        assert_eq!(parse("https://github.com/acme/app/issues/12#x"), Some(Link::GitHub { owner: "acme".into(), repo: "app".into(), kind: "issues".into(), number: Some(12) }));
        assert_eq!(parse("https://github.com/acme/app"), Some(Link::GitHub { owner: "acme".into(), repo: "app".into(), kind: String::new(), number: None }));
        assert_eq!(parse("https://gitlab.com/g/sub/app/-/merge_requests/7"), Some(Link::GitLab { project: "g/sub/app".into(), kind: "merge_requests".into(), number: 7 }));
        assert_eq!(parse("https://acme.atlassian.net/browse/APP-42"), Some(Link::Jira { site: "acme.atlassian.net".into(), key: "APP-42".into() }));
        assert_eq!(parse("https://dev.azure.com/acme/Loja/_workitems/edit/981"), Some(Link::Azure { org: "acme".into(), project: "Loja".into(), id: 981 }));
        assert_eq!(parse("https://www.figma.com/design/AbC123/Tela?node-id=1"), Some(Link::Figma { key: "AbC123".into() }));
    }

    #[test]
    fn a_link_never_chooses_where_a_token_goes() {
        for bad in [
            "http://github.com/a/b/issues/1",
            "https://github.com.evil.com/a/b/issues/1",
            "https://evil.com/github.com/a/b",
            "https://acme.atlassian.net.evil.com/browse/APP-1",
            "https://x@evil.com/browse/APP-1",
            "https://github.com/../b/issues/1",
            "https://gitlab.example.com/g/a/-/issues/1",
        ] {
            assert_eq!(parse(bad), None, "{bad}");
        }
        let (url, _) = request(&parse("https://acme.atlassian.net/browse/APP-42").unwrap(), "a@b.c:t");
        assert!(url.starts_with("https://acme.atlassian.net/rest/api/3/issue/APP-42"));
        let (url, _) = request(&parse("https://gitlab.com/g/app/-/issues/3").unwrap(), "t");
        assert_eq!(url, "https://gitlab.com/api/v4/projects/g%2Fapp/issues/3");
    }

    #[test]
    fn turns_answers_into_plain_text() {
        let jira = json!({"fields": {"summary": "Modo offline", "status": {"name": "Em andamento"},
            "description": {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "Sem sinal"}]}]},
            "comment": {"comments": [{"body": {"content": [{"text": "ok"}]}}]}}});
        assert_eq!(text_of(&parse("https://a.atlassian.net/browse/A-1").unwrap(), &jira), "A-1: Modo offline [Em andamento]\nSem sinal\nComentários: ok");
        let azure = json!({"fields": {"System.Title": "T", "System.State": "New", "System.Description": "<div>Olá&nbsp;<b>mundo</b></div>"}});
        assert_eq!(text_of(&parse("https://dev.azure.com/o/p/_workitems/edit/5").unwrap(), &azure), "#5: T [New]\nOlá mundo");
        let readme = json!({"content": "SGVs\nbG8="});
        assert_eq!(text_of(&parse("https://github.com/a/b").unwrap(), &readme), "Hello");
    }

    #[test]
    fn basic_auth_is_base64() {
        assert_eq!(base64(":pat"), "OnBhdA==");
        assert_eq!(base64("a@b.c:tok"), "YUBiLmM6dG9r");
    }
}
