import type { Deck } from "../workspace/deck";
import type { Match } from "../workspace/match";
import { openState, type MapState } from "./site/app/map/state";

const opened = new WeakMap<Match, MapState>();

/** A match as the map reads it. Opened once: every map of the match shares it. */
export function mapState({ match, sides, nameOf }: Deck): MapState {
  let state = opened.get(match) ?? openState(match.raw);
  // Only another object when a team or a player is renamed: the maps start over with a new one.
  if (state.sides.some((s, i) => s.name !== sides[i])) state = { ...state, sides: [{ name: sides[0] }, { name: sides[1] }] };
  const names = match.players.map(nameOf);
  if (state.players.some((p) => p.name !== names[p.slot])) state = { ...state, players: state.players.map((p) => ({ ...p, name: names[p.slot] ?? p.name })) };
  opened.set(match, state);
  return state;
}
