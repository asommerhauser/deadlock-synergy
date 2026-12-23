import type { ReactNode } from "react";
import { cn } from "../../lib/utils";

// What the map viewer's menus and floating controls are built from, so they read as one set.

/** A titled part of a menu; parts after the first are ruled off from the one above. */
export function MenuSection({ title, aside, className, children }: { title: ReactNode; aside?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn("flex flex-col gap-2.5 p-3 not-first:border-t", className)}>
      <h3 className="flex items-baseline justify-between gap-3">
        <span className={LABEL}>{title}</span>
        {aside && <span className="text-[11px] text-muted-foreground tabular-nums">{aside}</span>}
      </h3>
      {children}
    </section>
  );
}

/** The small capitals a group of controls is named in. */
export const LABEL = "text-[10px] font-semibold tracking-wider text-muted-foreground uppercase";

/** A control floating over the map. */
export const FLOAT = "rounded-lg border bg-card/90 shadow-pop backdrop-blur-sm";

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border bg-muted px-1.5 py-0.5 font-sans text-[10px] font-medium whitespace-nowrap text-foreground">{children}</kbd>;
}
