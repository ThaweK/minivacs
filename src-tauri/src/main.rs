// No console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, WindowEvent};

const CONFIG_FILE: &str = "vacs-mini.json";

/// Preferred location: next to the exe (portable). Fallback: the app config dir
/// (e.g. when the exe sits in a read-only folder).
fn config_candidates(app: &AppHandle) -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(Path::to_path_buf)) {
        out.push(dir.join(CONFIG_FILE));
    }
    if let Ok(dir) = app.path().app_config_dir() {
        out.push(dir.join(CONFIG_FILE));
    }
    out
}

#[derive(Serialize)]
struct LoadedConfig {
    /// File that was read, or where a new file will be written.
    path: String,
    /// File contents; `None` when no config file exists yet.
    text: Option<String>,
}

#[tauri::command]
fn config_load(app: AppHandle) -> LoadedConfig {
    let candidates = config_candidates(&app);
    for path in &candidates {
        if let Ok(text) = std::fs::read_to_string(path) {
            return LoadedConfig { path: path.display().to_string(), text: Some(text) };
        }
    }
    LoadedConfig {
        path: candidates.first().map(|p| p.display().to_string()).unwrap_or_default(),
        text: None,
    }
}

/// Writes the config (temp file + rename) to the first writable location and returns its path.
#[tauri::command]
fn config_save(app: AppHandle, text: String) -> Result<String, String> {
    let mut last_err = String::from("no config location available");
    for path in config_candidates(&app) {
        match write_atomic(&path, &text) {
            Ok(()) => return Ok(path.display().to_string()),
            Err(err) => last_err = format!("{}: {err}", path.display()),
        }
    }
    Err(last_err)
}

fn write_atomic(path: &Path, text: &str) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text)?;
    std::fs::rename(&tmp, path)
}

/// Applies `window: { x, y, w, h }` from the config to the (still hidden) main window, then shows it.
/// x/y are physical pixels, w/h the logical inner size; the UI saves them after moves and resizes.
fn restore_main_window(app: &AppHandle) {
    let Some(win) = app.get_webview_window("main") else { return };
    let geometry = config_load(app.clone())
        .text
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .and_then(|cfg| cfg.get("window").cloned());
    if let Some(g) = geometry {
        let num = |k: &str| g.get(k).and_then(serde_json::Value::as_f64);
        if let (Some(w), Some(h)) = (num("w"), num("h")) {
            if w >= 40.0 && h >= 80.0 {
                let _ = win.set_size(LogicalSize::new(w, h));
            }
        }
        if let (Some(x), Some(y)) = (num("x"), num("y")) {
            // Only if the top-left corner is on a connected monitor (monitor layout may have changed).
            let on_screen = win.available_monitors().unwrap_or_default().iter().any(|m| {
                let (p, s) = (m.position(), m.size());
                x >= p.x as f64 && y >= p.y as f64
                    && x < (p.x as f64 + s.width as f64) && y < (p.y as f64 + s.height as f64)
            });
            if on_screen {
                let _ = win.set_position(PhysicalPosition::new(x as i32, y as i32));
            }
        }
    }
    let _ = win.show();
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![config_load, config_save])
        .setup(|app| {
            restore_main_window(app.handle());
            Ok(())
        })
        // The hidden folder window would keep the app alive: exit when the main panel goes away.
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::Destroyed = event {
                    window.app_handle().exit(0);
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running vacs mini");
}
