// Rotations, ganks and shared souls, worked out from a match's game-state timeline (game-state.ts).
//
// - Rotation: a living player who was settled in one lane settles in another within TRAVEL_S. Coming back from a death
//   into another lane is not one: nobody left a lane for it.
// - Roam: a rotation before LANING_S into a lane that isn't the one the player was given. Going home again is a
//   rotation, never a roam or a gank.
// - Gank: a rotation that turned into a fight within GANK_S of arriving: the player had a part in a kill there, died
//   there, or did real damage with an enemy near. With TEAM_FIGHT or more enemies there it is a team fight instead.
// - Gank kills: enemies who died there with this player on the kill or the assist. Kills per gank is the headline.
// - Soul swing: how far the side's soul lead (its net worth less the enemy's, everyone's added up) moved from the player
//   leaving the old lane to SWING_S after they arrived, less what it moves in that long on average over the match: a side
//   that is winning pulls away whether it rotates or not. It is the whole map's, so whatever else happened meanwhile is in it.
// - Split souls: a trooper's souls are shared evenly by every living teammate within SHARE_RANGE of it (measured on
//   November and December 2026 matches: always paid under 1,800 units, about half the time at 2,000 to 2,400, never
//   past that). A player's split is how much of their trooper souls came from troopers they shared.
import { clockAt, pathBetween, pathLengths, tickAtClock, undelta, type GameState, type GsTeam } from "./game-state";

/** How near a lane's zip line counts as being in the lane, and the part of it at each end that is a base. */
const LANE_RANGE = 1800;
const BASE_PART = 0.15;
/** Lanes run together towards a base: a spot this near two of them is in neither. */
const LANES_APART = 3600;
/** Lanes are looked up by squares of this many units, each worked out once. */
const SQUARE = 128;
/** Seconds in a lane before a player is settled there. */
const SETTLE_S = 6;
const TRAVEL_S = 60;
/** Seconds out of the lane that end a visit. */
const GONE_S = 15;
export const LANING_S = 600;
const GANK_S = 30;
/** How near an enemy, or a falling one, has to be to be part of the gank. */
const FIGHT_RANGE = 3000;
const TEAM_FIGHT = 4;
/** Hero damage that makes a visit a gank with nobody killed, as a part of an enemy's full health. */
const REAL_DAMAGE = 0.25;
const SHARE_RANGE = 2100;
/** Teammates arriving in a lane within this many seconds of each other are one gank of the side's. */
const TOGETHER_S = 15;
/** Match seconds after arriving that a rotation's soul swing runs to. */
const SWING_S = 60;

export interface Rotation {
  slot: number;
  team: GsTeam;
  from: number;
  to: number;
  /** Ticks: last in the old lane, first in the new one, and last there (or when they died). */
  left: number;
  arrived: number;
  until: number;
  /** Where they were as they arrived. */
  x: number;
  y: number;
  roam: boolean;
  gank: boolean;
  /** Player slots of the enemies killed in the gank with this player on the kill or assist. */
  kills: number[];
  /** They died in the fight. */
  died: boolean;
  /** Trooper souls they took while there (on a roam, only until LANING_S), and how much of that was shared with a teammate. */
  souls: number;
  split: number;
  /** How far their side's soul lead moved, from leaving to SWING_S after arriving, past what it usually moves in that long. */
  swing: number;
}

export interface RotationSums {
  rotations: number;
  roams: number;
  ganks: number;
  /** Ganks with at least one kill. */
  hits: number;
  kills: number;
  deaths: number;
  /** Soul swings added up, and how many: a side's teammates arriving together are one. Missing from stats kept before version 6, and before 7 the usual was still in it. */
  swing?: number;
  swings?: number;
}

export interface PlayerRotations extends RotationSums {
  account_id: number;
  /** Trooper souls over the match, and how much of it was shared. */
  souls: number;
  split: number;
  /** Shared souls taken on roams: what their visits cost the teammates there. */
  roam_split: number;
}

export interface RotationStats {
  players: PlayerRotations[];
  /** Each side's: teammates who arrive together are one gank, and an enemy killed counts once. */
  sides: [RotationSums, RotationSums];
}

const none = (): Required<RotationSums> => ({ rotations: 0, roams: 0, ganks: 0, hits: 0, kills: 0, deaths: 0, swing: 0, swings: 0 });

/** Where each player stands at a tick; null before they were first seen. */
function places(state: GameState) {
  const xy = state.players.map((p) => ({ from: p.from, x: undelta(p.x), y: undelta(p.y) }));
  return (slot: number, tick: number): [number, number] | null => {
    const p = xy[slot]!;
    const i = Math.round((tick - state.first) / state.step) - p.from;
    if (i < 0 || !p.x.length) return null;
    const k = Math.min(p.x.length - 1, i);
    return [p.x[k]!, p.y[k]!];
  };
}

const downAt = (dead: readonly (readonly [number, number | null])[], tick: number) => dead.some(([from, to]) => from <= tick && (to === null || tick < to));

/** The trooper souls each player was paid: [tick, souls, shared with a teammate], by slot. */
export function trooperShares(state: GameState): [number, number, boolean][][] {
  const at = places(state);
  const out = state.players.map(() => [] as [number, number, boolean][]);
  for (const [tick, , x, y, by, souls] of state.troopers ?? []) {
    const taker = state.players[by];
    if (!taker || !souls) continue;
    const near = state.players.flatMap((p, slot) => {
      if (slot === by) return [slot];
      if (p.team !== taker.team || downAt(p.dead, tick)) return [];
      const spot = at(slot, tick);
      return spot && Math.hypot(spot[0] - x, spot[1] - y) <= SHARE_RANGE ? [slot] : [];
    });
    for (const slot of near) out[slot]!.push([tick, souls / near.length, near.length > 1]);
  }
  return out;
}

type Series = "souls" | "kills" | "assists" | "hero_damage" | "max_hp";

/** Every rotation of the match, by when they arrived. */
export function rotations(state: GameState, shares = trooperShares(state)): Rotation[] {
  const { tps, first, last } = state;
  const at = places(state);
  const lanes = state.lanes.map((l) => {
    const lengths = pathLengths(l.path);
    const whole = lengths[lengths.length - 1]!;
    return { lane: l.lane, points: pathBetween(l.path, lengths, whole * BASE_PART, whole * (1 - BASE_PART)) };
  });
  const laneOf = (x: number, y: number): number | null => {
    const near = lanes
      .map((l) => {
        let best = Infinity;
        for (let i = 1; i < l.points.length; i++) {
          const [ax, ay] = l.points[i - 1]!;
          const dx = l.points[i]![0] - ax;
          const dy = l.points[i]![1] - ay;
          const f = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
          best = Math.min(best, (ax + dx * f - x) ** 2 + (ay + dy * f - y) ** 2);
        }
        return { lane: l.lane, d: Math.sqrt(best) };
      })
      .sort((a, b) => a.d - b.d);
    return near[0] && near[0].d <= LANE_RANGE && (near[1]?.d ?? Infinity) > LANES_APART ? near[0].lane : null;
  };
  const squares = new Map<number, number | null>();
  const laneAt = (x: number, y: number): number | null => {
    const [i, j] = [Math.floor(x / SQUARE), Math.floor(y / SQUARE)];
    const key = i * 4096 + j;
    let lane = squares.get(key);
    if (lane === undefined) squares.set(key, (lane = laneOf((i + 0.5) * SQUARE, (j + 0.5) * SQUARE)));
    return lane;
  };
  const series = (slot: number, stat: Series) => (stats[slot]![stat] ??= undelta(state.players[slot]!.stats[stat] ?? []));
  const stats = state.players.map((): Partial<Record<Series, Int32Array>> => ({}));
  const valueOf = (values: Int32Array, tick: number) => (values.length ? values[Math.max(0, Math.min(values.length - 1, Math.floor((tick - first) / tps)))]! : 0);
  /** Their kills or assists went up around a tick: the counts are sampled once a second. */
  const credited = (slot: number, tick: number) => (["kills", "assists"] as const).some((s) => valueOf(series(slot, s), tick + 2 * tps) > valueOf(series(slot, s), tick - 2 * tps));

  /** How far ahead a side is in souls. */
  const lead = (team: GsTeam, tick: number) => state.players.reduce((n, q, i) => n + (q.team === team ? 1 : -1) * valueOf(series(i, "souls"), tick), 0);

  const out: Rotation[] = [];
  state.players.forEach((p, slot) => {
    const enemies = state.players.flatMap((q, i) => (q.team === p.team ? [] : [i]));
    /** Enemies who fell in a stretch near the player, with the player on the kill or assist. */
    const killsIn = (from: number, to: number) =>
      enemies.filter((i) =>
        state.players[i]!.dead.some(([d]) => {
          if (d < from || d > to || !credited(slot, d)) return false;
          const [a, b] = [at(slot, d), at(i, d)];
          return !!a && !!b && Math.hypot(a[0] - b[0], a[1] - b[1]) <= FIGHT_RANGE;
        }),
      );
    let lane: number | null = null; // settled in
    let seen = 0; // last tick there
    let next: number | null = null; // in, not yet settled
    let since = 0;
    /** The rotation whose visit is still going. */
    const visit: { r: Rotation | null } = { r: null };
    const arrive = (to: number) => {
      const travelled = lane !== null && since - seen <= TRAVEL_S * tps;
      if (travelled) {
        const spot = at(slot, since);
        const clock = clockAt(state, since) ?? 0;
        visit.r = { slot, team: p.team, from: lane!, to, left: seen, arrived: since, until: since, x: spot?.[0] ?? 0, y: spot?.[1] ?? 0, roam: clock < LANING_S && to !== p.lane, gank: false, kills: [], died: false, souls: 0, split: 0, swing: 0 };
        out.push(visit.r);
      } else visit.r = null;
      lane = to;
      next = null;
    };
    for (let tick = first; tick <= last; tick += tps) {
      if ((clockAt(state, tick) ?? -1) < 0 || state.pauses.some(([a, b]) => a <= tick && tick < b)) continue;
      const death = p.dead.find(([d, back]) => d <= tick && (back === null || tick < back));
      if (death) {
        // Killed before they had settled is still having got there.
        if (next !== null && lane !== null && next !== lane) arrive(next);
        if (visit.r && death[0] - visit.r.until <= GONE_S * tps) visit.r.until = death[0];
        lane = next = visit.r = null;
        continue;
      }
      const spot = at(slot, tick);
      const here = spot && laneAt(spot[0], spot[1]);
      if (here === null) {
        if (next !== null && lane !== null && next !== lane && killsIn(since, tick).length) arrive(next);
        next = null;
        continue;
      }
      if (here !== lane) {
        if (next !== here) {
          next = here;
          since = tick;
        } else if (tick - since >= SETTLE_S * tps) arrive(here);
        else continue;
        if (lane !== here) continue;
      }
      next = null;
      seen = tick;
      if (visit.r) {
        if (tick - visit.r.until > GONE_S * tps) visit.r = null;
        else visit.r.until = tick;
      }
    }
  });

  for (const r of out) {
    const p = state.players[r.slot]!;
    for (const [tick, souls, shared] of shares[r.slot]!) {
      if (tick < r.arrived || tick > r.until || (r.roam && (clockAt(state, tick) ?? 0) >= LANING_S)) continue;
      r.souls += souls;
      if (shared) r.split += souls;
    }
    const over = Math.min(last, tickAtClock(state, (clockAt(state, r.arrived) ?? 0) + SWING_S));
    const usual = (lead(r.team, last) / (clockAt(state, last) || 1)) * ((clockAt(state, over) ?? 0) - (clockAt(state, r.left) ?? 0));
    r.swing = lead(r.team, over) - lead(r.team, r.left) - usual;
    // Home again while the lanes still stand.
    if (r.to === p.lane && (clockAt(state, r.arrived) ?? 0) < LANING_S) continue;
    const end = Math.min(last, r.until + 2 * tps, r.arrived + GANK_S * tps);
    const near = new Set<number>();
    for (let tick = r.arrived; tick <= end; tick += tps) {
      const me = at(r.slot, tick);
      if (!me) continue;
      state.players.forEach((q, i) => {
        if (q.team === r.team || near.has(i) || downAt(q.dead, tick)) return;
        const them = at(i, tick);
        if (them && Math.hypot(me[0] - them[0], me[1] - them[1]) <= FIGHT_RANGE) near.add(i);
      });
    }
    if (!near.size || near.size >= TEAM_FIGHT) continue;
    const kills = state.players.flatMap((q, i) =>
      near.has(i) && q.dead.some(([d]) => {
        if (d < r.arrived || d > end || !credited(r.slot, d)) return false;
        const [a, b] = [at(r.slot, d), at(i, d)];
        return !!a && !!b && Math.hypot(a[0] - b[0], a[1] - b[1]) <= FIGHT_RANGE;
      }) ? [i] : [],
    );
    const died = p.dead.some(([d]) => d >= r.arrived && d <= end);
    const damage = valueOf(series(r.slot, "hero_damage"), end) - valueOf(series(r.slot, "hero_damage"), r.arrived);
    const health = [...near].reduce((n, i) => n + valueOf(series(i, "max_hp"), r.arrived), 0) / near.size;
    if (!kills.length && !died && !(health > 0 && damage >= REAL_DAMAGE * health)) continue;
    Object.assign(r, { gank: true, kills, died });
  }
  return out.sort((a, b) => a.arrived - b.arrived || a.slot - b.slot);
}

export function rotationStats(state: GameState): RotationStats {
  const shares = trooperShares(state);
  const all = rotations(state, shares);
  const players = state.players.map((p, slot): PlayerRotations => {
    const mine = all.filter((r) => r.slot === slot);
    const s = { account_id: p.account_id, ...addRotations(mine.map(countRotation)), souls: 0, split: 0, roam_split: 0 };
    for (const r of mine) if (r.roam) s.roam_split += r.split;
    for (const [, souls, shared] of shares[slot]!) {
      s.souls += souls;
      if (shared) s.split += souls;
    }
    for (const k of ["souls", "split", "roam_split"] as const) s[k] = Math.round(s[k]);
    return s;
  });
  const sides = ([0, 1] as const).map((team) => {
    const s = none();
    const groups: { lane: number; at: number; kills: Set<number> }[] = [];
    const moves: { lane: number; at: number }[] = [];
    for (const r of all) {
      if (r.team !== team) continue;
      s.rotations++;
      if (r.roam) s.roams++;
      if (!moves.some((m) => m.lane === r.to && r.arrived - m.at <= TOGETHER_S * state.tps)) {
        moves.push({ lane: r.to, at: r.arrived });
        s.swing += r.swing;
        s.swings++;
      }
      if (!r.gank) continue;
      if (r.died) s.deaths++;
      let g = groups.find((g) => g.lane === r.to && r.arrived - g.at <= TOGETHER_S * state.tps);
      if (!g) groups.push((g = { lane: r.to, at: r.arrived, kills: new Set() }));
      for (const k of r.kills) g.kills.add(k);
    }
    s.ganks = groups.length;
    s.hits = groups.filter((g) => g.kills.size).length;
    s.kills = groups.reduce((n, g) => n + g.kills.size, 0);
    return s;
  }) as [RotationSums, RotationSums];
  return { players, sides };
}

/** Rotations added up: one player's or side's, over several matches or part of one. */
export function addRotations(list: readonly RotationSums[]): Required<RotationSums> {
  const out = none();
  for (const s of list) for (const k of Object.keys(out) as (keyof RotationSums)[]) out[k] += s[k] ?? 0;
  return out;
}

/** One rotation, counted. */
export function countRotation(r: Rotation): RotationSums {
  return { rotations: 1, roams: r.roam ? 1 : 0, ganks: r.gank ? 1 : 0, hits: r.kills.length ? 1 : 0, kills: r.kills.length, deaths: r.gank && r.died ? 1 : 0, swing: r.swing, swings: 1 };
}

/** Kills per gank; null without a gank. */
export const gankKills = (s: Pick<RotationSums, "ganks" | "kills">): number | null => (s.ganks ? s.kills / s.ganks : null);

/** Souls the lead moved by per rotation, past the usual; null without one. */
export const rotationSwing = (s: Pick<RotationSums, "swing" | "swings">): number | null => (s.swings ? (s.swing ?? 0) / s.swings : null);
