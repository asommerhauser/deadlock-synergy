//! The Deadlock replays folder: what is in it, and new ones from Valve.
//!
//! deadlock-api says where Valve keeps a match's replay. The file is called .dem.bz2 but is one zstd frame, about
//! two thirds the size of the .dem in it. It is unpacked as it arrives into `<match id>.dem.part`, which only
//! becomes `<match id>.dem` once all of it is there, and is deleted however else the download ends.

use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::os::windows::{ffi::OsStrExt, fs::OpenOptionsExt};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::http::{Request, Response, StatusCode};
use tauri::ipc::Channel;
use tauri::{Manager, State};
use tokio::task::AbortHandle;
use windows_sys::Win32::Foundation::{ERROR_ALREADY_EXISTS, ERROR_FILE_EXISTS};
use windows_sys::Win32::Storage::FileSystem::MoveFileW;
use zstd::stream::raw::{Decoder, InBuffer, Operation, OutBuffer};

use crate::api;

const FOLDER: &str = r"C:\Program Files (x86)\Steam\steamapps\common\Deadlock\game\citadel\replays";
/// The biggest .dem that is unpacked. An hour-long match is well under 1 GB; without an end to it a bad file could fill the disk.
const MOST: u64 = 4 << 30;
const STAMP: &[u8] = b"PBDEMS2\0";
const NO_REPLAY: &str = "Valve has no replay of this game. Some games never get one, a game that just ended may not have it yet, and Valve deletes them after a few weeks.";

/// The path of a replay in the folder. The name comes from the page, so it can't lead anywhere else.
pub fn replay_path(file: &str) -> Result<PathBuf, String> {
  if !file.to_ascii_lowercase().ends_with(".dem") || file.contains(['/', '\\', ':']) {
    return Err(format!("{file} isn't the name of a replay."));
  }
  Ok(Path::new(FOLDER).join(file))
}

/// Size, and when it last changed in milliseconds.
pub fn stamp(path: &Path) -> io::Result<(u64, u64)> {
  let meta = fs::metadata(path)?;
  let changed = meta.modified()?.duration_since(UNIX_EPOCH).unwrap_or_default();
  Ok((meta.len(), changed.as_millis() as u64))
}

#[derive(Serialize)]
pub struct Replay {
  file: String,
  size: u64,
  modified: u64,
  /// Already read by this version of the parser.
  parsed: bool,
}

#[tauri::command]
pub async fn list_replays(app: tauri::AppHandle, version: u32) -> Result<Vec<Replay>, String> {
  let entries = fs::read_dir(FOLDER).map_err(|e| format!("Can't open the replays folder, {FOLDER}: {e}"))?;
  let mut out = vec![];
  for entry in entries.flatten() {
    let Ok(file) = entry.file_name().into_string() else { continue };
    let Ok(path) = replay_path(&file) else { continue };
    if !path.is_file() {
      continue;
    }
    let Ok((size, modified)) = stamp(&path) else { continue };
    let parsed = crate::parsed::path(&app, &file, version).is_ok_and(|p| p.is_file());
    out.push(Replay { file, size, modified, parsed });
  }
  out.sort_by_key(|r| std::cmp::Reverse(r.modified));
  Ok(out)
}

/// `replay://<file>?<from>-<to>` answers with those bytes, for the parser's worker. Past the end it answers with none.
pub fn serve(request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
  let read = || -> Result<Vec<u8>, String> {
    let file = percent_encoding::percent_decode_str(request.uri().path().trim_start_matches('/')).decode_utf8().map_err(|e| e.to_string())?;
    let (from, to) = request.uri().query().and_then(|q| q.split_once('-')).ok_or("no range")?;
    let from: u64 = from.parse().map_err(|_| "bad range")?;
    let to: u64 = to.parse().map_err(|_| "bad range")?;
    let mut f = File::open(replay_path(&file)?).map_err(|e| e.to_string())?;
    f.seek(SeekFrom::Start(from)).map_err(|e| e.to_string())?;
    let mut bytes = vec![];
    f.take(to.saturating_sub(from)).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes)
  };
  let (status, body) = match read() {
    Ok(bytes) => (StatusCode::OK, bytes),
    Err(e) => (StatusCode::BAD_REQUEST, e.into_bytes()),
  };
  Response::builder().status(status).header("Access-Control-Allow-Origin", "*").header("Cache-Control", "no-store").body(body).unwrap()
}

pub fn refuse() -> Response<Vec<u8>> {
  Response::builder().status(StatusCode::FORBIDDEN).body(vec![]).unwrap()
}

// Downloading

/// The one download under way.
#[derive(Default)]
pub struct Download(Mutex<Option<AbortHandle>>);

impl Download {
  /// Stops it. Dropping the download deletes what it had written.
  pub fn stop(&self) {
    if let Some(task) = self.0.lock().unwrap().as_ref() {
      task.abort();
    }
  }
  pub fn idle(&self) -> bool {
    self.0.lock().unwrap().as_ref().is_none_or(|t| t.is_finished())
  }
}

#[derive(Clone, Serialize)]
pub struct Progress {
  done: u64,
  total: Option<u64>,
}

#[derive(Serialize)]
pub struct Downloaded {
  file: String,
  /// Bytes sent by Valve, and the size of the .dem.
  sent: u64,
  size: u64,
  seconds: f64,
}

#[tauri::command]
pub async fn download_replay(current: State<'_, Download>, http: State<'_, api::Http>, match_id: u64, on_progress: Channel<Progress>) -> Result<Downloaded, String> {
  let task = {
    let mut slot = current.0.lock().unwrap();
    if slot.as_ref().is_some_and(|t| !t.is_finished()) {
      return Err("Another replay is still downloading.".into());
    }
    let task = tokio::spawn(download(http.inner().clone(), match_id, on_progress));
    *slot = Some(task.abort_handle());
    task
  };
  match task.await {
    Ok(result) => result,
    Err(e) if e.is_cancelled() => Err("Download cancelled.".into()),
    Err(e) => Err(format!("The download failed: {e}")),
  }
}

#[tauri::command]
pub fn cancel_download(current: State<'_, Download>) {
  current.stop();
}

#[derive(Deserialize)]
struct Salts {
  demo_url: Option<String>,
}

/// Whether an address is one of Valve's replay hosts, as the address comes from someone else's API.
fn is_valve(url: &str, match_id: u64) -> bool {
  let Some(rest) = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://")) else { return false };
  let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
  let Some((host, path)) = rest.split_once('/') else { return false };
  let host_ok = host.strip_prefix("replay").and_then(|h| h.strip_suffix(".valve.net")).is_some_and(digits);
  let path_ok = path.strip_prefix(&format!("1422450/{match_id}_")).and_then(|p| p.strip_suffix(".dem.bz2")).is_some_and(digits);
  host_ok && path_ok
}

/// Whether Valve has a match's replay now. None when the API hasn't stored where it would be: finding out takes one of
/// the few lookups an hour it allows, which are left for a download.
#[tauri::command]
pub async fn has_replay(http: State<'_, api::Http>, match_id: u64) -> Result<Option<bool>, String> {
  let salts: Option<Salts> = http.get(&format!("matches/{match_id}/salts?disable_steam=true")).await?;
  let Some(salts) = salts else { return Ok(None) };
  let Some(url) = salts.demo_url.filter(|u| is_valve(u, match_id)) else { return Ok(Some(false)) };
  let response = http.valve.head(&url).send().await.map_err(|e| api::why(&e))?;
  Ok(match response.status().as_u16() {
    200 => Some(true),
    403 | 404 | 410 => Some(false),
    _ => None,
  })
}

async fn download(http: api::Http, match_id: u64, on_progress: Channel<Progress>) -> Result<Downloaded, String> {
  let file = format!("{match_id}.dem");
  let path = replay_path(&file)?;
  if path.exists() {
    return Err(format!("{file} is already in your replays folder."));
  }
  let salts: Option<Salts> = http.get(&format!("matches/{match_id}/salts")).await?;
  let salts = salts.ok_or_else(|| format!("The Deadlock API doesn't know a match {match_id}, so its replay can't be found. Check the number."))?;
  let url = salts.demo_url.ok_or(NO_REPLAY)?;
  if !is_valve(&url, match_id) {
    return Err(format!("The Deadlock API gave an address for this replay that isn't Valve's: {url}"));
  }

  let started = Instant::now();
  let mut response = http.valve.get(&url).send().await.map_err(|e| format!("Can't reach Valve's replay server: {}", api::why(&e)))?;
  match response.status().as_u16() {
    200 => {}
    403 | 404 | 410 => return Err(NO_REPLAY.into()),
    code => return Err(format!("Valve's replay server answered {code}. Try again later.")),
  }
  let total = response.content_length();
  let _ = on_progress.send(Progress { done: 0, total });

  let mut part = Part::create(&path)?;
  let mut unpack = Decoder::new().map_err(|e| e.to_string())?;
  let mut buffer = vec![0u8; 1 << 20];
  let (mut sent, mut size) = (0u64, 0u64);
  let mut whole = false;
  let mut told = Instant::now();
  while let Some(chunk) = response.chunk().await.map_err(|e| format!("The download stopped part way: {}", api::why(&e)))? {
    sent += chunk.len() as u64;
    let mut input = InBuffer::around(&chunk[..]);
    loop {
      let mut out = OutBuffer::around(&mut buffer[..]);
      let left = unpack.run(&mut input, &mut out).map_err(|e| format!("Valve's file couldn't be unpacked: {e}"))?;
      let bytes = out.as_slice();
      if size == 0 && !bytes.is_empty() && !bytes.starts_with(STAMP) {
        return Err("What Valve sent isn't a replay.".into());
      }
      size += bytes.len() as u64;
      if size > MOST {
        return Err("What Valve sent is far too big for a replay, so the download was stopped.".into());
      }
      let full = bytes.len() == 1 << 20;
      part.write(bytes)?;
      // The frame is over when nothing is left to come.
      whole = left == 0;
      if input.pos() == chunk.len() && !full {
        break;
      }
      if whole && input.pos() == chunk.len() {
        break;
      }
    }
    if told.elapsed() > Duration::from_millis(100) {
      told = Instant::now();
      let _ = on_progress.send(Progress { done: sent, total });
    }
  }
  if !whole || size == 0 || total.is_some_and(|t| t != sent) {
    return Err("The download stopped part way. Try again.".into());
  }
  part.finish(&path)?;
  let _ = on_progress.send(Progress { done: sent, total });
  Ok(Downloaded { file, sent, size, seconds: started.elapsed().as_secs_f64() })
}

/// A replay being written. Deleted when dropped, unless it was finished.
struct Part {
  path: PathBuf,
  file: Option<File>,
}

impl Part {
  fn create(replay: &Path) -> Result<Self, String> {
    let path = replay.with_extension("dem.part");
    // Shared for reading only, so another copy of the app can neither write it nor sweep it away.
    let file = fs::OpenOptions::new().write(true).create(true).truncate(true).share_mode(1).open(&path).map_err(|e| format!("Can't write to the replays folder, {FOLDER}: {e}"))?;
    Ok(Self { path, file: Some(file) })
  }
  fn write(&mut self, bytes: &[u8]) -> Result<(), String> {
    self.file.as_mut().unwrap().write_all(bytes).map_err(|e| format!("Can't write the replay: {e}"))
  }
  /// Gives it its real name. Unlike fs::rename, MoveFileW never replaces a file that is there.
  fn finish(mut self, to: &Path) -> Result<(), String> {
    self.file = None;
    let wide = |p: &Path| p.as_os_str().encode_wide().chain([0]).collect::<Vec<u16>>();
    // SAFETY: both are null-terminated and outlive the call.
    if unsafe { MoveFileW(wide(&self.path).as_ptr(), wide(to).as_ptr()) } != 0 {
      return Ok(()); // Nothing is left at the old path for the drop to delete.
    }
    let e = io::Error::last_os_error();
    Err(match e.raw_os_error().map(|c| c as u32) {
      Some(ERROR_ALREADY_EXISTS | ERROR_FILE_EXISTS) => format!("{} is already in your replays folder.", to.file_name().unwrap_or_default().display()),
      _ => format!("Can't name the finished replay: {e}"),
    })
  }
}

impl Drop for Part {
  fn drop(&mut self) {
    self.file = None;
    let _ = fs::remove_file(&self.path);
  }
}

/// Deletes what a crash or a power cut left behind. One still being written can't be deleted (Part::create).
pub fn sweep() {
  for entry in fs::read_dir(FOLDER).into_iter().flatten().flatten() {
    let name = entry.file_name();
    let ours = name.to_str().and_then(|n| n.strip_suffix(".dem.part")).is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    if ours {
      let _ = fs::remove_file(entry.path());
    }
  }
}

/// Called as the app closes: stops a download and gives it a moment to clean up.
pub fn close(app: &tauri::AppHandle) {
  let current = app.state::<Download>();
  current.stop();
  let until = Instant::now() + Duration::from_secs(2);
  while !current.idle() && Instant::now() < until {
    std::thread::sleep(Duration::from_millis(10));
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn names_stay_in_the_folder() {
    assert!(replay_path("138382697_pub.dem").is_ok());
    for bad in ["../x.dem", r"..\x.dem", "C:x.dem", "x.txt", "1.dem.part"] {
      assert!(replay_path(bad).is_err(), "{bad}");
    }
  }

  #[test]
  fn only_valve_addresses() {
    assert!(is_valve("http://replay407.valve.net/1422450/138084688_126538523.dem.bz2", 138084688));
    for bad in [
      "http://replay407.valve.net/1422450/1_126538523.dem.bz2",
      "http://replay407.valve.net.evil.com/1422450/138084688_1.dem.bz2",
      "http://evil.com/replay407.valve.net/1422450/138084688_1.dem.bz2",
      "file://replay407.valve.net/1422450/138084688_1.dem.bz2",
    ] {
      assert!(!is_valve(bad, 138084688), "{bad}");
    }
  }

  #[test]
  fn a_part_never_replaces_or_stays() {
    let dir = std::env::temp_dir().join(format!("part-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let to = dir.join("1.dem");
    let part = dir.join("1.dem.part");

    let mut p = Part::create(&to).unwrap();
    p.write(b"half").unwrap();
    assert!(part.exists() && fs::remove_file(&part).is_err());
    drop(p);
    assert!(!part.exists() && !to.exists());

    let mut p = Part::create(&to).unwrap();
    p.write(b"first").unwrap();
    p.finish(&to).unwrap();
    let mut p = Part::create(&to).unwrap();
    p.write(b"second").unwrap();
    assert!(p.finish(&to).is_err());
    assert_eq!(fs::read(&to).unwrap(), b"first");
    assert!(!part.exists());
    fs::remove_dir_all(&dir).unwrap();
  }
}
