import { ChevronDown } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { TeamTitle } from "../TeamTitle";
import { TEAMS } from "./format";

// The rows of a team against team breakdown (TeamStats.tsx, map/HeadToHead.tsx), one under the other in a single
// column: each side's number at its own end and what it is between them. The side ahead wears its colour.
//
// Only some have a bar. `split`: a total the two sides share out, one bar cut where they meet. `each`: a rate out
// of a whole (accuracy, SEER), a track a side filled from its own end. The rest are numbers alone.

export type Pair = readonly [number | null, number | null];

export interface HeadRowProps {
  label: ReactNode;
  values: Pair;
  text: (v: number | null) => string;
  bar?: "split" | "each";
  /** Small, beside each side's number: what a rate is made of. */
  notes?: readonly [string | null, string | null];
  /** A tooltip for each side's number. */
  titles?: readonly [string, string];
  /** What the row is, on its label. */
  title?: string;
  /** -1: the lower number is the better one. */
  better?: 1 | -1;
  /** Rows this one opens to. */
  more?: ReactNode;
  className?: string;
}

export function HeadRow({ label, values, text, bar, notes, titles, title, better = 1, more, className }: HeadRowProps) {
  const [open, setOpen] = useState(false);
  const [a, b] = [values[0] ?? 0, values[1] ?? 0];
  // Numbers that read the same are level.
  const ahead = text(values[0]) === text(values[1]) || values[0] === null || values[1] === null ? null : (a - b) * better > 0 ? 0 : 1;
  const number = (side: 0 | 1) => (
    <span className={cn("flex min-w-0 items-baseline gap-2", side === 1 && "flex-row-reverse")} title={titles?.[side]}>
      <span className={cn("font-bold tracking-tight", bar ? "text-xl leading-6" : "text-[15px] leading-5", ahead === side && TEAMS[side].text)}>{text(values[side])}</span>
      {notes?.[side] && <span className="hidden truncate text-xs text-muted-foreground @md:inline">{notes[side]}</span>}
    </span>
  );
  const name = cn("text-center text-[13px]", bar ? "font-semibold" : "text-muted-foreground");
  return (
    <>
      <div className={cn("border-b border-border/50 tabular-nums last:border-b-0", bar ? "py-3" : "py-2", className)}>
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
          {number(0)}
          {more ? (
            <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(name, "inline-flex items-center gap-1 hover:underline")} title={title}>
              {label}
              <ChevronDown className={cn("size-3.5 text-muted-foreground transition-transform", open && "rotate-180")} />
            </button>
          ) : (
            <span className={name} title={title}>
              {label}
            </span>
          )}
          {number(1)}
        </div>
        {bar === "split" && a + b > 0 && <SplitBar part={a / (a + b)} />}
        {bar === "each" && (
          <div className="mt-2 grid grid-cols-2 gap-4">
            <Track side={0} part={a} />
            <Track side={1} part={b} />
          </div>
        )}
      </div>
      {open && more}
    </>
  );
}

/** A side's colour, brightest `to` of the way in from its own end. */
const fill = (side: 0 | 1, to = 1) => `linear-gradient(${side === 0 ? "90deg" : "270deg"}, color-mix(in oklab, ${TEAMS[side].color} 55%, transparent), ${TEAMS[side].color} ${to * 100}%)`;

/** One bar shared out between the sides, cut on a slant where they meet. */
function SplitBar({ part }: { part: number }) {
  const at = `${part * 100}%`;
  return (
    <div className="relative mt-2 h-2.5 overflow-hidden rounded-full">
      <span className="absolute inset-0" style={{ background: fill(0, part), clipPath: `polygon(0 0, calc(${at} + 2px) 0, calc(${at} - 4px) 100%, 0 100%)` }} />
      <span className="absolute inset-0" style={{ background: fill(1, 1 - part), clipPath: `polygon(calc(${at} + 5px) 0, 100% 0, 100% 100%, calc(${at} - 1px) 100%)` }} />
    </div>
  );
}

/** A side's rate out of a whole, filled from its own end. */
function Track({ side, part }: { side: 0 | 1; part: number }) {
  return (
    <div className={cn("flex h-2.5 overflow-hidden rounded-full bg-muted", side === 1 && "justify-end")}>
      <span className="rounded-full" style={{ width: `${Math.min(1, Math.max(0, part)) * 100}%`, background: fill(side) }} />
    </div>
  );
}

export interface HeadSide {
  name: string;
  /** A team's picture. */
  logo?: ReactNode;
  /** Over many games, on either side of the map: no side's wordmark under the name. */
  plain?: boolean;
}

/** The column of rows under the two sides, each side's colour coming in from its own edge. */
export function HeadPanelBody({ sides, title, children }: { sides: readonly [HeadSide, HeadSide]; title?: string; children: ReactNode }) {
  const glow = (side: 0 | 1) => `radial-gradient(ellipse 45% 32rem at ${side === 0 ? "0%" : "100%"} 0, color-mix(in oklab, ${TEAMS[side].color} 13%, transparent), transparent)`;
  return (
    <div className="@container px-5 pt-5 pb-3" style={{ background: `${glow(0)}, ${glow(1)}` }}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 border-b pb-4">
        {([0, 1] as const).map((side) => (
          <span key={side} className={cn("flex min-w-0 items-center gap-3", side === 1 && "order-last flex-row-reverse text-right")}>
            {sides[side].logo ?? null}
            {sides[side].name === TEAMS[side].name ? (
              <TeamTitle team={TEAMS[side]} className="h-9" />
            ) : (
              // A team's own name, over the side it played.
              <span className={cn("flex min-w-0 flex-col gap-1", side === 1 ? "items-end" : "items-start")}>
                <span className="max-w-full truncate text-xl leading-6 font-bold tracking-tight">{sides[side].name}</span>
                {!sides[side].plain && <TeamTitle team={TEAMS[side]} className="h-5" />}
              </span>
            )}
          </span>
        ))}
        <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
      </div>
      {children}
    </div>
  );
}
