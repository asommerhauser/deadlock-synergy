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
/** When a match started, in ms. Null for one deadlock-api doesn't have, as most private lobbies. */
export async function matchStarted(matchId: number): Promise<number | null> {
  // "2024-04-29 06:28:34", in UTC.
  const said = await invoke<string | null>("match_started", { matchId });
  return (said && Date.parse(`${said.replace(" ", "T")}Z`)) || null;
}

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
/** A player's recorded view, and the video's frame the moment starts on. */
export interface Recorded {
  slot: number;
  start: number;
  /** The tick that frame is of: the clip can start earlier or later since. */
  from: number;
  /** The tick it was recorded up to. */
  to: number;
  /** The tick it was recorded from, when only the part a clip was extended by was. */
  since: number | null;
  /** Ticks left out of it, as the player was dead or the match paused. The video is black there. */
  cuts: [number, number][];
  /** Ticks in the middle that nothing is recorded of yet: it was joined from the recordings of clips that were merged, and these are between two of them. Black too, until the rest is recorded. */
  gaps?: [number, number][];
}
// Recordings are kept by where the moment started and ended as found.
export const listViews = (file: string, from: number, found: number) => invoke<Recorded[]>("list_views", { file, from, found });
/** Every moment of a replay that has recordings, and whose views they are. */
export const listRecorded = (file: string) => invoke<{ from: number; found: number; slots: number[] }[]>("list_recorded", { file });
/** Recordings read at once, and the bytes asked for at a time. They are up to 160 MB, and whatever has been asked for is brought whole even when it is stopped, so in one go everything else would wait for them. */
const PIECE = 8 << 20;
const AT_ONCE = 3;
let reading = 0;
const queue: (() => void)[] = [];
/** A recording. Fetched, not a command: serve in record.rs says why. Once `signal` stops it, it isn't read any more, or not at all if its turn hadn't come. */
export async function loadView(file: string, from: number, found: number, slot: number, signal?: AbortSignal): Promise<Blob> {
  if (reading < AT_ONCE) reading++;
  // Whoever is done hands over its place.
  else await new Promise<void>((go) => queue.push(go));
  try {
    const url = convertFileSrc([file, from, found, slot].join("/"), "view");
    const pieces: Blob[] = [];
    for (;;) {
      signal?.throwIfAborted();
      const at = pieces.length * PIECE;
      const got = await fetch(`${url}?${at}-${at + PIECE}`, { signal });
      if (!got.ok) throw new Error(await got.text());
      const piece = await got.blob();
      pieces.push(piece);
      if (piece.size < PIECE) return new Blob(pieces, { type: "video/mp4" });
    }
  } finally {
    const next = queue.shift();
    if (next) next();
    else reading--;
  }
}
/** Joins what the clips at `parts`, each where it was found from and to, have of a player's view into the recording of the clip they were merged into. `cuts`: as in `Ask`. Null: they have nothing of it. */
/** The players whose recording of a merged clip would gain from those of the clips at `parts`. */
export const joinableViews = (file: string, part: Ask["part"], parts: [number, number][]) => invoke<number[]>("joinable_views", { file, part, parts });
export const joinView = (file: string, part: Ask["part"], parts: [number, number][], slot: number, cuts: [number, number][], pauses: [number, number][]) =>
  invoke<Recorded | null>("join_view", { file, part, parts, slot, cuts, pauses });
/** `seat`: the player's number in Deadlock, which is told to follow them by it: a name that starts with digits it takes for a number, and follows someone else. `rest`: only what is missing at the end of the recording there is, and with `front` at its start too. `until`: where to stop, when only what is before the clip's old start is wanted. `rifts`: when each was there. `since`: where to start when there is none to go on from; null for the moment's start. `cuts`: ticks to leave out, `pauses` included. `revives`: deaths a Rejuvenator ends, which are played through. */
export interface Ask {
  file: string;
  part: { from: number; to: number; foundFrom: number; found: number; tps: number };
  pauses: [number, number][];
  rifts: [number, number][];
  people: { slot: number; seat: number; name: string; rest: boolean; front: boolean; until: number | null; since: number | null; cuts: [number, number][]; revives: [number, number][] }[];
}
/** Rejects with why, and whether Deadlock is still there for another: `Failed` in record.rs. */
export function recordViews({ file, part, pauses, rifts, people }: Ask, told: (p: { text: string; view: Recorded | null }) => void) {
  const onProgress = new Channel<{ text: string; view: Recorded | null }>();
  onProgress.onmessage = told;
  return invoke<void>("record_views", { file, part, pauses, rifts, people, onProgress });
}
export const cancelRecording = () => invoke<void>("cancel_recording");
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

// Saving a sequence as a video, one at a time. It is written as it is made, and only has its name once it is whole.
export const startExport = (name: string) => invoke<void>("start_export", { name });
export const writeExport = (data: Uint8Array, position: number) => invoke<void>("write_export", data, { headers: { position: String(position) } });
/** Puts the sound to it. Says where it was saved. */
export const finishExport = (frames: number, sound: object[]) => invoke<string>("finish_export", { frames, sound });
export const cancelExport = () => invoke<void>("cancel_export");
export const showExport = (path: string) => invoke<void>("show_export", { path });
