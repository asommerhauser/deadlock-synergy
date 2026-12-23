import { AIR_FROM_S, METRIC_BY_KEY, airLength, airRun, type AirAt, type AirNorms, type AirRun, type GsItem } from "@dsm/shared";
import { useMemo } from "react";
import { cn } from "../../lib/utils";
import { useApi } from "../api";
import { formatMetric } from "../stats/format";
import { ItemIcon, itemName, type Item } from "../stats/items";
import { clockOf, clockText, type MapPlayer, type MapState } from "./state";

// What a player holds and what their AIR stands at, at any moment of the match: shared by the side panels, the
// player view and the head to head.

/** What they hold at a tick, in the order it was bought. */
export const heldAt = (p: MapPlayer, tick: number): GsItem[] => p.items.filter(([got, gone]) => got <= tick && (gone === null || gone > tick));

/** What was paid for these in the shop, in souls. */
export const worth = (held: readonly GsItem[], items: Map<number, Item>) => held.reduce((n, i) => n + (items.get(i[2])?.cost ?? 0), 0);

/** "Bought 4:10", and what became of it by `tick`. */
export function itemNote(state: MapState, [got, gone, , into]: GsItem, items: Map<number, Item>, tick: number) {
  const at = (t: number) => clockText(clockOf(state, t));
  if (gone === null || gone > tick) return `Bought ${at(got)}`;
  return `Bought ${at(got)} · ${into ? `${itemName(items, into)} in its place` : "sold"} ${at(gone)}`;
}

export function HeldItems({ state, player, tick, items, className }: { state: MapState; player: MapPlayer; tick: number; items: Map<number, Item>; className?: string }) {
  const held = heldAt(player, tick);
  return (
    <div className={cn("flex flex-wrap gap-1", className)}>
      {held.map((i) => (
        <ItemIcon key={`${i[0]}-${i[2]}`} id={i[2]} items={items} note={itemNote(state, i, items, tick)} />
      ))}
      {!held.length && <span className="self-center text-[11px] text-muted-foreground">No items</span>}
    </div>
  );
}

/** The match opened for AIR at any moment; its `at` answers null until what it is measured against has loaded. */
export function useAirRun(state: MapState): AirRun {
  const length = useMemo(() => airLength(state.raw), [state.raw]);
  const { data } = useApi<{ norms: AirNorms | null }>(state.raw.match_id && length ? `/game-states/${state.raw.match_id}/norms?length=${length}` : null);
  return useMemo(() => airRun(state.raw, data?.norms ?? null), [state.raw, data]);
}

/** An AIR with what it is made of in its tooltip. */
export function AirText({ at, className }: { at: AirAt | null | undefined; className?: string }) {
  const part = (key: "fight_plus" | "alive_plus" | "rating_vs_team") => `${METRIC_BY_KEY.get(key)!.label} ${formatMetric(key, at![key])}`;
  return (
    <span className={className} title={at ? `AIR so far. ${part("fight_plus")}, ${part("alive_plus")}, ${part("rating_vs_team")}` : `AIR so far, from ${clockText(AIR_FROM_S)} on`}>
      {formatMetric("air", at?.air)}
    </span>
  );
}
