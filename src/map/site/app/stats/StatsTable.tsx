import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../components/ui/tooltip";

// The site's sortable table, with only what the map's Graphs use.

export type SortDir = "asc" | "desc";

export interface Column<R> {
  id: string;
  header: ReactNode;
  /** Tooltip on the header. */
  title?: string;
  cell: (row: R, i: number) => ReactNode;
  /** The sort key; omit for an unsortable column. */
  value?: (row: R) => number | string | null;
  align?: "left" | "right" | "center";
  /** Sort direction on first click. */
  defaultDir?: SortDir;
  className?: string;
  headerClassName?: string;
}

interface Props<R> {
  rows: R[];
  columns: Column<R>[];
  rowKey: (row: R) => string | number;
  defaultSort?: { id: string; dir: SortDir };
  /** Rows to emphasise. */
  highlight?: (row: R) => boolean;
  dense?: boolean;
}

export function StatsTable<R>({ rows, columns, rowKey, defaultSort, highlight, dense }: Props<R>) {
  const [sort, setSort] = useState<{ id: string; dir: SortDir } | null>(defaultSort ?? null);
  const sortCol = sort ? columns.find((c) => c.id === sort.id) : undefined;

  const sorted = useMemo(() => {
    if (!sortCol?.value) return rows;
    const dir = sort!.dir === "asc" ? 1 : -1;
    const get = sortCol.value;
    return [...rows].sort((a, b) => {
      const va = get(a);
      const vb = get(b);
      if (va === null || va === undefined) return vb === null || vb === undefined ? 0 : 1;
      if (vb === null || vb === undefined) return -1;
      if (typeof va === "string" || typeof vb === "string") return String(va).localeCompare(String(vb)) * dir;
      return (va - vb) * dir;
    });
  }, [rows, sort, sortCol]);

  function toggle(c: Column<R>) {
    if (!c.value) return;
    const next: { id: string; dir: SortDir } =
      sort?.id !== c.id ? { id: c.id, dir: c.defaultDir ?? "desc" } : { id: c.id, dir: sort.dir === "desc" ? "asc" : "desc" };
    setSort(next);
  }

  // Rows breathe; the outer cells line up with the panel's own padding.
  const pad = cn(dense ? "px-2.5 py-2" : "px-3 py-3", "first:pl-5 last:pr-5");

  return (
    <TooltipProvider delayDuration={300}>
      <div className={"relative w-full overflow-x-auto"}>
        <table className="w-full min-w-max border-collapse text-sm">
          <thead>
            <tr className="border-b border-border">
              {columns.map((c, i) => {
                const active = sort?.id === c.id;
                const head = (
                  <button
                    type="button"
                    onClick={() => toggle(c)}
                    disabled={!c.value}
                    className={cn(
                      "group inline-flex max-w-full items-center gap-1 text-xs font-medium whitespace-nowrap",
                      c.value && "cursor-pointer hover:text-foreground",
                      active ? "text-foreground" : "text-muted-foreground",
                      c.align === "right" && "flex-row-reverse",
                    )}
                  >
                    <span className="truncate">{c.header}</span>
                    {c.value &&
                      (active ? (
                        sort!.dir === "desc" ? (
                          <ArrowDown className="size-3 shrink-0" />
                        ) : (
                          <ArrowUp className="size-3 shrink-0" />
                        )
                      ) : (
                        <ChevronsUpDown className="size-3 shrink-0 opacity-0 group-hover:opacity-60" />
                      ))}
                  </button>
                );
                return (
                  <th
                    key={c.id}
                    scope="col"
                    className={cn(
                      pad,
                      "font-normal",
                      c.align === "right" ? "text-right" : c.align === "center" ? "text-center" : "text-left",
                      i === 0 && "sticky left-0 z-10 bg-card",
                      c.headerClassName,
                    )}
                  >
                    {c.title ? (
                      <Tooltip>
                        <TooltipTrigger asChild>{head}</TooltipTrigger>
                        <TooltipContent side="top" className={"max-w-64 text-xs"}>
                          {c.title}
                        </TooltipContent>
                      </Tooltip>
                    ) : (
                      head
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {sorted.map((row, ri) => {
              const hot = highlight?.(row);
              return (
                <tr key={rowKey(row)} className={cn("group/row border-b border-border/70 transition-colors last:border-0", hot && "bg-primary/[0.06]")}>
                  {columns.map((c, ci) => {
                    return (
                      <td
                        key={c.id}
                        className={cn(
                          "relative whitespace-nowrap",
                          pad,
                          c.align === "right" ? "text-right" : c.align === "center" ? "text-center" : "text-left",
                          ci === 0 && "sticky left-0 z-10 bg-card group-hover/row:bg-[color-mix(in_oklab,var(--muted)_60%,var(--card))]",
                          ci === 0 && hot && "bg-[color-mix(in_oklab,var(--primary)_6%,var(--card))]",
                          c.className,
                        )}
                      >
                        {c.cell(row, ri)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </TooltipProvider>
  );
}
