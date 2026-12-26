import type { MouseEvent, PointerEvent as RPointer } from "react";
import { recording } from "../app/recording";
import { openRowMenu } from "../clips/menu";
import { clips, foundOf, keyOf } from "../clips/store";
import type { Deck } from "./deck";
import { clock, LONGEST, type Moment } from "./match";

// The moments of a look's list: dragging over them highlights them, and a right-click has what can be done with them.

export const ROW_HELP = "Drag over moments to highlight several, then right-click to merge them.";
/** The row of a highlighted moment. */
export const HIGHLIGHT = "bg-[#2d6491] text-white";
/** The line down the side of the one that is open, while it is highlighted with others. */
export const openLine = (on: boolean, lit: boolean) => (on && lit ? "inset 4px 0 #fff" : undefined);

/** Whether the press that just ended highlighted some, so it isn't a click too. */
let dragged = false;
/** How near the end of a list a drag scrolls it, in pixels. */
const NEAR = 24;

/** What a row does. A click opens its moment, a drag highlights those it goes over. Shift+click highlights up to it, Ctrl+click it as well. `list`: the rows there are, in order. */
export function rowActs(deck: Deck, file: string, m: Moment, list: Moment[], opened?: () => void) {
  return {
    "data-moment": m.id,
    onPointerDown(e: RPointer<HTMLElement>) {
      dragged = false;
      if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey) return;
      const scroller = e.currentTarget.closest<HTMLElement>(".overflow-y-auto");
      if (!scroller) return;
      const box = scroller.getBoundingClientRect();
      let x = e.clientX, y = e.clientY;
      const over = () => {
        const at = document.elementFromPoint(Math.max(box.left + 1, Math.min(box.right - 1, x)), Math.max(box.top + 1, Math.min(box.bottom - 1, y)));
        const id = at?.closest<HTMLElement>("[data-moment]")?.dataset["moment"];
        const to = id === undefined ? undefined : list.find((one) => one.id === Number(id));
        if (!to || (!dragged && to === m) || (dragged && to === last)) return;
        dragged = true;
        last = to;
        deck.highlight(list, to, m);
      };
      let last: Moment | null = null;
      const move = (p: PointerEvent) => {
        x = p.clientX;
        y = p.clientY;
        over();
      };
      const timer = setInterval(() => {
        const by = !dragged ? 0 : y < box.top + NEAR ? -10 : y > box.bottom - NEAR ? 10 : 0;
        if (!by) return;
        scroller.scrollBy(0, by);
        over();
      }, 25);
      const end = () => {
        clearInterval(timer);
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", end);
        removeEventListener("pointercancel", end);
        // After the click that a press ends with.
        setTimeout(() => (dragged = false));
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", end);
      addEventListener("pointercancel", end);
    },
    onClick(e: MouseEvent) {
      if (dragged) return;
      if (e.shiftKey) return deck.highlight(list, m);
      if (e.ctrlKey || e.metaKey) return deck.pickToMerge(m);
      deck.open(m);
      opened?.();
    },
    onContextMenu(e: MouseEvent) {
      const all = deck.merging.includes(m) ? deck.merging : [m];
      if (all.length < 2 && deck.merging.length) deck.stopMerging();
      openRowMenu(e, deck, file, all);
    },
  };
}

/** Makes a clip of the window on the strip of the match. */
export function newClip(deck: Deck, file: string) {
  clips.keep(foundOf(deck.match, file, deck.newClip()));
}
export function splitClip(deck: Deck, file: string) {
  const done = deck.splitClip();
  if (!done) return;
  const found = (m: Moment) => foundOf(deck.match, file, m);
  clips.split(found(done.gone), done.made.map(found), done.undo);
}
function merge(deck: Deck, file: string) {
  const done = deck.merge();
  if (!done) return;
  const found = (m: Moment) => foundOf(deck.match, file, m);
  // Nothing in the replay finds it, so it is only there again as a clip. The ones it is made of are no longer listed.
  clips.merge(found(done.made), done.gone.map(found), done.undo);
  // Their recordings become its own, joined by the tick. What none of them has, such as what is between two of them, waits in the queue.
  void recording.join(deck.match, file, done.made, done.gone);
}
function unmerge(deck: Deck, file: string, key: string) {
  const m = deck.match.moments.find((x) => keyOf(file, x) === key);
  const parts = partsOf(deck, file, key);
  const keys = new Set(parts.map((f) => f.key));
  if (m && parts.length) clips.unmerge(key, parts, deck.unmerge(m, (x) => keys.has(keyOf(file, x))));
}
/** Takes moments out of every list. When the one that is open is among them, the next one opens. */
export function discard(deck: Deck, file: string, moments: Moment[]) {
  const open = deck.moment.early ?? deck.moment;
  if (moments.includes(open)) {
    const left = (list: Moment[]) => list.filter((m) => !moments.includes(m));
    const listed = left(deck.listing ?? deck.moments);
    // Nothing else in what is listed: whatever the match has nearest.
    const next = listed.find((m) => m.from >= open.from) ?? listed.at(-1) ?? left(deck.moments).sort((a, b) => Math.abs(a.from - open.from) - Math.abs(b.from - open.from))[0];
    if (next) deck.open(next);
  }
  deck.stopMerging();
  clips.discard(moments.map((m) => foundOf(deck.match, file, m)));
}
const partsOf = (deck: Deck, file: string, key: string) => clips.partsOf(key, [...deck.match.moments, ...deck.match.own].map((m) => foundOf(deck.match, file, m)));

export interface Act {
  name: string;
  /** Why it can't be done now. */
  not?: string;
  run: () => void;
}
/** What the menu of a moment, or of several highlighted ones, does besides naming and tagging. */
export function rowActions(deck: Deck, file: string, moments: Moment[]): Act[] {
  const busy = moments.some((m) => recording.isOn(file, m)) && "Being recorded";
  if (moments.length > 1) {
    const span = deck.mergeSpan;
    const long = (!span || span.seconds > LONGEST) && `Over ${LONGEST / 60} minutes`;
    return [
      { name: `Merge ${moments.length} clips`, not: long || busy || undefined, run: () => merge(deck, file) },
      { name: `Delete ${moments.length} clips`, not: busy || undefined, run: () => discard(deck, file, moments) },
    ];
  }
  const m = moments[0]!;
  const key = keyOf(file, m);
  const open = deck.moment === m;
  const where = !open ? "Open it first" : !deck.canSplitClip && "Move the playhead";
  return [
    { name: open && deck.canSplitClip ? `Split at ${clock(deck.match, deck.tick)}` : "Split", not: where || busy || undefined, run: () => splitClip(deck, file) },
    ...(partsOf(deck, file, key).length ? [{ name: "Undo merge", not: busy || undefined, run: () => unmerge(deck, file, key) }] : []),
    { name: "Delete", not: busy || undefined, run: () => discard(deck, file, [m]) },
  ];
}

/** Gives a moment other people, and keeps it as a clip. */
export function putPeople(deck: Deck, file: string, m: Moment, people: number[]) {
  clips.setPeople(foundOf(deck.match, file, deck.setPeople(m, people)));
}
