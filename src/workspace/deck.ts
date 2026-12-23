import { useEffect, useRef, useSyncExternalStore } from "react";
import { FPS, View } from "../player/view";
import { clock, type Match, type Moment } from "./match";

// The one clock behind every look: it plays the edit, and the video, map, items and timelines all follow it.
// It lives outside React. React is told when a choice changes; anything that moves every frame uses useFrame.

export interface Stretch {
  /** Frames of the clip, `to` not included. */
  from: number;
  to: number;
  /** Which of the clip's views. */
  view: number;
  speed: number;
  on: boolean;
}

export const SPEEDS = [0.1, 0.25, 0.5, 0.75, 1, 1.5, 2];
const MIN_STRETCH = 6;
export const VIEWS = 4;

type Surface = { canvas: HTMLCanvasElement; show: "program" | number };

export class Deck {
  moment: Moment;
  playing = false;
  loop = true;
  /** Every view at once, instead of the one the edit picks. */
  grid = false;
  edit: Stretch[] = [];
  recorded: Set<number>;
  recording: { id: number; view: number; done: number } | null = null;
  /** The frame on screen. */
  shown = 0;
  length = 0;
  error: string | null = null;
  colours: string[] = ["#fff", "#fff", "#fff", "#fff"];
  font = "sans-serif";

  private pos = 0;
  private want: number | null = null;
  private inflight: number | null = null;
  private views: View[] = [];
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
  private edits = new Map<number, Stretch[]>();

  constructor(readonly match: Match) {
    const big = [...match.moments].sort((a, b) => b.size - a.size || b.people.length - a.people.length).filter((m) => m.people.length >= VIEWS);
    this.recorded = new Set([...big.slice(0, 5), ...big.filter((m) => m.kind === "gank").slice(0, 4)].map((m) => m.id));
    this.moment = big[0]!;
    this.open(this.moment);
    const loop = (now: number) => {
      this.step(Math.min(100, now - this.before));
      this.before = now;
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  async load(urls: string[]) {
    try {
      this.views = await Promise.all(urls.map((u) => View.load(u)));
      this.seek(this.shown);
    } catch (e) {
      this.error = String(e);
    }
    this.changed();
  }

  // What is on

  get hasVideo() {
    return this.recorded.has(this.moment.id);
  }
  /** Player slots of the clip's views. */
  get cast() {
    return this.moment.people.slice(0, VIEWS);
  }
  get at() {
    return this.edit.findIndex((s) => this.shown >= s.from && this.shown < s.to);
  }
  get stretch() {
    return this.edit[Math.max(0, this.at)]!;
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
  clock(frame = this.shown) {
    return clock(this.match, this.tickOf(frame));
  }

  // Moving

  open(m: Moment) {
    if (this.edit.length) this.edits.set(this.moment.id, this.edit);
    this.moment = m;
    this.length = Math.min(1790, Math.round(((m.to - m.from) / this.match.tps) * FPS));
    this.edit = this.edits.get(m.id) ?? [{ from: 0, to: this.length, view: 0, speed: 1, on: true }];
    this.undos = [];
    this.redos = [];
    this.playing = false;
    this.seek(0);
    this.changed();
  }
  neighbour(by: 1 | -1) {
    const next = this.match.moments[this.match.moments.indexOf(this.moment) + by];
    if (next) this.open(next);
  }
  /** Goes to a frame. While dragging this is called far faster than a decoder can jump: only the newest call counts. */
  seek(frame: number) {
    this.want = Math.max(0, Math.min(this.length - 1, Math.round(frame)));
    if (!this.hasVideo || !this.views.length) {
      this.pos = this.shown = this.want;
      this.want = this.inflight = null;
    }
    this.dirty = true;
  }
  nudge(by: number) {
    this.playing = false;
    this.seek((this.want ?? this.inflight ?? this.shown) + by);
    this.changed();
  }
  toggle() {
    if (!this.playing && !this.edit.some((s) => s.on && s.to > this.shown + 1)) {
      const first = this.edit.find((s) => s.on);
      if (!first) return;
      this.seek(first.from);
    }
    this.playing = !this.playing;
    this.changed();
  }

  // Editing. Every change replaces the list, so undo is the list before it.

  private set(next: Stretch[]) {
    this.undos.push(this.edit);
    this.redos = [];
    this.edit = next;
    this.changed();
  }
  undo() {
    const last = this.undos.pop();
    if (!last) return;
    this.redos.push(this.edit);
    this.edit = last;
    this.changed();
  }
  redo() {
    const next = this.redos.pop();
    if (!next) return;
    this.undos.push(this.edit);
    this.edit = next;
    this.changed();
  }
  get canUndo() {
    return this.undos.length > 0;
  }
  change(i: number, to: Partial<Stretch>) {
    if (this.edit[i]) this.set(this.edit.map((s, k) => (k === i ? { ...s, ...to } : s)));
  }
  pick(view: number) {
    if (view >= this.cast.length) return;
    this.grid = false;
    if (this.stretch.view === view) this.changed();
    else this.change(this.at, { view });
  }
  split() {
    const s = this.stretch;
    const f = this.shown;
    if (f - s.from < MIN_STRETCH || s.to - f < MIN_STRETCH) return;
    this.set(this.edit.flatMap((x) => (x === s ? [{ ...s, to: f }, { ...s, from: f }] : [x])));
  }
  /** Drags the cut between stretch i and the next. */
  moveCut(i: number, frame: number, first: boolean) {
    const a = this.edit[i], b = this.edit[i + 1];
    if (!a || !b) return;
    const f = Math.round(Math.max(a.from + MIN_STRETCH, Math.min(b.to - MIN_STRETCH, frame)));
    const next = this.edit.map((s, k) => (k === i ? { ...s, to: f } : k === i + 1 ? { ...s, from: f } : s));
    if (first) this.set(next);
    else {
      this.edit = next;
      this.changed();
    }
  }
  /** Drops everything before the playhead, or after it. */
  trim(side: "start" | "end") {
    const f = this.shown;
    this.set(
      this.edit.flatMap((s) => {
        if (s.to <= f) return [side === "start" ? { ...s, on: false } : s];
        if (s.from >= f) return [side === "end" ? { ...s, on: false } : s];
        return [{ ...s, to: f, on: side === "end" && s.on }, { ...s, from: f, on: side === "start" && s.on }];
      }),
    );
  }
  faster(by: 1 | -1) {
    const speed = SPEEDS[SPEEDS.indexOf(this.stretch.speed) + by];
    if (speed) this.change(this.at, { speed });
  }
  setGrid(on: boolean) {
    this.grid = on;
    this.changed();
  }
  setLoop(on: boolean) {
    this.loop = on;
    this.changed();
  }
  /** How long the edit plays for, in seconds. */
  get runs() {
    return this.edit.reduce((n, s) => n + (s.on ? (s.to - s.from) / FPS / s.speed : 0), 0);
  }

  /** Stands in for the recorder: same steps, made-up timing. */
  record() {
    if (this.recording || this.hasVideo) return;
    const id = this.moment.id;
    const views = this.cast.length;
    this.recording = { id, view: 0, done: 0 };
    const timer = setInterval(() => {
      const r = this.recording!;
      r.done += 0.05;
      if (r.done >= 1) {
        r.done = 0;
        r.view++;
      }
      if (r.view >= views) {
        clearInterval(timer);
        this.recording = null;
        this.recorded = new Set(this.recorded).add(id);
        if (this.moment.id === id) this.seek(this.shown);
      }
      this.changed();
    }, 100);
    this.changed();
  }

  // The clock

  private step(ms: number) {
    const was = this.shown;
    const wasIn = this.at;
    const video = this.hasVideo && this.views.length > 0;
    if (video) this.settle();
    if (this.playing && this.want === null && this.inflight === null) {
      this.pos += (ms / 1000) * FPS * this.stretch.speed;
      let n = Math.floor(this.pos);
      if (n >= this.stretch.to || !this.stretch.on) n = this.onward(n);
      if (n >= 0 && video) {
        while (n > this.shown && !this.views.every((v) => v.has(n))) n--;
        // Never lets the clock run away from the decoders.
        if (n === this.shown) this.pos = Math.min(this.pos, this.shown + 2);
      }
      if (n >= 0) this.shown = n;
    }
    if (this.shown !== was || this.dirty) {
      this.dirty = false;
      this.paint();
      for (const f of this.frames) f(this.tick, this.shown);
      if (this.at !== wasIn) this.changed();
    }
  }
  /** Past the end of a stretch: the frame to show next, or -1 when a jump is under way or the edit is over. */
  private onward(n: number): number {
    const next = this.edit.find((s) => s.on && s.to > Math.max(n, this.shown + 1));
    if (next && next.from <= n) return n;
    const to = next ?? (this.loop ? this.edit.find((s) => s.on) : undefined);
    if (to) this.seek(to.from);
    else {
      this.playing = false;
      this.changed();
    }
    return -1;
  }
  /** A decoder can fail when the graphics card is busy elsewhere. Starts them again, waiting longer each time, then says so. */
  private recover() {
    const failed = this.views.find((v) => v.error);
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
      for (const v of this.views) v.seek(to);
      this.inflight = to;
    }, 150 * 2 ** this.failures);
  }
  private settle() {
    this.recover();
    if (this.inflight !== null && this.views.every((v) => v.has(this.inflight!))) {
      this.pos = this.shown = this.inflight;
      this.inflight = null;
      this.failures = 0;
      this.dirty = true;
    }
    if (this.want === null || this.inflight !== null) return;
    this.inflight = this.want;
    this.want = null;
    // Frames already decoded, such as one step on, need no jump.
    if (!this.views.every((v) => v.has(this.inflight!))) for (const v of this.views) v.seek(this.inflight);
  }

  // Drawing

  private paint() {
    // During a jump the old frame is gone, and asking for it would have the views throw away the new one's.
    if (!this.hasVideo || !this.views.length || this.inflight !== null) return;
    const frames = this.views.map((v) => v.take(this.shown));
    if (frames.some((f) => !f)) return;
    for (const { canvas, show } of this.surfaces) {
      const ctx = canvas.getContext("2d", { alpha: false })!;
      const { width: w, height: h } = canvas;
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, w, h);
      const put = (i: number, x: number, y: number, bw: number, bh: number) => {
        const s = Math.min(bw / 16, bh / 9);
        const fw = s * 16, fh = s * 9;
        ctx.drawImage(frames[i]!, x + (bw - fw) / 2, y + (bh - fh) / 2, fw, fh);
        return [x + (bw - fw) / 2, y + (bh - fh) / 2, fw, fh] as const;
      };
      if (show !== "program") put(show, 0, 0, w, h);
      else if (!this.grid) put(Math.min(this.stretch.view, this.cast.length - 1), 0, 0, w, h);
      else {
        const px = devicePixelRatio;
        const s = Math.min(w / 16, h / 9);
        const gw = s * 16, gh = s * 9;
        this.cast.forEach((slot, i) => {
          const [x, y, fw, fh] = put(i, (w - gw) / 2 + (i % 2) * (gw / 2), (h - gh) / 2 + Math.floor(i / 2) * (gh / 2), gw / 2, gh / 2);
          const name = this.match.players[slot]!.hero;
          ctx.font = `600 ${13 * px}px ${this.font}`;
          const tw = ctx.measureText(name).width + 16 * px;
          ctx.fillStyle = this.colours[i]!;
          ctx.fillRect(x, y + fh - 24 * px, tw, 24 * px);
          ctx.fillStyle = "#000";
          ctx.textBaseline = "middle";
          ctx.fillText(name, x + 8 * px, y + fh - 11.5 * px);
          if (i === this.stretch.view) {
            ctx.strokeStyle = this.colours[i]!;
            ctx.lineWidth = 3 * px;
            ctx.strokeRect(x + 1.5 * px, y + 1.5 * px, fw - 3 * px, fh - 3 * px);
          }
        });
      }
    }
  }
  /** Which view of the grid is under a point of the screen. */
  viewAt(e: { clientX: number; clientY: number }, el: HTMLElement): number {
    const r = el.getBoundingClientRect();
    return (e.clientX > r.left + r.width / 2 ? 1 : 0) + (e.clientY > r.top + r.height / 2 ? 2 : 0);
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
