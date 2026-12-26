import { inBar, nextId, tickAfter, type Match } from "../workspace/match";
import { tickAtClock } from "./site/game-state";

// The opening of a match: everyone on the zips to their lanes. It is always among the match's moments, whatever
// happened in it. Like a player's own moments, it is added when a game is opened and isn't saved with it, so games
// read before have it too.

/** The clock's second it starts at. As the clock starts everyone is put back at their spawn, which the recorder's lead has to be past. */
const START_S = 2;
const LONG_S = 40;

export function addOpening(match: Match) {
  if (match.start_clock === null) return;
  const from = Math.round(tickAtClock(match, START_S));
  const to = Math.min(match.last, tickAfter(match, from, LONG_S));
  // A replay can start later than the match did.
  if (from < match.first || to - from < match.tps) return;
  const people = ([0, 1] as const).flatMap((side) => inBar(match, side)).map((p) => p.slot);
  if (!people.length) return;
  match.moments = [{ id: nextId(match), kind: "opening" as const, kinds: ["opening" as const], multikills: [], title: "Opening, zips to lane", note: `First ${LONG_S} seconds`, team: null, size: 0, from, to, people }, ...match.moments].sort((a, b) => a.from - b.from);
}
