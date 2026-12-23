import type { LucideIcon } from "lucide-react";
import { useCallback, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "../../lib/utils";

// The site keeps these choices in the page's address. Here they are kept until the app closes.

const kept = new Map<string, string>();
const watching = new Set<() => void>();
const watch = (f: () => void) => {
  watching.add(f);
  return () => void watching.delete(f);
};

export function useParam(key: string, fallback = ""): [string, (v: string) => void] {
  const value = useSyncExternalStore(watch, () => kept.get(key) ?? fallback);
  const set = useCallback(
    (v: string) => {
      kept.set(key, v || fallback);
      for (const f of watching) f();
    },
    [key, fallback],
  );
  return [value, set];
}

export interface SegmentOption<V extends string> {
  value: V;
  label: ReactNode;
  icon?: LucideIcon;
  title?: string;
}

/** A switch between a few choices, all in view: a sunken track with the chosen one raised. */
export function Segmented<V extends string>({
  value,
  onChange,
  options,
  size = "md",
  className,
  "aria-label": ariaLabel,
}: {
  value: V;
  onChange(v: V): void;
  options: readonly SegmentOption<V>[];
  size?: "sm" | "md";
  className?: string;
  "aria-label"?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex max-w-full flex-wrap items-center gap-0.5 rounded-md bg-muted p-0.5",
        className,
      )}
    >
      {options.map((o) => {
        const on = o.value === value;
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            title={o.title}
            onClick={() => onChange(o.value)}
            className={cn(
              "inline-flex cursor-pointer items-center gap-1.5 rounded-sm font-medium whitespace-nowrap transition-[color,background-color,box-shadow] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40",
              size === "sm" ? "h-6 px-2 text-xs" : "h-7 px-2.5 text-[13px]",
              on
                ? "bg-card text-foreground shadow-control"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {Icon && <Icon className={cn("size-3.5", on ? "text-primary" : "opacity-70")} />}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

