import type { Join } from "../clips/store";
import { FPS } from "../player/view";
import type { Hold, Stretch } from "../workspace/deck";

// What a sequence shows on each of its frames, worked out before any of it plays: every clip's cuts, slow motion and
// freeze frames, and how one clip goes into the next. Game view and the export both go by it, so they can't differ.
// All of it is plain sums, 60 frames a second.

/** Some frames of the finished video that show a clip at one speed, or one frame of it held. */
export interface Beat {
  /** The first, counted from the clip's own start in the video, and how many. Not whole numbers. */
  at: number;
  long: number;
  /** The frame of the clip it starts on, and the one it stops before. */
  from: number;
  to: number;
  stretch: Stretch;
  hold?: Hold;
  /** The freeze frame that was just before it, which its first frame is still part of. */
  after?: Hold;
}
export interface Plan {
  beats: Beat[];
  /** Whole frames of video. */
  length: number;
}

/** An edit as it plays: without what was dropped, or the match's pauses. */
export function planOf(edit: readonly Stretch[], pauses: readonly [number, number][]): Plan {
  const beats: Beat[] = [];
  let at = 0;
  const add = (b: Omit<Beat, "at">) => {
    if (b.long <= 0) return;
    beats.push({ ...b, at });
    at += b.long;
  };
  for (const stretch of edit) {
    if (!stretch.on) continue;
    let from = stretch.from;
    const parts: [number, number][] = [];
    for (const [a, b] of [...pauses].sort((x, y) => x[0] - y[0])) {
      if (b <= from || a >= stretch.to) continue;
      if (a > from) parts.push([from, a]);
      from = b;
    }
    if (from < stretch.to) parts.push([from, stretch.to]);
    for (const [a, b] of parts) {
      let start = a;
      let after: Hold | undefined;
      const run = (to: number) => add({ long: (to - start) / stretch.speed, from: start, to, stretch, ...(after && { after }) });
      for (const hold of [...(stretch.holds ?? [])].sort((x, y) => x.at - y.at)) {
        if (hold.at < a || hold.at >= b) continue;
        run(hold.at);
        add({ long: hold.long, from: hold.at, to: hold.at + 1, stretch, hold });
        start = hold.at;
        after = hold;
      }
      run(b);
    }
  }
  return { beats, length: Math.round(at) };
}

/** What a clip shows on one frame of its part of the video: its frame, with the part of one that has gone by, and how far into a freeze frame. */
export function spotAt({ beats }: Plan, n: number): { at: number; into: number } {
  const b = beats.findLast((x) => x.at <= n + 1e-6) ?? beats[0]!;
  const gone = Math.max(0, n - b.at);
  if (b.hold) return { at: b.from, into: Math.max(1, Math.min(b.hold.long - 0.5, gone)) };
  const at = Math.min(b.to - 1e-3, b.from + gone * b.stretch.speed + 1e-6);
  return { at, into: b.after && Math.floor(at) === b.after.at ? b.after.long : 0 };
}

/** Where a scene is in the video, and how it comes in. */
export interface Placed {
  start: number;
  /** One past its last frame. */
  end: number;
  /** Frames the change from the one before takes. With `fade` they are on both scenes, with `black` half on each. 0: a cut. */
  joined: number;
  join: Join["kind"] | null;
}

/** Puts scenes one after another. A change takes at most half of either scene, so two of them never meet. */
export function place(scenes: readonly { length: number; join?: Join }[]): { placed: Placed[]; length: number } {
  const placed: Placed[] = [];
  let end = 0;
  scenes.forEach(({ length, join }, i) => {
    const before = scenes[i - 1]?.length ?? 0;
    const joined = join ? 2 * Math.floor(Math.min(join.seconds * FPS, before / 2, length / 2) / 2) : 0;
    const start = end - (join?.kind === "fade" ? joined : 0);
    end = start + length;
    placed.push({ start, end, joined, join: joined ? join!.kind : null });
  });
  return { placed, length: end };
}

/** What is on at a frame: the scenes to draw, each over the one before, and how much of the picture is black. */
export function mixAt(placed: readonly Placed[], n: number): { on: { scene: number; part: number }[]; black: number } {
  const last = placed.findLastIndex((p) => p.start <= n && n < p.end);
  const p = placed[last];
  if (!p) return { on: [], black: 1 };
  const gone = n - p.start + 0.5;
  if (p.join === "fade" && gone < p.joined) return { on: [{ scene: last - 1, part: 1 }, { scene: last, part: gone / p.joined }], black: 0 };
  let black = p.join === "black" ? Math.max(0, 1 - gone / (p.joined / 2)) : 0;
  const next = placed[last + 1];
  if (next?.join === "black") black = Math.max(black, 1 - (p.end - n - 0.5) / (next.joined / 2));
  return { on: [{ scene: last, part: 1 }], black };
}

/** How loud a scene is at a frame, 0 to 1. Two that cross are as loud together as one alone. */
export function gainAt(placed: readonly Placed[], scene: number, n: number): number {
  const p = placed[scene];
  if (!p || n < p.start || n >= p.end) return 0;
  const [rise, fall] = edges(placed, scene);
  return level(n, rise) * (1 - level(n, fall) ** 2) ** 0.5;
}
const level = (n: number, [from, to]: [number, number]) => (to <= from ? Number(n >= from) : Math.sin((Math.max(0, Math.min(1, (n - from) / (to - from))) * Math.PI) / 2));
/** The frames a scene's sound comes in over, and goes out over. */
export function edges(placed: readonly Placed[], scene: number): [[number, number], [number, number]] {
  const p = placed[scene]!;
  const next = placed[scene + 1];
  const long = (x: Placed | undefined) => (!x?.join ? 0 : x.join === "fade" ? x.joined : x.joined / 2);
  return [[p.start, p.start + long(p)], [p.end - long(next), p.end]];
}

/** A piece of a recording's sound in the finished video. All in seconds but the slot. */
export interface Heard {
  slot: number;
  /** Where in the clip. */
  from: number;
  speed: number;
  at: number;
  long: number;
  /** How long it takes to come in and to go out. */
  rise: number;
  fall: number;
}
/** Slower than this there is only rumble, as in the app. */
const SLOWEST = 0.25;
const BLEND = 0.25;
/** Enough that where two meet there is no click. */
const EDGE = 0.01;

/** The sound of a clip in its part of the video. `voice`: whose recording is heard on one of its frames; null for nobody's. */
export function soundOf({ beats }: Plan, voice: (n: number) => number | null): Heard[] {
  const out: (Heard & { to: number })[] = [];
  const add = (slot: number, b: Beat, start: number, end: number) => {
    const from = (b.from + (start - b.at) * b.stretch.speed) / FPS;
    const long = (end - start) / FPS;
    const next = { slot, from, to: from + long * b.stretch.speed, speed: b.stretch.speed, at: start / FPS, long, rise: EDGE, fall: EDGE };
    const last = out.at(-1);
    // Right after the one before, both in the video and in the clip.
    if (last && Math.abs(last.at + last.long - next.at) < 1e-6 && Math.abs(last.to - from) < 1e-6) {
      if (last.slot === slot && last.speed === next.speed) {
        last.long += long;
        last.to = next.to;
        return;
      }
      // From one player to another the first is heard on while the next comes in.
      if (last.slot !== slot) {
        const over = Math.min(BLEND, long);
        last.long += over;
        last.fall = next.rise = over;
      }
    }
    out.push(next);
  };
  for (const b of beats) {
    if (b.hold || b.stretch.speed < SLOWEST) continue;
    const end = b.at + b.long;
    let start = b.at;
    let now: number | null | undefined;
    for (let n = Math.ceil(b.at - 1e-6); n < end - 1e-6; n++) {
      const next = voice(n);
      if (now !== undefined && next !== now) {
        if (now !== null) add(now, b, start, n);
        start = n;
      }
      now = next;
    }
    if (now != null) add(now, b, start, end);
  }
  return out.map(({ to: _, ...h }) => h);
}
