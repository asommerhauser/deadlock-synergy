import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Bar, BarButton, PlayDemo } from "../app/Bar";
import { MatchCover } from "../app/Cover";
import { ExtendButton, RecordButton } from "../app/RecordButton";
import { keepEarly, useRecording, useViews } from "../app/recording";
import { FullMap } from "../map/FullMap";
import { MapWindow } from "../map/MapWindow";
import { mute } from "../player/sound";
import { Deck, useDeck } from "./deck";
import { CoachBoard, coachBoard } from "./looks/CoachBoard";
import { CuttingRoom, cuttingRoom } from "./looks/CuttingRoom";
import { Theatre, theatre } from "./looks/Theatre";
import { clock, type Moment } from "./match";
import { clips, foundOf, keyOf, useClips } from "../clips/store";
import { Popover } from "radix-ui";
import { AddMenu, ClipMenu, LOOK, Removed } from "../clips/ui";
import { discard } from "./merge";
import { overlay } from "./overlay";
import { cx, findMoments, KindMark, TEAM_COLOUR } from "./parts";

// Three looks for the workspace, chosen in the app's bar until one is picked for good.

const LOOKS = [{ ...cuttingRoom, View: CuttingRoom }, { ...theatre, View: Theatre }, { ...coachBoard, View: CoachBoard }];
const first = () => {
  const n = Number(new URLSearchParams(location.search).get("look") ?? localStorage.getItem("look") ?? 1);
  return n >= 1 && n <= LOOKS.length ? n - 1 : 0;
};

export function Workspace({ deck, file, bar }: { deck: Deck; file: string; bar: ReactNode }) {
  useDeck(deck);
  useClips();
  const [look, setLook] = useState(first);
  const [search, setSearch] = useState(false);
  /** The map window in place of the look. */
  const [map, setMap] = useState(false);
  /** The moment's map over the whole screen. */
  const [full, setFull] = useState(false);
  const busy = useRecording().text !== null;
  const { View, vars, colours, font } = LOOKS[look]!;
  // Read while drawing, so set before the look mounts.
  deck.colours = colours;
  deck.font = font;
  deck.dress(clips.sidesOf(file), clips.logosOf(file), clips.data.names, clips.eventOf(file), clips.eventLogo(file));
  const { discarded } = clips.data;
  deck.hidden = useMemo(() => (m: Moment) => !!discarded[keyOf(file, m)], [discarded, file]);
  const { clips: saved } = clips.data;
  deck.clipOf = useMemo(() => (m: Moment) => saved[keyOf(file, m)], [saved, file]);
  useEffect(() => deck.start(), [deck]);
  // One that was cut is a clip from then on, recorded or not. One whose window was dragged is once it is updated or recorded.
  useEffect(() => {
    deck.onCut = () => deck.isCut && !deck.moment.early && clips.keepChanged(foundOf(deck.match, file, deck.moment));
    return () => void (deck.onCut = null);
  }, [deck, file]);
  useViews(deck, file);
  useEffect(() => {
    localStorage.setItem("look", String(look + 1));
    deck.changed();
  }, [look, deck]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (e.ctrlKey && k === "k") {
        e.preventDefault();
        return setSearch((v) => !v);
      }
      const el = e.target as HTMLElement;
      // The map has keys of its own.
      if (search || map || el.closest("input, textarea, select, [role=dialog], [role=menu]")) return;
      if (e.ctrlKey) {
        if (k === "z") e.shiftKey ? deck.redo() : deck.undo();
        else if (k === "y") deck.redo();
        return;
      }
      // Held for the small window. Windows would open the window's menu, which takes the next key.
      if (e.key === "Alt") return e.preventDefault();
      const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
      if (e.altKey && digit) {
        e.preventDefault();
        if (!e.repeat) deck.altPick(deck.ranked[Number(digit) - 1], e.shiftKey);
        return;
      }
      // As without Alt, for the small window alone.
      const small: Record<string, () => void> = { c: () => (e.shiftKey ? deck.joinInset() : deck.splitInset()), s: () => deck.splitInset(), delete: () => deck.clearInset(), backspace: () => deck.clearInset() };
      if (e.altKey && small[k]) {
        e.preventDefault();
        if (!e.repeat) small[k]();
        return;
      }
      if (e.altKey || e.metaKey) return;
      const does: Record<string, () => void> = {
        " ": () => !e.repeat && deck.toggle(),
        arrowleft: () => deck.nudge(e.shiftKey ? -10 : -1),
        arrowright: () => deck.nudge(e.shiftKey ? 10 : 1),
        arrowup: () => deck.neighbour(-1),
        arrowdown: () => deck.neighbour(1),
        c: () => !e.repeat && (e.shiftKey ? deck.joinHere() : deck.split()),
        s: () => !e.repeat && deck.split(),
        d: () => !e.repeat && deck.slowHere(),
        e: () => !e.repeat && deck.freeze(),
        x: () => !e.repeat && deck.drop(),
        delete: () => !e.repeat && deck.clear(),
        backspace: () => !e.repeat && deck.clear(),
        g: () => deck.setGrid(!deck.grid),
        p: () => !e.repeat && deck.fullHere(deck.insets[0] ?? deck.on[0]),
        i: () => deck.trim("start"),
        o: () => deck.trim("end"),
        j: () => deck.faster(-1),
        l: () => deck.faster(1),
        k: () => deck.toggle(),
        h: () => !e.repeat && deck.slower(),
        // As in Deadlock's replays.
        "[": () => deck.setRate(deck.nextRate(-1) ?? deck.rate),
        "]": () => deck.setRate(deck.nextRate(1) ?? deck.rate),
        m: () => !e.repeat && mute.flip(),
        t: () => !e.repeat && overlay.flip("bar"),
        w: () => !e.repeat && overlay.flip("mark"),
        b: () => !e.repeat && (e.shiftKey ? deck.flipMap() : overlay.flip("map")),
        v: () => deck.setSight(deck.sight === "all" ? "player" : "all"),
        f: () => !e.repeat && setFull(!full),
        escape: () => (full ? setFull(false) : deck.merging.length ? deck.stopMerging() : deck.moment.framed ? deck.resetWindow() : deck.select(null)),
      };
      // Shift makes another character of a number.
      const act = does[k] ?? (e.shiftKey && digit ? () => !e.repeat && deck.beside(deck.ranked[Number(digit) - 1]) : null) ?? (/^[1-9]$/.test(k) ? () => deck.pick(deck.ranked[Number(k) - 1]) : null);
      if (!act) return;
      e.preventDefault();
      act();
    };
    // A clicked button would otherwise keep the space bar for itself.
    const click = (e: MouseEvent) => e.detail > 0 && (document.activeElement as HTMLElement | null)?.closest("button")?.blur();
    addEventListener("keydown", key);
    addEventListener("click", click);
    return () => {
      removeEventListener("keydown", key);
      removeEventListener("click", click);
    };
  }, [deck, search, map, full]);

  return (
    <div className="flex h-screen flex-col overflow-hidden" style={{ ...vars, fontFamily: font, color: "var(--text)", background: "var(--bg)" }}>
      <Bar>
        {bar}
        <span className="mx-2 h-4 w-px bg-white/20" />
        {LOOKS.map((l, i) => <BarButton key={l.name} on={!map && look === i} onClick={() => { setLook(i); setMap(false); }}>{l.name}</BarButton>)}
        <BarButton on={map} onClick={() => { if (deck.playing) deck.toggle(); setMap(true); }} title="Watch the whole match on the map, and make clips of any part of it">Map</BarButton>
        <span className="ml-auto flex items-center gap-3">
          {deck.error}
          {/* These are of the moment that is open, which isn't what the map is on. */}
          {!map && !deck.moment.early && <ExtendButton deck={deck} file={file} />}
          {(!map || busy) && <RecordButton deck={deck} file={file} />}
          {!map && <SaveButton deck={deck} file={file} />}
          {!map && !deck.moment.early && <AddMenu list={[foundOf(deck.match, file, deck.moment)]} title="Put this moment in a folder or a presentation" className="rounded bg-white/15 px-2.5 py-1 whitespace-nowrap hover:bg-white/25">Add to</AddMenu>}
          {!map && <DiscardButton deck={deck} file={file} />}
          <Discarded deck={deck} file={file} />
          <PlayDemo file={file} className="max-[1500px]:[&_code]:max-w-20 max-[1500px]:[&_code]:truncate" />
        </span>
      </Bar>
      <main className="min-h-0 flex-1">{map ? <MapWindow deck={deck} file={file} close={() => setMap(false)} /> : <View deck={deck} file={file} search={() => setSearch(true)} full={() => setFull(true)} />}</main>
      {full && <FullMap deck={deck} close={() => setFull(false)} />}
      <Removed />
      <ClipMenu />
      <MatchCover deck={deck} file={file} />
      {search && <Search deck={deck} close={() => setSearch(false)} />}
    </div>
  );
}

/** Keeps the moment as a clip. Nothing else a game has goes to the Clips screen. */
function SaveButton({ deck, file }: { deck: Deck; file: string }) {
  const f = foundOf(deck.match, file, deck.moment);
  if (deck.moment.early) return <button onClick={() => keepEarly(deck, file)} title="Give this clip the times of the window. For another clip beside it, right-click the strip of the match." className="rounded bg-white px-2.5 py-1 font-semibold whitespace-nowrap text-black hover:bg-white/85">Update clip</button>;
  if (clips.saved(f.key)) return <span title="It's on the Clips screen" className="px-2.5 py-1 font-semibold whitespace-nowrap text-[#62c7a0]">Saved</span>;
  return <button onClick={() => clips.keep(f)} title="Keep this moment on the Clips screen" className="rounded bg-white px-2.5 py-1 font-semibold whitespace-nowrap text-black hover:bg-white/85">Save clip</button>;
}

/** Takes the moment out of every list, and goes to the next one. */
function DiscardButton({ deck, file }: { deck: Deck; file: string }) {
  const { moment } = deck;
  const m = moment.early ?? moment;
  const f = foundOf(deck.match, file, m);
  const look = "rounded bg-white/15 px-2.5 py-1 whitespace-nowrap enabled:hover:bg-white/25 disabled:opacity-40";
  const recording = useRecording().isOn(file, m);
  if (clips.isDiscarded(f.key)) return <button onClick={() => clips.restore(f.key)} title="Put it back in the list of moments" className={look}>Bring back</button>;
  return <button disabled={recording} onClick={() => discard(deck, file, [m])} title={recording ? "It is being recorded" : "Take it out of the list, and off the Clips screen, folders and presentations. Its cuts and recordings are kept, and it can be brought back."} className={look}>Delete</button>;
}

/** The match's moments that were discarded, to bring back. */
function Discarded({ deck, file }: { deck: Deck; file: string }) {
  const list = Object.values(clips.data.discarded).filter((c) => c.file === file).sort((a, b) => a.from - b.from);
  if (!list.length) return null;
  return (
    <Popover.Root>
      <Popover.Trigger asChild><button title="Clips you deleted in this match, to bring back" className="rounded px-1.5 py-1 whitespace-nowrap text-white/65 hover:bg-white/15 hover:text-white">{list.length} deleted</button></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} collisionPadding={8} style={LOOK} className="z-50 flex max-h-(--radix-popover-content-available-height) w-80 flex-col overflow-y-auto rounded-md border border-(--line) bg-(--panel) p-1.5 text-[13px] leading-5 text-(--text) shadow-2xl outline-none">
          {list.map((c) => (
            <div key={c.key} className="flex items-center gap-2 rounded-[3px] py-1 pr-1 pl-2 hover:bg-white/5">
              <span className="w-9 shrink-0 text-(--dim) tabular-nums">{c.at}</span>
              <span className="min-w-0 flex-1 truncate">{c.name || deck.say(c.title)}</span>
              <button onClick={() => clips.restore(c.key)} className="rounded-[3px] bg-white/10 px-2 font-semibold whitespace-nowrap hover:bg-white/20">Bring back</button>
            </div>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Search({ deck, close }: { deck: Deck; close: () => void }) {
  const [words, setWords] = useState("");
  const [at, setAt] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useMemo(() => findMoments(deck, words).slice(0, 50), [deck, words]);
  useEffect(() => dialog.current?.showModal(), []);
  const open = (i: number) => {
    if (list[i]) deck.open(list[i]);
    close();
  };
  return (
    <dialog ref={dialog} onClose={close} onClick={(e) => e.target === e.currentTarget && close()} className="mx-auto mt-[14vh] w-[560px] overflow-hidden rounded-md border border-(--line) bg-(--panel) p-0 text-[14px] text-(--text) shadow-2xl backdrop:bg-black/50">
      <input autoFocus value={words} placeholder="Try: haze triple, rift, archmother buff, walker" className="w-full border-b border-(--line) bg-transparent px-4 py-3 text-[16px] outline-none placeholder:text-(--dim)"
        onChange={(e) => { setWords(e.target.value); setAt(0); }}
        onKeyDown={(e) => {
          if (e.key === "Enter") open(at);
          else if (e.key === "ArrowDown") setAt(Math.min(list.length - 1, at + 1));
          else if (e.key === "ArrowUp") setAt(Math.max(0, at - 1));
          else return;
          e.preventDefault();
        }} />
      <div className="max-h-[46vh] overflow-y-auto py-1">
        {list.map((m, i) => (
          <button key={m.id} ref={(el) => { if (i === at) el?.scrollIntoView({ block: "nearest" }); }} onClick={() => open(i)} className={cx("flex w-full items-center gap-3 px-4 py-1.5 text-left", i === at ? "bg-(--accent) text-(--on-accent)" : "hover:bg-(--line)/40")}>
            <span className="w-10 tabular-nums opacity-70">{clock(deck.match, m.from)}</span>
            <span style={{ color: m.team === null ? undefined : TEAM_COLOUR[m.team] }}><KindMark kind={m.kind} /></span>
            <span className="flex-1 truncate">{deck.titleOf(m)}</span>
            <span className="opacity-70">{deck.lineOf(m)}</span>
          </button>
        ))}
        {!list.length && <p className="px-4 py-3 text-(--dim)">Nothing matches "{words}".</p>}
      </div>
    </dialog>
  );
}
