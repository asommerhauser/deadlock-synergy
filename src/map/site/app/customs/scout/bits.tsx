import { LANES, laneName } from "@dsm/shared";
import { cn } from "../../../lib/utils";

/** A lane's name with its colour dot. */
export function LaneTag({ lane, className }: { lane: number | null; className?: string }) {
  if (lane === null) return <span className={cn("text-muted-foreground", className)}>—</span>;
  const l = LANES.find((x) => x.id === lane);
  return (
    <span className={cn("inline-flex items-center gap-1.5 whitespace-nowrap", className)}>
      <span className="size-2 shrink-0 rounded-full" style={{ background: l?.color ?? "var(--muted-foreground)" }} />
      {laneName(lane) ?? "No lane"}
    </span>
  );
}
