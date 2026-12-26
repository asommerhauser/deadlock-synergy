import { closes, LONGEST, tickAfter, type Match, type Moment } from "../workspace/match";

// What comes just after a moment, so a clip doesn't stop the instant the action does. Like the opening and the ending,
// it is added when a game is opened and isn't saved with it, so games read before have it too.

/** Seconds every moment goes on for past where its rules end it. */
const TAIL_S = 3;

/** A moment with its tail: not past where the replay can be recorded to, and no longer than a clip can be. */
export function withTail(match: Match, m: Moment): Moment {
  // These have their own length: the zips, and up to where Deadlock closes the replay.
  if (m.kind === "opening" || m.kind === "ending") return m;
  const to = Math.min(tickAfter(match, m.to, TAIL_S), closes(match), tickAfter(match, m.from, LONGEST));
  return to > m.to ? { ...m, to } : m;
}
