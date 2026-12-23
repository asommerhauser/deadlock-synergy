import type { Match } from "../workspace/match";
import { openState, type MapState } from "./site/app/map/state";

const opened = new WeakMap<Match, MapState>();

/** A match as the map reads it. Opened once: every map of the match shares it. */
export function mapState(match: Match): MapState {
  let state = opened.get(match);
  if (!state) opened.set(match, (state = openState(match.raw)));
  return state;
}
