import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { named, type Kind, type Moment } from "../workspace/match";
import { KindMark, MATCH_KINDS } from "../workspace/parts";
import { Button } from "./site/app/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "./site/app/components/ui/popover";
import { FLOAT } from "./site/app/map/menu";
import { clockOf, clockText, type MapState } from "./site/app/map/state";
import { Segmented } from "./site/app/stats/controls";
import { TEAMS } from "./site/app/stats/format";
import { HeroIcon, type Hero } from "./site/app/stats/heroes";
import { cn } from "./site/lib/utils";

// The match's highlights in the map window's strip: a menu, and their marks along the match.

const colour = (m: Moment) => (m.team === null ? "var(--foreground)" : TEAMS[m.team].color);
const say = (state: MapState, text: string) => named(text, [state.sides[0].name, state.sides[1].name]);

export function HighlightsMenu({ state, moments, titleOf, moment, heroes, onShow }: { state: MapState; moments: Moment[]; titleOf: (m: Moment) => string; moment: Moment; heroes: Map<number, Hero>; onShow: (m: Moment) => void }) {
  const [kind, setKind] = useState<Kind | "all">("all");
  const options: { value: Kind | "all"; label: string }[] = [{ value: "all", label: "All" }, ...MATCH_KINDS.filter((k) => k.kind !== "map" || moments.some((m) => m.kind === "map")).map((k) => ({ value: k.kind, label: k.label }))];
  const rows = kind === "all" ? moments : moments.filter((m) => m.kinds.includes(kind));
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 shrink-0 gap-1.5 px-2.5 text-xs" title="Multikills, rift fights, bridge buffs and the rest of what happened">
          Highlights
          <span className="rounded-sm bg-muted px-1 text-[11px] leading-4 text-muted-foreground tabular-nums">{moments.length}</span>
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="flex max-h-[70vh] w-[30rem] flex-col p-0 text-xs">
        <div className="border-b p-3">
          <Segmented<Kind | "all"> value={kind} onChange={setKind} options={options} size="sm" aria-label="Which highlights" />
        </div>
        <ul className="flex min-h-0 flex-col gap-0.5 overflow-y-auto p-1.5">
          {rows.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                aria-pressed={m === moment}
                onClick={() => onShow(m)}
                className={cn("flex w-full cursor-pointer items-center gap-2 rounded-sm px-1.5 py-1 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40", m === moment ? "bg-muted" : "hover:bg-muted/60")}
              >
                <span className="w-9 shrink-0 font-medium tabular-nums">{clockText(clockOf(state, m.from))}</span>
                <span style={{ color: colour(m) }}><KindMark kind={m.kind} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{titleOf(m)}</span>
                  {m.note && <span className="block truncate text-muted-foreground" title={say(state, m.note)}>{say(state, m.note)}</span>}
                </span>
                <span className="flex shrink-0 gap-0.5">
                  {m.people.slice(0, 5).map((slot) => <HeroIcon key={slot} id={state.players[slot]?.hero_id} heroes={heroes} size="xs" title={state.players[slot]?.name} />)}
                  {m.people.length > 5 && <span className="w-5 self-center text-center text-muted-foreground tabular-nums">+{m.people.length - 5}</span>}
                </span>
              </button>
            </li>
          ))}
          {!rows.length && <li className="px-1.5 py-2 text-muted-foreground">None in this match</li>}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export function HighlightMarks({ state, moments, titleOf, moment, onShow }: { state: MapState; moments: Moment[]; titleOf: (m: Moment) => string; moment: Moment; onShow: (m: Moment) => void }) {
  const [over, setOver] = useState<Moment | null>(null);
  const { first, last } = state.raw;
  const left = (m: Moment) => ((m.from - first) / Math.max(1, last - first)) * 100;
  return (
    <div className="relative h-3.5">
      {moments.filter((m) => m.kind !== "kill" || m === moment).map((m) => (
        <button
          key={m.id}
          type="button"
          aria-label={`${clockText(clockOf(state, m.from))} ${titleOf(m)}`}
          onMouseDown={(e) => e.preventDefault()}
          onPointerEnter={() => setOver(m)}
          onPointerLeave={() => setOver(null)}
          onClick={() => onShow(m)}
          className={cn("absolute top-0 -translate-x-1/2 cursor-pointer p-0.5 hover:z-10 hover:scale-150", m === moment && "z-10 scale-150")}
          style={{ left: `${left(m)}%`, color: colour(m) }}
        >
          <KindMark kind={m.kind} />
        </button>
      ))}
      {over && (
        <div className={cn(FLOAT, "pointer-events-none absolute bottom-full z-20 mb-1 -translate-x-1/2 px-2 py-1 text-xs whitespace-nowrap")} style={{ left: `clamp(8rem, ${left(over)}%, calc(100% - 8rem))` }}>
          <span className="text-muted-foreground tabular-nums">{clockText(clockOf(state, over.from))}</span> <span className="font-medium">{titleOf(over)}</span>
        </div>
      )}
    </div>
  );
}
