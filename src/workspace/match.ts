import { clockAt, type GameState } from "../replay/site/game-state";

export type Kind = "rift" | "multikill" | "gank" | "buff" | "fight" | "objective" | "kill";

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
  /** Slots of the players who had a part in it, the one to watch first. */
  people: number[];
}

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
  towers: { kind: string; team: 0 | 1; x: number; y: number; gone: number | null }[];
  /** Hidden King's soul lead, one value a second. */
  lead: number[];
  /** [tick, who died, who killed them (-1: nobody)]. */
  deaths: [number, number, number][];
  /** Everything the parser read, for the map. */
  raw: GameState;
}

export const TEAMS = ["Hidden King", "Archmother"] as const;

export function placeAt(m: Match, p: Player, tick: number): [number, number] {
  const f = Math.max(0, Math.min(p.xs.length - 1, (tick - m.first) / m.sample));
  const i = Math.min(p.xs.length - 2, Math.floor(f));
  const k = f - i;
  const ax = p.xs[i]!, ay = p.ys[i]!, bx = p.xs[i + 1]!, by = p.ys[i + 1]!;
  // A respawn or a teleport is a jump, not a run across the map.
  if (Math.hypot(bx - ax, by - ay) > 1500) return k < 0.5 ? [ax, ay] : [bx, by];
  return [ax + (bx - ax) * k, ay + (by - ay) * k];
}

export const isDead = (p: Player, tick: number) => p.dead.some(([a, b]) => a <= tick && (b === null || b > tick));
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
