import { LANES, farmSpots, laneName, lifeAt, priorityAt, priorityRun, seerAt, seerRun, seerText, tickAtClock, timeUp, timeUpEach, timeUpShare, type FarmKind, type GsKind, type AirAt, type GsTeam, type PriorityRun, type SeerRun } from "@dsm/shared";
import { ArrowLeft, Ban, BookOpen, ChartLine, Eye, EyeOff, FastForward, Map as MapIcon, Package, Pause, Play, Radar, Rewind, Route, ShoppingBag, Swords, Type, UserRound, Waves, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode, type RefObject } from "react";
import type { Moment } from "../../../../workspace/match";
import type { Range } from "../../../range";
import { cn } from "../../lib/utils";
import { Button } from "../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { compact, TEAMS } from "../stats/format";
import { Segmented, useParam } from "../stats/controls";
import { HeroIcon, useHeroes, type Hero } from "../stats/heroes";
import { useItems, itemName, ItemIcon, type Item } from "../stats/items";
import { SideTitle } from "../stats/sides";
import { AirText, HeldItems, heldAt, useAirRun } from "./build";
import { DrawPanel, useDrawing } from "./Draw";
import { DroppedWaves } from "./DroppedWaves";
import { Farm as FarmView } from "./Farm";
import { Graphs } from "./Graphs";
import { mapIcon, type MapIconName } from "./icons";
import { MapCanvas, type Layers, type Mark } from "./MapCanvas";
import { FLOAT, Kbd, LABEL, MenuSection } from "./menu";
import { RotationsMenu, rotationStart, useRotations } from "./Rotations";
import { Versus } from "./Versus";
import { BOX_KINDS, BOX_NAME, backIn, campAt, clockOf, clockText, countdown, deadAt, healthAt, sideOf, statAt, type BoxKind, type MapPlayer, type MapState } from "./state";

// A match on the map at any moment: the map nearly full screen, each side's numbers at that moment beside it, and the
// whole match under it to scrub through. The site's page (apps/site/src/app/map/MapViewer.tsx) without its loading and
// its phone layout. What is this app's own goes under it, and is given the playback; only the clip being made is marked
// on the scrubber.

const SPEEDS = [1, 2, 4, 8, 16, 32].map((s) => ({ value: String(s), label: `${s}×` }));
const VIEWS = [
  { value: "map", label: "Map", icon: MapIcon, title: "Everything on the map" },
  { value: "control", label: "Control", icon: Radar, title: "Who holds which part of the map, from where the players and waves are" },
  { value: "graphs", label: "Graphs", icon: ChartLine, title: "The match in graphs, and everyone's stats at this moment" },
  { value: "versus", label: "Head to head", icon: Swords, title: "Player against player at this moment: items, damage and AIR" },
  { value: "farm", label: "Player", icon: UserRound, title: "A player's build, where they spent the match, and what they farmed" },
] as const;
type View = (typeof VIEWS)[number]["value"];
// On a window too narrow for the score between them and the names, the tabs are their icons alone.
const VIEW_TABS = VIEWS.map((v) => ({ ...v, label: <span className="max-[1460px]:sr-only">{v.label}</span> }));
const LAYERS: { key: keyof Layers; label: string; icon: LucideIcon; title: string }[] = [
  { key: "boxes", label: "Boxes", icon: Package, title: "Crates and golden statues that are up" },
  { key: "waves", label: "Waves", icon: Waves, title: "How far each lane is pushed, and where the waves are" },
  { key: "denies", label: "Denies", icon: Ban, title: "Each deny, where the orb was" },
  { key: "buys", label: "Purchases", icon: ShoppingBag, title: "Each item beside its buyer in the side panels, as it is bought" },
  { key: "names", label: "Names", icon: Type, title: "Player names under their heroes" },
  { key: "trails", label: "Trails", icon: Route, title: "Where each player was over the last 8 seconds" },
];
/** A press on a control leaves the keyboard where it was: Space stays play / pause. */
const keepKeys = { onMouseDown: (e: { preventDefault(): void }) => e.preventDefault() };

/** The longest gap between two frames that playback makes up; anything longer is the computer waking up. */
const MAX_FRAME_S = 5;

/** The moment being shown: a ref the map reads every frame, and a copy for the panels a few times a second. */
function usePlayback(state: MapState, at: number) {
  const { first, last, tps, pauses } = state.raw;
  const start = Math.max(first, Math.min(last, state.raw.start_clock === null ? first : tickAtClock(state.raw, 0)));
  const tick = useRef(at);
  const [shown, setShown] = useState(at);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);

  useEffect(() => {
    if (!playing) return;
    let before = performance.now();
    let told = 0;
    let second = Math.floor(clockOf(state, tick.current));
    // A slow frame is made up in full, so 1× keeps real time; time spent in another tab is not.
    const back = () => (before = performance.now());
    document.addEventListener("visibilitychange", back);
    let frame = requestAnimationFrame(function loop(now) {
      const dt = Math.min(MAX_FRAME_S, Math.max(0, now - before) / 1000);
      before = Math.max(before, now);
      let t = tick.current + dt * tps * speed;
      // A pause in the match is skipped: nothing moves in it.
      for (const [from, to] of pauses) if (t >= from && t < to) t = to;
      if (t >= last) {
        tick.current = last;
        setShown(last);
        setPlaying(false);
        return;
      }
      tick.current = t;
      // The clock turns over on the second itself, not at the panels' next refresh.
      const s = Math.floor(clockOf(state, t));
      if (now - told > 200 || (s !== second && speed === 1)) {
        told = now;
        second = s;
        setShown(t);
      }
      frame = requestAnimationFrame(loop);
    });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", back);
    };
  }, [playing, speed, tps, last, pauses, state]);

  const seek = useCallback(
    (t: number) => {
      tick.current = Math.max(first, Math.min(last, t));
      setShown(tick.current);
    },
    [first, last],
  );
  const toggle = useCallback(() => {
    if (tick.current >= last) seek(start);
    setPlaying((p) => !p);
  }, [last, seek, start]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : null;
      // What is typed in a field, or done in the search over the map, isn't the map's. A tick box has no use for the arrows.
      if (el?.closest("dialog, textarea, select, input:not([type=checkbox])")) return;
      if (e.key === " " && el && /^(INPUT|BUTTON)$/.test(el.tagName)) return;
      if (e.key === " ") {
        e.preventDefault();
        toggle();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        seek(tick.current + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 30 : 5) * tps);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [seek, toggle, tps]);

  return { tick, start, shown, playing, speed, setSpeed, seek, toggle };
}

export type Playback = ReturnType<typeof usePlayback>;

export function MapViewer({ state, id, title, at, moment, opens, range, onBack, children }: {
  state: MapState;
  /** What its drawing is kept under. */
  id: string;
  title: string;
  /** The tick to open on. */
  at: number;
  /** The highlight that is open. */
  moment: Moment;
  /** Goes up each time a highlight is opened, the same one again included. */
  opens: number;
  /** The clip being made. */
  range: Range | null;
  onBack: () => void;
  /** Under the site's own page. `go` shows a highlight. */
  children: (play: Playback, go: (m: Moment) => void) => ReactNode;
}) {
  const heroes = useHeroes();
  const play = usePlayback(state, at);
  const [layers, setLayers] = useState<Layers>({ boxes: true, waves: true, denies: true, buys: true, names: true, trails: false });
  const [picked, setView] = useParam("view", "map");
  const view: View = VIEWS.find((v) => v.value === picked)?.value ?? "map";
  // The map as one side saw it: `?fog=0` or `?fog=1`.
  const [fogged, setFog] = useParam("fog");
  const fog: GsTeam | null = !state.sight ? null : fogged === "0" ? 0 : fogged === "1" ? 1 : null;
  const drawing = useDrawing(id, view === "map" || view === "control");
  const marks = useRef<Mark[]>([]);
  const focus = useRef<number | null>(null);
  const [player, setPlayer] = useState(0);
  const { seek, start, tick } = play;
  const items = useItems();
  /** The player pointed at, in a side panel or on the map. */
  const [hovered, setHovered] = useState<number | null>(null);
  // A click on a player opens their build and farm.
  const pick = (slot: number) => {
    setPlayer(slot);
    setView("farm");
  };
  // The farm runs up to the moment shown. Opened before anything was played, that would be nothing: the whole match then.
  useEffect(() => {
    if (view === "farm" && tick.current === start) seek(state.raw.last);
  }, [view, start, seek, tick, state]);
  const moves = useRotations(state.raw);
  // A dropped wave or a rotation: the map at that moment, with the spot ringed, and the player who moved.
  const show = (at: number, spot: { x: number; y: number }, slot: number | null = null) => {
    seek(at);
    marks.current = [{ x: spot.x, y: spot.y }];
    focus.current = slot;
    setView("map");
  };
  const go = (m: Moment) => {
    seek(m.from);
    marks.current = [];
    focus.current = m.people[0] ?? null;
    setView("map");
  };
  // Opened from the search too, which knows nothing of the map.
  const opened = useRef(opens);
  useEffect(() => {
    if (opened.current === opens) return;
    opened.current = opens;
    go(moment);
  });
  const t = play.shown;
  const { tps, last } = state.raw;
  const over = t >= last && state.raw.winner !== null;
  // SEER as the match goes; a map from before farm was recorded has none.
  const run = useMemo(() => (state.raw.troopers ? seerRun(state.raw) : null), [state.raw]);
  const priority = useMemo(() => priorityRun(state.raw), [state.raw]);
  const airs = useAirRun(state);
  const air = useMemo(() => airs.at(t), [airs, t]);
  const panel = { state, t, heroes, items, air, marks, focus, hovered, onHover: setHovered, onPick: pick, buys: view === "map" && layers.buys ? BUY_S * Math.sqrt(play.speed) : null };
  const step = (dir: -1 | 1, far: boolean) => seek(tick.current + dir * (far ? 30 : 5) * tps);
  const layerSwitches = (
    <>
      {LAYERS.map((l) => (
        <LayerSwitch key={l.key} icon={l.icon} label={l.label} title={l.title} on={layers[l.key]} onChange={(on) => setLayers((v) => ({ ...v, [l.key]: on }))} />
      ))}
      <div role="radiogroup" aria-label="Fog of war" className="mt-1.5 border-t pt-1.5">
        <h3 className={cn(LABEL, "px-1.5 pt-0.5 pb-1.5")}>Fog of war</h3>
        <FogChoice icon={EyeOff} label="Off" title="Everyone on the map" on={fog === null} onPick={() => setFog("")} />
        {([0, 1] as const).map((team) => (
          <FogChoice
            key={team}
            icon={Eye}
            color={TEAMS[team].color}
            label={state.sides[team].name}
            title={state.sight ? `Only the enemies ${state.sides[team].name} could see, from the game's own fog of war. The lit ground is an estimate` : "This map was built before sight was recorded. Rebuild it from its replay"}
            disabled={!state.sight}
            on={fog === team}
            onPick={() => setFog(String(team))}
          />
        ))}
      </div>
    </>
  );
  const other =
    view === "graphs" ? (
      <Graphs state={state} t={t} heroes={heroes} onSeek={play.seek} />
    ) : view === "versus" ? (
      <Versus state={state} t={t} heroes={heroes} run={airs} onPick={pick} />
    ) : view === "farm" ? (
      <FarmView state={state} t={t} heroes={heroes} player={player} onPlayer={setPlayer} page={null} run={airs} rotations={moves} onRotation={(r) => show(rotationStart(state.raw, r), r, r.slot)} />
    ) : null;

  return (
    <>
      {/* Under 1200px, narrower than the site shows it, the title and the counts make room, and under 1100px the logos. */}
      <header className="grid h-14 shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-4 border-b bg-card/50 px-3 max-[1200px]:grid-cols-[minmax(auto,1fr)_auto_minmax(auto,1fr)] max-[1200px]:gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Button size="icon-sm" variant="ghost" onClick={onBack} title="Back" aria-label="Back">
            <ArrowLeft />
          </Button>
          <span className="min-w-0 truncate text-sm font-semibold max-[1200px]:hidden" title={title}>
            {title}
          </span>
          <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-border max-[1200px]:hidden" />
          <div className="shrink-0" {...keepKeys}>
            <Segmented value={view} onChange={setView} options={VIEW_TABS} aria-label="View" className="flex-nowrap" />
          </div>
        </div>
        <Scoreboard state={state} t={t} run={run} priority={priority} />
        <div className="flex items-center justify-end gap-2">
          <RotationsMenu state={state} list={moves} heroes={heroes} onShow={(r) => show(rotationStart(state.raw, r), r, r.slot)} />
          <DroppedWaves state={state} onShow={show} />
          {(view === "map" || view === "control") && <Legend control={view === "control"} state={state} />}
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {view !== "versus" && <TeamPanel {...panel} priority={priority} team={0} won={over && state.raw.winner === 0} />}
        <div className="min-w-0 flex-1">
          {other ?? (
            <MapCanvas state={state} tick={play.tick} heroes={heroes} layers={layers} control={view === "control"} fog={fog} drawing={drawing} marks={marks} focus={focus} onHover={setHovered}>
              <DrawPanel drawing={drawing} />
              {view === "map" && (
                <div className={cn(FLOAT, "absolute bottom-3 left-3 w-36 p-1.5")} {...keepKeys}>
                  <h3 className={cn(LABEL, "px-1.5 pt-0.5 pb-1.5")}>Layers</h3>
                  {layerSwitches}
                </div>
              )}
            </MapCanvas>
          )}
        </div>
        {view !== "versus" && <TeamPanel {...panel} priority={priority} team={1} won={over && state.raw.winner === 1} />}
      </div>

      <footer className="flex shrink-0 items-center gap-4 border-t bg-card/50 px-3 py-2">
        <div className="flex items-center gap-1" {...keepKeys}>
          <Button size="icon-sm" variant="ghost" onClick={(e) => step(-1, e.shiftKey)} title="Back 5 s (←), 30 s with Shift" aria-label="Back 5 seconds">
            <Rewind />
          </Button>
          <Button size="icon" className="rounded-full" onClick={play.toggle} title={play.playing ? "Pause (Space)" : "Play (Space)"} aria-label={play.playing ? "Pause" : "Play"}>
            {play.playing ? <Pause className="fill-current" /> : <Play className="translate-x-px fill-current" />}
          </Button>
          <Button size="icon-sm" variant="ghost" onClick={(e) => step(1, e.shiftKey)} title="Forward 5 s (→), 30 s with Shift" aria-label="Forward 5 seconds">
            <FastForward />
          </Button>
        </div>
        <div className="flex items-center gap-2" {...keepKeys}>
          <span className={LABEL}>Speed</span>
          <Segmented value={String(play.speed)} onChange={(v) => play.setSpeed(Number(v))} options={SPEEDS} size="sm" aria-label="Speed" className="flex-nowrap tabular-nums" />
        </div>
        <div className="min-w-[5.5rem] text-right text-sm whitespace-nowrap tabular-nums" title="Game clock, of the match's length">
          <span className="font-semibold">{clockText(clockOf(state, t))}</span>
          <span className="text-muted-foreground"> / {clockText(clockOf(state, last))}</span>
        </div>
        <Scrubber state={state} t={t} onSeek={play.seek} range={range} />
      </footer>
      {children(play, go)}
    </>
  );
}

// ---- the score

/** The top of the page: each side's logo (a team game's), SEER and priority so far, souls and kills, with the clock between them. */
function Scoreboard({ state, t, run, priority, small }: { state: MapState; t: number; run: SeerRun | null; priority: PriorityRun; /** Without SEER and priority, to fit across a phone. */ small?: boolean }) {
  const clock = clockOf(state, t);
  const total = (team: GsTeam, stat: "souls" | "kills") => state.players.filter((p) => p.team === team).reduce((n, p) => n + statAt(state, p, stat, t), 0);
  return (
    <div className={cn("flex items-center tabular-nums", small ? "gap-2" : "gap-3")}>
      {([0, 1] as const).map((team) => {
        const seer = !small && run && seerAt(run, team, t >= state.raw.last ? Infinity : clock);
        return (
          <div key={team} className={cn("flex items-center", small ? "gap-2" : "gap-3", team === 1 && "order-3 flex-row-reverse")}>
            {state.sides[team].logo && (
              <span className={cn("shrink-0 max-[1100px]:hidden", small ? "[&>*]:size-6" : "[&>*]:size-9")} title={state.sides[team].name}>
                {state.sides[team].logo}
              </span>
            )}
            {seer && (
              <Score
                label="SEER"
                value={seerText(seer.ratio)}
                team={team}
                title={`Soul Extraction Efficiency Rating so far: ${compact(Math.round(seer.souls))} souls earned, ${compact(Math.round(seer.available))} there to farm`}
              />
            )}
            {!small && <Score label="Priority" value={shareText(priorityAt(state.raw, priority, team, t))} team={team} title={PRIORITY_TITLE} className="max-xl:hidden" />}
            <Score label="Souls" value={compact(total(team, "souls"))} team={team} />
            <span className={cn("min-w-8 leading-none font-bold", small ? "text-xl" : "text-[26px]", team === 0 ? "text-right" : "text-left", TEAMS[team].text)} title={`${state.sides[team].name} kills`}>
              {total(team, "kills")}
            </span>
          </div>
        );
      })}
      <span className={cn("order-2 rounded-md bg-muted px-2 py-1.5 text-center leading-none font-semibold", small ? "min-w-14 text-base" : "min-w-[4.75rem] text-xl")} title="Game clock">
        {clockText(clock)}
      </span>
    </div>
  );
}

const PRIORITY_TITLE = "Share of the lane time so far this side's waves were pushed past the middle of the lane, into the other half";
const shareText = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);

function Score({ label, value, team, title, className }: { label: string; value: string; team: GsTeam; title?: string; className?: string }) {
  return (
    <div className={cn("flex min-w-11 flex-col gap-1 leading-none", team === 0 ? "items-end" : "items-start", className)} title={title}>
      <span className="text-sm font-semibold">{value}</span>
      <span className={LABEL}>{label}</span>
    </div>
  );
}

/** One layer of the map, on or off. */
function LayerSwitch({ icon: Icon, label, title, on, onChange }: { icon: LucideIcon; label: string; title: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      title={title}
      onClick={() => onChange(!on)}
      className={cn(
        "flex h-7 w-full cursor-pointer items-center gap-2 rounded-sm px-1.5 text-xs font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/40",
        on ? "text-foreground" : "text-muted-foreground",
      )}
    >
      <Icon className="size-3.5 shrink-0" />
      <span className="flex-1 text-left">{label}</span>
      <span aria-hidden className={cn("relative h-3.5 w-6 shrink-0 rounded-full transition-colors", on ? "bg-primary" : "bg-muted-foreground/30")}>
        <span className={cn("absolute top-0.5 left-0.5 size-2.5 rounded-full bg-background transition-transform", on && "translate-x-2.5")} />
      </span>
    </button>
  );
}

/** Whose eyes the map is seen through. */
function FogChoice({ icon: Icon, label, title, color, on, disabled, onPick }: { icon: LucideIcon; label: string; title: string; color?: string; on: boolean; disabled?: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      aria-disabled={disabled}
      title={title}
      onClick={() => !disabled && onPick()}
      className={cn(
        "flex h-7 w-full items-center gap-2 rounded-sm px-1.5 text-xs font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/40",
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-muted",
        on ? "bg-muted text-foreground" : "text-muted-foreground",
      )}
    >
      <Icon className="size-3.5 shrink-0" style={{ color }} />
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
    </button>
  );
}

// ---- the panels

const OBJECTIVES: { kind: GsKind; label: string }[] = [
  { kind: "guardian", label: "Guardians" },
  { kind: "walker", label: "Walkers" },
  { kind: "base_guardian", label: "Base" },
  { kind: "shrine", label: "Shrines" },
];

/** How long a purchase stays beside its buyer at 1×, in seconds. Faster playback clears it sooner on screen, by the root of the speed: 1.5 s at 4×, half a second at 32×. */
const BUY_S = 3;

interface PanelProps {
  state: MapState;
  team: GsTeam;
  t: number;
  heroes: Map<number, Hero>;
  items: Map<number, Item>;
  /** Everyone's AIR so far, by slot; null while there is none. */
  air: AirAt[] | null;
  marks: MutableRefObject<Mark[]>;
  focus: MutableRefObject<number | null>;
  hovered: number | null;
  onHover: (slot: number | null) => void;
  onPick: (slot: number) => void;
  /** By touch there is no pointing: a tap opens a row to its items, and a button in it goes to the player. */
  touch?: boolean;
}

function TeamPanel({ won, buys, run, priority, ...props }: PanelProps & { won: boolean; /** Names the side's SEER beside it, where the page's top has no room for it. */ run?: SeerRun | null; /** The same for its priority; on a wide screen the top names it. */ priority?: PriorityRun; /** Show what each player bought in the last this many match seconds; null: don't. */ buys: number | null }) {
  const { state, team, t, items, hovered, touch } = props;
  const seer = run && seerAt(run, team, t >= state.raw.last ? Infinity : clockOf(state, t));
  const side = TEAMS[team];
  const list = useRef<HTMLUListElement>(null);
  const [top, setTop] = useState(0);
  const [scrolled, setScrolled] = useState(0);
  useLayoutEffect(() => setTop(list.current?.offsetTop ?? 0));

  // The players' rows, richest on top. The one pointed at opens to its items, and those under it make room.
  const players = state.players.filter((p) => p.team === team);
  const souls = (p: MapPlayer) => statAt(state, p, "souls", t);
  const order = [...players].sort((a, b) => souls(b) - souls(a) || a.slot - b.slot);
  const open = order.findIndex((p) => p.slot === hovered);
  const room = open < 0 ? 0 : Math.max(1, Math.ceil(heldAt(order[open]!, t).length / ITEMS_A_ROW)) * 32 + 4;
  const topOf = (slot: number) => {
    const rank = order.findIndex((p) => p.slot === slot);
    return rank * ROW_H + (open >= 0 && rank > open ? room : 0);
  };

  return (
    <div className={cn("@container relative", touch ? "size-full" : "w-[384px] shrink-0 max-xl:w-[300px]")}>
      <aside className={cn("relative flex size-full flex-col gap-4 overflow-y-auto bg-card/50 p-3 text-sm", !touch && (team === 0 ? "border-r" : "border-l"))} onScroll={(e) => setScrolled(e.currentTarget.scrollTop)}>
        <div className="flex items-center justify-between gap-2">
          <SideTitle team={team} side={state.sides[team]} className="h-5" />
          {seer && (
            <span className="ml-auto flex items-baseline gap-1.5 tabular-nums" title="Soul Extraction Efficiency Rating so far">
              <span className={LABEL}>SEER</span>
              <span className="font-semibold">{seerText(seer.ratio)}</span>
            </span>
          )}
          {priority && (
            <span className={cn("flex items-baseline gap-1.5 tabular-nums", !seer && "ml-auto", !touch && "xl:hidden")} title={PRIORITY_TITLE}>
              <span className={LABEL}>Priority</span>
              <span className="font-semibold">{shareText(priorityAt(state.raw, priority, team, t))}</span>
            </span>
          )}
          {won && <span className={cn("text-xs font-semibold tracking-wide uppercase", side.text)}>Won</span>}
        </div>

        <div className="grid grid-cols-4 gap-1 text-center">
          {OBJECTIVES.map(({ kind, label }) => {
            const all = state.of[kind].filter((o) => o.team === team);
            const up = all.filter((o) => healthAt(o, t) !== null);
            return (
              <div
                key={kind}
                className="rounded-md bg-muted/50 px-1 py-1.5"
                title={label}
                onMouseEnter={() => (props.marks.current = up.map(({ x, y }) => ({ x, y })))}
                onMouseLeave={() => (props.marks.current = [])}
              >
                <div className="font-semibold tabular-nums">
                  {up.length}
                  <span className="text-muted-foreground">/{all.length}</span>
                </div>
                <div className="truncate text-[10px] text-muted-foreground">{label}</div>
              </div>
            );
          })}
        </div>

        <SoulRanks {...props} players={players} list={list} topOf={topOf} room={room} />

        <Farm state={state} side={team} t={t} marks={props.marks} />
      </aside>
      {buys !== null &&
        players.map((p) => {
          const fresh = p.items.filter(([got]) => got <= t && t - got < buys * state.raw.tps).slice(-3);
          return (
            fresh.length > 0 && (
              <ul key={p.slot} className={cn("pointer-events-none absolute z-20 flex items-center gap-1.5 transition-[top] duration-500", team === 0 ? "left-full pl-2" : "right-full flex-row-reverse pr-2")} style={{ top: top - scrolled + topOf(p.slot), height: ROW_H }}>
                {fresh.map(([got, , id]) => (
                  <li key={`${got}-${id}`} className={cn(FLOAT, "flex animate-in items-center gap-2 py-1 pr-2.5 pl-1 text-xs font-medium whitespace-nowrap duration-200 fade-in-0", team === 0 ? "slide-in-from-left-3" : "slide-in-from-right-3")}>
                    <ItemIcon id={id} items={items} tip={false} />
                    {itemName(items, id)}
                  </li>
                ))}
              </ul>
            )
          );
        })}
    </div>
  );
}

const laneColor = (lane: number) => LANES.find((l) => l.id === lane)?.color ?? "var(--muted-foreground)";
const ROW_H = 42;
/** Items to a line under a player: as many as fit the narrower panel. */
const ITEMS_A_ROW = 8;
const COLUMNS = "grid grid-cols-[minmax(0,1fr)_1.25rem_3.25rem_2.5rem_2.25rem_2.25rem] items-center gap-x-1.5 @max-[340px]:grid-cols-[minmax(0,1fr)_3.25rem_2.25rem_2.25rem]";

/** A side's players by souls: rows slide past each other as the order changes. Bars are against the richest player in the match, in the colour of the lane they started in. */
function SoulRanks({
  state,
  team,
  t,
  heroes,
  items,
  air,
  marks,
  focus,
  hovered,
  onHover,
  onPick,
  touch,
  players,
  list,
  topOf,
  room,
}: PanelProps & { players: MapPlayer[]; list: RefObject<HTMLUListElement | null>; topOf: (slot: number) => number; /** What the open row's items take. */ room: number }) {
  const side = TEAMS[team];
  const souls = (p: MapPlayer) => statAt(state, p, "souls", t);
  const top = Math.max(1, ...state.players.map(souls));
  return (
    <section className="text-xs tabular-nums">
      <div className={cn(COLUMNS, "pr-1.5 pb-1 pl-2 text-right text-[10px] font-medium text-muted-foreground uppercase")}>
        <span className="text-left">Player</span>
        <span className="@max-[340px]:hidden" title="Level">
          Lv
        </span>
        <span title="Kills / deaths / assists">K/D/A</span>
        <span className="@max-[340px]:hidden" title="Last hits / denies">
          LH/DN
        </span>
        <span title="Adjusted Impact Rating so far: how well a player is using their game. 15 is average">AIR</span>
        <span>Souls</span>
      </div>
      <ul ref={list} className="relative transition-[height] duration-200 motion-reduce:transition-none" style={{ height: players.length * ROW_H + room }}>
        {players.map((p) => {
          const dead = deadAt(p, t);
          const hp = statAt(state, p, "hp", t);
          const max = statAt(state, p, "max_hp", t);
          const color = laneColor(p.lane);
          const open = p.slot === hovered;
          return (
            <li
              key={p.slot}
              className="absolute inset-x-0 top-0 cursor-pointer transition-transform duration-200 ease-out motion-reduce:transition-none"
              style={{ height: ROW_H + (open ? room : 0), transform: `translateY(${topOf(p.slot)}px)` }}
              onClick={() => {
                if (!touch) return onPick(p.slot);
                focus.current = open ? null : p.slot;
                onHover(focus.current);
              }}
              onMouseEnter={() => {
                if (touch) return;
                focus.current = p.slot;
                onHover(p.slot);
              }}
              onMouseLeave={() => {
                if (touch) return;
                focus.current = null;
                onHover(null);
              }}
            >
              <div className="absolute inset-x-0 inset-y-0.5 overflow-hidden rounded-md bg-muted/40">
                <div className="absolute top-0 left-0 opacity-25 transition-[width] duration-300" style={{ width: `${(souls(p) / top) * 100}%`, height: ROW_H - 4, background: color }} />
                <div className="absolute inset-y-0 left-0 w-1" style={{ background: color }} title={laneName(p.lane) ?? undefined} />
              </div>
              <div className={cn(COLUMNS, "relative pr-1.5 pl-2.5 text-right")} style={{ height: ROW_H }}>
                <div className={cn("flex min-w-0 items-center gap-2 text-left", dead && "opacity-50")}>
                  <HeroIcon id={p.hero_id} heroes={heroes} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] leading-tight" title={p.name}>
                      {p.name}
                    </div>
                    {dead ? (
                      <div className="text-[10px] leading-tight text-destructive" title="Respawns in">
                        {dead.back === null ? "Down" : countdown((dead.back - t) / state.raw.tps)}
                      </div>
                    ) : (
                      <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-muted" title={`${hp.toLocaleString()} / ${max.toLocaleString()}`}>
                        <div className={cn("h-full rounded-full", side.bg)} style={{ width: `${max > 0 ? Math.max(0, Math.min(100, (hp / max) * 100)) : 0}%` }} />
                      </div>
                    )}
                  </div>
                </div>
                <span className="text-muted-foreground @max-[340px]:hidden">{statAt(state, p, "level", t)}</span>
                <span className="whitespace-nowrap">
                  {statAt(state, p, "kills", t)}/{statAt(state, p, "deaths", t)}/{statAt(state, p, "assists", t)}
                </span>
                <span
                  className="whitespace-nowrap text-muted-foreground @max-[340px]:hidden"
                  onMouseEnter={() => (marks.current = state.denies.filter((d) => d.slot === p.slot && d.tick <= t).map(({ x, y }) => ({ x, y })))}
                  onMouseLeave={() => (marks.current = [])}
                >
                  {statAt(state, p, "last_hits", t)}/<span className="text-foreground">{statAt(state, p, "denies", t)}</span>
                </span>
                <AirText at={air?.[p.slot]} className="font-medium" />
                <span className="text-[13px] font-semibold">{compact(souls(p))}</span>
              </div>
              {open && <HeldItems state={state} player={p} tick={t} items={items} className="relative ml-3 min-h-7 w-[252px]" />}
              {open && touch && (
                <Button
                  size="sm"
                  variant="outline"
                  className="absolute right-1.5 bottom-1.5 h-7 px-2 text-xs"
                  title="Their build, map and farm"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPick(p.slot);
                  }}
                >
                  Player
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const CAMP_ROWS: { tier: 1 | 2 | 3 | "vault"; kind: FarmKind; label: string; icon: MapIconName }[] = [
  { tier: 1, kind: "camp1", label: "Small camps", icon: "camp1.svg" },
  { tier: 2, kind: "camp2", label: "Medium camps", icon: "camp2.svg" },
  { tier: 3, kind: "camp3", label: "Large camps", icon: "camp3.svg" },
  { tier: "vault", kind: "sinner", label: "Sinner's Sacrifice", icon: "vault.svg" },
];
const TOUGH = "oklch(0.74 0.13 55)";

/** One of the game's white icons in a colour, or as it comes. */
function GameIcon({ name, color, className }: { name: MapIconName; color?: string; className?: string }) {
  const url = `url(${mapIcon(name)})`;
  return color ? (
    <span aria-hidden className={cn("inline-block size-4 shrink-0", className)} style={{ background: color, mask: `${url} center / contain no-repeat` }} />
  ) : (
    <img src={mapIcon(name)} alt="" className={cn("size-4 shrink-0 object-contain", className)} />
  );
}

function BoxMark({ kind }: { kind: BoxKind }) {
  if (kind === "tough_crate") return <GameIcon name="heavy-crate.svg" color={TOUGH} className="size-3.5" />;
  return <span className={cn("size-2 rounded-full", kind === "crate" ? "bg-[oklch(0.68_0.07_65)]" : "bg-[oklch(0.85_0.15_92)]")} />;
}

/** What there is to farm on one side of the map: how much of each kind is up, how long one has stood on average before it was taken, and how many come back next. Pointing at a row rings every spot of it on the map. */
function Farm({ state, side, t, marks }: { state: MapState; side: GsTeam; t: number; marks: MutableRefObject<Mark[]> }) {
  const rows = useMemo(
    () => [
      ...CAMP_ROWS.map(({ tier, kind, label, icon }) => ({
        kind,
        label,
        mark: <GameIcon name={icon} />,
        spots: state.camps
          .filter((c) => c.tier === tier && sideOf(c) === side)
          .map((c) => ({
            x: c.x,
            y: c.y,
            left: (tick: number) => {
              const camp = campAt(state, c, tick);
              return camp.up > 0 ? null : (camp.back ?? Infinity);
            },
          })),
      })),
      ...BOX_KINDS.map((kind) => ({
        kind,
        label: BOX_NAME[kind],
        mark: <BoxMark kind={kind} />,
        spots: state.of[kind].filter((o) => sideOf(o) === side).map((o) => ({ x: o.x, y: o.y, left: (tick: number) => (lifeAt(o.lives, tick).up ? null : (backIn(state, o, tick) ?? Infinity)) })),
      })),
    ],
    [state, side],
  );
  const stood = useMemo(() => farmSpots(state.raw), [state.raw]);
  const now = clockOf(state, t);

  return (
    <table className="w-full tabular-nums">
      <thead>
        <tr className="text-[10px] text-muted-foreground uppercase [&>th]:pb-1 [&>th]:font-medium">
          <th className="pl-1.5 text-left">Farm on this side</th>
          <th className="text-right">Up now</th>
          <th className="pl-2 text-right" title="How long one stands on average each time it comes up, so far. One still up counts for as long as it has stood">
            Avg up
          </th>
          <th className="pr-1.5 text-right">Next back</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => {
          const down = row.spots.map((s) => s.left(t)).filter((n): n is number => n !== null);
          const next = Math.min(Infinity, ...down);
          const together = down.filter((n) => n < next + 1).length;
          const up = timeUp(stood, row.kind, side, now);
          const each = timeUpEach(up);
          return (
            <tr
              key={row.label}
              className="hover:bg-muted/60 [&>td]:py-1 [&>td:first-child]:rounded-l-md [&>td:last-child]:rounded-r-md"
              onMouseEnter={() => (marks.current = row.spots)}
              onMouseLeave={() => (marks.current = [])}
            >
              <td className="pl-1.5">
                <span className="flex items-center gap-2">
                  <span className="flex size-4 items-center justify-center">{row.mark}</span>
                  {row.label}
                </span>
              </td>
              <td className="text-right">
                {row.spots.length - down.length}
                <span className="text-muted-foreground">/{row.spots.length}</span>
              </td>
              <td className="text-right" title={each === null ? undefined : `Up ${Math.round(timeUpShare(up)! * 100)}% of the time`}>
                {each === null ? <span className="text-muted-foreground">—</span> : clockText(each)}
              </td>
              <td className="pr-1.5 text-right whitespace-nowrap">
                {Number.isFinite(next) ? (
                  <>
                    <span className="text-muted-foreground">{together} in </span>
                    {countdown(next)}
                  </>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// ---- the scrubber

/** The whole match: the souls lead as its shape, deaths and fallen objectives as marks, and the moment shown. */
function Scrubber({ state, t, onSeek, range }: { state: MapState; t: number; onSeek: (tick: number) => void; /** The clip being made. */ range: Range | null }) {
  const { first, last, tps } = state.raw;
  const span = Math.max(1, last - first);
  const bar = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const at = (clientX: number) => {
    const rect = bar.current!.getBoundingClientRect();
    return first + Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * span;
  };

  const lead = useMemo(() => {
    const n = state.lead.length;
    if (n < 2) return null;
    let peak = 1;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(state.lead[i]!));
    const stride = Math.max(1, Math.floor(n / 400));
    const points: string[] = [];
    for (let i = 0; i < n; i += stride) points.push(`${((i / (n - 1)) * 1000).toFixed(1)},${(20 - (state.lead[i]! / peak) * 18).toFixed(1)}`);
    return `M0,20 L${points.join(" L")} L1000,20 Z`;
  }, [state]);
  const minutes = useMemo(() => {
    const out: { left: number; label: string }[] = [];
    for (let m = 0; ; m += 5) {
      const tick = tickAtClock(state.raw, m * 60);
      if (tick > last) break;
      if (tick >= first) out.push({ left: ((tick - first) / span) * 100, label: `${m}:00` });
    }
    return out;
  }, [state, first, last, span]);

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <div
        ref={bar}
        data-scrubber
        className="relative h-10 cursor-pointer touch-none rounded-md border bg-background"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          onSeek(at(e.clientX));
        }}
        onPointerMove={(e) => {
          setHover(at(e.clientX));
          if (e.buttons & 1) onSeek(at(e.clientX));
        }}
        onPointerLeave={() => setHover(null)}
      >
        <svg viewBox="0 0 1000 40" preserveAspectRatio="none" className="absolute inset-0 size-full rounded-[5px]">
          <defs>
            <clipPath id="map-lead-top">
              <rect x="0" y="0" width="1000" height="20" />
            </clipPath>
            <clipPath id="map-lead-bottom">
              <rect x="0" y="20" width="1000" height="20" />
            </clipPath>
          </defs>
          {lead && (
            <>
              <path d={lead} clipPath="url(#map-lead-top)" fill={TEAMS[0].color} opacity="0.45" />
              <path d={lead} clipPath="url(#map-lead-bottom)" fill={TEAMS[1].color} opacity="0.45" />
            </>
          )}
          <line x1="0" x2="1000" y1="20" y2="20" stroke="currentColor" opacity="0.18" vectorEffect="non-scaling-stroke" />
          {state.events.map((e, i) => {
            const x = ((e.tick - first) / span) * 1000;
            const big = e.kind !== "death";
            // A death is marked on the side that died; a fallen objective runs the bar's height.
            const top = e.team === 1 ? 20 : 0;
            return (
              <line
                key={i}
                x1={x}
                x2={x}
                y1={big ? 0 : top + 6}
                y2={big ? 40 : top + 14}
                stroke={e.team === null ? "currentColor" : TEAMS[e.team].color}
                strokeWidth={big ? 2 : 1}
                opacity={big ? 0.9 : 0.75}
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>
        {range && <div className="pointer-events-none absolute inset-y-0 min-w-1 rounded-[2px] bg-primary/35 ring-1 ring-primary" style={{ left: `${((range.from - first) / span) * 100}%`, width: `${((range.to - range.from) / span) * 100}%` }} />}
        {/* What is still to come is dimmed; the handle stands on the moment shown. */}
        <div className="pointer-events-none absolute inset-y-0 right-0 rounded-r-[5px] bg-background/40" style={{ left: `${((t - first) / span) * 100}%` }} />
        <div className="pointer-events-none absolute -inset-y-1 w-0.5 -translate-x-1/2 rounded-full bg-foreground" style={{ left: `${((t - first) / span) * 100}%` }}>
          <span className="absolute -top-0.5 left-1/2 size-2.5 -translate-x-1/2 rounded-full bg-foreground" />
        </div>
        {hover !== null && (
          <>
            <div className="pointer-events-none absolute inset-y-0 w-px -translate-x-1/2 bg-foreground/40" style={{ left: `${((hover - first) / span) * 100}%` }} />
            <div className="pointer-events-none absolute -top-7 -translate-x-1/2 rounded border bg-popover px-1.5 py-0.5 text-xs font-medium tabular-nums text-popover-foreground shadow-pop" style={{ left: `${((hover - first) / span) * 100}%` }}>
              {clockText(clockOf(state, hover))}
            </div>
          </>
        )}
      </div>
      <div className="relative h-3 text-[10px] text-muted-foreground tabular-nums">
        {minutes.map((m) => (
          <span key={m.label} className="absolute -translate-x-1/2" style={{ left: `${m.left}%` }}>
            {m.label}
          </span>
        ))}
        <span className="sr-only">{Math.round(span / tps)} seconds</span>
      </div>
    </div>
  );
}

// ---- the legend

function Mark({ mark, children }: { mark: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <span className="flex size-5 shrink-0 items-center justify-center">{mark}</span>
      {children}
    </li>
  );
}

type LegendMark = { name: MapIconName; label: string; color?: string };
const LEGEND_FARM: LegendMark[] = [
  { name: "camp1.svg", label: "Small camp" },
  { name: "camp2.svg", label: "Medium camp" },
  { name: "camp3.svg", label: "Large camp" },
  { name: "vault.svg", label: "Sinner's Sacrifice" },
  { name: "heavy-crate.svg", label: "Heavy crate", color: TOUGH },
];
const LEGEND_OBJECTIVES: LegendMark[] = [
  { name: "guardian.webp", label: "Guardian", color: TEAMS[0].color },
  { name: "walker.webp", label: "Walker", color: TEAMS[0].color },
  { name: "patron-0.webp", label: "Hidden King patron", color: TEAMS[0].color },
  { name: "patron-1.webp", label: "Archmother patron", color: TEAMS[1].color },
  { name: "mid-boss.webp", label: "Mid boss" },
  { name: "rejuv.webp", label: "Rejuvenator" },
  { name: "urn.webp", label: "Soul urn" },
  { name: "rift.webp", label: "Rift", color: "oklch(0.74 0.14 285)" },
  { name: "buff-gun.webp", label: "Bridge buff" },
];
const KEYS: { keys: string[]; does: string }[] = [
  { keys: ["Space"], does: "Play or pause" },
  { keys: ["←", "→"], does: "Step 5 s" },
  { keys: ["Shift", "←", "→"], does: "Step 30 s" },
  { keys: ["Wheel"], does: "Zoom" },
  { keys: ["Drag"], does: "Move the map" },
  { keys: ["Double-click"], does: "Fit the map" },
  { keys: ["D"], does: "Draw" },
  { keys: ["Right-drag"], does: "Move while drawing" },
];
const MARKS = "grid grid-cols-2 gap-x-4 gap-y-1.5";

function Legend({ control, state, inline }: { control: boolean; state: MapState; /** Its contents alone, for a panel that is already open. */ inline?: boolean }) {
  const body = (
    <>
      {control ? (
        <MenuSection title="Control">
          <ul className="grid gap-y-1.5">
            {TEAMS.map((side, i) => (
              <Mark key={side.name} mark={<span className="h-3 w-5 rounded-sm" style={{ background: `linear-gradient(90deg, transparent, ${side.color})` }} />}>
                Held by {state.sides[i]!.name}, stronger with more players and troopers
              </Mark>
            ))}
            <Mark mark={<span className="h-0.5 w-5 rounded-full bg-foreground" />}>Where the sides meet</Mark>
          </ul>
        </MenuSection>
      ) : (
        <>
          <MenuSection title="Farm">
            <ul className={MARKS}>
              {LEGEND_FARM.map((l) => (
                <Mark key={l.name} mark={<GameIcon name={l.name} color={l.color} className="size-5" />}>
                  {l.label}
                </Mark>
              ))}
              <Mark mark={<BoxMark kind="crate" />}>Crate</Mark>
              <Mark mark={<BoxMark kind="statue" />}>Golden statue</Mark>
              <Mark
                mark={
                  <span className="relative">
                    <GameIcon name="soul.webp" color="var(--foreground)" className="block size-5" />
                    <span className="absolute top-1/2 left-0 h-0.5 w-5 -rotate-45" style={{ background: TEAMS[0].color }} />
                  </span>
                }
              >
                Deny
              </Mark>
            </ul>
          </MenuSection>
          <MenuSection title="Objectives">
            <ul className={MARKS}>
              {LEGEND_OBJECTIVES.map((l) => (
                <Mark key={l.name} mark={<GameIcon name={l.name} color={l.color} className="size-5" />}>
                  {l.label}
                </Mark>
              ))}
              <Mark mark={<span className="size-2.5 rotate-45" style={{ background: TEAMS[0].color }} />}>Shrine</Mark>
            </ul>
          </MenuSection>
          {state.sight && (
            <MenuSection title="Fog of war">
              <ul className={MARKS}>
                <Mark mark={<span className="size-4 rounded-full border-2 border-dashed opacity-60" style={{ borderColor: TEAMS[1].color }} />}>Last seen here</Mark>
                <Mark mark={<span className="h-3 w-5 rounded-sm opacity-25" style={{ background: TEAMS[0].color }} />}>In sight, roughly</Mark>
              </ul>
            </MenuSection>
          )}
          <MenuSection title="Lanes">
            <ul className={MARKS}>
              <Mark mark={<span className="h-1 w-5 opacity-50" style={{ background: TEAMS[0].color }} />}>Lane held</Mark>
              <Mark mark={<span className="h-1.5 w-5 rounded-full" style={{ background: TEAMS[0].color }} />}>Wave</Mark>
              {LANES.map((l) => (
                <Mark key={`${l.id} tag`} mark={<span className="grid size-3.5 place-items-center rounded-[3px] text-[9px] leading-none font-extrabold text-[#0b0c0f]" style={{ background: l.color }}>{l.name[0]}</span>}>
                  {l.name} lane
                </Mark>
              ))}
              {LANES.map((l) => (
                <Mark key={l.id} mark={<span className="h-4 w-1 rounded-full" style={{ background: l.color }} />}>
                  {l.name} player
                </Mark>
              ))}
            </ul>
          </MenuSection>
        </>
      )}
      {!inline && (
        <MenuSection title="Controls">
          <ul className={MARKS}>
            {KEYS.map((k) => (
              <li key={k.does} className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">{k.does}</span>
                <span className="flex shrink-0 gap-0.5">
                  {k.keys.map((key) => (
                    <Kbd key={key}>{key}</Kbd>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </MenuSection>
      )}
    </>
  );
  if (inline) return <div className="text-xs">{body}</div>;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" title="What the marks mean, and the controls">
          <BookOpen className="size-3.5" />
          Key
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[80vh] w-[22rem] overflow-y-auto p-0 text-xs">
        {body}
      </PopoverContent>
    </Popover>
  );
}
