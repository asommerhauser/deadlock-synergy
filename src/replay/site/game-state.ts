// The game-state timeline of one match: what was on the map and where everyone was, at any moment.
// Built from a recorded broadcast or a .dem (apps/api lib/game-state.ts) and read only by the site's
// map viewer. One JSON file per match, a few MB before compression.
//
// How it stays small:
// - Things that sit still (crates, camp creeps, towers, pickups) are stored once with their position
//   and a list of lives: when each one appeared and when it was taken. A respawn timer at any moment
//   is just "the next life's start minus now"; nothing is sampled.
// - Things with a number that moves (tower health, the game's own camp timers) keep change points.
// - Things that move (players, lane waves) are sampled on a fixed step and delta-coded, so a player
//   standing still costs a run of zeros.
//
// Times are ticks of the recording (GameState.tps a second) unless a field says "clock": then it is
// seconds on the in-game clock, which is what the game's own timers count in.

export const GAME_STATE_VERSION = 5;

/** 0 Hidden King (Amber, in-game team 2), 1 Archmother (Sapphire, team 3). */
export type GsTeam = 0 | 1;

export type GsKind =
  // farm
  | "crate"
  | "tough_crate"
  | "statue"
  | "neutral"
  | "sinner"
  // pickups (bridge buffs are GameState.spawners)
  | "urn"
  | "rift"
  | "rejuv"
  // objectives
  | "guardian"
  | "walker"
  | "base_guardian"
  | "shrine"
  | "patron"
  | "mid_boss"
  | "other";

export interface GsObject {
  kind: GsKind;
  /** The game's own name for it ("neutral_plant_strong", "casting_powerup_pickup"), when known. */
  sub?: string;
  team?: GsTeam;
  lane?: number;
  /** Index into GameState.camps, for camp creeps and Sinner's Sacrifices. */
  camp?: number;
  x: number;
  y: number;
  z: number;
  /**
   * Each time it was on the map: [appeared, gone (null: still there at the end), who took it (player slot; -1: nobody),
   * souls it paid out]. The taker of a camp creep or a Sinner's Sacrifice is the player whose last hit it was; of
   * anything else, the player nearest when it went.
   */
  lives: [number, number | null, number, number][];
  /** Health change points [tick, health, full health], objectives only. Full health grows through a match. */
  hp?: [number, number, number][];
}

export interface GsCamp {
  x: number;
  y: number;
  z: number;
  /** 1 small, 2 medium, 3 large, by its strongest creep; "vault" Sinner's Sacrifice; "mid" the mid boss. */
  tier: 1 | 2 | 3 | "vault" | "mid";
  /** The game's own respawn timer: [tick it changed, clock second the camp comes back at, or -1 while it is up]. */
  timer: [number, number][];
}

/** A spot a bridge buff drops on. */
export interface GsSpawner {
  x: number;
  y: number;
  z: number;
  /** The game's own timer: [tick it changed, clock second of the next drop]. */
  next: [number, number][];
  /** Each buff that sat on it: [dropped, taken (null: still there at the end), which ("casting", "gun", "movement", "survival"; "" unknown), player slot nearest when it went (-1: nobody close)]. */
  drops: [number, number | null, string, number][];
}

/** One lane wave of troopers, sampled once a second from `from`. */
export interface GsWave {
  team: GsTeam;
  lane: number;
  from: number;
  /** Centre of the troopers still alive, delta-coded. */
  x: number[];
  y: number[];
  /** How many are alive, delta-coded. */
  n: number[];
}

/** A lane: its zip line's route across the map, and how far along it each side has pushed. */
export interface GsLane {
  lane: number;
  /** The zip line's points [x, y], from Hidden King's base to Archmother's. */
  path: [number, number][];
  /**
   * Where the two sides meet, in world units along `path`: one value a second from GameState.first, delta-coded.
   * A side's front trooper pushes it on and it stays there until the other side's pushes it back. -1 before
   * the lane's first wave.
   */
  front: number[];
}

/** A soul orb shot by the side it was meant to be kept from: [tick, denier's player slot, x, y of the orb]. */
export type GsDeny = [number, number, number, number];

/**
 * A lane trooper that died: [tick, index into GameState.waves, x, y, player slot whose last hit it was (-1: no
 * hero's, so nobody was paid for it), souls it paid out].
 */
export type GsTrooper = [number, number, number, number, number, number];

/**
 * Where a soul gain came from. The game sends no such thing in a replay (its per-source counters stay empty), so
 * each change of a player's net worth is matched to what happened around them just before (apps/api
 * lib/game-state.ts). "objective" is every reward a side shares (guardians, walkers, the urn, the mid boss);
 * "other" is the few souls a second every player gets from the middle of a match on, and whatever matched
 * nothing; "death" is what dying took. A golden statue gives a buff, never souls.
 */
export const GS_SOURCES = ["trooper", "deny", "camp1", "camp2", "camp3", "sinner", "crate", "tough_crate", "kill", "objective", "other", "death"] as const;
export type GsSource = (typeof GS_SOURCES)[number];
/** A change of a player's net worth: [tick, souls (negative: lost), index into GS_SOURCES]. */
export type GsGain = [number, number, number];

export const GS_STATS = ["souls", "kills", "deaths", "assists", "last_hits", "denies", "level", "hp", "max_hp", "hero_damage", "healing", "objective_damage", "unspent"] as const;
export type GsStat = (typeof GS_STATS)[number];

/** An item a player held: [tick it was bought, tick it was gone (null: kept to the end), item id, the item it was built into (0: sold)]. */
export type GsItem = [number, number | null, number, number];
/** An ability point spent: [tick, ability id, 0 the unlock, else the tier it bought (1 to 3)]. */
export type GsSkill = [number, number, number];
/** An item imbued onto an ability: [tick, item id, ability id]. */
export type GsImbue = [number, number, number];

/**
 * The game's own running totals of a player, which it only gives out once a match is over (its post-match details):
 * a row at every third minute to 15:00, then every fifth, and one at the end. `clock` is the match clock in
 * seconds; the powers are what they were then, the rest totals so far. What a replay shows by the second is in
 * GsPlayer.stats; this has what it doesn't.
 */
export const GS_POST = ["clock", "hero_damage", "healing", "mitigated", "shielding", "heal_prevented", "damage_taken", "creep_kills", "neutral_kills", "shots_hit", "shots_missed", "bullets_hit", "headshots", "weapon_power", "spirit_power"] as const;
export type GsPost = (typeof GS_POST)[number];

export interface GsPlayer {
  team: GsTeam;
  account_id: number;
  name: string;
  hero_id: number;
  lane: number;
  /** The order players came to the server in, which is their order within a lane on the game's top bar. */
  seat: number;
  /** Movement: one sample every GameState.step ticks, the first at sample index `from`. Delta-coded world units. */
  from: number;
  x: number[];
  y: number[];
  z: number[];
  /** Facing, 0-255 for 0-360 degrees counter-clockwise from +x. Delta-coded. */
  yaw: number[];
  /** One value a second from GameState.first, delta-coded. */
  stats: Record<GsStat, number[]>;
  /** [died, back up (null: still down at the end)]. */
  dead: [number, number | null][];
  /**
   * When the other side could see them, by the game's own fog of war: [came into view, went out of it (null: still
   * in view at the end)]. A fallen player counts as out of view.
   */
  seen: [number, number | null][];
  /** Every change of their net worth after the horn, in tick order. */
  gains: GsGain[];
  items: GsItem[];
  skills: GsSkill[];
  imbues: GsImbue[];
  /** Rows of GS_POST, by the clock. Empty when the recording stops before the match's results. */
  post: number[][];
}

export interface GameState {
  v: typeof GAME_STATE_VERSION;
  match_id: number | null;
  map: string;
  /** The minimap's world bounds: [min x, min y, max x, max y]. */
  bounds: [number, number, number, number];
  tps: number;
  first: number;
  last: number;
  /** The clock second at tick 0 would be -start_clock: clock(t) = (t - paused ticks before t) / tps - start_clock. Null: the match never started. */
  start_clock: number | null;
  /** Paused stretches [from, to]. */
  pauses: [number, number][];
  winner: GsTeam | null;
  /** Ticks between movement samples. */
  step: number;
  players: GsPlayer[];
  objects: GsObject[];
  camps: GsCamp[];
  spawners: GsSpawner[];
  waves: GsWave[];
  lanes: GsLane[];
  denies: GsDeny[];
  troopers: GsTrooper[];
}

/** How far along a path each of its points is. */
export function pathLengths(path: readonly (readonly [number, number])[]): number[] {
  const out = [0];
  for (let i = 1; i < path.length; i++) out.push(out[i - 1]! + Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1]));
  return out;
}

/** How far along a path the point of it nearest (x, y) is. */
export function alongPath(path: readonly (readonly [number, number])[], lengths: readonly number[], x: number, y: number): number {
  let best = 0;
  let bestD = Infinity;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1]!;
    const dx = path[i]![0] - ax;
    const dy = path[i]![1] - ay;
    const f = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    const d = (ax + dx * f - x) ** 2 + (ay + dy * f - y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = lengths[i - 1]! + f * (lengths[i]! - lengths[i - 1]!);
    }
  }
  return best;
}

/** The stretch of a path between two distances along it, as points. */
export function pathBetween(path: readonly (readonly [number, number])[], lengths: readonly number[], from: number, to: number): [number, number][] {
  const at = (d: number): [number, number] => {
    let i = 1;
    while (i < path.length - 1 && lengths[i]! < d) i++;
    const f = Math.max(0, Math.min(1, (d - lengths[i - 1]!) / (lengths[i]! - lengths[i - 1]! || 1)));
    return [path[i - 1]![0] + (path[i]![0] - path[i - 1]![0]) * f, path[i - 1]![1] + (path[i]![1] - path[i - 1]![1]) * f];
  };
  const out = [at(from)];
  for (let i = 0; i < path.length; i++) if (lengths[i]! > from && lengths[i]! < to) out.push([path[i]![0], path[i]![1]]);
  out.push(at(to));
  return out;
}

/** Turns a delta-coded series back into its values. */
export function undelta(deltas: number[]): Int32Array {
  const out = new Int32Array(deltas.length);
  let v = 0;
  for (let i = 0; i < deltas.length; i++) {
    v += deltas[i]!;
    out[i] = v;
  }
  return out;
}

export function delta(values: ArrayLike<number>): number[] {
  const out = new Array<number>(values.length);
  let last = 0;
  for (let i = 0; i < values.length; i++) {
    out[i] = values[i]! - last;
    last = values[i]!;
  }
  return out;
}

/** Ticks the game spent paused before `tick`. */
export function pausedBefore(state: Pick<GameState, "pauses">, tick: number): number {
  let paused = 0;
  for (const [from, to] of state.pauses) {
    if (tick <= from) break;
    paused += Math.min(tick, to) - from;
  }
  return paused;
}

/** The in-game clock at a tick, in seconds; negative before the horn. Null when the match never started. */
export function clockAt(state: Pick<GameState, "pauses" | "tps" | "start_clock">, tick: number): number | null {
  if (state.start_clock === null) return null;
  return (tick - pausedBefore(state, tick)) / state.tps - state.start_clock;
}

/** The tick the clock reads `clock` seconds at (the first one, if it sits in a pause). */
export function tickAtClock(state: Pick<GameState, "pauses" | "tps" | "start_clock">, clock: number): number {
  let tick = (clock + (state.start_clock ?? 0)) * state.tps;
  for (const [from, to] of state.pauses) {
    if (tick <= from) break;
    tick += to - from;
  }
  return tick;
}

/** The index of the last change point at or before `tick`, or -1. Change points are in tick order. */
export function pointAt(points: readonly (readonly number[])[], tick: number): number {
  let lo = 0;
  let hi = points.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid]![0]! <= tick) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** The value in force at `tick`: the last change point's at or before it, or null. */
export function valueAt(points: readonly (readonly number[])[], tick: number): number | null {
  const i = pointAt(points, tick);
  return i < 0 ? null : points[i]![1]!;
}

/**
 * What the other side knows of a player at a tick: in view, or out of it with the tick they were last seen at
 * (null: not since they last came back up, so a spot from an earlier life never counts).
 */
export function sightAt(p: Pick<GsPlayer, "seen" | "dead">, tick: number): { inView: true } | { inView: false; last: number | null } {
  let last: number | null = null;
  for (const [from, to] of p.seen) {
    if (from > tick) break;
    if (to === null || tick < to) return { inView: true };
    last = to;
  }
  if (last !== null) for (const [died, back] of p.dead) if (died <= tick && (back === null || back >= last)) return { inView: false, last: null };
  return { inView: false, last };
}

/**
 * Where an object stands at a tick: up (with the life it is in), or down with the tick it comes back
 * at (null: it never does in this recording, or hasn't appeared yet).
 */
export function lifeAt(lives: GsObject["lives"], tick: number): { up: true; since: number; until: number | null } | { up: false; back: number | null; since: number | null; by: number } {
  let since: number | null = null;
  let by = -1;
  for (const [from, to, taker] of lives) {
    if (tick < from) return { up: false, back: from, since, by };
    if (to === null || tick < to) return { up: true, since: from, until: to };
    since = to;
    by = taker;
  }
  return { up: false, back: null, since, by };
}
