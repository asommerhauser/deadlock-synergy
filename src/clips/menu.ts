import { useSyncExternalStore, type MouseEvent } from "react";
import type { Deck } from "../workspace/deck";
import type { Moment } from "../workspace/match";
import { foundOf, type Found } from "./store";

// What a right-click on a clip or a moment opens: its name and tags. Drawn by ClipMenu in ui.tsx; this is apart from
// it so the looks, which that takes its colours from, can open it.

/** The moments they are, where it is opened in the workspace. */
interface Rows {
  deck: Deck;
  file: string;
  moments: Moment[];
}
let now: { list: Found[]; x: number; y: number; rows?: Rows; remove?: () => void } | null = null;
const listeners = new Set<() => void>();
const put = (to: typeof now) => {
  now = to;
  for (const f of listeners) f();
};
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};
export const useClipMenu = () => useSyncExternalStore(subscribe, () => now);
export const closeClipMenu = () => put(null);

/** `remove`: what Delete does. Without it, that isn't in the menu. */
export function openClipMenu(e: MouseEvent, list: Found[], remove?: () => void) {
  e.preventDefault();
  put({ list, x: e.clientX, y: e.clientY, ...(remove && { remove }) });
}
/** The same for rows of the workspace, which can be merged, split and given other people too. */
export function openRowMenu(e: MouseEvent, deck: Deck, file: string, moments: Moment[]) {
  e.preventDefault();
  put({ list: moments.map((m) => foundOf(deck.match, file, m)), x: e.clientX, y: e.clientY, rows: { deck, file, moments } });
}
export const rowMenu = (deck: Deck, file: string, m: Moment) => (e: MouseEvent) => openRowMenu(e, deck, file, [m]);
