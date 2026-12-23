import { LANES, laneName, mapStats, type DroppedWave } from "@dsm/shared";
import { ChevronDown } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { TEAMS } from "../stats/format";
import { MenuSection } from "./menu";
import { clockText, type MapState } from "./state";

// The map's Dropped waves menu: the enemy waves each side let die without one trooper last hit, by the clock. One
// goes to the map a few seconds before it started dying, with the spot ringed; the menu stays open to step through.

/** How long before a wave's first trooper died the map is put at, in match seconds. */
const LEAD_S = 5;

export function DroppedWaves({ state, onShow, inline }: { state: MapState; onShow: (tick: number, at: { x: number; y: number }) => void; /** Its contents alone, for a panel that is already open. */ inline?: boolean }) {
  const raw = state.raw;
  const farm = useMemo(() => mapStats(raw).farm, [raw]);
  const [shown, setShown] = useState<DroppedWave | null>(null);
  // A map built before farm was recorded doesn't say.
  if (!farm) return null;
  const body = (
    <>
      {([0, 1] as const).map((team) => {
        const totals = farm.waves[team];
        const dropped = farm.dropped.filter((w) => w.team === team);
        return (
          <MenuSection
            key={team}
            title={
              <span className="flex items-center gap-1.5">
                <span className={cn("size-2 rounded-[2px]", TEAMS[team].bg)} />
                {state.sides[team].name}
              </span>
            }
            aside={
              <span title={`${totals.taken} of ${totals.troopers} enemy troopers last hit`}>
                {totals.dropped} of {totals.waves} waves
              </span>
            }
          >
            {dropped.length ? (
              <ul className="grid grid-cols-5 gap-1">
                {dropped.map((w) => (
                  <li key={`${w.tick}-${w.lane}`}>
                    <button
                      type="button"
                      aria-pressed={w === shown}
                      title={`${laneName(w.lane) ?? `Lane ${w.lane}`}, ${w.died} troopers`}
                      onClick={() => {
                        setShown(w);
                        onShow(w.tick - LEAD_S * raw.tps, w);
                      }}
                      className={cn(
                        "flex h-6 w-full cursor-pointer items-center gap-1.5 rounded-sm px-1.5 font-medium tabular-nums outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/40",
                        w === shown ? "bg-foreground text-background" : "bg-muted/60 hover:bg-muted",
                      )}
                    >
                      <span className="size-1.5 shrink-0 rounded-full" style={{ background: LANES.find((l) => l.id === w.lane)?.color ?? "var(--muted-foreground)" }} />
                      {clockText(w.clock)}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">None</p>
            )}
          </MenuSection>
        );
      })}
    </>
  );
  if (inline) return <div className="text-xs">{body}</div>;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 shrink-0 gap-1.5 px-2.5 text-xs" title="Enemy waves that died without one trooper last hit">
          Dropped waves
          <span className="rounded-sm bg-muted px-1 text-[11px] max-[1200px]:hidden leading-4 text-muted-foreground tabular-nums">{farm.dropped.length}</span>
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[70vh] w-[22rem] overflow-y-auto p-0 text-xs">
        {body}
      </PopoverContent>
    </Popover>
  );
}
