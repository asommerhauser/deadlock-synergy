import { useEffect, useRef, useState } from "react";
import { setFullscreen } from "../app/backend";
import { library, useLibrary } from "../app/library";
import { SPEEDS, useDeck, type Deck } from "../workspace/deck";
import { Build, Cast, Pill, theatre } from "../workspace/looks/Theatre";
import { clipTime, cx, Live } from "../workspace/parts";
import { NotReady, Picture, Scrub, useShowing, type Showing } from "./Stage";
import { clips, momentOf, useClips, type Slide } from "./store";

// A presentation on screen: one slide at a time, full screen, with everything a keyboard or a clicker needs to go
// through it. Nothing done here changes the clips.

export function Presenter() {
  useClips();
  useLibrary();
  const p = clips.presentation(clips.presenting?.id ?? "");
  const slides = p?.slides ?? [];
  const [at, setAt] = useState(clips.presenting?.at ?? 0);
  const [full, setFull] = useState(true);
  const [list, setList] = useState(false);
  const [notes, setNotes] = useState(false);
  const [onward, setOnward] = useState(false);
  const [close, setClose] = useState(true);
  const [rate, setRate] = useState(1);
  const [idle, setIdle] = useState(false);
  const timer = useRef(0);
  const slide = slides[at];
  const clip = slide?.clip ? clips.find(slide.clip) : undefined;
  const go = (to: number) => {
    if (slides[to]) setAt(to);
  };
  const latest = useRef({ onward, at, go, rate });
  latest.current = { onward, at, go, rate };
  // Two slides in a row can be of one clip, so it is the slide that is opened.
  const { on, error } = useShowing(clip, (deck) => {
    deck.colours = theatre.colours;
    deck.font = theatre.font;
    deck.loop = false;
    deck.rate = latest.current.rate;
    deck.onEnd = () => latest.current.onward && latest.current.go(latest.current.at + 1);
  }, true, slide?.id);
  const showing = on && clip && on.clip.key === clip.key ? on : null;
  const deck = showing?.deck;

  // The next slide's game is opened ahead, so going on doesn't wait.
  const next = slides[at + 1]?.clip;
  const nextFile = next ? clips.find(next)?.file : undefined;
  useEffect(() => {
    if (showing && nextFile && library.ready(nextFile)) void library.game(nextFile).catch(() => undefined);
  }, [showing, nextFile]);

  useEffect(() => void setFullscreen(full).catch(() => undefined), [full]);
  useEffect(() => () => void setFullscreen(false).catch(() => undefined), []);
  useEffect(() => {
    if (deck) deck.rate = rate;
  }, [deck, rate]);

  const leave = () => {
    clips.presenting = null;
    library.show("clips");
  };
  const restart = () => {
    if (!deck) return;
    deck.seek(deck.edit.find((s) => s.on)?.from ?? 0);
    if (!deck.playing) deck.toggle();
  };
  const faster = (by: number) => setRate((r) => SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, SPEEDS.indexOf(r) + by))]!);
  const wake = () => {
    setIdle(false);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setIdle(true), 2500);
  };
  useEffect(() => {
    wake();
    return () => clearTimeout(timer.current);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      const does: Record<string, () => void> = {
        arrowright: () => go(at + 1), pagedown: () => go(at + 1), enter: () => go(at + 1),
        arrowleft: () => go(at - 1), pageup: () => go(at - 1), backspace: () => go(at - 1),
        home: () => go(0), end: () => go(slides.length - 1),
        " ": () => (deck ? !e.repeat && deck.toggle() : go(at + 1)),
        ",": () => deck?.nudge(-6), ".": () => deck?.nudge(6),
        r: restart, j: () => faster(-1), l: () => faster(1),
        m: () => setList((v) => !v), n: () => setNotes((v) => !v), z: () => setClose((v) => !v), f: () => setFull((v) => !v),
        escape: () => (list ? setList(false) : leave()),
      };
      const act = does[k] ?? (/^[1-9]$/.test(k) ? () => deck?.pick(Number(k) - 1) : null);
      if (!act) return;
      e.preventDefault();
      act();
    };
    // A clicked button would otherwise keep the space bar and Enter for itself.
    const click = (e: MouseEvent) => e.detail > 0 && (document.activeElement as HTMLElement | null)?.closest("button")?.blur();
    addEventListener("keydown", key);
    addEventListener("click", click);
    return () => {
      removeEventListener("keydown", key);
      removeEventListener("click", click);
    };
  });

  if (!p || !slide) return <div className="grid h-screen place-content-center gap-4 bg-black text-center text-white" style={theatre.vars}><p>There is nothing to present.</p><Pill onClick={leave}>Back</Pill></div>;
  const away = idle && !list;
  const fade = cx("transition-opacity duration-300 motion-reduce:transition-none", away && "opacity-0");
  const said = notes && clip ? slide.notes || noteOf(showing) : "";
  return (
    <div className={cx("relative h-screen overflow-hidden bg-black text-[14px] text-white", away && "cursor-none")} style={{ ...theatre.vars, fontFamily: theatre.font }} onPointerMove={wake} onPointerDown={wake}>
      {!clip && <TextSlide slide={slide} />}
      {clip && (
        <div className="absolute inset-0" onClick={() => (list ? setList(false) : deck?.toggle())}>
          {deck && !error ? <Picture deck={deck} zoom={close ? 1.6 : 1} buttons={false} /> : <NotReady clip={clip} error={error} />}
        </div>
      )}
      {clip && (
        <header className="pointer-events-none absolute inset-x-0 top-0 bg-linear-to-b from-black/85 to-transparent px-8 pt-6 pb-20">
          <h1 className="max-w-[60vw] text-[34px] leading-10 font-semibold text-balance">{slide.title || clips.titleOf(clip)}</h1>
          <p className="mt-1 text-[17px] text-(--dim)">{clips.gameName(clip.file)}, {deck ? <Live deck={deck} text={() => deck.clock()} /> : clip.at}</p>
          {said && <p className="mt-4 max-w-xl rounded-lg bg-black/70 px-4 py-3 text-[17px] leading-6 whitespace-pre-wrap">{said}</p>}
        </header>
      )}

      <footer className={cx("absolute inset-x-0 bottom-0 bg-linear-to-t from-black via-black/75 to-transparent px-6 pt-24 pb-5", fade, "pointer-events-none")}>
        <div inert={away} className={away ? "" : "pointer-events-auto"}>
          {deck && <div className="mb-3 flex items-end gap-5"><Cast deck={deck} /><Items deck={deck} /></div>}
          {deck && <Scrub deck={deck} className="mb-3 h-8" />}
          <div className="flex flex-wrap items-center gap-2">
            <Pill onClick={() => go(at - 1)} title="Previous slide (Left)">Back</Pill>
            <button onClick={() => setList(!list)} title="All slides (M)" className="w-24 rounded-full bg-white/15 py-2 font-semibold tabular-nums hover:bg-white/25">{at + 1} of {slides.length}</button>
            <Pill onClick={() => go(at + 1)} title="Next slide (Right)">Next</Pill>
            {deck && <PlayControls deck={deck} restart={restart} rate={rate} faster={faster} />}
            <span className="ml-auto flex flex-wrap gap-2">
              <Pill on={onward} onClick={() => setOnward(!onward)} title="Go to the next slide when a clip ends">Play on</Pill>
              {clip && <Pill on={!close} onClick={() => setClose(!close)} title="Z">Whole map</Pill>}
              {clip && <Pill on={notes} onClick={() => setNotes(!notes)} title="N">Notes</Pill>}
              <Pill on={full} onClick={() => setFull(!full)} title="F">Full screen</Pill>
              <Pill onClick={leave} title="Esc">End</Pill>
            </span>
          </div>
        </div>
      </footer>

      <aside inert={!list} className={cx("absolute inset-y-0 left-0 z-30 flex w-[380px] flex-col bg-(--panel)/90 backdrop-blur-xl transition-transform duration-300 ease-out motion-reduce:transition-none", !list && "-translate-x-full")}>
        <div className="flex items-center justify-between gap-3 p-5 pb-3"><h2 className="truncate text-[20px] font-semibold">{p.name}</h2><Pill onClick={() => setList(false)} title="M">Close</Pill></div>
        <ol className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {slides.map((s, i) => {
            const f = s.clip ? clips.find(s.clip) : undefined;
            return (
              <li key={s.id}>
                <button aria-current={i === at} ref={(el) => { if (list && i === at) el?.scrollIntoView({ block: "nearest" }); }} onClick={() => { go(i); setList(false); }} className={cx("flex w-full gap-3 rounded-xl px-3 py-2 text-left", i === at ? "bg-white text-black" : "hover:bg-white/10")}>
                  <span className="w-6 text-right tabular-nums opacity-60">{i + 1}</span>
                  <span className="min-w-0 flex-1"><b className="block truncate font-semibold">{s.title || (f ? clips.titleOf(f) : "Text")}</b>{f && <span className="block truncate opacity-60">{clips.gameName(f.file)}, {f.at}</span>}</span>
                </button>
              </li>
            );
          })}
        </ol>
      </aside>
    </div>
  );
}

const noteOf = (on: Showing | null) => (on ? (on.open.deck?.work.note(momentOf(on.open.match, on.clip)) ?? "") : "");

function TextSlide({ slide }: { slide: Slide }) {
  return (
    <div className="absolute inset-0 grid place-content-center gap-6 px-[12vw] pb-24">
      <h1 className="text-[min(7vw,84px)] leading-[1.08] font-semibold text-balance">{slide.title}</h1>
      {slide.notes && <p className="max-w-4xl text-[26px] leading-9 whitespace-pre-wrap text-(--dim)">{slide.notes}</p>}
    </div>
  );
}

function Items({ deck }: { deck: Deck }) {
  useDeck(deck);
  return <Build deck={deck} />;
}

function PlayControls({ deck, restart, rate, faster }: { deck: Deck; restart: () => void; rate: number; faster: (by: number) => void }) {
  useDeck(deck);
  return (
    <>
      <span className="mx-2 h-6 w-px bg-white/25" />
      <Pill on onClick={() => deck.toggle()} title="Space">{deck.playing ? "Pause" : "Play"}</Pill>
      <Pill onClick={restart} title="R">Start again</Pill>
      <span className="flex items-center rounded-full bg-white/15 font-semibold">
        <button aria-label="Slower" title="Slower (J)" onClick={() => faster(-1)} className="rounded-full px-3.5 py-2 hover:bg-white/25">−</button>
        <span className="w-10 text-center tabular-nums">{rate}x</span>
        <button aria-label="Faster" title="Faster (L)" onClick={() => faster(1)} className="rounded-full px-3.5 py-2 hover:bg-white/25">+</button>
      </span>
      <Live deck={deck} text={(_, n) => `${clipTime(n).slice(0, -3)} / ${clipTime(deck.length).slice(0, -3)}`} className="ml-2 text-(--dim)" />
    </>
  );
}
