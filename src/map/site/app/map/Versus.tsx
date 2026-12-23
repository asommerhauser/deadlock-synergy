import { LANES, METRIC_BY_KEY, clockAt, farmTakes, laneName, playerFarm, playerSeer, seerRun, seerText, type AirAt, type AirRun, type GsStat, type GsTeam, type PostAt } from "@dsm/shared";
import { ChevronDown } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { Segmented, useParam } from "../stats/controls";
import { compact, formatMetric, formatValue, TEAMS } from "../stats/format";
import { HeadRow, type HeadRowProps } from "../stats/HeadRows";
import { SideTitle } from "../stats/sides";
import { HeroIcon, heroName, type Hero } from "../stats/heroes";
import { souls, useItems, type Item } from "../stats/items";
import { Panel } from "../tiles";
import { AirText, HeldItems, heldAt, worth } from "./build";
import { clockOf, clockText, countdown, deadAt, statAt, type MapPlayer, type MapState } from "./state";

// The two sides player against player at the moment shown, as the game's own post-match board lays them out: each
// with their souls, K/D/A, damage and items, and under each number the site's own reading of it. A pair opens to
// everything there is on the two. Too narrow for that (a phone), the two stand one over the other.

interface Line {
  p: MapPlayer;
  stat: (key: GsStat) => number;
  air: AirAt | null;
  post: PostAt | null;
  /** Their part of the side's SEER. */
  seer: number | null;
  /** Kills and assists over the side's kills. */
  kp: number | null;
  dead: ReturnType<typeof deadAt>;
  /** Seconds dead so far. */
  down: number;
  items: number;
}

interface Cell {
  label: string;
  title: string;
  value: (l: Line) => number | null;
  text: (v: number | null) => string;
  show?: (l: Line) => ReactNode;
}

const metric = (key: string, value: (l: Line) => number | null | undefined): Cell => {
  const m = METRIC_BY_KEY.get(key)!;
  return { label: m.label, title: `${m.name}: ${m.description}`, value: (l) => value(l) ?? null, text: (v) => formatMetric(key, v) };
};
const total = (label: string, title: string, key: GsStat): Cell => ({ label, title, value: (l) => l.stat(key), text: compact });

/** Each column's number, and the one under it. */
const COLUMNS: [Cell, Cell][] = [
  [
    { label: "K/D/A", title: "Kills, deaths, assists", value: (l) => (l.stat("kills") + l.stat("assists")) / Math.max(1, l.stat("deaths")), text: () => "", show: (l) => `${l.stat("kills")}/${l.stat("deaths")}/${l.stat("assists")}` },
    { label: "KP", title: "Kill participation: kills and assists out of the side's kills", value: (l) => l.kp, text: (v) => (v === null ? "—" : `${Math.round(v * 100)}%`) },
  ],
  [total("Souls", "Net worth", "souls"), { label: "SEER", title: "Souls earned over everything there was for their side to farm. A side's players add up to its SEER", value: (l) => l.seer, text: (v) => (v === null ? "—" : v < 0 ? `−${seerText(-v)}` : seerText(v)) }],
  [{ ...metric("air", (l) => l.air?.air), show: (l) => <AirText at={l.air} /> }, metric("rating_vs_team", (l) => l.air?.rating_vs_team)],
  [total("Hero dmg", "Damage to heroes", "hero_damage"), metric("fight_plus", (l) => l.air?.fight_plus)],
  [total("Obj dmg", "Damage to objectives", "objective_damage"), metric("obj_share", (l) => l.air?.obj_share)],
  [total("Healing", "Healing", "healing"), metric("alive_plus", (l) => l.air?.alive_plus)],
  [{ label: "LH/DN", title: "Last hits, denies", value: (l) => l.stat("last_hits") + l.stat("denies"), text: () => "", show: (l) => `${l.stat("last_hits")}/${l.stat("denies")}` }, metric("farm_plus", (l) => l.air?.farm_plus)],
];
const GRID = "grid grid-cols-[minmax(0,1.5fr)_repeat(6,minmax(0,1fr))] gap-x-1.5 text-right tabular-nums @5xl:grid-cols-[repeat(7,minmax(3.25rem,1fr))] @5xl:gap-x-2";
/** The two halves with the lead between them. */
const PAIR = "grid @5xl:grid-cols-[minmax(0,1fr)_5.5rem_minmax(0,1fr)]";

export function Versus({ state, t, heroes, run, onPick }: { state: MapState; t: number; heroes: Map<number, Hero>; run: AirRun; onPick: (slot: number) => void }) {
  const raw = state.raw;
  const items = useItems();
  const [by, setBy] = useParam("by", "lane");
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  // The site sets each lane's anchors against each other by its role chart. Without it, richest against richest in each
  // lane, by the souls they finished with, so the pairs hold still as the match plays.
  const finished = useMemo(() => new Map(state.players.map((p) => [p.slot, statAt(state, p, "souls", raw.last)])), [state, raw]);
  // A second at a time, as in the player view.
  const now = Math.min(raw.last, Math.ceil(t / raw.tps) * raw.tps);
  const takes = useMemo(() => farmTakes(raw), [raw]);
  const farmRun = useMemo(() => (raw.troopers ? seerRun(raw, takes) : null), [raw, takes]);
  const lines = useMemo(() => {
    const air = run.at(now);
    const post = run.post(now);
    const seers = farmRun ? playerSeer(raw, farmRun, playerFarm(raw, takes, -Infinity, now), -Infinity, now) : [];
    const kills = ([0, 1] as const).map((team) => state.players.reduce((n, p) => (p.team === team ? n + statAt(state, p, "kills", now) : n), 0));
    return state.players.map((p): Line => {
      const stat = (key: GsStat) => statAt(state, p, key, now);
      const down = p.dead.reduce((n, [from, to]) => (from < now ? n + (clockAt(raw, Math.min(now, to ?? now)) ?? 0) - (clockAt(raw, from) ?? 0) : n), 0);
      return { p, stat, air: air?.[p.slot] ?? null, post: post[p.slot] ?? null, seer: seers[p.slot]?.total ?? null, kp: kills[p.team] ? (stat("kills") + stat("assists")) / kills[p.team]! : null, dead: deadAt(p, now), down, items: worth(heldAt(p, now), items) };
    });
  }, [state, raw, run, farmRun, takes, now, items]);

  const side = (team: GsTeam) => {
    const mine = lines.filter((l) => l.p.team === team);
    if (by === "souls") return mine.sort((a, b) => b.stat("souls") - a.stat("souls") || a.p.slot - b.p.slot);
    const lane = (l: Line) => LANES.findIndex((x) => x.id === l.p.lane);
    return mine.sort((a, b) => lane(a) - lane(b) || finished.get(b.p.slot)! - finished.get(a.p.slot)! || a.p.slot - b.p.slot);
  };
  const [left, right] = [side(0), side(1)];
  const toggle = (slot: number) => setOpen((v) => new Set(v.has(slot) ? [...v].filter((s) => s !== slot) : [...v, slot]));

  return (
    <div className="@container size-full overflow-auto bg-muted/20 p-4 max-lg:p-2">
      <div className="mx-auto flex max-w-[1760px] @5xl:min-w-[1180px] flex-col gap-3">
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
          <SideTitle team={0} side={state.sides[0]} className="h-7" />
          <Segmented
            value={by === "souls" ? "souls" : "lane"}
            onChange={setBy}
            options={[
              { value: "lane", label: "By lane", title: "Against who they laned with" },
              { value: "souls", label: "By souls", title: "Richest against richest" },
            ]}
            size="sm"
            aria-label="Who is set against whom"
          />
          <span className="flex min-w-0 justify-end">
            <SideTitle team={1} side={state.sides[1]} className="h-7" flip />
          </span>
        </div>
        <Panel className="overflow-hidden">
          <div className={cn(PAIR, "border-b bg-muted/40 py-2 text-[11px] font-medium")}>
            <Heads />
            <span className="hidden self-center text-center text-muted-foreground @5xl:block">{clockText(clockOf(state, now))}</span>
            <Heads flip />
          </div>
          {left.map((a, i) => {
            const b = right[i];
            if (!b) return null;
            const lead = a.stat("souls") - b.stat("souls");
            const shown = open.has(a.p.slot);
            return (
              <div key={a.p.slot} className="border-b last:border-b-0">
                <div className={cn(PAIR, "gap-y-2 py-3")}>
                  <Half l={a} other={b} state={state} tick={now} heroes={heroes} items={items} onPick={onPick} />
                  <button
                    type="button"
                    aria-expanded={shown}
                    aria-label={`${a.p.name} against ${b.p.name}`}
                    onClick={() => toggle(a.p.slot)}
                    className="mx-2 flex cursor-pointer items-center justify-center gap-0.5 rounded-md bg-muted/40 py-1.5 @5xl:flex-col @5xl:bg-transparent @5xl:py-0 outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/40"
                    title={`Souls lead${by === "lane" && laneName(a.p.lane) ? ` · ${laneName(a.p.lane)} lane` : ""}`}
                  >
                    <span className={cn("text-sm font-bold tabular-nums", lead !== 0 && TEAMS[lead > 0 ? 0 : 1].text)}>{lead === 0 ? "Even" : `+${compact(Math.abs(lead))}`}</span>
                    <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", shown && "rotate-180")} />
                  </button>
                  <Half l={b} other={a} state={state} tick={now} heroes={heroes} items={items} onPick={onPick} flip />
                </div>
                {shown && <Pair a={a} b={b} minutes={Math.max(1, clockOf(state, now) / 60)} />}
              </div>
            );
          })}
          <div className={cn(PAIR, "gap-y-3 border-t bg-muted/40 py-2")}>
            <Sum lines={left} />
            <span className="hidden @5xl:block" />
            <Sum lines={right} flip />
          </div>
        </Panel>
      </div>
    </div>
  );
}

const HALF = "grid min-w-0 items-center gap-2 px-3 @5xl:gap-4 @5xl:px-4";
const half = (flip?: boolean) => cn(HALF, flip ? "@5xl:grid-cols-[27rem_minmax(0,1fr)]" : "@5xl:grid-cols-[minmax(0,1fr)_27rem]");

/** The columns' names, each over the name of the number under it. */
function Heads({ flip }: { flip?: boolean }) {
  return (
    <div className={cn(half(flip), flip && "hidden @5xl:grid")}>
      <span className={cn("hidden text-muted-foreground @5xl:block", flip && "order-last text-right")}>Player</span>
      <div className={GRID}>
        {COLUMNS.map(([top, under]) => (
          <span key={top.label} className="flex flex-col leading-tight">
            <span title={top.title}>{top.label}</span>
            <span className="text-muted-foreground" title={under.title}>
              {under.label}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

function Half({ l, other, state, tick, heroes, items, onPick, flip }: { l: Line; other: Line; state: MapState; tick: number; heroes: Map<number, Hero>; items: Map<number, Item>; onPick: (slot: number) => void; flip?: boolean }) {
  const { p } = l;
  const cell = (c: Cell, main: boolean) => {
    const [mine, theirs] = [c.value(l), c.value(other)];
    const ahead = mine !== null && theirs !== null && mine > theirs;
    return (
      <span title={c.show ? undefined : c.title} className={cn(main ? "text-[13px] leading-5 @5xl:text-[15px]" : "text-[11px] leading-4 @5xl:text-xs", ahead ? "font-semibold" : "text-muted-foreground")}>
        {c.show ? c.show(l) : c.text(mine)}
      </span>
    );
  };
  return (
    <div className={half(flip)}>
      <div className={cn("flex min-w-0 items-center gap-3", flip && "flex-row-reverse @5xl:order-last")}>
        <span className="h-14 w-1 shrink-0 rounded-full" style={{ background: LANES.find((x) => x.id === p.lane)?.color ?? "var(--muted-foreground)" }} title={laneName(p.lane) ?? undefined} />
        <HeroIcon id={p.hero_id} heroes={heroes} size="lg" className={cn(l.dead && "opacity-40 grayscale")} />
        <div className={cn("flex min-w-0 flex-1 flex-col gap-1", flip && "items-end")}>
          <div className={cn("flex max-w-full min-w-0 items-baseline gap-2", flip && "flex-row-reverse")}>
            <button type="button" onClick={() => onPick(p.slot)} className="min-w-0 cursor-pointer truncate text-sm font-semibold hover:underline" title="Build, heat map and farm">
              {p.name}
            </button>
            <span className="shrink-0 text-xs text-muted-foreground">
              {heroName(heroes, p.hero_id)} · {l.stat("level")}
            </span>
            {l.dead && <span className="shrink-0 text-xs text-destructive tabular-nums">{l.dead.back === null ? "Down" : countdown((l.dead.back - tick) / state.raw.tps)}</span>}
          </div>
          <HeldItems state={state} player={p} tick={tick} items={items} className={cn("min-h-7", flip && "flex-row-reverse")} />
        </div>
      </div>
      <div className={GRID}>
        {COLUMNS.map(([top, under]) => (
          <span key={top.label} className="flex flex-col gap-1 whitespace-nowrap">
            {cell(top, true)}
            {cell(under, false)}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A side added up. */
function Sum({ lines, flip }: { lines: Line[]; flip?: boolean }) {
  const sum = (key: GsStat) => lines.reduce((n, l) => n + l.stat(key), 0);
  const cells = [`${sum("kills")}/${sum("deaths")}/${sum("assists")}`, compact(sum("souls")), "", compact(sum("hero_damage")), compact(sum("objective_damage")), compact(sum("healing")), `${sum("last_hits")}/${sum("denies")}`];
  return (
    <div className={half(flip)}>
      <span className={cn("flex gap-2 text-[13px] font-semibold", flip && "justify-end @5xl:order-last")}>
        Team
        <span className="font-normal text-muted-foreground">{souls(lines.reduce((n, l) => n + l.items, 0))} in items</span>
      </span>
      <div className={cn(GRID, "text-[11px] font-semibold whitespace-nowrap @5xl:text-[13px]")}>
        {cells.map((c, i) => (
          <span key={i}>{c}</span>
        ))}
      </div>
    </div>
  );
}

/** Everything there is on two players, one against the other. */
function Pair({ a, b, minutes }: { a: Line; b: Line; minutes: number }) {
  const row = (label: string, value: (l: Line) => number | null | undefined, { text = compact, ...rest }: Partial<Omit<HeadRowProps, "label" | "values">> = {}) => {
    const values = [value(a) ?? null, value(b) ?? null] as const;
    return values[0] === null && values[1] === null ? null : <HeadRow label={label} values={values} text={text} {...rest} />;
  };
  const advanced = (key: string, value: (l: Line) => number | null | undefined) => {
    const m = METRIC_BY_KEY.get(key)!;
    return row(m.label, value, { text: (v) => formatMetric(key, v), title: `${m.name}: ${m.description}` });
  };
  const pct = (v: number | null) => formatValue("pct", v);
  const rate = (part: number | null | undefined, all: number | null | undefined) => (part === null || part === undefined || !all ? null : part / all);
  return (
    <div className="grid gap-x-12 border-t bg-muted/20 px-3 py-2 @5xl:grid-cols-3 @5xl:px-6">
      <div>
        {row("Souls", (l) => l.stat("souls"), { bar: "split" })}
        {row("Souls a minute", (l) => l.stat("souls") / minutes)}
        {row("In items", (l) => l.items, { text: souls })}
        {row("Unspent", (l) => l.stat("unspent"))}
        {row("Troopers", (l) => l.post?.creep_kills, { text: (v) => formatValue("int", v) })}
        {row("Neutrals", (l) => l.post?.neutral_kills, { text: (v) => formatValue("int", v) })}
        {row("Time dead", (l) => l.down, { text: (v) => (v === null ? "—" : clockText(v)), better: -1 })}
      </div>
      <div>
        {row("Hero damage", (l) => l.stat("hero_damage"), { bar: "split" })}
        {row("Damage taken", (l) => l.post?.damage_taken, { better: -1 })}
        {row("Mitigated", (l) => l.post?.mitigated)}
        {row("Shields", (l) => l.post?.shielding)}
        {row("Healing prevented", (l) => l.post?.heal_prevented)}
        {row("Accuracy", (l) => rate(l.post?.shots_hit, l.post && l.post.shots_hit + l.post.shots_missed), { text: pct })}
        {row("Headshots", (l) => rate(l.post?.headshots, l.post?.bullets_hit), { text: pct })}
        {row("Weapon power", (l) => l.post?.weapon_power, { text: (v) => `${formatValue("int", v)}%` })}
        {row("Spirit power", (l) => l.post?.spirit_power, { text: (v) => formatValue("int", v) })}
      </div>
      <div>
        {advanced("air", (l) => l.air?.air)}
        {advanced("match_rating", (l) => l.air?.match_rating)}
        {advanced("rating_vs_team", (l) => l.air?.rating_vs_team)}
        {advanced("fight_plus", (l) => l.air?.fight_plus)}
        {advanced("farm_plus", (l) => l.air?.farm_plus)}
        {advanced("alive_plus", (l) => l.air?.alive_plus)}
        {advanced("uptime", (l) => l.air?.uptime)}
        {advanced("fight_share", (l) => l.air?.fight_share)}
        {advanced("obj_share", (l) => l.air?.obj_share)}
        {advanced("efficiency", (l) => l.air?.efficiency)}
      </div>
    </div>
  );
}
