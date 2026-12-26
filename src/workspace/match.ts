import { clockAt, tickAtClock, type GameState } from "../replay/site/game-state";

export type Kind = "rift" | "multikill" | "gank" | "buff" | "fight" | "objective" | "kill" | "death" | "map" | "opening" | "ending";

/** One the user made on the map, which nothing else finds. */
export const MADE = "map" satisfies Kind;

export interface Multikill {
  slot: number;
  kills: number;
  /** Its first and last kill. */
  from: number;
  to: number;
}

export interface Player {
  slot: number;
  team: 0 | 1;
  name: string;
  hero: string;
  portrait: string;
  icon: string;
  xs: number[];
  ys: number[];
  /** [died, back up]. */
  dead: [number, number | null][];
  /** [bought, gone, item, built into]. */
  items: [number, number | null, number, number][];
  souls: number[];
  kills: number[];
  deaths: number[];
  assists: number[];
}

export interface Moment {
  id: number;
  /** What it is listed as. */
  kind: Kind;
  /** Everything it was, `kind` first: a rift fight can have a multikill in it. */
  kinds: Kind[];
  /** The biggest first. */
  multikills: Multikill[];
  title: string;
  note?: string;
  /** Whose moment it was. */
  team: 0 | 1 | null;
  size: number;
  from: number;
  to: number;
  /** Where it started and ended as it was found, once either was moved. */
  foundFrom?: number;
  foundTo?: number;
  /** Slots of the players who had a part in it, the one to watch first. */
  people: number[];
  /** What it is known by in place of the first of its people: they were changed, or another clip has the same times. */
  known?: number;
  /** Whose it is, for one of a player's own (replay/own.ts). */
  of?: number;
  /** The moment this one is, with other times. It isn't one of the match's until it is recorded or saved. */
  early?: Moment;
  /** With `early`: its times were set by dragging the window, so they are exactly what is meant. */
  framed?: boolean;
}
/** What tells moments of the same times apart. It stays when their people change. */
export const knownBy = (m: { people: number[]; known?: number }) => m.known ?? m.people[0];
/** Where a moment ended as it was found. It is known by this, so what is saved of it stays its own when it is extended. */
export const foundEnd = (m: { to: number; foundTo?: number }) => m.foundTo ?? m.to;
/** The same of where it started. */
export const foundStart = (m: { from: number; foundFrom?: number }) => m.foundFrom ?? m.from;
/** Seconds from the losing Patron's fall to Deadlock closing the replay, which it does by itself: ten, in every one looked at. */
const CLOSES_S = 10;
/** Seconds after the fall that are still recorded. The recorder goes on for a little over a second past the end of a clip (TAIL_S in record.rs) and has to stop Deadlock in time. */
const AFTER_S = 6;
/** Seconds that a replay goes on for once it would have been closed. */
const LEFT_S = 30;
const falls = new WeakMap<Match, number | null>();
/** The tick the losing Patron fell at, up to a second late. Null: the replay stops before the match was over. */
export function fellAt(m: Match): number | null {
  let fell = falls.get(m);
  if (fell === undefined) {
    const patron = m.winner === null ? undefined : m.raw.objects.find((o) => o.kind === "patron" && o.team !== m.winner);
    const last = patron?.hp?.at(-1);
    fell = m.winner === null ? null : last?.[1] === 0 ? last[0] : Math.round(m.last - (CLOSES_S + LEFT_S) * m.tps);
    falls.set(m, fell);
  }
  return fell;
}
/** The last tick that can be recorded. Not long after it, Deadlock closes the replay and goes back to its menu. */
export function closes(m: Match) {
  const fell = fellAt(m);
  return fell === null ? m.last : Math.min(m.last, Math.round(fell + AFTER_S * m.tps));
}
/** The longest a moment can be, in seconds and without the match's pauses: the most that is recorded of one (LONGEST_S in record.rs). */
export const LONGEST = 180;

export interface Item {
  name: string;
  slot: "weapon" | "vitality" | "spirit";
  tier: number;
  cost: number;
  image: string;
}

export interface Match {
  /** Null when the replay doesn't say. */
  id: number | null;
  tps: number;
  first: number;
  last: number;
  /** The clock's second at tick 0, as a negative; null when the match never started. */
  start_clock: number | null;
  /** Paused stretches [from, to], in ticks. The clock stands still in them. */
  pauses: [number, number][];
  winner: 0 | 1 | null;
  bounds: [number, number, number, number];
  /** Ticks between positions. */
  sample: number;
  players: Player[];
  items: Record<number, Item>;
  moments: Moment[];
  /** Every player's own kills, deaths, multikills, ganks and buffs. Made when the game is opened. */
  own: Moment[];
  towers: { kind: string; team: 0 | 1; x: number; y: number; gone: number | null }[];
  /** Hidden King's soul lead, one value a second. */
  lead: number[];
  /** [tick, who died, who killed them (-1: nobody)]. */
  deaths: [number, number, number][];
  /** Everything the parser read, for the map. */
  raw: GameState;
}

/** An ID no moment of the match has, for one that is added. */
export const nextId = (m: Match) => Math.max(0, ...m.moments.map((x) => x.id)) + 1;

export const TEAMS = ["Hidden King", "Archmother"] as const;
/** What the two sides are called: the teams that played, where they are known. */
export type Sides = readonly [string, string];
/** A moment's title or note, which are written with the sides' own names, with the teams' in their place. */
export const named = (text: string, sides: Sides) => text.replace(/Hidden King|Archmother/g, (side) => sides[side === TEAMS[0] ? 0 : 1]);

/** A side's players from left to right as the game's top bar has them: by lane, then in the order they came to the server. */
export const inBar = (m: Match, side: 0 | 1) =>
  m.players.filter((p) => p.team === side).sort((a, b) => {
    const x = m.raw.players[a.slot]!, y = m.raw.players[b.slot]!;
    return x.lane - y.lane || x.seat - y.seat;
  });

export function placeAt(m: Match, p: Player, tick: number): [number, number] {
  const f = Math.max(0, Math.min(p.xs.length - 1, (tick - m.first) / m.sample));
  const i = Math.min(p.xs.length - 2, Math.floor(f));
  const k = f - i;
  const ax = p.xs[i]!, ay = p.ys[i]!, bx = p.xs[i + 1]!, by = p.ys[i + 1]!;
  // A respawn or a teleport is a jump, not a run across the map.
  if (Math.hypot(bx - ax, by - ay) > 1500) return k < 0.5 ? [ax, ay] : [bx, by];
  return [ax + (bx - ax) * k, ay + (by - ay) * k];
}

/** The clock's seconds a player's lane is told from: they have walked out by the first, and few have left it by the last. */
const LANING = [60, 180] as const;

/** How far a spot is from a line through points. */
function offPath(path: readonly (readonly number[])[], x: number, y: number) {
  let best = Infinity;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1] as [number, number], [bx, by] = path[i] as [number, number];
    const dx = bx - ax, dy = by - ay;
    const k = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - ax - k * dx, y - ay - k * dy));
  }
  return best;
}

/** The lane a player played: the one they were nearest for most of the laning. Teams swap, so it isn't always the one the game gave them, which is only used when the replay can't tell. */
export function playedLane(m: Match, p: Player) {
  const spent = new Map<number, number>();
  if (m.start_clock !== null)
    for (let s = LANING[0]; s <= LANING[1]; s += 2) {
      const tick = tickAtClock(m, s);
      if (tick < m.first || tick > m.last || isDead(p, tick)) continue;
      const [x, y] = placeAt(m, p, tick);
      let lane: number | null = null, off = Infinity;
      for (const l of m.raw.lanes) {
        const d = offPath(l.path, x, y);
        if (d < off) [lane, off] = [l.lane, d];
      }
      if (lane !== null) spent.set(lane, (spent.get(lane) ?? 0) + 1);
    }
  return [...spent].sort((a, b) => b[1] - a[1])[0]?.[0] ?? m.raw.players[p.slot]!.lane;
}

const byLane = new WeakMap<Match, number[]>();
/** Every player's slot, by side and then by the lane they played. */
export function lanedOrder(m: Match): number[] {
  let order = byLane.get(m);
  if (!order) {
    const lanes = new Map(m.players.map((p) => [p.slot, playedLane(m, p)]));
    order = [...m.players].sort((a, b) => a.team - b.team || lanes.get(a.slot)! - lanes.get(b.slot)! || m.raw.players[a.slot]!.seat - m.raw.players[b.slot]!.seat).map((p) => p.slot);
    byLane.set(m, order);
  }
  return order;
}

export const isDead = (p: Player, tick: number) => p.dead.some(([a, b]) => a <= tick && (b === null || b > tick));
/** Seconds of a death that are recorded, for the picture to fade. */
const DEATH = 2;
/** Seconds after a respawn that recording goes on. Deadlock is told to follow a player LEAD_S (record.rs) before that, and has crashed when they were still dead then, so this has to be longer. */
const BACK = 2.5;
/** The parts of some stretches between two ticks. */
const within = (all: readonly (readonly [number, number])[], from: number, to: number) => all.map(([a, b]): [number, number] => [Math.max(from, a), Math.min(to, b)]).filter(([a, b]) => a < b);
/** Where the match was paused between two ticks. Nothing moves in it, so it is neither recorded nor played. */
export const pausesIn = (m: Match, from: number, to: number) => within(m.pauses, from, to);
/** Seconds between two ticks, without the match's pauses. */
export const secondsIn = (m: Match, from: number, to: number) => pausesIn(m, from, to).reduce((n, [a, b]) => n - (b - a), to - from) / m.tps;
/** The tick some seconds after another, without the match's pauses. */
export const tickAfter = (m: Match, tick: number, seconds: number) =>
  [...m.pauses].sort((a, b) => a[0] - b[0]).reduce((to, [a, b]) => (b > tick && a < to ? to + b - Math.max(a, tick) : to), tick + Math.round(seconds * m.tps));
/** The tick some seconds before another, without the match's pauses. Never before the match. */
export const tickBefore = (m: Match, tick: number, seconds: number) =>
  Math.max(m.first, [...m.pauses].sort((a, b) => b[0] - a[0]).reduce((from, [a, b]) => (a < tick && b > from ? from - (Math.min(b, tick) - a) : from), tick - Math.round(seconds * m.tps)));
/** Seconds before a recording's first tick that Deadlock is told to follow the player (LEAD_S in record.rs). */
const LEAD = 2;
/** The longest a death that a Rejuvenator ends lasts, in seconds: three in every replay looked at, where the shortest wait to respawn is eight. */
const REVIVE = 5;
/** Whether a death is one a Rejuvenator ends. They get up where they fell, so it is recorded and played like the rest. */
const revived = (m: Match, [died, up]: readonly [number, number | null]) => up !== null && up - died <= REVIVE * m.tps;
/** The ticks between two others that a player only waits to respawn in. `back`: seconds after the respawn that still count. Not a death that a Rejuvenator ends, unless `from` is in it: nobody can be followed from there. */
export const waits = (m: Match, p: Player, from: number, to: number, back = 0) =>
  within(
    p.dead.filter((d) => !revived(m, d) || (d[0] <= from - LEAD * m.tps && from - LEAD * m.tps < d[1]!)).map(([died, up]) => [Math.round(died + DEATH * m.tps), up === null ? to : Math.round(up + back * m.tps)] as const),
    from, to,
  );
/** The deaths between two ticks that a Rejuvenator ends: [died, back up]. The recorder plays through them, but starts no recording in one. */
export const revivesIn = (m: Match, p: Player, from: number, to: number) => p.dead.filter((d): d is [number, number] => revived(m, d) && d[1]! > from - LEAD * m.tps && d[0] < to);
/** All that is left out of a recording of a player between two ticks, in order and apart: waits to respawn and just after, and pauses. */
export function leftOut(m: Match, p: Player, from: number, to: number) {
  const out: [number, number][] = [];
  for (const [a, b] of [...waits(m, p, from, to, BACK), ...pausesIn(m, from, to)].sort((x, y) => x[0] - y[0])) {
    const last = out.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}
/** Seconds it takes to jump over what is left out, which shorter waits are played for instead (JUMP_S in record.rs). */
const JUMP = 10;
/** When each rift was called or stood open. Deadlock only draws one that it was playing when it came (rifts in record.rs). */
export const riftsIn = (m: Match) => m.raw.objects.filter((o) => o.kind === "rift").flatMap((o) => o.lives.map(([from, to]): [number, number] => [from, to ?? m.last]));
/** Seconds that recording a player between two ticks takes, without getting ready for it. */
export const recordingTime = (m: Match, p: Player, from: number, to: number) =>
  leftOut(m, p, from, to).reduce((n, [a, b]) => n - Math.max(0, (b - a) / m.tps - (b === to ? 0 : JUMP)), (to - from) / m.tps);
export const itemsAt = (p: Player, tick: number) => p.items.filter(([got, gone]) => got <= tick && (gone === null || gone > tick)).map((i) => i[2]);

export function statsAt(m: Match, p: Player, tick: number) {
  const i = Math.max(0, Math.min(p.souls.length - 1, Math.floor((tick - m.first) / m.tps)));
  return { souls: p.souls[i]!, kills: p.kills[i]!, deaths: p.deaths[i]!, assists: p.assists[i]! };
}

/** "14:05" on the match clock. */
export function clock(m: Match, tick: number) {
  const s = Math.max(0, Math.floor(clockAt(m, tick) ?? (tick - m.first) / m.tps));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
