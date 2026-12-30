#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod agents;
mod context;
mod digest;
mod library;
mod notes;
mod open;
mod refs;
mod recording;
mod summary;

use std::sync::Arc;
use std::time::Duration;

use tauri::{menu::{Menu, MenuItem}, tray::TrayIconBuilder, Manager};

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

// Error texts never include the link: it is a secret.
fn status_message(code: u16) -> String {
    match code {
        401 | 403 | 404 | 410 => "this link no longer works. Copy it again from your calendar settings.".into(),
        _ => format!("the calendar server answered {code}. Desktchi tries again every 5 minutes."),
    }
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
                ureq::Error::Status(code, _) => status_message(code),
                ureq::Error::Transport(_) => "could not connect. Check your internet connection and the link.".into(),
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

fn show_settings(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

// The only way to the settings without a mouse: the pet window can't be reached by keyboard.
fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let settings = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
    let notes = MenuItem::with_id(app, "notes", "Meeting notes", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Desktchi", true, None::<&str>)?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Desktchi")
        .menu(&Menu::with_items(app, &[&settings, &notes, &quit])?)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "settings" => show_settings(app),
            "notes" => {
                let _ = recording::show_notes(app.clone(), None);
            }
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        // Must be the first plugin. Two pets would overwrite each other's state:
        // opening the app again shows the settings of the one already running.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_settings(app)))
        // Only used from Rust, for the notes folder picker: no webview permission needed.
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| Ok(setup_tray(app)?))
        .manage(Arc::new(recording::Recorder::default()))
        .manage(Arc::new(recording::Download::default()))
        .manage(Arc::new(recording::ContextFolders::default()))
        .invoke_handler(tauri::generate_handler![
            idle_seconds,
            set_ics_url,
            fetch_ics,
            quit,
            recording::model_status,
            recording::download_model,
            recording::start_recording,
            recording::stop_recording,
            recording::recording_status,
            recording::open_last_note,
            recording::get_notes_dir,
            recording::choose_notes_dir,
            recording::reset_notes_dir,
            recording::set_claude_key,
            recording::has_claude_key,
            recording::summarize_last_note,
            recording::notes_digest,
            recording::list_notes,
            recording::read_note,
            recording::open_note,
            recording::summarize_note,
            recording::show_notes,
            recording::choose_context_folder,
            recording::list_agents,
            recording::token_status,
            recording::set_token,
            recording::search_notes,
        ])
        .run(tauri::generate_context!())
        .expect("error while running the app");
}

#[cfg(test)]
mod tests {
    use super::{normalize_ics_url, status_message};

    #[test]
    fn dead_link_says_what_to_do() {
        assert!(status_message(404).contains("Copy it again"));
        assert!(status_message(500).contains("500"));
    }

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
