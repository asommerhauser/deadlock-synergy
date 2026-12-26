import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { SPEEDS, useDeck, useFrame, type Deck } from "../deck";
import { screenOf } from "../lanes";
import { clockAt, tickAtClock } from "../../replay/site/game-state";
import { clock, itemsAt, statsAt, type Moment } from "../match";
import { RecordOne } from "../../app/RecordButton";
import { DeckMap, FogSwitch } from "../../map/DeckMap";
import { clipTime, cx, DeadBadge, dragAlong, Freezes, HoverTime, ItemTile, KindMark, Live, PauseMarks, Playhead, Portrait, seconds, stretchColour, TeamSwitch, TEAM_COLOUR, thousands, useInSight, Video } from "../parts";
import { CutIcons, dropIcon, GridIcon, Icon, InsetIcon, LoopIcon, MuteIcon, OverlayIcons, PlayButtons, ScreenButtons, SCREENS, WatchSpeed, type Skin } from "../controls";
import { HIGHLIGHT, openLine, rowActs, ROW_HELP } from "../merge";
import { Grip, useSize } from "../sizes";

// Look 3. For going over a match with a team: the match runs down the side, Hidden King's moments on the left of the
// line and Archmother's on the right. The map is as big as the video, and the cut reads as a list.

export const coachBoard = {
  name: "Coach's board",
  colours: ["#3fae86", "#de6a92", "#b3ad2c", "#9379de", "#d97a3a", "#4a9bd6", "#c465c2", "#77a83c", "#b08c4f", "#5b78d8", "#d2534b", "#7d8f98"],
  font: 'Bahnschrift, "Segoe UI", sans-serif',
  vars: { "--bg": "#15191b", "--panel": "#1d2225", "--line": "#3a4246", "--text": "#dde3e5", "--dim": "#929da2", "--accent": "#eef2f3", "--on-accent": "#15191b", colorScheme: "dark" } as CSSProperties,
};

const skin: Skin = {
  shape: "size-8 border border-(--line)",
  lit: "bg-(--accent) text-(--on-accent)",
  unlit: "enabled:hover:bg-white/10",
  glyph: "size-4",
  play: "size-10",
  step: "size-6 rounded-full border border-(--line)",
  list: "h-8 w-[68px] border border-(--line) px-1",
  pick: "h-8 w-28 border border-(--line) px-1",
};

export function CoachBoard({ deck, file, search, full }: { deck: Deck; file: string; search: () => void; full: () => void }) {
  useDeck(deck);
  const left = useSize("coach.left");
  const right = useSize("coach.right");
  const [zoom, setZoom] = useState(1.8);
  const m = deck.moment;
  return (
    <div className="grid h-full grid-rows-[minmax(0,1fr)] bg-(--bg) text-[14px] leading-5" style={{ gridTemplateColumns: `minmax(0,${left.px === null ? "clamp(300px,26vw,372px)" : `${left.px}px`}) minmax(${right.px === null ? 0 : 320}px,1fr) minmax(0,${right.px === null ? "1.15fr" : `${right.px}px`})` }}>
      <div className="relative min-h-0"><Spine deck={deck} file={file} search={search} /><Grip size={left} edge="right" min={260} max={0.4} /></div>
      <section className="flex min-h-0 flex-col border-x border-(--line)">
        <div className="flex items-end justify-between gap-3 px-5 pt-4 pb-2">
          <div className="min-w-0">
            <h1 className="text-[26px] leading-8 font-semibold text-balance">{deck.titleOf(m)}</h1>
            <p className="text-(--dim)">{clock(deck.match, m.from)} to {clock(deck.match, m.to)}{deck.lineOf(m) && `, ${deck.lineOf(m)}`}</p>
          </div>
          <span className="flex shrink-0 gap-1.5">
            <Btn onClick={() => setZoom(zoom === 1 ? 1.8 : 1)}>{zoom === 1 ? "Zoom in" : "Whole map"}</Btn>
            <Btn onClick={full} title="The map over the whole screen (F)">Full screen</Btn>
          </span>
        </div>
        <div role="group" aria-label="Fog of war" className="flex flex-wrap gap-1.5 px-5 pb-2 empty:hidden">
          <FogSwitch deck={deck} button={(label, on, pick, title) => <Btn on={on} onClick={pick} title={title}>{label}</Btn>} />
        </div>
        <div className="min-h-0 flex-1 px-2"><DeckMap deck={deck} zoom={zoom} /></div>
        <Cards deck={deck} />
      </section>
      <div className="relative min-h-0">
        <section className="flex h-full flex-col gap-4 overflow-y-auto bg-(--panel) p-5">
          <Screen deck={deck} file={file} />
          <Script deck={deck} />
          <Notes key={m.id} deck={deck} />
        </section>
        <Grip size={right} edge="left" min={320} max={0.6} />
      </div>
    </div>
  );
}

function Btn({ on, onClick, title, children }: { on?: boolean; onClick: () => void; title?: string; children: ReactNode }) {
  return <button onClick={onClick} title={title} aria-pressed={on} className={cx("border border-(--line) px-3 py-1 whitespace-nowrap", on ? "bg-(--accent) text-(--on-accent)" : "hover:bg-white/10")}>{children}</button>;
}

const PER_MINUTE = 58;
const ROW = 22;

function Spine({ deck, file, search }: { deck: Deck; file: string; search: () => void }) {
  const { match } = deck;
  const y = (tick: number) => ((tick - match.first) / match.tps / 60) * PER_MINUTE + 14;
  // A line of text each, pushed down when two on one side would touch.
  const rows = useMemo(() => {
    const free = [0, 0];
    return deck.moments.filter((m) => m.kind !== "kill").map((m) => {
      const side = m.team ?? 0;
      const top = Math.max(y(m.from) - ROW / 2, free[side]!);
      free[side] = top + ROW;
      return { m, side, top };
    });
  }, [deck.moments]);
  const list = rows.map((r) => r.m);
  const height = Math.max(y(match.last), ...rows.map((r) => r.top + ROW)) + 20;
  const minutes = Math.floor((clockAt(match, match.last) ?? 0) / 60 / 5);
  return (
    <nav className="flex h-full flex-col bg-(--panel)">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center border-b border-(--line) px-4 py-3">
        <b className="text-[17px] font-semibold" style={{ color: TEAM_COLOUR[0] }}>{deck.sides[0]}</b>
        <button onClick={search} className="border border-(--line) px-3 py-0.5 text-(--dim) hover:text-(--text)">Search, Ctrl K</button>
        <b className="text-right text-[17px] font-semibold" style={{ color: TEAM_COLOUR[1] }}>{deck.sides[1]}</b>
      </div>
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        <div className="relative" style={{ height }}>
          <div className="absolute inset-y-0 left-1/2 w-px bg-(--line)" />
          {Array.from({ length: minutes + 1 }, (_, i) => (
            <span key={i} className="absolute left-1/2 z-10 -translate-1/2 bg-(--panel) px-1 text-[12px] text-(--dim) tabular-nums" style={{ top: y(tickAtClock(match, i * 300)) }}>{i * 5}:00</span>
          ))}
          {match.deaths.map(([tick, slot], i) => (
            <span key={i} title={`${match.players[slot]!.hero} died`} className="absolute left-1/2 h-0.5 w-2" style={{ top: y(tick), background: TEAM_COLOUR[match.players[slot]!.team === 0 ? 1 : 0], marginLeft: match.players[slot]!.team === 0 ? 1 : -8 }} />
          ))}
          {rows.map((r) => <SpineRow key={r.m.id} deck={deck} file={file} list={list} {...r} />)}
          <Now deck={deck} y={y} />
        </div>
      </div>
    </nav>
  );
}

function SpineRow({ deck, file, m, list, side, top }: { deck: Deck; file: string; m: Moment; list: Moment[]; side: number; top: number }) {
  const on = (deck.moment.early ?? deck.moment) === m;
  const picked = deck.merging.includes(m);
  const ref = useInSight(on);
  return (
    <button ref={ref} title={`${clock(deck.match, m.from)} ${deck.titleOf(m)}${deck.lineOf(m) && `, ${deck.lineOf(m)}`}. ${ROW_HELP}`} {...rowActs(deck, file, m, list)}
      className={cx("absolute flex select-none scroll-my-24 w-[calc(50%-14px)] items-center gap-1.5 px-2 text-[13px] whitespace-nowrap", side ? "right-0" : "left-0 flex-row-reverse text-right", picked ? HIGHLIGHT : on ? "bg-(--accent) text-(--on-accent)" : "hover:bg-white/10")}
      style={{ top, height: ROW, boxShadow: openLine(on, picked) }}>
      <span style={{ color: on || picked ? undefined : m.team === null ? "var(--dim)" : TEAM_COLOUR[side] }}><KindMark kind={m.kind} size={11} /></span>
      <span className={cx("min-w-0 truncate", (m.kind === "fight" || m.kind === "multikill" || m.kind === "rift") && "font-semibold")}>{deck.clipOf(m)?.name || deck.say(m.title.replace(" lane", ""))}</span>
    </button>
  );
}

function Now({ deck, y }: { deck: Deck; y: (tick: number) => number }) {
  const [top, setTop] = useState(0);
  useFrame(deck, (t) => setTop(Math.round(y(t))));
  return <div className="pointer-events-none absolute left-1/2 z-20 size-2.5 -translate-1/2 rounded-full bg-[#d2382a]" style={{ top }} />;
}

function Cards({ deck }: { deck: Deck }) {
  const tall = useSize("coach.cards");
  return (
    <div className="relative shrink-0">
      <Grip size={tall} edge="top" min={80} />
      <div className={cx("grid grid-cols-2 content-start overflow-y-auto border-t border-(--line)", tall.px === null && "max-h-[34vh]")} style={{ height: tall.px ?? undefined }}>
        {deck.listed.map((i) => <Card key={deck.cast[i]!} deck={deck} slot={deck.cast[i]!} i={i} />)}
      </div>
    </div>
  );
}

function Card({ deck, slot, i }: { deck: Deck; slot: number; i: number }) {
  const p = deck.match.players[slot]!;
  const on = deck.isOn(i);
  const [held, setHeld] = useState<number[]>([]);
  useFrame(deck, (t) => {
    const now = itemsAt(p, t);
    setHeld((was) => (was.join() === now.join() ? was : now));
  });
  return (
    <button title="Shift+click for a split screen, Alt+click for picture in picture" onClick={(e) => deck.choose(i, e)} className={cx("flex select-none gap-2.5 border-(--line) p-3 text-left odd:border-r nth-[n+3]:border-t", on ? "bg-(--panel)" : "hover:bg-(--panel)/60")} style={{ boxShadow: on ? `inset 0 4px ${deck.colours[i]}` : undefined }}>
      <span className="relative shrink-0 self-start">
        <Portrait player={p} size={38} round={0} colour={deck.colours[i]} />
        <DeadBadge deck={deck} player={p} className="absolute bottom-0 left-1/2 -translate-x-1/2 rounded-none" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap justify-between gap-x-2"><b className="font-semibold whitespace-nowrap" style={{ color: TEAM_COLOUR[p.team] }}>{deck.ranked.indexOf(i) + 1}. {p.hero}</b>{!deck.inClip(i) && <span className="text-(--dim)">Not in the clip</span>}<Live deck={deck} className="text-(--dim)" text={(t) => { const s = statsAt(deck.match, p, t); return `${s.kills}/${s.deaths}/${s.assists}  ${thousands(s.souls)}`; }} /></span>
        <span className="mt-1.5 flex h-[42px] flex-wrap content-start gap-0.5 overflow-hidden">{held.map((id) => <ItemTile key={id} deck={deck} id={id} size={20} round={0} />)}</span>
      </span>
    </button>
  );
}

function Screen({ deck, file }: { deck: Deck; file: string }) {
  return (
    <div>
      <div className="relative aspect-video bg-black" onClick={(e) => deck.showsVideo && (deck.grid ? deck.choose(deck.viewAt(e, e.currentTarget), e) : deck.toggle())}>
        {deck.showsVideo ? <Video deck={deck} show="program" /> : <div className="absolute inset-0 grid place-content-center justify-items-center gap-3 text-center text-white"><p>{deck.noVideo}</p>{deck.canRecord && <RecordOne deck={deck} file={file} view={deck.cast.indexOf(deck.player.slot)} className="border border-white/60 px-3 py-1 enabled:hover:bg-white/15" />}</div>}
        <ScreenButtons deck={deck} style={{ ...coachBoard.vars, fontFamily: coachBoard.font }} />
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <PlayButtons deck={deck} skin={skin} />
        <MuteIcon deck={deck} skin={skin} />
        <LoopIcon deck={deck} skin={skin} />
        <OverlayIcons deck={deck} skin={skin} />
        <InsetIcon deck={deck} skin={skin} style={{ ...coachBoard.vars, fontFamily: coachBoard.font }} />
        <GridIcon deck={deck} skin={skin} />
        <WatchSpeed deck={deck} skin={skin} />
        <Live deck={deck} className="ml-auto text-[17px]" text={(_, n) => `${clipTime(n)}`} />
        <div className="flex w-full flex-wrap gap-1.5 empty:hidden"><TeamSwitch deck={deck} button={(label, on, pick) => <Btn on={on} onClick={pick}>{label}</Btn>} /></div>
      </div>
    </div>
  );
}

function Script({ deck }: { deck: Deck }) {
  const strip = useRef<HTMLDivElement>(null);
  return (
    <div>
      <div className="flex items-center gap-3">
      <div role="toolbar" aria-label="Cutting" className="flex gap-1.5"><CutIcons deck={deck} skin={skin} /></div>
      <div ref={strip} className="relative h-8 flex-1 cursor-ew-resize touch-none select-none" onPointerDown={(e) => dragAlong(e, (f) => deck.seekTo(f))}>
        {deck.edit.map((s, k) => <span key={k} className="absolute inset-y-1.5" style={{ left: `${deck.share(s.from) * 100}%`, width: `calc(${(deck.share(s.to) - deck.share(s.from)) * 100}% - 2px)`, background: !s.on ? "var(--line)" : stretchColour(deck, s), ...(s.on && s.empty && { boxShadow: "inset 0 0 0 1px var(--line)" }) }} />)}
        <PauseMarks deck={deck} />
        <Freezes deck={deck} of={strip} className="inset-y-1" />
        <HoverTime text={(at) => deck.clock(deck.under(at).frame)} />
        <Playhead deck={deck} of={() => deck.spot} className="inset-y-0 z-20 -ml-px w-0.5 bg-(--text)" />
      </div>
      </div>
      <ol className="mt-2.5 border-t border-(--line)">
        {deck.edit.map((s, k) => (
          <li key={k} className={cx("flex items-center gap-2 border-b border-(--line) py-1", deck.at === k && "bg-(--bg)", !s.on && "text-(--dim)")}>
            <button onClick={() => deck.seek(s.from)} className="flex flex-1 items-center gap-2 pl-2 text-left">
              <span className="w-24 tabular-nums">{seconds(s.from)} to {seconds(s.to)}</span>
              <span className="size-3" style={{ background: stretchColour(deck, s), ...(s.empty && { boxShadow: "inset 0 0 0 1px var(--dim)" }) }} />
              <span className={cx("font-semibold", !s.on && "line-through")}>{s.empty ? "Nobody picked" : deck.viewsOf(s).map((i) => deck.match.players[deck.cast[i]!]!.hero).join(" + ")}{deck.viewsOf(s).length > 1 && screenOf(s) && `, ${SCREENS[screenOf(s)!].name.toLowerCase()}`}</span>
              <span className="text-(--dim)">{[s.map && "map", ...(s.holds ?? []).map((h) => `${seconds(h.long)} freeze${h.map ? " with map" : ""}`)].filter(Boolean).join(", ")}</span>
            </button>
            <select aria-label="Speed" value={s.speed} onChange={(e) => deck.change(k, { speed: Number(e.target.value) })} className="border border-(--line) bg-(--panel) px-1 py-0.5">{SPEEDS.map((v) => <option key={v} value={v}>{v}x</option>)}</select>
            <Icon skin={skin} of={dropIcon(s.on)} name={s.on ? "Drop this stretch" : "Keep this stretch"} onClick={() => deck.change(k, { on: !s.on })} shape="mr-1 size-7" />
          </li>
        ))}
      </ol>
      <p className="mt-2.5 text-right text-(--dim)">Plays for {deck.runs.toFixed(1)}s</p>
    </div>
  );
}

function Notes({ deck }: { deck: Deck }) {
  return (
    <label className="flex min-h-28 flex-1 flex-col gap-1.5">
      <span className="font-semibold">Notes for the team</span>
      <textarea defaultValue={deck.work.note(deck.moment)} onChange={(e) => deck.work.setNote(deck.moment, e.target.value)} placeholder="What should have happened here?" className="flex-1 resize-none border border-(--line) bg-(--bg) p-3 outline-none placeholder:text-(--dim) focus:border-(--text)" />
    </label>
  );
}
