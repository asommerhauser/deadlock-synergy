import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { useDeck, type Deck } from "../workspace/deck";
import { clock, closes, foundEnd, foundStart, LONGEST, secondsIn, tickAfter, tickBefore } from "../workspace/match";
import { cx, Portrait } from "../workspace/parts";
import { inApp } from "./backend";
import { useQueue } from "./queue";
import { keepEarly, recording, retime, useRecording } from "./recording";

/** The jump and the checks round each view, in seconds. */
export const EACH = 10;
/** How long recording views takes. */
export const lasts = (seconds: number) => (seconds < 90 ? `${Math.max(10, Math.round(seconds / 10) * 10)} seconds` : `${Math.round(seconds / 60)} minutes`);
const MENU = { "--panel": "#1e2022", "--line": "#303337", "--text": "#d9dbde", "--dim": "#8d9298", fontFamily: '"Segoe UI Variable Text", "Segoe UI", sans-serif' } as CSSProperties;

/** Records one view that isn't recorded yet, or the rest of one that lacks some of the clip. */
export function RecordOne({ deck, file, view, label = deck.isShort(view) || deck.isLate(view) || deck.isHoled(view) ? "Record the rest" : "Record", className }: { deck: Deck; file: string; view: number; label?: string; className?: string }) {
  const { text } = useRecording();
  const slot = deck.cast[view]!;
  if (recording.takes(file, deck.moment, slot)) return <span className="text-[#ff9c8c]">Recording</span>;
  return (
    <button type="button" disabled={text !== null} onClick={(e) => { e.stopPropagation(); void recording.start(deck, file, [view]); }}
      title={text === null ? `Record ${deck.match.players[slot]!.hero}'s view. Deadlock takes over the screen until it's done.` : "Something else is being recorded"}
      className={cx("inline-flex items-center gap-1.5 font-semibold whitespace-nowrap text-white disabled:opacity-40", className ?? "rounded-[3px] bg-white/15 px-2 py-1 enabled:hover:bg-[#e5604d] enabled:hover:text-black")}>
      <span className="size-2 rounded-full bg-[#e5604d] in-[button:enabled:hover]:bg-current" />
      {label}
    </button>
  );
}

/** Views to tick: the clip's, all at once or by side, and under them those of players who aren't in it. `only`: just these. `off`: whether one can't be ticked. */
function ViewPicker({ deck, only, picked, pick, note, off = () => false }: { deck: Deck; only?: number[]; picked: number[]; pick: (views: number[]) => void; note: (view: number, on: boolean) => ReactNode; off?: (view: number) => boolean }) {
  const list = deck.ranked.filter((i) => (only ? only.includes(i) : deck.inClip(i)));
  // Those who were pulled in before come first.
  const others = only ? [] : [...deck.others].sort((a, b) => Number(deck.hasView(b)) - Number(deck.hasView(a)));
  const row = (i: number) => {
    const p = deck.match.players[deck.cast[i]!]!;
    const on = !off(i) && picked.includes(i);
    return (
      <button key={i} type="button" role="checkbox" aria-checked={on} disabled={off(i)} onClick={() => pick(on ? picked.filter((v) => v !== i) : [...picked, i])} className="flex w-full items-center gap-2 rounded-[3px] px-2 py-1 text-left enabled:hover:bg-white/10 disabled:opacity-40">
        <span className={cx("grid size-4 shrink-0 place-items-center rounded-[3px] border text-[11px] leading-none", on ? "border-white bg-white text-black" : "border-(--dim)")}>{on && "✓"}</span>
        <Portrait player={p} size={22} round={3} />
        <span className="min-w-0 flex-1 truncate">{p.hero} <span className="text-(--dim)">{deck.nameOf(p)}</span></span>
        <span className="text-[12px] text-(--dim)">{note(i, on)}</span>
      </button>
    );
  };
  const few = "rounded-[3px] px-2 py-1 text-(--dim) hover:bg-white/10 hover:text-(--text)";
  return (
    <>
      <div className="flex flex-wrap items-center pb-1">
        <button type="button" onClick={() => pick(list)} title={only ? "Everyone in the edit" : "Everyone in the clip"} className={few}>All</button>
        <button type="button" onClick={() => pick([])} className={few}>None</button>
        {([0, 1] as const).map((team) => <button key={team} type="button" onClick={() => pick(list.filter((i) => deck.match.players[deck.cast[i]!]!.team === team))} className={cx(few, "max-w-full truncate")}>{deck.sides[team]}</button>)}
      </div>
      <div className="min-h-0 overflow-y-auto">
        {list.map(row)}
        {others.length > 0 && (
          <div role="group" aria-label="Not in the clip" className="mt-1.5 border-t border-(--line) pt-1.5">
            <p className="px-2 pb-0.5 text-[12px] text-(--dim)">Not in the clip</p>
            {others.map(row)}
          </div>
        )}
      </div>
    </>
  );
}

/** Records the views of the moment that are picked in its menu. Says how it goes. */
export function RecordButton({ deck, file }: { deck: Deck; file: string }) {
  useDeck(deck);
  const { text, problem } = useRecording();
  const [open, setOpen] = useState(false);
  const { moment } = deck;
  const all = deck.cast.map((_, i) => i);
  const [everyone, setEveryone] = useState(false);
  /** Of a clip that is cut already, those in the edit are what it needs, while any of them has no video of it all. */
  const used = deck.isCut ? deck.used : [];
  const lacking = used.filter((i) => !deck.hasView(i) || deck.isShort(i) || deck.isLate(i) || deck.isHoled(i));
  const queue = useQueue();
  /** Whose views of it are in the queue already. */
  const queued = queue.find(file, moment)?.views.map((slot) => deck.cast.indexOf(slot));
  const only = lacking.length && !everyone && !queued ? used : undefined;
  const missing = deck.loading ? [] : only ? all.filter((i) => lacking.includes(i)) : all.filter((i) => deck.isShort(i) || deck.isHoled(i) || (deck.isLate(i) && deck.inClip(i)) || (deck.inClip(i) && !deck.hasView(i)));
  /** Null until something is ticked: those in the queue, or else those without a video, and any with one that stops early. */
  const [picked, setPicked] = useState<number[] | null>(null);
  useEffect(() => setPicked(null), [moment, open, everyone]);
  useEffect(() => setEveryone(false), [moment, open]);
  const views = picked ?? queued ?? missing;
  const pick = (next: number[]) => setPicked(all.filter((i) => next.includes(i)));
  const takes = lasts(views.reduce((n, i) => n + deck.missing(i) + EACH, 0));
  const enqueue = () => {
    setOpen(false);
    const slots = views.map((i) => deck.cast[i]!);
    keepEarly(deck, file);
    void queue.put(deck.match, file, deck.moment, slots);
  };
  if (text !== null)
    return (
      <>
        <span className="max-w-[420px] truncate text-white" title={text} aria-live="polite">{text}</span>
        <button onClick={() => recording.stop()} className="rounded bg-white px-2.5 py-1 font-semibold text-black">Stop</button>
      </>
    );
  return (
    <>
      {problem && <button onClick={() => recording.dismiss()} title={`${problem} Click to dismiss.`} className="max-w-[420px] truncate text-[#ff9c8c]">{problem}</button>}
      <Popover.Root open={open} onOpenChange={(on) => {
        // It starts at the playhead, which has to stay put meanwhile.
        if (on && moment.early && deck.playing) deck.toggle();
        setOpen(on);
      }}>
        <Popover.Trigger asChild>
          <button title="Choose whose view to record" className={cx("flex items-center gap-1.5 rounded px-2.5 py-1 font-semibold whitespace-nowrap", missing.length ? "bg-[#e5604d] text-black hover:bg-[#f0705d]" : "hover:bg-white/15")}>
            <span className="size-2 rounded-full bg-current" />
            Record
            <svg width="8" height="5" viewBox="0 0 8 5" fill="currentColor" aria-hidden><path d="M0 0h8L4 5z" /></svg>
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content align="end" sideOffset={6} collisionPadding={8} aria-label="Views to record"
            style={MENU}
            className="z-50 flex max-h-(--radix-popover-content-available-height) w-72 flex-col rounded-md border border-(--line) bg-(--panel) p-1.5 text-[13px] leading-5 text-(--text) shadow-2xl outline-none">
            {lacking.length > 0 && !queued && (
              <div className="mb-1 flex items-baseline justify-between gap-2 border-b border-(--line) px-2 pt-0.5 pb-1.5">
                <span className="font-semibold">{only ? "In your edit" : "Everyone"}</span>
                <button type="button" onClick={() => setEveryone(!everyone)} className="text-(--dim) hover:text-(--text)">{only ? "Show everyone" : "Only those in your edit"}</button>
              </div>
            )}
            <ViewPicker deck={deck} only={only} picked={views} pick={pick} note={(i, on) => deck.hasView(i) && (deck.isHoled(i) ? (on ? "Record the rest" : "Has a gap") : deck.isShort(i) ? (on ? "Record the rest" : "Stops early") : deck.isLate(i) ? (on ? "Record the start" : "Starts late") : on ? "Record again" : "Recorded")} />
            <div className="mt-1.5 border-t border-(--line) px-2 pt-2 pb-1">
              {moment.early && <p className="mb-2 text-[12px]">From {clock(deck.match, deck.startsAt)} to {clock(deck.match, moment.to)}, {Math.round(secondsIn(deck.match, deck.startsAt, moment.to))} seconds. The clip gets these times.</p>}
              <p className="mb-2 text-[12px] text-(--dim)">{views.length ? `About ${takes}. Deadlock takes over the screen, so leave the PC alone until it's done.` : "Tick the players whose view you want."}</p>
              <button type="button" disabled={!views.length} onClick={() => { setOpen(false); void recording.start(deck, file, views); }} className="w-full rounded-[3px] bg-[#e5604d] py-1.5 font-semibold text-black enabled:hover:bg-[#f0705d] disabled:opacity-40">
                {views.length ? `Record ${views.length} ${views.length === 1 ? "view" : "views"}` : "Record"}
              </button>
              <button type="button" disabled={!views.length} onClick={enqueue} title="Record it later, in one go with the other clips in the queue" className="mt-1 w-full rounded-[3px] bg-white/10 py-1.5 font-semibold enabled:hover:bg-white/20 disabled:opacity-40">{queued ? "Update in queue" : "Add to queue"}</button>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}

const AMOUNTS = [5, 10, 30];

/** Has the clip start earlier or go on for longer, and records only what that adds of the views that are picked, whether they were recorded before or not: now, or later with the queue. It stays the clip it is. */
export function ExtendButton({ deck, file }: { deck: Deck; file: string }) {
  useDeck(deck);
  const { text } = useRecording();
  const [open, setOpen] = useState(false);
  const [by, setBy] = useState("10");
  /** The end of the clip that is moved. */
  const [side, setSide] = useState<"start" | "end">("end");
  const queue = useQueue();
  const early = side === "start";
  const { match, moment } = deck;
  const long = secondsIn(match, moment.from, moment.to);
  /** Whole seconds there still are, to where the match starts or the replay is closed, or the longest a clip can be. */
  const room = Math.max(0, Math.floor(Math.min(early ? secondsIn(match, match.first, moment.from) : secondsIn(match, moment.to, closes(match)), LONGEST - long)));
  const seconds = Math.min(room, Math.floor(Number(by)));
  const fine = seconds >= 1;
  const from = early && fine ? tickBefore(match, moment.from, seconds) : moment.from;
  const to = !early && fine ? tickAfter(match, moment.to, seconds) : moment.to;
  const length = deck.frameOf(to);
  /** Seconds that recording what is added of a view takes. */
  const adding = (i: number) => (early ? deck.addingBefore(i, from) : deck.adding(i, length));
  /** Null until something is ticked: the recorded ones. */
  const [picked, setPicked] = useState<number[] | null>(null);
  useEffect(() => setPicked(null), [moment, open]);
  const chosen = picked ?? deck.ranked.filter((i) => deck.hasView(i));
  // One can reach further already: the clip was longer before.
  const enough = (i: number) => deck.hasView(i) && (early ? (deck.begins(i) ?? Infinity) <= from + match.tps / 30 : !deck.isShort(i, length));
  // Less than a second of them alive isn't recorded (LEAST_S in record.rs).
  const dead = (i: number) => fine && !deck.hasView(i) && adding(i) < 0.95;
  const views = deck.cast.map((_, i) => i).filter((i) => chosen.includes(i) && !enough(i) && !dead(i));
  const set = (from: number, to: number) => {
    retime(deck, file, from, to);
    setOpen(false);
  };
  const extend = (record: "now" | "later" | null) => {
    const was = moment;
    const slots = views.map((i) => deck.cast[i]!);
    const only = early ? { until: was.from } : { since: was.to };
    set(from, to);
    // To what is new.
    deck.seek(early ? 0 : deck.frameOf(was.to));
    if (record === "now" && views.length) void recording.start(deck, file, views, only);
    if (record === "later" && slots.length) void queue.extend(deck.match, file, deck.moment, slots, only);
  };
  const takes = lasts(views.reduce((n, i) => n + adding(i) + EACH, 0));
  const strong = "w-full rounded-[3px] bg-[#e5604d] py-1.5 font-semibold text-black enabled:hover:bg-[#f0705d] disabled:opacity-40";
  const quiet = "w-full rounded-[3px] py-1.5 hover:bg-white/10 disabled:opacity-40";
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button disabled={text !== null} title={text === null ? "Make this clip longer, before its start or after its end" : "Wait until the recording is done"} className="rounded px-2.5 py-1 whitespace-nowrap enabled:hover:bg-white/15 disabled:opacity-40">Extend</button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} collisionPadding={8} aria-label="Extend the clip" style={MENU} className="z-50 flex max-h-(--radix-popover-content-available-height) w-72 flex-col rounded-md border border-(--line) bg-(--panel) p-3 text-[13px] leading-5 text-(--text) shadow-2xl outline-none">
          <form className="flex min-h-0 flex-col" onSubmit={(e) => { e.preventDefault(); if (fine) extend(inApp && views.length > 0 ? "now" : null); }}>
            <div role="group" aria-label="Which end" className="mb-2 flex rounded-[3px] bg-white/10 p-0.5">
              {([["start", "Before the start"], ["end", "After the end"]] as const).map(([key, label]) => (
                <button key={key} type="button" aria-pressed={side === key} onClick={() => setSide(key)} className={cx("flex-1 rounded-[2px] py-1", side === key ? "bg-white text-black" : "text-(--dim) hover:text-(--text)")}>{label}</button>
              ))}
            </div>
            <div className="mb-3 flex items-center gap-1.5">
              {AMOUNTS.map((n) => <button key={n} type="button" disabled={n > room} aria-pressed={Number(by) === n} onClick={() => setBy(String(n))} className={cx("rounded-[3px] px-2.5 py-1 tabular-nums disabled:opacity-40", Number(by) === n ? "bg-white text-black" : "bg-white/10 enabled:hover:bg-white/20")}>+{n}s</button>)}
              <label className="ml-auto flex items-center gap-1.5 text-(--dim)">
                <input type="number" min={1} max={room} step={1} value={by} onChange={(e) => setBy(e.target.value)} className="w-14 rounded-[3px] border border-(--line) bg-transparent px-1.5 py-0.5 text-right text-(--text) tabular-nums" />
                seconds
              </label>
            </div>
            {room > 0 && (
              <div className="-mx-2 mb-2 flex min-h-24 flex-col border-y border-(--line) py-1.5">
                <ViewPicker deck={deck} picked={chosen} pick={setPicked} off={(i) => fine && (enough(i) || dead(i))} note={(i) => (dead(i) ? "Dead by then" : !deck.hasView(i) ? "Not recorded" : fine && enough(i) && "Long enough")} />
              </div>
            )}
            <p className="mb-2 text-[12px] text-(--dim)">
              {!room ? (LONGEST - long < 1 ? "This clip can't get any longer." : early ? "This clip starts where the match does." : "The replay closes where this clip ends.") : !fine ? "Choose how many seconds to add." : views.length ? `Only the new part is recorded, in about ${takes}. Deadlock takes over the screen, so leave the PC alone until it's done.` : chosen.length ? early ? "The recordings you ticked start this early already." : "The recordings you ticked go on this long already." : "No views are ticked, so nothing is recorded. The map plays where there is no video."}
              {room > 0 && Number(by) > room && ` There is room for ${room} more seconds.`}
            </p>
            <button type="submit" disabled={!fine} className={strong}>{views.length ? `Extend and record ${views.length} ${views.length === 1 ? "view" : "views"}` : "Extend"}</button>
            {views.length > 0 && inApp && <button type="button" disabled={!fine} onClick={() => extend("later")} title="Record what this adds later, in one go with the other clips in the queue" className="mt-1 w-full rounded-[3px] bg-white/10 py-1.5 font-semibold enabled:hover:bg-white/20 disabled:opacity-40">Extend and add to queue</button>}
            {views.length > 0 && <button type="button" disabled={!fine} onClick={() => extend(null)} className={cx(quiet, "mt-1")}>Extend without recording</button>}
            {(moment.foundTo !== undefined || moment.foundFrom !== undefined) && <button type="button" onClick={() => set(foundStart(moment), foundEnd(moment))} title="The recordings keep their extra seconds" className={cx(quiet, "mt-1 text-(--dim)")}>Back to {Math.round(secondsIn(match, foundStart(moment), foundEnd(moment)))} seconds</button>}
          </form>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
