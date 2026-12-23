import { clockAt, tickAtClock, type GsStat } from "@dsm/shared";
import { memo, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { Panel, PanelHeader } from "../tiles";
import { LeadChart, LinesChart, type Series } from "../stats/charts";
import { Segmented, useParam } from "../stats/controls";
import { compact, TEAMS } from "../stats/format";
import { HeroIcon, type Hero } from "../stats/heroes";
import { StatsTable, type Column } from "../stats/StatsTable";
import { clockOf, clockText, statAt, type MapPlayer, type MapState } from "./state";

// The match in graphs, at the moment the viewer is on: the souls lead, a stat for each side and each player, and
// everyone's numbers right then. The charts hold the whole match with what is still to come faded; a click on one
// goes to that moment, as on the scrubber.

const STATS: { value: GsStat; label: string }[] = [
  { value: "souls", label: "Souls" },
  { value: "hero_damage", label: "Hero damage" },
  { value: "objective_damage", label: "Objective damage" },
  { value: "healing", label: "Healing" },
  { value: "kills", label: "Kills" },
  { value: "deaths", label: "Deaths" },
  { value: "assists", label: "Assists" },
  { value: "last_hits", label: "Last hits" },
  { value: "denies", label: "Denies" },
];
/** Seconds between a chart's points. */
const EVERY_S = 10;
/** Where the charts' plot starts and ends in their box (stats/charts.tsx: the y axis, the right margin). */
const PLOT = { left: 44, right: 12, axis: 30 };

const Lead = memo(LeadChart);
const Lines = memo(LinesChart);

export function Graphs({ state, t, heroes, onSeek }: { state: MapState; t: number; heroes: Map<number, Hero>; onSeek: (tick: number) => void }) {
  const [picked, setStat] = useParam("stat", "souls");
  const stat = STATS.find((s) => s.value === picked) ?? STATS[0]!;
  const [focus, setFocus] = useState<string | null>(null);
  const names = useMemo(() => [state.sides[0].name, state.sides[1].name] as const, [state]);

  const end = Math.max(1, clockAt(state.raw, state.raw.last) ?? clockOf(state, state.raw.last));
  const times = useMemo(() => {
    const out: { t: number; tick: number }[] = [];
    const start = state.raw.start_clock === null ? state.raw.first : null;
    for (let s = 0; s < end; s += EVERY_S) out.push({ t: s, tick: start === null ? tickAtClock(state.raw, s) : start + s * state.raw.tps });
    out.push({ t: end, tick: state.raw.last });
    return out;
  }, [state, end]);
  const lead = useMemo(() => {
    const at = (team: number, tick: number) => state.players.reduce((n, p) => (p.team === team ? n + statAt(state, p, "souls", tick) : n), 0);
    return times.map(({ t, tick }) => ({ t, lead: at(0, tick) - at(1, tick) }));
  }, [state, times]);
  const [sides, players] = useMemo(() => {
    const each = state.players.map((p): Series => ({ key: `s${p.slot}`, name: p.name, team: p.team, points: times.map(({ t, tick }) => ({ t, v: statAt(state, p, stat.value, tick) })) }));
    const sum = ([0, 1] as const).map((team): Series => {
      const of = each.filter((s) => s.team === team);
      return { key: `t${team}`, name: state.sides[team].name, team, points: times.map(({ t }, i) => ({ t, v: of.reduce((n, s) => n + s.points[i]!.v, 0) })) };
    });
    return [sum, each];
  }, [state, times, stat.value]);

  const now = Math.max(0, Math.min(end, clockOf(state, t)));
  const seek = (part: number) => onSeek(state.raw.start_clock === null ? state.raw.first + part * end * state.raw.tps : tickAtClock(state.raw, part * end));
  const minutes = now / 60;

  const columns = useMemo((): Column<MapPlayer>[] => {
    const number = (id: string, header: string, title: string, value: (p: MapPlayer) => number): Column<MapPlayer> => ({
      id,
      header,
      title,
      value,
      align: "right",
      defaultDir: "desc",
      cell: (p) => <span className="tabular-nums">{compact(Math.round(value(p)))}</span>,
    });
    const at = (stat: GsStat) => (p: MapPlayer) => statAt(state, p, stat, t);
    return [
      {
        id: "player",
        header: "Player",
        value: (p) => p.name,
        defaultDir: "asc",
        cell: (p) => (
          <span className="flex items-center gap-2" onMouseEnter={() => setFocus(`s${p.slot}`)} onMouseLeave={() => setFocus(null)}>
            <span className={`h-6 w-1 rounded-full ${TEAMS[p.team].bg}`} title={state.sides[p.team].name} />
            <HeroIcon id={p.hero_id} heroes={heroes} size="sm" />
            <span className="max-w-40 truncate">{p.name}</span>
          </span>
        ),
      },
      number("souls", "Souls", "Souls", at("souls")),
      number("spm", "Souls/min", "Souls a minute so far", (p) => (minutes > 0 ? at("souls")(p) / Math.max(1, minutes) : 0)),
      number("kills", "K", "Kills", at("kills")),
      number("deaths", "D", "Deaths", at("deaths")),
      number("assists", "A", "Assists", at("assists")),
      number("last_hits", "LH", "Last hits", at("last_hits")),
      number("denies", "DN", "Denies", at("denies")),
      number("hero_damage", "Hero dmg", "Damage to heroes", at("hero_damage")),
      number("objective_damage", "Obj dmg", "Damage to objectives", at("objective_damage")),
      number("healing", "Healing", "Healing", at("healing")),
    ];
  }, [state, t, heroes, minutes]);

  return (
    <div className="@container size-full overflow-y-auto bg-muted/20 p-4">
      <div className="grid gap-4 @4xl:grid-cols-2">
        <Panel className="@4xl:col-span-2">
          <PanelHeader title="Souls lead" />
          <Moment part={now / end} onSeek={seek}>
            <Lead points={lead} height={180} names={names} />
          </Moment>
        </Panel>
        <Segmented value={stat.value} onChange={setStat} options={STATS} size="sm" aria-label="Stat" className="w-fit @4xl:col-span-2" />
        <Panel>
          <PanelHeader title={`${stat.label} by team`} actions={<Sides state={state} />} />
          <Moment part={now / end} onSeek={seek}>
            <Lines series={sides} height={260} />
          </Moment>
        </Panel>
        <Panel>
          <PanelHeader title={`${stat.label} by player`} actions={<Sides state={state} />} />
          <Moment part={now / end} onSeek={seek}>
            <Lines series={players} focus={focus} onFocus={setFocus} height={260} />
          </Moment>
        </Panel>
        <Panel className="min-w-0 @4xl:col-span-2">
          <PanelHeader title={`Stats at ${clockText(now)}`} />
          <StatsTable rows={state.players} columns={columns} rowKey={(p) => p.slot} defaultSort={{ id: "souls", dir: "desc" }} highlight={(p) => focus === `s${p.slot}`} dense />
        </Panel>
      </div>
    </div>
  );
}

/** Which colour is which side. */
function Sides({ state }: { state: MapState }) {
  return (
    <ul className="flex gap-3 text-xs text-muted-foreground">
      {TEAMS.map((team, i) => (
        <li key={team.name} className="flex items-center gap-1.5">
          <span className={`size-2 rounded-[2px] ${team.bg}`} />
          {state.sides[i]!.name}
        </li>
      ))}
    </ul>
  );
}

/** A chart over the match with the moment shown marked on it, and what comes after faded. */
function Moment({ part, onSeek, children }: { part: number; onSeek: (part: number) => void; children: ReactNode }) {
  const seek = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const at = (e.clientX - box.left - PLOT.left) / (box.width - PLOT.left - PLOT.right);
    if (at >= 0 && at <= 1) onSeek(at);
  };
  return (
    <div className="p-2">
      {/* A press doesn't focus the chart: no outline on it, and Space stays play / pause. */}
      <div className="relative cursor-pointer [&_.recharts-tooltip-wrapper]:z-10" onMouseDown={(e) => e.preventDefault()} onClick={seek}>
        {children}
        <div className="pointer-events-none absolute top-0" style={{ left: PLOT.left, right: PLOT.right, bottom: PLOT.axis }}>
          <div className="absolute inset-y-0 right-0 border-l-2 border-foreground bg-card/70" style={{ left: `${part * 100}%` }} />
        </div>
      </div>
    </div>
  );
}
