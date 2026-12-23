import { Circle, Eraser, MoveUpRight, Pencil, Redo2, Slash, Spline, Square, Trash2, Undo2, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { TEAMS } from "../stats/format";
import { FLOAT } from "./menu";

// Drawing on the map. While the mode is on the pointer draws and the right button moves the map; what was
// drawn is kept in world units, so it stays on its spot through zooming and playing, and stays when the mode
// is off. Kept in this browser, per match.

type ShapeKind = "pen" | "route" | "arrow" | "line" | "circle" | "box";
export type DrawTool = ShapeKind | "eraser";
type DrawColor = "ink" | "side0" | "side1" | "yellow" | "pink";

export interface Shape {
  kind: ShapeKind;
  color: DrawColor;
  /** Stroke width on a map at its fitted size. */
  width: number;
  /** World points. A pen's or route's whole path; the rest have two: start and end, a circle's middle and edge, a box's corners. */
  points: [number, number][];
}

const TOOLS: { value: DrawTool; label: string; icon: LucideIcon }[] = [
  { value: "pen", label: "Pen", icon: Pencil },
  { value: "route", label: "Route: a freehand arrow", icon: Spline },
  { value: "arrow", label: "Arrow", icon: MoveUpRight },
  { value: "line", label: "Line", icon: Slash },
  { value: "circle", label: "Circle, from its middle", icon: Circle },
  { value: "box", label: "Box", icon: Square },
  { value: "eraser", label: "Eraser", icon: Eraser },
];
const YELLOW = "oklch(0.88 0.17 98)";
const PINK = "oklch(0.7 0.23 350)";
const COLORS: { value: DrawColor; label: string; css: string }[] = [
  { value: "ink", label: "Plain", css: "var(--foreground)" },
  { value: "side0", label: TEAMS[0].name, css: TEAMS[0].color },
  { value: "side1", label: TEAMS[1].name, css: TEAMS[1].color },
  { value: "yellow", label: "Yellow", css: YELLOW },
  { value: "pink", label: "Pink", css: PINK },
];
const WIDTHS = [
  { value: 2, label: "Thin" },
  { value: 3.5, label: "Medium" },
  { value: 6, label: "Thick" },
];
const KINDS = new Set<unknown>(TOOLS.map((t) => t.value).filter((v) => v !== "eraser"));
const COLOR_KEYS = new Set<unknown>(COLORS.map((c) => c.value));

const storageKey = (match: string) => `map-drawing:${match}`;

function readShapes(match: string): Shape[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(storageKey(match)) ?? "[]");
    return Array.isArray(kept) ? (kept as Shape[]).filter((s) => KINDS.has(s?.kind) && COLOR_KEYS.has(s.color) && s.width > 0 && Array.isArray(s.points) && s.points.length > 1) : [];
  } catch {
    return [];
  }
}

function keepShapes(match: string, shapes: Shape[]) {
  try {
    if (shapes.length) localStorage.setItem(storageKey(match), JSON.stringify(shapes));
    else localStorage.removeItem(storageKey(match));
  } catch {
    // No room, or storage is off: it lasts as long as the page.
  }
}

/** The drawing on a match's map. `shown`: the map is on screen, so the keys are the drawing's. */
export function useDrawing(match: string, shown: boolean) {
  const [on, setOn] = useState(false);
  const [tool, setTool] = useState<DrawTool>("pen");
  const [color, setColor] = useState<DrawColor>("ink");
  const [width, setWidth] = useState(3.5);
  // In a ref, as the map reads it every frame and an eraser can take several shapes between two renders.
  const [first] = useState(() => readShapes(match));
  const store = useRef<{ past: Shape[][]; shapes: Shape[]; future: Shape[][] }>({ past: [], shapes: first, future: [] });
  const [, redraw] = useState(0);

  const settle = useCallback(
    (next: typeof store.current) => {
      store.current = next;
      keepShapes(match, next.shapes);
      redraw((n) => n + 1);
    },
    [match],
  );
  /** `joined`: part of the change before it, undone with it. */
  const change = useCallback(
    (shapes: Shape[], joined = false) => {
      const { past, shapes: before } = store.current;
      settle({ past: joined ? past : [...past.slice(-99), before], shapes, future: [] });
    },
    [settle],
  );
  const undo = useCallback(() => {
    const { past, shapes, future } = store.current;
    if (past.length) settle({ past: past.slice(0, -1), shapes: past.at(-1)!, future: [shapes, ...future] });
  }, [settle]);
  const redo = useCallback(() => {
    const { past, shapes, future } = store.current;
    if (future.length) settle({ past: [...past, shapes], shapes: future[0]!, future: future.slice(1) });
  }, [settle]);

  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.altKey || (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
      const k = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (!on || (k !== "z" && k !== "y")) return;
        e.preventDefault();
        if (k === "y" || e.shiftKey) redo();
        else undo();
      } else if (k === "d" && !e.repeat) setOn((v) => !v);
      else if (k === "escape") setOn(false);
      else if (on && TOOLS[Number(k) - 1]) setTool(TOOLS[Number(k) - 1]!.value);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [shown, on, undo, redo]);

  return { on, setOn, tool, setTool, color, setColor, width, setWidth, store, change, undo, redo };
}
export type Drawing = ReturnType<typeof useDrawing>;

// ---- on the canvas

type Place = (x: number) => number;
export interface DrawInk {
  fg: string;
  bg: string;
  teams: [string, string];
}

/** One shape, edged in the page colour so it reads over anything. `k`: the map's own scale for marks. */
export function paintShape(ctx: CanvasRenderingContext2D, s: Shape, sx: Place, sy: Place, k: number, ink: DrawInk) {
  const color = { ink: ink.fg, side0: ink.teams[0], side1: ink.teams[1], yellow: YELLOW, pink: PINK }[s.color];
  const width = s.width * k;
  const pts = s.points.map(([x, y]): [number, number] => [sx(x), sy(y)]);
  const [a, b] = [pts[0]!, pts.at(-1)!];
  let head: [number, number][] | null = null;
  let body = pts;
  if (s.kind === "arrow" || s.kind === "route") {
    // The head points along the last stretch as long as itself, and the stroke stops inside it.
    const size = 7 * k + width * 2.2;
    let i = pts.length - 2;
    while (i > 0 && Math.hypot(b[0] - pts[i]![0], b[1] - pts[i]![1]) < size) i--;
    const angle = Math.atan2(b[1] - pts[i]![1], b[0] - pts[i]![0]);
    const from = (turn: number, reach: number): [number, number] => [b[0] - Math.cos(angle + turn) * reach, b[1] - Math.sin(angle + turn) * reach];
    head = [b, from(0.48, size), from(-0.48, size)];
    body = [...pts.slice(0, i + 1), from(0, Math.min(size * 0.7, Math.hypot(b[0] - a[0], b[1] - a[1])))];
  }

  const line = new Path2D();
  if (s.kind === "circle") line.arc(a[0], a[1], Math.hypot(b[0] - a[0], b[1] - a[1]), 0, Math.PI * 2);
  else if (s.kind === "box") line.rect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
  else {
    // Curved through the middles of its steps, so a hand's path comes out smooth.
    line.moveTo(...body[0]!);
    for (let i = 1; i < body.length - 1; i++) line.quadraticCurveTo(...body[i]!, (body[i]![0] + body[i + 1]![0]) / 2, (body[i]![1] + body[i + 1]![1]) / 2);
    line.lineTo(...body.at(-1)!);
  }
  const tip = new Path2D();
  if (head) {
    head.forEach((p, i) => (i ? tip.lineTo(...p) : tip.moveTo(...p)));
    tip.closePath();
  }

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = ink.bg;
  ctx.lineWidth = width + 3;
  ctx.stroke(line);
  if (head) {
    ctx.lineWidth = 3;
    ctx.stroke(tip);
  }
  if (s.kind === "circle" || s.kind === "box") {
    ctx.globalAlpha = 0.12;
    ctx.fillStyle = color;
    ctx.fill(line);
    ctx.globalAlpha = 1;
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke(line);
  if (head) {
    ctx.fillStyle = color;
    ctx.fill(tip);
  }
  ctx.restore();
}

/** Whether a world point is within `reach` (world units) of a shape's line. */
export function touches(s: Shape, x: number, y: number, reach: number) {
  const [a, b] = [s.points[0]!, s.points.at(-1)!];
  if (s.kind === "circle") return Math.abs(Math.hypot(x - a[0], y - a[1]) - Math.hypot(b[0] - a[0], b[1] - a[1])) <= reach;
  const path: [number, number][] = s.kind === "box" ? [a, [b[0], a[1]], b, [a[0], b[1]], a] : s.points;
  return path.some((p, i) => {
    if (!i) return false;
    const q = path[i - 1]!;
    const [dx, dy] = [p[0] - q[0], p[1] - q[1]];
    const f = Math.max(0, Math.min(1, ((x - q[0]) * dx + (y - q[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(q[0] + dx * f - x, q[1] + dy * f - y) <= reach;
  });
}

// ---- the panel

function Pick({ label, on, disabled, onPick, className, children }: { label: string; /** Leave out for a button that does something once. */ on?: boolean; disabled?: boolean; onPick: () => void; className?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={on}
      disabled={disabled}
      onClick={onPick}
      className={cn(
        "flex h-8 cursor-pointer items-center justify-center rounded-sm text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-40",
        on && "bg-muted text-foreground",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** The mode's switch, and its tools under it while it is on. A press leaves the keyboard where it was. */
export function DrawPanel({ drawing }: { drawing: Drawing }) {
  const { on, setOn } = drawing;
  return (
    <div className={cn(FLOAT, "absolute top-3 right-3 w-36 p-1.5")} onMouseDown={(e) => e.preventDefault()}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        title="Draw on the map (D)"
        onClick={() => setOn(!on)}
        className={cn("flex h-7 w-full cursor-pointer items-center gap-2 rounded-sm px-1.5 text-xs font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/40", on ? "text-foreground" : "text-muted-foreground")}
      >
        <Pencil className="size-3.5 shrink-0" />
        <span className="flex-1 text-left">Draw</span>
        <span aria-hidden className={cn("relative h-3.5 w-6 shrink-0 rounded-full transition-colors", on ? "bg-primary" : "bg-muted-foreground/30")}>
          <span className={cn("absolute top-0.5 left-0.5 size-2.5 rounded-full bg-background transition-transform", on && "translate-x-2.5")} />
        </span>
      </button>
      {on && <DrawTools drawing={drawing} />}
    </div>
  );
}

/** The tools, stacked under the switch; `wide`: in two rows across a phone. */
export function DrawTools({ drawing, wide }: { drawing: Drawing; wide?: boolean }) {
  const { tool, setTool, color, setColor, width, setWidth, store, change, undo, redo } = drawing;
  const { past, shapes, future } = store.current;
  const part = wide ? "grid gap-0.5 [&>button]:h-10" : "mt-1.5 grid gap-0.5 border-t pt-1.5";
  return (
    <div className={cn(wide && "grid grid-cols-10 gap-y-1 p-1.5")}>
      <div role="group" aria-label="Tool" className={cn(part, wide ? "col-span-7 grid-cols-7" : "grid-cols-4")}>
        {TOOLS.map(({ value, label, icon: Icon }, i) => (
          <Pick key={value} label={`${label} (${i + 1})`} on={tool === value} onPick={() => setTool(value)}>
            <Icon className="size-4" />
          </Pick>
        ))}
      </div>
      <div role="group" aria-label="Colour" className={cn(part, wide ? "order-last col-span-6 grid-cols-5" : "grid-cols-5")}>
        {COLORS.map((c) => (
          <Pick key={c.value} label={c.label} on={color === c.value} onPick={() => setColor(c.value)} className="h-7">
            <span className={cn("size-3.5 rounded-full", color === c.value && "ring-2 ring-foreground ring-offset-2 ring-offset-card")} style={{ background: c.css }} />
          </Pick>
        ))}
      </div>
      <div role="group" aria-label="Width" className={cn(part, wide ? "order-last col-span-4 grid-cols-3" : "grid-cols-3")}>
        {WIDTHS.map((w) => (
          <Pick key={w.value} label={w.label} on={width === w.value} onPick={() => setWidth(w.value)} className="h-7">
            <span className="w-5 rounded-full bg-current" style={{ height: w.value }} />
          </Pick>
        ))}
      </div>
      <div role="group" aria-label="Drawing" className={cn(part, wide ? "col-span-3 grid-cols-3" : "grid-cols-3")}>
        <Pick label="Undo (Ctrl Z)" disabled={!past.length} onPick={undo}>
          <Undo2 className="size-4" />
        </Pick>
        <Pick label="Redo (Ctrl Shift Z)" disabled={!future.length} onPick={redo}>
          <Redo2 className="size-4" />
        </Pick>
        <Pick label="Clear the drawing" disabled={!shapes.length} onPick={() => change([])}>
          <Trash2 className="size-4" />
        </Pick>
      </div>
    </div>
  );
}
