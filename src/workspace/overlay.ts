import { useSyncExternalStore } from "react";
import { inBar, type Match, type Player, type Sides } from "./match";

// What is drawn over a recording: who plays, round the game's own bar at the top, and a watermark of the player on
// screen. It is drawn on the video's canvas, in the places of Deadlock's HUD, so it is in anything made of that picture.

/** Which are on, everywhere in the app and also the next time it is opened. */
class Overlay {
  bar = localStorage.getItem("overlay.bar") !== "no";
  mark = localStorage.getItem("overlay.mark") === "yes";
  /** Our minimap over the game's (map/minimap.ts). */
  map = localStorage.getItem("overlay.map") !== "no";
  private version = 0;
  private listeners = new Set<() => void>();
  flip = (what: "bar" | "mark" | "map") => {
    this[what] = !this[what];
    localStorage.setItem(`overlay.${what}`, this[what] ? "yes" : "no");
    this.changed();
  };
  changed = () => {
    this.version++;
    for (const f of this.listeners) f();
  };
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  snapshot = () => this.version;
}
export const overlay = new Overlay();
export function useOverlay() {
  useSyncExternalStore(overlay.subscribe, overlay.snapshot);
  return overlay;
}

/** A team's picture by its address, or null for one without. */
export type Logos = readonly [string | null, string | null];

/** The tournament a game was in. `stage`: which qualifier of it, "" for the main event. */
export interface Event {
  name: string;
  stage: string;
}

const pictures = new Map<string, HTMLImageElement>();
const loading = new Set<Promise<void>>();
/** Once every picture asked for so far is there, or can't be had. Null: they are. An export waits for it. */
export const picturesLoading = () => (loading.size ? Promise.all(loading) : null);
/** Null until it is loaded, which has everything drawn again. */
export function picture(url: string | null) {
  if (!url) return null;
  let img = pictures.get(url);
  if (!img) {
    img = new Image();
    // Or the video's canvas could be seen, but not saved as a picture or a video.
    img.crossOrigin = "anonymous";
    let done = () => {};
    const promise = new Promise<void>((resolve) => (done = () => (loading.delete(promise), resolve())));
    loading.add(promise);
    img.onload = () => {
      done();
      overlay.changed();
    };
    img.onerror = () => done();
    // To a plain <img> this server sends its CORS header twice. The browser keeps that answer and then refuses it here, so
    // what is drawn on a canvas has an address of its own.
    img.src = url.startsWith("https://assets-bucket.deadlock-api.com/") ? `${url}?canvas` : url;
    pictures.set(url, img);
  }
  return img.complete && img.naturalWidth ? img : null;
}

// Places on a 1920 x 1080 picture, as Deadlock has them.

/** The middles of the first portrait of each side, and how far apart they are. */
const FIRST = [374, 1106] as const;
const APART = 88;
/** Under the portraits, their souls and the marks of who is seen. */
const NAMES = { y: 148, h: 28 };
/** Between the corner and the first portrait, on either side. */
const TEAM = { x: [88, 1592], y: 12, w: 240, h: 76 } as const;
/** Under both sides' souls, over the rift's bar and between the players' names. */
const EVENT = { mid: 960, y: 78, w: 216, h: 52 };
/** Between the queued item, which ends at 581, and the first ability, which starts at 792. */
const MARK = { x: 590, y: 988, w: 194, h: 72 };
const LOGO = 58;
/** How far the ends of a plate lean. */
const LEAN = 14;
/** The sides as the game's bar has them, and lit up. */
export const COLOUR = ["#d98a14", "#5076cd"] as const;
export const LIT = ["#ffbe4d", "#8fb2ff"] as const;
/** The plates' ground at the top and the bottom, a little of the side's colour in it. */
const GROUND = [["rgb(44 32 17 / 0.94)", "rgb(13 12 13 / 0.9)"], ["rgb(23 31 52 / 0.94)", "rgb(11 12 16 / 0.9)"]] as const;
const PLAIN = ["rgb(36 38 45 / 0.94)", "rgb(12 13 16 / 0.92)"] as const;
/** Narrow, as on a broadcast, so longer names fit. It comes with Windows. */
export const face = (font: string) => `Bahnschrift, ${font}`;

type Ctx = CanvasRenderingContext2D;

/** From one place to another, by [how far, colour]. */
export function shade(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, ...stops: [number, string][]) {
  const g = ctx.createLinearGradient(x0, y0, x1, y1);
  for (const [at, colour] of stops) g.addColorStop(at, colour);
  return g;
}
/** A plate with leaning ends, a mirror image of it for the right side. */
export function slab(ctx: Ctx, side: 0 | 1, x: number, y: number, w: number, h: number, lean = LEAN) {
  const [top, bottom] = side ? [0, lean] : [lean, 0];
  ctx.beginPath();
  ctx.moveTo(x + top, y);
  ctx.lineTo(x + w - lean + top, y);
  ctx.lineTo(x + w - lean + bottom, y + h);
  ctx.lineTo(x + bottom, y + h);
  ctx.closePath();
}
/** Text that stands off its ground. Shadows aren't scaled with the rest. */
export function raise(ctx: Ctx, blur: number, colour = "rgb(0 0 0 / 0.85)") {
  ctx.shadowColor = colour;
  ctx.shadowBlur = blur * ctx.getTransform().a;
}

/** A logo with a little light round it, so the dark parts of one still show on the plates. */
export function crest(ctx: Ctx, img: HTMLImageElement, x: number, y: number, side: number) {
  ctx.save();
  raise(ctx, 9, "rgb(255 255 255 / 0.6)");
  contain(ctx, img, x, y, side, side);
  ctx.restore();
}

export function contain(ctx: Ctx, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const s = Math.min(w / img.naturalWidth, h / img.naturalHeight);
  const iw = img.naturalWidth * s, ih = img.naturalHeight * s;
  ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
}

/** Sets the largest size, from `most` to `least`, all the lines fit in. */
export function size(ctx: Ctx, font: string, weight: number, lines: string[], w: number, most: number, least: number) {
  for (let px = most; ; px--) {
    ctx.font = `${weight} ${px}px ${font}`;
    if (px <= least || lines.every((l) => ctx.measureText(l).width <= w)) return px;
  }
}
export function cut(ctx: Ctx, text: string, w: number) {
  if (ctx.measureText(text).width <= w) return text;
  const all = [...text];
  while (all.length && ctx.measureText(`${all.join("")}…`).width > w) all.pop();
  return `${all.join("").trimEnd()}…`;
}
/** A name as two lines of about the same length, or one when it is a single word. */
function halves(name: string): string[] {
  const words = name.split(/\s+/);
  let best = [name];
  let least = Infinity;
  for (let i = 1; i < words.length; i++) {
    const two = [words.slice(0, i).join(" "), words.slice(i).join(" ")];
    const longest = Math.max(...two.map((l) => l.length));
    if (longest < least) [best, least] = [two, longest];
  }
  return best;
}

function team(ctx: Ctx, side: 0 | 1, name: string, logo: HTMLImageElement | null, font: string) {
  const { y, w, h } = TEAM;
  const x = TEAM.x[side];
  // From the outside, where the logo is, to the players.
  const out = side ? x + w : x, inner = side ? x : x + w;
  ctx.save();
  slab(ctx, side, x, y, w, h);
  ctx.fillStyle = shade(ctx, 0, y, 0, y + h, [0, GROUND[side][0]], [1, GROUND[side][1]]);
  ctx.fill();
  ctx.clip();
  // The side's colour, brightest at the players.
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = shade(ctx, inner, y + h, out, y, [0, COLOUR[side]], [0.6, `${COLOUR[side]}00`]);
  ctx.fillRect(x, y, w, h);
  // The logo again, large and faint, running off the plate.
  if (logo) {
    ctx.globalAlpha = 0.1;
    contain(ctx, logo, side ? x - 20 : x + w - 150, y - 45, 170, 170);
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = "rgb(255 255 255 / 0.22)";
  ctx.fillRect(x, y, w, 1.5);
  ctx.fillStyle = shade(ctx, out, 0, inner, 0, [0, COLOUR[side]], [1, LIT[side]]);
  ctx.fillRect(x, y + h - 5, w, 5);
  ctx.restore();

  // The logo is on the outside, the name next to the players.
  const pad = LEAN + 6;
  const room = w - pad * 2 - (logo ? LOGO + 8 : 0);
  const mid = y + (h - 5) / 2;
  ctx.save();
  raise(ctx, 5);
  if (logo) crest(ctx, logo, side ? x + w - pad - LOGO : x + pad, mid - LOGO / 2, LOGO);
  const shown = name.toUpperCase();
  let lines = [shown];
  let px = size(ctx, font, 700, lines, room, 36, 25);
  if (ctx.measureText(shown).width > room) {
    lines = halves(shown);
    px = size(ctx, font, 700, lines, room, 27, 15);
  }
  ctx.fillStyle = "#fff";
  ctx.textAlign = side ? "left" : "right";
  lines.forEach((l, i) => ctx.fillText(cut(ctx, l, room), side ? x + pad : x + w - pad, mid + (i - (lines.length - 1) / 2) * px + px * 0.06));
  ctx.restore();
}

function names(ctx: Ctx, side: 0 | 1, list: Player[], watched: Player, nameOf: (p: Player) => string, font: string) {
  const { y, h } = NAMES;
  const lean = 8;
  // The ends lean out past the first and the last, so every name has the same room.
  const left = FIRST[side] - APART / 2 - lean / 2;
  const w = APART * list.length + lean;
  slab(ctx, side, left, y, w, h, lean);
  ctx.fillStyle = shade(ctx, 0, y, 0, y + h, [0, GROUND[side][0]], [1, GROUND[side][1]]);
  ctx.fill();
  slab(ctx, side, left, y + h - 2.5, w, 2.5, 1);
  ctx.fillStyle = COLOUR[side];
  ctx.fill();
  const at = list.indexOf(watched);
  // All of one size, but for a name too long at the smallest that reads well.
  const all = size(ctx, font, 600, list.map(nameOf), APART - 14, 20, 16);
  list.forEach((p, i) => {
    const mid = FIRST[side] + i * APART;
    // Between two names, but not beside the lit one.
    if (i && i !== at && i !== at + 1) {
      slab(ctx, side, mid - APART / 2 - lean / 2, y + 6, lean / 2 + 1.5, h - 13, lean / 2);
      ctx.fillStyle = "rgb(255 255 255 / 0.25)";
      ctx.fill();
    }
    if (i === at) {
      ctx.save();
      raise(ctx, 12, COLOUR[side]);
      slab(ctx, side, mid - APART / 2 - lean / 2, y - 3, APART + lean, h + 6, lean);
      ctx.fillStyle = shade(ctx, 0, y - 3, 0, y + h + 3, [0, LIT[side]], [1, COLOUR[side]]);
      ctx.fill();
      ctx.restore();
    }
    const name = nameOf(p);
    size(ctx, font, i === at ? 700 : 600, [name], APART - 14, all + (i === at ? 1 : 0), 13);
    ctx.fillStyle = i === at ? "#120e08" : "#fff";
    ctx.textAlign = "center";
    ctx.fillText(cut(ctx, name, APART - 14), mid, y + h / 2 + (i === at ? 1 : 0));
  });
}

function tournament(ctx: Ctx, { name, stage }: Event, logo: HTMLImageElement | null, font: string) {
  const { mid, y, w, h } = EVENT;
  // Hangs from the souls, narrower at the bottom.
  const x = mid - w / 2;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w - LEAN, y + h);
  ctx.lineTo(x + LEAN, y + h);
  ctx.closePath();
  ctx.fillStyle = shade(ctx, 0, y, 0, y + h, [0, PLAIN[0]], [1, PLAIN[1]]);
  ctx.fill();
  ctx.clip();
  // Both sides' colours meet under it.
  ctx.fillStyle = shade(ctx, x, 0, x + w, 0, [0, COLOUR[0]], [0.42, LIT[0]], [0.5, "#fff"], [0.58, LIT[1]], [1, COLOUR[1]]);
  ctx.fillRect(x, y + h - 3, w, 3);
  ctx.restore();

  const pad = LEAN + 4;
  const gap = 9;
  const high = h - 15;
  // As wide as the logo is at that height, a wide one no more than a third of the room.
  const wide = logo ? Math.min(w / 3, (logo.naturalWidth / logo.naturalHeight) * high) : 0;
  const room = w - pad * 2 - (logo ? wide + gap : 0);
  const title = name.toUpperCase();
  let lines = [title];
  let px = size(ctx, font, 700, lines, room, 25, stage ? 14 : 21);
  if (!stage && ctx.measureText(title).width > room) {
    lines = halves(title);
    px = size(ctx, font, 700, lines, room, 21, 12);
  }
  const text = lines.map((l) => ({ l: cut(ctx, l, room), font: ctx.font, px, colour: "#fff" }));
  if (stage) {
    const small = size(ctx, font, 600, [stage], room, 16, 11);
    text.push({ l: cut(ctx, stage, room), font: ctx.font, px: small, colour: "#c3c8d2" });
  }
  let widest = 0;
  for (const t of text) {
    ctx.font = t.font;
    widest = Math.max(widest, ctx.measureText(t.l).width);
  }
  const from = mid - ((logo ? wide + gap : 0) + widest) / 2;
  if (logo) contain(ctx, logo, from, y + (h - 3 - high) / 2, wide, high);
  ctx.textAlign = "left";
  let at = y + (h - 3 - text.reduce((sum, t) => sum + t.px, 0)) / 2;
  for (const t of text) {
    ctx.font = t.font;
    ctx.fillStyle = t.colour;
    ctx.fillText(t.l, from + (logo ? wide + gap : 0), at + t.px * 0.56);
    at += t.px;
  }
}

function mark(ctx: Ctx, name: string, side: 0 | 1, team: string, logo: HTMLImageElement | null, font: string) {
  const { x, y, w, h } = MARK;
  const mid = y + h / 2;
  ctx.save();
  ctx.globalAlpha = 0.92;
  // Dark behind the words only, fading out towards the abilities.
  slab(ctx, 0, x, y, w, h);
  ctx.fillStyle = shade(ctx, x, 0, x + w, 0, [0, "rgb(12 13 16 / 0.72)"], [0.55, "rgb(12 13 16 / 0.5)"], [1, "rgb(12 13 16 / 0)"]);
  ctx.fill();
  slab(ctx, 0, x, y + h - 3, w, 3, 0.6);
  ctx.fillStyle = shade(ctx, x, 0, x + w, 0, [0, LIT[side]], [1, `${COLOUR[side]}00`]);
  ctx.fill();
  raise(ctx, 5);
  const wide = logo ? 48 : 0;
  if (logo) crest(ctx, logo, x + LEAN, mid - wide / 2 - 1, wide);
  // A bar in the side's colour, between the logo and the words.
  const bar = x + LEAN + (logo ? wide + 5 : 0);
  slab(ctx, 0, bar, y + 13, 13, h - 28, 9);
  ctx.fillStyle = shade(ctx, 0, y, 0, y + h, [0, LIT[side]], [1, COLOUR[side]]);
  ctx.fill();
  const at = bar + 18;
  const room = x + w - at;
  ctx.textAlign = "left";
  ctx.fillStyle = "#fff";
  size(ctx, font, 700, [name], room, 31, 16);
  ctx.fillText(cut(ctx, name, room), at, mid - 11);
  const under = team.toUpperCase();
  size(ctx, font, 600, [under], room, 18, 12);
  ctx.fillStyle = LIT[side];
  ctx.fillText(cut(ctx, under, room), at, mid + 16);
  ctx.restore();
}

/** Draws what is on over a recording that fills the box. */
export function drawOverlay(ctx: Ctx, [x, y, w, h]: readonly [number, number, number, number], of: { match: Match; watched: Player; nameOf: (p: Player) => string; sides: Sides; logos: Logos; event: Event | null; eventLogo: string | null; font: string }) {
  if (!overlay.bar && !overlay.mark) return;
  const { match, watched, nameOf, sides, logos, event, eventLogo } = of;
  const font = face(of.font);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(w / 1920, h / 1080);
  ctx.textBaseline = "middle";
  ctx.fontStretch = "semi-condensed";
  if (overlay.bar && event) tournament(ctx, event, picture(eventLogo), font);
  if (overlay.bar)
    for (const side of [0, 1] as const) {
      team(ctx, side, sides[side], picture(logos[side]), font);
      names(ctx, side, inBar(match, side), watched, nameOf, font);
    }
  if (overlay.mark) mark(ctx, nameOf(watched), watched.team, sides[watched.team], picture(logos[watched.team]), font);
  ctx.restore();
}
