//! outeranomaly.gg: the ranked teams and their tournament games. Only ever reads.
//!
//! Signing in is the site's own page in a window of ours. Its session cookie stays where the window's browser keeps
//! it, and is read from there for each request. The page of one tournament (GET /api/tournaments/:id) is not asked
//! for: opening it makes the site save that event's teams and places.

use std::time::Duration;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};

use crate::api::{Http, why};

const COOKIE: &str = "__Host-dsm_session";
const WINDOW: &str = "sign-in";
const TOP: usize = 8;

fn site() -> String {
  // Another address to test against, never in a release.
  let test = if cfg!(debug_assertions) { std::env::var("SITE_URL").ok() } else { None };
  test.unwrap_or_else(|| "https://outeranomaly.gg".into())
}

#[derive(Serialize)]
pub struct SiteError {
  /// Signing in, or as someone else, would help.
  sign_in: bool,
  text: String,
}

fn failed(text: impl Into<String>) -> SiteError {
  SiteError { sign_in: false, text: text.into() }
}

/// The session, if there is one. Waits for the window's thread, so only async commands may call it.
fn session(app: &AppHandle) -> Option<String> {
  let url: Url = site().parse().ok()?;
  let cookies = app.get_webview_window("main")?.cookies_for_url(url).ok()?;
  cookies.iter().find(|c| c.name() == COOKIE).map(|c| c.value().to_string())
}

async fn get<T: DeserializeOwned>(app: &AppHandle, http: &Http, path: &str) -> Result<T, SiteError> {
  let token = session(app).ok_or(SiteError { sign_in: true, text: "Sign in to see your site's teams.".into() })?;
  let request = http.site.get(format!("{}/api/{path}", site())).header("Cookie", format!("{COOKIE}={token}"));
  let response = request.send().await.map_err(|e| failed(format!("Can't reach outeranomaly.gg: {}", why(&e))))?;
  match response.status().as_u16() {
    200 => response.json().await.map_err(|e| failed(format!("The site's answer couldn't be read: {}", why(&e)))),
    401 => Err(SiteError { sign_in: true, text: "Your sign-in has run out. Sign in again.".into() }),
    403 => Err(SiteError { sign_in: true, text: "This account can't see the site's teams. It needs a team, coach or admin role.".into() }),
    code => Err(failed(format!("The site answered {code}. Try again in a minute."))),
  }
}

/// Opens the site's sign-in and waits for it. False when the window was closed first.
#[tauri::command]
pub async fn site_sign_in(app: AppHandle) -> Result<bool, String> {
  if let Some(open) = app.get_webview_window(WINDOW) {
    let _ = open.set_focus();
    return Err("The sign-in window is already open.".into());
  }
  let before = session(&app);
  let url: Url = format!("{}/api/auth/discord?next=/", site()).parse().map_err(|_| "Bad address")?;
  WebviewWindowBuilder::new(&app, WINDOW, WebviewUrl::External(url)).title("Sign in to outeranomaly.gg").inner_size(520.0, 760.0).build().map_err(|e| format!("Can't open the sign-in window: {e}"))?;
  while let Some(window) = app.get_webview_window(WINDOW) {
    let now = session(&app);
    if now.is_some() && now != before {
      let _ = window.destroy();
      return Ok(true);
    }
    let _ = tauri::async_runtime::spawn_blocking(|| std::thread::sleep(Duration::from_millis(500))).await;
  }
  Ok(false)
}

// What is read of the site's answers, and all that is passed on.

#[derive(Serialize, Deserialize)]
pub struct Team {
  id: i64,
  name: String,
  /// A data: URL.
  image: Option<String>,
  rank: i64,
}

/// The top of the site's team ranking.
#[tauri::command]
pub async fn site_teams(app: AppHandle, http: State<'_, Http>) -> Result<Vec<Team>, SiteError> {
  #[derive(Deserialize)]
  struct Answer {
    teams: Vec<Team>,
  }
  let mut teams = get::<Answer>(&app, &http, "customs/teams").await?.teams;
  teams.sort_by_key(|t| t.rank);
  teams.truncate(TOP);
  Ok(teams)
}

#[derive(Serialize, Deserialize)]
pub struct Tournament {
  id: i64,
  name: String,
  /// The tournament this is a qualifier of.
  parent_id: Option<i64>,
  /// Match IDs.
  game_ids: Vec<u64>,
}

#[tauri::command]
pub async fn site_tournaments(app: AppHandle, http: State<'_, Http>) -> Result<Vec<Tournament>, SiteError> {
  get(&app, &http, "tournaments").await
}

#[derive(Serialize, Deserialize)]
pub struct Player {
  account_id: i64,
  team: i64,
  hero_id: i64,
}

#[derive(Serialize, Deserialize)]
pub struct Game {
  /// The match ID.
  game_id: u64,
  started_at: String,
  duration_s: f64,
  /// The team's side.
  side: i64,
  won: i64,
  /// None when the other side isn't a team on the site.
  opponent: Option<i64>,
  players: Vec<Player>,
}

#[derive(Serialize, Deserialize)]
pub struct TeamName {
  name: String,
  image: Option<String>,
}

#[derive(Serialize, Deserialize)]
pub struct TeamGames {
  games: Vec<Game>,
  /// Every team, by ID.
  teams: std::collections::HashMap<String, TeamName>,
}

/// What the site measures a match's players against for their AIR so far, in a game of this many seconds. Null when it
/// has nothing to go by; an error when it doesn't have the match.
#[tauri::command]
pub async fn site_norms(app: AppHandle, http: State<'_, Http>, match_id: u64, length: f64) -> Result<Value, SiteError> {
  Ok(get::<Value>(&app, &http, &format!("game-states/{match_id}/norms?length={length}")).await?["norms"].take())
}

/// Every team game of one team, tournament or not.
#[tauri::command]
pub async fn site_team_games(app: AppHandle, http: State<'_, Http>, team_id: u32) -> Result<TeamGames, SiteError> {
  get(&app, &http, &format!("customs/teams/{team_id}/scout")).await
}
