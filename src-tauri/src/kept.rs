//! What the app keeps for itself as JSON: the user's clips, folders and presentations, and the list of moments found in
//! every game that was read.

use std::fs;
use std::io;
use std::path::PathBuf;

use tauri::Manager;

use crate::parsed::write;

/// Only these two, so nothing from the page goes into the path.
fn path(app: &tauri::AppHandle, name: &str) -> Result<PathBuf, String> {
  let file = match name {
    "clips" => "clips.json",
    "found" => "found.json",
    _ => return Err(format!("The app keeps nothing called {name}.")),
  };
  Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join(file))
}

/// Nothing when it was never saved.
#[tauri::command]
pub async fn load_kept(app: tauri::AppHandle, name: String) -> Result<Option<String>, String> {
  match fs::read_to_string(path(&app, &name)?) {
    Ok(text) => Ok(Some(text)),
    Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
    Err(e) => Err(format!("Can't open your saved {name}: {e}")),
  }
}

#[tauri::command]
pub async fn save_kept(app: tauri::AppHandle, name: String, json: String) -> Result<(), String> {
  write(&path(&app, &name)?, json.as_bytes()).map_err(|e| format!("Couldn't save your {name}: {e}"))
}
