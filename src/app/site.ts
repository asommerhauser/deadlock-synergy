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
  series_id: number | null;
  image: string | null;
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

export interface SideTeam {
  name: string;
  image: string | null;
}
export interface WhoPlayed {
  /** Hidden King's side first. Null: not a team on the site. */
  teams: [SideTeam | null, SideTeam | null];
  /** Those teams' IDs on the site. */
  ids: [number | null, number | null];
  /** When the match started. Null: the site doesn't have it. */
  started_at: string | null;
  /** What the site calls the players, by account. */
  names: Record<string, string>;
}
export const whoPlayed = (matchId: number) => invoke<WhoPlayed>("site_game_teams", { matchId });

/** The longest two games of one series start apart, in ms. */
export const SERIES_GAP = 6 * 3600_000;
/**
 * Which game of its series a match was, from 1: a series is the games two teams played back to back, as the site's
 * brackets read them. Null when the site doesn't have both teams, or the match isn't among their games.
 */
export async function gameOfSeries(matchId: number, [a, b]: [number | null, number | null]): Promise<number | null> {
  if (a === null || b === null) return null;
  const { games } = await ask<{ games: Game[] }>("site_team_games", { teamId: a });
  const played = games.map((g) => ({ id: g.game_id, other: g.opponent, at: Date.parse(g.started_at) })).sort((x, y) => x.at - y.at);
  const at = played.findIndex((g) => g.id === matchId);
  if (at < 0 || played[at]!.other !== b) return null;
  let first = at;
  while (first > 0 && played[first - 1]!.other === b && played[first]!.at - played[first - 1]!.at < SERIES_GAP) first--;
  return at - first + 1;
}

export interface PlayedIn {
  /** The whole event's name, and the qualifier of it the match was in: "" for the main event. */
  name: string;
  stage: string;
  image: string | null;
}
/** The tournament a match was in, or null for none. */
export async function playedIn(matchId: number): Promise<PlayedIn | null> {
  const tournaments = await ask<Tournament[]>("site_tournaments");
  const own = tournaments.find((t) => t.game_ids.includes(matchId));
  if (!own) return null;
  const stages = [own];
  for (let up; (up = tournaments.find((t) => t.id === stages[0]!.parent_id)) && !stages.includes(up); ) stages.unshift(up);
  const [top, ...under] = stages as [Tournament, ...Tournament[]];
  const series = top.image || top.series_id === null ? undefined : (await ask<{ id: number; image: string | null }[]>("site_series")).find((s) => s.id === top.series_id);
  return { name: top.name, stage: under.map((t) => t.name).join(", "), image: top.image ?? series?.image ?? null };
}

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
