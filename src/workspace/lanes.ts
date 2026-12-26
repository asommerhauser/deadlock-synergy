import type { Hold, Stretch } from "./deck";
import { boxes, PANES } from "./split";

// One player's track of the timeline. The edit stays a list of stretches, each with who is on screen; putting a player
// on or taking them off for a part of one cuts it there, and cuts that no longer part anything are taken out again.

/** The shortest a stretch can be, in frames. */
export const MIN_STRETCH = 6;

const viewsOf = (s: Stretch | undefined) => (!s || s.empty ? [] : [s.view, ...(s.with ?? [])]);
export const sameViews = (a: Stretch, b: Stretch) => viewsOf(a).join() === viewsOf(b).join();
/** The view that was chosen to be heard on a split screen. None once it is off the screen, or alone on it. */
export const soundOf = (s: Stretch) => (s.sound !== undefined && viewsOf(s).length > 1 && viewsOf(s).includes(s.sound) ? s.sound : undefined);
/** Whether the first view fills the picture and the others are small over it. Not once it is alone. */
export const insetOf = (s: Stretch) => !!s.inset && viewsOf(s).length > 1;
/** How a stretch fills the screen: one view, one with small windows over it, or several side by side. Null: nobody is on, or it is dropped. */
export const screenOf = (s: Stretch): "full" | "inset" | "split" | null => (!s.on || s.empty ? null : viewsOf(s).length < 2 ? "full" : insetOf(s) ? "inset" : "split");
/** Whether one view fills the picture, with small windows over it or without. */
export const fills = (s: Stretch | undefined): s is Stretch => !!s && (screenOf(s) === "full" || screenOf(s) === "inset");
/** The same views, but as a split on one side and as small windows on the other. */
export const relaid = (a: Stretch, b: Stretch) => sameViews(a, b) && insetOf(a) !== insetOf(b);
const alike = (a: Stretch, b: Stretch) => sameViews(a, b) && insetOf(a) === insetOf(b) && soundOf(a) === soundOf(b) && a.speed === b.speed && a.on === b.on && !a.map === !b.map;

/** Whether a view fills the picture on one side and is in a small window on the other. */
export const resized = (a: Stretch, b: Stretch, view: number) => fills(a) && fills(b) && viewsOf(a).includes(view) && viewsOf(b).includes(view) && (a.view === view) !== (b.view === view);

/** Whether a player's bar is parted between stretch k and the one before. Someone else coming, going or being cut there doesn't part it. */
export function parted(edit: Stretch[], view: number, k: number) {
  const a = edit[k - 1], b = edit[k];
  if (!a || !b || a.on !== b.on || a.speed !== b.speed || !a.map !== !b.map || !viewsOf(a).includes(view) || !viewsOf(b).includes(view) || relaid(a, b) || resized(a, b, view)) return true;
  return b.only ? b.only.includes(view) : sameViews(a, b);
}

/** Every freeze frame of an edit, in order. */
export function holdsOf(edit: Stretch[]): Hold[] {
  const all = new Map<number, Hold>();
  // A stretch that was cut in two can have left the same one on both.
  for (const h of edit.flatMap((s) => s.holds ?? [])) if (!all.has(h.at)) all.set(h.at, h);
  return [...all.values()].sort((a, b) => a.at - b.at);
}

/** The edit with these freeze frames and no others, each on the stretch its frame is in. However it was cut and joined, none is lost or there twice. */
export function withHolds(edit: Stretch[], holds: Hold[]): Stretch[] {
  return edit.map((s) => {
    const mine = holds.filter((h) => h.at >= s.from && h.at < s.to);
    if (!mine.length && !s.holds) return s;
    const { holds: _, ...rest } = s;
    return mine.length ? { ...rest, holds: mine } : rest;
  });
}

/** What an edit has between two frames, as an edit of its own that starts at 0. One that starts before the edit does begins with a gap. */
export function sliced(edit: Stretch[], from: number, to = Infinity): Stretch[] {
  const parts = edit.filter((s) => s.to > from && s.from < to).map((s): Stretch => ({ ...s, from: Math.max(from, s.from) - from, to: Math.min(to, s.to) - from }));
  return withHolds(parts, holdsOf(edit).filter((h) => h.at >= from && h.at < to).map((h) => ({ ...h, at: h.at - from })));
}

/** The edit of a clip that now starts this many frames earlier, or later when negative. What is new at the start plays as it is. */
export function shifted(edit: Stretch[], by: number): Stretch[] {
  const next = sliced(edit, -by);
  const first = next[0];
  if (!first || first.from <= 0) return next;
  // Also where the clip began with a part that is dropped or slow.
  if (first.on && first.speed === 1 && !first.empty && !first.map) return [{ ...first, from: 0 }, ...next.slice(1)];
  return [{ from: 0, to: first.from, view: first.view, speed: 1, on: true }, ...next];
}

/** The edit with its views counted in another cast: the same players, in another order. */
export function recast(edit: Stretch[], was: number[], now: number[]): Stretch[] {
  if (was.join() === now.join()) return edit;
  const to = (view: number) => Math.max(0, now.indexOf(was[view]!));
  return edit.map((s) => ({ ...s, view: to(s.view), ...(s.with && { with: s.with.map(to) }), ...(s.sound !== undefined && { sound: to(s.sound) }), ...(s.only && { only: s.only.map(to) }) }));
}

/** The edit with cuts kept only for players who are on both sides of them, and without those that part nobody and nothing. */
export function tidy(edit: Stretch[]): Stretch[] {
  const out: Stretch[] = [];
  for (const s of edit) {
    const last = out.at(-1);
    const only = last && s.only?.filter((v) => viewsOf(last).includes(v) && viewsOf(s).includes(v));
    if (last && only && !only.length && !last.empty === !s.empty && alike(last, s)) out[out.length - 1] = { ...last, to: s.to };
    else out.push(s.only ? { ...s, only } : s);
  }
  return out;
}

/** The edit with one player's bar cut at a frame, and nobody else's. The same edit when there is nothing to cut, or a cut right there. */
export function cutFor(edit: Stretch[], view: number, frame: number): Stretch[] {
  // Too near another cut for one of its own: that one becomes theirs too.
  const near = edit.findIndex((s, i) => i > 0 && Math.abs(s.from - frame) < MIN_STRETCH);
  if (near > 0) return parted(edit, view, near) ? edit : edit.map((s, i) => (i === near ? { ...s, only: [...(s.only ?? []), view] } : s));
  const s = edit.find((x) => frame >= x.from && frame < x.to);
  if (!s || !viewsOf(s).includes(view) || frame - s.from < MIN_STRETCH || s.to - frame < MIN_STRETCH) return edit;
  return edit.flatMap((x) => (x === s ? [{ ...s, to: frame }, { ...s, from: frame, only: [view] }] : [x]));
}

/** The edit with the cut before stretch k taken out for one player. Everyone else's stays. */
export function uncut(edit: Stretch[], view: number, k: number): Stretch[] {
  const s = edit[k]!;
  const only = (s.only ?? (sameViews(edit[k - 1]!, s) ? viewsOf(s) : [])).filter((v) => v !== view);
  return tidy(edit.map((x) => (x === s ? { ...s, only } : x)));
}

/** The edit with one player's cut before stretch k moved to a frame, between the ends of the two parts it parts. */
export function movedCut(edit: Stretch[], view: number, k: number, frame: number): Stretch[] {
  const from = partOf(edit, view, k - 1).from + MIN_STRETCH, to = partOf(edit, view, k).to - MIN_STRETCH;
  return cutFor(uncut(edit, view, k), view, Math.round(Math.max(from, Math.min(to, frame))));
}

/** A stretch with other views on. */
function showing(s: Stretch, [first, ...others]: number[]): Stretch {
  return { ...s, view: first!, with: others.length ? others : undefined, inset: (others.length > 0 && s.inset) || undefined, sound: s.sound === first || others.includes(s.sound!) ? s.sound : undefined, empty: false };
}

const isSplit = (s: Stretch | undefined): s is Stretch => !!s && screenOf(s) === "split";
function orders(list: number[]): number[][] {
  return list.length < 2 ? [list] : list.flatMap((v, i) => orders(list.filter((_, k) => k !== i)).map((rest) => [v, ...rest]));
}
/** The edit with everyone who stays on a split screen left as near as can be to where they were, when others come and go. What is on side by side in `was` already keeps its places. */
export function arranged(edit: Stretch[], was: Stretch[]): Stretch[] {
  const known = new Set(was.filter(isSplit).map((s) => viewsOf(s).join()));
  const out: Stretch[] = [];
  edit.forEach((s, i) => {
    const views = viewsOf(s);
    if (!isSplit(s) || known.has(views.join())) return void out.push(s);
    const mid = (s.from + s.to) / 2;
    // What plays before it counts first, as that is what is seen to move.
    const like = [out.at(-1), was.find((x) => mid >= x.from && mid < x.to), edit[i + 1]].find((x) => isSplit(x) && viewsOf(x).some((v) => views.includes(v)));
    if (!like) return void out.push(s);
    const there = viewsOf(like), from = boxes(there.length), to = boxes(views.length);
    const middle = ([x, y, w, h]: readonly [number, number, number, number]) => [x + w / 2, y + h / 2] as const;
    const far = (order: number[]) => order.reduce((n, v, k) => {
      const at = there.indexOf(v);
      if (at < 0) return n;
      const [ax, ay] = middle(from[at]!), [bx, by] = middle(to[k]!);
      return n + (ax - bx) ** 2 + (ay - by) ** 2;
    }, 0);
    const best = orders(views).reduce((a, b) => (far(b) < far(a) - 1e-9 ? b : a));
    out.push(best.join() === views.join() ? s : showing(s, best));
  });
  return out;
}

/** The edit with a player on screen from one frame to another, or off it. Whoever is alone somewhere stays there, and a full split and what is dropped are left as they are. `inset`: beside someone who is alone, they are put in a small window. */
export function lay(edit: Stretch[], view: number, from: number, to: number, on: boolean, inset = false): Stretch[] {
  const cuts = new Set(edit.map((s) => s.from));
  const parts = edit.flatMap((s): Stretch[] => {
    const was = viewsOf(s);
    if (s.to <= from || s.from >= to || !s.on || was.includes(view) === on || (on ? was.length >= PANES : was.length < 2)) return [s];
    // What is done to the view that fills the picture never changes the small windows over it: without it one would fill the picture.
    if (insetOf(s) && (on ? !inset : s.view === view)) return [s];
    // What would be left too short on either side goes with it, and so does a part that is too short itself.
    let a = Math.max(s.from, from), b = Math.min(s.to, to);
    if (b - a < MIN_STRETCH) return [s];
    if (a - s.from < MIN_STRETCH) a = s.from;
    if (s.to - b < MIN_STRETCH) b = s.to;
    const part = showing({ ...s, from: a, to: b, ...(on && was.length < 2 && { inset }) }, on ? [...was, view] : was.filter((v) => v !== view));
    // The new cuts are only this player coming or going.
    return [{ ...s, to: a }, a > s.from ? { ...part, only: [] } : part, { ...s, from: b, only: [] }].filter((x) => x.to > x.from);
  });
  const out: Stretch[] = [];
  for (const s of parts) {
    const last = out.at(-1);
    // A cut someone made between two parts that were alike stays.
    const made = s.only ? s.only.length > 0 : cuts.has(s.from) && edit.some((x, i) => x.from === s.from && i > 0 && alike(edit[i - 1]!, x));
    if (last && !made && alike(last, s)) out[out.length - 1] = { ...last, to: s.to };
    else out.push(s);
  }
  return tidy(out);
}

/** Whether a player's part starts (or ends) with stretch k while someone else is on screen too, so it can be trimmed by itself. */
export function hasEdge(edit: Stretch[], view: number, k: number, end: "from" | "to") {
  const s = edit[k]!, next = edit[k + (end === "to" ? 1 : -1)];
  const goesOn = !!next?.on && viewsOf(next).includes(view);
  // The view under small windows has edges of its own (trimMain).
  return s.on && viewsOf(s).length > 1 && !(insetOf(s) && s.view === view) && viewsOf(s).includes(view) && !goesOn;
}

/** The edit with the start or end of a player's part in stretch k moved to a frame. Never past where they are alone, nor so far that nothing is left of it. */
export function trimmed(edit: Stretch[], view: number, k: number, end: "from" | "to", frame: number): Stretch[] {
  const edge = edit[k]![end];
  const by = end === "to" ? -1 : 1;
  let last = k;
  while (!parted(edit, view, end === "to" ? last : last + 1) && edit[last + by]?.on && viewsOf(edit[last + by]).length > 1 && viewsOf(edit[last + by]).includes(view)) last += by;
  const beyond = edit[last + by];
  // Where they are alone beyond it, all of this part can go.
  const spare = beyond?.on && !parted(edit, view, end === "to" ? last : last + 1) && viewsOf(beyond).includes(view) ? 0 : MIN_STRETCH;
  const f = Math.round(frame);
  const inset = insetOf(edit[k]!);
  if (end === "to") {
    const to = Math.max(edit[last]!.from + spare, f);
    return to < edge ? lay(edit, view, to, edge, false) : lay(edit, view, edge, to, true, inset);
  }
  const from = Math.min(edit[last]!.to - spare, f);
  return from > edge ? lay(edit, view, edge, from, false) : lay(edit, view, from, edge, true, inset);
}

/** A player's part that stretch k is in, as far as it goes without a cut. `shared`: someone else is on screen with them all through it, so it can be moved by itself. */
export function partOf(edit: Stretch[], view: number, k: number) {
  let a = k, b = k;
  while (!parted(edit, view, a)) a--;
  while (!parted(edit, view, b + 1)) b++;
  return { from: edit[a]!.from, to: edit[b]!.to, shared: edit.slice(a, b + 1).every((s) => s.on && viewsOf(s).length > 1) };
}

/** The edit with a player's shared part moved to start at a frame, as long as it was, and nobody else moved. */
export function moved(edit: Stretch[], view: number, k: number, frame: number): Stretch[] {
  const { from, to } = partOf(edit, view, k);
  const start = Math.round(Math.max(0, Math.min(edit.at(-1)!.to - (to - from), frame)));
  if (start === from) return edit;
  const there = lay(lay(edit, view, from, to, false), view, start, start + to - from, true, insetOf(edit[k]!));
  // Up against another part of theirs, it stays a part of its own.
  return cutFor(cutFor(there, view, start), view, start + to - from);
}

// The view that fills the picture and the small windows over it are two layers. These change one and leave the other as
// it is, whatever cuts there are in it.

/** The stretches round k that a layer goes on through without a cut of its own, first and last. */
function run(edit: Stretch[], k: number, on: (a: Stretch, b: Stretch, i: number) => boolean) {
  let a = k, b = k;
  while (a > 0 && on(edit[a - 1]!, edit[a]!, a)) a--;
  while (b < edit.length - 1 && on(edit[b]!, edit[b + 1]!, b + 1)) b++;
  return [a, b] as const;
}
/** For how long the view that fills the picture in stretch k does. */
export const mainRun = (edit: Stretch[], k: number) => run(edit, k, (a, b, i) => fills(a) && fills(b) && a.view === b.view && !parted(edit, a.view, i));
/** For how long the small windows of stretch k stay the same. */
export const insetRun = (edit: Stretch[], k: number) => run(edit, k, (a, b, i) => insetOf(a) && insetOf(b) && a.on && b.on && a.with!.join() === b.with!.join() && !a.with!.some((v) => parted(edit, v, i)));

/** The small windows of a stretch once the view in one of them fills the picture instead. That window goes, or has whoever was under it where they are in one beside the view in `like` too. */
const freedOf = (s: Stretch, view: number, like: Stretch) => (s.with ?? []).flatMap((v) => (v !== view ? [v] : (like.with ?? []).includes(s.view) ? [s.view] : []));

/** The edit with a view filling the picture from one frame to another. The small windows stay, and where the view is in one, so does what is under it. `like`: a stretch of the view's that is dragged over them, so it comes out of its small window there. */
export function setMain(edit: Stretch[], from: number, to: number, view: number, like?: Stretch): Stretch[] {
  return tidy(edit.flatMap((s): Stretch[] => {
    if (s.to <= from || s.from >= to || !fills(s) || s.view === view || (!like && viewsOf(s).includes(view))) return [s];
    let a = Math.max(s.from, from), b = Math.min(s.to, to);
    if (a - s.from < MIN_STRETCH) a = s.from;
    if (s.to - b < MIN_STRETCH) b = s.to;
    if (b <= a) return [s];
    const small = like && viewsOf(s).includes(view) ? freedOf(s, view, like) : s.with;
    const part: Stretch = { ...s, from: a, to: b, view, with: small?.length ? small : undefined, inset: (!!small?.length && s.inset) || undefined, sound: s.sound === s.view ? undefined : s.sound, ...(a > s.from ? { only: [] } : like && a > from && { only: (s.only ?? []).filter((v) => v !== view) }) };
    return [{ ...s, to: a }, part, { ...s, from: b, only: [] }].filter((x) => x.to > x.from);
  }));
}
/** The edit without the cut at a frame, as far as it is the main view's. */
const freed = (edit: Stretch[], at: number) => edit.map((s, k) => (k && s.from === at && fills(s) && fills(edit[k - 1]) ? { ...s, only: (s.only ?? []).filter((v) => v !== s.view && v !== edit[k - 1]!.view) } : s));

/** Whether the main view changes between stretch k and the one before, where there are small windows on either side. */
export const mainCut = (edit: Stretch[], k: number) => fills(edit[k - 1]) && fills(edit[k]) && edit[k - 1]!.view !== edit[k]!.view && (insetOf(edit[k - 1]!) || insetOf(edit[k]!));
/** The edit with the main view's change before stretch k moved to a frame. The small windows are left where they are, but for one of the view that is dragged over it. */
export function trimMain(edit: Stretch[], k: number, frame: number): Stretch[] {
  const a = edit[k - 1]!, b = edit[k]!;
  const first = edit[mainRun(edit, k - 1)[0]]!.from, last = edit[mainRun(edit, k)[1]]!.to;
  const f = Math.round(Math.max(first + MIN_STRETCH, Math.min(last - MIN_STRETCH, frame)));
  if (f === b.from) return edit;
  const free = freed(edit, b.from);
  return f < b.from ? setMain(free, f, b.from, b.view, b) : setMain(free, b.from, f, a.view, a);
}

/** Whether small windows are over the main view of stretch k, or over what is beside it, so it has to be changed as a layer. */
export function layered(edit: Stretch[], k: number) {
  if (!fills(edit[k])) return false;
  const [a, b] = mainRun(edit, k);
  return edit.slice(Math.max(0, a - 1), b + 2).some(insetOf);
}
/** The edit with the main view of stretch k moved to start at a frame, as long as it was. Those before and after it fill in. With only one of them, its other end stays, so it gets longer or shorter. */
export function moveMain(edit: Stretch[], k: number, frame: number): Stretch[] {
  const [a, b] = mainRun(edit, k);
  const before = edit[a - 1], after = edit[b + 1];
  if (!fills(before) && !fills(after)) return edit;
  if (!fills(after)) return trimMain(edit, a, frame);
  if (!fills(before)) return trimMain(edit, b + 1, frame + edit[b]!.to - edit[a]!.from);
  const from = edit[a]!.from, to = edit[b]!.to, { view } = edit[k]!;
  const least = edit[mainRun(edit, a - 1)[0]]!.from + MIN_STRETCH, most = edit[mainRun(edit, b + 1)[1]]!.to - MIN_STRETCH - (to - from);
  const start = Math.round(Math.max(least, Math.min(most, frame)));
  if (start === from) return edit;
  const free = freed(freed(edit, from), to);
  const filled = start > from ? setMain(free, from, start, before.view, before) : setMain(free, start + to - from, to, after.view, after);
  return setMain(filled, start, start + to - from, view, edit[k]!);
}
