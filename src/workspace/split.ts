// Several players' views on screen at once: where each goes, and how they grow in and shrink away. Places are shares of
// the 16:9 picture, so a split looks the same however big it is shown.

/** The most views in a split. */
export const PANES = 4;
/** How long a change of split takes, in ms. */
const MOVE = 420;

/** x, y, width and height, 0 to 1. */
export type Box = readonly [number, number, number, number];

/** Every view whole: two side by side in the middle, three with the last under them, four in the corners. */
export function boxes(n: number): Box[] {
  if (n <= 1) return [[0, 0, 1, 1]];
  if (n === 2) return [[0, 0.25, 0.5, 0.5], [0.5, 0.25, 0.5, 0.5]];
  if (n === 3) return [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0.25, 0.5, 0.5, 0.5]];
  return [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]];
}

/** Where small windows go on a 1920 x 1080 picture: over our minimap, whose top is at 603, and under the players' names, which end at 176. */
const CORNER = { right: 1911, top: 186, bottom: 592, w: 426, gap: 10 };
/** How tall the title over a small window is there. */
export const TITLE = 34;

/** The first view whole, and the others small over the map, one above another. Alone there one is as wide as the map. */
export function insets(n: number): Box[] {
  const small = n - 1;
  const { right, top, bottom, gap } = CORNER;
  const h = Math.min((CORNER.w * 9) / 16, (bottom - top - gap * (small - 1)) / small - TITLE);
  const w = (h * 16) / 9;
  return [[0, 0, 1, 1], ...Array.from({ length: small }, (_, i): Box => [(right - w) / 1920, (bottom - h - (small - 1 - i) * (h + TITLE + gap)) / 1080, w / 1920, h / 1080])];
}

/** The middle of a box, which a view grows from and shrinks to. */
const middle = ([x, y, w, h]: Box): Box => [x + w / 2, y + h / 2, 0, 0];

const between = (a: Box, b: Box, k: number): Box => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];
const settle = (k: number) => 1 - (1 - k) ** 3;

/** Whether something is up over the picture, and how far it has come, 0 to 1. By the wall clock, as the panes are. */
export class Rise {
  private up: boolean | null = null;
  private from = 0;
  private began = -Infinity;
  /** Whether it was still moving when last asked. */
  moving = false;

  /** Forgets what was up, so what is next is there at once. */
  reset() {
    this.up = null;
    this.moving = false;
  }

  at(up: boolean, now: number): number {
    if (up !== this.up) {
      const cut = this.up === null || matchMedia("(prefers-reduced-motion: reduce)").matches;
      this.from = cut ? Number(up) : this.place(now);
      this.began = cut ? -Infinity : now;
      this.up = up;
    }
    this.moving = now - this.began < MOVE;
    return this.place(now);
  }
  private place(now: number) {
    return this.from + (Number(this.up) - this.from) * settle(Math.min(1, (now - this.began) / MOVE));
  }
}

interface Tile {
  view: number;
  from: Box;
  to: Box;
  leaving: boolean;
  /** A small window over the first view, with its title. */
  small: boolean;
}
export interface Placed {
  view: number;
  box: Box;
  leaving: boolean;
  small: boolean;
}

/** Follows which views are on, and says where each is at a time. By the wall clock: a change made while paused moves too. */
export class Panes {
  private tiles: Tile[] = [];
  private views: number[] = [];
  private inset = false;
  private began = -Infinity;
  /** Whether it was still moving when last asked. */
  moving = false;

  /** Forgets what was on, so the next views are there at once. */
  reset() {
    this.tiles = [];
    this.views = [];
    this.moving = false;
  }

  /** Where the views are, those to draw first first. `inset`: the first is whole, and the others are small over it. */
  at(views: number[], inset: boolean, now: number): Placed[] {
    if (views.join() !== this.views.join() || inset !== this.inset) this.turn(views, inset, now);
    const k = Math.min(1, (now - this.began) / MOVE);
    this.moving = k < 1;
    if (!this.moving) this.tiles = this.tiles.filter((t) => !t.leaving);
    return this.tiles.map((t) => ({ view: t.view, leaving: t.leaving, small: t.small, box: between(t.from, t.to, settle(k)) }));
  }

  private turn(views: number[], inset: boolean, now: number) {
    const was = this.tiles.length ? this.at(this.views, this.inset, now) : [];
    // From one player to another is a cut, on a split too: as many are on as before, so nothing comes or goes. Only changing places moves.
    const swapped = views.length === this.views.length && !views.every((v) => this.views.includes(v));
    // With small windows so is anything but one coming or going over the same view: views that grow over each other are hard to follow.
    const [fewer, more] = [this.views, views].sort((a, b) => a.length - b.length) as [number[], number[]];
    const same = views[0] === this.views[0] && fewer.length < more.length && fewer.every((v) => more.includes(v)) && (this.inset || this.views.length === 1) && (inset || views.length === 1);
    // One that becomes the whole picture grows to fill it, over what was there.
    const under = this.inset && (inset || views.length === 1) && this.views.indexOf(views[0]!) > 0 && !views.includes(this.views[0]!) ? this.views[0] : undefined;
    const cut = !was.length || (swapped && !inset && !this.inset) || ((inset || this.inset) && !same && under === undefined) || matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.views = [...views];
    this.inset = inset;
    this.began = cut ? -Infinity : now;
    const places = inset ? insets(views.length) : boxes(views.length);
    const staying = (v: number) => was.find((p) => p.view === v);
    const on = views.map((view, i): Tile => ({ view, from: staying(view)?.box ?? middle(places[i]!), to: places[i]!, leaving: false, small: inset && i > 0 }));
    const off = was.filter((p) => !views.includes(p.view)).map((p): Tile => ({ view: p.view, from: p.box, to: p.view === under ? p.box : middle(p.box), leaving: true, small: p.small }));
    // Those already there under those coming in, and those shrinking away over both. Small ones are always over the first.
    this.tiles = [
      ...off.filter((t) => t.view === under),
      ...(inset ? on : [...on.filter((t) => staying(t.view)), ...on.filter((t) => !staying(t.view))]),
      ...off.filter((t) => t.view !== under),
    ];
  }
}
