#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::time::Duration;

/// Seconds since the last keyboard or mouse input anywhere on the system.
#[tauri::command]
fn idle_seconds() -> f64 {
    idle_seconds_impl()
}

#[cfg(target_os = "macos")]
fn idle_seconds_impl() -> f64 {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event_type: u32) -> f64;
    }
    // 0 = combined session state, u32::MAX = any input event
    unsafe { CGEventSourceSecondsSinceLastEventType(0, u32::MAX) }
}

#[cfg(target_os = "windows")]
fn idle_seconds_impl() -> f64 {
    #[repr(C)]
    struct LastInputInfo {
        cb_size: u32,
        dw_time: u32,
    }
    #[link(name = "user32")]
    extern "system" {
        fn GetLastInputInfo(info: *mut LastInputInfo) -> i32;
    }
    #[link(name = "kernel32")]
    extern "system" {
        fn GetTickCount() -> u32;
    }
    let mut info = LastInputInfo { cb_size: 8, dw_time: 0 };
    unsafe {
        if GetLastInputInfo(&mut info) == 0 {
            return 0.0;
        }
        GetTickCount().wrapping_sub(info.dw_time) as f64 / 1000.0
    }
}

// shortcut: Linux always reports "active", add X11/Wayland idle detection if Linux is ever supported
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn idle_seconds_impl() -> f64 {
    0.0
}

// The calendar link is a secret: it lives in the OS credential store
// (macOS Keychain, Windows Credential Manager), never in the webview's storage.
fn ics_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new("io.github.caramelotech.desktchi", "calendar-ics-url").map_err(|e| e.to_string())
}

fn stored_ics_url() -> Result<Option<String>, String> {
    match ics_entry()?.get_password() {
        Ok(url) => Ok(Some(url)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

fn normalize_ics_url(url: &str) -> Result<String, String> {
    let url = url.trim().replacen("webcal://", "https://", 1);
    if url.starts_with("https://") && url.len() > "https://".len() {
        Ok(url)
    } else {
        Err("The calendar link must start with https:// or webcal://".into())
    }
}

/// Saves the calendar link in the OS credential store. An empty link removes it.
#[tauri::command]
fn set_ics_url(url: String) -> Result<(), String> {
    let entry = ics_entry()?;
    if url.trim().is_empty() {
        return match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        };
    }
    entry.set_password(&normalize_ics_url(&url)?).map_err(|e| e.to_string())
}

/// Downloads the saved .ics feed, or returns None when no link is saved.
/// Done in Rust because the webview blocks cross-origin fetches.
#[tauri::command]
async fn fetch_ics() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let Some(url) = stored_ics_url()? else { return Ok(None) };
        ureq::get(&url)
            .timeout(Duration::from_secs(20))
            .call()
            // ureq errors include the URL: keep the secret out of the UI
            .map_err(|e| match e {
                ureq::Error::Status(code, _) => format!("the calendar server answered {code}"),
                ureq::Error::Transport(t) => format!("could not reach the calendar ({})", t.kind()),
            })?
            .into_string()
            .map(Some)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn quit(app: tauri::AppHandle) {
    app.exit(0);
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![idle_seconds, set_ics_url, fetch_ics, quit])
        .run(tauri::generate_context!())
        .expect("error while running the app");
}

#[cfg(test)]
mod tests {
    use super::normalize_ics_url;

    #[test]
    fn accepts_https_and_webcal_only() {
        assert_eq!(normalize_ics_url(" webcal://x.com/a.ics ").unwrap(), "https://x.com/a.ics");
        assert_eq!(normalize_ics_url("https://x.com/a.ics").unwrap(), "https://x.com/a.ics");
        assert!(normalize_ics_url("http://x.com/a.ics").is_err());
        assert!(normalize_ics_url("file:///etc/passwd").is_err());
        assert!(normalize_ics_url("https://").is_err());
    }

    // Touches the real system keychain: run with `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn keychain_roundtrip() {
        use super::{set_ics_url, stored_ics_url};
        let before = stored_ics_url().unwrap();
        set_ics_url("webcal://example.com/test.ics".into()).unwrap();
        assert_eq!(stored_ics_url().unwrap().as_deref(), Some("https://example.com/test.ics"));
        set_ics_url(String::new()).unwrap();
        assert_eq!(stored_ics_url().unwrap(), None);
        if let Some(url) = before {
            set_ics_url(url).unwrap();
        }
    }
}
