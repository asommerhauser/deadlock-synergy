import { invoke } from "@tauri-apps/api/core";
import { hasReplay } from "./backend";

// The site's top teams and their tournament games (src-tauri/src/site.rs).

export interface SiteError {
  /** Signing in would help. */
  sign_in: boolean;
  text: string;
}
export interface Team {
  id: number;
  name: string;
  image: string | null;
  rank: number;
}
interface Tournament {
  id: number;
  name: string;
  parent_id: number | null;
  game_ids: number[];
}
interface Game {
  game_id: number;
  started_at: string;
  duration_s: number;
  side: number;
  won: number;
  opponent: number | null;
  players: { account_id: number; team: number; hero_id: number }[];
}
export interface TournamentGame {
  matchId: number;
  startedAt: number;
  seconds: number;
  won: boolean;
  /** The team's side: 0 Hidden King, 1 Archmother. */
  side: 0 | 1;
  /** Null when the other side isn't a team on the site. */
  opponent: { name: string; image: string | null } | null;
  /** The heroes the team played. */
  heroes: number[];
}
export interface TeamTournament {
  id: number;
  name: string;
  games: TournamentGame[];
}

export const signIn = () => invoke<boolean>("site_sign_in");

/** Answers kept a few minutes, so going to a match and back doesn't ask the site again. Failures aren't kept. */
const KEEP = 3 * 60_000;
const kept = new Map<string, { at: number; answer: Promise<unknown> }>();
function ask<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const key = `${name} ${JSON.stringify(args)}`;
  const had = kept.get(key);
  if (had && Date.now() - had.at < KEEP) return had.answer as Promise<T>;
  const answer = invoke<T>(name, args);
  kept.set(key, { at: Date.now(), answer });
  answer.catch(() => kept.delete(key));
  return answer;
}
/** After signing in, possibly as someone who sees other teams. */
export const forget = () => kept.clear();

export const topTeams = () => ask<Team[]>("site_teams");

/** A team's tournament games, newest first, by tournament. A qualifier is named with the event it leads into. */
export async function tournamentGames(teamId: number): Promise<TeamTournament[]> {
  const [{ games, teams }, tournaments] = await Promise.all([
    ask<{ games: Game[]; teams: Record<string, { name: string; image: string | null }> }>("site_team_games", { teamId }),
    ask<Tournament[]>("site_tournaments"),
  ]);
  const byId = new Map(tournaments.map((t) => [t.id, t]));
  const fullName = (t: Tournament): string => {
    const parent = t.parent_id === null ? undefined : byId.get(t.parent_id);
    return parent ? `${fullName(parent)}, ${t.name}` : t.name;
  };
  const played = games.map((g): TournamentGame => ({
    matchId: g.game_id, startedAt: Date.parse(g.started_at), seconds: g.duration_s, won: g.won === 1, side: g.side === 1 ? 1 : 0,
    opponent: g.opponent === null ? null : (teams[g.opponent] ?? null),
    heroes: g.players.filter((p) => p.team === g.side).map((p) => p.hero_id),
  })).sort((a, b) => b.startedAt - a.startedAt);
  return tournaments
    .map((t) => {
      const ids = new Set(t.game_ids);
      return { id: t.id, name: fullName(t), games: played.filter((g) => ids.has(g.matchId)) };
    })
    .filter((t) => t.games.length)
    .sort((a, b) => b.games[0]!.startedAt - a.games[0]!.startedAt);
}

// Whether Valve still has each game's replay, asked a few at a time and once per game.

const known = new Map<number, Promise<boolean | null>>();
const waiting: (() => void)[] = [];
let running = 0;
const MOST = 6;
export function replayThere(matchId: number): Promise<boolean | null> {
  let answer = known.get(matchId);
  if (!answer) {
    answer = new Promise<void>((go) => (running < MOST ? (running++, go()) : waiting.push(go)))
      .then(() => hasReplay(matchId))
      .catch(() => {
        known.delete(matchId);
        return null;
      })
      .finally(() => {
        const next = waiting.shift();
        if (next) next();
        else running--;
      });
    known.set(matchId, answer);
  }
  return answer;
}
