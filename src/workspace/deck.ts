import { useEffect, useRef, useSyncExternalStore } from "react";
import { CUE, Mix } from "../player/sound";
import { FPS, View } from "../player/view";
import { drawMinimap } from "../map/minimap";
import { mapState } from "../map/state";
import { partIn } from "../map/range";
import { clock, closes, foundEnd, foundStart, isDead, knownBy, lanedOrder, LONGEST, MADE, named, nextId, pausesIn, recordingTime, secondsIn, TEAMS, tickAfter, waits, type Kind, type Match, type Moment, type Player, type Sides } from "./match";
import { drawOverlay, overlay, type Event, type Logos } from "./overlay";
import { arranged, cutFor, fills, holdsOf, insetOf, insetRun, lay, layered, mainCut, mainRun, MIN_STRETCH, moved, moveMain, movedCut, parted, partOf, recast, relaid, resized, sameViews, setMain, shifted, sliced, soundOf, tidy, trimMain, trimmed, uncut, withHolds } from "./lanes";
import { PANES, Panes, Rise, TITLE, type Box, type Placed } from "./split";
import type { Work } from "./work";

// The one clock behind every look: it plays the edit, and the video, map, items and timelines all follow it.
// It lives outside React. React is told when a choice changes; anything that moves every frame uses useFrame.

/** A freeze frame: one frame of the clip that stays on screen for a while before it goes on. */
export interface Hold {
  at: number;
  /** For how many frames. */
  long: number;
  /** With the whole map in the middle. */
  map?: boolean;
}

export interface Stretch {
  /** Frames of the clip, `to` not included. */
  from: number;
  to: number;
  /** Which of the clip's views. */
  view: number;
  /** Views beside it on a split screen, in the order they were added. `view` is the one named. */
  with?: number[];
  /** The first fills the picture, and those beside it are small windows over the map. */
  inset?: boolean;
  /** Which of them is heard on a split screen. Left out: the first that can be. */
  sound?: number;
  speed: number;
  on: boolean;
  /** Nobody is picked for it, so it plays on the map. `view` is who it had, for the panels beside it. */
  empty?: boolean;
  /** Whose bars the cut before it parts. None: it is only someone coming or going. Left out: everyone's, when the same views are on both sides. */
  only?: number[];
  /** With the whole map in the middle of the picture. */
  map?: boolean;
  /** The freeze frames in it. */
  holds?: Hold[];
}

export const SPEEDS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2];
/** Slow motion for watching only: a step slower each time, then back to normal. */
const SLOW = [1, 0.5, 0.25, 0.1];
/** What the slow motion button makes: this many frames, at this speed. Both can be changed after. */
const SLOW_PART = 2 * FPS;
/** Seconds the minimap takes to grow over the picture before a wait to respawn, and to shrink after it. */
const GROW = 0.7;
const SLOW_SPEED = 0.5;
/** How long a freeze frame is when it is made, and the shortest and longest it can be dragged to. */
const HOLD = 3 * FPS;
const HOLDS = [FPS / 5, 60 * FPS] as const;
/** A view for each player of the match at most. */
export const VIEWS = 12;

/** Frames a sequence can go on by without a jump: the decoders have about as many ready. */
const STRIDE = 8;

/** The ID of a moment that was given other times, until it is kept. No other has it. */
const EARLY = -Infinity;

/** A cut on a clip that can have been made longer or shorter since. */
function fit(cut: Stretch[] | undefined, length: number): Stretch[] {
  const all = (cut ?? []).filter((s) => s.from < length).map((s) => (s.to > length ? { ...s, to: length } : s));
  const last = all.at(-1);
  const end = last?.to ?? 0;
  if (end === length) return all;
  if (last?.on && last.speed === 1) return [...all.slice(0, -1), { ...last, to: length }];
  return [...all, { from: end, to: length, view: last?.view ?? 0, ...(last?.with && { with: last.with }), ...(last?.inset && { inset: true }), ...(last?.sound !== undefined && { sound: last.sound }), speed: 1, on: true }];
}

type Surface = { canvas: HTMLCanvasElement; show: "program" | number };

/** The side of the player on screen, one side whoever is on screen, or everyone. */
export type Sight = "player" | 0 | 1 | "all";

export class Deck {
  moment: Moment;
  playing = false;
  loop = true;
  /** Every recorded view at once, instead of the one the edit picks. */
  grid = false;
  /** Whose eyes the maps are seen through. */
  sight: Sight = localStorage.getItem("pov") === "off" ? "all" : "player";
  edit: Stretch[] = [];
  /** The frame on screen. */
  shown = 0;
  length = 0;
  /** Player slots by view: those in the clip as it has them, then everyone else in the match, whose views can be recorded too. What is saved goes by the places in it, so they never change. */
  cast: number[] = [];
  /** Frames the match was paused in, `to` not included. They keep their place, so every view still lines up, and are never played. */
  pauses: [number, number][] = [];
  /** Over the speed of every stretch, without touching the edit. */
  rate = 1;
  /** Called when the edit has played to its end. Never when it loops. */
  onEnd: (() => void) | null = null;
  /** Called on each change to the edit. */
  onCut: (() => void) | null = null;
  error: string | null = null;
  /** The moment's recordings are being opened. They are put up all at once. */
  loading = false;
  /** Stays where it is while they are, instead of playing on the map until then. */
  patient = false;
  /** One per view. */
  colours: string[] = Array<string>(VIEWS).fill("#fff");
  font = "sans-serif";
  sides: Sides = TEAMS;
  logos: Logos = [null, null];
  event: Event | null = null;
  eventLogo: string | null = null;
  /** The side whose views are listed and in the grid. Null: both. */
  team: 0 | 1 | null = null;

  /** The players' bars that were clicked, each by a frame in it. */
  private marks: { view: number; frame: number }[] = [];

  private pos = 0;
  /** Frames into the freeze frame that is on screen. 0: it is only about to begin. */
  private into = 0;
  /** The same, for where a jump goes. */
  private landing = 0;
  private want: number | null = null;
  private inflight: number | null = null;
  /** By place in the cast. Null: not recorded, so that player is on the map only. */
  private views: (View | null)[] = [];
  private undos: Stretch[][] = [];
  private redos: Stretch[][] = [];
  private listeners = new Set<() => void>();
  private frames = new Set<(tick: number, frame: number) => void>();
  private surfaces = new Set<Surface>();
  private version = 0;
  private dirty = true;
  private failures = 0;
  private retry = 0;
  private before = 0;
  private raf = 0;
  private panes = new Panes();
  private rise = new Rise();
  private mix = new Mix();
  /** In a sequence: the frame it last asked for, and when to try again after a decoder failed. */
  private asked = -1;
  private again = 0;
  /** Goes up each time a moment is opened, the same one again included. */
  opens = 0;

  constructor(readonly match: Match, readonly work: Work, moment?: Moment) {
    const big = [...match.moments].sort((a, b) => b.size - a.size || b.people.length - a.people.length);
    this.moment = moment ?? big[0]!;
    this.open(this.moment);
  }

  /** Runs the clock while the workspace is on screen. The match has to have a moment. */
  start() {
    this.before = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      this.step(Math.max(0, Math.min(100, now - this.before)));
      this.before = now;
    };
    this.raf = requestAnimationFrame(loop);
    // No frames are asked for while the window is minimised, so the sound would go on alone.
    const hidden = () => document.hidden && this.hush();
    document.addEventListener("visibilitychange", hidden);
    const still = overlay.subscribe(() => {
      this.dirty = true;
      // Whether the picture is shown at all can depend on the minimap.
      this.changed();
    });
    return () => {
      cancelAnimationFrame(this.raf);
      document.removeEventListener("visibilitychange", hidden);
      still();
      this.playing = false;
      this.hush();
    };
  }

  /** Who played and in which tournament, as the site calls them. `names`: the players', by account. */
  dress(sides: Sides, logos: Logos, names: Record<string, string>, event: Event | null, eventLogo: string | null) {
    if (sides.every((s, i) => s === this.sides[i]) && logos.every((l, i) => l === this.logos[i]) && names === this.names && event === this.event && eventLogo === this.eventLogo) return;
    this.sides = sides;
    this.logos = logos;
    this.names = names;
    this.event = event;
    this.eventLogo = eventLogo;
    this.dirty = true;
  }

  /** A recording of one of the clip's views, in place of any it had. */
  setView(i: number, view: View) {
    this.setViews(new Map([[i, view]]));
  }
  /** Recordings of several of them, by their place in the clip. */
  setViews(all: ReadonlyMap<number, View>) {
    for (const i of all.keys()) this.views[i]?.close();
    this.views = this.cast.map((_, k) => all.get(k) ?? this.views[k] ?? null);
    this.seek(this.want ?? this.inflight ?? this.shown);
    this.inflight = null;
    this.asked = -1;
    this.changed();
  }
  /** Starts on a view with a video, when the one it would start on has none and nobody has cut or picked anything yet. */
  startOn(views: number[]) {
    if (this.work.cut(this.moment) || views.includes(this.stretch.view) || this.hasView(this.stretch.view) || !views.length) return;
    this.edit = [{ ...this.edit[0]!, view: Math.min(...views) }];
    this.dirty = true;
    this.changed();
  }
  clearViews() {
    for (const v of this.views) v?.close();
    this.views = [];
    this.asked = -1;
    this.panes.reset();
    this.rise.reset();
    this.grid = false;
    this.error = null;
    this.failures = 0;
    clearTimeout(this.retry);
    this.retry = 0;
    this.seek(this.want ?? this.inflight ?? this.shown);
    this.changed();
  }
  setLoading(on: boolean) {
    this.loading = on;
    this.changed();
  }
  /** Whether the frame that was last asked for is on screen. */
  get settled() {
    return this.want === null && this.inflight === null;
  }
  fail(why: string) {
    this.error = why;
    this.changed();
  }

  // What is on

  get hasVideo() {
    return this.views.some(Boolean);
  }
  hasView(i: number) {
    return !!this.views[i];
  }
  /** Whether a view was recorded, but not to the end: the clip was extended since. What comes after the replay is closed can't be. */
  isShort(i: number, length = this.length) {
    return !!this.views[i] && this.views[i].length < Math.min(length, this.frameOf(closes(this.match)));
  }
  /** Whether a view is from the recording of another clip, so there is none of this one to go on from. */
  isLent(i: number) {
    return !!this.views[i]?.lent;
  }
  /** Whether the start of the clip is missing from a view's recording: the clip starts earlier since, or they were only recorded where it was extended. */
  isLate(i: number) {
    return !!this.views[i]?.since && !this.isLent(i);
  }
  /** Whether a view's recording has nothing yet of some of the middle of the clip: it was joined from those of clips that were merged. */
  isHoled(i: number) {
    return !!this.views[i]?.gaps.length && !this.isLent(i);
  }
  /** Whether a view is recorded before and after this, but not here. */
  private inGap(i: number) {
    return !!this.views[i]?.gaps.some(([a, b]) => this.shown >= a && this.shown < b);
  }
  /** Whether a view's recording starts after this. */
  private unbegun(i: number) {
    return !!this.views[i] && this.shown < this.views[i].since;
  }
  /** Whether a player had a part in the clip, and wasn't only pulled in. */
  inClip(i: number) {
    return i < this.moment.people.length;
  }
  /** The tick a view was recorded from, for one that is the clip's own. */
  begins(i: number) {
    return this.views[i] && !this.views[i].lent ? this.tickOf(this.views[i].begins) : null;
  }
  /** Seconds it takes to record a view for a clip that starts at `from` instead: only what that adds. */
  addingBefore(i: number, from: number) {
    return recordingTime(this.match, this.match.players[this.cast[i]!]!, from, this.isLent(i) ? this.moment.to : (this.begins(i) ?? this.moment.from));
  }
  /** Seconds it takes to record a view for a clip that is extended to `length`: only what that adds. */
  adding(i: number, length: number) {
    return this.views[i] ? this.missing(i, length) : recordingTime(this.match, this.match.players[this.cast[i]!]!, this.moment.to, this.tickOf(length));
  }
  /** Seconds it takes to record what a view is missing. All of it when it is complete, as then it is recorded again. */
  missing(i: number, length = this.length) {
    const time = (from: number, to: number) => recordingTime(this.match, this.match.players[this.cast[i]!]!, from, to);
    const all = time(this.startsAt, this.tickOf(length));
    if (!this.views[i] || this.views[i].lent || !(this.isShort(i, length) || this.isLate(i) || this.isHoled(i))) return all;
    const gaps = this.views[i].gaps.reduce((n, [a, b]) => n + time(this.tickOf(a), this.tickOf(b)), 0);
    return (this.isLate(i) ? time(this.startsAt, this.begins(i)!) : 0) + gaps + (this.isShort(i, length) ? time(this.tickOf(this.views[i].length), this.tickOf(length)) : 0);
  }
  /** Whether a view was recorded with its sound. */
  hasSound(i: number) {
    return !!this.views[i]?.sound;
  }
  /** The view that is heard, also in the grid: twelve at once would be noise. */
  get heard() {
    return this.heardIn(this.stretch, this.shown);
  }
  /** The view chosen to be heard here. Null: none was, so it is the first that can be. */
  get chosenSound() {
    const sound = soundOf(this.stretch);
    return sound !== undefined && this.hasSound(sound) ? sound : null;
  }
  /** On a split screen the one that was chosen, or else the first with sound at that frame: one can be waiting to respawn, or recorded without any. */
  private heardIn(s: Stretch, frame: number) {
    const main = Math.min(s.view, this.cast.length - 1);
    const on = this.viewsOf(s);
    if (on.length < 2) return main;
    const chosen = soundOf(s);
    if (chosen !== undefined && this.hasSound(chosen)) return chosen;
    const all = on.filter((i) => this.hasSound(i));
    return all.find((i) => this.views[i]!.shows(frame)) ?? all[0] ?? main;
  }
  /** Chooses who is heard on a split screen, for as far as their part goes. Null: whoever can be. */
  setSound(view: number | null) {
    const k = this.edit.indexOf(this.stretch);
    if (this.on.length < 2 || view === this.chosenSound) return;
    const { from, to } = partOf(this.edit, view ?? this.heard, k);
    this.set(this.edit.map((s) => (s.from >= from && s.to <= to ? { ...s, sound: view ?? undefined } : s)));
  }
  /** The view the edit picks. */
  private get main() {
    return Math.min(this.stretch.view, this.cast.length - 1);
  }
  private reaches(i: number) {
    return !!this.views[i]?.shows(this.shown);
  }
  /** Whether a view was recorded here, but left out: the player waits to respawn. */
  private waiting(i: number) {
    return !!this.views[i] && this.shown < this.views[i].length && !this.unbegun(i) && !this.inGap(i) && !this.reaches(i);
  }
  /** Whether recording the player on screen would give the video that is missing here. */
  get canRecord() {
    return !this.loading && this.picked !== null && !this.waiting(this.main) && !this.closed;
  }
  /** Whether Deadlock has closed the replay by here. */
  private get closed() {
    return this.shown >= this.frameOf(closes(this.match));
  }
  /** Whether there is video of what is on: the player the edit picks, or any in the grid. */
  get showsVideo() {
    return this.grid ? this.gridded.some((i) => this.reaches(i)) : this.on.some((i) => this.reaches(i)) || this.grown > 0;
  }
  /** How far the minimap is grown over the picture, 0 to 1: all of it while the player on screen waits to respawn. By the
   *  clip's own frames, so it is the same however it is played. Trimmed recordings have nothing under it by then. */
  private get grown() {
    const i = this.on[0];
    if (this.grid || !overlay.map || i === undefined || !this.fills || !this.views[i] || this.unbegun(i) || this.shown >= this.views[i].length) return 0;
    if (this.waiting(i)) return 1;
    const { match, moment, tick } = this;
    const view = this.views[i];
    const long = GROW * match.tps;
    // The video comes back a little after the player does.
    const all = waits(match, match.players[this.cast[i]!]!, moment.from, moment.to).map(([a, b]) => [a, Math.max(b, this.tickOf(view.after(this.frameOf(b))))] as const);
    const most = Math.max(0, ...all.map(([a, b]) => Math.min(1, 1 - (a - tick) / long, 1 - (tick - b) / long)));
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return most < 1 ? 0 : 1;
    return most * most * (3 - 2 * most);
  }
  /** Why there is no video of the player on screen. */
  get noVideo() {
    if (this.stretch.empty) return "Nobody is picked here";
    if (this.pauseAt(this.shown)) return "The match was paused here";
    if (this.waiting(this.main)) return `${this.player.hero} is waiting to respawn`;
    if (this.unbegun(this.main)) return `${this.player.hero}'s recording starts after this`;
    if (this.inGap(this.main)) return `${this.player.hero}'s view isn't recorded here yet`;
    if (this.loading) return "Loading the recordings";
    if (this.closed) return "Deadlock closes the replay before this";
    return this.hasView(this.main) ? `${this.player.hero}'s recording ends before this` : `${this.player.hero}'s view isn't recorded`;
  }
  private decoded(n: number) {
    return this.views.every((v) => !v || n >= v.length || v.has(n));
  }
  /** The views in order: the opening's by the lanes that were played, others' as they had a part in it. Only for lists: what is saved goes by the cast, which stays as it is. Those who were pulled in come last: they have a recording, or are in the edit. */
  get inOrder() {
    const all = this.cast.map((_, i) => i).filter((i) => this.inClip(i));
    if (this.moment.kind === "opening") this.byLane(all);
    return [...all, ...this.others.filter((i) => this.hasView(i) || this.edit.some((s) => this.viewsOf(s).includes(i)))];
  }
  /** Everyone who isn't in the clip, by side and lane. */
  get others() {
    return this.byLane(this.cast.map((_, i) => i).filter((i) => !this.inClip(i)));
  }
  private byLane(views: number[]) {
    const order = lanedOrder(this.match);
    return views.sort((a, b) => order.indexOf(this.cast[a]!) - order.indexOf(this.cast[b]!));
  }
  /** The views as they are listed and numbered: the recorded ones first. */
  get ranked() {
    const all = this.inOrder;
    return [...all.filter((i) => this.hasView(i)), ...all.filter((i) => !this.hasView(i))];
  }
  /** Those of the side that is picked. */
  get listed() {
    return this.ranked.filter((i) => this.team === null || this.match.players[this.cast[i]!]!.team === this.team);
  }
  /** Those in the grid: the recorded ones who are alive now. All of them when nobody is, rather than an empty screen. One whose recording starts later comes in then. */
  get gridded() {
    const recorded = this.listed.filter((i) => this.hasView(i));
    const begun = recorded.filter((i) => !this.unbegun(i));
    const all = begun.length ? begun : recorded;
    const alive = all.filter((i) => !isDead(this.match.players[this.cast[i]!]!, this.tick));
    return alive.length ? alive : all;
  }
  get at() {
    return this.edit.findIndex((s) => this.shown >= s.from && this.shown < s.to);
  }
  get stretch() {
    return this.edit[Math.max(0, this.at)]!;
  }
  /** The view the edit has here. Null: nobody's. */
  get picked() {
    return this.stretch.empty ? null : this.stretch.view;
  }
  /** The views a stretch has on screen, the one named first. None when nobody is picked. */
  viewsOf(s: Stretch): number[] {
    if (s.empty) return [];
    return [...new Set([s.view, ...(s.with ?? [])].map((i) => Math.min(i, this.cast.length - 1)))].slice(0, PANES);
  }
  /** Every view the edit has on screen somewhere, without what is dropped. */
  get used() {
    return [...new Set(this.edit.filter((s) => s.on).flatMap((s) => this.viewsOf(s)))];
  }
  /** The views the edit has on screen here: several on a split screen. */
  get on() {
    return this.viewsOf(this.stretch);
  }
  /** The players in small windows over the map here. */
  get insets() {
    return insetOf(this.stretch) ? this.on.slice(1) : [];
  }
  /** Whether one view fills the picture: it is alone, or the others are small over it. */
  get fills() {
    return this.on.length === 1 || insetOf(this.stretch);
  }
  /** Whether a view is lit: on screen here, and not only as one of the grid. */
  isOn(i: number) {
    return !this.grid && this.on.includes(i);
  }
  get tick() {
    return this.tickOf(this.shown);
  }
  get player() {
    return this.match.players[this.cast[Math.min(this.stretch.view, this.cast.length - 1)]!]!;
  }
  tickOf(frame: number) {
    return this.moment.from + (frame * this.match.tps) / FPS;
  }
  frameOf(tick: number) {
    return Math.round(((tick - this.moment.from) / this.match.tps) * FPS);
  }
  private pauseAt(frame: number) {
    return this.pauses.find(([from, to]) => frame >= from && frame < to);
  }
  /** The first frame from one on that is played: kept in the edit, and not in a pause of the match. -1: none is left. */
  private playable(frame: number): number {
    const s = this.edit.find((x) => x.on && x.to > frame);
    if (!s) return -1;
    const at = Math.max(frame, s.from);
    const pause = this.pauseAt(at);
    return pause ? this.playable(pause[1]) : at;
  }

  // Freeze frames. A timeline has room for each, after the frame it holds, so places on it aren't frames of the clip.

  get holds() {
    return holdsOf(this.edit);
  }
  private holdAt(frame: number) {
    return this.edit.find((s) => frame >= s.from && frame < s.to)?.holds?.find((h) => h.at === frame);
  }
  /** The freeze frame the playhead is in. */
  get holding() {
    return this.into > 0 ? this.holdAt(this.shown) : undefined;
  }
  /** Whether there is some of a freeze frame left to play before the clip goes on. */
  private get waits() {
    const h = this.holdAt(this.shown);
    return !!h && this.stretch.on && !this.pauseAt(h.at) && this.into < h.long;
  }
  /** How long a timeline is, in frames. */
  get span() {
    return this.length + this.holds.reduce((n, h) => n + h.long, 0);
  }
  /** Where a frame starts on a timeline, in frames. */
  place(frame: number) {
    return frame + this.holds.reduce((n, h) => (h.at < frame ? n + h.long : n), 0);
  }
  /** The same as a share of the whole, 0 to 1. */
  share(frame: number) {
    return this.place(frame) / this.span;
  }
  /** Where the playhead is on a timeline, 0 to 1. */
  get spot() {
    return (this.place(this.shown) + (this.holding ? this.into : 0)) / this.span;
  }
  /** What is at a place on a timeline, 0 to 1. `into`: how far into a freeze frame. */
  under(share: number): { frame: number; into: number } {
    const place = share * this.span;
    let before = 0;
    for (const h of this.holds) {
      const start = h.at + 1 + before;
      if (place < start) return { frame: Math.min(h.at, place - before), into: 0 };
      if (place < start + h.long) return { frame: h.at, into: Math.max(1, place - start) };
      before += h.long;
    }
    return { frame: place - before, into: 0 };
  }
  /** The frame a share of a timeline further on than another. */
  along(frame: number, by: number) {
    return this.under(this.share(frame) + by).frame;
  }
  seekTo(share: number) {
    const { frame, into } = this.under(share);
    this.seek(frame, into);
  }
  /** The last frame of the selected part, or else of the stretch the playhead is in. Not one in a pause of the match. */
  private get endFrame() {
    const at = (this.selected?.to ?? this.stretch.to) - 1;
    return (this.pauseAt(at)?.[0] ?? at + 1) - 1;
  }
  /** The freeze frame the button takes out: the one the playhead is in, or the one at the end. */
  get frozen() {
    return this.holding ?? this.holdAt(this.endFrame);
  }
  get canFreeze() {
    const s = this.edit.find((x) => this.endFrame >= x.from && this.endFrame < x.to);
    return !!this.frozen || !!s?.on;
  }
  /** Holds the last frame of what is selected, or of the stretch the playhead is in, and goes there. Where there is one already, it is taken out. */
  freeze() {
    if (!this.canFreeze) return;
    if (this.frozen) return this.thaw(this.frozen.at);
    const at = this.endFrame;
    const map = this.edit.find((s) => at >= s.from && at < s.to)?.map;
    this.playing = false;
    // So what is done next is to the freeze frame.
    this.marks = [];
    this.set(this.edit, [...this.holds, { at, long: HOLD, ...(map && { map }) }]);
    this.seek(at, 1);
  }
  /** Takes out the freeze frame of a frame. */
  thaw(at: number) {
    this.set(this.edit, this.holds.filter((h) => h.at !== at));
  }
  setHold(at: number, long: number, first: boolean) {
    const next = this.holds.map((h) => (h.at === at ? { ...h, long: Math.round(Math.max(HOLDS[0], Math.min(HOLDS[1], long))) } : h));
    if (first) this.set(this.edit, next);
    else this.put(this.edit, next);
  }

  /** Whether the whole map is up in the middle of the picture here. */
  get mapUp() {
    return !!(this.holding ?? this.stretch).map;
  }
  /** Puts the whole map in the middle, or takes it away: for the freeze frame the playhead is in, all the selected parts, or else its stretch. */
  flipMap() {
    const { holding } = this;
    const map = !this.mapUp || undefined;
    if (holding) return this.set(this.edit, this.holds.map((h) => (h.at === holding.at ? { ...h, map } : h)));
    const of = this.speeding;
    this.set(this.edit.map((s) => (of.includes(s) ? { ...s, map } : s)));
  }

  clock(frame = this.shown) {
    return clock(this.match, this.tickOf(frame));
  }

  // Moving

  open(m: Moment) {
    this.opens++;
    this.panes.reset();
    this.rise.reset();
    this.marks = [];
    this.merging = [];
    this.anchor = null;
    this.moment = m;
    this.cast = this.castOf(m);
    this.length = this.frameOf(m.to);
    this.pauses = pausesIn(this.match, m.from, m.to).map(([a, b]): [number, number] => [this.frameOf(a), this.frameOf(b)]).filter(([a, b]) => a < b);
    const cut = fit(this.work.cut(m), this.length);
    this.edit = withHolds(cut, holdsOf(cut));
    this.undos = [];
    this.redos = [];
    this.playing = false;
    this.seek(this.pauseAt(0)?.[1] ?? 0);
    this.changed();
  }
  private castOf(m: Moment) {
    return [...new Set([...m.people, ...this.match.players.map((p) => p.slot)])].slice(0, VIEWS);
  }
  /** Another object and another list, as what is on screen is kept until they change. */
  private swap(m: Moment, next: Moment) {
    const swap = (list: Moment[]) => (list.includes(m) ? list.map((x) => (x === m ? next : x)) : list);
    this.match.moments = swap(this.match.moments);
    this.match.own = swap(this.match.own);
  }
  /** Has the clip start and end elsewhere. It stays the clip it is, with its cut on the same ticks of the match, and so does the playhead. */
  retime(from: number, to: number): Moment {
    const { moment: now, work } = this;
    const base = now.early ?? now;
    const was = { moment: now, edit: this.edit };
    const cut = !this.whole || !!work.cut(now) || !!work.cut(base);
    const written = now.early ? work.note(now) : "";
    const first = foundStart(base), last = foundEnd(base);
    const { foundFrom: _, foundTo: __, ...rest } = base;
    const next: Moment = { ...rest, from, to, ...(from !== first && { foundFrom: first }), ...(to !== last && { foundTo: last }) };
    const { tick } = this;
    this.swap(base, next);
    this.match.moments = [...this.match.moments].sort((a, b) => a.from - b.from);
    if (written) work.setNote(next, written);
    if (cut) work.setCut(next, fit(this.carried(was, next), Math.round(((to - from) / this.match.tps) * FPS)));
    this.open(next);
    this.seek(this.frameOf(tick));
    this.changed();
    return next;
  }
  /** Goes to a tick of the match. One before the clip pulls the clip's start back to it, as far as a clip can be long. */
  goTo(tick: number) {
    if (tick < this.moment.from) this.pullBack(tick);
    this.seek(this.frameOf(tick));
    this.changed();
  }
  private pullBack(tick: number) {
    const { match, moment: { to, framed } } = this;
    const base = this.moment.early ?? this.moment;
    // Whole seconds, so what was cut keeps its frames.
    let back = Math.ceil((base.from - tick) / match.tps);
    const start = () => Math.max(match.first, Math.round(base.from - back * match.tps));
    while (back > 0 && secondsIn(match, start(), to) > LONGEST) back--;
    const from = start();
    if (from >= this.moment.from) return;
    this.carry(this.draft(base, from, to, framed));
  }
  /** A moment with other times, which isn't one of the match's yet. */
  private draft(base: Moment, from: number, to: number, framed = false): Moment {
    const { foundFrom: _, foundTo: __, of: ___, known: ____, ...rest } = base;
    return { ...rest, id: EARLY, from, to, early: base, ...(framed && { framed }) };
  }
  /** What was open when an end of the window was taken hold of: each move is worked out from it. */
  private grabbed: { moment: Moment; edit: Stretch[]; whole: boolean } | null = null;
  /** Drags an end of the window on the strip of the match, and shows the match there. The clip stays as it is: this is where a new one would be. */
  dragEnd(end: "from" | "to", tick: number, first: boolean) {
    const { match } = this;
    if (first || !this.grabbed) this.grabbed = { moment: this.moment, edit: this.edit, whole: this.whole };
    const base = this.moment.early ?? this.moment;
    let { from, to } = this.grabbed.moment;
    if (end === "to") to = Math.round(Math.max(from + match.tps, Math.min(closes(match), tickAfter(match, from, LONGEST), tick)));
    else {
      from = Math.round(Math.min(to - match.tps, Math.max(match.first, tick)));
      while (secondsIn(match, from, to) > LONGEST) from += Math.ceil(match.tps / 4);
    }
    if (from !== this.moment.from || to !== this.moment.to) {
      if (from === base.from && to === base.to) this.open(base);
      else this.carry(this.draft(base, from, to, true), this.grabbed);
    }
    this.toEnd(end);
  }
  /** Goes to the start or the end of the clip. */
  toEnd(end: "from" | "to") {
    this.playing = false;
    this.seek(end === "from" ? 0 : this.length - 1);
    this.changed();
  }
  /** Puts the window back on the clip it was dragged from. */
  resetWindow() {
    if (this.moment.early) this.open(this.moment.early);
  }
  /** Makes a clip of the window, whatever else is there: one can lie over another, with other people in it. It starts with those who did something in it. */
  newClip(): Moment {
    const { match, moment: { from, to, early, people } } = this;
    const who = partIn(match, mapState(this), { from, to });
    const written = early ? this.work.note(this.moment) : "";
    const made = this.add({ kind: MADE, kinds: [MADE], multikills: [], title: "New clip", team: null, size: 0, from, to, people: who.length ? who : [...people] }, true);
    if (written) this.work.setNote(made, written);
    // Only what was cut in the window itself: the cut of the clip it was dragged from is that clip's.
    if (early && this.canUndo) this.carry(made);
    else this.open(made);
    return made;
  }
  /** Where a recording of the clip starts: at the playhead, while that is before the start it was found with. */
  get startsAt() {
    const { early, from, framed } = this.moment;
    return early && !framed && this.tick < early.from ? Math.round(this.tick) : from;
  }
  /** Gives the clip the times the window was dragged to, from where a recording starts. Null when it wasn't. */
  keepEarly(): Moment | null {
    return this.moment.early ? this.retime(this.startsAt, this.moment.to) : null;
  }
  /** A cut as it is for a moment with other times. */
  private carried(was: { moment: Moment; edit: Stretch[] }, next: Moment) {
    return recast(shifted(was.edit, Math.round(((was.moment.from - next.from) / this.match.tps) * FPS)), this.castOf(was.moment), this.castOf(next));
  }
  /** Opens the same clip with other times, with its cut in place. `was`: the clip and the cut that are carried. */
  private carry(next: Moment, was: { moment: Moment; edit: Stretch[]; whole: boolean } = { moment: this.moment, edit: this.edit, whole: this.whole }) {
    const { whole } = was;
    const edit = this.carried(was, next);
    if (next.early) {
      // Of the one pulled back before this, unless it is this one, pulled back further.
      const note = this.moment.early ? this.work.note(this.moment) : "";
      this.work.forget(next);
      if (note) this.work.setNote(next, note);
    }
    this.open(next);
    if (this.work.cut(next)) return;
    const cut = fit(edit, this.length);
    if (whole) this.edit = cut;
    else this.put(cut, holdsOf(cut));
    this.changed();
  }
  /** Adds one made by hand to the match's moments. The same one again is the one there is. `another`: it is one more, beside any with the same times. */
  add(m: Omit<Moment, "id">, another = false): Moment {
    const { match } = this;
    const had = (known: number | undefined) => match.moments.find((x) => x.kind === m.kind && foundStart(x) === m.from && foundEnd(x) === m.to && knownBy(x) === known);
    let known = knownBy(m);
    const same = had(known);
    if (same && !another) return same;
    // No player's slot is as high as these.
    while (had(known)) known = Math.max(99, known!) + 1;
    const made: Moment = { ...m, id: nextId(match), ...(known !== m.people[0] && { known }) };
    // An ID can be one that was let go of.
    this.work.forget(made);
    match.moments = [...match.moments, made].sort((a, b) => a.from - b.from);
    this.changed();
    return made;
  }
  /** A way back to the moments as they are now, after some are put in the place of others. */
  private undoer() {
    const { moment, match: { moments, own } } = this;
    return () => {
      this.match.moments = moments;
      this.match.own = own;
      this.open(moment);
      this.work.touch();
    };
  }
  /** Gives a moment other people, and its cut stays on the players it was on. It is known by what it was. */
  setPeople(m: Moment, people: number[]): Moment {
    const next: Moment = { ...m, people, known: knownBy(m) };
    const cut = this.work.cut(m);
    this.swap(m, next);
    if (cut) this.work.setCut(next, recast(cut, this.castOf(m), this.castOf(next)));
    this.work.touch();
    if (this.moment === m) {
      const { shown, playing } = this;
      this.open(next);
      this.seek(shown);
      this.playing = playing;
    } else if (this.moment.early === m) this.moment = { ...this.moment, early: next };
    this.changed();
    return next;
  }
  /** Whether the playhead is where the clip can be split in two: a second from either end. */
  get canSplitClip() {
    return !this.moment.early && this.shown >= FPS && this.length - this.shown >= FPS;
  }
  /** Makes two clips of the one that is open, before and after the playhead, each with its part of the cut. `gone`: the one they are in the place of. */
  splitClip(): { made: Moment[]; gone: Moment; undo: () => void } | null {
    if (!this.canSplitClip) return null;
    const { moment: m, shown, length, work } = this;
    const undo = this.undoer();
    const tick = Math.round(this.tick);
    const cut = work.cut(m), written = work.note(m);
    const title = this.clipOf(m)?.name || m.title;
    const made = ([[m.from, tick, 0, shown], [tick, m.to, shown, length]] as const).map(([from, to, a, b], i) => {
      const one = this.add({ kind: MADE, kinds: [...new Set<Kind>([MADE, ...m.kinds])], multikills: [], title: `Part ${i + 1}: ${title}`, ...(m.note !== undefined && { note: m.note }), team: m.team, size: m.size, from, to, people: [...m.people] }, true);
      if (cut) work.setCut(one, tidy(sliced(this.edit, a, b)));
      if (written) work.setNote(one, written);
      return one;
    });
    this.open(made[0]!);
    return { made, gone: m, undo };
  }
  /** Takes a merged clip out of the list, for those it was made of to be back. */
  unmerge(m: Moment, parts: (x: Moment) => boolean): () => void {
    const undo = this.undoer();
    const { match } = this;
    const first = match.moments.find(parts) ?? match.own.find(parts);
    match.moments = match.moments.filter((x) => x !== m);
    if (first && (this.moment.early ?? this.moment) === m) this.open(first);
    this.work.touch();
    this.changed();
    return undo;
  }
  /** The moments that are highlighted, by when they start. Opening one lets go of them. */
  merging: Moment[] = [];
  /** Where highlighting with Shift goes from. */
  private anchor: Moment | null = null;
  /** Highlights all from one moment of a list to another. Without the first: from the last one clicked, or the one that is open. */
  highlight(list: Moment[], to: Moment, from?: Moment) {
    const start = [from, this.anchor, this.moment.early ?? this.moment].find((m) => m && list.includes(m)) ?? to;
    this.anchor = start;
    const a = list.indexOf(start), b = list.indexOf(to);
    this.merging = list.slice(Math.min(a, b), Math.max(a, b) + 1);
    this.changed();
  }
  /** Highlights one more moment, or lets go of it. The first one picked goes with the moment that is open, if that is listed. */
  pickToMerge(m: Moment) {
    this.anchor = m;
    const open = this.moment.early ?? this.moment;
    const was = this.merging.length || !(this.listing ?? this.moments).includes(open) || open === m ? this.merging : [open];
    this.merging = (was.includes(m) ? was.filter((x) => x !== m) : [...was, m]).sort((a, b) => a.from - b.from);
    this.changed();
  }
  stopMerging() {
    this.merging = [];
    this.anchor = null;
    this.changed();
  }
  /** From the first of the picked ones to the end of the last, and how long that is without the match's pauses. */
  get mergeSpan() {
    if (!this.merging.length) return null;
    const from = Math.min(...this.merging.map((m) => m.from)), to = Math.max(...this.merging.map((m) => m.to));
    return { from, to, seconds: secondsIn(this.match, from, to) };
  }
  /** Makes one moment of the picked ones and all that is between them, and opens it. `gone`: the picked ones it is in the place of, for whoever keeps the lists to take out. Null when that would be too long. */
  merge(): { made: Moment; gone: Moment[]; undo: () => void } | null {
    const { merging: all, mergeSpan: span, match } = this;
    if (all.length < 2 || !span || span.seconds > LONGEST) return null;
    const undo = this.undoer();
    const [first, second] = all as [Moment, Moment];
    const title = (m: Moment) => this.clipOf(m)?.name || m.title;
    const kinds = (...before: Kind[]) => [...new Set<Kind>([MADE, ...before, ...all.flatMap((m) => m.kinds)])];
    const size = Math.max(...all.map((m) => m.size));
    // A clip is its two ticks: one that was made over these before is what they all become.
    const had = match.moments.find((m) => m.kind === MADE && m.from === span.from && m.to === span.to);
    let made: Moment;
    if (had) {
      // Its cut counts the views in the order they are in, so with one its players stay as they are.
      const people = this.work.cut(had) ? had.people : [...new Set([...had.people, ...all.flatMap((m) => m.people)])];
      made = { ...had, kinds: kinds(...had.kinds), size: Math.max(had.size, size), people };
      // Another object and another list, as what is on screen is kept until they change.
      match.moments = match.moments.map((m) => (m === had ? made : m));
    } else {
      made = this.add({
        kind: MADE, kinds: kinds(), multikills: [],
        title: all.length === 2 ? `${title(first)} + ${title(second)}` : `${title(first)} + ${all.length - 1} more`,
        ...(all.length > 2 && { note: all.slice(1).map(title).join(", ") }),
        team: all.every((m) => m.team === first.team) ? first.team : null, size,
        from: span.from, to: span.to, people: [...new Set(all.flatMap((m) => m.people))],
      });
    }
    const gone = all.filter((m) => m !== had && m !== made);
    // Every note, its own first, and none twice.
    const notes = [...new Set([made, ...gone].map((m) => this.work.note(m)).filter(Boolean))].join("\n\n");
    if (notes !== this.work.note(made)) this.work.setNote(made, notes);
    this.open(made);
    return { made, gone, undo };
  }
  /** Those that were discarded, which no list has. Another function each time that changes. */
  hidden: (m: Moment) => boolean = () => false;
  private kept: { of: Moment[]; by: Deck["hidden"]; list: Moment[] } | null = null;
  /** The match's moments without those: the same list until one of either changes. */
  get moments(): Moment[] {
    const { hidden: by, match: { moments: of } } = this;
    if (this.kept?.of !== of || this.kept.by !== by) this.kept = { of, by, list: of.filter((m) => !by(m)) };
    return this.kept.list;
  }
  /** What the moments are filtered to, which the next and the one before are of. */
  listing: Moment[] | null = null;
  neighbour(by: 1 | -1) {
    const list = this.listing ?? this.moments;
    const moment = this.moment.early ?? this.moment;
    const i = list.indexOf(moment);
    // From one that isn't listed, the nearest that way.
    const next = i >= 0 ? list[i + by] : by > 0 ? list.find((m) => m.from >= moment.from) : list.findLast((m) => m.from <= moment.from);
    if (next) this.open(next);
  }
  /** Goes to a frame. While dragging this is called far faster than a decoder can jump: only the newest call counts. */
  seek(frame: number, into = 0) {
    this.want = Math.max(0, Math.min(this.length - 1, Math.round(frame)));
    this.landing = Math.min(into, this.holdAt(this.want)?.long ?? 0);
    if (!this.hasVideo) {
      this.pos = this.shown = this.want;
      this.into = this.landing;
      this.want = this.inflight = null;
    }
    this.dirty = true;
  }
  nudge(by: number) {
    this.playing = false;
    // Through a freeze frame first.
    if (this.want === null && this.inflight === null && (by > 0 ? this.waits : this.holding)) {
      this.into = Math.max(0, Math.min(this.holdAt(this.shown)!.long, this.into + by));
      return this.changed();
    }
    const to = (this.want ?? this.inflight ?? this.shown) + by;
    const pause = this.pauseAt(to);
    this.seek(!pause ? to : by > 0 ? pause[1] : pause[0] - 1);
    this.changed();
  }
  toggle() {
    if (!this.playing && !this.waits && this.playable(this.shown + 1) < 0) {
      const first = this.playable(0);
      if (first < 0) return;
      this.seek(first);
    }
    this.playing = !this.playing;
    this.changed();
  }

  // Editing. Every change replaces the list, so undo is the list before it.

  /** Freeze frames stay on their frames unless `holds` says otherwise, whatever is done to the stretches. */
  private put(next: Stretch[], holds = this.holds) {
    this.edit = withHolds(tidy(next), holds);
    this.into = Math.min(this.into, this.holdAt(this.shown)?.long ?? 0);
    this.work.setCut(this.moment, this.edit);
    this.onCut?.();
    this.changed();
  }
  private set(next: Stretch[], holds?: Hold[]) {
    this.undos.push(this.edit);
    this.redos = [];
    this.put(next, holds);
  }
  undo() {
    const last = this.undos.pop();
    if (!last) return;
    this.redos.push(this.edit);
    this.put(last, holdsOf(last));
  }
  redo() {
    const next = this.redos.pop();
    if (!next) return;
    this.undos.push(this.edit);
    this.put(next, holdsOf(next));
  }
  get canUndo() {
    return this.undos.length > 0;
  }
  get canRedo() {
    return this.redos.length > 0;
  }
  change(i: number, to: Partial<Stretch>) {
    if (this.edit[i]) this.set(this.edit.map((s, k) => (k === i ? { ...s, ...to, ...(to.view !== undefined && { empty: false, with: undefined, inset: undefined, sound: undefined }) } : s)));
  }
  pick(view: number | undefined) {
    if (view === undefined || view >= this.cast.length) return;
    this.grid = false;
    if (this.picked === view && this.on.length === 1) this.changed();
    else this.pickAt(this.at, view);
  }
  /** Has a view fill the picture in stretch i. Small windows stay as they are, and the one who is in one can't be under it too. */
  pickAt(i: number, view: number) {
    if (!layered(this.edit, i)) return this.change(i, { view });
    if (insetOf(this.edit[i]!) && this.viewsOf(this.edit[i]!).includes(view)) return this.changed();
    const [a, b] = mainRun(this.edit, i);
    const next = setMain(this.edit, this.edit[a]!.from, this.edit[b]!.to, view);
    if (next.some((s, k) => s !== this.edit[k])) this.set(next);
    else this.changed();
  }
  /** Puts a view beside those on screen in stretch i, or takes it out again. The last one stays, and a full split takes no more. Not where there are small windows, which only change by themselves. */
  beside(view: number | undefined, i = this.at) {
    const s = this.edit[i];
    if (!s || view === undefined || view >= this.cast.length || insetOf(s)) return;
    this.grid = false;
    const was = this.viewsOf(s);
    const next = was.includes(view) ? was.filter((v) => v !== view) : [...was, view];
    if (!next.length || next.length > PANES) return this.changed();
    const [first, ...others] = next;
    this.set(arranged(this.edit.map((x) => (x === s ? { ...s, view: first!, with: others.length ? others : undefined, inset: (others.length > 0 && s.inset) || undefined, sound: next.includes(s.sound!) ? s.sound : undefined, empty: false } : x)), this.edit));
  }
  /** Has two on a split screen change places, for as long as the same ones are on. */
  swapPanes(a: number, b: number) {
    const s = this.stretch, k = this.edit.indexOf(s);
    if (a === b || insetOf(s) || !this.on.includes(a) || !this.on.includes(b)) return;
    const goesOn = (x: Stretch | undefined) => !!x && !x.empty && sameViews(x, s) && !insetOf(x);
    let from = k, to = k;
    while (goesOn(this.edit[from - 1])) from--;
    while (goesOn(this.edit[to + 1])) to++;
    const [first, ...others] = this.on.map((v) => (v === a ? b : v === b ? a : v));
    // Who is heard doesn't change with it, also when that was only the first.
    const { heard } = this;
    this.set(this.edit.map((x, i) => (i < from || i > to ? x : { ...x, view: first!, with: others, sound: x.sound ?? (this.hasSound(heard) ? heard : undefined) })));
  }
  /** Puts another player in someone's place on a split screen, from the playhead on. The others stay where they are. */
  replacePane(old: number, view: number) {
    if (this.on.includes(view)) return this.swapPanes(old, view);
    if (!this.on.includes(old) || this.on.length < 2 || insetOf(this.stretch)) return;
    const [first, ...others] = this.on.map((v) => (v === old ? view : v));
    this.fromHere({ view: first!, with: others, sound: this.stretch.sound === old ? undefined : this.stretch.sound });
  }
  /** Alt+click on a player. With a small window there it is switched to them for all of its part, as a click does the main view, or taken away if it is theirs. Without one, theirs starts at the playhead. `k`: the stretch that was clicked, for a click on a timeline. */
  altPick(view: number | undefined, also = false, k = this.at) {
    const s = this.edit[k];
    if (s && !s.empty && (insetOf(s) || (k !== this.at && insetOf(this.stretch)))) this.putInset(view, also, k);
    else this.insetHere(view, also);
  }
  /** Cuts the small windows at the playhead, and nothing under them. */
  splitInset() {
    const next = this.insets.reduce((edit, v) => cutFor(edit, v, this.shown), this.edit);
    if (next !== this.edit) this.set(next);
  }
  /** Takes the small windows away for the part the playhead is in. */
  clearInset() {
    if (!this.insets.length) return;
    const [a, b] = insetRun(this.edit, this.edit.indexOf(this.stretch));
    this.set(this.edit.map((x, i) => (i < a || i > b ? x : { ...x, with: undefined, inset: undefined, sound: undefined })));
  }
  /** The part of the small windows that the one at the playhead can be joined to: the next, or else the one before. */
  private get besideInset() {
    if (!this.insets.length) return null;
    const [a, b] = insetRun(this.edit, this.edit.indexOf(this.stretch));
    // One that shows the same was only cut off, so it comes first.
    const same = (k: number) => this.edit[k] && this.edit[k].with?.join() === this.insets.join();
    for (const k of same(a - 1) && !same(b + 1) ? [a - 1, b + 1] : [b + 1, a - 1]) {
      const x = this.edit[k];
      if (!x || !x.on || !insetOf(x)) continue;
      const [from, to] = insetRun(this.edit, k);
      if (!this.edit.slice(from, to + 1).some((y) => this.insets.includes(y.view))) return { from, to, cut: this.edit[Math.max(a, from)]!.from };
    }
    return null;
  }
  get canJoinInset() {
    return this.besideInset !== null;
  }
  /** Joins the small windows at the playhead to those beside them, which become the same ones. */
  joinInset() {
    const there = this.besideInset;
    if (!there) return;
    const { insets } = this;
    const same = this.edit.map((x, i) => (i < there.from || i > there.to ? x : { ...x, with: insets, sound: x.sound === x.view || insets.includes(x.sound!) ? x.sound : undefined }));
    this.set(insets.reduce((edit, v) => {
      const k = edit.findIndex((x) => x.from === there.cut);
      return k > 0 ? uncut(edit, v, k) : edit;
    }, same));
  }
  /** Shows a view in the small window over the map, in place of whoever is beside the first, or takes it away again, in stretch i. A window that is there already is changed for as long as it is, whoever is under it. `also`: along with those that are there. */
  putInset(view: number | undefined, also = false, i = Math.max(0, this.at)) {
    const s = this.edit[i];
    if (!s || view === undefined) return;
    const on = this.viewsOf(s);
    const [first] = on;
    if (first === undefined || view === first || view >= this.cast.length) return;
    this.grid = false;
    if (insetOf(s)) {
      const was = on.slice(1);
      const next = also ? (was.includes(view) ? was.filter((v) => v !== view) : [...was, view]) : was.length === 1 && was[0] === view ? [] : [view];
      if (next.length >= PANES) return this.changed();
      const [a, b] = insetRun(this.edit, i);
      return this.set(this.edit.map((x, k) => (k < a || k > b || next.includes(x.view) ? x : { ...x, with: next.length ? next : undefined, inset: next.length > 0 || undefined, sound: x.sound === x.view || next.includes(x.sound!) ? x.sound : undefined })));
    }
    this.set(this.edit.map((x) => (x === s ? { ...s, view: first, with: [view], inset: true, sound: s.sound === first || s.sound === view ? s.sound : undefined } : x)));
  }
  /** Puts a view in the small window from the playhead on, whatever is there: for as long as who is on screen stays, or as the window that is there does. On the one who is in it already, it goes from there on. Where nobody is picked there is no picture for it to be over, so the view fills it. `also`: along with those that are there. */
  insetHere(view: number | undefined, also = false) {
    const s = this.stretch;
    if (view === undefined || view >= this.cast.length) return;
    if (s.empty) return this.fromHere({ view, empty: false, with: undefined, inset: undefined, sound: undefined }, (n) => !!n.empty);
    const main = insetOf(s) ? s.view : this.on.find((v) => v !== view);
    // Nobody can be small over themselves.
    if (main === undefined || main === view) return;
    if (!insetOf(s)) return this.fromHere({ view: main, with: [view], inset: true, sound: s.sound === main || s.sound === view ? s.sound : undefined });
    const was = this.on.slice(1);
    const next = also ? (was.includes(view) ? was.filter((v) => v !== view) : [...was, view]) : was.length === 1 && was[0] === view ? [] : [view];
    if (next.length >= PANES) return;
    const last = insetRun(this.edit, this.edit.indexOf(s))[1];
    // Under the window the main view can change to the one who is to be in it, which ends it there.
    this.fromHere({ with: next.length ? next : undefined, inset: next.length > 0 || undefined, sound: s.sound === main || next.includes(s.sound!) ? s.sound : undefined }, (n) => this.edit.indexOf(n) <= last && !next.includes(n.view));
  }
  /** Changes who is on screen, and how, from the playhead to where what is on now ends. What is before it stays, so nothing has to be cut first. */
  private fromHere(to: Partial<Stretch>, goesOn = (n: Stretch, s: Stretch) => !n.empty && sameViews(n, s) && insetOf(n) === insetOf(s)) {
    const k = this.at, s = this.edit[k];
    if (!s || !s.on || (s.empty && to.empty !== false)) return;
    this.grid = false;
    // On through cuts that change nothing on screen, such as into slow motion.
    let last = k;
    for (let n = this.edit[k + 1]; n?.on && goesOn(n, s); n = this.edit[last + 1]) last++;
    // What would be left too short on either side goes with it.
    let from = Math.min(this.shown, s.to - MIN_STRETCH);
    if (from - s.from < MIN_STRETCH) from = s.from;
    this.set(arranged(this.edit.flatMap((x, i): Stretch[] => (i < k || i > last ? [x] : i > k || from === s.from ? [{ ...x, ...to }] : [{ ...s, to: from }, { ...s, ...to, from, only: [] }])), this.edit));
  }
  /** One view alone from here on: a small window made full screen, or the first without those beside it. */
  fullHere(view: number | undefined = this.on[0]) {
    // Without the small windows, whoever comes to be under them.
    if (view === this.on[0] && insetOf(this.stretch)) return this.fromHere({ with: undefined, inset: undefined, sound: undefined }, (n, s) => !n.empty && insetOf(n) && n.with!.join() === s.with!.join());
    if (view !== undefined && this.on.includes(view) && this.on.length > 1) this.fromHere({ view, with: undefined, inset: undefined, sound: undefined });
  }
  /** Those on screen in small windows from here on, or side by side. `view`: someone to put beside the one who is alone. */
  layHere(inset: boolean, view?: number) {
    if (view !== undefined && !this.on.includes(view)) this.fromHere({ with: [view], inset: inset || undefined, sound: undefined });
    else if (this.on.length > 1) this.fromHere({ inset: inset || undefined });
  }
  /** The edit as it was when a drag along a player's track began: each move is worked out from it. */
  private held: Stretch[] = [];
  private drag(first: boolean, next: (was: Stretch[]) => Stretch[]) {
    if (first) this.held = this.edit;
    const now = arranged(next(this.held), this.held);
    if (first) this.set(now);
    else this.put(now);
  }
  /** Puts a player on screen from one frame to another beside whoever is there, or takes them off. */
  layView(view: number, from: number, to: number, on: boolean, first: boolean) {
    const a = Math.max(0, Math.round(Math.min(from, to))), b = Math.min(this.length, Math.round(Math.max(from, to)));
    this.drag(first, (was) => lay(was, view, a, b, on));
  }
  /** Drags the start or end of a player's own part of a split. `k`: the stretch it was in when the drag began. */
  trimView(view: number, k: number, end: "from" | "to", frame: number, first: boolean) {
    this.drag(first, (was) => trimmed(was, view, k, end, Math.max(0, Math.min(this.length, frame))));
  }
  /** Moves a player's own part of a split along the clip. `k`: a stretch it was in when the drag began. */
  moveView(view: number, k: number, frame: number, first: boolean) {
    this.drag(first, (was) => moved(was, view, k, frame));
    const { from, to } = partOf(this.held, view, k);
    this.marks = [{ view, frame: Math.round(Math.max(0, Math.min(this.length - (to - from), frame))) + MIN_STRETCH }];
    this.changed();
  }
  /** Drags a cut that is only one player's. `k`: the stretch after it when the drag began. */
  moveOwnCut(view: number, k: number, frame: number, first: boolean) {
    this.drag(first, (was) => movedCut(was, view, k, frame));
  }
  /** Takes out the cut before stretch k for one player. */
  uncut(view: number, k: number) {
    if (this.edit[k] && k > 0) this.set(uncut(this.edit, view, k));
  }

  // The bars that are selected: cutting, joining and clearing are of theirs alone. With several, every change is of them all at once.

  select(view: number | null, frame = 0) {
    this.marks = view === null ? [] : [{ view, frame }];
    this.changed();
  }
  /** Selects a part along with those that are, or lets go of it. */
  selectAlso(view: number, frame: number) {
    const others = this.selection.filter((p) => !(p.view === view && frame >= p.from && frame < p.to));
    const had = others.length < this.selection.length;
    this.marks = others.map((p) => ({ view: p.view, frame: p.from }));
    if (!had) this.marks.push({ view, frame });
    this.changed();
  }
  /** The selected parts of players' bars, in the order they were selected, without those that are gone. */
  get selection() {
    const out: ({ view: number; k: number } & ReturnType<typeof partOf>)[] = [];
    for (const { view, frame } of this.marks) {
      const k = this.edit.findIndex((s) => frame >= s.from && frame < s.to);
      if (k < 0 || !this.viewsOf(this.edit[k]!).includes(view)) continue;
      const part = partOf(this.edit, view, k);
      // Two that were joined are one.
      if (!out.some((p) => p.view === view && p.from === part.from)) out.push({ view, k, ...part });
    }
    return out;
  }
  /** The part selected last. Null when nothing is. */
  get selected() {
    return this.selection.at(-1) ?? null;
  }
  /** The stretches the selected parts are made of. */
  private get chosen() {
    const parts = this.selection;
    return this.edit.filter((s) => parts.some((p) => s.from >= p.from && s.to <= p.to));
  }
  /** What a change of speed is of: all of several selected parts, or else the stretch the playhead is in. */
  get speeding() {
    return this.selection.length > 1 ? this.chosen : [this.stretch];
  }
  /** Whose bars alone a cut here parts: the selected ones', while others are on screen too. Null: everyone's. */
  get cutting(): number[] | null {
    const views = this.on.length > 1 ? this.on.filter((v) => this.selection.some((p) => p.view === v)) : [];
    return views.length ? views : null;
  }
  playerOf(view: number) {
    return this.nameOf(this.match.players[this.cast[view]!]!);
  }
  heroOf(view: number) {
    return this.match.players[this.cast[view]!]!.hero;
  }
  /** A click on a view: that one alone, with Shift beside those on screen, or with Alt in the small window over the map, which leaves the rest as it is. */
  choose(view: number | undefined, e: { shiftKey: boolean; altKey: boolean }) {
    if (e.altKey) this.altPick(view, e.shiftKey);
    else if (e.shiftKey) this.beside(view);
    else this.pick(view);
  }
  /** Takes out the freeze frame the playhead is in, when nothing is selected. Or else takes the selected players off for their parts, or leaves the stretch the playhead is in with nobody picked. Either keeps its place and its time. */
  clear() {
    const parts = this.selection;
    if (parts.length) {
      if (!this.dropping.on) return;
      // One after another, so where all who are on screen are taken off, nobody is left.
      return this.set(arranged(parts.reduce((edit, p) => lay(edit, p.view, p.from, p.to, false).map((s) => (s.on && s.from >= p.from && s.to <= p.to && this.viewsOf(s).join() === String(p.view) ? { ...s, empty: true } : s)), this.edit), this.edit));
    }
    if (this.holding) return this.thaw(this.shown);
    if (this.stretch.on && !this.stretch.empty && !insetOf(this.stretch)) this.change(this.edit.indexOf(this.stretch), { empty: true });
  }
  /** Cuts at the playhead: the selected players' bars alone, or everyone's. */
  split(everyone = false) {
    const s = this.stretch;
    const f = this.shown;
    // Under small windows only the main view is cut.
    const views = everyone ? null : (this.cutting ?? (insetOf(s) ? [s.view] : null));
    const near = f - s.from < MIN_STRETCH || s.to - f < MIN_STRETCH;
    const next = views || near ? (views ?? this.on).reduce((e, v) => cutFor(e, v, f), this.edit) : this.edit.flatMap((x) => (x === s ? [{ ...s, to: f }, { ...s, from: f, only: undefined }] : [x]));
    if (next === this.edit) return;
    // What comes after the cut is selected next.
    const parts = this.selection;
    this.marks = parts.map((p) => ({ view: p.view, frame: this.on.includes(p.view) && (parts.length === 1 || (f >= p.from && f < p.to)) ? f : p.from }));
    this.set(next);
  }
  /** Drags the cut between stretch i and the next. Where the main view changes beside small windows, those stay, unless it is for `all`. `i` counts as when the drag began. */
  moveCut(i: number, frame: number, first: boolean, all = false) {
    if (!all && mainCut(first ? this.edit : this.held, i + 1)) return this.drag(first, (was) => trimMain(was, i + 1, frame));
    const a = this.edit[i], b = this.edit[i + 1];
    if (!a || !b) return;
    const f = Math.round(Math.max(a.from + MIN_STRETCH, Math.min(b.to - MIN_STRETCH, frame)));
    const next = this.edit.map((s, k) => (k === i ? { ...s, to: f } : k === i + 1 ? { ...s, from: f } : s));
    this.recut(next, first, [[i, f]]);
  }
  /** Whether a view is the main one in stretch k with small windows about, so it moves and is cut without them. */
  isLayer(k: number, view: number) {
    return this.edit[k]!.view === view && layered(this.edit, k);
  }
  mainFrom(k: number) {
    return this.edit[mainRun(this.edit, k)[0]]!.from;
  }
  /** Whether what changes before stretch k is of one layer alone, beside small windows, so it has handles on its own bars. */
  isOwnCut(k: number) {
    const a = this.edit[k - 1], b = this.edit[k];
    return !!a && !!b && (insetOf(a) || insetOf(b)) && fills(a) && fills(b) && !sameViews(a, b);
  }
  /** Whether a view is under small windows in stretch k, where it can't be taken off: one of them would fill the picture. */
  isUnder(view: number, k: number) {
    return this.edit[k]!.view === view && insetOf(this.edit[k]!);
  }
  /** Whether the main view changes before stretch k with small windows about: its own cut, and not theirs. */
  isMainCut(k: number) {
    return mainCut(this.edit, k);
  }
  /** Moves the main view of stretch k along the clip, under the small windows. `k` counts as when the drag began. */
  slideMain(k: number, frame: number, first: boolean) {
    this.drag(first, (was) => moveMain(was, k, frame));
  }
  /** Sets an edit whose cuts were dragged: a freeze frame at the end of a stretch stays at its end. `cuts`: the stretch before each, and where the cut is now. */
  private recut(next: Stretch[], first: boolean, cuts: [number, number][]) {
    if (first) this.held = this.edit;
    const ends = new Map(cuts.map(([i, to]) => [this.held[i]!.to - 1, to - 1]));
    const holds = holdsOf(this.held);
    // One that a cut is dragged onto gives way to it, and is back as the cut goes on.
    const free = holds.filter((h) => ends.has(h.at) || !holds.some((x) => ends.get(x.at) === h.at));
    const moved = free.map((h) => ({ ...h, at: ends.get(h.at) ?? h.at })).sort((a, b) => a.at - b.at);
    if (first) this.set(next, moved);
    else this.put(next, moved);
  }
  /** Moves stretch i along the clip to start at a frame, as long as it was. Those beside it get longer and shorter. */
  slide(i: number, frame: number, first: boolean) {
    const a = this.edit[i - 1], s = this.edit[i], b = this.edit[i + 1];
    if (!a || !s || !b) return;
    const long = s.to - s.from;
    const from = Math.round(Math.max(a.from + MIN_STRETCH, Math.min(b.to - MIN_STRETCH - long, frame)));
    const next = this.edit.map((x, k) => (k === i - 1 ? { ...x, to: from } : k === i ? { ...x, from, to: from + long } : k === i + 1 ? { ...x, from: from + long } : x));
    this.recut(next, first, [[i - 1, from], [i, from + long]]);
  }
  /** Takes out the cut between stretch i and the next. The one the playhead is in says the view and speed of both, or else the first; one with nobody picked gives way. */
  join(i: number) {
    if (i < 0) return;
    const a = this.edit[i], b = this.edit[i + 1];
    if (!a || !b) return;
    const [mine, other] = this.at === i + 1 ? [b, a] : [a, b];
    // Only the main view is joined: its cut goes, and the small windows stay.
    if (insetOf(a) || insetOf(b)) {
      if (!fills(a) || !fills(b)) return;
      if (a.view === b.view) return parted(this.edit, a.view, i + 1) ? this.uncut(a.view, i + 1) : undefined;
      const [from, to] = mainRun(this.edit, this.edit.indexOf(other));
      const next = setMain(this.edit, this.edit[from]!.from, this.edit[to]!.to, mine.view);
      if (next.length !== this.edit.length || next.some((s, k) => s !== this.edit[k])) this.set(next);
      return;
    }
    const both = { ...(mine.empty && other.on ? other : mine), from: a.from, to: b.to, only: a.only };
    this.set(this.edit.flatMap((s) => (s === a ? [both] : s === b ? [] : [s])));
  }
  /** Joins the stretch the playhead is in to the next, or the last one to the one before. */
  joinHere() {
    if (this.selection.length > 1) {
      const cuts = this.joinable;
      // By their frames, as taking one out can renumber the rest.
      if (cuts.length) this.set(cuts.reduce((edit, c) => uncut(edit, c.view, edit.findIndex((s) => s.from === c.frame)), this.edit));
      return;
    }
    const sel = this.selected;
    if (sel?.shared) {
      // Theirs alone: with what comes after, or else before.
      const k = [this.edit.findIndex((s) => s.from === sel.to), this.edit.findIndex((s) => s.from === sel.from)].find((i) => this.joins(sel.view, i));
      if (k !== undefined) this.uncut(sel.view, k);
      return;
    }
    this.join(this.joining);
  }
  /** The stretch whose cut with the next is the one to join at: the playhead's, or the last one. Among small windows it is where the main view's part ends, or else starts. */
  private get joining() {
    if (layered(this.edit, this.at)) {
      const [a, b] = mainRun(this.edit, this.at);
      return b < this.edit.length - 1 ? b : a - 1;
    }
    return Math.min(this.at, this.edit.length - 2);
  }
  /** Whether taking out the cut before stretch k makes one bar of a player's two. */
  private joins(view: number, k: number) {
    if (k < 1) return false;
    const a = this.edit[k - 1]!, b = this.edit[k]!;
    return a.on === b.on && a.speed === b.speed && !a.map === !b.map && this.viewsOf(a).includes(view) && this.viewsOf(b).includes(view) && !relaid(a, b) && !resized(a, b, view) && parted(this.edit, view, k);
  }
  /** The cuts that joining several selected parts takes out: those between them, or else each one's with what comes after it, or before. */
  private get joinable(): { view: number; frame: number }[] {
    const parts = this.selection;
    const can = (view: number, frame: number) => this.joins(view, this.edit.findIndex((s) => s.from === frame));
    const between = parts.filter((p) => parts.some((q) => q.view === p.view && q.to === p.from) && can(p.view, p.from));
    if (between.length) return between.map((p) => ({ view: p.view, frame: p.from }));
    const cuts = parts.flatMap((p) => [p.to, p.from].filter((f) => can(p.view, f)).slice(0, 1).map((frame) => ({ view: p.view, frame })));
    return cuts.filter((c, i) => cuts.findIndex((x) => x.view === c.view && x.frame === c.frame) === i);
  }
  get canJoin() {
    if (this.selection.length > 1) return this.joinable.length > 0;
    const sel = this.selected;
    if (sel?.shared) return this.edit.some((s, k) => (s.from === sel.from || s.from === sel.to) && this.joins(sel.view, k));
    const k = this.joining + 1;
    if (k < 1) return false;
    const a = this.edit[k - 1], b = this.edit[k];
    // Where only a small window comes or goes, there is nothing of the main view to join.
    if (a && b && (insetOf(a) || insetOf(b))) return fills(a) && fills(b) && (a.view === b.view ? this.joins(a.view, k) : !this.viewsOf(this.at === k ? a : b).includes(this.at === k ? b.view : a.view));
    return this.edit.length > 1;
  }
  /** What dropping goes by: the selected parts, kept ones first, or the stretch the playhead is in. */
  get dropping() {
    const { chosen } = this;
    return chosen.find((s) => s.on) ?? chosen[0] ?? this.stretch;
  }
  /** Has the clip skip it, for everyone, or keep it again. */
  drop() {
    const { chosen, dropping } = this;
    const on = !dropping.on;
    this.set(this.edit.map((s) => ((chosen.length ? chosen.includes(s) : s === dropping) ? { ...s, on } : s)));
  }
  /** Whether nothing was cut, dropped, cleared, slowed or frozen, and no map was put up. */
  get whole() {
    const s = this.edit[0]!;
    return this.edit.length === 1 && s.on && s.speed === 1 && !s.empty && !s.with?.length && !s.map && !s.holds?.length;
  }
  /** Back to one stretch, of the player on screen. */
  startOver() {
    if (!this.whole) this.set([{ from: 0, to: this.length, view: this.stretch.view, speed: 1, on: true }], []);
  }
  /** Slow motion from the playhead on, as a stretch of its own. In a slow stretch: back to normal, and joined to what is like it on either side. Several selected parts are slowed whole, or all put back. */
  slowHere() {
    if (this.selection.length > 1) {
      const kept = this.speeding.filter((s) => s.on);
      return this.setSpeed(() => (kept.every((s) => s.speed < 1) ? 1 : SLOW_SPEED), kept);
    }
    const s = this.stretch;
    const i = this.edit.indexOf(s);
    if (!s.on) return;
    if (s.speed < 1) {
      const next = { ...s, speed: 1 };
      const like = (x: Stretch | undefined) => !!x && x.on && x.speed === 1 && sameViews(x, s) && !relaid(x, s) && soundOf(x) === soundOf(s) && !x.empty === !s.empty && !x.map === !s.map;
      const a = this.edit[i - 1], b = this.edit[i + 1];
      if (like(a)) Object.assign(next, { from: a!.from, only: a!.only });
      if (like(b)) next.to = b!.to;
      return this.set([...this.edit.filter((x) => x.to <= next.from), next, ...this.edit.filter((x) => x.from >= next.to)]);
    }
    // What would be left too short on either side goes with it.
    let from = Math.min(this.shown, s.to - MIN_STRETCH);
    if (from - s.from < MIN_STRETCH) from = s.from;
    let to = from + SLOW_PART;
    if (s.to - to < MIN_STRETCH) to = s.to;
    const parts = [{ ...s, to: from }, { ...s, from, to, speed: SLOW_SPEED, ...(from > s.from && { only: undefined }) }, { ...s, from: to, only: undefined }].filter((x) => x.to > x.from);
    this.set(this.edit.flatMap((x) => (x === s ? parts : [x])));
  }
  /** Drops everything before the playhead, or after it. */
  trim(side: "start" | "end") {
    const f = this.shown;
    this.set(
      this.edit.flatMap((s) => {
        if (s.to <= f) return [side === "start" ? { ...s, on: false } : s];
        if (s.from >= f) return [side === "end" ? { ...s, on: false } : s];
        return [{ ...s, to: f, on: side === "end" && s.on }, { ...s, from: f, on: side === "start" && s.on, only: undefined }];
      }),
    );
  }
  faster(by: 1 | -1) {
    this.setSpeed((was) => SPEEDS[SPEEDS.indexOf(was) + by] ?? was);
  }
  /** The edit's own speed, for all of what is selected at once. */
  setSpeed(to: (was: number) => number, of = this.speeding) {
    if (of.some((s) => to(s.speed) !== s.speed)) this.set(this.edit.map((s) => (of.includes(s) ? { ...s, speed: to(s.speed) } : s)));
  }
  setGrid(on: boolean) {
    this.grid = on && this.gridded.length > 0;
    this.dirty = true;
    this.changed();
  }
  setTeam(team: 0 | 1 | null) {
    this.team = team;
    this.setGrid(this.grid);
  }
  /** A title or note of the match, with the teams' names in it. */
  say = (text: string) => named(text, this.sides);
  /** The name and tags the user gave a moment, for one that is a clip. */
  clipOf: (m: Moment) => { name: string; tags: string[] } | undefined = () => undefined;
  /** What a moment is called: the name it was given, or else the title it was found with. */
  titleOf = (m: Moment) => this.clipOf(m)?.name || this.say(m.title);
  /** The line under its title: its tags and its note. Empty when it has neither. */
  lineOf = (m: Moment) => [...(this.clipOf(m)?.tags ?? []), ...(m.note ? [this.say(m.note)] : [])].join(", ");
  /** Whether the edit is more than the whole clip as it was played. Whose view it is on doesn't count. */
  get isCut() {
    return this.edit.length > 1 || this.edit.some((s) => !s.on || s.speed !== 1 || !!s.holds?.length || !!s.with?.length || !!s.map);
  }
  private names: Record<string, string> = {};
  /** A player's name on the site, or in the game when the site has none. */
  nameOf = (p: Player) => this.names[this.match.raw.players[p.slot]?.account_id ?? 0] ?? p.name;
  setSight(sight: Sight) {
    this.sight = sight;
    // A side is of this match only: the next one opens on the player's again.
    localStorage.setItem("pov", sight === "all" ? "off" : "on");
    this.dirty = true;
    this.changed();
  }
  /** The side whose sight the maps are kept to. Null: everyone is shown. */
  get fog(): 0 | 1 | null {
    return this.sight === "all" ? null : this.sight === "player" ? this.player.team : this.sight;
  }
  /** Everything slower, whatever the edit's own speeds are, and without changing them. */
  slower() {
    this.setRate(SLOW.find((r) => r < this.rate) ?? 1);
  }
  /** The speed it is watched at, over the edit's own speeds. */
  setRate(rate: number) {
    this.rate = rate;
    this.changed();
  }
  /** The watching speed a step up or down. Null at either end. */
  nextRate(by: 1 | -1): number | null {
    return SPEEDS[SPEEDS.indexOf(this.rate) + by] ?? null;
  }
  setLoop(on: boolean) {
    this.loop = on;
    this.changed();
  }
  /** How long the edit plays for, in seconds. */
  get runs() {
    const still = (s: Stretch) => this.pauses.reduce((n, [from, to]) => n + Math.max(0, Math.min(s.to, to) - Math.max(s.from, from)), 0);
    const frozen = (s: Stretch) => (s.holds ?? []).reduce((n, h) => n + (this.pauseAt(h.at) ? 0 : h.long), 0);
    return this.edit.reduce((n, s) => n + (s.on ? (s.to - s.from - still(s)) / FPS / s.speed + frozen(s) / FPS : 0), 0);
  }

  // The clock

  private step(ms: number) {
    const was = this.shown;
    const wasIn = this.at;
    const showed = this.showsVideo;
    const sang = this.heard;
    const video = this.hasVideo;
    if (video) this.settle();
    const ready = this.playing && !(this.patient && this.loading) && this.want === null && this.inflight === null;
    if (ready && this.waits) {
      // In real time, whatever the speed of its stretch.
      const wasUp = this.mapUp;
      this.into = Math.min(this.holdAt(this.shown)!.long, this.into + (ms / 1000) * FPS * this.rate);
      this.dirty = true;
      if (this.mapUp !== wasUp) this.changed();
    } else if (ready) {
      const wasUp = this.mapUp;
      this.pos += (ms / 1000) * FPS * this.stretch.speed * this.rate;
      let n = Math.floor(this.pos);
      // Never past the frame of a freeze.
      const stop = this.holds.find((h) => h.at > this.shown && h.at <= n && !this.pauseAt(h.at) && this.edit.some((s) => s.on && h.at >= s.from && h.at < s.to));
      if (stop) this.pos = n = stop.at;
      if (n >= this.stretch.to || !this.stretch.on || this.pauseAt(n)) n = this.onward(n);
      if (n >= 0 && video) {
        while (n > this.shown && !this.decoded(n)) n--;
        // Never lets the clock run away from the decoders.
        if (n === this.shown) this.pos = Math.min(this.pos, this.shown + 2);
      }
      if (n >= 0 && n !== this.shown) {
        this.shown = n;
        this.into = 0;
        if (this.mapUp !== wasUp) this.changed();
      }
    }
    if (this.shown !== was || this.dirty || this.panes.moving || this.rise.moving) {
      this.dirty = false;
      this.paint();
      for (const f of this.frames) f(this.tick, this.shown);
      if (this.at !== wasIn || this.showsVideo !== showed || this.heard !== sang) this.changed();
    }
    this.sing();
  }
  private sing() {
    const jumping = this.want !== null || this.inflight !== null;
    const place = (i: number | null) => {
      const v = i === null ? null : this.views[i];
      return v?.sound && v.start + this.pos >= 0 ? { sound: v.sound, at: (v.start + this.pos) / FPS } : null;
    };
    const on = !jumping && (this.grid || !this.stretch.empty) && this.reaches(this.heard) ? this.heard : null;
    this.mix.run(this.views.flatMap((v) => v?.sound ?? []), { on: place(on), next: jumping ? null : place(this.coming), speed: this.stretch.speed * this.rate, playing: this.playing && !this.waits, jumping });
  }
  /** The view heard after a cut that is about to come. Null: none is, it is the same one, or the clock jumps there. */
  private get coming(): number | null {
    const { to, speed } = this.stretch;
    if (to - this.pos > CUE * FPS * speed * this.rate) return null;
    if (this.waits || this.holds.some((h) => h.at > this.shown && h.at < to)) return null;
    const next = this.edit.find((s) => s.from === to);
    if (!next?.on || (next.empty && !this.grid) || this.pauseAt(to)) return null;
    const view = this.heardIn(next, to);
    return view !== this.heard && this.views[view]?.shows(to) ? view : null;
  }
  private hush() {
    for (const v of this.views) v?.sound?.rest();
  }
  /** Past the end of a stretch, or at a pause: the frame to show next, or -1 when a jump is under way or the edit is over. */
  private onward(n: number): number {
    const next = this.playable(Math.max(n, this.shown + 1));
    if (next >= 0 && next <= n) return n;
    const to = next < 0 && this.loop ? this.playable(0) : next;
    if (to >= 0) this.seek(to);
    else {
      this.playing = false;
      this.changed();
      this.onEnd?.();
    }
    return -1;
  }
  /** A decoder can fail when the graphics card is busy elsewhere. Starts them again, waiting longer each time, then says so. */
  private recover() {
    const failed = this.views.find((v) => v?.error);
    if (!failed || this.error || this.retry) return;
    if (this.failures++ >= 4) {
      this.error = `The video stopped: ${failed.error}`;
      this.playing = false;
      this.changed();
      return;
    }
    const to = this.want ?? this.inflight ?? this.shown;
    this.retry = window.setTimeout(() => {
      this.retry = 0;
      this.want = this.inflight = null;
      for (const v of this.views) v?.seek(to);
      this.inflight = to;
    }, 150 * 2 ** this.failures);
  }
  private settle() {
    this.recover();
    if (this.inflight !== null && this.decoded(this.inflight)) {
      this.pos = this.shown = this.inflight;
      this.into = this.landing;
      this.inflight = null;
      this.failures = 0;
      this.dirty = true;
    }
    if (this.want === null || this.inflight !== null) return;
    this.inflight = this.want;
    this.want = null;
    // Frames already decoded, such as one step on, need no jump.
    if (!this.decoded(this.inflight)) for (const v of this.views) v?.seek(this.inflight);
  }

  // In a sequence (sequence/stream.ts), which has the clock and asks for one frame after another. The deck isn't started then.

  /** Goes to a place in the clip. False while that is still being decoded: it is asked again until it isn't. */
  cue(at: number, into: number): boolean {
    const n = Math.floor(at);
    this.want = this.inflight = null;
    const failed = this.views.find((v) => v?.error);
    if (failed) {
      if (performance.now() < this.again) return false;
      if (this.failures++ >= 4) throw new Error(`The video stopped: ${failed.error}`);
      this.again = performance.now() + 150 * 2 ** this.failures;
      this.asked = -1;
    }
    if (n !== this.asked) {
      const near = this.asked >= 0 && n > this.asked && n <= this.asked + STRIDE;
      if (failed || (!near && !this.decoded(n))) for (const v of this.views) v?.seek(n);
      this.asked = n;
    }
    if (!this.decoded(n)) {
      // Lets go of what is before it, so the decoders go on.
      for (const v of this.views) v?.take(n);
      return false;
    }
    this.failures = 0;
    this.shown = n;
    this.pos = at;
    this.into = into;
    return true;
  }
  /** Draws where it is over the whole canvas. `now`: the sequence's own time in ms, which what grows and shrinks goes by. */
  drawOn(ctx: CanvasRenderingContext2D, now: number) {
    const { width: w, height: h } = ctx.canvas;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w, h);
    if (!this.showsVideo) {
      this.still();
      drawMinimap(ctx, [0, 0, w, h], { state: mapState(this), tick: this.tick, players: this.match.players, watched: this.player.slot, fog: this.fog, font: this.font, grown: 1, nameOf: this.nameOf });
      return;
    }
    const frames = this.views.map((v, i) => {
      const f = v?.take(this.shown);
      return this.waiting(i) || this.unbegun(i) || this.inGap(i) ? undefined : f;
    });
    this.paintPanes(ctx, frames, w, h, h / 720, now);
  }
  /** Has what is on next be there at once, after a jump. */
  still() {
    this.panes.reset();
    this.rise.reset();
  }
  /** Plays the sound of where it is, or stops it. Called on every frame. `gain`: how loud, 0 to 1. */
  hear(playing: boolean, gain: number) {
    this.playing = playing;
    this.mix.gain = gain;
    this.sing();
  }
  /** Called whenever one of its videos has another frame. */
  onDecoded(f: () => void) {
    for (const v of this.views) if (v) v.onFrame = f;
  }

  // Drawing

  private paint() {
    // During a jump the old frame is gone, and asking for it would have the views throw away the new one's.
    if (!this.hasVideo || this.inflight !== null) return;
    // The next split after the grid or the map is there at once.
    if (this.grid || !this.showsVideo) {
      this.panes.reset();
      this.rise.reset();
    }
    const taken = this.views.map((v) => v?.take(this.shown));
    if (taken.some((f, i) => !f && this.reaches(i))) return;
    const frames = taken.map((f, i) => (this.waiting(i) || this.unbegun(i) || this.inGap(i) ? undefined : f));
    for (const { canvas, show } of this.surfaces) {
      const ctx = canvas.getContext("2d", { alpha: false })!;
      const { width: w, height: h } = canvas;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);
      const put = (i: number, x: number, y: number, bw: number, bh: number) => {
        const s = Math.min(bw / 16, bh / 9);
        const fw = s * 16, fh = s * 9;
        if (frames[i]) ctx.drawImage(frames[i], x + (bw - fw) / 2, y + (bh - fh) / 2, fw, fh);
        return [x + (bw - fw) / 2, y + (bh - fh) / 2, fw, fh] as const;
      };
      if (show !== "program") put(show, 0, 0, w, h);
      else if (!this.grid) {
        if (this.showsVideo) this.paintPanes(ctx, frames, w, h);
      }
      else {
        const px = devicePixelRatio;
        const g = this.cells(w, h);
        this.gridded.forEach((i, k) => {
          const [x, y, fw, fh] = put(i, g.x + (k % g.across) * g.w, g.y + Math.floor(k / g.across) * g.h, g.w, g.h);
          this.label(ctx, i, x, y + fh, px, fw);
          if (i === this.picked) {
            ctx.strokeStyle = this.colours[i]!;
            ctx.lineWidth = 3 * px;
            ctx.strokeRect(x + 1.5 * px, y + 1.5 * px, fw - 3 * px, fh - 3 * px);
          }
        });
      }
    }
  }
  /** The views the edit has on, each whole in its part of the picture. */
  private paintPanes(ctx: CanvasRenderingContext2D, frames: (VideoFrame | undefined)[], w: number, h: number, px = devicePixelRatio, now = performance.now()) {
    const s = Math.min(w / 16, h / 9);
    const W = s * 16, H = s * 9, left = (w - W) / 2, top = (h - H) / 2;
    const { on } = this;
    const { fills } = this;
    const placed = this.panes.at(on, on.length > 1 && fills, now);
    const split = on.length > 1 || this.panes.moving;
    const draw = ({ view, box, leaving, small }: Placed) => {
      const [x, y, bw, bh] = ((b: Box) => [left + b[0] * W, top + b[1] * H, b[2] * W, b[3] * H] as const)(box);
      const frame = frames[view];
      if (bw < 1 || bh < 1 || (leaving && !frame)) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, bw, bh);
      ctx.clip();
      ctx.fillStyle = "#15171a";
      ctx.fillRect(x, y, bw, bh);
      const alone = fills && view === on[0] && !leaving;
      // What a small window grows over keeps what is drawn on it until it is covered.
      const under = leaving && !small && fills && box[2] === 1;
      const watched = this.match.players[this.cast[view]!]!;
      if (frame) {
        ctx.drawImage(frame, x, y, bw, bh);
        // Too small to read on a part of the screen.
        if (alone || under) drawOverlay(ctx, [x, y, bw, bh], { match: this.match, watched, nameOf: this.nameOf, sides: this.sides, logos: this.logos, event: this.event, eventLogo: this.eventLogo, font: this.font });
      } else {
        ctx.font = `400 ${13 * px}px ${this.font}`;
        ctx.fillStyle = "#ffffffa6";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(this.waiting(view) ? "Waiting to respawn" : this.unbegun(view) ? "The recording starts after this" : this.inGap(view) ? "Not recorded here yet" : this.hasView(view) ? "The recording ends before this" : "Not recorded", x + bw / 2, y + bh / 2, bw);
        ctx.textAlign = "left";
      }
      // Over the names too, once it grows.
      if ((alone || under) && overlay.map && (frame || this.grown > 0)) drawMinimap(ctx, [x, y, bw, bh], { state: mapState(this), tick: this.tick, players: this.match.players, watched: watched.slot, fog: this.fog, font: this.font, grown: under ? 0 : this.grown, nameOf: this.nameOf });
      if (small) {
        ctx.restore();
        return this.title(ctx, view, x, y, bw, bh, W / 1920);
      }
      if (split && !alone && !under) {
        ctx.strokeStyle = "#000";
        ctx.lineWidth = 2 * px;
        ctx.strokeRect(x, y, bw, bh);
        if (on.length > 1 || leaving) this.label(ctx, view, x, y + bh, px, bw);
      }
      ctx.restore();
    };
    for (const p of placed) if (!p.small) draw(p);
    // Over one view or a whole split. A map that is grown over the picture already is the same one.
    const up = this.rise.at(this.mapUp, now);
    if (up > 0 && this.grown < 1) drawMinimap(ctx, [left, top, W, H], { state: mapState(this), tick: this.tick, players: this.match.players, watched: this.player.slot, fog: this.fog, font: this.font, grown: up, middle: true, nameOf: this.nameOf });
    // Over the maps too: neither reaches as far as these when it is large.
    for (const p of placed) if (p.small) draw(p);
  }
  /** Who a small window is of, on a bar along its top, and a frame in their colour round both. `u`: a pixel of a 1920 x 1080 picture. */
  private title(ctx: CanvasRenderingContext2D, i: number, x: number, y: number, w: number, h: number, u: number) {
    const p = this.match.players[this.cast[i]!]!;
    // As it grows in, the title does too.
    const k = Math.min(1, w / (160 * u));
    const th = TITLE * u * k, size = 21 * u * k, pad = 10 * u * k;
    const top = y - th, mid = top + th / 2 + u;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, top, w, th);
    ctx.fillStyle = "#101214";
    ctx.fill();
    ctx.clip();
    ctx.fillStyle = this.colours[i]!;
    ctx.fillRect(x, top, 5 * u * k, th);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const heard = i === this.heard && this.hasSound(i);
    const from = x + pad + 4 * u * k;
    const room = x + w - pad - (heard ? 24 * u * k : 0) - from;
    ctx.font = `700 ${size}px ${this.font}`;
    ctx.fillStyle = "#fff";
    const name = this.nameOf(p);
    const wide = Math.min(room, ctx.measureText(name).width);
    ctx.fillText(name, from, mid, room);
    // Their hero after it, where there is room for all of it.
    ctx.font = `500 ${size * 0.86}px ${this.font}`;
    if (name !== p.hero && wide + pad + ctx.measureText(p.hero).width <= room) {
      ctx.fillStyle = "#ffffffb0";
      ctx.fillText(p.hero, from + wide + pad, mid);
    }
    if (heard) this.speaker(ctx, x + w - pad - 14 * u * k, mid - u, 1.3 * u * k, "#fff");
    ctx.restore();
    ctx.strokeStyle = this.colours[i]!;
    ctx.lineWidth = 2 * u;
    ctx.strokeRect(x, top, w, th + h);
  }
  /** The player's name on their colour, in the corner over a point, with a speaker for the one that is heard. No wider than `room`. */
  private label(ctx: CanvasRenderingContext2D, i: number, x: number, bottom: number, px: number, room: number) {
    const name = this.nameOf(this.match.players[this.cast[i]!]!);
    ctx.font = `600 ${13 * px}px ${this.font}`;
    const heard = i === this.heard && this.hasSound(i) ? 19 * px : 0;
    const wide = Math.max(1, Math.min(ctx.measureText(name).width, room - heard - 16 * px));
    const tw = wide + 16 * px;
    ctx.fillStyle = this.colours[i]!;
    ctx.fillRect(x, bottom - 24 * px, tw + heard, 24 * px);
    ctx.fillStyle = "#000";
    ctx.textBaseline = "middle";
    ctx.fillText(name, x + 8 * px, bottom - 11.5 * px, wide);
    if (heard) this.speaker(ctx, x + tw - 2 * px, bottom - 12 * px, px, "#000");
  }
  private speaker(ctx: CanvasRenderingContext2D, sx: number, sy: number, px: number, colour: string) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    for (const [a, b] of [[0, -2], [3, -2], [7, -5.5], [7, 5.5], [3, 2], [0, 2]] as const) ctx.lineTo(sx + a * px, sy + b * px);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(sx + 7 * px, sy, 5 * px, -0.9, 0.9);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.5 * px;
    ctx.stroke();
  }
  /** The grid in a box: as near square as the number of views goes, each cell 16:9. */
  private cells(w: number, h: number) {
    const across = Math.max(1, Math.ceil(Math.sqrt(this.gridded.length)));
    const down = Math.max(1, Math.ceil(this.gridded.length / across));
    const s = Math.min(w / across / 16, h / down / 9);
    return { across, down, w: s * 16, h: s * 9, x: (w - across * s * 16) / 2, y: (h - down * s * 9) / 2 };
  }
  /** Which view of the grid is under a point of the screen, if any. */
  viewAt(e: { clientX: number; clientY: number }, el: HTMLElement): number | undefined {
    const r = el.getBoundingClientRect();
    const g = this.cells(r.width, r.height);
    const x = Math.floor((e.clientX - r.left - g.x) / g.w), y = Math.floor((e.clientY - r.top - g.y) / g.h);
    return x < 0 || y < 0 || x >= g.across ? undefined : this.gridded[y * g.across + x];
  }

  addSurface(s: Surface) {
    this.surfaces.add(s);
    const size = () => {
      s.canvas.width = Math.max(1, Math.round(s.canvas.clientWidth * devicePixelRatio));
      s.canvas.height = Math.max(1, Math.round(s.canvas.clientHeight * devicePixelRatio));
      this.dirty = true;
    };
    const watch = new ResizeObserver(size);
    watch.observe(s.canvas);
    size();
    return () => {
      watch.disconnect();
      this.surfaces.delete(s);
    };
  }
  onFrame(f: (tick: number, frame: number) => void) {
    this.frames.add(f);
    f(this.tick, this.shown);
    return () => void this.frames.delete(f);
  }
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  snapshot = () => this.version;
  changed() {
    this.version++;
    this.dirty = true;
    for (const f of this.listeners) f();
  }
}

/** Re-renders when a choice changes (not on every frame). */
export function useDeck(deck: Deck) {
  useSyncExternalStore(deck.subscribe, deck.snapshot);
  return deck;
}

/** Calls back on every frame shown, without React. */
export function useFrame(deck: Deck, f: (tick: number, frame: number) => void) {
  const latest = useRef(f);
  latest.current = f;
  useEffect(() => deck.onFrame((t, n) => latest.current(t, n)), [deck]);
}
