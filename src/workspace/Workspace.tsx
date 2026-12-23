import { useEffect, useMemo, useRef, useState } from "react";
import { Deck, useDeck } from "./deck";
import { CoachBoard, coachBoard } from "./looks/CoachBoard";
import { CuttingRoom, cuttingRoom } from "./looks/CuttingRoom";
import { Theatre, theatre } from "./looks/Theatre";
import { clock, type Match } from "./match";
import { cx, findMoments, KindMark, TEAM_COLOUR } from "./parts";

// Three looks for the workspace over one real match and four placeholder recordings. The bar at the top is part of
// the mockup, not of any look.

const LOOKS = [{ ...cuttingRoom, View: CuttingRoom }, { ...theatre, View: Theatre }, { ...coachBoard, View: CoachBoard }];
const first = () => {
  const n = Number(new URLSearchParams(location.search).get("look") ?? localStorage.getItem("look") ?? 1);
  return n >= 1 && n <= LOOKS.length ? n - 1 : 0;
};

let made: Promise<Deck> | null = null;
const makeDeck = () =>
  (made ??= fetch("/mock/match.json").then(async (r) => {
    if (!r.ok || !r.headers.get("content-type")?.includes("json")) throw new Error("No mock match. Run: node scripts/make-mock.mjs");
    const match = (await r.json()) as Match;
    const deck = new Deck(match);
    if (import.meta.env.DEV) Object.assign(window, { deck });
    // Fetched ahead, so a purchase or a switch of player shows its pictures at once.
    for (const url of [...Object.values(match.items).map((i) => i.image), ...match.players.map((p) => p.portrait)]) new Image().src = url;
    void deck.load([1, 2, 3, 4].map((i) => `/test-media/view${i}.mp4`));
    return deck;
  }));

export function Workspace() {
  const [deck, setDeck] = useState<Deck | null>(null);
  const [error, setError] = useState("");
  useEffect(() => void makeDeck().then(setDeck, (e: unknown) => setError(String(e))), []);
  if (!deck) return <p className="p-6">{error || "Loading the match"}</p>;
  return <Ready deck={deck} />;
}

function Ready({ deck }: { deck: Deck }) {
  useDeck(deck);
  const [look, setLook] = useState(first);
  const [search, setSearch] = useState(false);
  const { View, vars, colours, font } = LOOKS[look]!;
  // Read while drawing, so set before the look mounts.
  deck.colours = colours;
  deck.font = font;
  useEffect(() => {
    localStorage.setItem("look", String(look + 1));
    deck.changed();
  }, [look]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (e.ctrlKey && k === "k") {
        e.preventDefault();
        return setSearch((v) => !v);
      }
      const el = e.target as HTMLElement;
      if (search || el.closest("input, textarea, select")) return;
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
        r: () => deck.record(),
      };
      const act = does[k] ?? (/^[1-4]$/.test(k) ? () => deck.pick(Number(k) - 1) : null);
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
  }, [deck, search]);

  return (
    <div className="flex h-screen flex-col overflow-hidden" style={{ ...vars, fontFamily: font, color: "var(--text)", background: "var(--bg)" }}>
      <div className="flex h-8 shrink-0 items-center gap-1 bg-[#000] px-2 text-[12px] text-white/70" style={{ fontFamily: '"Segoe UI", sans-serif' }}>
        {LOOKS.map((l, i) => <button key={l.name} aria-pressed={look === i} onClick={() => setLook(i)} className={cx("rounded px-2.5 py-1", look === i ? "bg-white text-black" : "hover:bg-white/15")}>{l.name}</button>)}
        <span className="ml-auto">{deck.error ?? "Mockup: the match is real, the videos are stand-ins and recording is pretend"}</span>
      </div>
      <main className="min-h-0 flex-1"><View deck={deck} search={() => setSearch(true)} /></main>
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
      <input autoFocus value={words} placeholder="Try: calico gank, sapphire fight, walker" className="w-full border-b border-(--line) bg-transparent px-4 py-3 text-[16px] outline-none placeholder:text-(--dim)"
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
