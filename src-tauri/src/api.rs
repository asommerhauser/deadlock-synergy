//! deadlock-api.com: where replays are, players' matches, and the names and pictures of heroes and items.

use std::error::Error;
use std::fs;
use std::time::Duration;

use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;
use tauri::{Manager, State};

const API: &str = "https://api.deadlock-api.com/v1";
/// deadlock-api refuses requests without a User-Agent.
const AGENT: &str = "replay-app/1.0";
/// Heroes and items change with game updates.
const ASSETS_AGE: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Clone)]
pub struct Http {
  api: reqwest::Client,
  /// No time limit on the whole, as a replay is hundreds of MB, only on silence. Follows no redirects.
  pub valve: reqwest::Client,
  /// Carries a sign-in, so it follows no redirects either.
  pub site: reqwest::Client,
}

impl Http {
  pub fn new() -> reqwest::Result<Self> {
    let client = || reqwest::Client::builder().user_agent(AGENT).connect_timeout(Duration::from_secs(15)).read_timeout(Duration::from_secs(30));
    let here = || client().redirect(reqwest::redirect::Policy::none());
    Ok(Self { api: client().timeout(Duration::from_secs(60)).build()?, valve: here().build()?, site: here().timeout(Duration::from_secs(60)).build()? })
  }

  /// None when the API has nothing there.
  pub async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<Option<T>, String> {
    let response = self.api.get(format!("{API}/{path}")).send().await.map_err(|e| format!("Can't reach the Deadlock API: {}", why(&e)))?;
    match response.status().as_u16() {
      200 => response.json().await.map(Some).map_err(|e| format!("The Deadlock API's answer couldn't be read: {}", why(&e))),
      404 => Ok(None),
      429 => Err("The Deadlock API is limiting lookups right now. It allows only a few an hour for games it hasn't stored. Try again later.".into()),
      code => Err(format!("The Deadlock API answered {code}. Try again later.")),
    }
  }
}

/// The reason at the bottom of a network error, without the address.
pub fn why(e: &reqwest::Error) -> String {
  let mut at: &dyn Error = e;
  while let Some(next) = at.source() {
    at = next;
  }
  at.to_string()
}

#[tauri::command]
pub async fn player_matches(http: State<'_, Http>, account_id: u32) -> Result<Vec<Value>, String> {
  Ok(http.get(&format!("players/{account_id}/match-history")).await?.unwrap_or_default())
}

#[tauri::command]
pub async fn find_players(http: State<'_, Http>, name: String) -> Result<Vec<Value>, String> {
  let name = percent_encoding::utf8_percent_encode(&name, percent_encoding::NON_ALPHANUMERIC);
  Ok(http.get(&format!("players/steam-search?limit=8&search_query={name}")).await?.unwrap_or_default())
}

/// When a match started, as the API writes it: "2024-04-29 06:28:34", in UTC. None for one it doesn't have, as most
/// private lobbies.
#[tauri::command]
pub async fn match_started(http: State<'_, Http>, match_id: u64) -> Result<Option<String>, String> {
  let found: Option<Vec<Value>> = http.get(&format!("matches/metadata?match_ids={match_id}&include_info=true&limit=1")).await?;
  Ok(found.and_then(|list| list.first()?.get("start_time")?.as_str().map(String::from)))
}

#[derive(Serialize)]
pub struct Assets {
  heroes: Value,
  items: Value,
}

/// Kept on the PC and fetched again once a day; the kept ones do when the API can't be reached.
#[tauri::command]
pub async fn assets(app: tauri::AppHandle, http: State<'_, Http>) -> Result<Assets, String> {
  let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("assets");
  let one = async |name: &str, path: &str| -> Result<Value, String> {
    let file = dir.join(name);
    let kept = || fs::read(&file).ok().and_then(|b| serde_json::from_slice::<Value>(&b).ok());
    let fresh = fs::metadata(&file).and_then(|m| m.modified()).is_ok_and(|t| t.elapsed().is_ok_and(|age| age < ASSETS_AGE));
    if fresh && let Some(value) = kept() {
      return Ok(value);
    }
    match http.get::<Value>(path).await {
      Ok(Some(value)) if value.is_array() => {
        let _ = crate::parsed::write(&file, value.to_string().as_bytes());
        Ok(value)
      }
      other => kept().ok_or_else(|| format!("Can't get the names of heroes and items. {}", other.err().unwrap_or_default())),
    }
  };
  Ok(Assets { heroes: one("heroes.json", "assets/heroes").await?, items: one("items.json", "assets/items/by-type/upgrade").await? })
}
