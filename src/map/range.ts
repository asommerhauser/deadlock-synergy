import { closes, LONGEST, secondsIn, tickAfter, type Match } from "../workspace/match";
import { statAt, type MapState } from "./site/app/map/state";

// The stretch of a match that is being made into a clip on the map.

export interface Range {
  from: number;
  to: number;
}

/** Seconds on either side of the spot it is begun at. */
const ROUND = 10;
const clamp = (x: number, least: number, most: number) => Math.round(Math.max(least, Math.min(most, x)));

export function rangeAt(m: Match, tick: number): Range {
  const { first, tps } = m, last = closes(m);
  const from = clamp(tick - ROUND * tps, first, last - tps);
  return { from, to: clamp(tick + ROUND * tps, from + tps, last) };
}
const fits = (m: Match, from: number, to: number) => to - from >= m.tps && secondsIn(m, from, to) <= LONGEST;

/** Starts it elsewhere. Where that would leave it too short or too long, all of it moves there. */
export function startAt(m: Match, r: Range, tick: number): Range {
  const from = clamp(tick, m.first, closes(m) - m.tps);
  return { from, to: fits(m, from, r.to) ? r.to : clamp(tickAfter(m, from, secondsIn(m, r.from, r.to)), from + m.tps, closes(m)) };
}
/** Ends it elsewhere, in the same way. */
export function endAt(m: Match, r: Range, tick: number): Range {
  const to = clamp(tick, m.first + m.tps, closes(m));
  return { from: fits(m, r.from, to) ? r.from : clamp(to - secondsIn(m, r.from, r.to) * m.tps, m.first, to - m.tps), to };
}

/** Damage that counts as having a part in it, of a hero's full health. */
const DEALT = 0.12;
/** The players who killed, helped, died or did real damage in it, those who did the most first. */
export function partIn(match: Match, state: MapState, { from, to }: Range): number[] {
  const fell = match.deaths.filter(([tick]) => tick >= from && tick <= to);
  return state.players
    .map((p) => {
      const more = (stat: "assists" | "hero_damage") => Math.max(0, statAt(state, p, stat, to) - statAt(state, p, stat, from));
      const kills = fell.filter(([, , by]) => by === p.slot).length;
      const died = fell.some(([, slot]) => slot === p.slot);
      const dealt = more("hero_damage") / Math.max(1, statAt(state, p, "max_hp", to));
      return { slot: p.slot, in: kills > 0 || died || more("assists") > 0 || dealt >= DEALT, score: kills * 3 + more("assists") + dealt + (died ? 0.5 : 0) };
    })
    .filter((p) => p.in)
    .sort((a, b) => b.score - a.score)
    .map((p) => p.slot);
}
