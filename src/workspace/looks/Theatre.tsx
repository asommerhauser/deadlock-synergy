import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { SPEEDS, useDeck, type Deck, type Stretch } from "../deck";
import { screenOf } from "../lanes";
import { clock, type Moment } from "../match";
import { RecordOne } from "../../app/RecordButton";
import { DeckMap, FogSwitch } from "../../map/DeckMap";
import { CutHandles, cx, DeadBadge, dragAlong, dragMatch, Freezes, HoverTime, ItemTile, Kda, KindMark, KindSwitches, LeadArea, Live, matchShare, PauseMarks, People, Playhead, Portrait, Souls, stretchColour, stretchText, TeamSwitch, TEAM_COLOUR, useHeld, useInSight, useMoments, Video } from "../parts";
import { CutIcons, GridIcon, InsetIcon, LoopIcon, MuteIcon, OverlayIcons, PlayButtons, ScreenButtons, ScreenPair, SCREENS, WatchSpeed, type Skin } from "../controls";
import { Flags, useFlags, type Flagged } from "../flags";
import { HIGHLIGHT, openLine, rowActs, ROW_HELP } from "../merge";
import { ClipWindow, StripMenu, STRIP_HELP } from "../window";
import { Grip, useSize } from "../sizes";

// Look 2. The footage is the window. Everything else floats over it and leaves while you watch.

export const theatre = {
  name: "Theatre",
  colours: ["#7fe0c0", "#ff9ab5", "#e4e77a", "#c2b0ff", "#ffb38a", "#8fd0ff", "#f5a6f2", "#aee68c", "#ecd2a4", "#a3b8ff", "#ff8f88", "#c0d0d8"],
  font: '"Segoe UI Variable Display", "Segoe UI", sans-serif',
  vars: { "--bg": "#000", "--panel": "#101214", "--line": "#ffffff26", "--text": "#fff", "--dim": "#ffffffa6", "--accent": "#fff", "--on-accent": "#000" } as CSSProperties,
};

const skin: Skin = {
  shape: "size-10 rounded-full backdrop-blur-md",
  lit: "bg-white text-black",
  unlit: "bg-white/15 enabled:hover:bg-white/25",
  glyph: "size-[18px]",
  play: "size-12",
  step: "size-7 rounded-full backdrop-blur-md",
  list: "h-10 w-[76px] rounded-full px-3 font-semibold",
  pick: "h-10 w-36 rounded-full px-3 font-semibold",
};

export function Theatre({ deck, file, search, full }: { deck: Deck; file: string; search: () => void; full: () => void }) {
  useDeck(deck);
  const map = useSize("theatre.map");
  const [list, setList] = useState(false);
  const [idle, setIdle] = useState(false);
  const timer = useRef(0);
  const wake = () => {
    setIdle(false);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setIdle(true), 2500);
  };
  useEffect(() => {
    wake();
    const key = (e: KeyboardEvent) => {
      if (!(e.target instanceof HTMLInputElement) && !e.ctrlKey && e.key.toLowerCase() === "m") setList((v) => !v);
    };
    addEventListener("keydown", key);
    return () => {
      removeEventListener("keydown", key);
      clearTimeout(timer.current);
    };
  }, []);
  const away = idle && deck.playing && !list;
  const fade = cx("transition-opacity duration-300 motion-reduce:transition-none", away && "pointer-events-none opacity-0");
  return (
    <div className={cx("relative h-full overflow-hidden bg-black text-[14px]", away && "cursor-none")} onPointerMove={wake} onPointerDown={wake}>
      <div className="absolute inset-0" onClick={(e) => (list ? setList(false) : deck.grid ? deck.choose(deck.viewAt(e, e.currentTarget), e) : deck.toggle())}>
        {deck.showsVideo ? <Video deck={deck} show="program" /> : <DeckMap deck={deck} zoom={deck.mapUp ? 1 : 1.6} buttons={false} />}
      </div>

      <ScreenButtons deck={deck} className={fade} />

      <header className={cx("absolute inset-x-0 top-0 flex items-start gap-4 bg-linear-to-b from-black/80 to-transparent p-5 pb-16", fade, "pointer-events-none")}>
        <button onClick={() => setList(!list)} title="All moments (M)" className="pointer-events-auto rounded-full bg-white/15 px-4 py-2 font-semibold backdrop-blur-md hover:bg-white/25">Moments</button>
        <div className="max-w-[340px] pt-0.5">
          <h1 className="text-[20px] leading-6 font-semibold text-balance">{deck.titleOf(deck.moment)}</h1>
          <p className="text-(--dim)"><Live deck={deck} text={() => deck.clock()} />{deck.lineOf(deck.moment) && `, ${deck.lineOf(deck.moment)}`}</p>
        </div>
      </header>

      <div className={cx("absolute top-5 right-5 flex flex-col items-end gap-4", fade)}>
        <div role="group" aria-label="Map" className="flex flex-wrap justify-end gap-2">
          <FogSwitch deck={deck} button={(label, on, pick, title) => <Pill on={on} onClick={pick} title={title}>{label}</Pill>} />
          <Pill onClick={full} title="The map over the whole screen (F)">Full screen map</Pill>
        </div>
        {deck.showsVideo && (
          <div className="relative" style={{ width: map.px ?? 208, height: map.px ?? 208 }}>
            <div className="size-full overflow-hidden rounded-full bg-black/60 p-2 backdrop-blur-md"><DeckMap deck={deck} bare /></div>
            <Grip size={map} edge="corner" min={120} max={0.45} />
          </div>
        )}
      </div>

      <div className={cx("absolute inset-x-0 bottom-0 bg-linear-to-t from-black via-black/75 to-transparent px-5 pt-24 pb-4", fade, "pointer-events-none")}>
        <div className="pointer-events-auto">
          {!deck.showsVideo && <p className="mb-6 flex items-center justify-center gap-3">{deck.noVideo} {deck.canRecord && <RecordOne deck={deck} file={file} view={deck.cast.indexOf(deck.player.slot)} className="rounded-full bg-white/15 px-4 py-2 backdrop-blur-md enabled:hover:bg-white/25" />}</p>}
          <ScreenPair deck={deck} style={{ ...theatre.vars, fontFamily: theatre.font }} className="mb-3 justify-end" />
          <div className="mb-3 flex items-end gap-5">
            <Cast deck={deck}><LoopIcon deck={deck} skin={skin} /><WatchSpeed deck={deck} skin={skin} /><span className="flex gap-2 empty:hidden"><TeamSwitch deck={deck} button={(label, on, pick) => <Pill on={on} onClick={pick}>{label}</Pill>} /></span></Cast>
            <Build deck={deck} />
          </div>
          <Cut deck={deck} />
          <Ribbon deck={deck} file={file} />
        </div>
      </div>

      <Drawer deck={deck} file={file} open={list} close={() => setList(false)} search={search} />
    </div>
  );
}

/** Players without a recorded view are grey; picking one shows the map. `children`: more buttons after the players. */
export function Cast({ deck, children, muteKey }: { deck: Deck; children?: ReactNode; muteKey?: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {deck.listed.map((i) => {
        const slot = deck.cast[i]!;
        const on = deck.isOn(i);
        const p = deck.match.players[slot]!;
        return (
          <button key={slot} title={`${deck.nameOf(p)} (${deck.ranked.indexOf(i) + 1})${deck.hasView(i) ? "" : ", not recorded"}${deck.inClip(i) ? "" : ", not in the clip"}. Shift+click for a split screen, Alt+click for picture in picture.`} onClick={(e) => deck.choose(i, e)} className={cx("select-none relative flex items-center gap-2.5 rounded-full p-1 transition-[background-color,opacity]", on ? "pr-4 text-black" : "bg-white/15 backdrop-blur-md hover:bg-white/25", !deck.hasView(i) && (on ? "grayscale" : "opacity-45 grayscale hover:opacity-80"))} style={on ? { background: deck.colours[i] } : undefined}>
            <Portrait player={p} size={40} colour={deck.colours[i]} />
            {on && <span className="text-left leading-4"><b className="block font-semibold">{p.hero}</b><span className="text-[12px]">{deck.nameOf(p)}{!deck.inClip(i) && ", not in the clip"}</span></span>}
            <DeadBadge deck={deck} player={p} className="absolute -top-1.5 left-1/2 -translate-x-1/2" />
          </button>
        );
      })}
      <InsetIcon deck={deck} skin={skin} style={{ ...theatre.vars, fontFamily: theatre.font }} />
      <GridIcon deck={deck} skin={skin} />
      <MuteIcon deck={deck} skin={skin} keyed={muteKey} />
      <OverlayIcons deck={deck} skin={skin} />
      {children}
    </div>
  );
}

export function Pill({ on, onClick, title, children }: { on?: boolean; onClick: () => void; title?: string; children: ReactNode }) {
  return <button onClick={onClick} title={title} aria-pressed={on} className={cx("rounded-full px-4 py-2 font-semibold whitespace-nowrap backdrop-blur-md", on ? "bg-white text-black" : "bg-white/15 hover:bg-white/25")}>{children}</button>;
}

export function Build({ deck }: { deck: Deck }) {
  const { player, held } = useHeld(deck);
  return (
    <div className="ml-auto flex items-center gap-4">
      <div className="text-right leading-5"><Kda deck={deck} className="block font-semibold" /><span className="text-(--dim)"><Souls deck={deck} /> souls, <span style={{ color: TEAM_COLOUR[player.team] }}>{deck.sides[player.team]}</span></span></div>
      <div className="grid grid-flow-col grid-rows-2 gap-1">{held.map((id) => <ItemTile key={id} deck={deck} id={id} size={30} round={6} />)}</div>
    </div>
  );
}

function Cut({ deck }: { deck: Deck }) {
  const strip = useRef<HTMLDivElement>(null);
  const s = deck.stretch;
  const speed = SPEEDS.indexOf(s.speed);
  return (
    <div className="flex items-center gap-3">
      <PlayButtons deck={deck} skin={skin} />
      <div role="toolbar" aria-label="Cutting" className="flex gap-1"><CutIcons deck={deck} skin={skin} /></div>
      <div ref={strip} className="relative flex h-12 flex-1 cursor-pointer touch-none select-none" onPointerDown={(e) => dragAlong(e, (f) => deck.seekTo(f))}>
        {deck.edit.map((x, k) => (
          <div key={k} className="absolute inset-y-0 flex items-center gap-2 overflow-hidden rounded-[10px] px-2.5 text-[13px] font-semibold text-black" style={{ left: `calc(${deck.share(x.from) * 100}% + 1.5px)`, width: `calc(${(deck.share(x.to) - deck.share(x.from)) * 100}% - 3px)`, background: !x.on ? "#ffffff30" : x.empty ? "#ffffff0a" : stretchColour(deck, x), opacity: x.on ? 1 : 0.7, ...(x.on && x.empty && { boxShadow: "inset 0 0 0 1.5px #ffffff38" }) }}>
            {x.empty && x.on ? <span className="truncate font-normal text-(--dim)">Pick a player</span> : x.on ? <>{deck.viewsOf(x).map((i) => <Portrait key={i} player={deck.match.players[deck.cast[i]!]!} size={28} colour="#0003" />)}<ScreenMark s={x} />{stretchText(x)}</> : <span className="text-white">Dropped</span>}
          </div>
        ))}
        <PauseMarks deck={deck} />
        <Freezes deck={deck} of={strip} className="inset-y-1" />
        <CutHandles deck={deck} of={strip} className="w-3" />
        <HoverTime text={(at) => deck.clock(deck.under(at).frame)} />
        <Playhead deck={deck} of={() => deck.spot} className="-inset-y-1.5 z-20 -ml-0.5 w-1 rounded-full bg-white shadow-[0_0_0_2px_#000]" />
      </div>
      <Pill onClick={() => deck.change(deck.at, { speed: SPEEDS[(speed + SPEEDS.length - 1) % SPEEDS.length]! })} title="The speed of this stretch in the edit: slower, then round again (J and L)">Cut {s.speed}x</Pill>
      <span className="w-12 text-right text-(--dim) tabular-nums" title="Length of the edit">{deck.runs.toFixed(1)}s</span>
    </div>
  );
}

/** How more than one player is on in a stretch. */
function ScreenMark({ s }: { s: Stretch }) {
  const how = screenOf(s);
  if (!how || how === "full") return null;
  const { of: Symbol, name } = SCREENS[how];
  return <span title={name} className="shrink-0"><Symbol className="size-4" role="img" aria-label={name} /></span>;
}

function Ribbon({ deck, file }: { deck: Deck; file: string }) {
  const [m, setOver] = useState<Moment | null>(null);
  const shown = deck.moments.filter((m) => m.kind !== "kill");
  return (
    <StripMenu deck={deck} file={file} style={{ ...theatre.vars, fontFamily: theatre.font }}>
    <div title={STRIP_HELP} onPointerDown={(e) => dragMatch(e, deck)} className="relative mt-4 h-9 cursor-pointer touch-none">
      <LeadArea deck={deck} opacity={0.55} />
      <ClipWindow deck={deck} />
      {shown.map((x) => (
        <button key={x.id} aria-label={deck.titleOf(x)} onPointerEnter={() => setOver(x)} onPointerLeave={() => setOver(null)} onClick={() => deck.open(x)} className="absolute top-1/2 -translate-1/2 p-1 hover:z-10 hover:scale-150" style={{ left: `${matchShare(deck, x.from) * 100}%`, color: x === deck.moment ? "#fff" : x.team === null ? "#ffffffa6" : TEAM_COLOUR[x.team] }}>
          <KindMark kind={x.kind} size={x === deck.moment ? 16 : 11} />
        </button>
      ))}
      {m && <div className="pointer-events-none absolute bottom-full mb-1 -translate-x-1/2 rounded-lg bg-white px-3 py-1.5 whitespace-nowrap text-black" style={{ left: `${Math.max(9, Math.min(91, matchShare(deck, m.from) * 100))}%` }}>{clock(deck.match, m.from)} <b className="font-semibold">{deck.titleOf(m)}</b></div>}
      {!m && <HoverTime text={(at) => clock(deck.match, deck.match.first + at * (deck.match.last - deck.match.first))} />}
      <Playhead deck={deck} of={(t) => matchShare(deck, t)} className="inset-y-0 w-0.5 bg-white" />
    </div>
    </StripMenu>
  );
}

function Drawer({ deck, file, open, close, search }: { deck: Deck; file: string; open: boolean; close: () => void; search: () => void }) {
  const { list, count, kinds, flip } = useMoments(deck);
  const flags = useFlags(deck, file);
  const wide = useSize("theatre.moments");
  return (
    <aside inert={!open} className={cx("absolute inset-y-0 left-0 z-30 flex flex-col bg-(--panel)/90 backdrop-blur-xl transition-transform duration-300 ease-out motion-reduce:transition-none", !open && "-translate-x-full")} style={{ width: wide.px ?? 380 }}>
      <Grip size={wide} edge="right" min={300} />
      <div className="flex items-center justify-between p-5 pb-3"><h2 className="text-[20px] font-semibold">Moments</h2><div className="flex gap-2"><Pill onClick={search} title="Ctrl K">Search</Pill><Pill onClick={close} title="M">Close</Pill></div></div>
      <KindSwitches count={count} kinds={kinds} flip={flip} className="flex flex-wrap gap-1.5 px-5 pb-3" button={(lit) => cx("flex items-center gap-1.5 rounded-full px-3 py-1 text-[13px]", lit ? "bg-white/20" : "bg-white/5 text-(--dim)")} />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {list.map((m) => <DrawerRow key={m.id} deck={deck} file={file} m={m} list={list} flags={flags(m)} done={close} />)}
      </div>
    </aside>
  );
}

function DrawerRow({ deck, file, m, list, flags, done }: { deck: Deck; file: string; m: Moment; list: Moment[]; flags: Flagged; done: () => void }) {
  const on = (deck.moment.early ?? deck.moment) === m;
  const picked = deck.merging.includes(m);
  const lit = on || picked;
  const ref = useInSight(on);
  return (
    <button ref={ref} title={ROW_HELP} {...rowActs(deck, file, m, list, done)} style={{ boxShadow: openLine(on, picked) }} className={cx("flex w-full select-none scroll-my-24 items-center gap-3 rounded-xl px-3 py-2.5 text-left", picked ? HIGHLIGHT : on ? "bg-white text-black" : "hover:bg-white/10")}>
      <span style={{ color: lit ? undefined : m.team === null ? undefined : TEAM_COLOUR[m.team] }}><KindMark kind={m.kind} size={14} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2"><b className="min-w-0 flex-1 truncate font-semibold">{deck.titleOf(m)}</b><Flags of={flags} plain={lit} size={14} /></span>
        <span className={cx("block truncate", picked ? "text-white/70" : on ? "text-black/60" : "text-(--dim)")} title={deck.lineOf(m)}>{clock(deck.match, m.from)}{deck.lineOf(m) && `, ${deck.lineOf(m)}`}</span>
        <span className="mt-1 flex text-[12px]"><People deck={deck} m={m} size={22} max={10} /></span>
      </span>
    </button>
  );
}
