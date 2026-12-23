import { addRotations, clockAt, countRotation, gankKills, rotations, trooperShares, type GameState, type Rotation } from "@dsm/shared";
import { ArrowRight, ChevronDown, Route, Skull, Swords } from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover";
import { LaneTag } from "../customs/scout/bits";
import { Segmented } from "../stats/controls";
import { compact, TEAMS } from "../stats/format";
import { HeroIcon, type Hero } from "../stats/heroes";
import { Panel, PanelHeader } from "../tiles";
import { MenuSection } from "./menu";
import { clockText, type MapPlayer, type MapState } from "./state";

// Moves between the lanes (packages/shared rotations.ts): a menu on the map that goes to any of them, and a player's
// own in the Player view.

/** How long before a player left their lane the map is put at, in match seconds. */
const LEAD_S = 3;

const KINDS = [
  { value: "gank", label: "Ganks", title: "Rotations that turned into a fight on arrival" },
  { value: "roam", label: "Roams", title: "Rotations before 10:00 into a lane that isn't the player's own" },
  { value: "all", label: "All", title: "Every move from one lane to another" },
] as const;
type Kind = (typeof KINDS)[number]["value"];
const ofKind = (list: Rotation[], kind: Kind) => (kind === "all" ? list : list.filter((r) => r[kind]));

export type ShowRotation = (r: Rotation) => void;
/** Where the map goes for a rotation. */
export const rotationStart = (raw: GameState, r: Rotation) => r.left - LEAD_S * raw.tps;

export const useRotations = (raw: GameState) => useMemo(() => (raw.troopers ? rotations(raw) : null), [raw]);

export function RotationsMenu({ state, list, heroes, onShow, inline }: { state: MapState; list: Rotation[] | null; heroes: Map<number, Hero>; onShow: ShowRotation; /** Its contents alone, for a panel that is already open. */ inline?: boolean }) {
  const [kind, setKind] = useState<Kind>("gank");
  const [shown, setShown] = useState<Rotation | null>(null);
  // A map built before farm was recorded doesn't say.
  if (!list) return null;
  const body = (
    <>
      <div className="p-3 pb-0">
        <Segmented<Kind> value={kind} onChange={setKind} options={KINDS} size="sm" aria-label="Which rotations" />
      </div>
      {([0, 1] as const).map((team) => {
        const rows = ofKind(list, kind).filter((r) => r.team === team);
        return (
          <MenuSection
            key={team}
            title={
              <span className="flex items-center gap-1.5">
                <span className={cn("size-2 rounded-[2px]", TEAMS[team].bg)} />
                {state.sides[team].name}
              </span>
            }
            aside={rows.length}
          >
            {rows.length ? (
              <ul className="flex flex-col gap-0.5">
                {rows.map((r) => (
                  <li key={`${r.slot}-${r.arrived}`}>
                    <RotationRow
                      state={state}
                      r={r}
                      heroes={heroes}
                      player={state.players[r.slot]}
                      on={r === shown}
                      onShow={() => {
                        setShown(r);
                        onShow(r);
                      }}
                    />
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
        <Button size="sm" variant="outline" className="h-7 shrink-0 gap-1.5 px-2.5 text-xs" title="Moves from one lane to another, and the ganks among them">
          Rotations
          <span className="rounded-sm bg-muted px-1 text-[11px] max-[1200px]:hidden leading-4 text-muted-foreground tabular-nums">{list.length}</span>
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[70vh] w-[26rem] overflow-y-auto p-0 text-xs">
        {body}
      </PopoverContent>
    </Popover>
  );
}

function RotationRow({ state, r, heroes, player, on, onShow }: { state: MapState; r: Rotation; heroes: Map<number, Hero>; player?: MapPlayer; on?: boolean; onShow: () => void }) {
  const { tps } = state.raw;
  const clock = (tick: number) => clockText(clockAt(state.raw, tick) ?? 0);
  const title = [
    `Left ${clock(r.left)}, arrived ${clock(r.arrived)}, there ${clockText((r.until - r.arrived) / tps)}`,
    r.souls >= 1 ? `${compact(Math.round(r.souls))} trooper souls, ${compact(Math.round(r.split))} of them shared` : null,
  ]
    .filter(Boolean)
    .join(". ");
  return (
    <button
      type="button"
      aria-pressed={on}
      title={title}
      onClick={onShow}
      className={cn("flex h-7 w-full cursor-pointer items-center gap-2 rounded-sm px-1.5 text-left text-xs outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/40", on ? "bg-muted" : "hover:bg-muted/60")}
    >
      <span className="w-9 shrink-0 font-medium tabular-nums">{clock(r.arrived)}</span>
      {player && (
        <span className="flex w-28 min-w-0 shrink-0 items-center gap-1.5 max-lg:w-24">
          <HeroIcon id={player.hero_id} heroes={heroes} size="xs" />
          <span className="truncate">{player.name}</span>
        </span>
      )}
      <span className="flex min-w-0 flex-1 items-center gap-1.5 text-muted-foreground">
        <LaneTag lane={r.from} />
        <ArrowRight className="size-3 shrink-0" />
        <LaneTag lane={r.to} className="text-foreground" />
      </span>
      {!player && (
        <>
          <span className="w-24 shrink-0 text-right text-muted-foreground tabular-nums">{clockText((r.until - r.arrived) / tps)} there</span>
          <span className="w-24 shrink-0 text-right text-muted-foreground tabular-nums">{r.souls >= 1 ? `${compact(Math.round(r.souls))} souls` : "—"}</span>
          <span className="w-24 shrink-0 text-right text-muted-foreground tabular-nums">{r.split >= 1 ? `${compact(Math.round(r.split))} shared` : "—"}</span>
        </>
      )}
      <span className={cn("flex shrink-0 items-center justify-end gap-1", !player && "w-24")}>
        {r.kills.map((slot) => (
          <span key={slot} title={`Killed ${state.players[slot]?.name ?? "an enemy"}`}>
            <HeroIcon id={state.players[slot]?.hero_id ?? 0} heroes={heroes} size="xs" />
          </span>
        ))}
        {r.gank && !r.kills.length && <Swords className="size-3.5 text-muted-foreground" aria-label="A fight, nobody killed" />}
        {r.gank && r.died && <Skull className="size-3.5 text-destructive" aria-label="Died" />}
      </span>
    </button>
  );
}

const pct = (part: number, all: number) => (all ? `${Math.round((part / all) * 100)}%` : "—");

/** A player's rotations between two ticks: their numbers, and each one to go to. */
export function PlayerRotationsPanel({ state, slot, list, from, to, when, heroes, onShow }: { state: MapState; slot: number; list: Rotation[]; from: number; to: number; when: string; heroes: Map<number, Hero>; onShow: ShowRotation }) {
  const [kind, setKind] = useState<Kind>("all");
  const shares = useMemo(() => trooperShares(state.raw), [state]);
  const mine = list.filter((r) => r.slot === slot && r.arrived >= from && r.arrived <= to);
  const sums = addRotations(mine.map(countRotation));
  const roams = mine.filter((r) => r.roam).reduce((n, r) => n + r.split, 0);
  let souls = 0;
  let split = 0;
  for (const [tick, n, shared] of shares[slot] ?? []) {
    if (tick < from || tick > to) continue;
    souls += n;
    if (shared) split += n;
  }
  const rate = gankKills(sums);
  const rows = ofKind(mine, kind);
  const tiles: { label: string; value: string | number; title: string }[] = [
    { label: "Kills per gank", value: rate === null ? "—" : rate.toFixed(2), title: `${sums.kills} kills or assists in ${sums.ganks} ganks` },
    { label: "Ganks with a kill", value: `${sums.hits}/${sums.ganks}`, title: `Died in ${sums.deaths}` },
    { label: "Roams", value: sums.roams, title: `Of ${sums.rotations} rotations: before 10:00, into a lane that isn't theirs` },
    { label: "Souls split", value: pct(split, souls), title: `${compact(Math.round(split))} of ${compact(Math.round(souls))} trooper souls came from troopers shared with a teammate` },
    { label: "Split on roams", value: compact(Math.round(roams)), title: "Shared trooper souls taken in lanes they roamed to" },
  ];
  return (
    <Panel>
      <PanelHeader title="Rotations" icon={Route} sub={`${sums.rotations} · ${when}`} actions={<Segmented<Kind> value={kind} onChange={setKind} options={KINDS} size="sm" aria-label="Which rotations" />} />
      <div className="flex flex-col gap-3 px-5 pb-5">
        <dl className="grid grid-cols-5 gap-1.5 text-center">
          {tiles.map((t) => (
            <div key={t.label} className="rounded-md bg-muted/50 px-1 py-1.5" title={t.title}>
              <dd className="font-semibold tabular-nums">{t.value}</dd>
              <dt className="text-[10px] text-muted-foreground">{t.label}</dt>
            </div>
          ))}
        </dl>
        {rows.length ? (
          <ul className="flex max-h-72 flex-col gap-0.5 overflow-y-auto">
            {rows.map((r) => (
              <li key={r.arrived}>
                <RotationRow state={state} r={r} heroes={heroes} onShow={() => onShow(r)} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[13px] text-muted-foreground">None</p>
        )}
      </div>
    </Panel>
  );
}
