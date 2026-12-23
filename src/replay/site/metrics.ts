// The stat registry: every number the stats pages show, where it comes from
// and how it reads. The API builds its SQL from `agg` (keys are code
// constants, never user input), and the dashboard formats and groups by it.
//
// A metric key is a column of the per-game stat rows (game_player_stats plus
// the stage, lane-matchup and objective columns the API joins on). Aggregates
// over several games use `agg`:
//   avg      the mean of the per-game values
//   ratio    SUM(num) / SUM(den), so a long game weighs more than a short one
//   per_min  SUM(col) x 60 / SUM(duration_s)

import { OBJECTIVES, OBJECTIVE_LABELS, type Objective } from "./objectives";

export const STAT_GROUPS = ["overview", "farming", "fighting", "objectives", "gunplay", "advanced"] as const;
export type StatGroup = (typeof STAT_GROUPS)[number];

export const STAT_GROUP_LABELS: Record<StatGroup, string> = {
  overview: "Overview",
  farming: "Farming",
  fighting: "Fighting",
  objectives: "Objectives",
  gunplay: "Gunplay",
  advanced: "Advanced",
};

export type MetricFormat =
  | "int" // 12,345
  | "dec1" // 12.3
  | "dec2" // 1.23
  | "pct" // 0.123 -> 12.3%
  | "index" // 1.12 -> +12%
  | "signed" // -1.5 -> −1.5, +2 -> +2
  | "signed_int";

export type MetricAgg =
  | { kind: "avg" }
  | { kind: "ratio"; num: string; den: string }
  | { kind: "per_min"; col: string };

export interface Metric {
  key: string;
  /** Column header. */
  label: string;
  /** Full name, for tooltips and pickers. */
  name: string;
  /** One line on what it measures. */
  description: string;
  groups: readonly StatGroup[];
  format: MetricFormat;
  agg: MetricAgg;
  /** 1: higher is better, -1: lower is better, 0: neither. */
  better: 1 | -1 | 0;
  /** Only meaningful across several games (an aggregate), not on one game's row. */
  aggregateOnly?: boolean;
  /** How it's worked out, for the popup on its header: the formula a line at a time, then what it is a model of. */
  formula?: { lines: readonly string[]; models: string };
  /** In a group other than its first, the column it comes right after there (null: first in it; else registry order). */
  after?: Partial<Record<StatGroup, string | null>>;
}

const avg: MetricAgg = { kind: "avg" };
const perMin = (col: string): MetricAgg => ({ kind: "per_min", col });
const ratio = (num: string, den: string): MetricAgg => ({ kind: "ratio", num, den });

const objectiveMetrics: Metric[] = OBJECTIVES.flatMap((o: Objective): Metric[] => {
  const label = OBJECTIVE_LABELS[o];
  const one = label.endsWith("s") && o !== "mid_boss" ? label.slice(0, -1) : label;
  return [
    {
      key: `${o}_plus_minus`,
      label: `${label} ±`,
      name: `${label} plus-minus`,
      description: `${one}s the player's team took minus the ones it lost, per game.`,
      groups: ["objectives"],
      format: "signed",
      agg: avg,
      better: 1,
    },
    {
      key: `${o}_share`,
      label: `${label} %`,
      name: `${label} share`,
      description: `Of every ${one.toLowerCase()} taken in the player's games, the share their team took.`,
      groups: ["objectives"],
      format: "pct",
      agg: ratio(`${o}_taken`, `${o}_taken + ${o}_lost`),
      better: 1,
      aggregateOnly: true,
    },
  ];
});

export const METRICS: readonly Metric[] = [
  // --- Overview ---------------------------------------------------------------
  {
    key: "match_rating",
    label: "Rating",
    name: "Match rating",
    description: "0–100, 50 is the lobby average. Weighted stats, adjusted for the hero, against the other 11 players in the game.",
    groups: ["overview"],
    format: "dec1",
    agg: avg,
    better: 1,
  },
  {
    key: "kills",
    label: "K",
    name: "Kills",
    description: "Hero kills.",
    groups: ["overview", "fighting"],
    format: "dec1",
    agg: avg,
    better: 1,
  },
  {
    key: "deaths",
    label: "D",
    name: "Deaths",
    description: "Deaths.",
    groups: ["overview", "fighting"],
    format: "dec1",
    agg: avg,
    better: -1,
  },
  {
    key: "assists",
    label: "A",
    name: "Assists",
    description: "Kill assists.",
    groups: ["overview", "fighting"],
    format: "dec1",
    agg: avg,
    better: 1,
  },
  {
    key: "kda",
    label: "KDA",
    name: "KDA",
    description: "(Kills + assists) / deaths. Over several games: total kills and assists over total deaths.",
    groups: ["overview", "fighting"],
    format: "dec2",
    agg: ratio("kills + assists", "deaths"),
    better: 1,
  },
  {
    key: "kp",
    label: "KP",
    name: "Kill participation",
    description: "Share of the team's kills the player had a kill or an assist on.",
    groups: ["overview", "fighting"],
    format: "pct",
    agg: avg,
    better: 1,
  },
  {
    key: "damage_per_kp",
    label: "Dmg/KP",
    name: "Damage per kill participation",
    description: "Hero damage for every kill the player took part in. High with low KP means damage that isn't turning into kills.",
    groups: ["fighting"],
    format: "int",
    agg: ratio("player_damage", "kills + assists"),
    better: 0,
  },
  {
    key: "gold_per_min",
    label: "Souls/min",
    name: "Souls per minute",
    description: "Net worth at the end of the game per minute played.",
    groups: ["overview", "farming"],
    format: "int",
    agg: perMin("net_worth"),
    better: 1,
  },
  {
    key: "damage_per_min",
    label: "Dmg/min",
    name: "Hero damage per minute",
    description: "Damage to enemy heroes per minute played.",
    groups: ["overview", "fighting"],
    format: "int",
    agg: perMin("player_damage"),
    better: 1,
  },
  {
    key: "obj_damage_per_min",
    label: "Obj/min",
    name: "Objective damage per minute",
    description: "Damage to Guardians, Walkers, Shrines, the Patron and the Mid Boss per minute played.",
    groups: ["overview", "objectives"],
    format: "int",
    agg: perMin("obj_damage"),
    better: 1,
  },

  // --- Farming ----------------------------------------------------------------
  {
    key: "net_worth",
    label: "Souls",
    name: "Souls",
    description: "Net worth at the end of the game.",
    groups: ["farming"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "last_hits",
    label: "LH",
    name: "Last hits",
    description: "Last hits on creeps and neutrals.",
    groups: ["farming"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "last_hits_per_min",
    label: "LH/min",
    name: "Last hits per minute",
    description: "Last hits per minute played.",
    groups: ["farming"],
    format: "dec1",
    agg: perMin("last_hits"),
    better: 1,
  },
  {
    key: "creep_kills",
    label: "Creeps",
    name: "Lane creeps",
    description: "Lane creeps killed.",
    groups: ["farming"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "neutral_kills",
    label: "Neutrals",
    name: "Neutral kills",
    description: "Jungle camps' neutrals killed.",
    groups: ["farming"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "denies",
    label: "Denies",
    name: "Denies",
    description: "Enemy souls denied.",
    groups: ["farming"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "level",
    label: "Lvl",
    name: "Level",
    description: "Hero level at the end of the game.",
    groups: ["farming"],
    format: "dec1",
    agg: avg,
    better: 1,
  },
  {
    key: "early_souls",
    label: "Souls @10",
    name: "Souls at 10:00",
    description: "Net worth at ten minutes.",
    groups: ["farming"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "late_souls",
    label: "Souls @20",
    name: "Souls at 20:00",
    description: "Net worth at twenty minutes.",
    groups: ["farming"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "end_souls",
    label: "Souls end",
    name: "Souls at the end",
    description: "Net worth when the game ended.",
    groups: ["farming"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "early_souls_index",
    label: "vs hero @10",
    name: "Souls vs hero norm at 10:00",
    description: "Souls at ten minutes against what's normal on that hero. +10% means a tenth ahead of the hero's usual pace.",
    groups: ["farming"],
    format: "index",
    agg: avg,
    better: 1,
  },
  {
    key: "late_souls_index",
    label: "vs hero @20",
    name: "Souls vs hero norm at 20:00",
    description: "Souls at twenty minutes against what's normal on that hero.",
    groups: ["farming"],
    format: "index",
    agg: avg,
    better: 1,
  },
  {
    key: "end_souls_index",
    label: "vs hero end",
    name: "Souls vs hero norm at the end",
    description: "Final souls per minute against what's normal on that hero.",
    groups: ["farming"],
    format: "index",
    agg: avg,
    better: 1,
  },
  {
    key: "early_lane_win",
    label: "Lane won @10",
    name: "Lane won at 10:00",
    description: "Ahead of the opponent in the same position at ten minutes, hero-adjusted. A tie counts half.",
    groups: ["farming"],
    format: "pct",
    agg: avg,
    better: 1,
  },
  {
    key: "late_lane_win",
    label: "Lane won @20",
    name: "Lane won at 20:00",
    description: "Ahead of the opponent in the same position at twenty minutes, hero-adjusted.",
    groups: ["farming"],
    format: "pct",
    agg: avg,
    better: 1,
  },
  {
    key: "end_lane_win",
    label: "Lane won end",
    name: "Lane won at the end",
    description: "Ahead of the opponent in the same position when the game ended, hero-adjusted.",
    groups: ["farming"],
    format: "pct",
    agg: avg,
    better: 1,
  },
  {
    key: "early_souls_margin",
    label: "± lane @10",
    name: "Souls margin vs lane at 10:00",
    description: "Hero-adjusted souls ahead of (or behind) the opponent in the same position at ten minutes.",
    groups: ["farming"],
    format: "signed_int",
    agg: avg,
    better: 1,
  },
  {
    key: "late_souls_margin",
    label: "± lane @20",
    name: "Souls margin vs lane at 20:00",
    description: "Hero-adjusted souls ahead of (or behind) the opponent in the same position at twenty minutes.",
    groups: ["farming"],
    format: "signed_int",
    agg: avg,
    better: 1,
  },
  {
    key: "end_souls_margin",
    label: "± lane end",
    name: "Souls margin vs lane at the end",
    description: "Hero-adjusted souls ahead of (or behind) the opponent in the same position when the game ended.",
    groups: ["farming"],
    format: "signed_int",
    agg: avg,
    better: 1,
  },

  // --- Fighting ---------------------------------------------------------------
  {
    key: "player_damage",
    label: "Damage",
    name: "Hero damage",
    description: "Damage dealt to enemy heroes.",
    groups: ["fighting"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "damage_taken",
    label: "Taken",
    name: "Damage taken",
    description: "Damage taken from enemy heroes.",
    groups: ["fighting"],
    format: "int",
    agg: avg,
    better: 0,
  },
  {
    key: "damage_taken_per_min",
    label: "Taken/min",
    name: "Damage taken per minute",
    description: "Damage taken per minute played.",
    groups: ["fighting"],
    format: "int",
    agg: perMin("damage_taken"),
    better: 0,
  },
  {
    key: "damage_mitigated",
    label: "Mitigated",
    name: "Damage mitigated",
    description: "Damage prevented by armour, resistances and the like.",
    groups: ["fighting"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "damage_mitigated_per_min",
    label: "Mitig/min",
    name: "Damage mitigated per minute",
    description: "Damage mitigated per minute played.",
    groups: ["fighting"],
    format: "int",
    agg: perMin("damage_mitigated"),
    better: 1,
  },
  {
    key: "healing",
    label: "Healing",
    name: "Healing",
    description: "Healing done, self and teammates.",
    groups: ["fighting"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "healing_per_min",
    label: "Heal/min",
    name: "Healing per minute",
    description: "Healing per minute played.",
    groups: ["fighting"],
    format: "int",
    agg: perMin("healing"),
    better: 1,
  },
  {
    key: "teammate_healing",
    label: "Ally heal",
    name: "Teammate healing",
    description: "Healing done to teammates.",
    groups: ["fighting"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "shielding",
    label: "Shields",
    name: "Shielding",
    description: "Damage absorbed by shields the player put up.",
    groups: ["fighting"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "heal_prevented",
    label: "Anti-heal",
    name: "Healing prevented",
    description: "Enemy healing stopped by healing reduction.",
    groups: ["fighting"],
    format: "int",
    agg: avg,
    better: 1,
  },

  // --- Objectives -------------------------------------------------------------
  {
    key: "obj_damage",
    label: "Obj dmg",
    name: "Objective damage",
    description: "Damage to Guardians, Walkers, Shrines, the Patron and the Mid Boss.",
    groups: ["objectives"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "obj_plus_minus",
    label: "Obj ±",
    name: "Objective plus-minus",
    description: "Every objective the player's team took minus every one it lost (Guardians, Walkers, Shrines, the Mid Boss, the Rejuvenator), per game.",
    groups: ["objectives"],
    format: "signed",
    agg: avg,
    better: 1,
  },
  ...objectiveMetrics,

  // --- Gunplay ----------------------------------------------------------------
  {
    key: "accuracy",
    label: "Accuracy",
    name: "Accuracy",
    description: "Shots that hit anything, out of shots fired.",
    groups: ["gunplay"],
    format: "pct",
    agg: ratio("shots_hit", "shots_hit + shots_missed"),
    better: 1,
  },
  {
    key: "headshot_pct",
    label: "HS%",
    name: "Headshot rate",
    description: "Bullets that hit a hero's head, out of bullets that hit heroes.",
    groups: ["gunplay"],
    format: "pct",
    agg: ratio("headshots", "bullets_hit"),
    better: 1,
  },
  {
    key: "shots_hit",
    label: "Hits",
    name: "Shots hit",
    description: "Shots that hit anything.",
    groups: ["gunplay"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "shots_missed",
    label: "Misses",
    name: "Shots missed",
    description: "Shots that hit nothing.",
    groups: ["gunplay"],
    format: "int",
    agg: avg,
    better: -1,
  },
  {
    key: "bullets_hit",
    label: "Hero hits",
    name: "Bullets on heroes",
    description: "Bullets that hit an enemy hero.",
    groups: ["gunplay"],
    format: "int",
    agg: avg,
    better: 1,
  },
  {
    key: "headshots",
    label: "Headshots",
    name: "Headshots",
    description: "Bullets that hit an enemy hero's head.",
    groups: ["gunplay"],
    format: "int",
    agg: avg,
    better: 1,
  },

  // --- Advanced ---------------------------------------------------------------
  // Worked out per game in the ladder's stats views (lib/advanced.ts, ladder
  // migration 0023) against the hero's norm at that game length and against the
  // player's own team; the formulas here are those, for the popup on each
  // header. Change them together.
  {
    key: "air",
    label: "AIR",
    name: "Adjusted Impact Rating",
    description: "How well a player used their game, as one number. 15 is average.",
    groups: ["advanced", "overview"],
    after: { overview: null },
    format: "dec1",
    agg: avg,
    better: 1,
    formula: {
      lines: [
        "AIR = 15 + 5 × S ÷ 0.832",
        "S = 0.60·z(Fight+) + 0.10·z(Alive+) + 0.30·z(Rating vs team)",
        "z(x) = (x − average) ÷ spread, at most ±3",
      ],
      models: "Fight+, Alive+ and Rating vs team on one scale, weighted by how well each predicts a player's later wins. 15 is an average game, 20 a strong one, 10 a weak one.",
    },
  },
  {
    key: "uptime",
    label: "Uptime+",
    name: "Uptime+",
    description: "How busy a player was all game: fighting or farming, and not dead. 100 is normal for the hero.",
    groups: ["advanced"],
    format: "int",
    agg: avg,
    better: 1,
    formula: {
      lines: ["Uptime+ = 100 × (½·Fight+ + ½·Farm+) × Alive+²"],
      models: "Time on the map doing something. Fighting can stand in for farming and the other way round; time dead counts twice over.",
    },
  },
  {
    key: "fight_plus",
    label: "Fight+",
    name: "Fight+",
    description: "Fighting per minute against what's normal on the hero in a game that long.",
    groups: ["advanced"],
    format: "index",
    agg: avg,
    better: 1,
    formula: {
      lines: ["Fight+ = fight volume per min ÷ hero norm", "fight volume = damage + 0.49·mitigated + 0.45·healing + 0.58·shields + 1.76·healing prevented"],
      models: "Everything a fight asks for, in HP: a tank's mitigation and a support's healing count beside damage.",
    },
  },
  {
    key: "farm_plus",
    label: "Farm+",
    name: "Farm+",
    description: "Creeps, neutrals and denies per minute against what's normal on the hero in a game that long.",
    groups: ["advanced"],
    format: "index",
    agg: avg,
    better: 1,
    formula: {
      lines: ["Farm+ = (creeps + neutrals + denies) per min ÷ hero norm"],
      models: "Souls made by farming, not by winning: kills and objectives are left out, so a losing team's farmer still shows.",
    },
  },
  {
    key: "alive_plus",
    label: "Alive+",
    name: "Alive+",
    description: "Share of the game spent alive against what's normal on the hero in a game that long.",
    groups: ["advanced"],
    format: "index",
    agg: avg,
    better: 1,
    formula: {
      lines: ["Alive+ = (1 − time dead ÷ game length) ÷ hero norm"],
      models: "Staying on the map. Time dead is every wait for a respawn, so a late death costs more than an early one. Games stored without their respawn times use deaths × (3.45 s + 0.93 s per minute of game).",
    },
  },
  {
    key: "lane_plus",
    label: "Lane+",
    name: "Lane+",
    description: "Souls the lane got ahead at 10:00 beyond what the partner, the opponents and the heroes predicted.",
    groups: ["advanced"],
    format: "signed_int",
    agg: avg,
    better: 1,
    formula: {
      lines: [
        "Lane+ = lane lead @10 − expected lead",
        "lane lead = (own + partner's − opponents' hero-adjusted souls) ÷ 2",
        "expected = (partner − opponents) ÷ 2 in lane ratings + (own + partner's − opponents' heroes) ÷ 2 in hero terms",
      ],
      models: "Winning lane on souls, with who you laned with and against taken out. Ratings come from earlier ranked games only and move after each one; a player's own is left out, so over many games Lane+ is what they add to their lane's lead.",
    },
  },
  {
    key: "fight_share",
    label: "Fight share",
    name: "Fight share",
    description: "Share of the team's fighting, in points above or below the hero's usual share.",
    groups: ["advanced"],
    format: "signed",
    agg: avg,
    better: 1,
    formula: {
      lines: ["Fight share = 100 × (fight volume ÷ team's fight volume − hero's usual share)"],
      models: "Who carries the team's fights. Measured against their own side only, so winning or losing doesn't move it.",
    },
  },
  {
    key: "obj_share",
    label: "Obj share",
    name: "Objective share",
    description: "Share of the team's objective damage, in points above or below the hero's usual share.",
    groups: ["advanced"],
    format: "signed",
    agg: avg,
    better: 1,
    formula: {
      lines: ["Obj share = 100 × (objective damage ÷ team's objective damage − hero's usual share)"],
      models: "Who takes the team's objectives, also when the team is losing and takes few.",
    },
  },
  {
    key: "rating_vs_team",
    label: "vs team",
    name: "Rating vs team",
    description: "Match rating above or below the teammates' average.",
    groups: ["advanced"],
    format: "signed",
    agg: avg,
    better: 1,
    formula: {
      lines: ["Rating vs team = match rating − average rating of the teammates"],
      models: "Best on the team or carried by it, win or lose.",
    },
  },
  {
    key: "efficiency",
    label: "Usage",
    name: "Usage",
    description: "Fighting per soul taken: share of the team's fighting over share of its souls.",
    groups: ["advanced"],
    format: "dec2",
    agg: avg,
    better: 1,
    formula: {
      lines: ["Usage = share of team's fight volume ÷ share of team's souls"],
      models: "What a player gives back for the farm they take. Over 1: more of the fighting than of the souls.",
    },
  },
];

/** The advanced stats, in the order their tab shows them. */
export const ADVANCED_KEYS: readonly string[] = METRICS.filter((m) => m.groups[0] === "advanced").map((m) => m.key);

export const METRIC_BY_KEY: ReadonlyMap<string, Metric> = new Map(METRICS.map((m) => [m.key, m]));

/**
 * Kills, deaths and assists. Tables and stat lists show them as one K/D/A
 * column ("2.0/7.0/16.0") under this key, in the kills slot; charts and
 * pickers that need one number still take them apart.
 */
export const KDA_PARTS = ["kills", "deaths", "assists"] as const;
export const KDA_LINE = {
  key: "kda_line",
  label: "K/D/A",
  name: "Kills / deaths / assists",
  description: "Kills, deaths and assists. Sorts by kills.",
} as const;

export function metricsInGroup(group: StatGroup): Metric[] {
  const inGroup = METRICS.filter((m) => m.groups.includes(group));
  const placed = (m: Metric) => m.after?.[group] !== undefined;
  const out = inGroup.filter((m) => !placed(m));
  for (const m of inGroup) {
    if (!placed(m)) continue;
    const prev = m.after![group];
    if (prev === null) {
      out.unshift(m);
      continue;
    }
    const i = out.findIndex((o) => o.key === prev);
    out.splice(i < 0 ? out.length : i + 1, 0, m);
  }
  return out;
}

/** The game stages the API pivots per player: 10:00, 20:00 and the end. */
export const STAGE_KEYS = ["early", "late", "end"] as const;
