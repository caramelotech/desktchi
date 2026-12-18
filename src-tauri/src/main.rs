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

/// Downloads an .ics calendar feed. Done in Rust because the webview blocks cross-origin fetches.
#[tauri::command]
async fn fetch_ics(url: String) -> Result<String, String> {
    let url = url.trim().replacen("webcal://", "https://", 1);
    if !url.starts_with("https://") {
        return Err("The calendar link must start with https:// or webcal://".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        ureq::get(&url)
            .timeout(Duration::from_secs(20))
            .call()
            .map_err(|e| e.to_string())?
            .into_string()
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
        .invoke_handler(tauri::generate_handler![idle_seconds, fetch_ics, quit])
        .run(tauri::generate_context!())
        .expect("error while running the app");
}
