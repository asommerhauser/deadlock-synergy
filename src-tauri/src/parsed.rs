//! Replays already read, kept as JSON so they open at once. A file's name says which replay it came from, down to
//! its size and date, and which version of the parser read it, so an old one is never taken for a new one.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use tauri::Manager;
use tauri::ipc::Response;

use crate::replays::{replay_path, stamp};

/// The version is a number, so nothing from the page but a checked file name goes into the path.
pub fn path(app: &tauri::AppHandle, file: &str, version: u32) -> Result<PathBuf, String> {
  let (size, modified) = stamp(&replay_path(file)?).map_err(|e| format!("Can't open {file}: {e}"))?;
  let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("parsed");
  Ok(dir.join(format!("{file}.{size}.{modified}.{version}.json")))
}

/// Writes a file whole or not at all.
pub fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
  fs::create_dir_all(path.parent().unwrap_or(path))?;
  let part = path.with_extension("part");
  fs::write(&part, bytes)?;
  fs::rename(&part, path)
}

/// The saved match, or nothing when this replay hasn't been read.
#[tauri::command]
pub async fn load_parsed(app: tauri::AppHandle, file: String, version: u32) -> Result<Response, String> {
  let path = path(&app, &file, version)?;
  match fs::read(&path) {
    Ok(bytes) => Ok(Response::new(bytes)),
    Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Response::new(vec![])),
    Err(e) => Err(format!("Can't open what was saved for {file}: {e}")),
  }
}

#[tauri::command]
pub async fn save_parsed(app: tauri::AppHandle, file: String, version: u32, json: String) -> Result<(), String> {
  let path = path(&app, &file, version)?;
  write(&path, json.as_bytes()).map_err(|e| format!("Couldn't save the result, so this replay will be read again next time: {e}"))?;
  // Those of the same replay from an earlier parser, or before the file changed.
  let old = format!("{file}.");
  for entry in fs::read_dir(path.parent().unwrap()).into_iter().flatten().flatten() {
    if entry.path() != path && entry.file_name().to_string_lossy().starts_with(&old) {
      let _ = fs::remove_file(entry.path());
    }
  }
  Ok(())
}
