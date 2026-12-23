import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Bar, BarButton, PlayDemo } from "../app/Bar";
import { MapWindow } from "../map/MapWindow";
import { Deck, useDeck } from "./deck";
import { CoachBoard, coachBoard } from "./looks/CoachBoard";
import { CuttingRoom, cuttingRoom } from "./looks/CuttingRoom";
import { Theatre, theatre } from "./looks/Theatre";
import { clock } from "./match";
import { foundOf } from "../clips/store";
import { AddMenu } from "../clips/ui";
import { cx, findMoments, KindMark, TEAM_COLOUR } from "./parts";

// Three looks for the workspace, chosen in the app's bar until one is picked for good.

const LOOKS = [{ ...cuttingRoom, View: CuttingRoom }, { ...theatre, View: Theatre }, { ...coachBoard, View: CoachBoard }];
const first = () => {
  const n = Number(new URLSearchParams(location.search).get("look") ?? localStorage.getItem("look") ?? 1);
  return n >= 1 && n <= LOOKS.length ? n - 1 : 0;
};

export function Workspace({ deck, file, bar }: { deck: Deck; file: string; bar: ReactNode }) {
  useDeck(deck);
  const [look, setLook] = useState(first);
  const [search, setSearch] = useState(false);
  /** The map window in place of the look. */
  const [map, setMap] = useState(false);
  const { View, vars, colours, font } = LOOKS[look]!;
  // Read while drawing, so set before the look mounts.
  deck.colours = colours;
  deck.font = font;
  useEffect(() => deck.start(), [deck]);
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
      if (search || map || el.closest("input, textarea, select, [role=dialog]")) return;
      if (e.ctrlKey) {
        if (k === "z") e.shiftKey ? deck.redo() : deck.undo();
        else if (k === "y") deck.redo();
        return;
      }
      if (e.altKey || e.metaKey) return;
      const does: Record<string, () => void> = {
        " ": () => !e.repeat && deck.toggle(),
        arrowleft: () => deck.nudge(e.shiftKey ? -10 : -1),
        arrowright: () => deck.nudge(e.shiftKey ? 10 : 1),
        arrowup: () => deck.neighbour(-1),
        arrowdown: () => deck.neighbour(1),
        s: () => deck.split(),
        x: () => deck.change(deck.at, { on: !deck.stretch.on }),
        g: () => deck.setGrid(!deck.grid),
        i: () => deck.trim("start"),
        o: () => deck.trim("end"),
        j: () => deck.faster(-1),
        l: () => deck.faster(1),
        k: () => deck.toggle(),
      };
      const act = does[k] ?? (/^[1-9]$/.test(k) ? () => deck.pick(Number(k) - 1) : null);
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
  }, [deck, search, map]);

  return (
    <div className="flex h-screen flex-col overflow-hidden" style={{ ...vars, fontFamily: font, color: "var(--text)", background: "var(--bg)" }}>
      <Bar>
        {bar}
        <span className="mx-2 h-4 w-px bg-white/20" />
        {LOOKS.map((l, i) => <BarButton key={l.name} on={!map && look === i} onClick={() => { setLook(i); setMap(false); }}>{l.name}</BarButton>)}
        <BarButton on={map} onClick={() => { if (deck.playing) deck.toggle(); setMap(true); }} title="The whole match on the map, as in the scrim manager">Map</BarButton>
        <span className="ml-auto flex items-center gap-3">
          {deck.error}
          <AddMenu list={[foundOf(deck.match, file, deck.moment)]} title="Put this moment in a folder or a presentation" className="rounded bg-white/15 px-2.5 py-1 whitespace-nowrap hover:bg-white/25">Add clip to</AddMenu>
          <PlayDemo file={file} />
        </span>
      </Bar>
      <main className="min-h-0 flex-1">{map ? <MapWindow deck={deck} file={file} /> : <View deck={deck} search={() => setSearch(true)} />}</main>
      {search && <Search deck={deck} close={() => setSearch(false)} />}
    </div>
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
            <span className="flex-1 truncate">{m.title}</span>
            <span className="opacity-70">{m.note}</span>
          </button>
        ))}
        {!list.length && <p className="px-4 py-3 text-(--dim)">Nothing matches "{words}".</p>}
      </div>
    </dialog>
  );
}
