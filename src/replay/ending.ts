import { closes, fellAt, LONGEST, nextId, secondsIn, tickAfter, TEAMS, type Match } from "../workspace/match";
import { undelta } from "./site/game-state";

// The end of a match: the last fights and the Patron falling, as one moment. Like the opening, it is added when a game
// is opened and isn't saved with it, so games read before have it too.

/** Seconds before the Patron falls that are always in it, and how far back the fights that led up to it can take it. */
const BEFORE_S = 40;
const LONG_S = 120;

export function addEnding(match: Match) {
  const fell = fellAt(match);
  if (fell === null || match.winner === null) return;
  const to = closes(match);
  const back = (seconds: number) => {
    let from = tickAfter(match, to, -seconds);
    // The match's pauses don't count.
    while (from > match.first && secondsIn(match, from, to) < seconds) from -= match.tps;
    return Math.round(Math.max(match.first, from));
  };
  const least = Math.max(match.first, fell - BEFORE_S * match.tps);
  // What was still going on as it would start is in it from its own start.
  const during = match.moments.filter((m) => m.kind !== "opening" && m.from < fell && m.to > least);
  const from = Math.round(Math.max(back(Math.min(LONG_S, LONGEST)), Math.min(least, ...during.map((m) => m.from))));
  if (to - from < match.tps) return;
  // Those who took the base down first, and then whoever else was in the fights.
  const at = (tick: number) => Math.floor((tick - match.first) / match.tps);
  const hit = match.players.flatMap((p) => {
    const all = undelta(match.raw.players[p.slot]?.stats.objective_damage ?? []);
    const upTo = (tick: number) => all[Math.max(0, Math.min(all.length - 1, at(tick)))] ?? 0;
    const n = p.team === match.winner ? upTo(to) - upTo(from) : 0;
    return n > 0 ? [{ slot: p.slot, n }] : [];
  }).sort((a, b) => b.n - a.n || a.slot - b.slot).map((x) => x.slot);
  const people = [...new Set([...hit, ...during.flatMap((m) => m.people)])];
  if (!people.length) people.push(...match.players.map((p) => p.slot));
  match.moments = [...match.moments, { id: nextId(match), kind: "ending" as const, kinds: ["ending" as const], multikills: [], title: `End of the game, ${TEAMS[match.winner]} wins`, note: "The Patron falls", team: match.winner, size: 0, from, to, people }].sort((a, b) => a.from - b.from);
}
