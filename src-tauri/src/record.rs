//! Records players' views of a moment out of Deadlock, playing the replay.
//!
//! Deadlock is driven by a file of console commands, `synergy_run.cfg`, which it runs when F11 is pressed, and answers
//! in its console log. The app presses F11 itself, only while Deadlock is the window in front and its log says a replay
//! is what it is playing. Whatever isn't sure stops the recording: a key is never pressed in a live match.
//!
//! Each view starts on a paused picture with the HUD off. One command file turns the HUD on and lets the replay go, so
//! the first frame that looks different is the moment's first, and every view of a moment lines up on it.
//!
//! What nobody needs to see is jumped over: the wait to respawn, and where the match was paused. A view is then recorded
//! in several takes, each lined up in the same way, with black between them for as long as was left out.
//!
//! Nobody is at the PC for a long run, so what Deadlock does by itself doesn't end one. When it crashes or freezes, it is
//! started again and the view it was on is recorded once more. It is also closed and started again once it has been open
//! for half an hour, before the next view, as it plays less evenly the longer it is open.

use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::http::{Request, Response, StatusCode};
use tauri::ipc::Channel;
use tauri::{Manager, State};
use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, HWND, LPARAM};
use windows_sys::Win32::System::Power::{ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED, SetThreadExecutionState};
use windows_sys::Win32::System::Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE, QueryFullProcessImageNameW, TerminateProcess};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{INPUT, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, KEYEVENTF_SCANCODE, SendInput};
use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetForegroundWindow, GetWindowThreadProcessId, IsHungAppWindow, IsIconic, IsWindowVisible, SW_RESTORE, SetForegroundWindow, ShowWindow};
use windows_sys::core::BOOL;

use crate::replays::replay_path;
use crate::sound::{self, Sound};

const STEAM: &str = r"C:\Program Files (x86)\Steam\steam.exe";
const GAME: &str = r"C:\Program Files (x86)\Steam\steamapps\common\Deadlock\game\citadel";
const F11: u16 = 0x57;
const ALT: u16 = 0x38;
pub(crate) const FPS: u32 = 60;
/// A process with no console window of its own.
const NO_WINDOW: u32 = 0x0800_0000;
/// The replay plays this long before the moment, for the camera to settle on the player.
const LEAD_S: f64 = 2.0;
/// How much of a recording is searched for the moment's start.
const SEARCH_S: u32 = 6;
/// Small grey pictures, to tell a still one from a moving one.
const SMALL: (usize, usize) = (96, 54);
/// How far apart two of them are, on average, before they count as different. 0 to 255.
const DIFFERENT: f64 = 1.0;
const LONGEST_S: f64 = 180.0;
/// What is recorded to go on from an earlier recording starts this long before that one ends, so the HUD has settled
/// where they meet.
const OVERLAP_S: f64 = 1.0;
/// Recorded past the end of a take, so it is never short.
const TAIL_S: f64 = 0.75;
/// A wait to respawn this long is jumped over. A jump takes about as long, so a shorter one is played and blacked out.
const JUMP_S: f64 = 10.0;
/// Deadlock only draws a rift that it was playing when it came. A jump to after that has the replay played from this long
/// before, this many times as fast.
const BEFORE_RIFT_S: f64 = 1.0;
const FAST: f64 = 8.0;
/// Less than this between two waits isn't worth a jump.
const LEAST_S: f64 = 1.0;
/// How long after getting up a take starts at the soonest: as long as a wait to respawn is left out for after it (BACK in
/// match.ts). Longer than LEAD_S, so the player is up when Deadlock is told to follow them.
const BACK_S: f64 = 2.5;
/// Deadlock plays a replay less and less evenly the longer it has been open: the picture all but stands still for a frame
/// and then leaps. This many of those a second is choppy. Soon after a start there are about 0.2 to 1.6, after an hour
/// and a half of recording 2 to 7.
const CHOPPY: f64 = 2.0;
/// Open for less than this, starting Deadlock again wouldn't help.
const WORN: Duration = Duration::from_secs(15 * 60);
/// Open for longer than this, Deadlock is closed and started again before the next view, choppy or not.
const FRESH: Duration = Duration::from_secs(30 * 60);
/// How often in one clip Deadlock is started again, or brought back to the front, after it went by itself.
const RECOVERIES: u32 = 3;
/// How long Deadlock gets to show its window before Steam is asked for it again, and how often Steam is asked.
const LAUNCH: Duration = Duration::from_secs(120);
const LAUNCHES: u32 = 4;
/// How much of Deadlock's log is kept when it crashes.
const NOTE_BYTES: u64 = 64 * 1024;
const GONE: &str = "Deadlock isn't playing a replay any more, so the recording stopped.";

// Kept recordings: views/<replay>/<from>-<to>/<slot>.mp4, with the frame the moment starts on in <slot>.json. The
// folder is named after the moment as it was found, also when it was given other times since.

fn replay_folder(app: &tauri::AppHandle, file: &str) -> Result<PathBuf, String> {
  replay_path(file)?; // Only for its check of the name.
  Ok(app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("views").join(file))
}

fn folder(app: &tauri::AppHandle, file: &str, from: u32, to: u32) -> Result<PathBuf, String> {
  Ok(replay_folder(app, file)?.join(format!("{from}-{to}")))
}

/// Where a player's recording of a moment is.
pub(crate) fn view_path(app: &tauri::AppHandle, file: &str, from: u32, found: u32, slot: u8) -> Result<PathBuf, String> {
  Ok(folder(app, file, from, found)?.join(format!("{slot}.mp4")))
}

#[derive(Serialize, Deserialize, Clone)]
pub struct Recorded {
  slot: u8,
  /// The video's frame that `from` is on.
  start: u32,
  /// The tick the video starts at. None in older ones: the start of the moment as found.
  #[serde(default)]
  from: Option<u32>,
  /// The tick it was recorded up to. None in older ones: the end of the moment as found.
  to: Option<u32>,
  /// The tick it was recorded from, when that is later than `from`: they were only recorded where the clip
  /// was extended. The video is black until then, which is among the cuts too.
  #[serde(default)]
  since: Option<u32>,
  /// Ticks that were left out, as the player was dead or the match paused: the video is black and silent there.
  #[serde(default)]
  cuts: Vec<(u32, u32)>,
  /// Ticks in the middle that nothing was recorded of yet: it was joined from the recordings of clips that were merged,
  /// and these are between two of them. Black and silent too, until the rest of it is recorded.
  #[serde(default)]
  gaps: Vec<(u32, u32)>,
}

fn kept(dir: &Path, slot: u8) -> Option<Recorded> {
  let json = dir.join(format!("{slot}.json"));
  if !json.with_extension("mp4").is_file() {
    return None;
  }
  serde_json::from_slice(&fs::read(json).ok()?).ok()
}

/// The recordings in a moment's folder.
fn views_in(dir: &Path) -> Vec<Recorded> {
  let names = fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().into_owned());
  names.filter_map(|n| kept(dir, n.strip_suffix(".json")?.parse().ok()?)).collect()
}

#[tauri::command]
pub async fn list_views(app: tauri::AppHandle, file: String, from: u32, found: u32) -> Result<Vec<Recorded>, String> {
  let views = views_in(&folder(&app, &file, from, found)?);
  Ok(views.into_iter().map(|view| Recorded { from: view.from.or(Some(from)), to: view.to.or(Some(found)), ..view }).collect())
}

/// A moment with recordings, and whose views they are.
#[derive(Serialize)]
pub struct Filmed {
  from: u32,
  found: u32,
  slots: Vec<u8>,
}

/// Every moment of a replay that has recordings.
#[tauri::command]
pub async fn list_recorded(app: tauri::AppHandle, file: String) -> Result<Vec<Filmed>, String> {
  let mut out = vec![];
  for entry in fs::read_dir(replay_folder(&app, &file)?).into_iter().flatten().flatten() {
    let name = entry.file_name().to_string_lossy().into_owned();
    let Some((from, found)) = name.split_once('-').and_then(|(a, b)| Some((a.parse().ok()?, b.parse().ok()?))) else { continue };
    let slots: Vec<u8> = views_in(&entry.path()).iter().map(|v| v.slot).collect();
    if !slots.is_empty() {
      out.push(Filmed { from, found, slots });
    }
  }
  Ok(out)
}

/// The file, from, found and slot that view://<file>/<from>/<found>/<slot> asks for.
fn asked_view(path: &str) -> Option<(String, u32, u32, u8)> {
  let path = percent_encoding::percent_decode_str(path.trim_start_matches('/')).decode_utf8().ok()?;
  let mut parts = path.rsplitn(4, '/');
  let (slot, found, from) = (parts.next()?.parse().ok()?, parts.next()?.parse().ok()?, parts.next()?.parse().ok()?);
  Some((parts.next()?.to_string(), from, found, slot))
}

/// A piece of a recording, the bytes `?<from>-<to>` as far as there are any, for the page to fetch. Not a command: when an answer to one is cut off, by the page being loaded again
/// or anything else, Tauri asks for it a second time and sends it as text for the page to run. For videos that is
/// gigabytes through the window's one thread, and nothing else is answered until it is through.
pub fn serve(app: &tauri::AppHandle, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
  let read = || -> Result<Vec<u8>, String> {
    let (file, from, found, slot) = asked_view(request.uri().path()).ok_or("That isn't a recording.")?;
    let (first, end) = request.uri().query().and_then(|q| q.split_once('-')).and_then(|(a, b)| Some((a.parse::<u64>().ok()?, b.parse::<u64>().ok()?))).ok_or("That isn't a piece of a recording.")?;
    let mut bytes = vec![];
    File::open(view_path(app, &file, from, found, slot)?)
      .and_then(|mut f| f.seek(SeekFrom::Start(first)).and_then(|_| f.take(end.saturating_sub(first)).read_to_end(&mut bytes)))
      .map_err(|e| format!("Can't open the recording: {e}"))?;
    Ok(bytes)
  };
  let (status, kind, body) = match read() {
    Ok(bytes) => (StatusCode::OK, "video/mp4", bytes),
    Err(e) => (StatusCode::BAD_REQUEST, "text/plain", e.into_bytes()),
  };
  Response::builder().status(status).header("Content-Type", kind).header("Access-Control-Allow-Origin", "*").header("Cache-Control", "no-store").body(body).unwrap()
}

// Joining the recordings of clips that were merged

/// A recording to join with others: its video, the tick that starts on and the frame that is, and what it shows.
struct Source {
  video: PathBuf,
  /// The merged clip's own, from before.
  own: bool,
  from: u32,
  start: u32,
  shown: Vec<(u32, u32)>,
  cuts: Vec<(u32, u32)>,
}

impl Source {
  /// `from`, `found`: the moment it is kept under.
  fn of(video: PathBuf, own: bool, view: Recorded, from: u32, found: u32) -> Self {
    let from = view.from.unwrap_or(from);
    let mut shown = vec![];
    let mut at = view.since.unwrap_or(from);
    for &(a, b) in &view.gaps {
      shown.push((at, a));
      at = b;
    }
    shown.push((at, view.to.unwrap_or(found)));
    shown.retain(|(a, b)| a < b);
    Source { video, own, from, start: view.start, shown, cuts: view.cuts }
  }
}

/// What a joined recording of `from` to `to` is made of, in order: ticks, and the source that shows them. None: nothing
/// does. Each goes on for as long as it can, so there are as few joins as can be, and the clip's own before another's,
/// so joining again changes nothing.
fn plan(from: u32, to: u32, sources: &[Source]) -> Vec<(u32, u32, Option<usize>)> {
  let stretches = || sources.iter().enumerate().flat_map(|(i, s)| s.shown.iter().map(move |&(a, b)| (a, b, i)));
  let mut out = vec![];
  let mut at = from;
  while at < to {
    let next = match stretches().filter(|(a, b, _)| *a <= at && *b > at).max_by_key(|s| (s.1, sources[s.2].own)) {
      Some((_, b, i)) => (b.min(to), Some(i)),
      None => (stretches().map(|s| s.0).filter(|a| *a > at).min().unwrap_or(to).min(to), None),
    };
    out.push((at, next.0, next.1));
    at = next.0;
  }
  out
}

/// Makes one recording of a player's view out of those of the clips that were merged into one, and the one that clip has
/// already: each by its ticks, with black where none has anything. Black in the middle is a gap, which is filled when the
/// rest of the view is recorded. Where the player is dead or the match paused there is nothing to record, so it is left
/// out as in any recording. The clips' own recordings stay as they are. None: there is nothing of theirs to join.
fn join(dir: &Path, slot: u8, part: Part, sources: &[Source], cuts: &[(u32, u32)], pauses: &[(u32, u32)]) -> Result<Option<Recorded>, String> {
  let plan = plan(part.from, part.to, sources);
  if !gains(&plan, sources) {
    return Ok(None);
  }
  let place = |tick: u32| frames_in(tick - part.from, part.tps);
  let (mut pieces, mut left, mut gaps) = (vec![], vec![], vec![]);
  let (mut start, mut since, mut end) = (0, None, part.to);
  for (n, &(a, b, source)) in plan.iter().enumerate() {
    let long = place(b) - place(a);
    let Some(s) = source.map(|i| &sources[i]) else {
      if takes(a, b, part.tps, cuts, pauses).is_empty() {
        left.push((a, b));
      } else if n + 1 == plan.len() {
        // Stops early, as one that the clip was extended after.
        end = a;
        break;
      } else if n == 0 {
        since = Some(b);
        left.push((a, b));
      } else {
        gaps.push((a, b));
      }
      pieces.push(Piece { video: None, from: 0, frames: long });
      continue;
    };
    let (mut at, mut long) = (s.start + frames_in(a - s.from, part.tps), long);
    // The first is kept from its own first frame, so it needn't be encoded again.
    if n == 0 && a == s.from {
      (start, long, at) = (s.start, long + at, 0);
    }
    let have = frames(&s.video)?.saturating_sub(at);
    pieces.push(Piece { video: Some(&s.video), from: at, frames: long.min(have) });
    if long > have {
      // A frame, where its end was rounded the other way.
      pieces.push(Piece { video: None, from: 0, frames: long - have });
    }
    left.extend(within(&s.cuts, a, b));
  }
  fs::create_dir_all(dir).map_err(|e| format!("Can't make a folder for the recording: {e}"))?;
  replace(&dir.join(format!("{slot}.mp4")), &pieces)?;
  let view = Recorded { slot, start, from: Some(part.from), to: Some(end), since, cuts: left, gaps };
  keep(dir, &view)?;
  Ok(Some(view))
}

/// Whether what is planned has anything that the clip's own recording lacks.
fn gains(plan: &[(u32, u32, Option<usize>)], sources: &[Source]) -> bool {
  plan.iter().filter_map(|p| p.2).any(|i| !sources[i].own)
}

/// The recordings there are of a player's view of a merged clip: its own, and those of the clips at `parts`.
fn sources_of(app: &tauri::AppHandle, file: &str, part: Part, parts: &[(u32, u32)], slot: u8) -> Result<Vec<Source>, String> {
  let own = (part.found_from, part.found);
  let mut sources = vec![];
  for (i, (from, found)) in std::iter::once(own).chain(parts.iter().copied().filter(|p| *p != own)).enumerate() {
    let of = folder(app, file, from, found)?;
    if let Some(view) = kept(&of, slot) {
      sources.push(Source::of(of.join(format!("{slot}.mp4")), i == 0, view, from, found));
    }
  }
  Ok(sources)
}

/// The players whose recording of a merged clip would gain from those of the clips at `parts`, each the ticks it was
/// found from and to.
#[tauri::command]
pub async fn joinable_views(app: tauri::AppHandle, file: String, part: Part, parts: Vec<(u32, u32)>) -> Result<Vec<u8>, String> {
  let mut slots = vec![];
  for &(from, found) in &parts {
    slots.extend(views_in(&folder(&app, &file, from, found)?).iter().map(|v| v.slot));
  }
  slots.sort_unstable();
  slots.dedup();
  let mut out = vec![];
  for slot in slots {
    let sources = sources_of(&app, &file, part, &parts, slot)?;
    if gains(&plan(part.from, part.to, &sources), &sources) {
      out.push(slot);
    }
  }
  Ok(out)
}

/// Joins what there is of a player's view in the clips at `parts` into the recording of the clip they were merged into.
/// `cuts`: ticks nothing is recorded of, as in `Who`.
#[tauri::command]
pub async fn join_view(app: tauri::AppHandle, file: String, part: Part, parts: Vec<(u32, u32)>, slot: u8, cuts: Vec<(u32, u32)>, pauses: Vec<(u32, u32)>) -> Result<Option<Recorded>, String> {
  let dir = folder(&app, &file, part.found_from, part.found)?;
  let sources = sources_of(&app, &file, part, &parts, slot)?;
  tauri::async_runtime::spawn_blocking(move || ffmpeg_ok().and_then(|_| join(&dir, slot, part, &sources, &cuts, &pauses)))
    .await
    .map_err(|e| format!("The recordings couldn't be joined: {e}"))?
}

// The job

#[derive(Default)]
pub struct Recorder {
  busy: Mutex<()>,
  stop: AtomicBool,
}

impl Recorder {
  pub fn stop(&self) {
    self.stop.store(true, Ordering::Relaxed);
  }
}

#[derive(Deserialize, Clone)]
pub struct Who {
  slot: u8,
  /// Their number in Deadlock, which is how it is told whom to follow. Not by name: it takes a name that starts with
  /// digits, such as 7BBA53, for the number, and follows whoever has that one instead. Told to follow someone who is
  /// dead, it crashes.
  seat: u32,
  /// Only for what the app says.
  name: String,
  /// Only what is missing at the end of the recording there is.
  rest: bool,
  /// With `rest`, what is missing at its start too.
  #[serde(default)]
  front: bool,
  /// Where to stop, when the rest of the moment isn't wanted: it was only extended at its start.
  #[serde(default)]
  until: Option<u32>,
  /// Where to start when there is no recording to go on from. None: the moment's start.
  since: Option<u32>,
  /// Ticks to leave out, in order and apart: waiting to respawn, and the match's pauses.
  cuts: Vec<(u32, u32)>,
  /// Deaths that aren't left out, from dying to getting up: a Rejuvenator brings them back where they fell. No take
  /// starts in one.
  #[serde(default)]
  revives: Vec<(u32, u32)>,
}

/// What to record: the ticks `from` to `to` of a moment that was found from `found_from` to `found`.
#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub struct Part {
  from: u32,
  to: u32,
  found_from: u32,
  found: u32,
  tps: f64,
}

#[derive(Clone, Serialize)]
pub struct Told {
  text: String,
  /// A view that was just finished.
  view: Option<Recorded>,
}

/// Why a recording stopped.
#[derive(Serialize)]
pub struct Failed {
  text: String,
  /// Only this one failed: another can be recorded after it. Not so when it was stopped, or Deadlock was left for
  /// another window or never came.
  able: bool,
}

/// What is wrong before Deadlock is even asked is only wrong with this one.
impl From<String> for Failed {
  fn from(text: String) -> Self {
    Failed { text, able: true }
  }
}

#[tauri::command]
pub fn cancel_recording(recorder: State<'_, Recorder>) {
  recorder.stop();
}

/// Records each player's view of a moment, one after another.
#[tauri::command]
pub async fn record_views(app: tauri::AppHandle, file: String, part: Part, pauses: Vec<(u32, u32)>, rifts: Vec<(u32, u32)>, people: Vec<Who>, on_progress: Channel<Told>) -> Result<(), Failed> {
  let replay = replay_path(&file)?;
  if !replay.is_file() {
    return Err(format!("{file} isn't in your replays folder any more, so it can't be recorded.").into());
  }
  let still: u32 = within(&pauses, part.from, part.to).iter().map(|(a, b)| b - a).sum();
  let seconds = part.to.saturating_sub(part.from).saturating_sub(still) as f64 / part.tps;
  if !(seconds > 0.0 && seconds <= LONGEST_S) || people.is_empty() {
    return Err("There is nothing to record there.".to_string().into());
  }
  let dir = folder(&app, &file, part.found_from, part.found)?;
  let notes = app.path().app_local_data_dir().ok().map(|d| d.join("crashes"));
  tauri::async_runtime::spawn_blocking(move || {
    let recorder = app.state::<Recorder>();
    let _busy = recorder.busy.try_lock().map_err(|_| Failed { text: "Another recording is still running.".into(), able: false })?;
    recorder.stop.store(false, Ordering::Relaxed);
    let _awake = Awake::new();
    let mut game = Game::new(&recorder.stop, &on_progress, pauses, rifts, notes);
    let result = game.record(&file, part, &people, &dir).map_err(|text| Failed { text, able: game.able() });
    game.tidy();
    result
  })
  .await
  .map_err(|e| Failed { text: format!("The recording failed: {e}"), able: false })?
}

/// One go at recording: the ticks it is of, and those in it that are blacked out afterwards.
#[derive(Debug, PartialEq)]
struct Take {
  from: u32,
  to: u32,
  cuts: Vec<(u32, u32)>,
}

/// Someone whose view is recorded from a tick on, rather than from the moment's start: what is before it is left out.
fn from_since(who: &Who, part: Part) -> Who {
  let Some(since) = who.since.filter(|s| *s > part.from && *s < part.to) else { return Who { since: None, ..who.clone() } };
  let cuts = std::iter::once((part.from, since)).chain(within(&who.cuts, since, part.to)).collect();
  Who { since: Some(since), cuts, ..who.clone() }
}

/// The takes that record `from` to `to` without `cuts`. A pause of the match is never played through.
fn takes(from: u32, to: u32, tps: f64, cuts: &[(u32, u32)], pauses: &[(u32, u32)]) -> Vec<Take> {
  let mut out = vec![];
  let mut at = from;
  let mut short = vec![];
  let cuts = within(cuts, from, to);
  for &(a, b) in &cuts {
    let edge = a == at || b == to;
    if edge || (b - a) as f64 >= JUMP_S * tps || !within(pauses, a, b).is_empty() {
      out.push(Take { from: at, to: a, cuts: std::mem::take(&mut short) });
      at = b;
    } else {
      short.push((a, b));
    }
  }
  out.push(Take { from: at, to, cuts: short });
  out.retain(|t| t.from < t.to && (cuts.is_empty() || (t.to - t.from) as f64 >= LEAST_S * tps));
  out
}

/// Where to play the replay from, to see a rift that is there at a tick: a little before it came. None when there is no
/// rift, or it is too soon after the start of the match, or the match was paused in between.
fn rift_before(at: u32, tps: f64, rifts: &[(u32, u32)], pauses: &[(u32, u32)]) -> Option<u32> {
  // It is called first and opens later, which can be two that are there at once.
  let came = rifts.iter().filter(|(a, b)| *a <= at && at < *b).map(|r| r.0).min()?;
  let from = came.checked_sub((BEFORE_RIFT_S * tps) as u32)?;
  within(pauses, from, at).is_empty().then_some(from)
}

/// Stretches in order and apart, with one more among them.
fn with_cut(cuts: &[(u32, u32)], new: (u32, u32)) -> Vec<(u32, u32)> {
  let mut all: Vec<(u32, u32)> = cuts.iter().copied().chain([new]).filter(|(a, b)| a < b).collect();
  all.sort();
  let mut out: Vec<(u32, u32)> = vec![];
  for (a, b) in all {
    match out.last_mut() {
      Some(last) if a <= last.1 => last.1 = last.1.max(b),
      _ => out.push((a, b)),
    }
  }
  out
}

/// What to leave out of `from` to `to` so that no take starts while the player is down. A death that a Rejuvenator ends
/// is played through. But Deadlock is told to follow them LEAD_S before a take, and crashes when they are dead then: a
/// take that would start there starts once they are back up.
fn alive_cuts(from: u32, to: u32, tps: f64, cuts: &[(u32, u32)], revives: &[(u32, u32)], pauses: &[(u32, u32)]) -> Vec<(u32, u32)> {
  let lead = (LEAD_S * tps) as u32;
  let mut cuts = within(cuts, from, to);
  loop {
    let all = takes(from, to, tps, &cuts, pauses);
    let down = |t: &Take| revives.iter().find(|(died, up)| (*died..*up).contains(&t.from.saturating_sub(lead))).map(|(_, up)| (t.from, (up + (BACK_S * tps) as u32).min(to)));
    match all.iter().find_map(down) {
      Some(cut) => cuts = with_cut(&cuts, cut),
      None => return cuts,
    }
  }
}

/// What takes leave out of `from` to `to`.
fn left_out<'a>(from: u32, to: u32, takes: impl Iterator<Item = &'a Take>) -> Vec<(u32, u32)> {
  let mut out = vec![];
  let mut at = from;
  for t in takes {
    out.push((at, t.from));
    out.extend(&t.cuts);
    at = t.to;
  }
  out.push((at, to));
  out.retain(|(a, b)| a < b);
  out
}

/// A recording there is already, in ticks: the video starts at `from`, on its frame `start`, and shows something from
/// `begins` to `end`.
struct Had {
  from: u32,
  begins: u32,
  end: u32,
  start: u32,
  cuts: Vec<(u32, u32)>,
  /// Ticks between `begins` and `end` that it has nothing of yet.
  gaps: Vec<(u32, u32)>,
}

impl Had {
  fn of(view: Recorded, part: Part) -> Self {
    let from = view.from.unwrap_or(part.found_from);
    Had { from, begins: view.since.unwrap_or(from), end: view.to.unwrap_or(part.found), start: view.start, cuts: view.cuts, gaps: view.gaps }
  }

  fn recorded(&self, slot: u8) -> Recorded {
    Recorded { slot, start: self.start, from: Some(self.from), to: Some(self.end), since: Some(self.begins).filter(|b| *b > self.from), cuts: self.cuts.clone(), gaps: self.gaps.clone() }
  }
}

/// Saves what is known of a recording, beside it.
fn keep(dir: &Path, view: &Recorded) -> Result<(), String> {
  crate::parsed::write(&dir.join(format!("{}.json", view.slot)), &serde_json::to_vec(view).unwrap()).map_err(|e| format!("Can't save the recording: {e}"))
}

/// Puts one made of pieces, which can be of itself, in a video's place.
fn replace(video: &Path, pieces: &[Piece]) -> Result<(), String> {
  let joined = Scratch(video.with_extension("joined.mp4"));
  stitch(pieces, &joined.0)?;
  fs::rename(&joined.0, video).map_err(|e| format!("Can't save the recording: {e}"))
}

/// A file that is deleted when it is let go of, unless it was moved away.
struct Scratch(PathBuf);

impl Drop for Scratch {
  fn drop(&mut self) {
    let _ = fs::remove_file(&self.0);
  }
}

/// A recording that isn't kept yet, the frame of it the moment starts on, and the ticks that were left out of it.
type Viewed = (Scratch, u32, Vec<(u32, u32)>);

struct Game<'a> {
  stop: &'a AtomicBool,
  told: &'a Channel<Told>,
  log: Log,
  /// Where the match was paused, in ticks.
  pauses: Vec<(u32, u32)>,
  /// When each rift was there, in ticks.
  rifts: Vec<(u32, u32)>,
  /// The most stalls a second in any take of the view that was recorded last.
  stalls: f64,
  /// Deadlock was asked for the replay.
  opened: bool,
  /// And had it on.
  played: bool,
  /// How far the game's ticks are ahead of the replay's own. None until Deadlock has said, and after it was started again.
  shift: Option<u32>,
  /// How often Deadlock was started again or brought back to the front after it went by itself.
  recoveries: u32,
  /// Where what Deadlock last said is kept when it crashes. None: nowhere.
  notes: Option<PathBuf>,
}

impl<'a> Game<'a> {
  fn new(stop: &'a AtomicBool, told: &'a Channel<Told>, pauses: Vec<(u32, u32)>, rifts: Vec<(u32, u32)>, notes: Option<PathBuf>) -> Self {
    Game { stop, told, log: Log::default(), pauses, rifts, stalls: 0.0, opened: false, played: false, shift: None, recoveries: 0, notes }
  }
}

impl Game<'_> {
  fn say(&self, text: String) {
    let _ = self.told.send(Told { text, view: None });
  }

  fn record(&mut self, file: &str, part: Part, people: &[Who], dir: &Path) -> Result<(), String> {
    ffmpeg_ok()?;
    fs::create_dir_all(dir).map_err(|e| format!("Can't make a folder for the recording: {e}"))?;
    for (i, p) in people.iter().enumerate() {
      let done = loop {
        match self.person(file, part, p, (i + 1, people.len()), dir) {
          Ok(done) => break done,
          // Once more, when it was Deadlock that went rather than the view that went wrong.
          Err(why) => self.recover(why)?,
        }
      };
      keep(dir, &done)?;
      let _ = self.told.send(Told { text: String::new(), view: Some(done) });
    }
    Ok(())
  }

  /// One player's view of the moment, or what their recording lacks of it. Tried again, it goes on from what is kept.
  fn person(&mut self, file: &str, part: Part, p: &Who, (nth, of): (usize, usize), dir: &Path) -> Result<Recorded, String> {
    self.ready(file)?;
    self.say(format!("Recording {} ({nth} of {of}). Leave Deadlock in front; come back here to stop.", p.name));
    let had = kept(dir, p.slot).filter(|_| p.rest).map(|v| Had::of(v, part)).filter(|h| h.end > part.from && h.begins < part.to);
    let part = Part { to: p.until.filter(|t| *t > part.from && *t < part.to).unwrap_or(part.to), ..part };
    let video = dir.join(format!("{}.mp4", p.slot));
    let joining = format!("Joining {}'s recordings ({nth} of {of}).", p.name);
    let Some(mut had) = had else {
      let who = from_since(p, part);
      let (all, start, cuts) = self.even_view(file, &who, part, dir)?;
      fs::rename(&all.0, &video).map_err(|e| format!("Can't save the recording: {e}"))?;
      return Ok(Recorded { slot: p.slot, start, from: Some(part.from), to: Some(part.to), since: who.since, cuts, gaps: vec![] });
    };
    if p.front && part.from < had.begins {
      let overlap = ((OVERLAP_S * part.tps) as u32).min(had.end - had.begins);
      // The old one is kept from where its HUD has settled.
      let meet = had.begins + overlap;
      let new = Part { to: meet, ..part };
      let lead_in = match takes(new.from, new.to, new.tps, &p.cuts, &self.pauses).is_empty() {
        true => None,
        false => Some(self.even_view(file, p, new, dir)?),
      };
      self.say(joining.clone());
      let meets = if lead_in.is_some() { meet } else { had.begins };
      let long = frames_in(meets - part.from, part.tps);
      let skip = had.start + frames_in(meets - had.from, part.tps);
      let old = Piece { video: Some(&video), from: skip, frames: frames(&video)?.saturating_sub(skip) };
      let (first, start, cuts) = match &lead_in {
        Some((new, start, cuts)) => (Piece { video: Some(&new.0), from: 0, frames: start + long }, *start, cuts.clone()),
        // Dead or paused all that time.
        None => (Piece { video: None, from: 0, frames: long }, 0, vec![(part.from, meets)]),
      };
      replace(&video, &[first, old])?;
      had = Had { from: part.from, begins: part.from, start, cuts: within(&cuts, part.from, meets).into_iter().chain(within(&had.cuts, meets, had.end)).collect(), ..had };
      // Kept at once, or a failure at the other end would leave it with the times of the old one.
      keep(dir, &had.recorded(p.slot))?;
    }
    if had.end < part.to {
      let overlap = ((OVERLAP_S * part.tps) as u32).min(had.end - had.begins);
      let (more, first, cuts) = self.even_view(file, p, Part { from: had.end - overlap, ..part }, dir)?;
      self.say(joining.clone());
      let skip = first + frames_in(overlap, part.tps);
      let old = Piece { video: Some(&video), from: 0, frames: had.start + frames_in(had.end - had.from, part.tps) };
      replace(&video, &[old, Piece { video: Some(&more.0), from: skip, frames: frames(&more.0)?.saturating_sub(skip) }])?;
      had = Had { end: part.to, cuts: within(&had.cuts, had.from, had.end).into_iter().chain(within(&cuts, had.end, part.to)).collect(), ..had };
      keep(dir, &had.recorded(p.slot))?;
    }
    // What is missing between the recordings it was joined from. Not when only one end of the clip was asked for.
    let gaps: Vec<(u32, u32)> = had.gaps.iter().copied().filter(|g| p.front && p.until.is_none() && g.0 >= had.begins.max(part.from) && g.1 <= had.end.min(part.to)).collect();
    for (a, b) in gaps {
      let overlap = (OVERLAP_S * part.tps) as u32;
      // From where the HUD has settled in what is before it, to where it has in what is after it.
      let (first, meet) = (a - overlap.min(a - had.begins), b + overlap.min(had.end - b));
      let new = Part { from: first, to: meet, ..part };
      let filled = match takes(new.from, new.to, new.tps, &p.cuts, &self.pauses).is_empty() {
        true => None,
        false => Some(self.even_view(file, p, new, dir)?),
      };
      self.say(joining.clone());
      let (start, from) = (had.start, had.from);
      let place = |tick: u32| start + frames_in(tick - from, part.tps);
      let long = place(meet) - place(a);
      let before = Piece { video: Some(&video), from: 0, frames: place(a) };
      let after = Piece { video: Some(&video), from: place(meet), frames: frames(&video)?.saturating_sub(place(meet)) };
      let (middle, cuts) = match &filled {
        Some((new, start, cuts)) => (Piece { video: Some(&new.0), from: start + frames_in(a - first, part.tps), frames: long }, within(cuts, a, meet)),
        // Dead or paused all that time.
        None => (Piece { video: None, from: 0, frames: long }, vec![(a, meet)]),
      };
      replace(&video, &[before, middle, after])?;
      had.cuts = within(&had.cuts, had.from, a).into_iter().chain(cuts).chain(within(&had.cuts, meet, had.end)).collect();
      had.gaps.retain(|g| *g != (a, b));
      // Kept at once, so a failure at the next one doesn't have this one recorded again.
      keep(dir, &had.recorded(p.slot))?;
    }
    Ok(had.recorded(p.slot))
  }

  /// Has the replay on, in a Deadlock that hasn't been open for too long. How far its ticks are ahead of the replay's.
  fn ready(&mut self, file: &str) -> Result<u32, String> {
    if self.shift.is_none() {
      self.open(file)?;
    }
    if open_for().is_some_and(|open| open > FRESH) {
      log::info!("Deadlock has been open for over {} minutes, so it is started again", FRESH.as_secs() / 60);
      self.say(format!("Deadlock has been open for {} minutes. Starting it again so the recordings stay smooth.", FRESH.as_secs() / 60));
      self.close()?;
      self.open(file)?;
    }
    match self.shift {
      Some(shift) => Ok(shift),
      None => {
        let shift = self.find_shift()?;
        self.shift = Some(shift);
        Ok(shift)
      }
    }
  }

  /// After a view failed: Ok when that was Deadlock crashing, freezing or being covered by another window, and it is
  /// worth another go. The reason again when it was the view that went wrong, the user who left, or this too often.
  fn recover(&mut self, why: String) -> Result<(), String> {
    if self.stop.load(Ordering::Relaxed) || self.recoveries >= RECOVERIES {
      return Err(why);
    }
    // A crash takes a moment to take the window with it.
    self.wait(2.0)?;
    let cause = match window() {
      None => "Deadlock closed by itself",
      Some(game) if self.frozen(game)? => {
        end(game);
        let ended = Instant::now();
        while window().is_some() {
          if ended.elapsed() > Duration::from_secs(30) {
            return Err(why);
          }
          self.wait(0.25)?;
        }
        "Deadlock froze"
      }
      Some(game) => {
        // SAFETY: plain calls; a stale handle only fails.
        let top = unsafe { GetForegroundWindow() };
        // Coming back to the app is how a recording is stopped, and a replay that is over isn't coming back.
        if top == game || ours(top) || self.playing().is_none() {
          return Err(why);
        }
        self.recoveries += 1;
        log::warn!("Another window came to the front: {why}");
        self.say("Another window came in front of Deadlock. Bringing it back to record that view again.".into());
        return front().map_err(|_| why);
      }
    };
    self.recoveries += 1;
    self.note(cause, &why);
    self.say(format!("{cause}. Starting it again to record that view once more."));
    self.log = Log::default();
    self.shift = None;
    // Steam doesn't start a game it still counts as running.
    self.wait(5.0)
  }

  /// Whether Deadlock's window answers nothing, now and still in ten seconds: it can be busy for a while with a jump.
  fn frozen(&self, game: HWND) -> Result<bool, String> {
    // SAFETY: a plain call on a window handle; a stale one only says no.
    let hung = || unsafe { IsHungAppWindow(game) } != 0;
    if !hung() {
      return Ok(false);
    }
    self.wait(10.0)?;
    Ok(hung())
  }

  /// Keeps the last of Deadlock's log, which it writes over when it starts, to find out later why it went.
  fn note(&self, cause: &str, why: &str) {
    log::warn!("{cause}: {why}");
    let Some(dir) = &self.notes else { return };
    let mut said = vec![];
    if let Ok(mut log) = File::open(Path::new(GAME).join("console.log")) {
      let len = log.metadata().map_or(0, |m| m.len());
      let _ = log.seek(SeekFrom::Start(len.saturating_sub(NOTE_BYTES))).and_then(|_| log.read_to_end(&mut said));
    }
    let report = crash_report().unwrap_or_else(|| "none".into());
    let at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let text = format!("{cause}. The recording said: {why}\nDeadlock's crash report: {report}\nThe last of its console log:\n\n{}", String::from_utf8_lossy(&said));
    if let Err(e) = fs::create_dir_all(dir).and_then(|_| fs::write(dir.join(format!("{at}.txt")), text)) {
      log::warn!("Can't keep what Deadlock last said: {e}");
    }
  }

  /// Whether another clip can be recorded after this one failed. If the user went to do something else, it can't. If
  /// Deadlock is gone after it had the replay on, the next clip starts it again.
  fn able(&mut self) -> bool {
    if self.stop.load(Ordering::Relaxed) {
      return false;
    }
    match window() {
      _ if !self.opened => true,
      None => self.played,
      // SAFETY: a plain call.
      Some(game) => self.playing().is_some() && unsafe { GetForegroundWindow() } == game,
    }
  }

  /// Gets the replay on in Deadlock, starting the game if need be, and again if it doesn't come or goes meanwhile.
  fn open(&mut self, file: &str) -> Result<(), String> {
    self.opened = true;
    let name = file.strip_suffix(".dem").unwrap_or(file);
    write_cfg("synergy_run.cfg", "")?;
    write_cfg("synergy_setup.cfg", &format!("bind \"F11\" \"exec synergy_run\"\ncitadel_hide_replay_hud 1\nplaydemo \"replays/{name}\"\n"))?;
    let wanted = format!("replays/{name}.dem");
    let launch = || Command::new(STEAM).args(["-applaunch", "1422450", "-condebug", "+exec", "synergy_setup"]).spawn().map(|_| ()).map_err(|e| format!("Can't start Steam: {e}"));
    let mut launches = 0;
    // When Steam was last asked, or Deadlock last had a window.
    let mut there = Instant::now();
    if window().is_none() {
      self.say("Starting Deadlock. Sign in to Steam if it asks.".into());
      self.log = Log::default();
      launch()?;
      launches = 1;
    }
    let mut patient = Instant::now();
    if self.playing().is_some_and(|on| on != wanted) {
      // Another replay, such as that of the clip before, so this one can be opened from it. If F11 does nothing there,
      // or the answer is lost as the replay goes, the wait below finds out.
      self.say("Opening the replay in Deadlock".into());
      front()?;
      let _ = self.run(&["exec synergy_setup"]);
      patient += Duration::from_secs(10);
    }
    let mut asked = false;
    let began = Instant::now();
    while self.playing().as_deref() != Some(&wanted) {
      if window().is_some() {
        if launches == 0 {
          there = Instant::now();
        }
      } else if there.elapsed() > if launches == 0 { Duration::from_secs(10) } else { LAUNCH } && launches < LAUNCHES {
        // It went while it was opening the replay, or Steam did nothing, as it does while it counts the last one as
        // still running.
        log::warn!("Deadlock has no window, so Steam is asked for it again");
        self.say("Starting Deadlock again.".into());
        self.log = Log::default();
        launch()?;
        launches += 1;
        there = Instant::now();
      }
      // Somewhere else for good, such as the hideout, rather than on its way: it won't open by itself.
      let elsewhere = self.log.state.as_deref().is_some_and(|s| s != "Loading" && !s.starts_with("Idle"));
      if !asked && Instant::now() > patient && window().is_some() && (elsewhere || began.elapsed() > Duration::from_secs(90)) {
        asked = true;
        self.say("In Deadlock, open the console and type: exec synergy_setup".into());
      }
      if began.elapsed() > Duration::from_secs(600) {
        return Err("Deadlock never opened the replay. Its console log is needed for this: add -condebug to Deadlock's launch options in Steam.".into());
      }
      self.wait(0.25)?;
    }
    self.played = true;
    // The picture comes up a little after the log says so.
    self.wait(3.0)
  }

  /// The replay Deadlock is playing, by its log.
  fn playing(&mut self) -> Option<String> {
    let game = window()?;
    self.log.read(started(game)?);
    self.log.state.as_deref()?.strip_prefix("Playing Demo (")?.strip_suffix(')').map(str::to_string)
  }

  /// How far the game's ticks, which the moments are in, are ahead of the replay's own, which jumps are in. The log gives
  /// both for a jump.
  fn find_shift(&mut self) -> Result<u32, String> {
    front()?;
    // One of the two is always a real jump.
    for tick in [2000, 4000] {
      self.run(&["citadel_hide_replay_hud 1", "demo_pause", &format!("demo_gototick {tick}")])?;
      if let Some(line) = self.until("to demo tick ", 15.0)? {
        let numbers: Vec<u32> = line.split(|c: char| !c.is_ascii_digit()).filter_map(|n| n.parse().ok()).collect();
        self.until("Demo Skipping finished", 30.0)?;
        if let Some(i) = numbers.iter().position(|n| *n == tick)
          && let Some(game) = numbers.get(i + 1)
        {
          return Ok(game.saturating_sub(tick));
        }
      }
    }
    Err("Deadlock didn't say where it jumped to, so the moment can't be found in the replay.".into())
  }

  /// A view, recorded a second time in a Deadlock that was just started when the first is choppy and Deadlock has been
  /// open for long. The first is kept if the second doesn't work out.
  fn even_view(&mut self, file: &str, who: &Who, part: Part, dir: &Path) -> Result<Viewed, String> {
    let shift = self.ready(file)?;
    let (mut video, start, cuts) = self.view(who, part, shift, dir)?;
    let before = self.stalls;
    let worn = open_for().is_some_and(|open| open > WORN);
    if before < CHOPPY || !worn {
      return Ok((video, start, cuts));
    }
    log::info!("{}: {before:.1} stalls a second, so Deadlock is started again", who.name);
    // Out of the way of the second, which has the same name.
    let aside = dir.join(format!("{}.choppy.mp4", who.slot));
    fs::rename(&video.0, &aside).map_err(|e| format!("Can't save the recording: {e}"))?;
    video.0 = aside;
    self.say(format!("Deadlock has become choppy. Starting it again to record {} once more.", who.name));
    let again = self.close().and_then(|_| self.ready(file)).and_then(|shift| {
      self.say(format!("Recording {} once more. Leave Deadlock in front; come back here to stop.", who.name));
      self.view(who, part, shift, dir)
    });
    match again {
      Ok(second) if self.stalls < before => Ok(second),
      Ok(_) => Ok((video, start, cuts)),
      Err(e) => {
        log::warn!("{}: the choppy recording is kept: {e}", who.name);
        Ok((video, start, cuts))
      }
    }
  }

  /// Closes Deadlock while it has a replay on: it is asked to go, and ended if it doesn't.
  fn close(&mut self) -> Result<(), String> {
    if self.playing().is_none() {
      return Err(GONE.into());
    }
    // It may be gone before its log is read, so whether it answered says nothing.
    let _ = front().and_then(|_| self.run(&["quit"]));
    let asked = Instant::now();
    let mut ended = false;
    while let Some(game) = window() {
      let waited = asked.elapsed();
      if waited > Duration::from_secs(60) {
        return Err("Deadlock didn't close.".into());
      }
      if waited > Duration::from_secs(20) && !ended {
        log::warn!("Deadlock didn't close when asked, so it is ended");
        ended = true;
        end(game);
      }
      self.wait(0.25)?;
    }
    self.log = Log::default();
    self.shift = None;
    // Steam doesn't start a game it still counts as running.
    self.wait(5.0)
  }

  /// One recording, not kept yet, the frame of it that `from` is on, and the ticks that were left out of it.
  fn view(&mut self, who: &Who, Part { from, to, tps, .. }: Part, shift: u32, dir: &Path) -> Result<Viewed, String> {
    let mut done: Vec<(Take, Scratch, u32)> = vec![];
    self.stalls = 0.0;
    let who = &Who { cuts: alive_cuts(from, to, tps, &who.cuts, &who.revives, &self.pauses), ..who.clone() };
    for (i, mut take) in takes(from, to, tps, &who.cuts, &self.pauses).into_iter().enumerate() {
      let path = dir.join(format!("{}.take{i}.mp4", who.slot));
      let (video, start) = self.take(who, &mut take, tps, shift, &path)?;
      done.push((take, video, start));
    }
    let cuts = left_out(from, to, done.iter().map(|d| &d.0));
    if done.len() == 1 && (done[0].0.from, done[0].0.to) == (from, to) {
      let (_, video, start) = done.remove(0);
      return Ok((video, start, cuts));
    }
    // Places are worked out from the moment's start each time, so rounding never adds up.
    let place = |tick: u32| frames_in(tick - from, tps);
    let black = |a: u32, b: u32| Piece { video: None, from: 0, frames: place(b) - place(a) };
    let mut pieces = vec![];
    let mut at = from;
    for (take, video, start) in &done {
      if place(take.from) > place(at) {
        pieces.push(black(at, take.from));
      }
      // The first is kept from its own first frame, so it needn't be encoded again.
      let before = if pieces.is_empty() { *start } else { 0 };
      pieces.push(Piece { video: Some(&video.0), from: start - before, frames: before + place(take.to) - place(take.from) });
      at = take.to;
    }
    if place(to) > place(at) {
      pieces.push(black(at, to));
    }
    let start = done.first().filter(|d| place(d.0.from) == 0).map_or(0, |d| d.2);
    let all = Scratch(dir.join(format!("{}.part.mp4", who.slot)));
    stitch(&pieces, &all.0)?;
    Ok((all, start, cuts))
  }

  /// Records one take, and the frame of it that its first tick is on. Loses its cuts if they can't be blacked out.
  fn take(&mut self, who: &Who, take: &mut Take, tps: f64, shift: u32, raw: &Path) -> Result<(Scratch, u32), String> {
    let (from, to) = (take.from, take.to);
    let seconds = (to - from) as f64 / tps;
    let lead = (LEAD_S * tps) as u32;
    let first = from.saturating_sub(lead).max(shift + 1);
    // The bar of replay controls goes, and the minimap shows what the player's own team sees instead of everyone.
    self.run(&["demo_timescale 1", "citadel_hide_replay_hud 1", "hud_minimap_spectator_fow_team_view_target_team"])?;
    let first = match self.past_rift(first, tps, shift)? {
      Some(at) => at,
      None => {
        self.jump(first - shift)?;
        first
      }
    };
    // A jump puts the camera back, so the player is chosen after it, and the replay plays up to the moment.
    let follow = format!("spec_player {}", who.seat);
    self.run(&[&follow, "citadel_hud_visible 0", &format!("demo_step_tick {}", from.saturating_sub(first + 1).max(1))])?;
    let at = self.stepped(LEAD_S + 10.0)?;
    if at.abs_diff(from) > 1 {
      return Err(format!("Deadlock stopped at tick {at} instead of {from}, so {} wouldn't line up with the other views.", who.name));
    }
    if who.cuts.iter().any(|c| c.1 == from) {
      // They were dead until now, and may not have been there to follow.
      self.run(&[&follow])?;
    }
    // For the HUD to go and the picture to come to rest.
    self.wait(0.5)?;

    let mut capture = Capture::start(window().ok_or("Deadlock was closed.")?, raw)?;
    self.wait(1.0)?;
    self.run(&["citadel_hud_visible 1", "demo_resume"])?;
    let stopped = self.stops(seconds + TAIL_S)?;
    if stopped.is_some_and(|at| at + 1 < to) {
      return Err(format!("The replay was paused while {} was being recorded, so that view wasn't kept. Record it again.", who.name));
    }
    self.run(&["demo_pause"])?;
    let end = match stopped {
      Some(at) => Some(at),
      // Where the match itself is paused by now, Deadlock may not say so again.
      None if self.pauses.iter().any(|p| p.0 + 2 >= to && p.0 <= to + tps as u32) => None,
      None => Some(self.paused(5.0)?),
    };
    capture.finish()?;
    if end.is_some_and(|end| end + 1 < to) {
      return Err(format!("Deadlock played too slowly while {} was being recorded. Try again.", who.name));
    }
    let start = first_change(raw)?.ok_or_else(|| format!("The picture never moved while recording {}.", who.name))?;
    let frames = frames(raw)?;
    if (frames as f64) < start as f64 + seconds * FPS as f64 {
      return Err(format!("The recording of {} came out too short. Try again.", who.name));
    }
    // Only for whether to record it again, so a recording isn't lost over it.
    let stalls = stalls(raw, start).unwrap_or_else(|e| {
      log::warn!("{}: {e}", who.name);
      0.0
    });
    self.stalls = self.stalls.max(stalls);
    log::info!("{}: ticks {at} to {end:?}, {frames} frames, tick {from} on frame {start}, {stalls:.1} stalls a second", who.name);
    #[cfg(test)]
    println!("{}: ticks {at} to {end:?}, {frames} frames, tick {from} on frame {start}, {stalls:.1} stalls a second", who.name);
    if !take.cuts.is_empty() {
      let place = |tick: u32| start + frames_in(tick - from, tps);
      let places: Vec<_> = take.cuts.iter().map(|&(a, b)| (place(a), place(b))).collect();
      if let Err(e) = blank(raw, &places) {
        // A recording with too much in it is better than none.
        log::warn!("{}: the time dead is still in the recording: {e}", who.name);
        take.cuts.clear();
      }
    }
    capture.keep();
    Ok((Scratch(raw.to_path_buf()), start))
  }

  /// Goes to a tick of the replay's own, and pauses there.
  fn jump(&mut self, demo: u32) -> Result<(), String> {
    self.run(&["demo_pause", &format!("demo_gototick {demo}")])?;
    self.until("Demo Skipping finished", 60.0)?.ok_or("Deadlock didn't jump to the moment.")?;
    self.wait(0.5)
  }

  /// When a rift is there at a tick, plays up to that tick from before the rift came, so that it is seen. The tick it
  /// got to. None when there is no rift, or that didn't work: a recording without it is better than none.
  fn past_rift(&mut self, to: u32, tps: f64, shift: u32) -> Result<Option<u32>, String> {
    let Some(from) = rift_before(to, tps, &self.rifts, &self.pauses).filter(|f| *f > shift) else { return Ok(None) };
    self.jump(from - shift)?;
    let seconds = (to - from) as f64 / tps;
    self.run(&[&format!("demo_timescale {FAST}"), &format!("demo_step_tick {}", to - from)])?;
    // Long enough for one that doesn't go any faster.
    let line = self.until(STEPPED, seconds + 10.0)?;
    self.run(&["demo_timescale 1", "demo_pause"])?;
    self.wait(0.5)?;
    let at = line.and_then(|l| number_after(&l, STEPPED));
    log::info!("Played from {from} for the rift, to {at:?} of {to}");
    // Enough has to be left for the camera to settle.
    Ok(at.filter(|at| at.abs_diff(to) as f64 <= tps / 2.0))
  }

  /// Lets the replay play. The game's tick if it pauses before the time is up.
  fn stops(&mut self, seconds: f64) -> Result<Option<u32>, String> {
    let end = Instant::now() + Duration::from_secs_f64(seconds);
    loop {
      let left = end.saturating_duration_since(Instant::now()).as_secs_f64();
      if left == 0.0 {
        return Ok(None);
      }
      self.wait(left.min(0.25))?;
      if self.playing().is_none() {
        return Err(GONE.into());
      }
      while let Some(line) = self.log.unread.pop_front() {
        if let Some(tick) = number_after(&line, PAUSED) {
          // The last frame may still be on its way to the video.
          self.wait(0.3)?;
          return Ok(Some(tick));
        }
      }
    }
  }

  /// The game's tick a step has just ended on. It has a line of its own, which a pause of the match doesn't write.
  fn stepped(&mut self, seconds: f64) -> Result<u32, String> {
    let line = self.until(STEPPED, seconds)?.ok_or("Deadlock didn't play up to the moment.")?;
    number_after(&line, STEPPED).ok_or_else(|| "Deadlock didn't say where it paused.".into())
  }

  /// The game's tick the replay has just paused on.
  fn paused(&mut self, seconds: f64) -> Result<u32, String> {
    let line = self.until(PAUSED, seconds)?.ok_or("Deadlock didn't pause the replay.")?;
    number_after(&line, PAUSED).ok_or_else(|| "Deadlock didn't say where it paused.".into())
  }

  /// Has Deadlock run commands, and waits for its log to say it did.
  fn run(&mut self, commands: &[&str]) -> Result<(), String> {
    if self.playing().is_none() {
      return Err(GONE.into());
    }
    if Some(unsafe { GetForegroundWindow() }) != window() {
      return Err("Deadlock wasn't in front any more, so the recording stopped.".into());
    }
    write_cfg("synergy_run.cfg", &format!("{}\n", commands.join("\n")))?;
    self.log.unread.clear();
    press(F11);
    // Said before the commands run, so what they answer comes after it. What `echo` says never reaches the log.
    self.until("execing synergy_run", 5.0)?.map(|_| ()).ok_or_else(|| "Deadlock didn't answer. In its console, type: exec synergy_setup. Then record again.".into())
  }

  /// The next line of the log with `what` in it.
  fn until(&mut self, what: &str, seconds: f64) -> Result<Option<String>, String> {
    let end = Instant::now() + Duration::from_secs_f64(seconds);
    loop {
      if self.playing().is_none() {
        return Err(GONE.into());
      }
      while let Some(line) = self.log.unread.pop_front() {
        if line.contains(what) {
          return Ok(Some(line));
        }
      }
      if Instant::now() > end {
        return Ok(None);
      }
      self.wait(0.005)?;
    }
  }

  fn wait(&self, seconds: f64) -> Result<(), String> {
    let end = Instant::now() + Duration::from_secs_f64(seconds);
    loop {
      if self.stop.load(Ordering::Relaxed) {
        return Err("Recording stopped.".into());
      }
      let left = end.saturating_duration_since(Instant::now());
      if left.is_zero() {
        return Ok(());
      }
      std::thread::sleep(left.min(Duration::from_millis(50)));
    }
  }

  /// Puts the HUD back. When Deadlock isn't in front that waits for F11, which is left doing only this.
  fn tidy(&mut self) {
    self.stop.store(false, Ordering::Relaxed);
    let hud = ["demo_timescale 1", "citadel_hud_visible 1", "citadel_hide_replay_hud 0"];
    if window().is_some() {
      let _ = self.run(&hud);
    }
    let _ = write_cfg("synergy_run.cfg", &hud.join("\n"));
  }
}

fn write_cfg(name: &str, text: &str) -> Result<(), String> {
  fs::write(Path::new(GAME).join("cfg").join(name), text).map_err(|e| format!("Can't write to Deadlock's cfg folder: {e}"))
}

// The game's log

const PAUSED: &str = "CGameRules - paused on tick ";
const STEPPED: &str = "Demo paused at engine time ";

/// The number right after some words in a line.
fn number_after(line: &str, what: &str) -> Option<u32> {
  let rest = line.split_once(what)?.1;
  rest[..rest.find(|c: char| !c.is_ascii_digit()).unwrap_or(rest.len())].parse().ok()
}

#[derive(Default)]
struct Log {
  at: u64,
  rest: Vec<u8>,
  unread: std::collections::VecDeque<String>,
  /// What the game last switched to: a replay, the hideout, a match.
  state: Option<String>,
}

impl Log {
  /// Takes in what is new. A log last written before the game started is an earlier game's.
  fn read(&mut self, started: SystemTime) {
    let Ok(mut f) = File::open(Path::new(GAME).join("console.log")) else { return };
    let Ok(meta) = f.metadata() else { return };
    if meta.modified().is_ok_and(|m| m < started) {
      *self = Self::default();
      return;
    }
    if meta.len() < self.at {
      *self = Self::default();
    }
    let mut new = vec![];
    if f.seek(SeekFrom::Start(self.at)).is_err() || f.read_to_end(&mut new).is_err() {
      return;
    }
    self.at += new.len() as u64;
    self.take(&new);
  }

  fn take(&mut self, new: &[u8]) {
    self.rest.extend_from_slice(new);
    while let Some(end) = self.rest.iter().position(|b| *b == b'\n') {
      let line = String::from_utf8_lossy(&self.rest[..end]).trim_end().to_string();
      self.rest.drain(..=end);
      // On its way elsewhere counts as gone.
      if line.contains("CHostStateMgr::QueueNewRequest(") {
        self.state = Some("Loading".into());
      } else if let Some((_, to)) = line.split_once("[HostStateManager] Host activate: ") {
        self.state = Some(to.to_string());
      }
      self.unread.push_back(line);
    }
  }
}

// Its window

fn process<T>(window: HWND, f: impl FnOnce(windows_sys::Win32::Foundation::HANDLE) -> Option<T>) -> Option<T> {
  // SAFETY: the handle is checked, used only in `f`, and closed once.
  unsafe {
    let mut id = 0;
    GetWindowThreadProcessId(window, &mut id);
    let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, id);
    if handle.is_null() {
      return None;
    }
    let out = f(handle);
    CloseHandle(handle);
    out
  }
}

fn window() -> Option<HWND> {
  unsafe extern "system" fn each(window: HWND, found: LPARAM) -> BOOL {
    // SAFETY: `found` is the Option below, alive for the whole of EnumWindows.
    unsafe {
      if IsWindowVisible(window) == 0 {
        return 1;
      }
      let ours = process(window, |p| {
        let mut name = [0u16; 1024];
        let mut n = name.len() as u32;
        (QueryFullProcessImageNameW(p, 0, name.as_mut_ptr(), &mut n) != 0).then(|| String::from_utf16_lossy(&name[..n as usize]))
      })
      .is_some_and(|path| path.to_ascii_lowercase().ends_with(r"\deadlock.exe"));
      if ours {
        *(found as *mut Option<HWND>) = Some(window);
      }
      !ours as BOOL
    }
  }
  let mut found: Option<HWND> = None;
  // SAFETY: EnumWindows returns only once it is done with `found`.
  unsafe { EnumWindows(Some(each), &mut found as *mut _ as LPARAM) };
  found
}

fn started(window: HWND) -> Option<SystemTime> {
  process(window, |p| {
    let mut t = [FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 }; 4];
    let [a, b, c, d] = &mut t;
    // SAFETY: four FILETIMEs to write to.
    if unsafe { GetProcessTimes(p, a, b, c, d) } == 0 {
      return None;
    }
    // Tenths of a microsecond since 1601.
    let ticks = ((t[0].dwHighDateTime as u64) << 32) | t[0].dwLowDateTime as u64;
    Some(UNIX_EPOCH + Duration::from_nanos(ticks.checked_sub(116_444_736_000_000_000)? * 100))
  })
}

/// How long Deadlock has been open.
fn open_for() -> Option<Duration> {
  window().and_then(started)?.elapsed().ok()
}

/// Whether a window is one of the app's own.
fn ours(window: HWND) -> bool {
  let mut id = 0;
  // SAFETY: one number to write to; a stale window only leaves it 0.
  unsafe { GetWindowThreadProcessId(window, &mut id) };
  id == std::process::id()
}

/// Ends the program a window is of, without asking it.
fn end(window: HWND) {
  // SAFETY: the handle is checked, and closed once.
  unsafe {
    let mut id = 0;
    GetWindowThreadProcessId(window, &mut id);
    let handle = OpenProcess(PROCESS_TERMINATE, 0, id);
    if !handle.is_null() {
      TerminateProcess(handle, 1);
      CloseHandle(handle);
    }
  }
}

/// The crash report Deadlock wrote in the last few minutes, if it did.
fn crash_report() -> Option<String> {
  let recent = |e: &fs::DirEntry| e.metadata().ok()?.modified().ok()?.elapsed().ok().filter(|ago| *ago < Duration::from_secs(300));
  let reports = fs::read_dir(Path::new(GAME).parent()?.join("bin").join("win64")).ok()?.flatten();
  let newest = reports.filter(|e| e.file_name().to_string_lossy().ends_with(".mdmp")).filter_map(|e| Some((recent(&e)?, e))).min_by_key(|(ago, _)| *ago)?;
  Some(newest.1.path().display().to_string())
}

/// Keeps the PC and its screen on for as long as it is held: nobody touches either during a long run.
struct Awake;

impl Awake {
  fn new() -> Self {
    // SAFETY: a plain call. It holds for the thread it is made on, which is the one that lets go of it.
    unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED) };
    Awake
  }
}

impl Drop for Awake {
  fn drop(&mut self) {
    // SAFETY: a plain call.
    unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
  }
}

/// Brings Deadlock to the front. Windows allows it as the app was just clicked.
fn front() -> Result<(), String> {
  let game = window().ok_or("Deadlock was closed.")?;
  for tries in 0..20 {
    // SAFETY: plain calls on a window handle; a stale one only fails.
    unsafe {
      if GetForegroundWindow() == game {
        std::thread::sleep(Duration::from_millis(500));
        return Ok(());
      }
      if IsIconic(game) != 0 {
        ShowWindow(game, SW_RESTORE);
      }
      // With nobody at the PC the app wasn't just clicked, and Windows refuses. It doesn't while Alt is held. Deadlock
      // isn't in front, so the key goes to another window, where Alt by itself does nothing.
      let held = tries >= 4;
      if held {
        key(ALT, 0);
      }
      SetForegroundWindow(game);
      if held {
        key(ALT, KEYEVENTF_KEYUP);
      }
    }
    std::thread::sleep(Duration::from_millis(250));
  }
  Err("Deadlock couldn't be brought to the front. Click its window, then record again.".into())
}

fn press(scan: u16) {
  for up in [0, KEYEVENTF_KEYUP] {
    key(scan, up);
    std::thread::sleep(Duration::from_millis(40));
  }
}

/// A key going down, or up.
fn key(scan: u16, up: u32) {
  let mut input: INPUT = unsafe { std::mem::zeroed() };
  input.r#type = INPUT_KEYBOARD;
  input.Anonymous.ki = KEYBDINPUT { wVk: 0, wScan: scan, dwFlags: KEYEVENTF_SCANCODE | up, time: 0, dwExtraInfo: 0 };
  // SAFETY: one INPUT of the size given.
  unsafe { SendInput(1, &input, size_of::<INPUT>() as i32) };
}

// The video and its sound, by ffmpeg

/// Evenly 60 a second and no frame that needs a later one: the player counts frames.
const ENCODE: [&str; 18] = ["-c:v", "h264_nvenc", "-preset", "p5", "-rc", "vbr", "-cq", "23", "-b:v", "0", "-maxrate", "18M", "-bufsize", "36M", "-g", "30", "-bf", "0"];
/// The colours are said as the graphics card writes them, or other players show them slightly off.
const COLOURS: &str = "setparams=range=tv:colorspace=smpte170m:color_primaries=bt709:color_trc=bt709";
const ENCODE_SOUND: [&str; 4] = ["-c:a", "aac", "-b:a", "192k"];
/// Has ffmpeg say when each of the first frames came, less its place in the video: when the video started, give or take
/// how late ffmpeg got to that frame. In millionths of a second since 1970.
const SAY_START: &str = "setpts='if(lt(N,30),print(RTCTIME-PTS*TB*1000000,16)*0)+PTS'";

pub(crate) fn ffmpeg() -> Command {
  let mut c = Command::new("ffmpeg");
  c.args(["-hide_banner", "-nostats", "-v", "error"]).creation_flags(NO_WINDOW);
  c
}

fn ffmpeg_ok() -> Result<(), String> {
  let out = ffmpeg().args(["-h", "filter=gfxcapture"]).output().map_err(|_| "Recording needs ffmpeg. In a terminal, run: winget install Gyan.FFmpeg. Then start the app again.")?;
  match String::from_utf8_lossy(&out.stdout).contains("hwnd") {
    true => Ok(()),
    false => Err("This ffmpeg is too old to record a window. In a terminal, run: winget upgrade Gyan.FFmpeg".into()),
  }
}

/// A window being recorded. Dropped before `keep`, its file is deleted.
struct Capture {
  child: Child,
  sound: Sound,
  path: PathBuf,
  kept: bool,
}

impl Capture {
  fn start(window: HWND, path: &Path) -> Result<Self, String> {
    let mut process = 0;
    // SAFETY: one number to write to; a stale window only leaves it 0.
    unsafe { GetWindowThreadProcessId(window, &mut process) };
    // Before the video, so there is sound from its first frame on.
    let sound = Sound::start(process, &path.with_extension("pcm")).map_err(|e| format!("Deadlock's sound can't be recorded: {e}"))?;
    let source = format!("gfxcapture=hwnd={}:capture_cursor=0:max_framerate={FPS}:width=-2:height=-2,{SAY_START},{COLOURS}", window as usize);
    let child = ffmpeg()
      .args(["-y", "-f", "lavfi", "-i", &source, "-r", &FPS.to_string(), "-fps_mode", "cfr"])
      .args(ENCODE)
      .arg(path)
      .stdin(Stdio::piped())
      .stdout(Stdio::null())
      .stderr(Stdio::piped())
      .spawn()
      .map_err(|e| format!("Can't start ffmpeg: {e}"))?;
    Ok(Self { child, sound, path: path.to_path_buf(), kept: false })
  }

  fn finish(&mut self) -> Result<(), String> {
    // It may have ended already, and then says why below.
    let _ = self.child.stdin.take().map(|mut i| i.write_all(b"q"));
    let end = Instant::now() + Duration::from_secs(15);
    let status = loop {
      match self.child.try_wait().map_err(|e| e.to_string())? {
        Some(status) => break status,
        None if Instant::now() > end => return Err("ffmpeg didn't finish the recording.".into()),
        None => std::thread::sleep(Duration::from_millis(20)),
      }
    };
    let mut why = String::new();
    if let Some(mut e) = self.child.stderr.take() {
      let _ = e.read_to_string(&mut why);
    }
    if !status.success() {
      return Err(format!("The window couldn't be recorded: {}", why.lines().last().unwrap_or("ffmpeg didn't say why")));
    }
    let first = self.sound.finish().map_err(|e| format!("Deadlock's sound couldn't be recorded: {e}"))?;
    let began = started_at(&why).ok_or("ffmpeg didn't say when the video started, so the sound can't be put to it.")?;
    // Nothing played at all is silence, not a recording without sound.
    add_sound(&self.path, &self.sound.path, first.map_or(0.0, |at| at - began))
  }

  fn keep(&mut self) {
    self.kept = true;
  }
}

impl Drop for Capture {
  fn drop(&mut self) {
    if !self.kept {
      let _ = self.child.kill();
      let _ = self.child.wait();
      let _ = fs::remove_file(&self.path);
    }
  }
}

/// When the video started, in seconds since 1970. The earliest it says: ffmpeg can only be late to a frame.
fn started_at(said: &str) -> Option<f64> {
  let times = said.lines().filter(|l| l.starts_with("[Eval @")).filter_map(|l| l.rsplit(' ').next()?.parse::<f64>().ok());
  times.min_by(f64::total_cmp).map(|t| t / 1e6)
}

/// Puts plain samples to a video, the first of them `late` seconds into it, or that long before it.
pub(crate) fn add_sound(video: &Path, samples: &Path, late: f64) -> Result<(), String> {
  let seconds = frames(video)? as f64 / FPS as f64;
  let place = match late >= 0.0 {
    true => format!("adelay={:.3}:all=1", late * 1000.0),
    false => format!("atrim=start={:.6},asetpts=PTS-STARTPTS", -late),
  };
  let out = video.with_extension("sound.mp4");
  let done = ffmpeg()
    .arg("-y")
    .arg("-i")
    .arg(video)
    .args(["-f", "f32le", "-ar", &sound::RATE.to_string(), "-ac", "2", "-i"])
    .arg(samples)
    .args(["-filter_complex", &format!("[1:a]{place},apad,atrim=end={seconds:.6}[s]"), "-map", "0:v", "-map", "[s]", "-c:v", "copy"])
    .args(ENCODE_SOUND)
    .arg(&out)
    .output()
    .map_err(|e| format!("Can't start ffmpeg: {e}"))?;
  let saved = match done.status.success() {
    true => fs::rename(&out, video).map_err(|e| format!("Can't save the recording: {e}")),
    false => Err(format!("The sound couldn't be put to the video: {}", String::from_utf8_lossy(&done.stderr).lines().last().unwrap_or("ffmpeg didn't say why"))),
  };
  if saved.is_err() {
    let _ = fs::remove_file(&out);
  }
  saved
}

/// The first frame that isn't the still picture the recording starts with.
fn first_change(path: &Path) -> Result<Option<u32>, String> {
  let (w, h) = SMALL;
  let out = ffmpeg()
    .args(["-t", &SEARCH_S.to_string(), "-i"])
    .arg(path)
    .args(["-vf", &format!("scale={w}:{h}:flags=area,format=gray"), "-f", "rawvideo", "-"])
    .output()
    .map_err(|e| format!("Can't start ffmpeg: {e}"))?;
  Ok(changed(&out.stdout, w * h))
}

fn changed(pictures: &[u8], size: usize) -> Option<u32> {
  let mut all = pictures.chunks_exact(size);
  let first = all.next()?;
  let apart = |p: &[u8]| p.iter().zip(first).map(|(a, b)| a.abs_diff(*b) as u64).sum::<u64>() as f64 / size as f64;
  all.position(|p| apart(p) > DIFFERENT).map(|i| i as u32 + 1)
}

/// How often a second the picture stalls in the first half minute after a frame, of the time it moves at all.
fn stalls(path: &Path, start: u32) -> Result<f64, String> {
  let (w, h) = (160, 72);
  let out = ffmpeg()
    .args(["-ss", &format!("{:.6}", start as f64 / FPS as f64), "-t", "30", "-i"])
    .arg(path)
    // The middle, without the HUD, most of which never moves.
    .args(["-an", "-vf", &format!("crop=iw/2:ih*0.45,scale={w}:{h}:flags=area,format=gray"), "-f", "rawvideo", "-"])
    .output()
    .map_err(|e| format!("Can't start ffmpeg: {e}"))?;
  if !out.status.success() {
    return Err("How even the recording is couldn't be told.".into());
  }
  let pictures: Vec<&[u8]> = out.stdout.chunks_exact(w * h).collect();
  let moved: Vec<f64> = pictures.windows(2).map(|p| p[0].iter().zip(p[1]).map(|(a, b)| a.abs_diff(*b) as u64).sum::<u64>() as f64 / (w * h) as f64).collect();
  Ok(stalled(&moved))
}

/// Stalls a second, by how far each picture is from the one before: those that moved less than half as far as the four
/// on either side of them did.
fn stalled(moved: &[f64]) -> f64 {
  let (mut stalls, mut moving) = (0, 0);
  for near in moved.windows(9) {
    let mut others = [near[0], near[1], near[2], near[3], near[5], near[6], near[7], near[8]];
    others.sort_by(f64::total_cmp);
    let usual = (others[3] + others[4]) / 2.0;
    if usual > 2.0 {
      moving += 1;
      stalls += u32::from(near[4] < 0.45 * usual);
    }
  }
  // Too little to go by.
  if moving < FPS * 2 { 0.0 } else { (stalls * FPS) as f64 / moving as f64 }
}

pub(crate) fn frames(path: &Path) -> Result<u32, String> {
  probe(path, "nb_frames")?.parse().map_err(|_| "The recording can't be read back.".into())
}

pub(crate) fn has_sound(path: &Path) -> Result<bool, String> {
  Ok(!probe_of(path, "a:0", "codec_name")?.is_empty())
}

/// What ffprobe says of a video.
fn probe(path: &Path, what: &str) -> Result<String, String> {
  probe_of(path, "v:0", what)
}

fn probe_of(path: &Path, stream: &str, what: &str) -> Result<String, String> {
  let out = Command::new("ffprobe")
    .creation_flags(NO_WINDOW)
    .args(["-v", "error", "-select_streams", stream, "-show_data_hash", "md5", "-show_entries", &format!("stream={what}"), "-of", "csv=p=0"])
    .arg(path)
    .output()
    .map_err(|e| format!("Can't start ffprobe: {e}"))?;
  Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn frames_in(ticks: u32, tps: f64) -> u32 {
  (ticks as f64 / tps * FPS as f64).round() as u32
}

/// The parts of some stretches that are between two ticks.
fn within(cuts: &[(u32, u32)], from: u32, to: u32) -> Vec<(u32, u32)> {
  cuts.iter().map(|&(a, b)| (a.max(from), b.min(to))).filter(|(a, b)| a < b).collect()
}

/// The parts of a video of `total` frames that are encoded again to leave out `cuts`. Each goes on to the next key
/// frame, from where the video can be copied as it is.
fn redone(cuts: &[(u32, u32)], keys: &[u32], total: u32) -> Vec<(u32, u32)> {
  let mut out: Vec<(u32, u32)> = vec![];
  for &(from, to) in cuts {
    let end = keys.iter().copied().find(|k| *k >= to).unwrap_or(total);
    match out.last_mut() {
      Some(last) if from <= last.1 => last.1 = last.1.max(end),
      _ => out.push((from, end)),
    }
  }
  out
}

/// Makes stretches of a video black and silent, which takes next to no space. They are in order, in frames. The video
/// stays as long as it was, so every view still has the same frame at the same place. The rest isn't encoded again,
/// unless the parts can't be one stream.
fn blank(video: &Path, cuts: &[(u32, u32)]) -> Result<(), String> {
  let run = |c: &mut Command| {
    let done = c.output().map_err(|e| format!("Can't start ffmpeg: {e}"))?;
    match done.status.success() {
      true => Ok(()),
      false => Err(String::from_utf8_lossy(&done.stderr).lines().last().unwrap_or("ffmpeg didn't say why").to_string()),
    }
  };
  let total = frames(video)?;
  let keys = key_frames(video)?;
  let [list, silent, out] = ["txt", "silent.mp4", "blank.mp4"].map(|end| video.with_extension(end));
  let mut parts: Vec<PathBuf> = vec![];
  let mut make = |again: &[(u32, u32)]| -> Result<bool, String> {
    let mut all: Vec<(u32, u32, bool)> = vec![];
    let mut at = 0;
    for &(from, to) in again {
      all.extend([(at, from, false), (from, to, true)]);
      at = to;
    }
    all.push((at, total, false));
    all.retain(|(a, b, _)| a < b);
    let mut names = String::new();
    let mut kinds = vec![];
    for (i, &(from, to, new)) in all.iter().enumerate() {
      let part = video.with_extension(format!("{i}.mp4"));
      if !parts.contains(&part) {
        parts.push(part.clone());
      }
      let mut c = ffmpeg();
      c.arg("-y");
      if from > 0 {
        // Encoding starts on the first frame after this, copying on the key frame before it.
        let off = if new { -0.5 } else { 0.5 };
        c.args(["-ss", &format!("{:.6}", (from as f64 + off) / FPS as f64)]);
      }
      c.arg("-i").arg(video).args(["-map", "0:v", "-frames:v", &(to - from).to_string()]);
      if new {
        let black: String = within(cuts, from, to).iter().map(|(a, b)| format!("drawbox=color=black:t=fill:enable='between(n,{},{})',", a - from, b - from - 1)).collect();
        c.args(["-vf", &format!("{black}setpts=N/({FPS}*TB)"), "-r", &FPS.to_string()]).args(ENCODE);
      } else {
        c.args(["-c", "copy", "-avoid_negative_ts", "make_zero"]);
      }
      run(c.arg(&part))?;
      if frames(&part)? != to - from {
        return Err("a part of it came out the wrong length".into());
      }
      kinds.push(probe(&part, "extradata_hash")?);
      names += &format!("file '{}'\n", part.file_name().unwrap_or_default().to_string_lossy());
    }
    if kinds.iter().any(|k| *k != kinds[0]) {
      return Ok(false);
    }
    fs::write(&list, names).map_err(|e| e.to_string())?;
    run(ffmpeg().args(["-y", "-f", "concat", "-i"]).arg(&list).args(["-c", "copy"]).arg(&silent))?;
    Ok(true)
  };
  let made = (|| {
    if !make(&redone(cuts, &keys, total))? && !make(&[(0, total)])? {
      return Err("its parts don't fit together".into());
    }
    if has_sound(video)? {
      // Faded for a moment at both ends, which would click otherwise. Each fade is on from the middle of the silence.
      let fades: Vec<String> = cuts
        .iter()
        .map(|&(a, b)| {
          let [a, b] = [a, b].map(|f| f as f64 / FPS as f64);
          let mid = (a + b) / 2.0;
          match b * FPS as f64 >= total as f64 - 0.5 {
            true => format!("afade=t=out:st={a:.6}:d=0.005"),
            false => format!("afade=t=out:st={a:.6}:d=0.005:enable='lt(t,{mid:.6})',afade=t=in:st={b:.6}:d=0.005:enable='gte(t,{mid:.6})'"),
          }
        })
        .collect();
      let c = &mut ffmpeg();
      c.arg("-y").arg("-i").arg(&silent).arg("-i").arg(video);
      run(c.args(["-filter_complex", &format!("[1:a]{}[s]", fades.join(",")), "-map", "0:v", "-map", "[s]", "-c:v", "copy"]).args(ENCODE_SOUND).arg(&out))?;
    } else {
      fs::rename(&silent, &out).map_err(|e| e.to_string())?;
    }
    if frames(&out)? != total {
      return Err("it came out the wrong length".into());
    }
    fs::rename(&out, video).map_err(|e| e.to_string())
  })();
  for f in parts.iter().chain([&list, &silent, &out]) {
    let _ = fs::remove_file(f);
  }
  made
}

/// The frames of a video that need no earlier one.
fn key_frames(path: &Path) -> Result<Vec<u32>, String> {
  let out = Command::new("ffprobe")
    .creation_flags(NO_WINDOW)
    .args(["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=flags", "-of", "csv=p=0"])
    .arg(path)
    .output()
    .map_err(|e| format!("Can't start ffprobe: {e}"))?;
  Ok(String::from_utf8_lossy(&out.stdout).lines().enumerate().filter(|(_, l)| l.starts_with('K')).map(|(i, _)| i as u32).collect())
}

/// Some frames of a video, or black and silence.
struct Piece<'a> {
  video: Option<&'a Path>,
  from: u32,
  frames: u32,
}

/// One video of several pieces. A first one from its video's start isn't encoded again, unless they can't all be one
/// stream. The sound is, a little: it doesn't cut on frames. Where one has none there is silence.
fn stitch(pieces: &[Piece], out: &Path) -> Result<(), String> {
  let run = |c: &mut Command| {
    let done = c.output().map_err(|e| format!("Can't start ffmpeg: {e}"))?;
    match done.status.success() {
      true => Ok(()),
      false => Err(format!("The parts of the recording couldn't be joined: {}", String::from_utf8_lossy(&done.stderr).lines().last().unwrap_or("ffmpeg didn't say why"))),
    }
  };
  let any = pieces.iter().find_map(|p| p.video);
  let (w, h) = match any {
    Some(video) => probe(video, "width,height")?.split_once(',').map(|(w, h)| (w.to_string(), h.to_string())).ok_or("The recording can't be read back.")?,
    None => ("1920".into(), "1080".into()),
  };
  let parts: Vec<PathBuf> = (0..pieces.len()).map(|i| out.with_extension(format!("{i}.mp4"))).collect();
  let [list, silent] = ["txt", "silent.mp4"].map(|end| out.with_extension(end));
  let made = (|| {
    for (i, (p, part)) in pieces.iter().zip(&parts).enumerate() {
      let c = &mut ffmpeg();
      c.arg("-y");
      match (p.video, any) {
        (Some(video), _) if i == 0 && p.from == 0 => c.arg("-i").arg(video).args(["-an", "-c", "copy"]),
        (Some(video), _) => c.arg("-i").arg(video).args(["-an", "-vf", &format!("trim=start_frame={},setpts=PTS-STARTPTS,scale={w}:{h}", p.from), "-r", &FPS.to_string()]).args(ENCODE),
        // Made of a picture of the recording, so it says the same of its colours and fits the rest.
        (None, Some(video)) => c.arg("-i").arg(video).args(["-an", "-vf", &format!("trim=end_frame=1,drawbox=color=black:t=fill,loop=loop=-1:size=1,setpts=N/({FPS}*TB)"), "-r", &FPS.to_string()]).args(ENCODE),
        (None, None) => c.args(["-f", "lavfi", "-i", &format!("color=black:s={w}x{h}:r={FPS},format=yuv420p,{COLOURS}")]).args(ENCODE),
      };
      run(c.args(["-frames:v", &p.frames.to_string()]).arg(part))?;
      if frames(part)? != p.frames {
        return Err("The parts of the recording didn't join properly, so nothing was changed.".into());
      }
    }
    let kinds = parts.iter().map(|p| probe(p, "extradata_hash")).collect::<Result<Vec<_>, _>>()?;
    if kinds.iter().all(|k| *k == kinds[0]) {
      let names: String = parts.iter().map(|p| format!("file '{}'\n", p.file_name().unwrap_or_default().to_string_lossy())).collect();
      fs::write(&list, names).map_err(|e| format!("Can't save the recording: {e}"))?;
      run(ffmpeg().args(["-y", "-f", "concat", "-i"]).arg(&list).args(["-c", "copy"]).arg(&silent))?;
    } else {
      let c = &mut ffmpeg();
      c.arg("-y");
      for p in &parts {
        c.arg("-i").arg(p);
      }
      run(c.args(["-filter_complex", &format!("concat=n={}:v=1", parts.len()), "-r", &FPS.to_string()]).args(ENCODE).arg(&silent))?;
    }
    let c = &mut ffmpeg();
    c.arg("-y").arg("-i").arg(&silent);
    let mut filters = String::new();
    let mut inputs = 0;
    for (i, p) in pieces.iter().enumerate() {
      let [from, long] = [p.from, p.frames].map(|f| f as f64 / FPS as f64);
      match p.video {
        Some(video) if has_sound(video)? => {
          inputs += 1;
          c.arg("-i").arg(video);
          filters += &format!("[{inputs}:a]atrim=start={from:.6},asetpts=PTS-STARTPTS,aresample={},aformat=channel_layouts=stereo,apad", sound::RATE);
        }
        _ => filters += &format!("anullsrc=r={}:cl=stereo", sound::RATE),
      }
      filters += &format!(",atrim=end={long:.6}");
      // Faded for a moment where they meet, which would click otherwise.
      if i > 0 {
        filters += ",afade=t=in:d=0.005";
      }
      if i + 1 < pieces.len() {
        filters += &format!(",afade=t=out:st={:.6}:d=0.005", (long - 0.005).max(0.0));
      }
      filters += &format!("[s{i}];");
    }
    if inputs == 0 {
      fs::rename(&silent, out).map_err(|e| format!("Can't save the recording: {e}"))?;
    } else {
      let all: String = (0..pieces.len()).map(|i| format!("[s{i}]")).collect();
      run(c.args(["-filter_complex", &format!("{filters}{all}concat=n={}:v=0:a=1[s]", pieces.len()), "-map", "0:v", "-map", "[s]", "-c:v", "copy"]).args(ENCODE_SOUND).arg(out))?;
    }
    match frames(out)? == pieces.iter().map(|p| p.frames).sum::<u32>() {
      true => Ok(()),
      false => Err("The parts of the recording didn't join properly, so nothing was changed.".into()),
    }
  })();
  for f in parts.iter().chain([&list, &silent]) {
    let _ = fs::remove_file(f);
  }
  made
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_recording_is_asked_for_by_its_place() {
    let place = Some(("157210409.dem".to_string(), 2967, 5527, 11));
    assert_eq!(asked_view("/157210409.dem%2F2967%2F5527%2F11"), place);
    assert_eq!(asked_view("/157210409.dem/2967/5527/11"), place);
    for bad in ["/", "/157210409.dem", "/157210409.dem/2967/5527", "/157210409.dem/2967/5527/300", "/157210409.dem/a/5527/1"] {
      assert_eq!(asked_view(bad), None, "{bad}");
    }
    // Any more of a path stays in the name, which replay_path refuses.
    assert!(replay_path(&asked_view("/..%2F..%2Fx.dem/1/2/3").unwrap().0).is_err());
  }

  #[test]
  fn the_log_says_what_is_playing() {
    let mut log = Log::default();
    log.take(b"12/22 23:03:25 [HostStateManager] Host activate: Playing Demo (replays/1.dem)\r\n12/22 [Demo] Demo Ski");
    assert_eq!(log.state.as_deref(), Some("Playing Demo (replays/1.dem)"));
    log.take(b"pping finished at tick 5\n");
    assert!(log.unread.back().unwrap().ends_with("Demo Skipping finished at tick 5"));
    log.take(b"12/22 [HostStateManager] CHostStateMgr::QueueNewRequest( Loading (street), 4 )\n");
    assert_eq!(log.state.as_deref(), Some("Loading"));
  }

  /// Drives Deadlock for real, so only by hand: set RECORD to file|from|to|slot=seat,slot=seat|folder, and REST to the
  /// found start-end to go on from recordings in the folder, RIFTS to from-to of those there were, SINCE to a tick to record only from there, CUTS to from-to,from-to for ticks to leave out, and PAUSES to those of them the match was paused in, then
  /// `cargo test for_real -- --ignored --nocapture`.
  #[test]
  #[ignore]
  fn for_real() {
    let what = std::env::var("RECORD").unwrap();
    let [file, from, to, people, dir] = what.split('|').collect::<Vec<_>>()[..] else { panic!("RECORD has five parts") };
    let (from, to): (u32, u32) = (from.parse().unwrap(), to.parse().unwrap());
    let stretches = |name: &str| -> Vec<(u32, u32)> { std::env::var(name).iter().flat_map(|c| c.split(',')).map(|c| c.split_once('-').unwrap()).map(|(a, b)| (a.parse().unwrap(), b.parse().unwrap())).collect() };
    let rest = stretches("REST").first().copied();
    let cuts = stretches("CUTS");
    let people: Vec<Who> = people.split(',').map(|p| p.split_once('=').unwrap()).map(|(slot, seat)| Who { slot: slot.parse().unwrap(), seat: seat.parse().unwrap(), name: format!("seat {seat}"), rest: rest.is_some(), front: rest.is_some(), until: None, since: std::env::var("SINCE").ok().map(|t| t.parse().unwrap()), cuts: cuts.clone(), revives: vec![] }).collect();
    let told = Channel::new(|m| {
      println!("{m:?}");
      Ok(())
    });
    let stop = AtomicBool::new(false);
    let mut game = Game::new(&stop, &told, stretches("PAUSES"), stretches("RIFTS"), None);
    let began = Instant::now();
    let result = game.record(file, Part { from, to, found_from: rest.map_or(from, |r| r.0), found: rest.map_or(to, |r| r.1), tps: 64.0 }, &people, Path::new(dir));
    game.tidy();
    println!("{result:?} in {:.1}s", began.elapsed().as_secs_f64());
    result.unwrap();
  }

  #[test]
  fn a_stall_is_a_frame_that_moves_far_less_than_those_round_it() {
    let even = vec![10.0; 608];
    assert_eq!(stalled(&even), 0.0);
    // One each half second.
    let mut choppy = even.clone();
    choppy.iter_mut().skip(15).step_by(30).for_each(|m| *m = 1.0);
    assert_eq!(stalled(&choppy), 2.0);
    // A still picture doesn't stall, and slowing down isn't one.
    assert_eq!(stalled(&vec![0.1; 608]), 0.0);
    assert_eq!(stalled(&(0..608).map(|i| 30.0 - i as f64 / 25.0).collect::<Vec<_>>()), 0.0);
    assert_eq!(stalled(&[]), 0.0);
  }

  /// Says how choppy real recordings are: set STALLS to their paths, with | between them.
  #[test]
  #[ignore]
  fn counts_stalls() {
    for path in std::env::var("STALLS").unwrap().split('|').map(Path::new) {
      let json: Recorded = serde_json::from_slice(&fs::read(path.with_extension("json")).unwrap()).unwrap();
      println!("{} {:.2}", path.display(), stalls(path, json.start).unwrap());
    }
  }

  /// Cuts a real recording in two and joins it again: set JOIN to a recording's path, and WITH to another's to take the
  /// second part from that.
  #[test]
  #[ignore]
  fn joins() {
    let whole = PathBuf::from(std::env::var("JOIN").unwrap());
    let out = std::env::temp_dir().join("synergy-join-test.mp4");
    let with = std::env::var("WITH").map_or(whole.clone(), PathBuf::from);
    let rest = frames(&with).unwrap() - 317;
    stitch(&[Piece { video: Some(&whole), from: 0, frames: 317 }, Piece { video: Some(&with), from: 317, frames: rest }], &out).unwrap();
    assert_eq!(frames(&out).unwrap(), frames(&with).unwrap());
    println!("{}", out.display());
  }

  /// Leaves stretches out of a copy of a real recording: set BLANK to its path, and CUTS to from-to,from-to in frames.
  #[test]
  #[ignore]
  fn blanks() {
    let whole = PathBuf::from(std::env::var("BLANK").unwrap());
    let cuts: Vec<(u32, u32)> = std::env::var("CUTS").unwrap().split(',').map(|c| c.split_once('-').unwrap()).map(|(a, b)| (a.parse().unwrap(), b.parse().unwrap())).collect();
    let out = std::env::temp_dir().join("synergy-blank-test.mp4");
    fs::copy(&whole, &out).unwrap();
    blank(&out, &cuts).unwrap();
    assert_eq!(frames(&out).unwrap(), frames(&whole).unwrap());
    assert_eq!(has_sound(&out).unwrap(), has_sound(&whole).unwrap());
    println!("{}", out.display());
  }

  /// Makes one video of a real recording's parts with black between them: set STITCH to its path. It plays as the
  /// recording does, but for the black.
  #[test]
  #[ignore]
  fn stitches() {
    let whole = PathBuf::from(std::env::var("STITCH").unwrap());
    let out = std::env::temp_dir().join("synergy-stitch-test.mp4");
    let video = Some(whole.as_path());
    let rest = frames(&whole).unwrap() - 700;
    let pieces = [Piece { video, from: 0, frames: 317 }, Piece { video: None, from: 0, frames: 283 }, Piece { video, from: 600, frames: 100 }, Piece { video, from: 700, frames: rest }];
    stitch(&pieces, &out).unwrap();
    assert_eq!(frames(&out).unwrap(), frames(&whole).unwrap());
    assert_eq!(has_sound(&out).unwrap(), has_sound(&whole).unwrap());
    println!("{}", out.display());
  }

  #[test]
  fn a_death_ends_a_take_and_the_respawn_starts_another() {
    let take = |from, to| Take { from, to, cuts: vec![] };
    // Dead at 900, back up at 2500, in a clip of 0 to 3600.
    let all = takes(0, 3600, 64.0, &[(1028, 2500)], &[]);
    assert_eq!(all, [take(0, 1028), take(2500, 3600)]);
    assert_eq!(left_out(0, 3600, all.iter()), [(1028, 2500)]);
    // Not back before the end, however soon that is.
    assert_eq!(takes(0, 1100, 64.0, &[(1028, 1100)], &[]), [take(0, 1028)]);
    // Dead at the start.
    assert_eq!(takes(0, 900, 64.0, &[(0, 100)], &[]), [take(100, 900)]);
    // Dead all the way.
    assert_eq!(takes(0, 900, 64.0, &[(0, 900)], &[]), []);
    assert_eq!(left_out(0, 900, [].iter()), [(0, 900)]);
    assert_eq!(takes(0, 900, 64.0, &[], &[]), [take(0, 900)]);
  }

  #[test]
  fn someone_pulled_in_is_only_recorded_from_where_the_clip_was_extended() {
    let part = Part { from: 0, to: 2800, found_from: 0, found: 1500, tps: 64.0 };
    let who = |since, cuts: &[(u32, u32)]| from_since(&Who { slot: 1, seat: 2, name: "a".into(), rest: true, front: false, until: None, since, cuts: cuts.to_vec(), revives: vec![] }, part);
    let ticks = |w: &Who| takes(part.from, part.to, part.tps, &w.cuts, &[]).iter().map(|t| (t.from, t.to)).collect::<Vec<_>>();
    assert_eq!(ticks(&who(Some(1500), &[])), [(1500, 2800)]);
    assert_eq!(ticks(&who(None, &[])), [(0, 2800)]);
    // Nothing before it matters, and one who is dead there is recorded from the respawn.
    let dead = who(Some(1500), &[(100, 900), (1200, 2000)]);
    assert_eq!(dead.cuts, [(0, 1500), (1500, 2000)]);
    assert_eq!(ticks(&dead), [(2000, 2800)]);
    // Older recordings have no such tick.
    assert!(serde_json::from_str::<Recorded>(r#"{"slot":1,"start":9,"to":5,"cuts":[]}"#).unwrap().since.is_none());
  }

  #[test]
  fn a_rift_that_is_there_already_is_played_from_before_it_came() {
    let rifts = [(46597, 51723), (51723, 53067), (74364, 79490)];
    assert_eq!(rift_before(52000, 64.0, &rifts, &[]), Some(51659));
    assert_eq!(rift_before(47000, 64.0, &rifts, &[]), Some(46533));
    // One that comes while it is recorded is seen anyway, and one that is gone isn't there.
    assert_eq!(rift_before(46000, 64.0, &rifts, &[]), None);
    assert_eq!(rift_before(53067, 64.0, &rifts, &[]), None);
    // A step doesn't get past a pause of the match.
    assert_eq!(rift_before(52000, 64.0, &rifts, &[(51800, 51900)]), None);
    // Both the call and the opening.
    assert_eq!(rift_before(52000, 64.0, &[(46597, 53067), (51723, 53067)], &[]), Some(46533));
  }

  #[test]
  fn what_the_page_asks_for_is_read() {
    let part: Part = serde_json::from_str(r#"{"from":5,"to":90,"foundFrom":20,"found":80,"tps":64}"#).unwrap();
    assert_eq!((part.from, part.found_from, part.found), (5, 20, 80));
    let who: Who = serde_json::from_str(r#"{"slot":1,"seat":7,"name":"7BBA53","rest":true,"front":true,"until":20,"since":null,"cuts":[]}"#).unwrap();
    assert!(who.front && who.until == Some(20) && who.seat == 7);
    // Without their number nobody is followed: the name can be taken for someone else's.
    assert!(serde_json::from_str::<Who>(r#"{"slot":1,"name":"a","rest":true,"since":null,"cuts":[]}"#).is_err());
    // Older recordings start where the moment was found.
    let old = Had::of(serde_json::from_str(r#"{"slot":1,"start":9,"to":null,"cuts":[]}"#).unwrap(), part);
    assert_eq!((old.from, old.begins, old.end), (20, 20, 80));
  }

  /// Puts a real recording's second part on after its first, as when a clip is extended at its start: set JOIN to its path.
  #[test]
  #[ignore]
  fn puts_a_start_on() {
    let whole = PathBuf::from(std::env::var("JOIN").unwrap());
    let all = frames(&whole).unwrap();
    for first in [Some(whole.as_path()), None] {
      let out = std::env::temp_dir().join("synergy-front-test.mp4");
      fs::copy(&whole, &out).unwrap();
      let old = out.clone();
      replace(&out, &[Piece { video: first, from: 0, frames: 317 }, Piece { video: Some(&old), from: 317, frames: all - 317 }]).unwrap();
      assert_eq!(frames(&out).unwrap(), all);
      assert_eq!(has_sound(&out).unwrap(), has_sound(&whole).unwrap());
    }
  }

  #[test]
  fn a_revive_is_played_through_but_no_take_starts_in_it() {
    // Down from 1000 to 1192, three seconds, in a clip that is recorded in one take.
    let revives = [(1000, 1192)];
    assert_eq!(alive_cuts(0, 3600, 64.0, &[], &revives, &[]), []);
    // A take that would have Deadlock follow them while they are down starts 2.5 seconds after they are up.
    assert_eq!(alive_cuts(1150, 3600, 64.0, &[], &revives, &[]), [(1150, 1352)]);
    assert_eq!(takes(1150, 3600, 64.0, &alive_cuts(1150, 3600, 64.0, &[], &revives, &[]), &[])[0].from, 1352);
    // So does one after a wait that is jumped over, and it is one stretch that is left out.
    assert_eq!(alive_cuts(0, 3600, 64.0, &[(200, 1200)], &revives, &[]), [(200, 1352)]);
    // They are followed before they fall.
    assert_eq!(alive_cuts(1100, 3600, 64.0, &[], &revives, &[]), []);
    let who: Who = serde_json::from_str(r#"{"slot":1,"seat":7,"name":"a","rest":false,"since":null,"cuts":[]}"#).unwrap();
    assert!(who.revives.is_empty());
  }

  #[test]
  fn merged_clips_are_joined_by_their_ticks() {
    let source = |own, from, to, gaps: &[(u32, u32)]| Source::of(PathBuf::new(), own, Recorded { slot: 1, start: 40, from: Some(from), to: Some(to), since: None, cuts: vec![], gaps: gaps.to_vec() }, from, to);
    // Two that overlap: the first for as long as it goes on.
    assert_eq!(plan(0, 3000, &[source(false, 0, 1000, &[]), source(false, 900, 2000, &[])]), [(0, 1000, Some(0)), (1000, 2000, Some(1)), (2000, 3000, None)]);
    // Two with nothing between them, and one that starts after the clip does.
    assert_eq!(plan(0, 2000, &[source(false, 1500, 2000, &[]), source(false, 200, 1000, &[])]), [(0, 200, None), (200, 1000, Some(1)), (1000, 1500, None), (1500, 2000, Some(0))]);
    // What one lacks in the middle another can have.
    assert_eq!(plan(0, 2000, &[source(true, 0, 2000, &[(800, 1200)]), source(false, 700, 1000, &[])]), [(0, 800, Some(0)), (800, 1000, Some(1)), (1000, 1200, None), (1200, 2000, Some(0))]);
    assert_eq!(plan(0, 2000, &[]), [(0, 2000, None)]);
    // Joined again, it is all its own: the clips it was made of have nothing it lacks.
    let again = [source(false, 0, 1000, &[]), source(true, 0, 2000, &[(1000, 1500)]), source(false, 1500, 2000, &[])];
    assert!(!gains(&plan(0, 2000, &again), &again));
    assert!(gains(&plan(0, 2000, &again[..1]), &again[..1]));
    // Older recordings have no gaps.
    assert!(serde_json::from_str::<Recorded>(r#"{"slot":1,"start":9,"to":5,"cuts":[]}"#).unwrap().gaps.is_empty());
  }

  /// Joins two halves of a real recording with a gap between them, as when two clips are merged: set JOIN to its path
  /// and TICKS to the ticks it is of, from-to.
  #[test]
  #[ignore]
  fn joins_merged_clips() {
    let whole = PathBuf::from(std::env::var("JOIN").unwrap());
    let (from, to): (u32, u32) = std::env::var("TICKS").unwrap().split_once('-').map(|(a, b)| (a.parse().unwrap(), b.parse().unwrap())).unwrap();
    let dir = std::env::temp_dir().join("synergy-merge-test");
    let mid = (from + to) / 2;
    let view = |from, to, since| Recorded { slot: 1, start: 41, from: Some(from), to: Some(to), since, cuts: vec![], gaps: vec![] };
    let sources = [Source::of(whole.clone(), false, view(from, mid - 64, None), from, mid), Source::of(whole.clone(), false, view(from, to, Some(mid + 64)), from, to)];
    let part = Part { from, to, found_from: from, found: to, tps: 64.0 };
    let made = join(&dir, 1, part, &sources, &[], &[]).unwrap().unwrap();
    assert_eq!((made.start, made.to, made.since, &made.gaps[..]), (41, Some(to), None, &[(mid - 64, mid + 64)][..]));
    assert_eq!(frames(&dir.join("1.mp4")).unwrap(), 41 + frames_in(to - from, 64.0));
    // The whole of it over that: nothing is missing any more.
    let sources = [Source::of(dir.join("1.mp4"), true, made, from, to), Source::of(whole, false, view(from, to, None), from, to)];
    let made = join(&dir, 1, part, &sources, &[], &[]).unwrap().unwrap();
    assert!(made.gaps.is_empty());
    println!("{}", dir.join("1.mp4").display());
  }

  #[test]
  fn only_long_waits_and_pauses_are_jumped_over() {
    let short = [(500, 700)];
    assert_eq!(takes(0, 3600, 64.0, &short, &[]), [Take { from: 0, to: 3600, cuts: short.to_vec() }]);
    assert_eq!(takes(0, 3600, 64.0, &short, &short).len(), 2);
    // Back up for less than a second before the end.
    let all = takes(0, 3600, 64.0, &[(1000, 3580)], &[]);
    assert_eq!(left_out(0, 3600, all.iter()), [(1000, 3600)]);
  }

  #[test]
  fn reads_the_ticks_the_log_gives() {
    assert_eq!(number_after("12/23 18:49:19 [Demo] Demo paused at engine time 51670, demo tick 48833", STEPPED), Some(51670));
    assert_eq!(number_after("12/23 18:49:19 CGameRules - paused on tick 51670", PAUSED), Some(51670));
    assert_eq!(number_after("12/23 18:49:20 CGameRules - unpaused on tick 51670, pause duration was 0 ticks", PAUSED), None);
  }

  #[test]
  fn cuts_are_kept_to_what_is_recorded() {
    assert_eq!(within(&[(5, 20), (30, 40), (50, 60)], 10, 35), [(10, 20), (30, 35)]);
  }

  #[test]
  fn encodes_again_up_to_the_next_key_frame() {
    let keys = [0, 30, 60, 90, 120];
    assert_eq!(redone(&[(40, 65)], &keys, 150), [(40, 90)]);
    assert_eq!(redone(&[(40, 60)], &keys, 150), [(40, 60)]);
    assert_eq!(redone(&[(10, 65), (80, 95)], &keys, 150), [(10, 120)]);
    assert_eq!(redone(&[(100, 150)], &keys, 150), [(100, 150)]);
  }

  #[test]
  fn older_recordings_have_no_cuts() {
    let old: Recorded = serde_json::from_str(r#"{"slot":11,"start":40}"#).unwrap();
    assert!(old.cuts.is_empty() && old.to.is_none());
  }

  /// Records a window for some seconds, with its sound: set WINDOW to its handle and TO to a file.
  #[test]
  #[ignore]
  fn captures() {
    let window: usize = std::env::var("WINDOW").unwrap().parse().unwrap();
    let mut capture = Capture::start(window as HWND, Path::new(&std::env::var("TO").unwrap())).unwrap();
    std::thread::sleep(Duration::from_secs(8));
    capture.finish().unwrap();
    assert!(has_sound(&capture.path).unwrap());
    capture.keep();
  }

  #[test]
  fn the_video_started_when_the_least_late_frame_says() {
    assert_eq!(started_at("[Eval @ 0a] 3000000.000000\n[Eval @ 0b] 2500000.000000\nother 1\n"), Some(2.5));
    assert_eq!(started_at("it broke"), None);
  }

  #[test]
  fn finds_the_first_moving_frame() {
    let mut p = vec![100u8; 40];
    p[10] = 104; // Noise.
    p[30..].fill(130);
    assert_eq!(changed(&p, 10), Some(3));
    assert_eq!(changed(&p[..30], 10), None);
  }
}
