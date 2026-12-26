import { useRef, useState, type PointerEvent as RPointer, type RefObject } from "react";
import { cx } from "./parts";

// Sizes of the looks' panels, dragged by the user and kept on this PC. Null: as the look was made.

export interface Size {
  px: number | null;
  set: (px: number | null) => void;
  /** Keeps it, once it is let go of. */
  keep: () => void;
}

export function useSize(name: string): Size {
  const key = `size.${name}`;
  const [px, setPx] = useState<number | null>(() => Number(localStorage.getItem(key)) || null);
  const now = useRef(px);
  return {
    px,
    set: (to) => setPx((now.current = to)),
    keep: () => (now.current === null ? localStorage.removeItem(key) : localStorage.setItem(key, String(now.current))),
  };
}

const EDGES = {
  left: "inset-y-0 -left-1 w-2 cursor-col-resize",
  right: "inset-y-0 -right-1 w-2 cursor-col-resize",
  top: "inset-x-0 -top-1 h-2 cursor-row-resize",
  bottom: "inset-x-0 -bottom-1 h-2 cursor-row-resize",
  /** The bottom left of a circle. */
  corner: "bottom-[14.6%] left-[14.6%] size-5 -translate-x-1/2 translate-y-1/2 cursor-nesw-resize rounded-full border-2 border-black/60 bg-white",
};

/** The edge of a panel to drag, inside the panel (or inside `of`'s panel). Double-click puts it back. `max` is a share of the window. */
export function Grip({ size, edge, min, max = 0.6, of }: { size: Size; edge: keyof typeof EDGES; min: number; max?: number; of?: RefObject<HTMLElement | null> }) {
  const drag = useRef<{ x: number; y: number; from: number; moved: boolean } | null>(null);
  const across = edge === "left" || edge === "right" || edge === "corner";
  const move = (e: RPointer) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    const by = { left: -dx, right: dx, top: -dy, bottom: dy, corner: (dy - dx) / 2 }[edge];
    const most = (across ? innerWidth : innerHeight) * max;
    size.set(Math.round(Math.max(min, Math.min(most, d.from + by))));
  };
  const end = () => {
    if (drag.current?.moved) size.keep();
    drag.current = null;
  };
  return (
    <div
      title="Drag to resize, double-click to reset"
      className={cx("absolute z-20 touch-none select-none", EDGES[edge], edge !== "corner" && "transition-colors hover:bg-[#6fb4e6]/60 active:bg-[#6fb4e6]")}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        // From the size on screen: a small window can hold a panel under the size it was given.
        const box = (of?.current ?? e.currentTarget.parentElement!).getBoundingClientRect();
        drag.current = { x: e.clientX, y: e.clientY, from: across ? box.width : box.height, moved: false };
      }}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        size.set(null);
        size.keep();
      }}
    />
  );
}
