import type { LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../lib/utils";

/** The dashboard's building block: a white (or navy) card with no border, lifted by a soft shadow. */
export function Panel({ className, children, ...props }: ComponentProps<"div">) {
  return (
    <div className={cn("rounded-lg bg-card text-card-foreground shadow-card", className)} {...props}>
      {children}
    </div>
  );
}

export function PanelHeader({ title, sub, icon: Icon, actions }: { title: string; sub?: ReactNode; icon?: LucideIcon; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pt-4 pb-3">
      <div className="min-w-0">
        <h2 className="flex items-center gap-2 truncate text-[15px] font-semibold tracking-tight">
          {Icon && <Icon className="size-4 text-muted-foreground" />}
          {title}
        </h2>
        {sub && <p className="mt-0.5 truncate text-[13px] text-muted-foreground tabular-nums">{sub}</p>}
      </div>
      {actions}
    </div>
  );
}
