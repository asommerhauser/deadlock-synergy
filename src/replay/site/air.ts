// AIR and its parts as a match goes: what a player's Adjusted Impact Rating stands at, at any moment of a match's
// game-state timeline (game-state.ts), worked out as the game's own is once it is over.
//
// The finished game's AIR is made by the ladder's stats views (apps/api migrations-ladder 0028, lib/advanced.ts):
//   Fight+          fight volume a minute, over what's normal on the hero in a game that long
//   Alive+          share of the game alive, over what's normal
//   Rating vs team  match rating less the teammates' average
//   AIR = 15 + 5 × (0.60 z(Fight+) + 0.10 z(Alive+) + 0.30 z(Rating vs team)) ÷ 0.832
//
// Partway through, only what's normal differs: most of a game's fighting and dying comes late, so its norms asked
// of the eighth minute would have everyone far below average. The curves below move them: how much of the finished
// game's rate an average player has at each share of the game, and how far players are spread around it by then,
// fitted by apps/api/scripts/air-so-far.py on the game's own snapshots of 456 players in 38 matches (December
// 2026). They all end on 1, so AIR so far ends on the game's own AIR, to the decimal. On those matches its
// average and spread are the same at every minute, and it agrees with the final AIR by r 0.30 at 3:00, 0.53 at
// 12:00, 0.74 at 20:00 and 0.89 at 30:00: early on it says who is ahead, not who will end up so.
//
// Damage, healing, denies, kills and deaths are read off the timeline by the second. Mitigation, shields,
// healing prevented and farm come from the game's snapshots (GsPlayer.post): between two of them they are taken
// to have grown as the lobby's hero damage did, since that is when they happen (farm: with the clock).
import { GS_POST, clockAt, undelta, type GameState, type GsPost, type GsStat, type GsTeam } from "./game-state";

/** Fight volume in HP: each stat against a point of hero damage, the match rating's weights over its damage weight. */
export const FIGHT_WEIGHTS = {
  player_damage: 1,
  damage_mitigated: 0.49,
  healing: 0.45,
  shielding: 0.58,
  heal_prevented: 1.76,
} as const;

/** The match rating's weights: tracklock's published v7 set (apps/api lib/rating.ts). */
export const RATING_WEIGHTS = {
  player_damage: 0.0484,
  assists: 88.4,
  kills: 125.1,
  damage_mitigated: 0.0237,
  healing: 0.0219,
  shielding: 0.0282,
  creep_kills: 1.5,
  obj_damage: 0.049,
  heal_prevented: 0.085,
  denies: 56.7,
  deaths: -82.1,
} as const;

export type RatingStats = Record<keyof typeof RATING_WEIGHTS, number>;

export function rawScore(stats: RatingStats): number {
  let score = 0;
  for (const [stat, weight] of Object.entries(RATING_WEIGHTS)) {
    score += stats[stat as keyof RatingStats] * weight;
  }
  return score;
}

/** Lobby-relative 0..100 rating for each match score. */
export function lobbyRatings(scores: number[]): number[] {
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const sd = Math.sqrt(scores.reduce((a, s) => a + (s - mean) ** 2, 0) / scores.length);
  return scores.map((s) => {
    const z = sd > 0 ? (s - mean) / sd : 0;
    return Math.min(100, Math.max(0, 50 + 15 * z));
  });
}

/** What's normal on a hero over a whole game of the match's length (ladder_advanced_norms). */
export interface HeroNorm {
  fight_pm: number;
  farm_pm: number;
  alive: number;
  /** Shares of a full side's fight volume and objective damage. */
  fight_share: number;
  obj_share: number;
  /** The match rating's raw score to expect on the hero. */
  raw: number;
}

/** GET /game-states/<match>/norms */
export interface AirNorms {
  heroes: Record<number, HeroNorm>;
  /** The raw score expected of each account when the site rated this very game, where it did: what its stored rating stands on. */
  raw: Record<number, number>;
}

/** By share of the game played, a knot every tenth (apps/api/scripts/air-so-far.py). */
const CURVES = {
  fight: [0.175, 0.29, 0.361, 0.438, 0.485, 0.556, 0.639, 0.696, 0.804, 0.86, 1],
  farm: [0.665, 0.782, 0.864, 0.898, 0.941, 0.946, 0.976, 0.986, 0.999, 1.006, 1],
  dead: [0.024, 0.072, 0.131, 0.243, 0.341, 0.463, 0.59, 0.624, 0.779, 0.865, 1],
  raw: [0, 0.041, 0.095, 0.169, 0.242, 0.328, 0.438, 0.523, 0.67, 0.772, 1],
  fightSpread: [1.164, 1.331, 1.129, 1.054, 1.08, 1.142, 1.068, 1.016, 1.045, 1.013, 1],
  aliveSpread: [0.238, 0.286, 0.321, 0.423, 0.485, 0.548, 0.653, 0.653, 0.74, 0.82, 1],
} as const;

function on(curve: readonly number[], share: number): number {
  const at = Math.max(0, Math.min(1, share)) * 10;
  const i = Math.min(9, Math.floor(at));
  return curve[i]! + (curve[i + 1]! - curve[i]!) * (at - i);
}

/** The game's first snapshot: before it there is nothing to go by. */
export const AIR_FROM_S = 180;

export interface AirAt {
  air: number;
  fight_plus: number;
  farm_plus: number;
  alive_plus: number;
  uptime: number;
  match_rating: number;
  rating_vs_team: number;
  /** Points of the side's fight volume and objective damage over the hero's usual share. */
  fight_share: number | null;
  obj_share: number | null;
  /** Share of the side's fight volume over share of its souls. */
  efficiency: number | null;
  /** Fight volume so far, in HP. */
  fight_volume: number;
}

export type PostAt = Record<Exclude<GsPost, "clock">, number>;

export interface AirRun {
  /** The game's length as the game counts it: its last snapshot's clock. Null: the recording has no snapshots. */
  end: number | null;
  /** Every player's snapshot numbers at a tick, by slot; null where there are none. */
  post(tick: number): (PostAt | null)[];
  /** Every player's AIR and its parts at a tick, by slot; null before AIR_FROM_S, or without norms or snapshots. */
  at(tick: number): AirAt[] | null;
}

/** The clock length the match's norms are picked by; null when its recording has no snapshots to work from. */
export function airLength(state: GameState): number | null {
  const ends = state.players.map((p) => p.post?.at(-1)?.[0] ?? 0);
  return ends.length && ends.every((e) => e >= AIR_FROM_S) ? Math.max(...ends) : null;
}

/** Opens a match's timeline for AIR at any moment of it. */
export function airRun(state: GameState, norms: AirNorms | null): AirRun {
  const end = airLength(state);
  const players = state.players.map((p) => ({ p, series: Object.fromEntries(Object.entries(p.stats).map(([k, v]) => [k, undelta(v)])) as Record<GsStat, Int32Array> }));
  const stat = (i: number, key: GsStat, tick: number) => {
    const s = players[i]!.series[key];
    return s?.length ? s[Math.max(0, Math.min(s.length - 1, Math.floor((tick - state.first) / state.tps)))]! : 0;
  };
  const clock = (tick: number) => Math.min(end ?? Infinity, clockAt(state, tick) ?? 0);

  // The lobby's hero damage by the clock second.
  const damage: number[] = [];
  for (let i = 0, n = Math.max(0, ...players.map((q) => q.series.hero_damage?.length ?? 0)); i < n; i++) {
    const tick = state.first + i * state.tps;
    const s = Math.floor(clockAt(state, tick) ?? -1);
    if (s >= 0) damage[s] = players.reduce((sum, _, slot) => sum + stat(slot, "hero_damage", tick), 0);
  }
  const damageAt = (s: number) => damage[Math.min(damage.length - 1, Math.max(0, Math.round(s)))] ?? 0;

  const post = (tick: number): (PostAt | null)[] => {
    const now = clock(tick);
    return players.map(({ p }) => {
      if (!p.post?.length) return null;
      const i = p.post.findIndex((row) => row[0]! >= now);
      const next = p.post[i < 0 ? p.post.length - 1 : i]!;
      const last = i > 0 ? p.post[i - 1]! : i < 0 ? next : next.map(() => 0);
      const [a, b] = [last[0]!, next[0]!];
      const time = b > a ? Math.max(0, Math.min(1, (now - a) / (b - a))) : 1;
      const dealt = damageAt(b) - damageAt(a);
      const fought = time > 0 && time < 1 && dealt > 0 ? Math.max(0, Math.min(1, (damageAt(now) - damageAt(a)) / dealt)) : time;
      return Object.fromEntries(
        GS_POST.flatMap((key, k) => {
          if (key === "clock") return [];
          const byClock = key === "creep_kills" || key === "neutral_kills" || key === "weapon_power" || key === "spirit_power";
          return [[key, last[k]! + (next[k]! - last[k]!) * (byClock ? time : fought)]];
        }),
      ) as PostAt;
    });
  };

  const at = (tick: number): AirAt[] | null => {
    const now = clock(tick);
    if (!norms || end === null || now < AIR_FROM_S) return null;
    const share = now / end;
    const extra = post(tick);
    const rows = players.map(({ p }, i) => {
      const norm = norms.heroes[p.hero_id] ?? norms.heroes[0];
      const e = extra[i]!;
      if (!norm || !e) return null;
      const s: RatingStats = {
        player_damage: stat(i, "hero_damage", tick),
        kills: stat(i, "kills", tick),
        assists: stat(i, "assists", tick),
        deaths: stat(i, "deaths", tick),
        denies: stat(i, "denies", tick),
        healing: stat(i, "healing", tick),
        obj_damage: stat(i, "objective_damage", tick),
        damage_mitigated: e.mitigated,
        shielding: e.shielding,
        heal_prevented: e.heal_prevented,
        creep_kills: e.creep_kills,
      };
      const volume = (Object.keys(FIGHT_WEIGHTS) as (keyof typeof FIGHT_WEIGHTS)[]).reduce((n, k) => n + s[k] * FIGHT_WEIGHTS[k], 0);
      let dead = 0;
      for (const [from, to] of p.dead) if (from < tick) dead += Math.max(0, clock(Math.min(tick, to ?? tick)) - clock(from));
      return {
        team: p.team,
        norm,
        volume,
        souls: stat(i, "souls", tick),
        objective: s.obj_damage,
        fight: (volume * 60) / now / (norm.fight_pm * on(CURVES.fight, share)),
        farm: ((e.creep_kills + e.neutral_kills + s.denies) * 60) / now / (norm.farm_pm * on(CURVES.farm, share)),
        alive: (1 - Math.min(1, dead / now)) / (1 - (1 - norm.alive) * on(CURVES.dead, share)),
        score: rawScore(s) - (norms.raw[p.account_id] ?? norm.raw) * on(CURVES.raw, share),
      };
    });
    if (rows.some((r) => r === null)) return null;
    const all = rows as NonNullable<(typeof rows)[number]>[];
    const ratings = lobbyRatings(all.map((r) => r.score));
    const side = ([0, 1] as const).map((team: GsTeam) => {
      const of = all.filter((r) => r.team === team);
      const sum = (key: "volume" | "souls" | "objective") => of.reduce((n, r) => n + r[key], 0);
      return { players: of.length, volume: sum("volume"), souls: sum("souls"), objective: sum("objective"), rating: all.reduce((n, r, i) => (r.team === team ? n + ratings[i]! : n), 0) };
    });
    const z = (v: number) => Math.max(-3, Math.min(3, v));
    return all.map((r, i): AirAt => {
      const team = side[r.team]!;
      const vs = team.players > 1 ? ratings[i]! - (team.rating - ratings[i]!) / (team.players - 1) : 0;
      const usual = (part: number) => Math.min(1, (part * 6) / team.players);
      const fought = team.volume > 0 ? r.volume / team.volume : null;
      return {
        air: 15 + (5 * (0.6 * z((r.fight - 1) / (0.278 * on(CURVES.fightSpread, share))) + 0.1 * z((r.alive - 1) / (0.056 * on(CURVES.aliveSpread, share))) + 0.3 * z(vs / 12.6))) / 0.832,
        fight_plus: r.fight,
        farm_plus: r.farm,
        alive_plus: r.alive,
        uptime: 100 * (0.5 * r.fight + 0.5 * r.farm) * r.alive * r.alive,
        match_rating: ratings[i]!,
        rating_vs_team: vs,
        fight_share: fought === null ? null : 100 * (fought - usual(r.norm.fight_share)),
        obj_share: team.objective > 0 ? 100 * (r.objective / team.objective - usual(r.norm.obj_share)) : null,
        efficiency: fought !== null && r.souls > 0 && team.souls > 0 ? fought / (r.souls / team.souls) : null,
        fight_volume: r.volume,
      };
    });
  };

  return { end, post, at };
}
