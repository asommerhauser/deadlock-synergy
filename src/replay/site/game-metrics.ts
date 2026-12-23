// Numbers worked out from a match's game-state timeline (game-state.ts): where a player spent the match,
// what each player farmed, which side held each lane, the waves a side let die unfarmed, and SEER, how much
// of the farm that was there to take a side took. Pure functions of the timeline, so the map viewer and
// any later job work from the same sums.
//
// SEER (Soul Extraction Efficiency Rating) = souls farmed / souls there to farm.
// - "There to farm" is an upper bound nobody reaches: every camp, Sinner's Sacrifice and crate on a side's
//   half taken the moment it is up, so its timer restarts at once, for the whole match; and every trooper of
//   every enemy wave last hit with its orb caught. What a thing pays grows through a match, so each of those
//   takes is priced at its own moment.
// - Prices and respawn times are read from the match itself, not from a table that a patch would break: a
//   straight line fitted to what each kind of thing paid against the clock (a camp by what it is made of,
//   cleared whole), and the middle of the gaps between a thing going and coming back. A kind too rare in a
//   match to fit takes its growth from PRIORS and only its level from the match.
// - The headline number sets ALL the souls a side earned against that: kills, shared rewards and what it
//   took on the other half count on top, with no weights. Time spent off its own farm has to pay for itself
//   in souls from somewhere else, or the number drops; so it prices those choices on its own.
// - Per part of the farm (waves, camps, crates) the ratio is souls from that part over what that part held:
//   from the side's own half, plus what it took from the other half, kept apart as `stolen` (and `lost` for
//   the side it was taken from).
import { rotationStats, type RotationStats } from "./rotations";
import { clockAt, pathLengths, tickAtClock, undelta, GS_SOURCES, type GameState, type GsSource, type GsTeam } from "./game-state";

/** The kinds of thing that stand on the map to be farmed. */
export const FARM_KINDS = ["camp1", "camp2", "camp3", "sinner", "crate", "tough_crate", "statue"] as const;
export type FarmKind = (typeof FARM_KINDS)[number];

/** A camp cleared, a Sinner's Sacrifice vault emptied or a box broken. */
export interface GmTake {
  tick: number;
  clock: number;
  kind: FarmKind;
  x: number;
  y: number;
  /** Whose half of the map it stands on; null on the line between them. */
  side: GsTeam | null;
  /** Who took it (player slot; -1: nobody known), and their side. For a camp, whoever last hit most of it. */
  by: number;
  team: GsTeam | null;
  souls: number;
  /** Index into GameState.camps, for a camp or a vault. */
  camp?: number;
}

const sideOfY = (y: number): GsTeam | null => (Math.abs(y) < 50 ? null : y < 0 ? 0 : 1);
const clockOr0 = (state: GameState, tick: number) => clockAt(state, tick) ?? (tick - state.first) / state.tps;
const CAMP_KIND = { 1: "camp1", 2: "camp2", 3: "camp3", vault: "sinner" } as const;

/**
 * Each time a camp was cleared out: [tick, the clock second the game brings it back at]. The game starts a
 * camp's timer the moment its last creep falls; the timer it sets before the camp's first spawn is not a clear.
 */
function campClears(camp: GameState["camps"][number], firstUp: number): [number, number][] {
  return camp.timer.filter(([tick, back]) => back >= 0 && tick > firstUp);
}

/** When each camp's creeps first stood (Infinity: never in this match). */
function campFirstUp(state: GameState): number[] {
  const first = state.camps.map(() => Infinity);
  for (const o of state.objects) if (o.camp !== undefined && o.lives.length) first[o.camp] = Math.min(first[o.camp]!, o.lives[0]![0]);
  return first;
}

/** Everything that was farmed off the map, in order. */
export function farmTakes(state: GameState): GmTake[] {
  const out: GmTake[] = [];
  const members = state.camps.map(() => [] as GameState["objects"]);
  for (const o of state.objects) {
    if (o.camp !== undefined) members[o.camp]?.push(o);
    else if (o.kind === "crate" || o.kind === "tough_crate" || o.kind === "statue") {
      for (const [, gone, by, souls] of o.lives) {
        if (gone === null) continue;
        out.push({ tick: gone, clock: clockOr0(state, gone), kind: o.kind, x: o.x, y: o.y, side: sideOfY(o.y), by, team: state.players[by]?.team ?? null, souls: souls ?? 0 });
      }
    }
  }
  const firstUp = campFirstUp(state);
  state.camps.forEach((camp, index) => {
    if (camp.tier === "mid") return;
    let before = -Infinity;
    for (const [tick] of campClears(camp, firstUp[index]!)) {
      const hits = new Map<number, number>();
      let souls = 0;
      for (const m of members[index]!) {
        for (const [, gone, by, paid] of m.lives) {
          if (gone === null || gone <= before || gone > tick + state.tps) continue;
          souls += paid ?? 0;
          if (by >= 0) hits.set(by, (hits.get(by) ?? 0) + 1);
        }
      }
      const by = [...hits].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
      out.push({ tick, clock: clockOr0(state, tick), kind: CAMP_KIND[camp.tier as keyof typeof CAMP_KIND], x: camp.x, y: camp.y, side: sideOfY(camp.y), by, team: state.players[by]?.team ?? null, souls, camp: index });
      before = tick + state.tps;
    }
  });
  return out.sort((a, b) => a.tick - b.tick);
}

// ---- how long farm stands before it is taken

/** A camp, vault or box spot on one side's half, and each stretch it stood there: clock seconds [came up, gone (Infinity: still up at the end)]. */
export interface FarmSpot {
  kind: FarmKind;
  side: GsTeam;
  up: [number, number][];
}

/** Every farm spot that was ever up on either half. A camp stands from its first creep coming up until its last one falls. */
export function farmSpots(state: GameState): FarmSpot[] {
  const out: FarmSpot[] = [];
  const add = (kind: FarmKind, y: number, lives: GameState["objects"][number]["lives"]) => {
    const side = sideOfY(y);
    if (side === null || !lives.length) return;
    const up: [number, number][] = [];
    for (const [from, to] of lives.map(([a, b]): [number, number] => [a, b ?? Infinity]).sort((a, b) => a[0] - b[0])) {
      const last = up[up.length - 1];
      if (last && from <= last[1]) last[1] = Math.max(last[1], to);
      else up.push([from, to]);
    }
    out.push({ kind, side, up: up.map(([from, to]) => [clockOr0(state, from), to === Infinity ? Infinity : clockOr0(state, to)]) });
  };
  const members = state.camps.map(() => [] as GameState["objects"]);
  for (const o of state.objects) {
    if (o.camp !== undefined) members[o.camp]?.push(o);
    else if (o.kind === "crate" || o.kind === "tough_crate" || o.kind === "statue") add(o.kind, o.y, o.lives);
  }
  state.camps.forEach((camp, index) => {
    if (camp.tier !== "mid") add(CAMP_KIND[camp.tier], camp.y, members[index]!.flatMap((m) => m.lives));
  });
  return out;
}

export interface TimeUp {
  /** How many times one came up, and the seconds they stood, all added up. */
  times: number;
  seconds: number;
  /** The seconds they could have stood: from each spot's first time up on. */
  most: number;
}

/** How long a kind of farm stood on a side's half up to a clock second. What is still up counts for as long as it has stood. */
export function timeUp(spots: readonly FarmSpot[], kind: FarmKind, side: GsTeam, clock: number): TimeUp {
  const out: TimeUp = { times: 0, seconds: 0, most: 0 };
  for (const s of spots) {
    if (s.kind !== kind || s.side !== side || s.up[0]![0] >= clock) continue;
    out.most += clock - s.up[0]![0];
    for (const [from, to] of s.up) {
      if (from >= clock) break;
      out.times++;
      out.seconds += Math.min(to, clock) - from;
    }
  }
  return out;
}

/** Seconds one stood on average each time it came up; null when none has. */
export const timeUpEach = (up: TimeUp) => (up.times ? up.seconds / up.times : null);
/** The share of the time it could have stood that it did, 0 to 1. */
export const timeUpShare = (up: TimeUp) => (up.most > 0 ? up.seconds / up.most : null);

// ---- a player's farm

export interface PlayerFarm {
  /** Souls by where they came from (GS_SOURCES); "death" is what dying took, a negative number. */
  souls: Record<GsSource, number>;
  /** Everything gained, losses left out. */
  gained: number;
  /** Lane troopers last hit. */
  troopers: number;
  denies: number;
  /** What they took off the map: how many, the souls, and how many of those stood on the other side's half. */
  takes: Record<FarmKind, { n: number; souls: number; away: number }>;
}

/** Each player's farm over the match, or between two ticks of it. */
export function playerFarm(state: GameState, takes: GmTake[] = farmTakes(state), from = -Infinity, to = Infinity): PlayerFarm[] {
  const within = (tick: number) => tick >= from && tick <= to;
  const farms = state.players.map((p): PlayerFarm => {
    const souls = Object.fromEntries(GS_SOURCES.map((s) => [s, 0])) as Record<GsSource, number>;
    let gained = 0;
    for (const [tick, n, source] of p.gains ?? []) {
      if (!within(tick)) continue;
      souls[GS_SOURCES[source] ?? "other"] += n;
      if (n > 0) gained += n;
    }
    return { souls, gained, troopers: 0, denies: 0, takes: Object.fromEntries(FARM_KINDS.map((k) => [k, { n: 0, souls: 0, away: 0 }])) as PlayerFarm["takes"] };
  });
  for (const [tick, , , , by] of state.troopers ?? []) if (farms[by] && within(tick)) farms[by].troopers++;
  for (const [tick, by] of state.denies) if (farms[by] && within(tick)) farms[by].denies++;
  for (const t of takes) {
    if (!within(t.tick)) continue;
    const f = farms[t.by]?.takes[t.kind];
    if (!f) continue;
    f.n++;
    f.souls += t.souls;
    if (t.side !== null && t.side !== t.team) f.away++;
  }
  return farms;
}

// ---- where a player was

export interface HeatGrid {
  size: number;
  /** Seconds spent in each cell, row by row from the map's top (north) edge. */
  cells: Float32Array;
  /** The busiest cell outside a base, to scale colours by: a base is where everyone stands to shop. */
  peak: number;
  seconds: number;
}

/** Where a player stood while alive, from the horn to the end (or between two ticks), on a size × size grid over the map. */
export function heatGrid(state: GameState, slot: number, size = 72, from = -Infinity, to = Infinity): HeatGrid {
  const cells = new Float32Array(size * size);
  const p = state.players[slot];
  const out: HeatGrid = { size, cells, peak: 0, seconds: 0 };
  if (!p) return out;
  const [minX, minY, maxX, maxY] = state.bounds;
  const x = undelta(p.x);
  const y = undelta(p.y);
  const each = state.step / state.tps;
  const start = Math.max(from, state.start_clock === null ? state.first : tickAtClock(state, 0));
  let dead = 0;
  let pause = 0;
  for (let i = 0; i < x.length; i++) {
    const tick = state.first + (p.from + i) * state.step;
    if (tick < start || tick > to) continue;
    while (dead < p.dead.length && p.dead[dead]![1] !== null && p.dead[dead]![1]! <= tick) dead++;
    if (dead < p.dead.length && p.dead[dead]![0] <= tick) continue;
    while (pause < state.pauses.length && state.pauses[pause]![1] <= tick) pause++;
    if (pause < state.pauses.length && state.pauses[pause]![0] <= tick) continue;
    const cx = Math.floor(((x[i]! - minX) / (maxX - minX)) * size);
    const cy = Math.floor(((maxY - y[i]!) / (maxY - minY)) * size);
    if (cx < 0 || cy < 0 || cx >= size || cy >= size) continue;
    cells[cy * size + cx]! += each;
    out.seconds += each;
  }
  // A base is the outer tenth of the map at each end.
  for (let cy = Math.ceil(size * 0.1); cy < size * 0.9; cy++) for (let cx = 0; cx < size; cx++) out.peak = Math.max(out.peak, cells[cy * size + cx]!);
  return out;
}

// ---- lane priority

export interface LanePriority {
  lane: number;
  /** Seconds each side held it: the waves met past the lane's middle, on the other side's half. */
  seconds: [number, number];
  /** Who held it each second from GameState.first: 0 or 1, -1 when nobody did (before its first wave, paused, dead level). */
  held: Int8Array;
}

export interface Priority {
  lanes: LanePriority[];
  /** Each side's share of all lane time, 0 to 1. */
  share: [number, number];
}

/**
 * Priority: the share of the match a side's waves were pushed further into the other half than theirs were
 * pushed back. Per lane, each second after the horn goes to the side on whose opponent's half the two waves
 * meet (GsLane.front past the lane's middle); a side's priority is its seconds over all lanes' seconds.
 */
export function lanePriority(state: GameState): Priority {
  const total: [number, number] = [0, 0];
  const lanes = state.lanes.map((l): LanePriority => {
    const lengths = pathLengths(l.path);
    const middle = lengths[lengths.length - 1]! / 2;
    const front = undelta(l.front);
    const held = new Int8Array(front.length).fill(-1);
    const seconds: [number, number] = [0, 0];
    let pause = 0;
    for (let i = 0; i < front.length; i++) {
      const tick = state.first + i * state.tps;
      while (pause < state.pauses.length && state.pauses[pause]![1] <= tick) pause++;
      if (pause < state.pauses.length && state.pauses[pause]![0] <= tick) continue;
      if (front[i]! < 0 || front[i] === middle || (clockAt(state, tick) ?? 0) < 0) continue;
      // The path runs from Hidden King's base: past the middle is Archmother's half, so Hidden King's push.
      const side = front[i]! > middle ? 0 : 1;
      held[i] = side;
      seconds[side]++;
    }
    total[0] += seconds[0];
    total[1] += seconds[1];
    return { lane: l.lane, seconds, held };
  });
  const all = total[0] + total[1];
  return { lanes, share: all ? [total[0] / all, total[1] / all] : [0, 0] };
}

/** Each side's lane seconds held by every second from GameState.first, all lanes together. */
export type PriorityRun = [Int32Array, Int32Array];

/** Priority through a match: the same seconds as lanePriority(), added up as they come. Its end is the match's priority. */
export function priorityRun(state: GameState): PriorityRun {
  const { lanes } = lanePriority(state);
  const n = Math.max(0, ...lanes.map((l) => l.held.length));
  const run: PriorityRun = [new Int32Array(n), new Int32Array(n)];
  for (const { held } of lanes) held.forEach((side, i) => side >= 0 && run[side as GsTeam][i]!++);
  for (const series of run) for (let i = 1; i < n; i++) series[i]! += series[i - 1]!;
  return run;
}

/** A side's share of the lane time up to a tick, 0 to 1; null before any lane was held. */
export function priorityAt(state: Pick<GameState, "first" | "tps">, run: PriorityRun, team: GsTeam, tick: number): number | null {
  const i = Math.min(run[0].length - 1, Math.floor((tick - state.first) / state.tps));
  if (i < 0) return null;
  const all = run[0][i]! + run[1][i]!;
  return all ? run[team][i]! / all : null;
}

// ---- waves

export interface WaveFarm {
  index: number;
  /** The side the wave fought for; it was the other side's to farm. */
  team: GsTeam;
  lane: number;
  size: number;
  died: number;
  /** Troopers of it the other side last hit, and the souls they got for them. */
  taken: number;
  souls: number;
  /** When its first and last trooper died, and the middle of where they did. */
  first: number;
  last: number;
  x: number;
  y: number;
  /** It died out with not one trooper last hit. */
  dropped: boolean;
}

/** Each lane wave that lost troopers: how much of it the other side farmed. */
export function waveFarm(state: GameState): WaveFarm[] {
  const waves = new Map<number, WaveFarm>();
  for (const [tick, index, x, y, by, souls] of state.troopers ?? []) {
    const w = state.waves[index];
    if (!w) continue;
    let f = waves.get(index);
    if (!f) {
      let n = 0;
      let size = 0;
      for (const d of w.n) size = Math.max(size, (n += d));
      waves.set(index, (f = { index, team: w.team, lane: w.lane, size, died: 0, taken: 0, souls: 0, first: tick, last: tick, x: 0, y: 0, dropped: false }));
    }
    f.died++;
    f.x += x;
    f.y += y;
    f.first = Math.min(f.first, tick);
    f.last = Math.max(f.last, tick);
    if (by >= 0 && state.players[by]?.team !== w.team) {
      f.taken++;
      f.souls += souls;
    }
  }
  const out = [...waves.values()].sort((a, b) => a.last - b.last);
  for (const f of out) {
    f.x = Math.round(f.x / f.died);
    f.y = Math.round(f.y / f.died);
    // A wave still fighting when the match ended wasn't dropped: most of it has to be dead.
    f.dropped = f.taken === 0 && f.died >= Math.max(2, Math.ceil(f.size * 0.75));
  }
  return out;
}

export interface WaveTotals {
  /** Enemy waves that came at this side, and how many of them it dropped. */
  waves: number;
  dropped: number;
  /** Enemy troopers that died, and how many this side last hit. */
  troopers: number;
  taken: number;
}

export function waveTotals(waves: WaveFarm[], team: GsTeam): WaveTotals {
  const out: WaveTotals = { waves: 0, dropped: 0, troopers: 0, taken: 0 };
  for (const w of waves) {
    if (w.team === team) continue;
    out.waves++;
    if (w.dropped) out.dropped++;
    out.troopers += w.died;
    out.taken += w.taken;
  }
  return out;
}

// ---- SEER

/** The parts of the farm SEER can be taken over, one or several at a time. */
export const SEER_PARTS = ["waves", "camp1", "camp2", "camp3", "sinner", "crate", "tough_crate"] as const;
export type SeerPart = (typeof SEER_PARTS)[number];

/** What a thing pays at a clock second: a + b × clock. */
export interface Line {
  a: number;
  b: number;
  /** How many payouts it was fitted to; 0 when it is the prior. */
  n: number;
}

type Priced = "trooper" | "crate" | "tough_crate";
type Creep = "weak" | "normal" | "strong" | "sinner";
/** Payouts measured on December 2026 matches ([souls at the horn, more each second]), for a kind a match holds too few of to fit. */
const PRIORS: Record<Priced | Creep, [number, number]> = {
  trooper: [95, 0.045],
  weak: [42, 0.013],
  normal: [80, 0.028],
  strong: [330, 0.06],
  sinner: [283, 0.085],
  crate: [13, 0.013],
  tough_crate: [40, 0.067],
};
/** Seconds from taken to back, when a match holds too few respawns to measure. */
const RESPAWN: Record<Exclude<SeerPart, "waves">, number> = { camp1: 85, camp2: 280, camp3: 320, sinner: 300, crate: 165, tough_crate: 165 };

const priceAt = (line: Line, clock: number) => Math.max(0, line.a + line.b * clock);

/**
 * A line through payouts against the clock. Eight or more spread over a match: least squares. Fewer, or all
 * from one stretch of it: the prior's growth, at the level the payouts sit at. None: the prior. With `trim`,
 * payouts far off the first fit are left out of a second one.
 */
function fitLine(points: [number, number][], prior: [number, number], trim: boolean): Line {
  const fit = (pts: [number, number][]): Line => {
    const n = pts.length;
    if (!n) return { a: prior[0], b: prior[1], n: 0 };
    let sx = 0;
    let sy = 0;
    let sxx = 0;
    let sxy = 0;
    for (const [x, y] of pts) {
      sx += x;
      sy += y;
      sxx += x * x;
      sxy += x * y;
    }
    const spread = sxx - (sx * sx) / n;
    const b = n >= 8 && spread > n * 200 * 200 ? (sxy - (sx * sy) / n) / spread : prior[1];
    return { a: (sy - b * sx) / n, b, n };
  };
  const first = fit(points);
  if (!trim || first.n < 4) return first;
  const kept = points.filter(([x, y]) => Math.abs(y - priceAt(first, x)) <= 0.35 * priceAt(first, x));
  return kept.length >= 3 ? fit(kept) : first;
}

const median = (values: number[], fallback: number) => {
  if (values.length < 3) return fallback;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
};

export interface SeerCell {
  /** Souls there to farm on this side's half (for waves: in the enemy waves), and how many takes that is. */
  available: number;
  chances: number;
  /** Souls this side got from its own half, and the takes (camps cleared out, crates broken, troopers last hit). */
  taken: number;
  takes: number;
  /** Souls this side got from the other half, and what the other side got from this one. */
  stolen: number;
  steals: number;
  lost: number;
}

export interface Seer {
  /** Per part, Hidden King's cell then Archmother's. */
  parts: Record<SeerPart, [SeerCell, SeerCell]>;
  prices: Record<Priced, Line>;
  respawn: Record<Exclude<SeerPart, "waves">, number>;
  /** Every soul each side earned after the horn, from anything, less what dying took. */
  souls: [number, number];
}

export function seer(state: GameState, takes: GmTake[] = farmTakes(state), note?: (clock: number, team: GsTeam, souls: number) => void): Seer {
  const end = clockOr0(state, state.last);
  const cell = (): SeerCell => ({ available: 0, chances: 0, taken: 0, takes: 0, stolen: 0, steals: 0, lost: 0 });
  const parts = Object.fromEntries(SEER_PARTS.map((p) => [p, [cell(), cell()]])) as Seer["parts"];

  // ---- what each kind of thing paid, against the clock
  const paid: Record<Priced, [number, number][]> = { trooper: [], crate: [], tough_crate: [] };
  let trooperSouls = 0;
  for (const [tick, , , , by, souls] of state.troopers ?? []) {
    if (by < 0) continue;
    paid.trooper.push([clockOr0(state, tick), souls]);
    trooperSouls += souls;
  }
  for (const o of state.objects) {
    if (o.kind !== "crate" && o.kind !== "tough_crate") continue;
    // A crate can hold nothing, so its empty ones count; one nobody stood by says nothing of what it held.
    for (const [, gone, by, souls] of o.lives) if (gone !== null && by >= 0) paid[o.kind].push([clockOr0(state, gone), souls ?? 0]);
  }
  const prices = Object.fromEntries((Object.keys(paid) as Priced[]).map((k) => [k, fitLine(paid[k], PRIORS[k], k === "tough_crate")])) as Record<Priced, Line>;
  // A camp is priced whole, by what stands in it: creeps that fall together are paid in one sum.
  const tierOf = (sub: string | undefined): Creep => (sub?.endsWith("_strong") ? "strong" : sub?.endsWith("_normal") ? "normal" : "weak");
  const members = state.camps.map(() => [] as { name: string; creep: Creep }[]);
  for (const o of state.objects) if (o.camp !== undefined) members[o.camp]?.push(o.kind === "sinner" ? { name: "sinner", creep: "sinner" } : { name: o.sub ?? "creep", creep: tierOf(o.sub) });
  const made = members.map((m) => m.map((c) => c.name).sort().join("+"));
  const clears = new Map<string, [number, number][]>();
  for (const t of takes) {
    if (t.camp === undefined || !t.souls) continue;
    const key = made[t.camp]!;
    if (!clears.has(key)) clears.set(key, []);
    clears.get(key)!.push([t.clock, t.souls]);
  }
  const campPrice = new Map<string, Line>();
  members.forEach((m, i) => {
    if (campPrice.has(made[i]!)) return;
    const prior = m.reduce<[number, number]>((sum, c) => [sum[0] + PRIORS[c.creep][0], sum[1] + PRIORS[c.creep][1]], [0, 0]);
    campPrice.set(made[i]!, fitLine(clears.get(made[i]!) ?? [], prior, true));
  });
  // A denied orb's half went to the other side: a trooper's whole price is what last hits paid plus what denies took.
  let denied = 0;
  for (const p of state.players) for (const [, n, source] of p.gains ?? []) if (GS_SOURCES[source] === "deny") denied += n;
  const whole = trooperSouls > 0 ? 1 + denied / trooperSouls : 1;

  // ---- how long each kind takes to come back
  const gaps: Record<Exclude<SeerPart, "waves">, number[]> = { camp1: [], camp2: [], camp3: [], sinner: [], crate: [], tough_crate: [] };
  for (const o of state.objects) {
    if (o.kind !== "crate" && o.kind !== "tough_crate") continue;
    for (let i = 1; i < o.lives.length; i++) {
      const gone = o.lives[i - 1]![1];
      if (gone !== null) gaps[o.kind].push(clockOr0(state, o.lives[i]![0]) - clockOr0(state, gone));
    }
  }
  const firstUp = campFirstUp(state);
  state.camps.forEach((camp, index) => {
    if (camp.tier !== "mid") for (const [tick, back] of campClears(camp, firstUp[index]!)) gaps[CAMP_KIND[camp.tier]].push(back - clockOr0(state, tick));
  });
  const respawn = Object.fromEntries((Object.keys(gaps) as Exclude<SeerPart, "waves">[]).map((k) => [k, median(gaps[k], RESPAWN[k])])) as Seer["respawn"];

  // ---- what was there to farm: each spot taken the moment it is up, start to end
  const offer = (part: Exclude<SeerPart, "waves">, side: GsTeam | null, firstUp: number, price: (clock: number) => number) => {
    for (let clock = Math.max(0, firstUp); clock < end; clock += respawn[part]) {
      const souls = price(clock);
      // What stands on the line between the halves is half each side's.
      for (const team of [0, 1] as const) {
        if (side !== null && side !== team) continue;
        parts[part][team].available += side === null ? souls / 2 : souls;
        parts[part][team].chances += side === null ? 0.5 : 1;
        note?.(clock, team, side === null ? souls / 2 : souls);
      }
    }
  };
  for (const o of state.objects) {
    if (o.camp !== undefined || (o.kind !== "crate" && o.kind !== "tough_crate")) continue;
    const kind = o.kind;
    offer(kind, sideOfY(o.y), clockOr0(state, o.lives[0]![0]), (clock) => priceAt(prices[kind], clock));
  }
  state.camps.forEach((camp, index) => {
    if (camp.tier === "mid") return;
    if (!Number.isFinite(firstUp[index]!)) return;
    const line = campPrice.get(made[index]!)!;
    offer(CAMP_KIND[camp.tier], sideOfY(camp.y), clockOr0(state, firstUp[index]!), (clock) => priceAt(line, clock));
  });
  for (const [tick, index, , , by, souls] of state.troopers ?? []) {
    const wave = state.waves[index];
    if (!wave) continue;
    const team = (1 - wave.team) as GsTeam;
    const c = parts.waves[team];
    const there = priceAt(prices.trooper, clockOr0(state, tick)) * whole;
    c.available += there;
    c.chances++;
    note?.(clockOr0(state, tick), team, there);
    if (by >= 0 && state.players[by]?.team === team) {
      c.taken += souls;
      c.takes++;
    }
  }

  // ---- what was farmed: every creep and crate that paid, whether or not its camp was cleared out
  const farmed = (part: Exclude<SeerPart, "waves">, side: GsTeam | null, team: GsTeam | null, souls: number, whole: number) => {
    if (team === null) return;
    const c = parts[part][team];
    if (side === null || side === team) {
      c.taken += souls;
      c.takes += whole;
    } else {
      c.stolen += souls;
      c.steals += whole;
      parts[part][side].lost += souls;
    }
  };
  for (const o of state.objects) {
    const camp = o.camp === undefined ? null : state.camps[o.camp];
    if (camp ? camp.tier === "mid" : o.kind !== "crate" && o.kind !== "tough_crate") continue;
    const part = camp ? CAMP_KIND[camp.tier as keyof typeof CAMP_KIND] : (o.kind as "crate" | "tough_crate");
    for (const [, gone, by, souls] of o.lives) if (gone !== null && (souls || !camp)) farmed(part, sideOfY(camp ? camp.y : o.y), state.players[by]?.team ?? null, souls, camp ? 0 : 1);
  }
  for (const t of takes) if (t.camp !== undefined) farmed(t.kind as Exclude<SeerPart, "waves">, t.side, t.team, 0, 1);
  const earned: [number, number] = [0, 0];
  for (const p of state.players) for (const [, n] of p.gains ?? []) earned[p.team] += n;
  return { parts, prices, respawn, souls: earned };
}

export interface SeerSum {
  /** Souls farmed from the chosen parts: from this side's half, and from the other's. */
  taken: number;
  stolen: number;
  lost: number;
  available: number;
  /** (taken + stolen) / available; null when nothing was there to farm. */
  ratio: number | null;
}

/** SEER: every soul a side earned over everything there was to farm on its half and in the enemy's waves. */
export function seerFull(s: Pick<Seer, "parts" | "souls">, team: GsTeam): { souls: number; available: number; ratio: number | null } {
  let available = 0;
  for (const part of SEER_PARTS) available += s.parts[part][team].available;
  return { souls: s.souls[team], available, ratio: available > 0 ? s.souls[team] / available : null };
}

/** The same over chosen parts of the farm alone: souls from those parts over what those parts held. */
export function seerOver(s: Pick<Seer, "parts">, team: GsTeam, parts: readonly SeerPart[] = SEER_PARTS): SeerSum {
  const out: SeerSum = { taken: 0, stolen: 0, lost: 0, available: 0, ratio: null };
  for (const part of parts) {
    const c = s.parts[part][team];
    out.taken += c.taken;
    out.stolen += c.stolen;
    out.lost += c.lost;
    out.available += c.available;
  }
  if (out.available > 0) out.ratio = (out.taken + out.stolen) / out.available;
  return out;
}

// ---- SEER as the match goes

/** Each side's SEER sums at every clock second from the horn: souls earned by then, and souls there to farm by then. */
export interface SeerRun {
  /** The clock second the match ended at. */
  end: number;
  souls: [Float64Array, Float64Array];
  available: [Float64Array, Float64Array];
}

/**
 * SEER through a match: the same sums as seer(), each soul and each thing to farm counted from its own moment
 * (a camp or crate from when it is up, a trooper from when it died). Its last second is the match's SEER.
 * Prices and respawn times are still the whole match's.
 */
export function seerRun(state: GameState, takes: GmTake[] = farmTakes(state)): SeerRun {
  const end = Math.max(0, clockOr0(state, state.last));
  const n = Math.ceil(end) + 1;
  const run: SeerRun = { end, souls: [new Float64Array(n), new Float64Array(n)], available: [new Float64Array(n), new Float64Array(n)] };
  // Second s holds everything up to and including it.
  const at = (clock: number) => Math.max(0, Math.min(n - 1, Math.ceil(clock)));
  seer(state, takes, (clock, team, souls) => (run.available[team][at(clock)]! += souls));
  for (const p of state.players) for (const [tick, souls] of p.gains ?? []) run.souls[p.team][at(clockOr0(state, tick))]! += souls;
  for (const series of [...run.souls, ...run.available]) for (let i = 1; i < n; i++) series[i]! += series[i - 1]!;
  return run;
}

/** A side's SEER at a clock second of the match; nothing before the horn. */
export function seerAt(run: SeerRun, team: GsTeam, clock: number): { souls: number; available: number; ratio: number | null } {
  if (clock < 0) return { souls: 0, available: 0, ratio: null };
  const i = clock >= run.end ? run.souls[team].length - 1 : Math.floor(clock);
  const souls = run.souls[team][i] ?? 0;
  const available = run.available[team][i] ?? 0;
  return { souls, available, ratio: available > 0 ? souls / available : null };
}

/** What one player added to their side's SEER, by where the souls came from; `total` is the four together. */
export interface PlayerSeer {
  /** Lane troopers, denies, camps, vaults and crates. */
  farm: number;
  /** Kills and assists. */
  fights: number;
  /** Objectives, the few souls a second everyone gets, and gains that matched nothing on the map. */
  rest: number;
  /** What dying took: zero or less. */
  lost: number;
  total: number;
}

/**
 * Each player's part of their side's SEER over the match, or between two ticks of it: their own souls over
 * everything there was for the side to farm in that time. A side's players add up to the side's SEER. Null
 * when nothing was there to farm. `farms` is playerFarm over the same stretch.
 */
export function playerSeer(state: GameState, run: SeerRun, farms: PlayerFarm[], from = -Infinity, to = Infinity): (PlayerSeer | null)[] {
  const clock = (tick: number) => (tick === Infinity ? run.end : tick === -Infinity ? -1 : clockOr0(state, tick));
  const [a, b] = [clock(from), clock(to)];
  const there = ([0, 1] as const).map((team) => seerAt(run, team, b).available - seerAt(run, team, a).available);
  return state.players.map((p, i) => {
    const available = there[p.team]!;
    if (!(available > 0)) return null;
    const { kill, objective, other, death, ...farmed } = farms[i]!.souls;
    const [farm, fights, rest, lost] = [Object.values(farmed).reduce((n, v) => n + v, 0), kill, objective + other, death].map((v) => v / available) as [number, number, number, number];
    return { farm, fights, rest, lost, total: farm + fights + rest + lost };
  });
}

/** SEER as it is written: a ratio to three places, like a batting average (.590; 1.043 when a side out-earned its half). */
export const seerText = (ratio: number | null) => (ratio === null ? "—" : ratio.toFixed(3).replace(/^0/, ""));

// ---- the two sides head to head, small enough to keep beside the timeline and show without it

/** Goes up when what is in MapStats, or how it is worked out, changes: kept ones are worked out again. */
export const MAP_STATS_VERSION = 8;

export interface DroppedWave {
  /** The side that let it die; the wave was the other side's. */
  team: GsTeam;
  lane: number;
  died: number;
  /** When its first trooper died, and the middle of where they did. */
  tick: number;
  clock: number;
  x: number;
  y: number;
}

/** How many of each bridge buff ("casting", "gun", "movement", "survival"; "" unknown). */
export type BuffCount = Record<string, number>;

/** The bridge buffs each side took: a buff is the side's whose player was nearest as it went. */
export function buffsTaken(state: GameState): [BuffCount, BuffCount] {
  const out: [BuffCount, BuffCount] = [{}, {}];
  for (const spot of state.spawners)
    for (const [, taken, buff, by] of spot.drops) {
      const side = taken === null ? undefined : state.players[by]?.team;
      if (side !== undefined) out[side][buff] = (out[side][buff] ?? 0) + 1;
    }
  return out;
}

export const buffTotal = (count: BuffCount) => Object.values(count).reduce((n, v) => n + v, 0);

export interface MapStats {
  v: number;
  /** Each side's Steam accounts: whose game it was. */
  sides: [number[], number[]];
  tps: number;
  /** Null for a timeline from before farm was recorded. */
  farm: {
    seer: Pick<Seer, "parts" | "souls">;
    priority: { share: [number, number]; lanes: { lane: number; seconds: [number, number] }[] };
    waves: [WaveTotals, WaveTotals];
    dropped: DroppedWave[];
    /** Bridge buffs each side took, by which. Missing from stats kept before version 3. */
    buffs?: [BuffCount, BuffCount];
    /** Each player's part of their side's SEER over the match (playerSeer), by Steam account; null when nothing was there to farm. */
    players: { account_id: number; seer: PlayerSeer | null }[];
    /** Rotations between the lanes, ganks and shared souls, by player and by side. Missing from stats kept before version 4. */
    rotations?: RotationStats;
    /** How long each kind of farm stood on each side's own half before it was taken. Missing from stats kept before version 8. */
    up?: Record<FarmKind, [TimeUp, TimeUp]>;
  } | null;
}

export function mapStats(state: GameState): MapStats {
  const sides = ([0, 1] as const).map((team) => state.players.filter((p) => p.team === team && p.account_id > 0).map((p) => p.account_id)) as MapStats["sides"];
  const out: MapStats = { v: MAP_STATS_VERSION, sides, tps: state.tps, farm: null };
  if (!state.troopers) return out;
  const takes = farmTakes(state);
  const { parts, souls } = seer(state, takes);
  const shares = playerSeer(state, seerRun(state, takes), playerFarm(state, takes));
  // Whole souls: the fitted prices run to a dozen places.
  for (const cells of Object.values(parts)) for (const c of cells) for (const k of Object.keys(c) as (keyof SeerCell)[]) c[k] = Math.round(c[k] * 10) / 10;
  const priority = lanePriority(state);
  const waves = waveFarm(state);
  const spots = farmSpots(state);
  const end = clockOr0(state, state.last);
  const upOn = (kind: FarmKind, side: GsTeam): TimeUp => {
    const { times, seconds, most } = timeUp(spots, kind, side, end);
    return { times, seconds: Math.round(seconds), most: Math.round(most) };
  };
  out.farm = {
    seer: { parts, souls },
    priority: { share: priority.share, lanes: priority.lanes.map(({ lane, seconds }) => ({ lane, seconds })) },
    waves: [waveTotals(waves, 0), waveTotals(waves, 1)],
    dropped: waves
      .filter((w) => w.dropped)
      .sort((a, b) => a.first - b.first)
      .map((w) => ({ team: (1 - w.team) as GsTeam, lane: w.lane, died: w.died, tick: w.first, clock: Math.round(clockOr0(state, w.first)), x: w.x, y: w.y })),
    buffs: buffsTaken(state),
    rotations: rotationStats(state),
    up: Object.fromEntries(FARM_KINDS.map((k) => [k, [upOn(k, 0), upOn(k, 1)]])) as Record<FarmKind, [TimeUp, TimeUp]>,
    // Four places: a SEER is written to three.
    players: state.players.map((p, i) => {
      const s = shares[i] ?? null;
      return { account_id: p.account_id, seer: s && (Object.fromEntries(Object.entries(s).map(([k, v]) => [k, Math.round(v * 1e4) / 1e4])) as unknown as PlayerSeer) };
    }),
  };
  return out;
}
