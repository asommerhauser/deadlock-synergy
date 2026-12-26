import { laneName, lifeAt, pathBetween, sightAt, type GsObject, type GsTeam } from "@dsm/shared";
import { Maximize, Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import type { Hero } from "../stats/heroes";
import { GRID, controlField, frontLine, insideOf, paintHeat, rgbOf, type ControlField, type Rgb } from "./control";
import { paintShape, touches, type Drawing, type Shape } from "./Draw";
import { litGround } from "./fog";
import { BUFFS, iconSet, type MapIconName } from "./icons";
import { MID_BOSS_OPENS_S, backIn, campAt, clockOf, clockText, countdown, deadAt, frontAt, healthAt, laneTag, lifePart, placeAt, spawnerAt, waveAlong, waveAt, type MapPlayer, type MapState } from "./state";

// The map itself: one canvas drawn every frame from the moment the viewer is on. Everything that stands
// still is looked up by its lives (when it appeared, when it was taken); players and waves are placed
// between their samples. Wheel zooms on the pointer, drag moves, double-click fits it again. In the drawing
// mode (Draw.tsx) the left button draws and the others move. By touch: two fingers zoom and move (while drawing
// too), one moves or draws, a tap says what is there.

export interface Layers {
  /** Wooden crates and golden statues, as small dots. Heavy crates always show. */
  boxes: boolean;
  waves: boolean;
  denies: boolean;
  /** What each player buys, beside their name in the side panels (MapViewer.tsx). */
  buys: boolean;
  names: boolean;
  trails: boolean;
}

/** A spot a panel row points at. `left`: seconds until it is back at a tick (null: it is up); without it the spot just gets a ring. */
export interface Mark {
  x: number;
  y: number;
  left?: (tick: number) => number | null;
}

interface Hit {
  x: number;
  y: number;
  r: number;
  lines: string[];
  /** The player it is. */
  slot?: number;
}

const MAP_ART: Record<string, string> = { dl_midtown: "/maps/midtown.webp" };

/** What isn't either side's: fixed colours that read on both themes. */
const INK = {
  camp: "oklch(0.8 0.05 170)",
  crate: "oklch(0.68 0.07 65)",
  tough: "oklch(0.74 0.13 55)",
  statue: "oklch(0.85 0.15 92)",
  rift: "oklch(0.74 0.14 285)",
  boss: "oklch(0.85 0.15 92)",
};
const CAMP_ICON = { 1: "camp1.svg", 2: "camp2.svg", 3: "camp3.svg", vault: "vault.svg" } as const;
const OBJECTIVE_NAME: Record<string, string> = { guardian: "Guardian", walker: "Walker", base_guardian: "Base guardian", shrine: "Shrine", patron: "Patron", mid_boss: "Mid boss" };
const TIER_NAME: Record<string, string> = { 1: "Small camp", 2: "Medium camp", 3: "Large camp", vault: "Sinner's Sacrifice", mid: "Mid boss" };
const TRAIL_S = 8;
/** How long a deny stays on the map, in match seconds. */
const DENY_S = 5;
/** The control view: milliseconds between looks at who holds what, and about how long a change takes to show. */
const HEAT_EVERY = 33;
const HEAT_EASE = 160;

/** A map on a phone. */
const small = (w: number, h: number) => Math.min(w, h) < 500;
/** How large the whole map is drawn. A small one stays inside its edges, where the bases are; a large one may run a little over. */
const fitted = (w: number, h: number) => Math.min(w, h) * (small(w, h) ? 0.98 : 1.04);

export interface Home {
  zoom: number;
  x: number;
  y: number;
}
const WHOLE: Home = { zoom: 1, x: 0, y: 0 };

export function MapCanvas({
  state,
  tick,
  heroes,
  layers,
  control,
  fog,
  drawing,
  marks,
  focus,
  onHover,
  picks,
  onPick,
  cast,
  home = WHOLE,
  children,
}: {
  state: MapState;
  /** The moment shown: read every frame, never a render. */
  tick: MutableRefObject<number>;
  heroes: Map<number, Hero>;
  layers: Layers;
  /** Who holds which part of the map, as heat with the line between the sides, in place of everything on it. */
  control: boolean;
  /** Show only what this side could see; null: everything. */
  fog: GsTeam | null;
  drawing: Drawing;
  /** Spots to ring: what a panel row is pointing at. */
  marks: MutableRefObject<Mark[]>;
  /** A player (slot) to ring. */
  focus: MutableRefObject<number | null>;
  /** The player (slot) under the pointer, or null. */
  onHover: (slot: number | null) => void;
  /** The players (slots) a click picks. */
  picks?: ReadonlySet<number>;
  onPick?: (slot: number) => void;
  /** The players it is about, each with a colour to ring them in (null: none); the rest are dimmed. Without it, nobody is. */
  cast?: ReadonlyMap<number, string | null>;
  /** What it opens on and goes back to: a zoom, and the spot in the middle of it. */
  home?: Home;
  /** Controls laid over the map's corner. */
  children?: ReactNode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef({ zoom: 1, panX: 0, panY: 0 });
  const hits = useRef<Hit[]>([]);
  const portraits = useRef(new Map<number, HTMLImageElement>());
  const layersRef = useRef(layers);
  layersRef.current = layers;
  const controlRef = useRef(control);
  controlRef.current = control;
  const fogRef = useRef(fog);
  fogRef.current = fog;
  const castRef = useRef(cast);
  castRef.current = cast;
  const homeRef = useRef(home);
  homeRef.current = home;
  /** Back to the home view, worked out at the next frame, when the size is known. */
  const goHome = useRef(true);
  useEffect(() => void (goHome.current = true), [home.zoom, home.x, home.y]);
  const sketch = drawing.store;
  /** The shape under the pen, not yet let go of. */
  const wet = useRef<Shape | null>(null);
  /** Where the eraser is, and whether this press has taken anything yet. */
  const rub = useRef<{ x: number; y: number; took: boolean } | null>(null);
  useEffect(() => {
    // Leaving the mode drops a half-drawn shape.
    if (!drawing.on) wet.current = rub.current = null;
    else setTip(null);
  }, [drawing.on]);
  const [tip, setTip] = useState<{ x: number; y: number; lines: string[] } | null>(null);
  /** The pointer is on a player a click picks. */
  const [over, setOver] = useState(false);
  const [grabbing, setGrabbing] = useState(false);

  // Hero portraits, as they arrive.
  useEffect(() => {
    for (const p of state.players) {
      const url = heroes.get(p.hero_id)?.small_url;
      if (!url || portraits.current.has(p.hero_id)) continue;
      const img = new Image();
      img.src = url;
      portraits.current.set(p.hero_id, img);
    }
  }, [state, heroes]);

  useEffect(() => {
    const el = canvas.current;
    const box = wrap.current;
    if (!el || !box) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;

    let w = 0;
    let h = 0;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      w = box.clientWidth;
      h = box.clientHeight;
      el.width = Math.max(1, Math.round(w * dpr));
      el.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const sized = new ResizeObserver(resize);
    sized.observe(box);

    // The theme's colours, and the map art tinted with them. Read again when the theme flips.
    let ink = { fg: "#fff", bg: "#000", muted: "#888", teams: ["orange", "teal"] as [string, string], font: "sans-serif" };
    let art: HTMLCanvasElement | null = null;
    const icons = iconSet();
    // The control view: worked out only once it is asked for.
    let field: ControlField | null = null;
    const target = new Float32Array(GRID * GRID);
    const heat = new Float32Array(GRID * GRID);
    const heatEl = document.createElement("canvas");
    heatEl.width = heatEl.height = GRID;
    const heatCtx = heatEl.getContext("2d")!;
    const heatPx = heatCtx.createImageData(GRID, GRID);
    let inside: Uint8Array | null = null;
    const lit = litGround(state);
    let sides: [Rgb, Rgb] | null = null;
    let line: number[] = [];
    let heatAt = -Infinity;
    const base = new Image();
    const tint = () => {
      icons.clear();
      const css = getComputedStyle(el);
      const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
      ink = { fg: v("--foreground", "#fff"), bg: v("--background", "#000"), muted: v("--muted-foreground", "#888"), teams: [v("--chart-4", "orange"), v("--chart-2", "teal")], font: css.fontFamily || "sans-serif" };
      sides = null;
      if (!base.complete || !base.naturalWidth) return;
      inside ??= insideOf(base);
      art = document.createElement("canvas");
      art.width = base.naturalWidth;
      art.height = base.naturalHeight;
      const a = art.getContext("2d")!;
      a.drawImage(base, 0, 0);
      a.globalCompositeOperation = "source-in";
      a.fillStyle = ink.fg;
      a.fillRect(0, 0, art.width, art.height);
    };
    base.onload = tint;
    base.src = MAP_ART[state.raw.map] ?? MAP_ART.dl_midtown!;
    tint();
    const themed = new MutationObserver(tint);
    themed.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    const [minX, minY, maxX, maxY] = state.raw.bounds;
    const tps = state.raw.tps;
    const midCamp = state.camps.find((c) => c.tier === "mid") ?? null;

    const draw = (now: number) => {
      const t = Math.max(state.raw.first, Math.min(state.raw.last, tick.current));
      if (goHome.current && w && h) {
        const to = homeRef.current;
        const all = fitted(w, h) * to.zoom;
        view.current = to.zoom === 1 ? { zoom: 1, panX: 0, panY: 0 } : { zoom: to.zoom, panX: (0.5 - (to.x - minX) / (maxX - minX)) * all, panY: ((to.y - minY) / (maxY - minY) - 0.5) * all };
        goHome.current = false;
      }
      const { zoom, panX, panY } = view.current;
      const side = fitted(w, h) * zoom;
      const ox = w / 2 - side / 2 + panX;
      const oy = h / 2 - side / 2 + panY;
      const sx = (x: number) => ox + ((x - minX) / (maxX - minX)) * side;
      const sy = (y: number) => oy + (1 - (y - minY) / (maxY - minY)) * side;
      const k = Math.max(small(w, h) ? 0.6 : 0.8, Math.min(2.4, (Math.sqrt(zoom) * Math.min(w, h)) / 860));
      // On a phone the camps' and buffs' timers would cover the map: they come as it is zoomed in, and names go when it is smallest.
      const timers = side >= 620;
      const named = side >= 300;
      const show = layersRef.current;
      const out: Hit[] = [];
      const clock = clockOf(state, t);

      ctx.clearRect(0, 0, w, h);
      const fog = controlRef.current ? null : fogRef.current;
      if (fog !== null) {
        ctx.imageSmoothingEnabled = true;
        // The best smoothing costs a third of the frames here, and a light has no detail to keep.
        ctx.imageSmoothingQuality = "low";
        ctx.globalAlpha = 0.45;
        ctx.drawImage(lit.at(t, fog, ink.teams[fog], inside), ox, oy, side, side);
        ctx.globalAlpha = 1;
      }
      if (art) {
        ctx.globalAlpha = 0.16;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(art, ox, oy, side, side);
        ctx.globalAlpha = 1;
      }

      const path = {
        circle: (x: number, y: number, r: number) => (ctx.beginPath(), ctx.arc(x, y, r, 0, Math.PI * 2)),
        diamond: (x: number, y: number, r: number) => (ctx.beginPath(), ctx.moveTo(x, y - r), ctx.lineTo(x + r, y), ctx.lineTo(x, y + r), ctx.lineTo(x - r, y), ctx.closePath()),
      };
      type Shape = keyof typeof path;
      /** A solid mark with a thin edge in the page colour, so neighbours stay apart. */
      const solid = (shape: Shape, x: number, y: number, r: number, color: string, alpha = 1) => {
        path[shape](x, y, r);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = ink.bg;
        ctx.stroke();
        ctx.globalAlpha = 1;
      };
      const hollow = (shape: Shape, x: number, y: number, r: number, color: string, alpha = 0.55) => {
        path[shape](x, y, r);
        ctx.globalAlpha = alpha;
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = color;
        ctx.stroke();
        ctx.globalAlpha = 1;
      };
      /** One of the game's icons, `r` from its middle to its edge; `color` for the ones the game tints. */
      const icon = (name: MapIconName, x: number, y: number, r: number, color: string | null = null, alpha = 1) => {
        const img = icons.stamp(name, color, ink.bg);
        if (!img) return;
        const half = r * icons.scale;
        ctx.globalAlpha = alpha;
        ctx.drawImage(img, x - half, y - half, half * 2, half * 2);
        ctx.globalAlpha = 1;
      };
      const text = (s: string, x: number, y: number, color: string, size = 10, weight = 600) => {
        ctx.font = `${weight} ${Math.round(size)}px ${ink.font}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.lineJoin = "round";
        ctx.lineWidth = 3;
        ctx.strokeStyle = ink.bg;
        ctx.strokeText(s, x, y);
        ctx.fillStyle = color;
        ctx.fillText(s, x, y);
      };
      /** A health ring, drawn only once something has taken damage. */
      const ring = (x: number, y: number, r: number, part: number, color: string) => {
        if (part >= 0.999) return;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.lineWidth = 2;
        ctx.strokeStyle = ink.bg;
        ctx.globalAlpha = 0.8;
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * part);
        ctx.strokeStyle = color;
        ctx.stroke();
      };
      const timerSize = Math.max(9, 9.5 * k);
      const back = (seconds: number | null) => (seconds === null ? null : `back in ${countdown(seconds)}`);

      // ---- who holds what, easing from one look to the next so a death or a jump along the bar melts over
      const control = controlRef.current;
      if (!control) heatAt = -Infinity;
      else {
        if (now - heatAt >= HEAT_EVERY) {
          field ??= controlField(state);
          sides ??= [rgbOf(ink.teams[0]), rgbOf(ink.teams[1])];
          field.at(t, target);
          const ease = 1 - Math.exp(-(now - heatAt) / HEAT_EASE);
          for (let c = 0; c < heat.length; c++) heat[c]! += (target[c]! - heat[c]!) * ease;
          heatAt = now;
          paintHeat(heatPx, heat, inside, sides);
          heatCtx.putImageData(heatPx, 0, 0);
          line = frontLine(heat, inside);
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(heatEl, ox, oy, side, side);
        ctx.beginPath();
        for (let i = 0; i < line.length; i += 4) {
          ctx.moveTo(ox + line[i]! * side, oy + line[i + 1]! * side);
          ctx.lineTo(ox + line[i + 2]! * side, oy + line[i + 3]! * side);
        }
        ctx.lineCap = "round";
        for (const [width, color] of [[5 * k, ink.bg], [2.25 * k, ink.fg]] as const) {
          ctx.lineWidth = width;
          ctx.strokeStyle = color;
          ctx.stroke();
        }
      }

      if (!control) {
        // ---- lanes: each side's colour from its own base to where the waves meet, brighter where its waves stand
        if (show.waves) {
          ctx.lineJoin = "round";
          const stroke = (points: [number, number][], width: number, color: string, alpha: number, cap: CanvasLineCap = "butt") => {
            ctx.beginPath();
            points.forEach(([px, py], i) => (i ? ctx.lineTo(sx(px), sy(py)) : ctx.moveTo(sx(px), sy(py))));
            ctx.lineCap = cap;
            ctx.lineWidth = width;
            ctx.strokeStyle = color;
            ctx.globalAlpha = alpha;
            ctx.stroke();
            ctx.globalAlpha = 1;
          };
          for (const l of state.lanes) {
            const front = frontAt(state, l, t);
            stroke(l.path, 9 * k, ink.bg, 0.7);
            if (front === null) {
              stroke(l.path, 6 * k, ink.muted, 0.3);
              continue;
            }
            stroke(pathBetween(l.path, l.lengths, 0, front), 6 * k, ink.teams[0], 0.5);
            stroke(pathBetween(l.path, l.lengths, front, l.length), 6 * k, ink.teams[1], 0.5);
            for (const wv of l.waves) {
              const at = waveAt(state, wv, t);
              if (!at) continue;
              const mid = waveAlong(l, at);
              // As long as the wave is big, and never over the line into the other side's colour.
              const half = 130 + 45 * Math.min(8, at.n);
              const from = Math.max(0, wv.team === 0 ? Math.min(mid - half, front - half) : Math.max(mid - half, front));
              const to = Math.min(l.length, wv.team === 0 ? Math.min(mid + half, front) : Math.max(mid + half, front + half));
              const part = pathBetween(l.path, l.lengths, from, to);
              stroke(part, 11 * k, ink.bg, 1, "round");
              stroke(part, 8 * k, ink.teams[wv.team], 1, "round");
              const [hx, hy] = pathBetween(l.path, l.lengths, (from + to) / 2, (from + to) / 2)[0]!;
              out.push({ x: sx(hx), y: sy(hy), r: 8 * k, lines: [`${state.sides[wv.team].name} wave`, `${at.n} ${at.n === 1 ? "trooper" : "troopers"}, ${laneName(wv.lane) ?? `lane ${wv.lane}`}`] });
            }
            // The line itself: a bar across the lane.
            const [[ax, ay], [bx, by]] = [pathBetween(l.path, l.lengths, Math.max(0, front - 60), front)[0]!, pathBetween(l.path, l.lengths, front, Math.min(l.length, front + 60)).at(-1)!];
            const a = Math.atan2(sy(by) - sy(ay), sx(bx) - sx(ax)) + Math.PI / 2;
            const [fx, fy] = [(sx(ax) + sx(bx)) / 2, (sy(ay) + sy(by)) / 2];
            for (const [width, reach, color] of [[5 * k, 9.5 * k, ink.bg], [2.5 * k, 8.5 * k, ink.fg]] as const) {
              ctx.beginPath();
              ctx.moveTo(fx - Math.cos(a) * reach, fy - Math.sin(a) * reach);
              ctx.lineTo(fx + Math.cos(a) * reach, fy + Math.sin(a) * reach);
              ctx.lineWidth = width;
              ctx.strokeStyle = color;
              ctx.stroke();
            }
          }
          // Which lane is which, over its waves.
          for (const l of state.lanes) {
            const tag = laneTag(l);
            for (const [px, py] of tag?.spots ?? []) {
              const x = sx(px), y = sy(py), r = 6.5 * k;
              ctx.beginPath();
              ctx.roundRect(x - r, y - r, r * 2, r * 2, 3 * k);
              ctx.fillStyle = tag!.color;
              ctx.fill();
              ctx.lineWidth = 2;
              ctx.strokeStyle = ink.bg;
              ctx.stroke();
              ctx.font = `800 ${Math.round(9.5 * k)}px ${ink.font}`;
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillStyle = "#0b0c0f";
              ctx.fillText(tag!.letter, x, y + 0.5 * k);
              out.push({ x, y, r, lines: [`${tag!.name} lane`] });
            }
          }
        }

        // ---- boxes
        const box = (o: GsObject, r: number, color: string, name: string) => {
          if (!lifeAt(o.lives, t).up) return;
          const x = sx(o.x);
          const y = sy(o.y);
          solid("circle", x, y, r, color, 0.8);
          out.push({ x, y, r: Math.max(r, 4), lines: [name] });
        };
        if (show.boxes) {
          for (const o of state.of.crate) box(o, 1.5 * k, INK.crate, "Crate");
          for (const o of state.of.statue) box(o, 1.9 * k, INK.statue, "Golden statue");
        }
        for (const o of state.of.tough_crate) {
          const up = lifeAt(o.lives, t).up;
          const x = sx(o.x);
          const y = sy(o.y);
          icon("heavy-crate.svg", x, y, 4.2 * k, INK.tough, up ? 1 : 0.3);
          out.push({ x, y, r: 4.5 * k, lines: ["Heavy crate", up ? "" : (back(backIn(state, o, t)) ?? "")] });
        }

        // ---- camps, with the game's own timer under the ones that are down
        for (const c of state.camps) {
          if (c.tier === "mid") continue;
          const camp = campAt(state, c, t);
          const x = sx(c.x);
          const y = sy(c.y);
          const name = TIER_NAME[c.tier] ?? "Camp";
          const size = (c.tier === "vault" ? 7.5 : 6.4 + c.tier * 0.8) * k;
          icon(CAMP_ICON[c.tier], x, y, size, null, camp.up > 0 ? 1 : 0.35);
          if (timers && camp.up === 0 && camp.back !== null) text(countdown(camp.back), x, y + size + timerSize * 0.6, INK.camp, timerSize);
          out.push({ x, y, r: size + 1, lines: [name, camp.up > 0 ? (c.tier === "vault" ? "" : `${camp.up} up`) : (back(camp.back) ?? "")] });
        }

        // ---- objectives
        const objective = (o: GsObject, mark: MapIconName | null, r: number) => {
          const color = ink.teams[o.team ?? 0];
          const x = sx(o.x);
          const y = sy(o.y);
          const hp = healthAt(o, t);
          const who = o.team === undefined ? "" : `${state.sides[o.team].name} `;
          if (hp === null) {
            ctx.globalAlpha = 0.4;
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(x - r * 0.7, y - r * 0.7);
            ctx.lineTo(x + r * 0.7, y + r * 0.7);
            ctx.moveTo(x + r * 0.7, y - r * 0.7);
            ctx.lineTo(x - r * 0.7, y + r * 0.7);
            ctx.stroke();
            ctx.globalAlpha = 1;
            out.push({ x, y, r, lines: [`${who}${OBJECTIVE_NAME[o.kind]}`, "Destroyed"] });
            return;
          }
          if (mark) icon(mark, x, y, r, color);
          else solid("diamond", x, y, r, color);
          ring(x, y, r + 3, hp.part, ink.fg);
          out.push({ x, y, r: r + 3, lines: [`${who}${OBJECTIVE_NAME[o.kind]}`, hp.max ? `${hp.hp.toLocaleString()} / ${hp.max.toLocaleString()}` : ""] });
        };
        for (const o of state.of.shrine) objective(o, null, 5.5 * k);
        for (const o of state.of.base_guardian) objective(o, "guardian.webp", 6 * k);
        for (const o of state.of.patron) objective(o, o.team === 1 ? "patron-1.webp" : "patron-0.webp", 11 * k);
        for (const o of state.of.guardian) objective(o, "guardian.webp", 8.5 * k);
        for (const o of state.of.walker) objective(o, "walker.webp", 11 * k);

        // ---- the middle: mid boss, its crystals, the urn and the rift
        for (const o of state.of.mid_boss) {
          const x = sx(o.x);
          const y = sy(o.y);
          const hp = healthAt(o, t);
          const r = 12 * k;
          const shut = clock < MID_BOSS_OPENS_S;
          if (hp !== null && !shut) {
            icon("mid-boss.webp", x, y, r);
            ring(x, y, r + 3, hp.part, ink.fg);
            out.push({ x, y, r: r + 3, lines: ["Mid boss", hp.max ? `${hp.hp.toLocaleString()} / ${hp.max.toLocaleString()}` : ""] });
          } else {
            const left = shut ? MID_BOSS_OPENS_S - clock : midCamp ? campAt(state, midCamp, t).back : backIn(state, o, t);
            icon("mid-boss.webp", x, y, r, null, 0.4);
            if (left !== null) text(countdown(left), x, y + r + timerSize * 0.4, INK.boss, timerSize);
            out.push({ x, y, r: r + 3, lines: ["Mid boss", back(left) ?? ""] });
          }
        }
        const pickup = (o: GsObject, mark: MapIconName, r: number, name: string, color: string | null = null) => {
          if (!lifeAt(o.lives, t).up) return;
          const x = sx(o.x);
          const y = sy(o.y);
          icon(mark, x, y, r, color);
          out.push({ x, y, r: r + 2, lines: [name, ""] });
        };
        for (const o of state.of.rejuv) pickup(o, "rejuv.webp", 7 * k, "Rejuvenator crystal");
        for (const o of state.of.urn) pickup(o, "urn.webp", 9.5 * k, "Soul urn");
        for (const o of state.of.rift) pickup(o, "rift.webp", 10 * k, "Rift", INK.rift);

        // ---- bridge buffs
        for (const sp of state.spawners) {
          const x = sx(sp.x);
          const y = sy(sp.y);
          const at = spawnerAt(state, sp, t);
          const r = 9.5 * k;
          if ("buff" in at) {
            const buff = BUFFS[at.buff];
            if (buff) icon(buff.icon, x, y, r);
            else solid("circle", x, y, r * 0.7, ink.fg);
            out.push({ x, y, r: r + 2, lines: [buff?.name ?? "Bridge buff"] });
          } else {
            hollow("circle", x, y, r * 0.75, ink.muted, 0.7);
            if (timers && at.next !== null) text(countdown(at.next), x, y + r + timerSize * 0.7, ink.muted, timerSize);
            out.push({ x, y, r: r + 2, lines: ["Bridge buff", at.next === null ? "" : `next in ${countdown(at.next)}`] });
          }
        }
      }

      // ---- players: the fallen first, so the living sit on top
      const r = 10.5 * k;
      // In the control view only the player a panel row points at.
      const drawn = state.players
        .filter((p) => !control || focus.current === p.slot)
        .flatMap((p): { p: MapPlayer; at: ReturnType<typeof placeAt>; dead: ReturnType<typeof deadAt>; /** Seconds since they went out of view. */ lost: number | null }[] => {
          const dead = deadAt(p, t);
          // Through the fog: an enemy out of view stands, faint, where they were last seen; one not seen since they came back up isn't there at all.
          const sight = fog === null || p.team === fog || dead ? null : sightAt(p, t);
          if (!sight || sight.inView) return [{ p, at: placeAt(state, p, t), dead, lost: null }];
          return sight.last === null ? [] : [{ p, at: placeAt(state, p, sight.last), dead, lost: (t - sight.last) / tps }];
        })
        .sort((a, b) => Number(!!b.dead) - Number(!!a.dead) || Number(b.lost !== null) - Number(a.lost !== null) || Number(!!castRef.current?.has(a.p.slot)) - Number(!!castRef.current?.has(b.p.slot)));
      if (show.trails && !control) {
        for (const { p, at, dead, lost } of drawn) {
          if (!at || dead || lost !== null) continue;
          const end = (t - state.raw.first) / state.raw.step - p.from;
          const steps = Math.round((TRAIL_S * tps) / state.raw.step);
          ctx.strokeStyle = ink.teams[p.team];
          ctx.lineWidth = 2;
          ctx.lineCap = "round";
          let px = sx(at.x);
          let py = sy(at.y);
          for (let i = 0; i < steps; i++) {
            const j = Math.floor(end) - i;
            if (j < 0 || j >= p.x.length) break;
            const nx = sx(p.x[j]!);
            const ny = sy(p.y[j]!);
            const jumped = i > 0 && Math.abs(p.x[j]! - p.x[j + 1]!) + Math.abs(p.y[j]! - p.y[j + 1]!) > 1200;
            if (jumped) break;
            // Only as far back as they have been in view.
            if (fog !== null && p.team !== fog && !sightAt(p, t - i * state.raw.step).inView) break;
            ctx.globalAlpha = 0.6 * (1 - i / steps);
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(nx, ny);
            ctx.stroke();
            px = nx;
            py = ny;
          }
          ctx.globalAlpha = 1;
        }
      }
      for (const { p, at, dead, lost } of drawn) {
        if (!at) continue;
        const x = sx(at.x);
        const y = sy(at.y);
        const color = ink.teams[p.team];
        const aside = !!castRef.current && !castRef.current.has(p.slot);
        ctx.globalAlpha = (dead ? 0.38 : lost !== null ? 0.45 : 1) * (aside ? 0.35 : 1);
        if (!dead && lost === null) {
          // Which way they face: world angles turn counter-clockwise, the screen's y runs down.
          const a = -at.yaw;
          ctx.beginPath();
          ctx.moveTo(x + Math.cos(a) * (r + 6 * k), y + Math.sin(a) * (r + 6 * k));
          ctx.lineTo(x + Math.cos(a + 0.5) * (r + 0.5), y + Math.sin(a + 0.5) * (r + 0.5));
          ctx.lineTo(x + Math.cos(a - 0.5) * (r + 0.5), y + Math.sin(a - 0.5) * (r + 0.5));
          ctx.closePath();
          ctx.fillStyle = color;
          ctx.fill();
        }
        const img = portraits.current.get(p.hero_id);
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fillStyle = ink.bg;
        ctx.fill();
        ctx.clip();
        if (img?.complete && img.naturalWidth) {
          const s = Math.max((r * 2) / img.naturalWidth, (r * 2) / img.naturalHeight);
          ctx.drawImage(img, x - (img.naturalWidth * s) / 2, y - (img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
        }
        // What is missing of their health is dark, from the top. Not known of one out of sight.
        const life = dead || lost !== null ? 1 : lifePart(state, p, t);
        if (life < 0.999) {
          ctx.fillStyle = "rgb(11 12 15 / 0.72)";
          ctx.fillRect(x - r, y - r, r * 2, r * 2 * (1 - life));
        }
        ctx.restore();
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.lineWidth = 2;
        ctx.strokeStyle = color;
        if (lost !== null) ctx.setLineDash([3 * k, 3 * k]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
        const own = castRef.current?.get(p.slot);
        if (own) {
          ctx.beginPath();
          ctx.arc(x, y, r + 2.5, 0, Math.PI * 2);
          ctx.lineWidth = 3;
          ctx.strokeStyle = own;
          ctx.stroke();
        }
        if (focus.current === p.slot) {
          ctx.beginPath();
          ctx.arc(x, y, r + (own ? 6.5 : 5), 0, Math.PI * 2);
          ctx.lineWidth = 2;
          ctx.strokeStyle = ink.fg;
          ctx.stroke();
        }
        const under = dead ? (dead.back === null ? "" : countdown((dead.back - t) / tps)) : lost !== null ? clockText(lost) : show.names && named && !aside ? p.name : "";
        if (under) text(under.length > 16 ? `${under.slice(0, 15)}…` : under, x, y + r + 8, dead || lost !== null ? ink.muted : ink.fg, 10, dead ? 600 : 500);
        out.push({ x, y, r, slot: p.slot, lines: [p.name, heroes.get(p.hero_id)?.name ?? "", lost !== null ? `last seen ${clockText(lost)} ago` : life < 0.999 ? `${Math.round(life * 100)}% health` : ""] });
      }

      // ---- denies: a struck soul in the denier's colour where the orb was, fading out
      if (show.denies && !control) {
        for (const d of state.denies) {
          const age = (t - d.tick) / tps;
          if (age < 0) break;
          if (age > DENY_S) continue;
          const by = state.players[d.slot]!;
          const color = ink.teams[by.team];
          const x = sx(d.x);
          const y = sy(d.y);
          const r = 10 * k;
          const alpha = Math.min(1, (DENY_S - age) / 1.5);
          icon("soul.webp", x, y, r, ink.fg, alpha);
          ctx.globalAlpha = alpha;
          ctx.lineCap = "round";
          for (const [width, line] of [[5 * k, ink.bg], [2.5 * k, color]] as const) {
            ctx.beginPath();
            ctx.moveTo(x - r * 0.75, y + r * 0.75);
            ctx.lineTo(x + r * 0.75, y - r * 0.75);
            ctx.lineWidth = width;
            ctx.strokeStyle = line;
            ctx.stroke();
          }
          text("Deny", x, y - r - 6, color, timerSize, 700);
          ctx.globalAlpha = 1;
          out.push({ x, y, r, lines: [`Denied by ${by.name}`, clockText(clockOf(state, d.tick))] });
        }
      }

      // ---- the drawing
      for (const s of sketch.current.shapes) paintShape(ctx, s, sx, sy, k, ink);
      if (wet.current && wet.current.points.length > 1) paintShape(ctx, wet.current, sx, sy, k, ink);

      // ---- what a panel row is pointing at
      const pulse = 3 * Math.sin(now / 160);
      const many = marks.current.length > 60;
      for (const m of marks.current) {
        // Up: a bright ring. Down: a faint one, with the time until it is back.
        const left = m.left?.(t) ?? null;
        const down = left !== null;
        const reach = many ? 5 * k : 11 * k;
        ctx.beginPath();
        ctx.arc(sx(m.x), sy(m.y), reach + (down ? 0 : many ? pulse / 3 : pulse), 0, Math.PI * 2);
        ctx.lineWidth = many ? 1.5 : 2;
        ctx.strokeStyle = ink.fg;
        ctx.globalAlpha = down ? 0.35 : 1;
        ctx.stroke();
        ctx.globalAlpha = 1;
        if (down && !many && Number.isFinite(left)) text(countdown(left), sx(m.x), sy(m.y) + reach + timerSize * 0.7, ink.fg, timerSize);
      }
      hits.current = out;
    };

    let frame = requestAnimationFrame(function loop(now) {
      draw(now);
      frame = requestAnimationFrame(loop);
    });

    // Zoom on the pointer: what is under it stays under it.
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = view.current;
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left - w / 2;
      const my = e.clientY - rect.top - h / 2;
      const zoom = Math.max(1, Math.min(10, v.zoom * Math.exp(-e.deltaY * 0.0015)));
      const f = zoom / v.zoom;
      const limit = (Math.min(w, h) * zoom) / 2;
      view.current = { zoom, panX: Math.max(-limit, Math.min(limit, mx - (mx - v.panX) * f)), panY: Math.max(-limit, Math.min(limit, my - (my - v.panY) * f)) };
      if (zoom === 1) view.current = { zoom: 1, panX: 0, panY: 0 };
    };
    el.addEventListener("wheel", wheel, { passive: false });

    return () => {
      cancelAnimationFrame(frame);
      sized.disconnect();
      themed.disconnect();
      el.removeEventListener("wheel", wheel);
    };
  }, [state, tick, marks, focus, heroes, sketch]);

  const drag = useRef<{ x: number; y: number } | null>(null);
  /** Where the last press began: a click that ends elsewhere moved the map. */
  const pressed = useRef({ x: 0, y: 0 });
  /** The fingers on the map, and where a lone one landed while it may still be a tap. */
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const tap = useRef<{ x: number; y: number } | null>(null);
  const tipTimer = useRef(0);
  useEffect(() => () => clearTimeout(tipTimer.current), []);
  /** Two fingers: what was between them stays between them. */
  const pinch = (el: HTMLCanvasElement, id: number, to: { x: number; y: number }) => {
    const span = () => {
      const [a, b] = [...fingers.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
    };
    const from = span();
    fingers.current.set(id, to);
    const now = span();
    const rect = el.getBoundingClientRect();
    const v = view.current;
    const zoom = Math.max(1, Math.min(10, (v.zoom * now.d) / from.d));
    const f = zoom / v.zoom;
    const limit = (Math.min(el.clientWidth, el.clientHeight) * zoom) / 2;
    const [cx, cy] = [rect.left + el.clientWidth / 2, rect.top + el.clientHeight / 2];
    view.current = {
      zoom,
      panX: Math.max(-limit, Math.min(limit, now.x - cx - (from.x - cx - v.panX) * f)),
      panY: Math.max(-limit, Math.min(limit, now.y - cy - (from.y - cy - v.panY) * f)),
    };
  };
  /** The player a click there picks: the nearest of those it can, whoever else stands on top of them. */
  const pickAt = (e: { clientX: number; clientY: number }) => {
    if (!picks?.size || drawing.on) return null;
    const rect = canvas.current!.getBoundingClientRect();
    let best: number | null = null;
    let bestD = Infinity;
    for (const hit of hits.current) {
      if (hit.slot === undefined || !picks.has(hit.slot)) continue;
      const d = Math.hypot(hit.x - (e.clientX - rect.left), hit.y - (e.clientY - rect.top));
      if (d <= hit.r + 6 && d < bestD) {
        bestD = d;
        best = hit.slot;
      }
    }
    return best;
  };
  /** Says what is under a point, or within `slack` pixels of it. */
  const pointAt = (e: { clientX: number; clientY: number }, slack: number) => {
    const rect = canvas.current!.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let best: Hit | null = null;
    let bestD = Infinity;
    for (const hit of hits.current) {
      const d = Math.hypot(hit.x - x, hit.y - y);
      if (d <= hit.r + slack && d - hit.r < bestD) {
        bestD = d - hit.r;
        best = hit;
      }
    }
    // What a click would do goes before what else is there.
    const pick = pickAt(e);
    if (pick !== null) best = hits.current.find((hit) => hit.slot === pick) ?? best;
    setOver(pick !== null);
    onHover(best?.slot ?? null);
    setTip((old) => {
      if (!best) return null;
      const lines = [...best.lines, pick !== null ? "Click for their view" : ""].filter(Boolean);
      return old && old.x === best.x && old.y === best.y && old.lines.join("|") === lines.join("|") ? old : { x: best.x, y: best.y, lines };
    });
  };
  /** The spot in the world under the pointer, and how much world a pixel is. The way back from `sx` and `sy` above. */
  const worldAt = (e: { clientX: number; clientY: number }) => {
    const el = canvas.current!;
    const rect = el.getBoundingClientRect();
    const [minX, minY, maxX, maxY] = state.raw.bounds;
    const { zoom, panX, panY } = view.current;
    const side = fitted(el.clientWidth, el.clientHeight) * zoom;
    const px = (maxX - minX) / side;
    const x = Math.round(minX + (e.clientX - rect.left - el.clientWidth / 2 + side / 2 - panX) * px);
    const y = Math.round(maxY - ((e.clientY - rect.top - el.clientHeight / 2 + side / 2 - panY) / side) * (maxY - minY));
    return { x, y, px };
  };
  const erase = (to: { x: number; y: number; px: number }) => {
    const from = rub.current!;
    // Every few pixels of the way, so a quick sweep misses nothing.
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / (6 * to.px)));
    const { shapes } = sketch.current;
    const left = shapes.filter((s) => {
      for (let i = 0; i <= steps; i++) if (touches(s, from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, (8 + s.width) * to.px)) return false;
      return true;
    });
    const took = left.length < shapes.length;
    if (took) drawing.change(left, from.took);
    rub.current = { x: to.x, y: to.y, took: from.took || took };
  };
  // The buttons zoom on the middle of the view.
  const zoomBy = (factor: number) => {
    const el = canvas.current;
    if (!el) return;
    const v = view.current;
    const zoom = Math.max(1, Math.min(10, v.zoom * factor));
    const f = zoom / v.zoom;
    const limit = (Math.min(el.clientWidth, el.clientHeight) * zoom) / 2;
    view.current = zoom === 1 ? { zoom: 1, panX: 0, panY: 0 } : { zoom, panX: Math.max(-limit, Math.min(limit, v.panX * f)), panY: Math.max(-limit, Math.min(limit, v.panY * f)) };
  };
  const zooms = [
    { icon: Plus, label: "Zoom in", run: () => zoomBy(1.5) },
    { icon: Minus, label: "Zoom out", run: () => zoomBy(1 / 1.5) },
    { icon: Maximize, label: "Fit the map", run: () => (goHome.current = true) },
  ];
  return (
    <div ref={wrap} className="relative size-full overflow-hidden">
      <canvas
        ref={canvas}
        className={`block size-full touch-none ${grabbing ? "cursor-grabbing" : drawing.on ? "cursor-crosshair" : over ? "cursor-pointer" : "cursor-grab"}`}
        onContextMenu={(e) => drawing.on && e.preventDefault()}
        onPointerDown={(e) => {
          pressed.current = { x: e.clientX, y: e.clientY };
          e.currentTarget.setPointerCapture(e.pointerId);
          if (e.pointerType === "touch") {
            // A third finger does nothing.
            if (fingers.current.size >= 2) return;
            fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            tap.current = null;
            if (fingers.current.size === 2) {
              wet.current = rub.current = drag.current = null;
              setTip(null);
              return;
            }
            if (!drawing.on) tap.current = { x: e.clientX, y: e.clientY };
          }
          if (drawing.on && e.button === 0) {
            const at = worldAt(e);
            if (drawing.tool === "eraser") {
              rub.current = { x: at.x, y: at.y, took: false };
              erase(at);
            } else wet.current = { kind: drawing.tool, color: drawing.color, width: drawing.width, points: [[at.x, at.y]] };
            return;
          }
          // The middle button would start the browser's own scrolling.
          if (e.button === 1) e.preventDefault();
          drag.current = { x: e.clientX, y: e.clientY };
          setGrabbing(true);
          setTip(null);
        }}
        onPointerMove={(e) => {
          if (e.pointerType === "touch") {
            if (!fingers.current.has(e.pointerId)) return;
            const at = { x: e.clientX, y: e.clientY };
            if (fingers.current.size === 2) return pinch(e.currentTarget, e.pointerId, at);
            fingers.current.set(e.pointerId, at);
            // A finger is never quite still: the map holds until it has clearly moved.
            if (tap.current && Math.hypot(at.x - tap.current.x, at.y - tap.current.y) < 8) return;
            tap.current = null;
          }
          if (rub.current) return erase(worldAt(e));
          if (wet.current) {
            const s = wet.current;
            const at = worldAt(e);
            if (s.kind === "pen" || s.kind === "route") {
              const last = s.points.at(-1)!;
              if (Math.hypot(at.x - last[0], at.y - last[1]) >= 3 * at.px) s.points.push([at.x, at.y]);
            } else s.points[1] = [at.x, at.y];
            return;
          }
          if (drag.current) {
            const v = view.current;
            const limit = (Math.min(e.currentTarget.clientWidth, e.currentTarget.clientHeight) * v.zoom) / 2;
            view.current = { zoom: v.zoom, panX: Math.max(-limit, Math.min(limit, v.panX + e.clientX - drag.current.x)), panY: Math.max(-limit, Math.min(limit, v.panY + e.clientY - drag.current.y)) };
            drag.current = { x: e.clientX, y: e.clientY };
            return;
          }
          if (drawing.on) return;
          pointAt(e, 3);
        }}
        onPointerUp={(e) => {
          if (e.pointerType === "touch") {
            if (!fingers.current.delete(e.pointerId)) return;
            // One finger left of two goes on moving the map.
            const [left] = fingers.current.values();
            if (left) {
              drag.current = { ...left };
              return;
            }
            if (tap.current) {
              pointAt(e, 14);
              clearTimeout(tipTimer.current);
              tipTimer.current = window.setTimeout(() => setTip(null), 2500);
            }
            tap.current = null;
          }
          const s = wet.current;
          // A press that went nowhere draws nothing.
          if (s && s.points.length > 1) {
            const [ax, ay] = s.points[0]!;
            const reach = 4 * worldAt(e).px;
            if (s.points.some(([x, y]) => Math.hypot(x - ax, y - ay) >= reach)) drawing.change([...sketch.current.shapes, s]);
          }
          wet.current = rub.current = null;
          drag.current = null;
          e.currentTarget.releasePointerCapture(e.pointerId);
          setGrabbing(false);
        }}
        onPointerCancel={(e) => {
          fingers.current.delete(e.pointerId);
          tap.current = null;
          wet.current = rub.current = drag.current = null;
          setGrabbing(false);
        }}
        onPointerLeave={(e) => {
          // A lifted finger leaves what it tapped showing.
          if (e.pointerType === "touch") return;
          setTip(null);
          onHover(null);
        }}
        onClick={(e) => {
          if (Math.hypot(e.clientX - pressed.current.x, e.clientY - pressed.current.y) > 4) return;
          const slot = pickAt(e);
          if (slot === null) return;
          e.stopPropagation();
          onPick?.(slot);
        }}
        onDoubleClick={(e) => !drawing.on && pickAt(e) === null && (goHome.current = true)}
      />
      {children}
      {/* Fingers zoom by themselves: only the way back to the whole map is left. */}
      <div className="absolute right-3 bottom-3 flex flex-col overflow-hidden rounded-lg border bg-card/90 shadow-pop backdrop-blur-sm">
        {zooms.map(({ icon: Icon, label, run }) => (
          <button
            key={label}
            type="button"
            title={label}
            aria-label={label}
            onClick={run}
            className="flex size-8 cursor-pointer items-center justify-center text-muted-foreground outline-none not-first:border-t pointer-coarse:size-10 pointer-coarse:not-last:hidden pointer-coarse:border-t-0! hover:bg-muted hover:text-foreground focus-visible:bg-muted focus-visible:text-foreground"
          >
            <Icon className="size-4" />
          </button>
        ))}
      </div>
      {tip && (
        <div className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full rounded-md bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground shadow-pop" style={{ left: `clamp(5rem, ${tip.x}px, calc(100% - 5rem))`, top: tip.y - 14 }}>
          <div className="font-medium">{tip.lines[0]}</div>
          {tip.lines.slice(1).map((line) => (
            <div key={line} className="text-muted-foreground tabular-nums">
              {line}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
