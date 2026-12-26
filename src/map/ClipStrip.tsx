import { tickAtClock } from "@dsm/shared";
import { Check, Pause, Play, Scissors, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { clips, foundOf, useClips } from "../clips/store";
import type { Deck } from "../workspace/deck";
import { LONGEST, MADE, secondsIn, type Moment } from "../workspace/match";
import { HighlightMarks, HighlightsMenu } from "./Highlights";
import { endAt, partIn, rangeAt, startAt, type Range } from "./range";
import { Button } from "./site/app/components/ui/button";
import { Input } from "./site/app/components/ui/input";
import type { Playback } from "./site/app/map/MapViewer";
import { Kbd, LABEL } from "./site/app/map/menu";
import { clockOf, clockText, type MapState } from "./site/app/map/state";
import { TEAMS } from "./site/app/stats/format";
import { HeroIcon, useHeroes } from "./site/app/stats/heroes";
import { cn } from "./site/lib/utils";

// Under the map: the match's highlights, and making a clip of any part of the match while watching it here.

/** A press on a control leaves the keyboard where it was: Space stays play / pause. */
const keepKeys = { onMouseDown: (e: { preventDefault(): void }) => e.preventDefault() };
const NAME = "Clip from the map";

export function ClipStrip({ deck, file, state, play, range, setRange, onShow, close }: {
  deck: Deck;
  file: string;
  state: MapState;
  play: Playback;
  /** The clip being made. */
  range: Range | null;
  setRange: (r: Range | null) => void;
  onShow: (m: Moment) => void;
  /** Back to the look the workspace has. */
  close: () => void;
}) {
  useClips();
  const heroes = useHeroes();
  const { match } = deck;
  /** Null until someone is ticked: those who had a part in it. */
  const [picked, setPicked] = useState<number[] | null>(null);
  const [title, setTitle] = useState("");
  /** The clip saved last, until another is begun. */
  const [saved, setSaved] = useState<Moment | null>(null);
  /** The clip is being played through, to see what is in it. */
  const [trying, setTrying] = useState(false);
  const found = useMemo(() => (range ? partIn(match, state, range) : []), [match, state, range]);
  const people = picked ?? found;

  const begin = () => {
    setPicked(null);
    setTitle("");
    setSaved(null);
    setRange(rangeAt(match, play.tick.current));
  };
  const cancel = () => {
    setTrying(false);
    setRange(null);
  };
  const start = () => range && setRange(startAt(match, range, play.tick.current));
  const end = () => range && setRange(endAt(match, range, play.tick.current));
  const save = (open: boolean) => {
    if (!range || !people.length) return;
    const m = deck.add({ kind: MADE, kinds: [MADE], multikills: [], title: title.trim() || NAME, team: null, size: 0, from: range.from, to: range.to, people: [...people] });
    clips.keep(foundOf(match, file, m));
    if (play.playing) play.toggle();
    cancel();
    if (open) {
      deck.open(m);
      close();
    } else setSaved(m);
  };
  const tryIt = () => {
    if (!range) return;
    if (trying) {
      play.toggle();
      return setTrying(false);
    }
    play.seek(range.from);
    if (!play.playing) play.toggle();
    setTrying(true);
  };
  // It stops where the clip does. Paused, or taken elsewhere, it is watching the match again.
  useEffect(() => {
    if (!trying || !range) return;
    if (!play.playing || play.shown < range.from) return setTrying(false);
    if (play.shown < range.to) return;
    play.toggle();
    play.seek(range.to);
    setTrying(false);
  }, [trying, range, play.playing, play.shown]);

  const keys = useRef<Record<string, () => void>>({});
  keys.current = range ? { i: start, o: end, p: tryIt } : { c: begin };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.repeat || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
      // What is typed in a field, or done in the search or a menu over the map, isn't the clip's.
      if ((e.target as HTMLElement).closest?.("input, textarea, select, dialog, [role=dialog]")) return;
      const act = keys.current[e.key.toLowerCase()];
      if (!act) return;
      e.preventDefault();
      act();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  // The highlights' marks stand right under the scrubber, on its scale.
  const strip = useRef<HTMLElement>(null);
  const [under, setUnder] = useState<{ left: number; width: number } | null>(null);
  useLayoutEffect(() => {
    const bar = strip.current?.parentElement?.querySelector("[data-scrubber]");
    if (!bar) return;
    const place = () => {
      const at = bar.getBoundingClientRect();
      setUnder({ left: at.left - (strip.current?.getBoundingClientRect().left ?? 0), width: at.width });
    };
    const watch = new ResizeObserver(place);
    watch.observe(bar);
    place();
    return () => watch.disconnect();
  }, [!range]);

  if (!range)
    return (
      <section ref={strip} aria-label="Clips" className="relative flex h-11 shrink-0 items-center gap-2 border-t bg-card/50 px-3">
        <Button size="sm" className="h-7 shrink-0 gap-1.5 px-2.5 text-xs" onClick={begin} title="Make a clip of what is on the map now (C)" {...keepKeys}>
          <Scissors className="size-3.5" />
          Make a clip
        </Button>
        <HighlightsMenu state={state} moments={deck.moments} titleOf={deck.titleOf} moment={deck.moment} heroes={heroes} onShow={onShow} />
        {saved && (
          <span className="ml-1 flex shrink-0 items-center gap-2 text-xs" aria-live="polite">
            <Check className="size-3.5 text-success" />
            Clip saved
            <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => { deck.open(saved); close(); }} title="Open it in the workspace, to record the players' views and cut it">
              Open it
            </Button>
          </span>
        )}
        {under && (
          <div className="absolute" style={under}>
            <HighlightMarks state={state} moments={deck.moments} titleOf={deck.titleOf} moment={deck.moment} onShow={onShow} />
          </div>
        )}
      </section>
    );

  const long = secondsIn(match, range.from, range.to);
  const time = (tick: number) => clockText(clockOf(state, tick));
  const flip = (slot: number) => setPicked(people.includes(slot) ? people.filter((s) => s !== slot) : [...people, slot]);
  return (
    <section aria-label="Make a clip" className="flex shrink-0 flex-col gap-2 border-t bg-card/50 px-3 py-2">
      <div className="flex items-center gap-3">
        <div className="flex shrink-0 items-center gap-1.5" {...keepKeys}>
          <Button size="sm" variant="outline" className="h-7 gap-1.5 px-2.5 text-xs" onClick={start} title="Start the clip at the moment on the map">Start here <Kbd>I</Kbd></Button>
          <Button size="sm" variant="outline" className="h-7 gap-1.5 px-2.5 text-xs" onClick={end} title="End the clip at the moment on the map">End here <Kbd>O</Kbd></Button>
          <Button size="sm" variant="outline" className="h-7 w-26 gap-1.5 px-2.5 text-xs" onClick={tryIt} title="Play the clip on the map, from its start to its end">
            {trying ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
            {trying ? "Stop" : "Play clip"} <Kbd>P</Kbd>
          </Button>
        </div>
        <Track state={state} range={range} t={play.shown} seek={play.seek} onStart={(t) => setRange(startAt(match, range, t))} onEnd={(t) => setRange(endAt(match, range, t))} />
        <div className="w-40 shrink-0 text-right text-xs tabular-nums" title={`A clip can be up to ${LONGEST / 60} minutes long`}>
          <span className="font-semibold">{time(range.from)} to {time(range.to)}</span>
          <span className="text-muted-foreground">, {Math.round(long)}s</span>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <span className={cn(LABEL, "shrink-0")} title="Whose views can be recorded for it. Those who had a part in it are picked for you">Players</span>
        <div className="flex shrink-0 items-center gap-3" {...keepKeys}>
          {([0, 1] as const).map((team) => (
            <div key={team} role="group" aria-label={state.sides[team].name} className="flex gap-1">
              {state.players.filter((p) => p.team === team).map((p) => {
                const on = people.includes(p.slot);
                return (
                  <button key={p.slot} type="button" aria-pressed={on} aria-label={p.name} onClick={() => flip(p.slot)}
                    className={cn("cursor-pointer rounded-md p-0.5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40", !on && "opacity-35 grayscale hover:opacity-70")}
                    style={on ? { boxShadow: `0 0 0 2px ${TEAMS[team].color}` } : undefined}>
                    <HeroIcon id={p.hero_id} heroes={heroes} size="sm" title={p.name} />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        {!people.length && <span className="shrink-0 text-xs text-muted-foreground">Pick at least one</span>}
        <Input value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") save(false); else if (e.key === "Escape") e.currentTarget.blur(); }} maxLength={80} placeholder={NAME} aria-label="Name of the clip" className="ml-auto h-7 max-w-72 min-w-24 flex-1 px-2.5 text-xs md:text-xs" />
        <div className="flex shrink-0 items-center gap-1.5" {...keepKeys}>
          <Button size="sm" className="h-7 px-2.5 text-xs" disabled={!people.length} onClick={() => save(false)} title="Keep it on the Clips screen, and stay on the map">Save clip</Button>
          <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={!people.length} onClick={() => save(true)} title="Keep it, and open it in the workspace to record the players' views and cut it">Save and open</Button>
          <Button size="icon-sm" variant="ghost" className="size-7" onClick={cancel} title="Don't make a clip" aria-label="Don't make a clip"><X /></Button>
        </div>
      </div>
    </section>
  );
}

/** Seconds of the match in sight round the clip. */
const AROUND = 240;

/** The match close up round the clip. Its ends can be dragged; anywhere else goes there. */
function Track({ state, range, t, seek, onStart, onEnd }: { state: MapState; range: Range; t: number; seek: (tick: number) => void; onStart: (tick: number) => void; onEnd: (tick: number) => void }) {
  const { first, last, tps } = state.raw;
  const bar = useRef<HTMLDivElement>(null);
  const [held, setHeld] = useState<"start" | "end" | "at" | null>(null);
  const centred = () => {
    const long = Math.min(last - first, Math.max(AROUND * tps, (range.to - range.from) * 1.3));
    const a = Math.max(first, Math.min(last - long, (range.from + range.to - long) / 2));
    return [a, a + long] as const;
  };
  const [[a, b], setSeen] = useState(centred);
  // It follows the clip out of sight, but not under the pointer.
  const edge = (b - a) * 0.04;
  const out = (range.from < a + edge && a > first) || (range.to > b - edge && b < last);
  useEffect(() => {
    if (!held && out) setSeen(centred());
  }, [held, out, range]);
  const left = (tick: number) => ((tick - a) / (b - a)) * 100;
  const move = (what: typeof held, clientX: number) => {
    const r = bar.current!.getBoundingClientRect();
    const tick = a + Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * (b - a);
    // The map shows where the end that is dragged is.
    seek(tick);
    if (what === "start") onStart(tick);
    else if (what === "end") onEnd(tick);
  };
  const marks: { tick: number; label: string }[] = [];
  for (let s = Math.max(0, Math.ceil(clockOf(state, a) / 30) * 30); marks.length < 40; s += 30) {
    const tick = tickAtClock(state.raw, s);
    if (tick > b) break;
    marks.push({ tick, label: clockText(s) });
  }
  return (
    <div className="min-w-0 flex-1">
      <div
        ref={bar}
        className={cn("relative h-7 touch-none rounded-md border bg-background", held === "start" || held === "end" ? "cursor-ew-resize" : "cursor-pointer")}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const what = ((e.target as HTMLElement).dataset["end"] as "start" | "end" | undefined) ?? "at";
          e.currentTarget.setPointerCapture(e.pointerId);
          setHeld(what);
          if (what === "at") move(what, e.clientX);
        }}
        onPointerMove={(e) => held && e.buttons & 1 && move(held, e.clientX)}
        onPointerUp={() => setHeld(null)}
        onLostPointerCapture={() => setHeld(null)}
      >
        <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[5px]">
          <div className="absolute inset-y-0 bg-primary/25" style={{ left: `${left(range.from)}%`, width: `${left(range.to) - left(range.from)}%` }} />
          {state.events.filter((e) => e.tick >= a && e.tick <= b).map((e, i) => (
            <span key={i} className={cn("absolute w-0.5 -translate-x-1/2 rounded-full", e.kind === "death" ? "inset-y-2" : "inset-y-0")} style={{ left: `${left(e.tick)}%`, background: e.team === null ? "currentColor" : TEAMS[e.team].color }} />
          ))}
          <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-foreground" style={{ left: `${left(t)}%` }} />
        </div>
        {(["start", "end"] as const).map((end) => (
          <span key={end} data-end={end} title={end === "start" ? "Drag to change where the clip starts" : "Drag to change where the clip ends"} className="absolute -inset-y-px w-2.5 cursor-ew-resize rounded-[3px] bg-primary hover:brightness-125" style={end === "start" ? { right: `${100 - left(range.from)}%` } : { left: `${left(range.to)}%` }} />
        ))}
      </div>
      <div className="relative h-3 overflow-hidden text-[10px] leading-3 text-muted-foreground tabular-nums">
        {marks.map((m) => <span key={m.label} className="absolute -translate-x-1/2" style={{ left: `${left(m.tick)}%` }}>{m.label}</span>)}
      </div>
    </div>
  );
}
