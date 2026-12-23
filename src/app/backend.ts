import { Channel, convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Assets } from "../replay/to-match";
import { VERSION } from "../replay/version";
import type { Match } from "../workspace/match";
import type { Saved } from "../workspace/work";

// Everything asked of the Rust side (src-tauri/src). Each rejects with a sentence to show.

/** False in a plain browser, where there is no replays folder to reach. */
export const inApp = isTauri();

export interface Replay {
  file: string;
  size: number;
  /** Milliseconds since 1970. */
  modified: number;
  /** Read before, so it opens at once. */
  parsed: boolean;
}
export interface Downloaded {
  file: string;
  /** Bytes Valve sent, and the size of the .dem. */
  sent: number;
  size: number;
  seconds: number;
}
/** The fields of deadlock-api's match history that are shown. */
export interface HistoryMatch {
  match_id: number;
  hero_id: number;
  start_time: number;
  /** 1 a normal game, 4 Street Brawl. */
  game_mode: number;
  match_mode: number;
  player_team: number;
  match_result: number;
  player_kills: number;
  player_deaths: number;
  player_assists: number;
  net_worth: number;
  match_duration_s: number;
}
export interface SteamPlayer {
  account_id: number;
  personaname: string;
  avatar: string;
}

export const listReplays = () => invoke<Replay[]>("list_replays", { version: VERSION });
export function downloadReplay(matchId: number, told: (done: number, total: number | null) => void) {
  const onProgress = new Channel<{ done: number; total: number | null }>();
  onProgress.onmessage = (p) => told(p.done, p.total);
  return invoke<Downloaded>("download_replay", { matchId, onProgress });
}
export const cancelDownload = () => invoke<void>("cancel_download");
export const playerMatches = (accountId: number) => invoke<HistoryMatch[]>("player_matches", { accountId });
export const findPlayers = (name: string) => invoke<SteamPlayer[]>("find_players", { name });

/** Whether Valve has the replay now; null when that isn't known without a scarce lookup. */
export const hasReplay = (matchId: number) => invoke<boolean | null>("has_replay", { matchId });

export const replayUrl = (file: string) => convertFileSrc(file, "replay");
export async function loadParsed(file: string): Promise<Match | null> {
  const bytes = await invoke<ArrayBuffer>("load_parsed", { file, version: VERSION });
  return bytes.byteLength ? (JSON.parse(new TextDecoder().decode(bytes)) as Match) : null;
}
/** Games read before whose replay has been deleted since. They still open. */
export const gamesWithoutReplay = () => invoke<string[]>("games_without_replay", { version: VERSION });
export const loadKept = (name: "clips" | "found") => invoke<string | null>("load_kept", { name });
export const saveKept = (name: "clips" | "found", json: string) => invoke<void>("save_kept", { name, json });
export const setFullscreen = (on: boolean) => getCurrentWindow().setFullscreen(on);
export const saveParsed = (file: string, json: string) => invoke<void>("save_parsed", { file, version: VERSION, json });

/** The notes and cuts made on a replay before. */
export async function loadWork(file: string): Promise<Saved[]> {
  const saved: unknown = JSON.parse((await invoke<string | null>("load_work", { file })) ?? "[]");
  if (!Array.isArray(saved)) throw new Error("its file isn't a list");
  return saved as Saved[];
}
export const saveWork = (file: string, json: string) => invoke<void>("save_work", { file, json });

let kept: Promise<Assets> | null = null;
/** Names and pictures of heroes and items. Asked for once, and again after a failure. */
export function assets(): Promise<Assets> {
  kept ??= invoke<Assets>("assets").catch((e: unknown) => {
    kept = null;
    throw e;
  });
  return kept;
}
