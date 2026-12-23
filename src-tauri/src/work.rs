//! The notes and cuts made on a replay, as JSON the page reads and writes. Kept by the replay's name alone, apart from
//! what was read out of it: they are someone's work, and outlive both the parser's versions and the replay.

use std::fs;
use std::io;
use std::path::PathBuf;

use tauri::Manager;

use crate::replays::replay_path;

fn path(app: &tauri::AppHandle, file: &str) -> Result<PathBuf, String> {
  replay_path(file)?; // Only for its check of the name.
  Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("work").join(format!("{file}.json")))
}

/// Nothing when there are none.
#[tauri::command]
pub async fn load_work(app: tauri::AppHandle, file: String) -> Result<Option<String>, String> {
  match fs::read_to_string(path(&app, &file)?) {
    Ok(json) => Ok(Some(json)),
    Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
    Err(e) => Err(e.to_string()),
  }
}

#[tauri::command]
pub async fn save_work(app: tauri::AppHandle, file: String, json: String) -> Result<(), String> {
  crate::parsed::write(&path(&app, &file)?, json.as_bytes()).map_err(|e| format!("Couldn't save your notes and cuts of {file}: {e}"))
}
