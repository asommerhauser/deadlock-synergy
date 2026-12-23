import { useEffect, useRef, useState, type PointerEvent } from "react";
import { GRID, insideOf } from "./control";
import { clockText } from "./state";

// Time on the map in thermal colours: one player's match (Farm.tsx), or many games added up (customs/scout/ScoutMap.tsx).

const MAP_ART: Record<string, string> = { dl_midtown: "/maps/midtown.webp" };
const pct = (n: number) => `${Math.round(n * 100)}%`;

/** Cold to hot as a thermal camera draws it, each step lighter than the last: [part of the hottest, red, green, blue]. */
const THERMAL: [number, number, number, number][] = [
  [0, 9, 8, 38],
  [0.14, 34, 14, 92],
  [0.32, 108, 18, 134],
  [0.5, 190, 36, 104],
  [0.66, 236, 86, 44],
  [0.82, 251, 160, 28],
  [0.93, 254, 222, 92],
  [1, 255, 252, 230],
];
const THERMAL_CSS = `linear-gradient(90deg, ${THERMAL.map(([at, r, g, b]) => `rgb(${r} ${g} ${b}) ${at * 100}%`).join(", ")})`;

function thermal(v: number): [number, number, number] {
  let i = 1;
  while (i < THERMAL.length - 1 && THERMAL[i]![0] < v) i++;
  const [a, b] = [THERMAL[i - 1]!, THERMAL[i]!];
  const f = Math.max(0, Math.min(1, (v - a[0]) / (b[0] - a[0])));
  return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
}

/** How far a second of standing somewhere spreads, in cells (one is 192 units): wide enough that a walk melts into the area around it. */
const SPREAD = 3.6;
/** How far around the pointer the readout counts, in cells. */
const NEAR = 6;

/** The grid's time spread over the ground around where it was spent. */
function spread(cells: Float32Array, size: number): Float32Array {
  const reach = Math.ceil(SPREAD * 3);
  const weights = Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * SPREAD * SPREAD)));
  const pass = (from: Float32Array, dx: number, dy: number) => {
    const out = new Float32Array(from.length);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = from[y * size + x]!;
        if (!v) continue;
        for (let i = -reach; i <= reach; i++) {
          const [cx, cy] = [x + dx * i, y + dy * i];
          if (cx >= 0 && cy >= 0 && cx < size && cy < size) out[cy * size + cx]! += v * weights[i + reach]!;
        }
      }
    }
    return out;
  };
  return pass(pass(cells, 1, 0), 0, 1);
}

export interface HeatDot {
  /** Across and down the map, 0 to 1. */
  x: number;
  y: number;
  r: number;
  color: string;
}

/** The map in thermal colours: hotter the longer someone was around there. `cells` is GRID × GRID seconds, from the north edge. */
export function HeatMap({ cells, seconds, map = "dl_midtown", label, dots, per }: { cells: Float32Array; seconds: number; map?: string; label: string; dots?: HeatDot[] | null; /** Games added up in it: the readout is then a game's average. */ per?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [art, setArt] = useState<{ img: HTMLImageElement; inside: Uint8Array } | null>(null);
  const [near, setNear] = useState<{ x: number; y: number; seconds: number } | null>(null);
  useEffect(() => {
    const img = new Image();
    img.onload = () => setArt({ img, inside: insideOf(img) });
    img.src = MAP_ART[map] ?? MAP_ART.dl_midtown!;
  }, [map]);

  useEffect(() => {
    const el = canvas.current;
    if (!el || !art) return;
    const size = 900;
    el.width = el.height = size;
    const ctx = el.getContext("2d")!;
    const heat = spread(cells, GRID);
    // The hottest spot outside a base sets the scale: everyone stands in their base to shop.
    let peak = 0;
    for (let c = GRID * Math.ceil(GRID * 0.12); c < GRID * Math.floor(GRID * 0.88); c++) if (art.inside[c]) peak = Math.max(peak, heat[c]!);
    const small = document.createElement("canvas");
    small.width = small.height = GRID;
    const px = new ImageData(GRID, GRID);
    for (let c = 0; c < heat.length; c++) {
      const [r, g, b] = thermal(peak ? Math.min(1, (heat[c]! / peak) ** 0.5) : 0);
      px.data[c * 4] = r;
      px.data[c * 4 + 1] = g;
      px.data[c * 4 + 2] = b;
      px.data[c * 4 + 3] = 255;
    }
    const smallCtx = small.getContext("2d")!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    // The map's shape first, its cells' corners rounded off, then the heat inside it.
    const shape = new ImageData(GRID, GRID);
    for (let c = 0; c < heat.length; c++) shape.data[c * 4 + 3] = art.inside[c] ? 255 : 0;
    smallCtx.putImageData(shape, 0, 0);
    ctx.filter = "blur(5px)";
    ctx.drawImage(small, 0, 0, size, size);
    ctx.filter = "none";
    smallCtx.putImageData(px, 0, 0);
    ctx.globalCompositeOperation = "source-in";
    ctx.drawImage(small, 0, 0, size, size);
    // The map itself over the heat, enough to tell where on it a spot is.
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 0.34;
    ctx.drawImage(art.img, 0, 0, size, size);
    ctx.globalAlpha = 1;

    for (const d of dots ?? []) {
      ctx.beginPath();
      ctx.arc(d.x * size, d.y * size, d.r * 1.6, 0, Math.PI * 2);
      ctx.fillStyle = d.color;
      ctx.strokeStyle = "rgba(0,0,0,0.7)";
      ctx.lineWidth = 1.5;
      ctx.fill();
      ctx.stroke();
    }
  }, [art, cells, dots]);

  const point = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const [x, y] = [(e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height];
    const [cx, cy] = [x * GRID, y * GRID];
    let here = 0;
    for (let j = Math.max(0, Math.floor(cy - NEAR)); j < Math.min(GRID, cy + NEAR); j++)
      for (let i = Math.max(0, Math.floor(cx - NEAR)); i < Math.min(GRID, cx + NEAR); i++) if (Math.hypot(i + 0.5 - cx, j + 0.5 - cy) <= NEAR) here += cells[j * GRID + i]!;
    setNear({ x, y, seconds: here });
  };

  return (
    <div className="mx-auto flex w-full max-w-[720px] flex-col gap-3">
      <div className="relative aspect-square w-full" onPointerMove={point} onPointerLeave={() => setNear(null)}>
        <canvas ref={canvas} className="size-full" role="img" aria-label={label} />
        {near && (
          <>
            <span
              className="pointer-events-none absolute rounded-full border border-white/70"
              style={{ width: `${((NEAR * 2) / GRID) * 100}%`, aspectRatio: 1, left: `${near.x * 100}%`, top: `${near.y * 100}%`, transform: "translate(-50%, -50%)" }}
            />
            <span
              className="pointer-events-none absolute rounded-md border bg-popover px-2 py-1 text-xs whitespace-nowrap text-popover-foreground tabular-nums shadow-md"
              style={{ left: `${near.x * 100}%`, top: `${near.y * 100}%`, transform: `translate(${near.x > 0.7 ? "calc(-100% - 2.75rem)" : "2.75rem"}, -50%)` }}
            >
              {clockText(near.seconds / (per || 1))} {per ? "a game here" : "here"}
              {seconds > 0 && ` · ${pct(near.seconds / seconds)}`}
            </span>
          </>
        )}
      </div>
      <div className="mx-auto flex w-full max-w-64 items-center gap-2 text-xs text-muted-foreground">
        Less
        <span className="h-2 flex-1 rounded-full" style={{ background: THERMAL_CSS }} />
        More time
      </div>
    </div>
  );
}
