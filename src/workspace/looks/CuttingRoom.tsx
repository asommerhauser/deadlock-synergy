import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as RPointer, type ReactNode } from "react";
import { Check, ChevronDown, X } from "lucide-react";
import { Popover } from "radix-ui";
import { SPEEDS, useDeck, type Deck } from "../deck";
import { hasEdge, insetOf, parted, partOf, screenOf } from "../lanes";
import { clock, inBar, type Moment, type Player } from "../match";
import { RecordOne } from "../../app/RecordButton";
import { DeckMap, FogSwitch } from "../../map/DeckMap";
import { clipTime, CutHandles, cx, DeadBadge, DeathMarks, dragAlong, dragFrom, dragMatch, Freezes, HoverTime, ItemTile, Kda, KindMark, KindSwitches, LeadArea, Live, matchShare, PauseMarks, People, Playhead, Portrait, seconds, Souls, stretchText, TeamSwitch, TEAM_COLOUR, useHeld, useInSight, useMoments, Video } from "../parts";
import { CutIcons, CutMenu, GridIcon, InsetIcon, LoopIcon, MuteIcon, OverlayIcons, PlayButtons, ScreenButtons, SCREENS, WatchSpeed, type Skin } from "../controls";
import { Flags, useFlags, type Flagged } from "../flags";
import { HealthBars } from "../Health";
import { Kills } from "../Kills";
import { rowMenu } from "../../clips/menu";
import { HIGHLIGHT, openLine, rowActs, ROW_HELP } from "../merge";
import { ClipWindow, inWindow, StripMenu, STRIP_HELP } from "../window";
import { Grip, useSize } from "../sizes";

// Look 1. A dense editor, everything in reach: a track per player, and the cut is whichever track is lit.

export const cuttingRoom = {
  name: "Cutting room",
  colours: ["#62c7a0", "#e57a9b", "#c3cc5a", "#ab93ea", "#e08e5c", "#6fb4e6", "#d98ad8", "#8fc86a", "#d8b98a", "#7f9cf0", "#e8716b", "#9fb0b8"],
  font: '"Segoe UI Variable Text", "Segoe UI", sans-serif',
  vars: { "--bg": "#161719", "--panel": "#1e2022", "--line": "#303337", "--text": "#d9dbde", "--dim": "#8d9298", "--accent": "#f0f1f2", "--on-accent": "#161719" } as CSSProperties,
};

const LABELS = 132;
/** How tall a track is, as its class says too. */
const LANE = 30;
const skin: Skin = {
  shape: "size-6 rounded-[5px]",
  lit: "bg-(--accent) text-(--on-accent)",
  unlit: "text-(--dim) enabled:hover:bg-white/10 enabled:hover:text-(--text)",
  glyph: "size-4",
  play: "size-9",
  step: "size-5 rounded-full bg-(--bg)",
  list: "h-6 w-[58px] rounded-[3px] px-1",
  pick: "h-6 w-20 rounded-[3px] px-1",
};
/** The timeline's tools share its height, as far as they can. */
const tools: Skin = { ...skin, shape: "max-h-7 min-h-5 w-7 flex-1 rounded-[4px]" };

export function CuttingRoom({ deck, file, search, full }: { deck: Deck; file: string; search: () => void; full: () => void }) {
  useDeck(deck);
  const left = useSize("cutting.left");
  const right = useSize("cutting.right");
  return (
    <div className="grid h-full grid-rows-[minmax(0,1fr)_auto] gap-px bg-(--line) text-[12px] leading-4" style={{ gridTemplateColumns: `minmax(0,${left.px ?? 272}px) minmax(360px,1fr) minmax(0,${right.px ?? 288}px)` }}>
      <div className="relative min-h-0"><Moments deck={deck} file={file} search={search} /><Grip size={left} edge="right" min={200} max={0.4} /></div>
      <section className="flex min-h-0 flex-col bg-(--bg)">
        {/* A recording has the game's own top bar in it. */}
        {!deck.showsVideo && <HealthBars deck={deck} />}
        <Monitor deck={deck} file={file} />
        <Sources deck={deck} file={file} />
      </section>
      <div className="relative min-h-0"><Inspector deck={deck} full={full} /><Grip size={right} edge="left" min={220} max={0.6} /></div>
      <Timeline deck={deck} file={file} />
    </div>
  );
}

/** The time in the match, under the pointer. */
const matchTime = (deck: Deck) => (at: number) => clock(deck.match, deck.match.first + at * (deck.match.last - deck.match.first));

function Moments({ deck, file, search }: { deck: Deck; file: string; search: () => void }) {
  const found = useMoments(deck);
  const flags = useFlags(deck, file);
  const { list, count, kinds, flip, allKinds, side, setSide, who, clear } = found;
  return (
    <aside className="flex h-full flex-col bg-(--panel)">
      <div className="flex flex-col gap-1.5 border-b border-(--line) p-2">
        <div role="group" aria-label="Whose moments" className="flex rounded-[3px] bg-(--bg) p-0.5">
          {([null, 0, 1] as const).map((t) => (
            <button key={t} onClick={() => setSide(t)} aria-pressed={side === t} title={t === null ? "Moments of both teams" : `Only moments that went ${deck.sides[t]}'s way`}
              className={cx("min-w-0 truncate rounded-[2px] px-2 py-1", t === null ? "shrink-0" : "flex-1", side === t ? "bg-(--accent) text-(--on-accent)" : "text-(--dim) hover:text-(--text)")}>{t === null ? "Both" : deck.sides[t]}</button>
          ))}
        </div>
        <div className="flex gap-1.5">
          <PlayerPicker deck={deck} {...found} />
          <button onClick={search} title="Search everything" className="shrink-0 rounded-[3px] bg-(--bg) px-2 text-(--dim) hover:text-(--text)">Ctrl K</button>
        </div>
      </div>
      <KindSwitches count={count} theirs={who.size > 0} kinds={kinds} flip={flip} all={allKinds} className={cx("grid border-b border-(--line) py-0.5", who.size ? "grid-cols-3" : "grid-cols-4")} button={(lit) => cx("flex flex-col items-center gap-1 py-1", lit ? "text-(--text)" : "text-(--dim) opacity-50")} />
      <div className="min-h-20 flex-1 overflow-y-auto">
        {list.map((m) => <Row key={m.id} deck={deck} file={file} m={m} list={list} flags={flags(m)} />)}
        {!list.length && <p className="p-4 text-(--dim)">No moments match. <button onClick={clear} className="text-(--text) underline underline-offset-2">Clear the filter</button></p>}
      </div>
      <Kills deck={deck} />
    </aside>
  );
}

function Called({ deck, player }: { deck: Deck; player: Player }) {
  return <>{deck.nameOf(player)} <span className="opacity-60">({player.hero})</span></>;
}

/** The match's players to pick from, by team, in the order of the game's top bar. */
function PlayerPicker({ deck, who, flipWho, anyone, counts }: { deck: Deck } & Pick<ReturnType<typeof useMoments>, "who" | "flipWho" | "anyone" | "counts">) {
  const picked = deck.match.players.filter((p) => who.has(p.slot));
  return (
    <Popover.Root>
      <div className={cx("flex min-w-0 flex-1 rounded-[3px] bg-(--bg)", picked.length > 0 && "ring-1 ring-(--dim)")}>
        <Popover.Trigger className="flex min-w-0 flex-1 items-center gap-1.5 rounded-[3px] px-2 py-1.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-(--accent)">
          {picked.length > 1 && <span className="flex shrink-0 gap-0.5">{picked.slice(0, 4).map((p) => <Portrait key={p.slot} player={p} size={16} round={2} />)}</span>}
          <span className="min-w-0 flex-1 truncate">{picked.length === 0 ? "All players" : picked.length === 1 ? <Called deck={deck} player={picked[0]!} /> : `${picked.length} players`}</span>
          {!picked.length && <ChevronDown className="size-3.5 shrink-0 text-(--dim)" aria-hidden />}
        </Popover.Trigger>
        {picked.length > 0 && <button onClick={anyone} title="Show all players" aria-label="Show all players" className="shrink-0 px-1.5 text-(--dim) hover:text-(--text)"><X className="size-3.5" aria-hidden /></button>}
      </div>
      <Popover.Portal>
        {/* Drawn outside the look, so it needs its colours. */}
        <Popover.Content align="start" sideOffset={4} collisionPadding={8} aria-label="Players" style={{ ...cuttingRoom.vars, fontFamily: cuttingRoom.font }}
          className="z-50 max-h-(--radix-popover-content-available-height) w-72 overflow-y-auto rounded-md border border-(--line) bg-(--panel) p-1.5 text-[12px] leading-4 text-(--text) shadow-2xl outline-none">
          {([0, 1] as const).map((t) => (
            <div key={t} role="group" aria-label={deck.sides[t]} className={cx(t === 1 && "mt-1.5 border-t border-(--line) pt-1.5")}>
              <p className="truncate px-1.5 py-1 font-semibold" style={{ color: TEAM_COLOUR[t] }}>{deck.sides[t]}</p>
              {inBar(deck.match, t).map((p) => {
                const on = who.has(p.slot);
                return (
                  <button key={p.slot} role="checkbox" aria-checked={on} onClick={() => flipWho(p.slot)} title={`${deck.nameOf(p)} (${p.hero})`} className={cx("flex w-full items-center gap-2 rounded-[3px] px-1.5 py-1 text-left", on ? "bg-white/10" : "hover:bg-white/5")}>
                    <Portrait player={p} size={20} round={2} />
                    <span className="min-w-0 flex-1 truncate"><Called deck={deck} player={p} /></span>
                    <span className="text-(--dim) tabular-nums">{counts[p.slot]}</span>
                    <Check className={cx("size-3.5 shrink-0", !on && "invisible")} aria-hidden />
                  </button>
                );
              })}
            </div>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Row({ deck, file, m, list, flags }: { deck: Deck; file: string; m: Moment; list: Moment[]; flags: Flagged }) {
  const on = (deck.moment.early ?? deck.moment) === m;
  const picked = deck.merging.includes(m);
  const lit = on || picked;
  const ref = useInSight(on);
  return (
    <button ref={ref} title={ROW_HELP} {...rowActs(deck, file, m, list)} style={{ boxShadow: openLine(on, picked) }} className={cx("flex w-full select-none scroll-my-20 items-start gap-2 border-b border-(--line)/50 px-2.5 py-1.5 text-left", picked ? HIGHLIGHT : on ? "bg-(--accent) text-(--on-accent)" : "hover:bg-white/5")}>
      <span className={cx("w-8 shrink-0 tabular-nums", !lit && "text-(--dim)")}>{clock(deck.match, m.from)}</span>
      <span className="pt-[3px]" style={{ color: m.team === null ? "currentColor" : TEAM_COLOUR[m.team] }}><KindMark kind={m.kind} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate" title={deck.titleOf(m)}>{deck.titleOf(m)}</span>
          <Flags of={flags} plain={lit} />
        </span>
        {deck.lineOf(m) && <span className={cx("block truncate text-[11px]", lit ? "opacity-70" : "text-(--dim)")} title={deck.lineOf(m)}>{deck.lineOf(m)}</span>}
        <span className={cx("mt-1 flex text-[11px]", !lit && "text-(--dim)")}><People deck={deck} m={m} size={16} round={2} max={8} /></span>
      </span>
    </button>
  );
}

function Monitor({ deck, file }: { deck: Deck; file: string }) {
  return (
    <div className="relative min-h-0 flex-1 bg-black" onClick={(e) => (deck.grid ? deck.choose(deck.viewAt(e, e.currentTarget), e) : deck.toggle())}>
      <div className="absolute inset-0">
        {deck.showsVideo ? <Video deck={deck} show="program" /> : <DeckMap deck={deck} zoom={deck.mapUp ? 1 : 2} />}
      </div>
      <ScreenButtons deck={deck} style={{ ...cuttingRoom.vars, fontFamily: cuttingRoom.font }} />
      {!deck.showsVideo && <p className="pointer-events-none absolute top-0 left-0 flex items-center gap-3 bg-black/70 px-3 py-2">{deck.noVideo} {deck.canRecord && <span className="pointer-events-auto"><RecordOne deck={deck} file={file} view={deck.cast.indexOf(deck.player.slot)} /></span>}</p>}
    </div>
  );
}

function Sources({ deck, file }: { deck: Deck; file: string }) {
  // 42: what is round the pictures, their scrollbar included.
  const tall = useSize("cutting.sources");
  return (
    <div className="relative flex shrink-0 items-stretch gap-2 border-t border-(--line) p-2" style={{ height: tall.px ?? undefined }}>
      <Grip size={tall} edge="top" min={106} max={0.4} />
      <div className="flex w-24 shrink-0 flex-col gap-1 empty:hidden">
        <TeamSwitch deck={deck} button={(label, on, pick) => <button onClick={pick} title={label} aria-pressed={on} className={cx("truncate rounded-[3px] px-2 py-1 text-left", on ? "bg-(--accent) text-(--on-accent)" : "bg-(--panel) hover:bg-white/10")}>{label}</button>} />
      </div>
      <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto p-1">
      {deck.listed.map((i) => {
        const on = deck.isOn(i);
        const { slot, hero } = deck.match.players[deck.cast[i]!]!;
        return (
          <div key={slot} className="relative aspect-video shrink-0 bg-black" style={{ height: tall.px === null ? 72 : tall.px - 42, outline: `2px solid ${on ? deck.colours[i] : "transparent"}`, outlineOffset: 1 }}>
            <button onClick={(e) => deck.choose(i, e)} aria-label={`Show ${hero}`} aria-pressed={on} title="Shift+click for a split screen, Alt+click for picture in picture" className="select-none absolute inset-0 overflow-hidden">
              {deck.hasView(i) && <Video deck={deck} show={i} />}
              <span className="absolute bottom-0 left-0 px-1.5 py-0.5 text-[11px] font-semibold text-black" style={{ background: deck.colours[i] }}>{deck.ranked.indexOf(i) + 1} {deck.nameOf(deck.match.players[slot]!)}</span>
              {!deck.inClip(i) && <span className="absolute top-0 left-0 bg-black/70 px-1.5 py-0.5 text-[11px] text-white">Not in the clip</span>}
              <DeadBadge deck={deck} player={deck.match.players[slot]!} className="absolute top-1 right-1" />
            </button>
            {!deck.hasView(i) && <span className="pointer-events-none absolute inset-x-0 top-0 bottom-4 grid place-items-center *:pointer-events-auto"><RecordOne deck={deck} file={file} view={i} /></span>}
          </div>
        );
      })}
      {!deck.listed.length && <p className="self-center text-(--dim)">Nobody from {deck.sides[deck.team ?? 0]} is in this moment.</p>}
      </div>
    </div>
  );
}

function Tool({ on, onClick, title, children }: { on?: boolean; onClick: () => void; title?: string; children: ReactNode }) {
  return <button onClick={onClick} title={title} aria-pressed={on} className={cx("rounded-[3px] px-2.5 py-1", on ? "bg-(--accent) text-(--on-accent)" : "bg-(--panel) hover:bg-white/10")}>{children}</button>;
}

/** Playing and watching, laid out as Deadlock's replay controls are: play between the steps, and the speed between a minus and a plus. */
function Transport({ deck }: { deck: Deck }) {
  return (
    <div role="group" aria-label="Playback" className="border-b border-(--line) p-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center">
        {/* Whose sound is heard goes under these two. */}
        <div className="flex flex-wrap gap-1"><LoopIcon deck={deck} skin={skin} /><MuteIcon deck={deck} skin={skin} /></div>
        <PlayButtons deck={deck} skin={skin} />
        <div className="flex justify-end gap-1"><OverlayIcons deck={deck} skin={skin} /></div>
      </div>
      <div className="mt-2.5 flex items-center justify-between">
        <Live deck={deck} className="text-[17px] leading-6 font-semibold" text={(_, n) => clipTime(n)} />
        <div className="flex gap-1"><InsetIcon deck={deck} skin={skin} style={{ ...cuttingRoom.vars, fontFamily: cuttingRoom.font }} /><GridIcon deck={deck} skin={skin} /></div>
        <WatchSpeed deck={deck} skin={skin} />
      </div>
    </div>
  );
}

/** What cuts the clip, down the left of the tracks. Out of the flow, so it is as tall as they are, and they are never too short for it. */
function Tools({ deck }: { deck: Deck }) {
  return (
    <div className="relative min-h-[245px] w-10 shrink-0 border-r border-(--line)">
      <div role="toolbar" aria-label="Cutting" aria-orientation="vertical" className="absolute inset-0 flex flex-col items-center overflow-y-auto py-1.5 [scrollbar-width:none]"><CutIcons deck={deck} skin={tools} rule={<span className="my-[5px] h-px w-5 shrink-0 bg-(--line)" />} /></div>
    </div>
  );
}

function Inspector({ deck, full }: { deck: Deck; full: () => void }) {
  const { player, held } = useHeld(deck);
  const [zoom, setZoom] = useState(1);
  const tall = useSize("cutting.map");
  const many = deck.selection.length > 1;
  return (
    <aside className="flex h-full flex-col bg-(--panel)">
      <div className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
      <div className={cx("relative shrink-0 border-b border-(--line) bg-(--bg) p-2", tall.px === null && "aspect-square")} style={{ height: tall.px ?? undefined }}>
        <Grip size={tall} edge="bottom" min={140} max={0.85} />
        <DeckMap deck={deck} zoom={zoom} bare />
        <div className="absolute right-2 bottom-2 flex gap-1">
          {[1, 2.5].map((z) => <Tool key={z} on={zoom === z} onClick={() => setZoom(z)}>{z === 1 ? "Map" : "Fight"}</Tool>)}
          <Tool onClick={full} title="The map over the whole screen (F)">Full screen</Tool>
        </div>
      </div>
      <div role="group" aria-label="Fog of war" className="flex shrink-0 gap-0.5 border-b border-(--line) bg-(--bg) p-1 empty:hidden">
        <FogSwitch deck={deck} button={(label, on, pick, title) => <button onClick={pick} aria-pressed={on} title={title} className={cx("min-w-0 flex-auto truncate rounded-[2px] px-1.5 py-1", on ? "bg-(--accent) text-(--on-accent)" : "text-(--dim) hover:text-(--text)")}>{label}</button>} />
      </div>
      <div className="p-3">
        <div className="flex items-center gap-2.5">
          <Portrait player={player} size={36} round={3} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold">{deck.nameOf(player)}</p>
            <p className="text-(--dim)">{player.hero}, <span style={{ color: TEAM_COLOUR[player.team] }}>{deck.sides[player.team]}</span></p>
          </div>
          <div className="text-right"><Kda deck={deck} className="block" /><Souls deck={deck} className="block text-(--dim)" /></div>
        </div>
        <div className="mt-3 flex min-h-8 flex-wrap gap-1">{held.map((id) => <ItemTile key={id} deck={deck} id={id} size={32} />)}</div>
      </div>
      </div>
      {/* Always in sight, however tall the map is. */}
      <div className="shrink-0 border-t border-(--line)">
      <Transport deck={deck} />
      <div className="p-3">
        <p className="mb-2 flex justify-between"><span className="font-semibold">{many ? `${deck.selection.length} selected parts` : `Stretch ${deck.at + 1} of ${deck.edit.length}`}</span><span className="text-(--dim)">{seconds(deck.speeding.reduce((n, x) => n + x.to - x.from, 0))}</span></p>
        <div role="group" aria-label={many ? "Speed of the selected parts" : "Speed of this stretch"} title={`The speed of ${many ? "the selected parts" : "this stretch"} in the edit (J and L)`} className="flex rounded-[3px] bg-(--bg) p-0.5">
          {SPEEDS.map((v) => <button key={v} onClick={() => deck.setSpeed(() => v)} aria-pressed={deck.speeding.every((x) => x.speed === v)} className={cx("flex-1 rounded-[2px] py-1 tabular-nums", deck.speeding.every((x) => x.speed === v) ? "bg-(--accent) text-(--on-accent)" : "text-(--dim) hover:text-(--text)")}>{v}</button>)}
        </div>
      </div>
      </div>
    </aside>
  );
}

function Timeline({ deck, file }: { deck: Deck; file: string }) {
  const lanes = useRef<HTMLDivElement>(null);
  const tracks = useRef<HTMLDivElement>(null);
  const tall = useSize("cutting.tracks");
  /** Whether the press was with Shift, which the track has dealt with by the time its button is clicked. */
  const shifted = useRef(false);
  /** Shift on a track: a click on a bar selects it along with the others, and off one puts the player beside those there for the whole part. A drag puts them on, or takes them off, for what is dragged over. */
  const onTrack = (e: RPointer<HTMLElement>, i: number) => {
    shifted.current = e.shiftKey && e.button === 0;
    if (!shifted.current) return;
    const box = lanes.current!.getBoundingClientRect();
    const at = deck.under((e.clientX - box.left) / box.width).frame;
    const k = deck.edit.findIndex((s) => at < s.to);
    const there = deck.edit[k];
    if (!there) return;
    const adding = !deck.viewsOf(there).includes(i);
    dragFrom(e, lanes.current!, (by, first) => deck.layView(i, at, deck.along(at, by), adding, first), () => (adding ? deck.beside(i, k) : deck.selectAlso(i, at)));
  };
  /** Alt on a track is for the small window: the one where the click was is switched to that player, for all of its part. Where there is none yet, theirs starts at the playhead. */
  const onAlt = (e: RPointer<HTMLElement>) => {
    if (!e.altKey || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const box = lanes.current!.getBoundingClientRect();
    const { frame } = deck.under(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)));
    deck.altPick(deck.ranked[Math.floor((e.clientY - box.top) / LANE)], e.shiftKey, deck.edit.findIndex((s) => Math.min(deck.length - 1, frame) < s.to));
  };
  // Selecting is for this look: the others don't show what is selected.
  useEffect(() => () => deck.select(null), [deck]);
  const { selection } = deck;
  /** A click on a player's bar selects that part of it. The playhead stays if it is in there, so it can be put in place first. */
  const press = (e: { clientX: number; clientY: number; shiftKey: boolean }, menu = false) => {
    const box = lanes.current!.getBoundingClientRect();
    const { frame, into } = deck.under(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)));
    const at = Math.min(deck.length - 1, frame);
    const i = deck.ranked[Math.floor((e.clientY - box.top) / LANE)];
    const k = deck.edit.findIndex((s) => at < s.to);
    if (i === undefined || !deck.viewsOf(deck.edit[k]!).includes(i)) {
      if (e.shiftKey) return;
      deck.select(null);
      return deck.seek(at, into);
    }
    const { from, to } = partOf(deck.edit, i, k);
    if (e.shiftKey && !menu) return deck.selectAlso(i, at);
    const among = selection.some((p) => p.view === i && p.from === from);
    // The menu on one of several is for them all.
    if (menu && among && selection.length > 1) return;
    const again = among && selection.length === 1;
    if (deck.shown < from || deck.shown >= to || (again && !menu)) deck.seek(at, into);
    deck.select(i, at);
  };
  const share = (n: number) => `${deck.share(n) * 100}%`;
  const wide = (from: number, to: number) => `${(deck.share(to) - deck.share(from)) * 100}%`;
  return (
    <section className="relative col-span-3 flex bg-(--panel) select-none">
      <Grip size={tall} edge="top" of={tracks} min={38} max={0.5} />
      <Tools deck={deck} />
      <div className="grid min-w-0 flex-1 content-start" style={{ gridTemplateColumns: `${LABELS}px minmax(0,1fr)` }}>
      <div className="flex items-center border-b border-(--line) px-2.5 text-(--dim)">Match</div>
      <MatchStrip deck={deck} file={file} />
      <div className="flex items-center justify-between px-2.5 text-(--dim)"><span>Clip</span><span className="tabular-nums">{deck.runs.toFixed(1)}s</span></div>
      <div className="relative h-6 cursor-ew-resize border-b border-(--line)" onPointerDown={(e) => dragAlong(e, (f) => deck.seekTo(f))}>
        {Array.from({ length: Math.floor(deck.length / 60) + 1 }, (_, s) => (
          <span key={s} className="absolute bottom-0 border-l border-(--dim)/50 pl-1 text-[10px] leading-3 text-(--dim) tabular-nums" style={{ left: share(s * 60), height: s % 5 ? 5 : 14 }}>{s % 5 ? "" : `${s}s`}</span>
        ))}
        <PauseMarks deck={deck} />
        <HoverTime text={(at) => deck.clock(deck.under(at).frame)} />
        <Playhead deck={deck} of={() => deck.spot} className="top-0 bottom-0 z-10"><span className="absolute -left-[5px] bottom-0 border-x-[5px] border-t-8 border-x-transparent border-t-[#e5604d]" /></Playhead>
      </div>
      <ScreenRow deck={deck} />
      {/* About six tracks, and the rest by scrolling. No scrollbar: it would make the tracks narrower than the ruler over them. */}
      <div ref={tracks} className={cx("col-span-2 grid grid-cols-subgrid overflow-y-auto [scrollbar-width:none]", tall.px === null && "max-h-[188px]")} style={{ height: tall.px ?? undefined }}>
      <div className="pb-2">
        {deck.ranked.map((i, n) => ({ i, n, slot: deck.cast[i]! })).map(({ i, n, slot }) => (
          <button key={slot} title={`${deck.inClip(i) ? "" : "Not in the clip. "}Shift+click for a split screen, Alt+click for picture in picture`} onClick={(e) => deck.choose(i, e)} className="flex h-[30px] w-full items-center gap-2 px-2.5 hover:bg-white/5">
            <span className="w-3 text-(--dim) tabular-nums">{n + 1}</span>
            <Portrait player={deck.match.players[slot]!} size={20} round={2} colour={deck.colours[i]} />
            <span className={cx("truncate", !deck.inClip(i) && "text-(--dim) italic")}>{deck.nameOf(deck.match.players[slot]!)}</span>
          </button>
        ))}
      </div>
      <CutMenu deck={deck} style={{ ...cuttingRoom.vars, fontFamily: cuttingRoom.font }}>
      <div ref={lanes} className="relative mb-2" onContextMenu={(e) => press(e, true)} onPointerDownCapture={onAlt} onClickCapture={(e) => e.altKey && e.detail > 0 && e.stopPropagation()}>
        {deck.ranked.map((i) => ({ i, slot: deck.cast[i]! })).map(({ i, slot }) => (
          <div key={slot} className="relative h-[30px] border-b border-(--line)/60" onPointerDownCapture={(e) => onTrack(e, i)}>
            {deck.edit.map((s, k) => {
              const used = deck.viewsOf(s).includes(i);
              // Nobody is picked here: every track offers its player.
              if (s.empty && s.on)
                return (
                  <button key={k} title={`Pick ${deck.match.players[slot]!.hero} for this part`} onClick={(e) => (e.detail === 0 || !shifted.current) && deck.change(k, { view: i })}
                    className="absolute inset-y-[3px] overflow-hidden rounded-[3px] bg-[color-mix(in_srgb,var(--who)_15%,transparent)] px-2 text-left text-[11px] font-semibold text-transparent hover:bg-(--who) hover:text-black focus-visible:bg-(--who) focus-visible:text-black"
                    style={{ left: share(s.from), width: `calc(${wide(s.from, s.to)} - 2px)`, "--who": deck.colours[i] } as CSSProperties}>
                    {deck.match.players[slot]!.hero}
                  </button>
                );
              // A cut that is only someone else coming or going doesn't part this player.
              const onward = used && !parted(deck.edit, i, k + 1), before = used && !parted(deck.edit, i, k);
              const part = used ? partOf(deck.edit, i, k) : null;
              /** In a small window here, and in the part before. Those parts of a bar are only half filled. */
              const small = used && insetOf(s) && deck.viewsOf(s)[0] !== i, was = before && insetOf(deck.edit[k - 1]!) && deck.viewsOf(deck.edit[k - 1]!)[0] !== i;
              /** Where the whole of the main view's part starts, which moves as one. */
              const start = used ? deck.mainFrom(k) : s.from;
              const { of: Mark } = SCREENS[small ? "inset" : "full"];
              /** Theirs alone moves by itself. One stretch between two others moves whole. Whoever the others come and go beside stays put. */
              const moves = used && deck.isLayer(k, i) ? "main" : part?.shared ? "own" : used && k && k < deck.edit.length - 1 && !onward && !before ? "stretch" : null;
              return (
                <button key={k} title={used ? `Click to select this part, so cutting is only of ${deck.match.players[slot]!.hero}. ${moves === "own" ? `Drag to move only ${deck.match.players[slot]!.hero}. ` : moves ? "Drag to move this part along the clip. " : ""}Shift+click to select it along with others, Shift+drag to cut ${deck.match.players[slot]!.hero} out of a part.` : `Show ${deck.match.players[slot]!.hero} here. Alt+click to switch the small window here to them, or start one at the playhead where there is none, Shift+click to add them to this part, Shift+drag for a piece of it.`}
                  onClick={(e) => {
                    if (e.detail === 0 && e.shiftKey) used ? deck.selectAlso(i, s.from) : deck.beside(i, k);
                    else if (!used && (e.detail === 0 || !shifted.current)) deck.pickAt(k, i);
                  }}
                  onPointerDown={(e) => {
                    if (!used) return;
                    dragFrom(e, lanes.current!, (by, first) => (moves === "own" ? deck.moveView(i, k, deck.along(part!.from, by), first) : moves === "main" ? deck.slideMain(k, deck.along(start, by), first) : moves && deck.slide(k, s.from + by * deck.span, first)), () => press(e));
                  }}
                  className={cx("absolute inset-y-[3px] overflow-hidden rounded-[3px] px-1.5 text-left text-[11px] font-semibold text-black", !used && "opacity-0 hover:opacity-25", onward && "rounded-r-none", before && "rounded-l-none")}
                  style={{ left: share(s.from), width: `calc(${wide(s.from, s.to)} - ${onward ? 0 : 2}px)`, background: small ? `linear-gradient(to top, ${deck.colours[i]} 45%, color-mix(in srgb, ${deck.colours[i]} 30%, var(--panel)) 45%)` : deck.colours[i], ...(used && !s.on && { background: "transparent", border: `1px dashed ${deck.colours[i]}`, color: "var(--dim)" }) }}>
                  {used && s.on && (small ? !was : was) && <span className="mr-1.5 inline-flex items-center gap-1 rounded-[3px] bg-black/75 px-1 py-px text-white"><Mark className="size-3" aria-hidden />{small ? "Small" : "Full screen"}</span>}
                  {used && !before && (s.on ? stretchText(s) : "Dropped")}
                </button>
              );
            })}
            {deck.edit.flatMap((s, k) => (["from", "to"] as const).filter((end) => hasEdge(deck.edit, i, k, end)).map((end) => (
              <div key={`${k}${end}`} title={`Drag to trim only ${deck.match.players[slot]!.hero}`} className="group absolute inset-y-[3px] z-20 grid w-2.5 -translate-x-1/2 cursor-ew-resize touch-none place-items-center" style={{ left: share(s[end]) }}
                onPointerDown={(e) => dragFrom(e, lanes.current!, (by, first) => deck.trimView(i, k, end, deck.along(s[end], by), first))}>
                <span className="h-3.5 w-[3px] rounded-full bg-black/45 group-hover:bg-white" style={{ transform: `translateX(${end === "from" ? 4 : -6}px)` }} />
              </div>
            )))}
            {/* The main view's, beside small windows: only it moves. */}
            {deck.edit.map((s, k) => k > 0 && deck.isMainCut(k) && (s.view === i || deck.edit[k - 1]!.view === i) && (
              <div key={`m${k}`} title={`Drag to change where ${deck.heroOf(deck.edit[k - 1]!.view)} goes over to ${deck.heroOf(s.view)}. The small window stays.`} className="group absolute inset-y-[3px] z-20 grid w-2.5 -translate-x-1/2 cursor-ew-resize touch-none place-items-center" style={{ left: share(s.from) }}
                onPointerDown={(e) => dragFrom(e, lanes.current!, (by, first) => deck.moveCut(k - 1, deck.along(s.from, by), first), () => press(e))}>
                <span className="h-3.5 w-[3px] rounded-full bg-black/45 group-hover:bg-white" style={{ transform: `translateX(${s.view === i ? 4 : -6}px)` }} />
              </div>
            ))}
            {/* Cuts of this player alone. */}
            {deck.edit.map((s, k) => k > 0 && s.only?.includes(i) && (
              <div key={k} title={`Drag to move only ${deck.match.players[slot]!.hero}'s cut. Double-click to join the two parts.`} className="absolute inset-y-[3px] z-20 w-2 -translate-x-1/2 cursor-col-resize touch-none hover:bg-white/40" style={{ left: share(s.from) }}
                onPointerDown={(e) => dragFrom(e, lanes.current!, (by, first) => deck.moveOwnCut(i, k, deck.along(s.from, by), first), () => press(e))}
                onDoubleClick={() => deck.uncut(i, k)} />
            ))}
            {selection.filter((p) => p.view === i).map((p) => <span key={p.from} className="pointer-events-none absolute inset-y-px z-10 rounded-[4px] border-2 border-white" style={{ left: share(p.from), width: `calc(${wide(p.from, p.to)} - 2px)` }} />)}
            <DeathMarks deck={deck} player={deck.match.players[slot]!} />
          </div>
        ))}
        <Freezes deck={deck} of={lanes} className="inset-y-[3px]" />
        <CutHandles deck={deck} of={lanes} className="w-2 hover:bg-white/40" skip={(s) => !!s.only?.length || deck.isOwnCut(deck.edit.indexOf(s))} click={press} />
        <Playhead deck={deck} of={() => deck.spot} className="inset-y-0 z-20 w-px bg-[#e5604d]" />
      </div>
      </CutMenu>
      </div>
      </div>
    </section>
  );
}

/** Under the ruler, once more than one player is on somewhere: where the clip is full screen, picture in picture or split. Each change has a handle, which moves it for everyone at once. */
function ScreenRow({ deck }: { deck: Deck }) {
  const row = useRef<HTMLDivElement>(null);
  const runs: { how: ReturnType<typeof screenOf>; k: number; from: number; to: number }[] = [];
  deck.edit.forEach((s, k) => {
    const how = screenOf(s), last = runs.at(-1);
    if (last?.how === how) last.to = s.to;
    else runs.push({ how, k, from: s.from, to: s.to });
  });
  if (!runs.some((r) => r.how === "inset" || r.how === "split")) return null;
  const left = (n: number) => `${deck.share(n) * 100}%`;
  return (
    <>
      <div className="flex items-center border-b border-(--line) px-2.5 text-(--dim)">Screen</div>
      <div ref={row} className="relative h-6 border-b border-(--line) bg-(--bg)">
        {runs.map(({ how, from, to }) => {
          if (!how) return null;
          const { of: Symbol, name } = SCREENS[how];
          return (
            <div key={from} title={name} onPointerDown={(e) => dragAlong(e, (f) => deck.seekTo(f), false, row.current!)} className={cx("absolute inset-y-[3px] flex cursor-pointer touch-none items-center gap-1.5 overflow-hidden rounded-[3px] px-2 text-[11px] font-semibold whitespace-nowrap", how === "full" ? "bg-white/8 text-(--dim)" : how === "inset" ? "bg-[#f0f1f2] text-[#161719]" : "bg-[#8d9298] text-[#161719]")} style={{ left: left(from), width: `calc(${(deck.share(to) - deck.share(from)) * 100}% - 2px)` }}>
              <Symbol className="size-3.5 shrink-0" aria-hidden />{name}
            </div>
          );
        })}
        {runs.slice(1).map(({ k, from }) => (
          <div key={k} title="Drag to move where this changes" className="group absolute inset-y-0 z-10 grid w-3 -translate-x-1/2 cursor-ew-resize touch-none place-items-center" style={{ left: left(from) }} onPointerDown={(e) => dragFrom(e, row.current!, (by, first) => deck.moveCut(k - 1, from + by * deck.span, first, true))}>
            <span className="h-full w-[3px] rounded-full bg-[#4a9bd6] group-hover:bg-white" />
          </div>
        ))}
        <Playhead deck={deck} of={() => deck.spot} className="inset-y-0 z-20 w-px bg-[#e5604d]" />
      </div>
    </>
  );
}

function MatchStrip({ deck, file }: { deck: Deck; file: string }) {
  return (
    <StripMenu deck={deck} file={file} style={{ ...cuttingRoom.vars, fontFamily: cuttingRoom.font }}>
    <div title={STRIP_HELP} onPointerDown={(e) => dragMatch(e, deck)} className="relative h-11 cursor-pointer touch-none border-b border-(--line) bg-(--bg)">
      <LeadArea deck={deck} opacity={0.35} />
      <ClipWindow deck={deck} />
      {deck.moments.map((m) => (
        <button key={m.id} title={`${clock(deck.match, m.from)} ${deck.titleOf(m)}`} onContextMenu={inWindow(deck, m) ? undefined : rowMenu(deck, file, m)} onClick={() => deck.open(m)} className={cx("absolute -translate-x-1/2 p-0.5 hover:z-10 hover:scale-150", m.kind === "kill" ? "bottom-0" : m.kind === "gank" || m.kind === "buff" ? "top-[16px]" : "top-0")}
          style={{ left: `${matchShare(deck, m.from) * 100}%`, color: m.team === null ? "#fff" : TEAM_COLOUR[m.team] }}>
          <KindMark kind={m.kind} size={m.kind === "kill" ? 7 : 11} />
        </button>
      ))}
      <HoverTime text={matchTime(deck)} />
      <Playhead deck={deck} of={(t) => matchShare(deck, t)} className="inset-y-0 w-px bg-[#e5604d]" />
    </div>
    </StripMenu>
  );
}
