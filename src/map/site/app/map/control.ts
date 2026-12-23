import type { GsTeam } from "@dsm/shared";
import { deadAt, frontAt, placeAt, waveAt, type MapState } from "./state";

// Who holds which part of the map at a moment: one number for every spot of a square grid over the map, above
// zero where Hidden King holds it and below where Archmother does. Three things add up to it:
// - the lanes: a spot belongs to whoever has pushed past it on the lanes near it;
// - the waves: each pulls the ground around it to its side, a full one harder than a last trooper;
// - the living players: the strongest pull, so a player alone behind the enemy's waves shows as a pocket of
//   their own side, and a group burns brighter than one.
// The line between the sides is where it crosses zero.

/** Spots along each edge of the grid. Row 0 is the top of the map (the highest world y). */
export const GRID = 112;

/** How far each one reaches (the spread of its pull, world units) and how hard it pulls next to it. */
const PLAYER = { reach: 1300, pull: 1.6 };
const WAVE = { reach: 900, base: 0.2, each: 0.09, most: 0.9 };
const LANE = { every: 900, near: 800, blend: 1500, pull: 0.9 };

export interface ControlField {
  /** Fills `out` (GRID x GRID) with who holds what at a tick. */
  at: (tick: number, out: Float32Array) => void;
}

export function controlField(state: MapState): ControlField {
  const [minX, minY, maxX, maxY] = state.raw.bounds;
  const wx = Float64Array.from({ length: GRID }, (_, i) => minX + ((i + 0.5) / GRID) * (maxX - minX));
  const wy = Float64Array.from({ length: GRID }, (_, j) => maxY - ((j + 0.5) / GRID) * (maxY - minY));

  // The lanes as points, and how much each point counts at each spot: nothing here changes with time.
  const points: { lane: number; along: number; x: number; y: number }[] = [];
  state.lanes.forEach((l, lane) => {
    const n = Math.max(1, Math.round(l.length / LANE.every));
    let k = 1;
    for (let i = 0; i <= n; i++) {
      const along = (i / n) * l.length;
      while (k < l.path.length - 1 && l.lengths[k]! < along) k++;
      const f = (along - l.lengths[k - 1]!) / (l.lengths[k]! - l.lengths[k - 1]! || 1);
      points.push({ lane, along, x: l.path[k - 1]![0] + (l.path[k]![0] - l.path[k - 1]![0]) * f, y: l.path[k - 1]![1] + (l.path[k]![1] - l.path[k - 1]![1]) * f });
    }
  });
  const P = points.length;
  const share = new Float32Array(GRID * GRID * P);
  for (let j = 0, c = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++, c++) {
      let sum = 0;
      for (let p = 0; p < P; p++) {
        const d2 = (points[p]!.x - wx[i]!) ** 2 + (points[p]!.y - wy[j]!) ** 2;
        const w = 1 / (d2 + LANE.near ** 2) ** 2;
        share[c * P + p] = w;
        sum += w;
      }
      for (let p = 0; p < P; p++) share[c * P + p]! /= sum;
    }
  }

  const held = new Float32Array(P);
  const gx = new Float32Array(GRID);
  const pull = (out: Float32Array, team: GsTeam, x: number, y: number, reach: number, by: number) => {
    const s = 2 * reach * reach;
    for (let i = 0; i < GRID; i++) gx[i] = Math.exp(-((wx[i]! - x) ** 2) / s);
    const signed = team === 0 ? by : -by;
    for (let j = 0; j < GRID; j++) {
      const gy = signed * Math.exp(-((wy[j]! - y) ** 2) / s);
      if (Math.abs(gy) < 0.002) continue;
      for (let i = 0, c = j * GRID; i < GRID; i++, c++) out[c]! += gy * gx[i]!;
    }
  };

  return {
    at(tick, out) {
      // Before a lane's first wave each side holds its own half of it.
      const fronts = state.lanes.map((l) => frontAt(state, l, tick) ?? l.length / 2);
      for (let p = 0; p < P; p++) held[p] = LANE.pull * Math.tanh((fronts[points[p]!.lane]! - points[p]!.along) / LANE.blend);
      for (let c = 0; c < out.length; c++) {
        let v = 0;
        for (let p = 0, k = c * P; p < P; p++, k++) v += share[k]! * held[p]!;
        out[c] = v;
      }
      for (const l of state.lanes) {
        for (const w of l.waves) {
          const at = waveAt(state, w, tick);
          if (at) pull(out, w.team, at.x, at.y, WAVE.reach, Math.min(WAVE.most, WAVE.base + WAVE.each * at.n));
        }
      }
      for (const p of state.players) {
        const at = deadAt(p, tick) ? null : placeAt(state, p, tick);
        if (at) pull(out, p.team, at.x, at.y, PLAYER.reach, PLAYER.pull);
      }
    },
  };
}

/** Which spots of the grid are part of the map: everything the map art's outline encloses, rooms and walls included. */
export function insideOf(art: CanvasImageSource): Uint8Array {
  const el = document.createElement("canvas");
  el.width = el.height = GRID;
  const ctx = el.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(art, 0, 0, GRID, GRID);
  const px = ctx.getImageData(0, 0, GRID, GRID).data;
  const inside = new Uint8Array(GRID * GRID).fill(1);
  // Walk in from the edges: what can be reached without crossing the art is outside.
  const todo: number[] = [];
  const visit = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= GRID || j >= GRID) return;
    const c = j * GRID + i;
    if (!inside[c] || px[c * 4 + 3]! > 100) return;
    inside[c] = 0;
    todo.push(c);
  };
  for (let i = 0; i < GRID; i++) {
    visit(i, 0);
    visit(i, GRID - 1);
    visit(0, i);
    visit(GRID - 1, i);
  }
  while (todo.length) {
    const c = todo.pop()!;
    const i = c % GRID;
    const j = (c - i) / GRID;
    visit(i - 1, j);
    visit(i + 1, j);
    visit(i, j - 1);
    visit(i, j + 1);
  }
  return inside;
}

/** The line where the two sides meet, as pieces [x1, y1, x2, y2] in parts of the map's width (0-1, y down). */
export function frontLine(field: Float32Array, inside: Uint8Array | null): number[] {
  const out: number[] = [];
  const cut: number[] = [];
  for (let j = 0; j < GRID - 1; j++) {
    for (let i = 0; i < GRID - 1; i++) {
      const c = j * GRID + i;
      const a = field[c]!;
      const b = field[c + 1]!;
      const d = field[c + GRID]!;
      const e = field[c + GRID + 1]!;
      if (a > 0 === b > 0 && a > 0 === d > 0 && a > 0 === e > 0) continue;
      if (inside && !(inside[c] && inside[c + 1] && inside[c + GRID] && inside[c + GRID + 1])) continue;
      cut.length = 0;
      if (a > 0 !== b > 0) cut.push(i + a / (a - b), j);
      if (b > 0 !== e > 0) cut.push(i + 1, j + b / (b - e));
      if (e > 0 !== d > 0) cut.push(i + d / (d - e), j + 1);
      if (d > 0 !== a > 0) cut.push(i, j + a / (a - d));
      for (let k = 0; k + 3 < cut.length; k += 4) out.push((cut[k]! + 0.5) / GRID, (cut[k + 1]! + 0.5) / GRID, (cut[k + 2]! + 0.5) / GRID, (cut[k + 3]! + 0.5) / GRID);
    }
  }
  return out;
}

/** The heat itself: each side's colour, stronger the harder it holds a spot, clear along the line between them. */
export function paintHeat(px: ImageData, field: Float32Array, inside: Uint8Array | null, teams: readonly [Rgb, Rgb]) {
  const data = px.data;
  for (let c = 0; c < field.length; c++) {
    const v = field[c]!;
    const rgb = teams[v > 0 ? 0 : 1];
    data[c * 4] = rgb[0];
    data[c * 4 + 1] = rgb[1];
    data[c * 4 + 2] = rgb[2];
    data[c * 4 + 3] = inside && !inside[c] ? 0 : 210 * (1 - Math.exp(-0.45 * Math.abs(v)));
  }
}

export type Rgb = [number, number, number];

/** Any CSS colour as red, green and blue. */
export function rgbOf(color: string): Rgb {
  const el = document.createElement("canvas");
  el.width = el.height = 1;
  const ctx = el.getContext("2d", { willReadFrequently: true })!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [d[0]!, d[1]!, d[2]!];
}
