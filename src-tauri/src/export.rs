//! Saves a sequence as a video. The page draws and encodes the picture and hands it over in pieces, as they are made.
//! Then the sound is put together from the recordings, each piece at its own speed and place, and put to it by ffmpeg.

use std::fs::{self, File, OpenOptions};
use std::io::{Seek, SeekFrom, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;

use serde::Deserialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::{Manager, State};

use crate::record::{FPS, add_sound, ffmpeg, frames, view_path};
use crate::sound::RATE;

/// The export under way: what is written until it is whole, and what it is called then.
struct Job {
  file: File,
  part: PathBuf,
  name: String,
}

#[derive(Default)]
pub struct Exporter(Mutex<Option<Job>>);

impl Exporter {
  /// Lets go of what isn't whole.
  pub fn stop(&self) {
    if let Some(Job { file, part, .. }) = self.0.lock().unwrap_or_else(|e| e.into_inner()).take() {
      drop(file);
      let _ = fs::remove_file(part);
    }
  }
}

/// Where videos are saved: a folder of the app's own in the user's Videos.
fn folder(app: &tauri::AppHandle) -> Result<PathBuf, String> {
  Ok(app.path().video_dir().map_err(|e| format!("Can't find your Videos folder: {e}"))?.join("Deadlock Synergy"))
}

/// A name Windows takes for a file, made of what someone typed.
fn file_name(name: &str) -> String {
  let plain: String = name.chars().map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { ' ' } else { c }).take(100).collect();
  let plain = plain.split_whitespace().collect::<Vec<_>>().join(" ");
  let plain = plain.trim_end_matches(['.', ' ']);
  let first = plain.split('.').next().unwrap_or("").trim().to_ascii_uppercase();
  let port = |s: &str| first.strip_prefix(s).is_some_and(|n| n.len() == 1 && n.as_bytes()[0].is_ascii_digit());
  match plain.is_empty() || ["CON", "PRN", "AUX", "NUL"].contains(&first.as_str()) || port("COM") || port("LPT") {
    true => format!("Video {plain}").trim_end().to_string(),
    false => plain.to_string(),
  }
}

/// The first name nothing has yet: a video that was made before is never written over.
fn free(dir: &Path, name: &str) -> PathBuf {
  let numbered = (2..).map(|n| format!("{name} ({n}).mp4"));
  std::iter::once(format!("{name}.mp4")).chain(numbered).map(|n| dir.join(n)).find(|p| !p.exists()).unwrap()
}

#[tauri::command]
pub async fn start_export(app: tauri::AppHandle, exporter: State<'_, Exporter>, name: String) -> Result<(), String> {
  // One the page left behind when it was loaded again.
  exporter.stop();
  let dir = folder(&app)?;
  let failed = |e| format!("Can't save a video in {}: {e}", dir.display());
  fs::create_dir_all(&dir).map_err(failed)?;
  let part = dir.join("unfinished.mp4");
  let file = OpenOptions::new().write(true).create(true).truncate(true).open(&part).map_err(failed)?;
  *exporter.0.lock().unwrap_or_else(|e| e.into_inner()) = Some(Job { file, part, name: file_name(&name) });
  Ok(())
}

/// The body is the bytes, and the `position` header where in the file they go.
#[tauri::command]
pub async fn write_export(exporter: State<'_, Exporter>, request: Request<'_>) -> Result<(), String> {
  let InvokeBody::Raw(bytes) = request.body() else { return Err("The video wasn't handed over as bytes.".into()) };
  let position: u64 = request.headers().get("position").and_then(|p| p.to_str().ok()?.parse().ok()).ok_or("The video came without its place in the file.")?;
  let mut job = exporter.0.lock().unwrap_or_else(|e| e.into_inner());
  let Job { file, .. } = job.as_mut().ok_or("The export was stopped.")?;
  file.seek(SeekFrom::Start(position)).and_then(|_| file.write_all(bytes)).map_err(|e| format!("Can't write the video: {e}"))
}

/// A piece of a recording's sound. Seconds, but for what says which recording it is.
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Heard {
  file: String,
  clip_from: u32,
  found: u32,
  slot: u8,
  /// Where the clip starts in the recording, and where in the clip this does.
  start: f64,
  from: f64,
  speed: f64,
  /// Where it goes in the video, and how long it is there.
  at: f64,
  long: f64,
  rise: f64,
  fall: f64,
  /// When its scene comes in, and goes out.
  fades: [(f64, f64); 2],
}

#[tauri::command]
pub async fn finish_export(app: tauri::AppHandle, frames: u32, sound: Vec<Heard>) -> Result<String, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let Job { file, part, name } = app.state::<Exporter>().0.lock().unwrap_or_else(|e| e.into_inner()).take().ok_or("The export was stopped.")?;
    drop(file);
    let made = (|| {
      let mut pieces = vec![];
      for h in sound {
        pieces.push((view_path(&app, &h.file, h.clip_from, h.found, h.slot)?, h));
      }
      complete(&part, frames, &pieces)?;
      let to = free(&folder(&app)?, &name);
      fs::rename(&part, &to).map_err(|e| format!("Can't save the video: {e}"))?;
      Ok(to.display().to_string())
    })();
    if made.is_err() {
      let _ = fs::remove_file(&part);
    }
    made
  })
  .await
  .map_err(|e| format!("The export failed: {e}"))?
}

#[tauri::command]
pub fn cancel_export(exporter: State<'_, Exporter>) {
  exporter.stop();
}

/// Shows a saved video in Explorer. Only one from the app's own folder.
#[tauri::command]
pub fn show_export(app: tauri::AppHandle, path: PathBuf) -> Result<(), String> {
  let name = path.file_name().ok_or("That isn't a video.")?;
  let path = folder(&app)?.join(name);
  if !path.is_file() {
    return Err("The video isn't there any more.".into());
  }
  Command::new("explorer").raw_arg(format!("/select,\"{}\"", path.display())).spawn().map(|_| ()).map_err(|e| format!("Can't open the folder: {e}"))
}

/// Checks that the whole picture is there, and puts the sound to it.
fn complete(video: &Path, expected: u32, sound: &[(PathBuf, Heard)]) -> Result<(), String> {
  let there = frames(video)?;
  if there != expected {
    return Err(format!("The video has {there} frames instead of {expected}, so it wasn't saved."));
  }
  if sound.is_empty() {
    return Ok(());
  }
  let samples = video.with_extension("pcm");
  let made = mixed(sound, expected as f64 / FPS as f64).and_then(|all| {
    let bytes: Vec<u8> = all.iter().flat_map(|s| s.clamp(-1.0, 1.0).to_le_bytes()).collect();
    fs::write(&samples, bytes).map_err(|e| format!("Can't write the sound: {e}"))?;
    add_sound(video, &samples, 0.0)
  });
  let _ = fs::remove_file(&samples);
  made
}

/// How far along something is from one time to another, 0 to 1, so that two that cross are as loud as one.
fn risen(t: f64, from: f64, to: f64) -> f64 {
  match to > from {
    true => (((t - from) / (to - from)).clamp(0.0, 1.0) * std::f64::consts::FRAC_PI_2).sin(),
    false => f64::from(t >= from),
  }
}
fn fallen(t: f64, from: f64, to: f64) -> f64 {
  match to > from {
    true => (((t - from) / (to - from)).clamp(0.0, 1.0) * std::f64::consts::FRAC_PI_2).cos(),
    false => f64::from(t < to),
  }
}

/// All the pieces in one, left and right in turn.
fn mixed(sound: &[(PathBuf, Heard)], seconds: f64) -> Result<Vec<f32>, String> {
  let rate = RATE as f64;
  let mut all = vec![0f32; (seconds * rate).round() as usize * 2];
  for (path, h) in sound {
    let first = (h.at * rate).round() as usize;
    let [rise, fall] = h.fades;
    for (i, pair) in piece(path, h)?.chunks_exact(2).enumerate() {
      let t = h.at + i as f64 / rate;
      let gain = risen(t, h.at, h.at + h.rise) * fallen(t, h.at + h.long - h.fall, h.at + h.long) * risen(t, rise.0, rise.1) * fallen(t, fall.0, fall.1);
      let Some(to) = all.get_mut((first + i) * 2..(first + i) * 2 + 2) else { break };
      to[0] += pair[0] * gain as f32;
      to[1] += pair[1] * gain as f32;
    }
  }
  Ok(all)
}

/// A piece at its speed, keeping its pitch. Nothing for a recording without sound; short when the recording ends first.
fn piece(path: &Path, h: &Heard) -> Result<Vec<f32>, String> {
  if !crate::record::has_sound(path)? {
    return Ok(vec![]);
  }
  // One step does half speed at the slowest.
  let mut speed = h.speed;
  let mut steps = String::new();
  while speed < 0.5 {
    steps += "atempo=0.5,";
    speed /= 0.5;
  }
  if (speed - 1.0).abs() > 1e-9 {
    steps += &format!("atempo={speed:.6},");
  }
  // Silent for as long as the clip is on before its recording begins.
  let first = h.start + h.from;
  let late = (-first).max(0.0).min(h.long * h.speed);
  if late > 0.0 {
    steps += &format!("adelay={:.3}:all=1,", late / h.speed * 1000.0);
  }
  let out = ffmpeg()
    .args(["-ss", &format!("{:.6}", first.max(0.0)), "-t", &format!("{:.6}", (h.long * h.speed - late).max(0.001)), "-i"])
    .arg(path)
    .args(["-vn", "-af", &format!("aresample={RATE},{steps}atrim=end={:.6}", h.long), "-ac", "2", "-ar", &RATE.to_string(), "-f", "f32le", "-"])
    .output()
    .map_err(|e| format!("Can't start ffmpeg: {e}"))?;
  if !out.status.success() {
    return Err(format!("The sound couldn't be put together: {}", String::from_utf8_lossy(&out.stderr).lines().last().unwrap_or("ffmpeg didn't say why")));
  }
  Ok(out.stdout.chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect())
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn names_are_ones_windows_takes() {
    assert_eq!(file_name("Game 2: their comeback?"), "Game 2 their comeback");
    assert_eq!(file_name("..\\..\\a/b"), ".. .. a b");
    assert_eq!(file_name("nul.mp4"), "Video nul.mp4");
    assert_eq!(file_name("com1"), "Video com1");
    assert_eq!(file_name(" . "), "Video");
    assert_eq!(file_name("Company"), "Company");
  }

  #[test]
  fn sounds_that_cross_are_as_loud_as_one() {
    for i in 0..=10 {
      let t = i as f64 / 10.0;
      assert!((risen(t, 0.0, 1.0).powi(2) + fallen(t, 0.0, 1.0).powi(2) - 1.0).abs() < 1e-9);
    }
    assert_eq!((risen(5.0, 5.0, 5.0), fallen(4.9, 5.0, 5.0)), (1.0, 1.0));
  }

  /// Puts sound to a real picture: set EXPORT to a video's path, and SOUND to a JSON file of [recording, piece] pairs.
  #[test]
  #[ignore]
  fn completes() {
    let video = PathBuf::from(std::env::var("EXPORT").unwrap());
    let sound: Vec<(PathBuf, Heard)> = serde_json::from_slice(&fs::read(std::env::var("SOUND").unwrap()).unwrap()).unwrap();
    complete(&video, frames(&video).unwrap(), &sound).unwrap();
    assert!(crate::record::has_sound(&video).unwrap());
  }
}
