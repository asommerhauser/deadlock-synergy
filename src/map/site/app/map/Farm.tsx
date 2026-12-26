import { METRIC_BY_KEY, farmTakes, heatGrid, mapStats, playerFarm, playerSeer, seerRun, seerText, tickAtClock, type AirRun, type FarmKind, type GsSource, type PlayerFarm, type PlayerSeer, type Rotation } from "@dsm/shared";
import { Map as MapIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "../../lib/utils";
import { useApi } from "../api";
import { Input } from "../components/ui/input";
import { Empty } from "../Shell";
import { Segmented } from "../stats/controls";
import { compact, formatMetric, TEAMS } from "../stats/format";
import { HeroIcon, type Hero } from "../stats/heroes";
import { Panel, PanelHeader } from "../tiles";
import { GRID } from "./control";
import { HeatMap, type HeatDot } from "./HeatMap";
import { HeadToHead } from "./HeadToHead";
import { PlayerBuild } from "./PlayerBuild";
import { PlayerRotationsPanel, type ShowRotation } from "./Rotations";
import { clockOf, clockText, type MapPlayer, type MapState } from "./state";

// One player's match, worked out from its timeline (packages/shared game-metrics.ts): their build, a heat map of where they
// were, how much of what their team farmed was theirs, and their part of the team's SEER, up to the moment the
// viewer is at or over a stretch of the match. The two sides' SEER and priority are on the game's own page (stats/TeamStats.tsx), and here only for a match
// that has none.

/** What a player's souls came from. `n` counts what they took of it; the rest have only souls to go by. */
const SOURCES: { key: GsSource | "statue"; label: string; title?: string; n?: (f: PlayerFarm) => number; away?: (f: PlayerFarm) => number }[] = [
  { key: "trooper", label: "Lane troopers", n: (f) => f.troopers },
  { key: "deny", label: "Denies", n: (f) => f.denies },
  ...(
    [
      ["camp1", "Small camps"],
      ["camp2", "Medium camps"],
      ["camp3", "Large camps"],
      ["sinner", "Sinner's Sacrifice"],
      ["crate", "Crates"],
      ["tough_crate", "Heavy crates"],
      ["statue", "Golden statues"],
    ] as const
  ).map(([key, label]) => ({ key, label, n: (f: PlayerFarm) => f.takes[key].n, away: (f: PlayerFarm) => f.takes[key].away })),
  { key: "kill", label: "Kills and assists" },
  { key: "objective", label: "Shared rewards", title: "Guardians, walkers, the urn, the mid boss: what the whole side is paid for" },
  { key: "other", label: "Passive and unmatched", title: "The few souls a second every player gets, and gains that matched nothing on the map" },
  { key: "death", label: "Lost dying" },
];
const SPANS = [
  { value: "now", label: "So far", title: "Up to the moment on the bar below" },
  { value: "0", label: "0–10", title: "The first ten minutes" },
  { value: "10", label: "10–20", title: "10:00 to 20:00" },
  { value: "20", label: "20+", title: "From 20:00 on" },
  { value: "all", label: "Match", title: "The whole match" },
  { value: "custom", label: "Custom", title: "From one time to another" },
] as const;
type Span = (typeof SPANS)[number]["value"];
/** A stretch of the match in clock seconds; a null end runs to the end of it. */
type Stretch = readonly [from: number, to: number | null];
const FIXED: Record<"0" | "10" | "20" | "all", Stretch> = { "0": [0, 600], "10": [600, 1200], "20": [1200, null], all: [0, null] };
/** Advanced stats shown beside a player's farm, when the match is one the site has stats for. */
const ADVANCED = ["air", "fight_plus", "farm_plus", "lane_plus", "alive_plus", "efficiency"] as const;
const DOT: Record<FarmKind, { color: string; r: number }> = {
  camp1: { color: "oklch(0.86 0.02 250)", r: 3.5 },
  camp2: { color: "oklch(0.86 0.02 250)", r: 5 },
  camp3: { color: "oklch(0.86 0.02 250)", r: 6.5 },
  sinner: { color: "oklch(0.74 0.14 285)", r: 5 },
  crate: { color: "oklch(0.68 0.07 65)", r: 2 },
  tough_crate: { color: "oklch(0.74 0.13 55)", r: 3 },
  statue: { color: "oklch(0.85 0.15 92)", r: 2 },
};

const pct = (n: number | null) => (n === null ? "—" : `${Math.round(n * 100)}%`);

interface StatRows {
  players?: { account_id: number; [key: string]: unknown }[];
}

export function Farm({
  state,
  t,
  heroes,
  player,
  onPlayer,
  page,
  run: airs,
  rotations,
  onRotation,
}: {
  state: MapState;
  /** The moment shown (tick). */
  t: number;
  heroes: Map<number, Hero>;
  /** The player whose heat map and farm are shown (slot). */
  player: number;
  onPlayer: (slot: number) => void;
  /** The match's own page, with its full stats. Without one the two sides are head to head here as well. */
  page: string | null;
  /** The match's AIR as it goes. */
  run: AirRun;
  /** Everyone's moves between the lanes; null on a map that doesn't say. */
  rotations: Rotation[] | null;
  onRotation: ShowRotation;
}) {
  const raw = state.raw;
  const takes = useMemo(() => farmTakes(raw), [raw]);
  const [span, setSpan] = useState<Span>("now");
  const [custom, setCustom] = useState<Stretch | null>(null);
  const [spots, setSpots] = useState(false);
  const p = state.players[player] ?? state.players[0];
  // A second at a time is plenty, and saves working it all out for every tick that plays.
  const now = Math.ceil(t / raw.tps) * raw.tps;
  const clock = Math.max(0, clockOf(state, t));
  const stretch: Stretch | null = span === "now" ? null : span === "custom" ? (custom ?? FIXED.all) : FIXED[span];
  const from = stretch && (stretch[0] || stretch[1] !== null) ? tickAtClock(raw, stretch[0]) : -Infinity;
  const to = !stretch ? now : stretch[1] === null ? Infinity : tickAtClock(raw, stretch[1]);
  const pickSpan = (next: Span) => {
    // The first custom range starts out as the stretch that was shown.
    if (next === "custom" && !custom) setCustom(stretch ?? [0, Math.floor(clock) || null]);
    setSpan(next);
  };
  const farms = useMemo(() => playerFarm(raw, takes, from, to), [raw, takes, from, to]);
  const run = useMemo(() => (raw.troopers ? seerRun(raw, takes) : null), [raw, takes]);
  const seers = useMemo(() => (run ? playerSeer(raw, run, farms, from, to) : []), [raw, run, farms, from, to]);
  const both = useMemo(() => (!page && raw.troopers ? mapStats(raw).farm : null), [page, raw]);

  const slot = p?.slot ?? 0;
  const grid = useMemo(() => heatGrid(raw, slot, GRID, from, to), [raw, slot, from, to]);
  const dots = useMemo(() => {
    if (!spots) return null;
    const [minX, minY, maxX, maxY] = raw.bounds;
    return takes.filter((k) => k.by === slot && k.tick >= from && k.tick <= to).map((k): HeatDot => ({ x: (k.x - minX) / (maxX - minX), y: (maxY - k.y) / (maxY - minY), ...DOT[k.kind] }));
  }, [spots, raw, takes, slot, from, to]);

  // The site's own stats for this match, when it has them: a ranked game, or a custom one.
  const isRanked = page?.startsWith("/dashboard/ladder/") ?? false;
  const ranked = useApi<StatRows>(isRanked ? `/ladder/games/${raw.match_id}` : null);
  const customGame = useApi<{ full: StatRows | null }>(page && !isRanked ? `/customs/games/${raw.match_id}` : null);
  const stats = (ranked.data ?? customGame.data?.full)?.players?.find((r) => r.account_id === p?.account_id);

  if (!raw.troopers || !p) return <Empty icon={MapIcon}>This map was built before farm was recorded. Rebuild it from the Maps page.</Empty>;

  const farm = farms[p.slot]!;
  // The build as the stretch shown ended.
  const until = Math.max(raw.first, Math.min(raw.last, to));
  const team = state.players.filter((q) => q.team === p.team);
  const mine = seers[p.slot] ?? null;
  const whole = mine && team.reduce((n, q) => n + (seers[q.slot]?.total ?? 0), 0);
  const when = !stretch
    ? `to ${clockText(clock)}`
    : stretch[1] !== null
      ? `${clockText(stretch[0])} to ${clockText(stretch[1])}`
      : stretch[0]
        ? `from ${clockText(stretch[0])}`
        : "whole match";

  return (
    <div className="@container flex size-full flex-col gap-4 overflow-y-auto bg-muted/20 p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <PlayerPicker state={state} heroes={heroes} picked={p.slot} onPick={onPlayer} />
        <div className="flex flex-wrap items-center gap-2">
          <Segmented<Span> value={span} onChange={pickSpan} options={SPANS} size="sm" aria-label="Part of the match" />
          {span === "custom" && stretch && <CustomRange value={stretch} onChange={setCustom} />}
        </div>
      </div>
      <PlayerBuild state={state} player={p} tick={until} run={airs} />
      <div className="grid items-start gap-4 @4xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
        <Panel className="@4xl:row-span-2">
          <PanelHeader
            title={p.name}
            sub={when}
            actions={
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground" title="Each camp, vault and box this player took">
                <input type="checkbox" checked={spots} onChange={(e) => setSpots(e.target.checked)} className="accent-foreground" />
                Farm taken
              </label>
            }
          />
          <div className="px-5 pb-5">
            <HeatMap cells={grid.cells} seconds={grid.seconds} map={raw.map} label={`Where ${p.name} spent the match`} dots={dots} />
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Share of the team" sub={`${compact(farm.gained)} souls gained · ${when}`} />
          <div className="flex flex-col gap-5 px-5 pb-5">
            <TeamShare farm={farm} team={team.map((q) => farms[q.slot]!)} bar={TEAMS[p.team].color} />
            {stats && (
              <div>
                <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">Whole match</h3>
                <dl className="grid grid-cols-3 gap-1.5 text-center">
                  {ADVANCED.filter((key) => typeof stats[key] === "number").map((key) => (
                    <Tile key={key} label={METRIC_BY_KEY.get(key)?.label ?? key} value={formatMetric(key, stats[key] as number)} />
                  ))}
                </dl>
              </div>
            )}
          </div>
        </Panel>

        <Panel>
          <PanelHeader title="Part of the team's SEER" sub={mine && whole ? `${seerText(mine.total)} of ${seerText(whole)} · ${when}` : when} />
          <div className="px-5 pb-5">
            <SeerParts players={team} seers={seers} picked={p.slot} heroes={heroes} onPick={onPlayer} />
          </div>
        </Panel>
      </div>
      {rotations && <PlayerRotationsPanel state={state} slot={p.slot} list={rotations} from={from} to={to} when={when} heroes={heroes} onShow={onRotation} />}
      {both && <HeadToHead farm={both} sides={state.sides} />}
    </div>
  );
}

/** "12:30", or "12" for whole minutes, in seconds; null when it is no time. */
function parseClock(text: string): number | null {
  const m = /^(\d{1,3})(?::([0-5]\d))?$/.exec(text.trim());
  return m ? Number(m[1]) * 60 + Number(m[2] ?? 0) : null;
}

function CustomRange({ value: [from, to], onChange }: { value: Stretch; onChange: (v: Stretch) => void }) {
  return (
    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <ClockInput key={`from${from}`} label="From" value={from} empty="0:00" onCommit={(v) => (to === null || (v ?? 0) < to) && onChange([v ?? 0, to])} />
      to
      <ClockInput key={`to${to}`} label="To" value={to} empty="End" onCommit={(v) => (v === null || v > from) && onChange([from, v])} />
    </div>
  );
}

/** A time on the match clock, taken on Enter or on leaving the box. One that can't be used goes back to what it was; an empty one is null. */
function ClockInput({ label, value, empty, onCommit }: { label: string; value: number | null; empty: string; onCommit: (v: number | null) => void }) {
  const shown = value === null ? "" : clockText(value);
  const [text, setText] = useState(shown);
  const commit = () => {
    const v = parseClock(text);
    setText(shown);
    if ((v !== null || !text.trim()) && v !== value) onCommit(v);
  };
  return (
    <Input
      aria-label={label}
      title="Minutes, or minutes:seconds"
      placeholder={empty}
      value={text}
      maxLength={6}
      onChange={(e) => setText(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        // The arrows move the match everywhere else on the page.
        e.stopPropagation();
        if (e.key === "Enter") commit();
      }}
      className="h-7 w-16 px-2 text-center text-xs tabular-nums md:text-xs"
    />
  );
}

/** A player's farm against their team's, a row a source: how many of the team's they took, or how much of its souls where there is nothing to count. */
function TeamShare({ farm, team, bar }: { farm: PlayerFarm; team: PlayerFarm[]; bar: string }) {
  return (
    <table className="w-full text-[13px] tabular-nums">
      <thead>
        <tr className="text-xs text-muted-foreground [&>th]:px-1.5 [&>th]:pb-1 [&>th]:text-right [&>th]:font-medium">
          <th aria-label="Source" />
          <th title="Taken by this player, of all their team took">Taken</th>
          <th title="Of those, how many stood on the other side's half of the map">Their side</th>
          <th>Souls</th>
          <th title="Of what the team took; of the team's souls where there is nothing to count">Share</th>
        </tr>
      </thead>
      <tbody>
        {SOURCES.map((s) => {
          const souls = (f: PlayerFarm) => (s.key === "statue" ? 0 : f.souls[s.key]);
          const of = s.n ?? souls;
          const all = team.reduce((n, f) => n + of(f), 0);
          const share = all ? of(farm) / all : null;
          const away = s.away?.(farm);
          return (
            <tr
              key={s.key}
              title={s.title}
              className="[&>td]:border-y-2 [&>td]:border-transparent [&>td]:bg-clip-padding [&>td]:px-1.5 [&>td]:py-0.5 [&>td]:text-right"
              style={{ background: `linear-gradient(90deg, color-mix(in oklab, ${bar} 28%, transparent) ${(share ?? 0) * 100}%, transparent 0) center / 100% calc(100% - 3px) no-repeat` }}
            >
              <td className="text-left!">{s.label}</td>
              <td>
                {s.n && (
                  <>
                    {s.n(farm)}
                    <span className="text-muted-foreground">/{all}</span>
                  </>
                )}
              </td>
              <td className="text-muted-foreground">{away === undefined ? "" : away || "—"}</td>
              <td className="text-muted-foreground">{s.key === "statue" ? "" : compact(souls(farm))}</td>
              <td className="font-semibold">{pct(share)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const PARTS: { key: keyof PlayerSeer; label: string; title: string }[] = [
  { key: "farm", label: "Farm", title: "Troopers, denies, camps, vaults and crates" },
  { key: "fights", label: "Fights", title: "Kills and assists" },
  { key: "rest", label: "Other", title: "Objectives, the souls everyone gets over time, and gains that matched nothing on the map" },
  { key: "lost", label: "Dying", title: "Souls lost dying" },
  { key: "total", label: "SEER", title: "Souls this player earned, over everything there was for their team to farm. The team's players add up to its SEER" },
];
/** A part of a SEER: written like one, with its sign when it is a loss. */
const partText = (v: number) => (v <= -0.0005 ? `−${seerText(-v)}` : seerText(Math.abs(v)));

/** Everyone on a side by what they added to its SEER, and from what; the last row is the side's own. */
function SeerParts({ players, seers, picked, heroes, onPick }: { players: MapPlayer[]; seers: (PlayerSeer | null)[]; picked: number; heroes: Map<number, Hero>; onPick: (slot: number) => void }) {
  const rows = players.flatMap((p) => (seers[p.slot] ? [{ p, seer: seers[p.slot]! }] : [])).sort((a, b) => b.seer.total - a.seer.total);
  if (!rows.length) return <p className="text-[13px] text-muted-foreground">Nothing to farm yet</p>;
  return (
    <table className="w-full text-[13px] tabular-nums">
      <thead>
        <tr className="text-xs text-muted-foreground [&>th]:px-1.5 [&>th]:pb-1 [&>th]:text-right [&>th]:font-medium">
          <th aria-label="Player" />
          {PARTS.map((c) => (
            <th key={c.key} title={c.title}>
              {c.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(({ p, seer }) => (
          <tr key={p.slot} onClick={() => onPick(p.slot)} className={cn("cursor-pointer [&>td]:px-1.5 [&>td]:py-1 [&>td]:text-right", p.slot === picked ? "bg-muted" : "hover:bg-muted/50")}>
            <td className="w-full max-w-0 rounded-l-md text-left!">
              <button type="button" className="flex w-full min-w-0 items-center gap-2 outline-none focus-visible:underline" aria-pressed={p.slot === picked}>
                <HeroIcon id={p.hero_id} heroes={heroes} size="xs" />
                <span className="truncate">{p.name}</span>
              </button>
            </td>
            {PARTS.map((c) => (
              <td key={c.key} className={c.key === "total" ? "rounded-r-md font-semibold" : "text-muted-foreground"}>
                {partText(seer[c.key])}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="border-t font-semibold [&>td]:px-1.5 [&>td]:pt-1.5 [&>td]:text-right">
          <td className="text-left!">Team</td>
          {PARTS.map((c) => (
            <td key={c.key}>{partText(rows.reduce((n, r) => n + r.seer[c.key], 0))}</td>
          ))}
        </tr>
      </tfoot>
    </table>
  );
}

function Tile({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-md bg-muted/50 px-1 py-1.5">
      <dd className="font-semibold tabular-nums">{value}</dd>
      <dt className="text-[10px] text-muted-foreground">{label}</dt>
    </div>
  );
}

function PlayerPicker({ state, heroes, picked, onPick }: { state: MapState; heroes: Map<number, Hero>; picked: number; onPick: (slot: number) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {([0, 1] as const).map((team) => (
        <div key={team} className="flex items-center gap-1" role="radiogroup" aria-label={state.sides[team].name}>
          <span className={cn("mr-1 h-6 w-1 rounded-full", TEAMS[team].bg)} title={state.sides[team].name} />
          {state.players
            .filter((p) => p.team === team)
            .map((p) => (
              <button
                key={p.slot}
                type="button"
                role="radio"
                aria-checked={p.slot === picked}
                title={p.name}
                onClick={() => onPick(p.slot)}
                className={cn("rounded-md p-0.5 outline-none ring-offset-1 ring-offset-card focus-visible:ring-2 focus-visible:ring-ring", p.slot === picked ? "ring-2 ring-foreground" : "opacity-60 hover:opacity-100")}
              >
                <HeroIcon id={p.hero_id} heroes={heroes} size="sm" />
              </button>
            ))}
        </div>
      ))}
    </div>
  );
}
