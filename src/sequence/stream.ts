import { useSyncExternalStore } from "react";
import { errorText, library, type Open } from "../app/library";
import { openView, viewsOf, type Filmed } from "../app/recording";
import { clips, momentOf, type Found, type Slide } from "../clips/store";
import { FPS } from "../player/view";
import { Deck, type Stretch } from "../workspace/deck";
import { overlay, picturesLoading } from "../workspace/overlay";
import { theatre } from "../workspace/looks/Theatre";
import { foundEnd, foundStart } from "../workspace/match";
import { Work } from "../workspace/work";
import { drawBoard, tryBoard, type Board } from "./board";
import { gainAt, edges, mixAt, place, planOf, soundOf, spotAt, type Heard, type Placed, type Plan } from "./plan";

// A presentation as one video: every clip with its cuts, one after another, with the changes between them. It draws any
// frame of that video on one canvas, 1920 x 1080. Game view shows that canvas and the export encodes it, so what is
// saved is what was watched. Changes to the slides are taken over without opening the clips again.

export const WIDTH = 1920;
export const HEIGHT = 1080;
/** Seconds ahead that a clip's videos are opened, and behind that they are kept. */
const AHEAD = 12;
const BEHIND = 2;
/** How long a slide of only text is shown, in seconds, unless it says. */
export const TEXT = 4;
/** The same for a scoreboard, which takes longer to read. */
export const BOARD = 8;

export interface Scene {
  slide: Slide;
  clip: Found | undefined;
  open: Open | null;
  deck: Deck | null;
  board: Board | null;
  recorded: Filmed[];
  plan: Plan | null;
  /** Frames. */
  length: number;
  /** Whose recording was heard on each frame that was drawn, by slot. The sound of an export is made of it. */
  voices: (number | null)[];
  /** How many of them play on the map, as nobody on screen was recorded there. */
  mapped: number;
  /** Why it isn't in the video. */
  problem: string;
  /** Its videos: not open, on their way, or open. `turn` goes up each time that changes. */
  videos: "no" | "coming" | "open";
  turn: number;
  /** Stops those on their way. */
  stop: AbortController | null;
}

function canvas() {
  const el = document.createElement("canvas");
  el.width = WIDTH;
  el.height = HEIGHT;
  return el;
}

export class Stream {
  scenes: Scene[] = [];
  /** Those with something to show, and where each is in the video. */
  shown: Scene[] = [];
  placed: Placed[] = [];
  length = 0;
  ready = false;
  playing = false;
  error = "";
  /** The frame that is drawn. -1: none yet. */
  drawn = -1;
  /** While it is exported it isn't watched, and no change is taken over. */
  busy = false;

  readonly canvas = canvas();
  private ctx = this.canvas.getContext("2d", { alpha: false })!;
  private second = canvas().getContext("2d", { alpha: false })!;
  private pos = 0;
  private dirty = true;
  private raf = 0;
  private before = 0;
  private closed = false;
  private turn = 0;
  private version = 0;
  private listeners = new Set<() => void>();
  private frames = new Set<(n: number) => void>();
  private wake: () => void = () => {};

  // The slides

  /** Takes over the slides as they are now. Clips that were in it already stay open. */
  async set(slides: readonly Slide[]) {
    if (this.busy) return;
    const turn = ++this.turn;
    const had = new Map(this.scenes.map((s) => [s.slide.id, s]));
    const next: Scene[] = [];
    for (const slide of slides) {
      const old = had.get(slide.id);
      if (old && old.slide.clip === slide.clip && old.slide.board === slide.board && old.slide.page === slide.page && (old.deck || old.board || (!slide.clip && !slide.board))) {
        old.slide = slide;
        next.push(old);
      } else next.push(await this.open(slide));
      if (turn !== this.turn || this.closed) return;
    }
    const at = this.at;
    const into = at ? this.pos - this.placed[this.shown.indexOf(at)]!.start : 0;
    for (const s of this.scenes) if (!next.includes(s)) this.release(s);
    this.scenes = next;
    this.lay();
    // The playhead stays in the scene it was in.
    const now = at ? this.shown.indexOf(at) : -1;
    this.seek(now >= 0 ? this.placed[now]!.start + Math.min(into, at!.length - 1) : Math.min(this.pos, this.length - 1));
    this.ready = true;
    this.changed();
  }
  private async open(slide: Slide): Promise<Scene> {
    const scene: Scene = { slide, clip: undefined, open: null, deck: null, board: null, recorded: [], plan: null, length: 0, voices: [], mapped: 0, problem: "", videos: "no", turn: 0, stop: null };
    if (slide.board) {
      if (!library.ready(slide.board)) return { ...scene, problem: "Its game has to be read first" };
      const board = await tryBoard(slide.board, slide.page);
      return typeof board === "string" ? { ...scene, problem: board } : { ...scene, board };
    }
    if (!slide.clip) return scene;
    const clip = (scene.clip = clips.find(slide.clip));
    if (!clip) return { ...scene, problem: "This clip is gone" };
    if (!library.ready(clip.file)) return { ...scene, problem: "Its game has to be read first" };
    try {
      const open = (scene.open = await library.game(clip.file));
      const { match } = open;
      const deck = new Deck(match, new Work(match, open.deck?.work.toSave() ?? [], () => {}), momentOf(match, clip));
      deck.colours = theatre.colours;
      deck.font = theatre.font;
      scene.recorded = await viewsOf(deck.match, clip.file, deck.moment);
      deck.startOn(scene.recorded.map((r) => deck.cast.indexOf(r.slot)).filter((i) => i >= 0));
      scene.deck = deck;
      scene.plan = planOf(deck.edit, deck.pauses);
      scene.length = scene.plan.length;
      const filmed = (s: Stretch) => deck.viewsOf(s).some((i) => scene.recorded.some((r) => r.slot === deck.cast[i]));
      scene.mapped = Math.round(scene.plan.beats.reduce((n, b) => n + (filmed(b.stretch) ? 0 : b.long), 0));
      if (!scene.length) scene.problem = "Everything in it was dropped";
    } catch (e) {
      scene.problem = errorText(e);
    }
    return scene;
  }
  private lay() {
    for (const s of this.scenes) if (!s.slide.clip) s.length = Math.round((s.slide.seconds ?? (s.slide.board ? BOARD : TEXT)) * FPS);
    this.shown = this.scenes.filter((s) => s.length > 0 && !s.problem && !s.slide.out);
    // One that was taken out has nothing to be ready for.
    for (const s of this.scenes) if (s.videos !== "no" && !this.shown.includes(s)) this.release(s);
    const { placed, length } = place(this.shown.map((s, i) => ({ length: s.length, ...(i > 0 && s.slide.join && { join: s.slide.join }) })));
    this.placed = placed;
    this.length = length;
    if (!length) {
      this.playing = false;
      this.drawn = -1;
      this.ctx.fillStyle = "#000";
      this.ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
  }

  /** The scene that is on. While two are, the one coming in. */
  get at(): Scene | undefined {
    const n = this.frame;
    return this.shown[this.placed.findLastIndex((p) => p.start <= n && n < p.end)];
  }
  placeOf(scene: Scene): Placed | undefined {
    return this.placed[this.shown.indexOf(scene)];
  }
  get frame() {
    return Math.max(0, Math.min(this.length - 1, Math.floor(this.pos)));
  }

  // The clips' videos: only those of the scenes round the playhead are open, as each is some 70 MB for half a minute.

  private keepNear(n: number) {
    this.shown.forEach((s, i) => {
      const p = this.placed[i]!;
      if (p.start < n + AHEAD * FPS && p.end > n - BEHIND * FPS) {
        if (s.videos === "no") void this.load(s);
      } else if (s.videos !== "no") this.release(s);
    });
  }
  private async load(s: Scene) {
    const { deck, clip } = s;
    s.videos = "coming";
    const turn = ++s.turn;
    const { signal } = (s.stop = new AbortController());
    if (deck && clip) {
      const used = new Set(deck.edit.filter((x) => x.on).flatMap((x) => deck.viewsOf(x)).map((i) => deck.cast[i]));
      try {
        await Promise.all(s.recorded.filter((r) => used.has(r.slot)).map(async (r) => {
          const view = await openView(deck, clip.file, r, signal);
          if (turn === s.turn) deck.setView(deck.cast.indexOf(r.slot), view);
          else view.close();
        }));
        if (turn !== s.turn) return;
        deck.onDecoded(() => this.wake());
        const first = spotAt(s.plan!, 0);
        deck.cue(first.at, first.into);
      } catch (e) {
        if (turn === s.turn) this.fail(errorText(e));
        return;
      }
    }
    s.videos = "open";
    this.dirty = true;
    this.wake();
  }
  private release(s: Scene) {
    s.turn++;
    s.stop?.abort();
    s.videos = "no";
    s.deck?.hear(false, 0);
    s.deck?.clearViews();
  }

  // Drawing

  /** Draws a frame of the video. False when it isn't all decoded yet: nothing is drawn then, and it is asked again. */
  private draw(n: number): boolean {
    const { on, black } = mixAt(this.placed, n);
    this.keepNear(n);
    let all = true;
    for (const { scene } of on) {
      const s = this.shown[scene]!;
      if (s.videos !== "open") all = false;
      else if (s.deck) {
        const { at, into } = spotAt(s.plan!, n - this.placed[scene]!.start);
        if (!s.deck.cue(at, into)) all = false;
      }
    }
    if (!all) return false;
    const now = (n * 1000) / FPS;
    this.ctx.globalAlpha = 1;
    on.forEach(({ scene, part }, i) => {
      const s = this.shown[scene]!;
      const to = i ? this.second : this.ctx;
      if (s.deck) {
        s.deck.dress(clips.sidesOf(s.clip!.file), clips.logosOf(s.clip!.file), clips.data.names, clips.eventOf(s.clip!.file), clips.eventLogo(s.clip!.file));
        s.deck.drawOn(to, now);
        const { deck } = s;
        s.voices[n - this.placed[scene]!.start] = deck.picked !== null && deck.hasSound(deck.heard) ? deck.cast[deck.heard]! : null;
      } else if (s.board) drawBoard(to, s.board, theatre.font);
      else drawText(to, s.slide);
      if (!i) return;
      this.ctx.globalAlpha = part;
      this.ctx.drawImage(this.second.canvas, 0, 0);
      this.ctx.globalAlpha = 1;
    });
    if (black > 0) {
      this.ctx.fillStyle = `rgb(0 0 0 / ${black})`;
      this.ctx.fillRect(0, 0, WIDTH, HEIGHT);
    }
    return true;
  }
  /** Draws a frame, waiting for what it needs: videos, and the pictures over them. */
  async render(n: number, stopped: () => boolean) {
    for (;;) {
      if (stopped() || this.closed) return;
      if (this.error) throw new Error(this.error);
      // Made before it looks, so a frame that comes meanwhile isn't missed. The timer is for a decoder that has to be started again.
      let timer = 0;
      const promise = new Promise<void>((resolve) => {
        this.wake = resolve;
        timer = window.setTimeout(resolve, 250);
      });
      const done = this.draw(n);
      if (!done) await promise;
      clearTimeout(timer);
      this.wake = () => {};
      if (!done) continue;
      const pictures = picturesLoading();
      if (!pictures) break;
      await pictures;
    }
    this.drawn = n;
    this.pos = n;
  }

  // Watching

  start() {
    this.before = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const ms = Math.max(0, Math.min(100, now - this.before));
      this.before = now;
      if (!this.busy) this.step(ms);
    };
    this.raf = requestAnimationFrame(loop);
    const hush = () => document.hidden && this.hush();
    document.addEventListener("visibilitychange", hush);
    const still = overlay.subscribe(() => (this.dirty = true));
    // A name from the site can come once a frame is already drawn.
    const named = clips.subscribe(() => (this.dirty = true));
    return () => {
      cancelAnimationFrame(this.raf);
      document.removeEventListener("visibilitychange", hush);
      still();
      named();
      this.close();
    };
  }
  private step(ms: number) {
    if (!this.length || this.error) return;
    const was = this.at;
    if (this.playing && this.drawn === this.frame) this.pos += (ms / 1000) * FPS;
    if (this.pos >= this.length) {
      this.pos = this.length - 1;
      this.playing = false;
      this.changed();
    }
    const n = this.frame;
    if (n !== this.drawn || this.dirty) {
      try {
        // The clock waits for the frame, so none is ever left out by a slow decoder.
        if (this.draw(n)) {
          this.drawn = n;
          this.dirty = false;
          for (const f of this.frames) f(n);
        }
      } catch (e) {
        this.fail(errorText(e));
      }
    }
    this.shown.forEach((s, i) => s.deck && s.videos === "open" && s.deck.hear(this.playing && !this.error && n >= this.placed[i]!.start && n < this.placed[i]!.end, gainAt(this.placed, i, n)));
    if (this.at !== was) this.changed();
  }
  private hush() {
    for (const s of this.shown) s.deck?.hear(false, 0);
  }
  toggle() {
    if (this.busy || !this.length) return;
    if (!this.playing && this.frame >= this.length - 1) this.seek(0);
    this.playing = !this.playing;
    this.changed();
  }
  pause() {
    this.playing = false;
    this.hush();
    this.changed();
  }
  seek(n: number) {
    this.pos = Math.max(0, Math.min(this.length - 1, Math.round(n)));
    for (const s of this.shown) s.deck?.still();
    this.dirty = true;
    this.changed();
  }
  /** Tries again after an error. */
  again() {
    this.error = "";
    for (const s of this.scenes) this.release(s);
    this.seek(this.pos);
  }

  /** All the sound there is, for the export, once every frame was drawn: whose recording of which clip, and when. `fades`: what its scene comes in and goes out over, in seconds. */
  sound(): (Heard & { file: string; clipFrom: number; found: number; start: number; fades: [[number, number], [number, number]] })[] {
    return this.shown.flatMap((s, i) => {
      const { deck, clip, plan } = s;
      if (!deck || !clip || !plan) return [];
      const of = (slot: number) => {
        const { start, from, lent } = s.recorded.find((r) => r.slot === slot)!;
        // The clip can start earlier or later than its recording does.
        const first = start / FPS + (deck.moment.from - from) / deck.match.tps;
        return { clipFrom: lent?.from ?? foundStart(deck.moment), found: lent?.found ?? foundEnd(deck.moment), start: first };
      };
      const { start } = this.placed[i]!;
      const fades = edges(this.placed, i).map((e) => e.map((n) => n / FPS)) as [[number, number], [number, number]];
      const heard = soundOf(plan, (n) => s.voices[n] ?? null);
      return heard.map((h) => ({ ...h, at: h.at + start / FPS, file: clip.file, ...of(h.slot), fades }));
    });
  }

  close() {
    this.closed = true;
    this.playing = false;
    this.wake();
    for (const s of this.scenes) this.release(s);
  }
  private fail(why: string) {
    this.error = why;
    this.playing = false;
    this.hush();
    this.wake();
    this.changed();
  }

  onFrame(f: (n: number) => void) {
    this.frames.add(f);
    return () => void this.frames.delete(f);
  }
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  snapshot = () => this.version;
  changed() {
    this.version++;
    for (const f of this.listeners) f();
  }
}
export function useStream(stream: Stream) {
  useSyncExternalStore(stream.subscribe, stream.snapshot);
  return stream;
}

/** A slide of only text, as it is when presenting. */
function drawText(ctx: CanvasRenderingContext2D, { title, notes }: Slide) {
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const wrap = (text: string, font: string, wide: number) => {
    ctx.font = font;
    return text.split("\n").flatMap((line) => {
      const out = [""];
      for (const word of line.split(" ")) {
        const both = out.at(-1) ? `${out.at(-1)} ${word}` : word;
        if (out.at(-1) && ctx.measureText(both).width > wide) out.push(word);
        else out[out.length - 1] = both;
      }
      return out;
    });
  };
  const big = `600 96px ${theatre.font}`, small = `400 40px ${theatre.font}`;
  const head = title ? wrap(title, big, 1460) : [];
  const text = notes ? wrap(notes, small, 1200) : [];
  const gap = head.length && text.length ? 40 : 0;
  let y = Math.max(60, (HEIGHT - head.length * 104 - gap - text.length * 56) / 2);
  const wide = Math.max(...head.map((l) => ((ctx.font = big), ctx.measureText(l).width)), ...text.map((l) => ((ctx.font = small), ctx.measureText(l).width)), 0);
  const x = (WIDTH - wide) / 2;
  ctx.font = big;
  ctx.fillStyle = "#fff";
  for (const l of head) ctx.fillText(l, x, y), (y += 104);
  y += gap;
  ctx.font = small;
  ctx.fillStyle = "#ffffffa6";
  for (const l of text) ctx.fillText(l, x, y), (y += 56);
}
