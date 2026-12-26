import { GS_STATS, LANES, alongPath, clockAt, lifeAt, pathBetween, pathLengths, pointAt, undelta, valueAt, type GameState, type GsCamp, type GsImbue, type GsItem, type GsKind, type GsObject, type GsSkill, type GsSpawner, type GsStat, type GsTeam } from "@dsm/shared";
import { TEAMS } from "../stats/format";
import type { GameSide } from "../stats/sides";

// A match's timeline (packages/shared game-state.ts) opened up for the map viewer: the delta-coded series as
// arrays, the objects sorted into what the map and the panels each ask for, and "what is it like at tick T".

export interface MapPlayer {
  slot: number;
  team: GsTeam;
  account_id: number;
  name: string;
  hero_id: number;
  /** The lane they were given at the start (shared LANES). */
  lane: number;
  from: number;
  x: Int32Array;
  y: Int32Array;
  yaw: Int32Array;
  stats: Record<GsStat, Int32Array>;
  dead: [number, number | null][];
  /** When the other side saw them. Empty on a map built before it was recorded. */
  seen: [number, number | null][];
  /** Empty on a map built before they were recorded. */
  items: GsItem[];
  skills: GsSkill[];
  imbues: GsImbue[];
}

export interface MapCamp extends GsCamp {
  index: number;
  /** Its creeps (or Sinner's Sacrifices). */
  members: GsObject[];
}

export interface MapWave {
  team: GsTeam;
  lane: number;
  from: number;
  x: Int32Array;
  y: Int32Array;
  n: Int32Array;
}

export interface MapLane {
  lane: number;
  path: [number, number][];
  lengths: number[];
  length: number;
  front: Int32Array;
  waves: MapWave[];
}

export interface MapDeny {
  tick: number;
  slot: number;
  x: number;
  y: number;
}

/** A moment worth a mark on the scrubber. */
export interface MapEvent {
  tick: number;
  kind: "death" | GsKind;
  /** The side that lost it. */
  team: GsTeam | null;
}

export interface MapState {
  raw: GameState;
  /** What the two sides are called: the teams in a team game. */
  sides: readonly [GameSide, GameSide];
  players: MapPlayer[];
  camps: MapCamp[];
  spawners: GsSpawner[];
  lanes: MapLane[];
  denies: MapDeny[];
  /** By kind: what the map draws one way. */
  of: Record<GsKind, GsObject[]>;
  events: MapEvent[];
  /** Whether it holds what each side could see: a map built before that was recorded doesn't. */
  sight: boolean;
  /** Hidden King's souls minus Archmother's, a value a second from `raw.first`. */
  lead: Int32Array;
}

export const BOX_KINDS = ["tough_crate", "crate", "statue"] as const;
export type BoxKind = (typeof BOX_KINDS)[number];
export const BOX_NAME: Record<BoxKind, string> = { tough_crate: "Heavy crates", crate: "Crates", statue: "Golden statues" };
/** The mid boss stands behind its barrier until the clock reads this. */
export const MID_BOSS_OPENS_S = 600;

const KINDS: GsKind[] = ["crate", "tough_crate", "statue", "neutral", "sinner", "urn", "rift", "rejuv", "guardian", "walker", "base_guardian", "shrine", "patron", "mid_boss", "other"];
const OBJECTIVES = new Set<GsKind>(["guardian", "walker", "base_guardian", "shrine", "patron", "mid_boss"]);

export function openState(raw: GameState, names: Record<number, string> = {}, sides: MapState["sides"] = [{ name: TEAMS[0].name }, { name: TEAMS[1].name }]): MapState {
  const players = raw.players.map((p, slot): MapPlayer => {
    const stats = {} as Record<GsStat, Int32Array>;
    for (const s of GS_STATS) stats[s] = undelta(p.stats[s] ?? []);
    return { slot, team: p.team, account_id: p.account_id, name: names[p.account_id] ?? p.name, hero_id: p.hero_id, lane: p.lane, from: p.from, x: undelta(p.x), y: undelta(p.y), yaw: undelta(p.yaw), stats, dead: p.dead, seen: p.seen ?? [], items: p.items ?? [], skills: p.skills ?? [], imbues: p.imbues ?? [] };
  });
  const of = Object.fromEntries(KINDS.map((k) => [k, [] as GsObject[]])) as Record<GsKind, GsObject[]>;
  const camps = raw.camps.map((c, index): MapCamp => ({ ...c, index, members: [] }));
  const events: MapEvent[] = [];
  for (const o of raw.objects) {
    (of[o.kind] ??= []).push(o);
    if (o.camp !== undefined) camps[o.camp]?.members.push(o);
    if (OBJECTIVES.has(o.kind)) for (const [, gone] of o.lives) if (gone !== null && (o.kind !== "patron" || gone < raw.last)) events.push({ tick: gone, kind: o.kind, team: o.team ?? null });
  }
  for (const p of players) for (const [died] of p.dead) events.push({ tick: died, kind: "death", team: p.team });
  events.sort((a, b) => a.tick - b.tick);

  const seconds = Math.max(0, ...players.map((p) => p.stats.souls.length));
  const lead = new Int32Array(seconds);
  for (const p of players) {
    const souls = p.stats.souls;
    for (let i = 0; i < souls.length; i++) lead[i]! += p.team === 0 ? souls[i]! : -souls[i]!;
  }
  const waves = raw.waves.map((w): MapWave => ({ team: w.team, lane: w.lane, from: w.from, x: undelta(w.x), y: undelta(w.y), n: undelta(w.n) }));
  return {
    raw,
    sides,
    players,
    camps,
    spawners: raw.spawners,
    lanes: raw.lanes.map((l) => {
      const lengths = pathLengths(l.path);
      return { lane: l.lane, path: l.path, lengths, length: lengths[lengths.length - 1]!, front: undelta(l.front), waves: waves.filter((w) => w.lane === l.lane) };
    }),
    denies: raw.denies.map(([tick, slot, x, y]) => ({ tick, slot, x, y })),
    of,
    events,
    sight: players.some((p) => p.seen.length > 0),
    lead,
  };
}

/** The clock at a tick, 0 when the match never started. */
export const clockOf = (s: MapState, tick: number) => clockAt(s.raw, tick) ?? (tick - s.raw.first) / s.raw.tps;

/** "12:34", "-0:20" before the horn. */
export function clockText(seconds: number) {
  const s = Math.floor(Math.abs(seconds));
  return `${seconds < 0 && s > 0 ? "-" : ""}${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** A countdown: whole seconds left, never under 0:00. */
export const countdown = (seconds: number) => clockText(Math.max(0, Math.ceil(seconds)));

/** A player's stat at a tick (a value a second). */
export function statAt(s: MapState, p: MapPlayer, stat: GsStat, tick: number) {
  const series = p.stats[stat];
  if (!series.length) return 0;
  const i = Math.floor((tick - s.raw.first) / s.raw.tps);
  return series[Math.max(0, Math.min(series.length - 1, i))]!;
}

/** How much of a player's health is left at a tick, 0 to 1. Full on a map that doesn't say. */
export function lifePart(s: MapState, p: MapPlayer, tick: number) {
  const max = statAt(s, p, "max_hp", tick);
  return max > 0 ? Math.max(0, Math.min(1, statAt(s, p, "hp", tick) / max)) : 1;
}

/** How far along a lane its tags are, from either end: between the walker and the guardian. */
const TAG_AT = 0.37;
/** A lane's colour, the letter for it, and the two spots on the map it is tagged at. Null for one that isn't known. */
export function laneTag(l: MapLane) {
  const lane = LANES.find((x) => x.id === l.lane);
  if (!lane) return null;
  const spots = [TAG_AT, 1 - TAG_AT].map((f) => pathBetween(l.path, l.lengths, l.length * f, l.length * f)[0]!);
  return { name: lane.name, color: lane.color, letter: lane.name[0]!, spots };
}

/** Where a player is at a tick, between their two nearest samples; null before they were first seen. */
export function placeAt(s: MapState, p: MapPlayer, tick: number): { x: number; y: number; yaw: number } | null {
  const at = (tick - s.raw.first) / s.raw.step - p.from;
  if (at < 0 || !p.x.length) return null;
  const i = Math.min(p.x.length - 1, Math.floor(at));
  const j = Math.min(p.x.length - 1, i + 1);
  const f = Math.min(1, at - i);
  // A respawn or a teleport is a jump, not a slide.
  const jump = Math.abs(p.x[j]! - p.x[i]!) + Math.abs(p.y[j]! - p.y[i]!) > 1200;
  const g = jump ? 0 : f;
  let turn = p.yaw[j]! - p.yaw[i]!;
  if (turn > 128) turn -= 256;
  else if (turn < -128) turn += 256;
  return { x: p.x[i]! + (p.x[j]! - p.x[i]!) * g, y: p.y[i]! + (p.y[j]! - p.y[i]!) * g, yaw: ((p.yaw[i]! + turn * g) / 256) * Math.PI * 2 };
}

/** Whether a player is down at a tick, and the tick they are back up at (null: not in this recording). */
export function deadAt(p: MapPlayer, tick: number): { back: number | null } | null {
  for (const [from, to] of p.dead) {
    if (tick < from) return null;
    if (to === null || tick < to) return { back: to };
  }
  return null;
}

/** A wave at a tick: its centre and how many are left; null when it isn't on the map. */
export function waveAt(s: MapState, w: MapWave, tick: number): { x: number; y: number; n: number } | null {
  const at = (tick - w.from) / s.raw.tps;
  if (at < 0 || at > w.n.length - 1) return null;
  const i = Math.floor(at);
  const j = Math.min(w.n.length - 1, i + 1);
  const n = w.n[i]!;
  if (n <= 0) return null;
  const f = w.n[j]! > 0 ? at - i : 0;
  return { x: w.x[i]! + (w.x[j]! - w.x[i]!) * f, y: w.y[i]! + (w.y[j]! - w.y[i]!) * f, n };
}

/** Where along its lane a wave is. */
export const waveAlong = (l: MapLane, at: { x: number; y: number }) => alongPath(l.path, l.lengths, at.x, at.y);

/** How far along a lane the two sides meet at a tick; null before its first wave. */
export function frontAt(s: MapState, l: MapLane, tick: number): number | null {
  const at = Math.max(0, (tick - s.raw.first) / s.raw.tps);
  const i = Math.min(l.front.length - 1, Math.floor(at));
  const a = l.front[i] ?? -1;
  if (a < 0) return null;
  const b = l.front[Math.min(l.front.length - 1, i + 1)]!;
  return a + (b - a) * Math.min(1, at - i);
}

/** A camp at a tick: how many of its creeps stand, and the seconds until the game brings it back (null: no timer running). */
export function campAt(s: MapState, c: MapCamp, tick: number): { up: number; back: number | null } {
  let up = 0;
  for (const m of c.members) if (lifeAt(m.lives, tick).up) up++;
  const i = pointAt(c.timer, tick);
  let at = i < 0 ? null : c.timer[i]![1];
  // Before the horn the game hasn't set its timers: the first one it sets is the camp's first spawn.
  if (up === 0 && (at === null || at < 0) && i < 1) at = c.timer[i + 1]?.[1] ?? null;
  return { up, back: at === null || at < 0 ? null : Math.max(0, at - clockOf(s, tick)) };
}

/** Seconds until an object that is down comes back; null when it is up, or never does. */
export function backIn(s: MapState, o: GsObject, tick: number): number | null {
  const life = lifeAt(o.lives, tick);
  return life.up || life.back === null ? null : (life.back - tick) / s.raw.tps;
}

/** An objective's health at a tick, and what it was full at then; null when it is down. */
export function healthAt(o: GsObject, tick: number): { hp: number; max: number; part: number } | null {
  if (!lifeAt(o.lives, tick).up) return null;
  const point = o.hp?.[Math.max(0, pointAt(o.hp, tick))];
  if (!point || point[2] <= 0) return { hp: 0, max: 0, part: 1 };
  return { hp: point[1], max: point[2], part: Math.max(0, Math.min(1, point[1] / point[2])) };
}

/** A bridge buff spot at a tick: the buff lying on it, or the seconds until the next one. */
export function spawnerAt(s: MapState, sp: GsSpawner, tick: number): { buff: string } | { next: number | null } {
  for (const [from, to, buff] of sp.drops) {
    // The next drop itself says when it lands; the game's own timer first counts to its announcement.
    if (tick < from) return { next: (from - tick) / s.raw.tps };
    if (to === null || tick < to) return { buff };
  }
  const at = valueAt(sp.next, tick);
  const left = at === null ? null : at - clockOf(s, tick);
  return { next: left !== null && left > 0 ? left : null };
}

/** Which side of the map a spot is on: Hidden King's half is the south. Null for what stands on the line between them. */
export const sideOf = (o: { y: number }): GsTeam | null => (Math.abs(o.y) < 50 ? null : o.y < 0 ? 0 : 1);
