import { useSyncExternalStore } from "react";
import { loadKept, saveKept } from "../app/backend";
import { SERIES_GAP } from "../app/site";
import type { Event, Logos } from "../workspace/overlay";
import { clock, foundEnd, foundStart, knownBy, MADE, named, nextId, TEAMS, type Kind, type Match, type Moment, type Sides } from "../workspace/match";

// The clips the user chose to keep, from any game, and what they made of them: folders in sections, tags,
// presentations. The moments found in a game are only for finding clips in the workspace, and none is kept by itself.
// It is saved on each change. Notes and cuts are the match's own (workspace/work.ts), so a clip has them wherever it is opened.

export interface Person {
  slot: number;
  /** The account, or the name when the replay has no account. */
  id: string;
  name: string;
  hero: string;
  portrait: string;
  team: 0 | 1;
}
/** A moment of some game, with enough to list it without opening the game. */
export interface Found {
  key: string;
  file: string;
  match: number | null;
  from: number;
  to: number;
  /** Where it started and ended as found, once either was moved. `foundAt`: `at` as found. */
  foundFrom?: number;
  foundAt?: string;
  foundTo?: number;
  /** On the match clock. */
  at: string;
  seconds: number;
  kind: Kind;
  kinds: Kind[];
  multikills: { slot: number; kills: number }[];
  title: string;
  note?: string;
  team: 0 | 1 | null;
  size: number;
  people: Person[];
  /** As a moment has it (match.ts). */
  known?: number;
  /** Whose it is, for one of a player's own. */
  of?: number;
}
/** One that was saved: its own copy, so it stays when the app starts finding moments differently. */
export interface Clip extends Found {
  /** Empty: the title it was found with. */
  name: string;
  tags: string[];
  folders: string[];
  /** The keys of those that were merged into it, to take it apart again. */
  parts?: string[];
}
/** What is known of a game besides who played it. */
export interface Facts {
  /** When it started, in ms. */
  at?: number;
  /** Which game of its series it was, from 1. `typed`: said here, so the site's isn't taken over it. */
  game?: number;
  typed?: true;
  /** "Semi final". Only ever typed: the site works its brackets out on a page, and stores none of it. */
  round?: string;
}
export interface Section {
  id: string;
  name: string;
}
export interface Folder {
  id: string;
  name: string;
  section: string | null;
}
export interface Slide {
  id: string;
  /** The key of a clip, or null for a slide of only text or a scoreboard. */
  clip: string | null;
  /** The replay whose final scoreboard it is, for a slide of that. */
  board?: string;
  /** With `board`: the teams' stats in place of the players'. */
  page?: "teams";
  /** Empty: the clip's own, as are the notes. */
  title: string;
  notes: string;
  /** How game view goes from the slide before to this one. Left out: a straight cut. */
  join?: Join;
  /** Left out of game view and its export, and still a slide. */
  out?: boolean;
  /** How long game view shows a slide that isn't a clip, in seconds. */
  seconds?: number;
}
/** `fade`: one picture into the next, both playing. `black`: out to black, then in. */
export interface Join {
  kind: "fade" | "black";
  seconds: number;
}
export interface Presentation {
  id: string;
  name: string;
  slides: Slide[];
}
interface Data {
  version: 1;
  clips: Record<string, Clip>;
  sections: Section[];
  folders: Folder[];
  presentations: Presentation[];
  /** Who played as Hidden King and Archmother, by replay. */
  sides: Record<string, [string, string]>;
  /** The tournament a game was in, by replay. `stage`: which qualifier of it, "" for the main event. `typed`: said here, so the site's isn't taken over it. */
  events: Record<string, { name: string; stage: string; typed?: true }>;
  /** When a game was played and where in its tournament, by replay. */
  games: Record<string, Facts>;
  /** Pictures as data: URLs, by the team's name in lower case, so a team has its own in every game. A tournament's has TOURNAMENT before its name. */
  logos: Record<string, string>;
  /** What the site calls players, by account, so one has their name in every game. */
  names: Record<string, string>;
  /** The ticks extended moments end at now, by key. Everything else here has them as they were found. */
  ends: Record<string, number>;
  /** The same for where they start now, and that on the match clock. */
  starts: Record<string, Start>;
  /** Who is in moments whose people were changed, by key. A clip made by hand has its own. */
  people: Record<string, number[]>;
  /** Moments nobody wants to see in the workspace again, by key, each as the clip it was or would have been. */
  discarded: Record<string, Clip>;
}
interface Start {
  from: number;
  at: string;
}
export type Place = { on: "saved" } | { on: "folder" | "presentation"; id: string };

const newId = () => crypto.randomUUID();
/** What a slide of a scoreboard is called. */
export const boardName = (s: Slide) => (s.page ? "Team stats" : "Scoreboard");
/** The pages of a scoreboard, in the order they are shown. */
const PAGES = ["teams", undefined] as const;
/** The id of what Play all plays. */
export const QUEUE = "queue";
const TOURNAMENT = "tournament: ";
const NOTHING: Facts = {};
/** Rounds to pick from, before any was typed. */
const ROUNDS = ["Group stage", "Round of 16", "Quarter final", "Semi final", "Upper final", "Lower final", "Third place", "Grand final"];
const dayOf = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const dayAndYear = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const empty = (): Data => ({ version: 1, clips: {}, sections: [], folders: [], presentations: [], sides: {}, events: {}, games: {}, logos: {}, names: {}, ends: {}, starts: {}, people: {}, discarded: {} });
export const keyOf = (file: string, m: Pick<Moment, "kind" | "from" | "to" | "foundFrom" | "foundTo" | "people" | "known" | "of">) => [file, m.kind, foundStart(m), foundEnd(m), knownBy(m), ...(m.of === undefined ? [] : ["own"])].join("|");

/** A moment as it was found, for listing or saving it. */
export function foundOf(match: Match, file: string, m: Moment): Found {
  return {
    key: keyOf(file, m), file, match: match.id, from: foundStart(m), to: foundEnd(m), at: clock(match, foundStart(m)), seconds: (foundEnd(m) - foundStart(m)) / match.tps, kind: m.kind, kinds: m.kinds,
    multikills: m.multikills.map(({ slot, kills }) => ({ slot, kills })), title: m.title, note: m.note, team: m.team, size: m.size, ...(m.of !== undefined && { of: m.of }), ...(m.known !== undefined && { known: m.known }),
    people: m.people.map((slot) => personOf(match, slot)),
  };
}
export function personOf(match: Match, slot: number): Person {
  const p = match.players[slot]!;
  return { slot, id: String(match.raw.players[slot]?.account_id || p.name), name: p.name, hero: p.hero, portrait: p.portrait, team: p.team };
}

/** The moment a clip is of. One the match no longer lists is made again from the clip. */
export function momentOf(match: Match, c: Found): Moment {
  return (c.of === undefined ? match.moments : match.own).find((m) => keyOf(c.file, m) === c.key)
    ?? { id: -1, kind: c.kind, kinds: c.kinds, multikills: [], title: c.title, note: c.note, team: c.team, size: c.size, from: c.from, to: c.to, ...(c.foundFrom !== undefined && { foundFrom: c.foundFrom }), ...(c.foundTo !== undefined && { foundTo: c.foundTo }), ...(c.of !== undefined && { of: c.of }), ...(c.known !== undefined && { known: c.known }), people: c.people.map((p) => p.slot) };
}
/** The same clip with another start and end; without them, as it was found. */
function timed<T extends Found>(f: T, start?: Start, end?: number): T {
  const first = foundStart(f), last = foundEnd(f), firstAt = f.foundAt ?? f.at;
  const from = start?.from ?? first, to = end ?? last;
  if (from === f.from && to === f.to) return f;
  const { foundFrom: _, foundAt: __, foundTo: ___, ...rest } = f;
  return { ...rest, from, to, at: start?.at ?? firstAt, seconds: (f.seconds * (to - from)) / (f.to - f.from), ...(from !== first && { foundFrom: first, foundAt: firstAt }), ...(to !== last && { foundTo: last }) } as T;
}

/** Slides with one clip in the place of another, or several after each other. What was written stays on the first. */
const reslide = (all: Presentation[], key: string, by: string[]) =>
  all.map((p) => (p.slides.some((s) => s.clip === key) ? { ...p, slides: p.slides.flatMap((s) => (s.clip !== key ? [s] : by.map((clip, i): Slide => (i ? { id: newId(), clip, title: "", notes: "" } : { ...s, clip })))) } : p));

/** In the order they were played: the oldest game first, by match ID, and each from its start. Games without an ID come last. */
export const inOrder = <T extends Found>(list: T[]): T[] => {
  const id = (f: Found) => f.match ?? Number.MAX_SAFE_INTEGER;
  return [...list].sort((a, b) => id(a) - id(b) || (a.file === b.file ? a.from - b.from : a.file < b.file ? -1 : 1));
};

/** Writes one file at a time, and only the newest of what came in meanwhile. */
function saver(failed: (e: unknown) => void) {
  let next: (() => string) | null = null;
  let busy = false;
  let done = Promise.resolve();
  const write = async () => {
    while (next) {
      const now: () => string = next;
      next = null;
      await saveKept("clips", now()).catch(failed);
    }
    busy = false;
  };
  return {
    save(json: () => string) {
      next = json;
      if (busy) return;
      busy = true;
      done = write();
    },
    settled: () => done,
  };
}

class Clips {
  data = empty();
  ready = false;
  /** Shown until it is put right. While what was saved can't be read, nothing is written over it. */
  error = "";
  /** What was just removed, to bring back. */
  removed: { text: string; before: Data; also?: () => void } | null = null;
  place: Place = { on: "saved" };
  /** The presentation clips are being picked for. */
  picking: string | null = null;
  /** The one on screen, and the slide it opens on. */
  presenting: { id: string; at: number } | null = null;
  /** Clips played one after another without a presentation, as one that is never saved. Its id is QUEUE. */
  queue: Presentation | null = null;

  private readable = false;
  private loading: Promise<void> | null = null;
  private listeners = new Set<() => void>();
  private version = 0;
  private writer = saver((e) => this.fail(e));

  load() {
    return (this.loading ??= this.read());
  }
  private async read() {
    try {
      const json = await loadKept("clips");
      if (json) this.data = { ...empty(), ...(JSON.parse(json) as Data) };
      this.readable = true;
    } catch (e) {
      this.error = `Your saved clips couldn't be read, so changes won't be saved. ${String(e)}`;
    }
    this.ready = true;
    this.changed();
  }
  /** Once everything changed so far is on disk. */
  settled = () => this.writer.settled();
  private fail(e: unknown) {
    this.error = `Your last change isn't saved. ${String(e)}`;
    this.changed();
  }

  // The games they are from

  /** After a game is read again its moments can start and end elsewhere: its clips go to the one that is now there. */
  follow(file: string, match: Match) {
    const list = match.moments.map((m) => foundOf(match, file, m));
    const now = new Set(list.map((f) => f.key));
    const moved = new Map<string, string>();
    const next = { ...this.data.clips };
    const nearest = (c: Pick<Found, "kind" | "from" | "to">, free: (key: string) => boolean) => {
      const shared = (f: Found) => Math.min(f.to, c.to) - Math.max(f.from, c.from);
      return list.filter((f) => f.kinds.includes(c.kind) && shared(f) > 0 && free(f.key)).sort((a, b) => shared(b) - shared(a))[0];
    };
    for (const c of Object.values(this.data.clips)) {
      // A player's own are where the kill or the death is, and have nothing else to go to.
      if (c.file !== file || c.of !== undefined || now.has(c.key)) continue;
      const best = nearest(c, (key) => !next[key]);
      if (!best) continue;
      delete next[c.key];
      next[best.key] = { ...c, ...best, ...(this.data.people[c.key] && { people: c.people }) };
      moved.set(c.key, best.key);
    }
    // Those whose times were changed and that weren't saved move too.
    const ends = { ...this.data.ends }, starts = { ...this.data.starts };
    for (const key of new Set([...Object.keys(ends), ...Object.keys(starts)])) {
      const end = ends[key], start = starts[key];
      const [of, kind, from, to, , own] = key.split("|");
      if (of !== file || own || now.has(key)) continue;
      const target = moved.get(key) ?? (next[key] ? undefined : nearest({ kind: kind as Kind, from: Number(from), to: Number(to) }, (k) => !ends[k] && !starts[k])?.key);
      if (!target) continue;
      delete ends[key];
      delete starts[key];
      const there = list.find((f) => f.key === target)!;
      if (end !== undefined && end > there.to) ends[target] = end;
      if (start && start.from < there.from) starts[target] = start;
      moved.set(key, target);
    }
    const people = { ...this.data.people };
    for (const [was, key] of moved) {
      if (!people[was]) continue;
      people[key] = people[was];
      delete people[was];
    }
    // One that was discarded stays so.
    const discarded = { ...this.data.discarded };
    let again = false;
    for (const [key, c] of Object.entries(this.data.discarded)) {
      if (c.file !== file || c.of !== undefined || c.kind === MADE || now.has(key)) continue;
      const best = nearest(c, (k) => !discarded[k] && !next[k]);
      if (!best) continue;
      delete discarded[key];
      discarded[best.key] = { ...c, ...best };
      again = true;
    }
    if (!moved.size && !again) return;
    this.set({ clips: next, ends, starts, people, discarded, presentations: this.data.presentations.map((p) => ({ ...p, slides: p.slides.map((s) => (s.clip && moved.has(s.clip) ? { ...s, clip: moved.get(s.clip)! } : s)) })) });
  }
  /** Puts the clips made on the map among a game's moments, as nothing in the replay finds them. */
  addMade(file: string, match: Match) {
    // Discarded ones too, or they couldn't be brought back.
    for (const c of [...Object.values(this.data.clips), ...Object.values(this.data.discarded)])
      if (c.file === file && c.kind === MADE) match.moments.push({ ...momentOf(match, c), id: nextId(match) });
    match.moments.sort((a, b) => a.from - b.from);
  }
  /** Gives a game's moments, as they were found, the times and the people they were given since. */
  extend(file: string, match: Match) {
    const put = (list: Moment[]) => list.map((m) => {
      const key = keyOf(file, m);
      const end = this.data.ends[key] ?? m.to, from = this.data.starts[key]?.from ?? m.from, people = this.data.people[key];
      const of = people && m.kind !== MADE ? { ...m, people, known: knownBy(m) } : m;
      return { ...of, from, to: end, ...(from !== m.from && { foundFrom: m.from }), ...(end !== m.to && { foundTo: m.to }) };
    });
    match.moments = put(match.moments).sort((a, b) => a.from - b.from);
    match.own = put(match.own);
  }
  /** Keeps where a moment starts and ends now. */
  setTimes(match: Match, file: string, m: Moment) {
    const key = keyOf(file, m);
    const { [key]: _, ...ends } = this.data.ends;
    const { [key]: __, ...starts } = this.data.starts;
    if (m.to !== foundEnd(m)) ends[key] = m.to;
    if (m.from !== foundStart(m)) starts[key] = { from: m.from, at: clock(match, m.from) };
    this.set({ ends, starts });
  }
  /** Keeps a moment as a clip with the people it has now. */
  setPeople(f: Found) {
    const { [f.key]: _, ...discarded } = this.data.discarded;
    const c = this.data.clips[f.key] ?? { name: "", tags: [], folders: [], ...timed(f) };
    this.set({
      clips: { ...this.data.clips, [f.key]: { ...c, people: f.people, ...(f.known !== undefined && { known: f.known }) } },
      discarded,
      ...(f.kind !== MADE && { people: { ...this.data.people, [f.key]: f.people.map((p) => p.slot) } }),
    });
  }
  /** One as it was found, with the times and the people it was given. */
  now = <T extends Found>(f: T): T => {
    const people = this.data.people[f.key] && this.data.clips[f.key]?.people;
    return timed(people ? { ...f, people } : f, this.data.starts[f.key], this.data.ends[f.key]);
  };

  /** The newest game first, and each in the order it was played. */
  all(): Clip[] {
    return Object.values(this.data.clips).sort((a, b) => (b.match ?? 0) - (a.match ?? 0) || (a.file === b.file ? a.from - b.from : a.file < b.file ? -1 : 1)).map(this.now);
  }
  find = (key: string): Clip | undefined => {
    const c = this.data.clips[key];
    return c && this.now(c);
  };
  saved = (key: string): Clip | undefined => this.data.clips[key];
  titleOf = (f: Found) => this.data.clips[f.key]?.name || this.say(f, f.title);
  /** A clip's own title or note, with the teams' names in it. */
  say = (f: Found, text: string) => named(text, this.sidesOf(f.file));

  // Names of games and sides

  sideName = (file: string, side: 0 | 1) => this.data.sides[file]?.[side] || TEAMS[side];
  sidesOf = (file: string): Sides => [this.sideName(file, 0), this.sideName(file, 1)];
  logosOf = (file: string): Logos => [this.logo(this.data.sides[file]?.[0]), this.logo(this.data.sides[file]?.[1])];
  logo = (team = "") => this.data.logos[team.toLowerCase()] ?? null;
  setLogo(team: string, url: string) {
    if (team && this.logo(team) !== url) this.set({ logos: { ...this.data.logos, [team.toLowerCase()]: url } });
  }
  private written = new Map<string, Event>();
  /** The tournament as it is written over the video: the round and the game of the series go with its stage. */
  eventOf = (file: string): Event | null => {
    const e = this.data.events[file];
    if (!e) return null;
    const { round, game } = this.factsOf(file);
    const stage = [e.stage, round, game && `Game ${game}`].filter(Boolean).join(", ");
    // The same one until it says something else, as the deck draws again for a new one.
    const was = this.written.get(file);
    if (was?.name === e.name && was.stage === stage) return was;
    const now = { name: e.name, stage };
    this.written.set(file, now);
    return now;
  };
  eventLogo = (file: string) => this.logo(TOURNAMENT + (this.data.events[file]?.name ?? ""));
  /** What the site says. One typed here stays. */
  setEvent(file: string, name: string, stage: string) {
    const was = this.data.events[file];
    if (!was?.typed && (was?.name !== name || was.stage !== stage)) this.set({ events: { ...this.data.events, [file]: { name, stage } } });
  }
  setEventLogo = (name: string, url: string) => this.setLogo(TOURNAMENT + name, url);
  /** A player's name on the site, or in the game when the site has none. */
  nameOf = (p: Person) => this.data.names[p.id] ?? p.name;
  namePlayers(names: Record<string, string>) {
    if (Object.entries(names).some(([id, name]) => this.data.names[id] !== name)) this.set({ names: { ...this.data.names, ...names } });
  }

  // What a game is called. Who played and which game of their series comes first, then the tournament and the round,
  // then the day: "NTMR vs YFP, game 1, Funhaver Tournament, Semi final, 12 Dec".

  factsOf = (file: string): Facts => this.data.games[file] ?? NOTHING;
  playedAt = (file: string) => this.data.games[file]?.at ?? null;
  /** Who played, and which game of their series it was. */
  gameName(file: string) {
    const s = this.data.sides[file];
    const who = s?.[0] || s?.[1] ? `${s[0] || TEAMS[0]} vs ${s[1] || TEAMS[1]}` : /^\d+\.dem$/i.test(file) ? `Match ${file.slice(0, -4)}` : file.replace(/\.dem$/i, "");
    const { game } = this.factsOf(file);
    return game ? `${who}, game ${game}` : who;
  }
  /** The tournament, the qualifier of it and the round. "" when none is known. */
  gameEvent(file: string) {
    const e = this.data.events[file];
    return [e?.name, e?.stage, this.factsOf(file).round].filter(Boolean).join(", ");
  }
  /** The day it was played, with the year when that isn't this one. "" when it isn't known. */
  gameDay(file: string) {
    const at = this.playedAt(file);
    return at === null ? "" : (new Date(at).getFullYear() === new Date().getFullYear() ? dayOf : dayAndYear).format(at);
  }
  /** Where and when it was played. */
  gameWhere = (file: string) => [this.gameEvent(file), this.gameDay(file)].filter(Boolean).join(", ");
  /** All that is known of a game, on one line. */
  gameLabel = (file: string) => [this.gameName(file), this.gameWhere(file)].filter(Boolean).join(", ");
  /** Where a clip is from: its game, and when in it. */
  placeOf = (f: Pick<Found, "file" | "at">) => [`${this.gameName(f.file)} at ${f.at}`, this.gameWhere(f.file)].filter(Boolean).join(", ");
  /** Tournaments and rounds to pick from when typing one. */
  eventNames = () => [...new Set(Object.values(this.data.events).map((e) => e.name))].sort();
  roundNames = () => [...new Set([...ROUNDS, ...Object.values(this.data.games).flatMap((g) => g.round ?? [])])];

  /** What the site or the API says of a game. What was typed stays. */
  learn(file: string, { at, game }: { at?: number | null; game?: number | null }) {
    const was = this.factsOf(file);
    const now: Facts = { ...was, ...(at && !was.at && { at }), ...(game && !was.typed && { game }) };
    if (now.at !== was.at || now.game !== was.game) this.set({ games: { ...this.data.games, [file]: now } });
  }
  /** The other games of a game's series that are known here: the same two teams, started within hours of it. */
  private series(file: string): string[] {
    const pair = (f: string) => {
      const s = this.data.sides[f];
      return s?.[0] && s[1] ? [s[0].toLowerCase(), s[1].toLowerCase()].sort().join("\n") : null;
    };
    const teams = pair(file), at = this.playedAt(file);
    if (!teams || at === null) return [];
    return Object.entries(this.data.games).flatMap(([f, g]) => (f !== file && g.at !== undefined && Math.abs(g.at - at) < SERIES_GAP && pair(f) === teams ? [f] : []));
  }
  /**
   * What was typed of a game. One left empty is the site's to fill in again. The tournament and the round are its
   * whole series', so they are given to the games of it that have none.
   */
  describe(file: string, { event, round, game, at }: { event: string; round: string; game: number | null; at: number | null }) {
    const was = this.factsOf(file);
    const games = { ...this.data.games };
    const { [file]: before, ...events } = this.data.events;
    if (event) events[file] = event === before?.name ? before : { name: event, stage: "", typed: true };
    games[file] = { ...(at !== null && { at }), ...(game !== null && { game, ...((was.typed || game !== was.game) && { typed: true as const }) }), ...(round && { round }) };
    for (const f of this.series(file)) {
      if (event && !events[f]) events[f] = events[file]!;
      if (round && !games[f]?.round && events[f]?.name === events[file]?.name) games[f] = { ...games[f], round };
    }
    this.set({ games, events });
  }
  /** `fill`: only where nothing was typed. */
  nameSides(file: string, [a, b]: [string, string], fill = false) {
    const was = this.data.sides[file] ?? ["", ""];
    const now: [string, string] = fill ? [was[0] || a, was[1] || b] : [a, b];
    if (now[0] !== was[0] || now[1] !== was[1]) this.set({ sides: { ...this.data.sides, [file]: now } });
  }

  // Changing. Data is replaced, never changed in place, so what it was before can be brought back.

  /** `removed`: what to say was done, with an Undo. `also`: what else that has to put back. */
  private set(to: Partial<Data>, removed = "", also?: () => void) {
    this.removed = removed ? { text: removed, before: this.data, ...(also && { also }) } : null;
    this.data = { ...this.data, ...to };
    this.store();
  }
  private store() {
    if (this.readable) {
      this.error = "";
      this.writer.save(() => JSON.stringify(this.data));
    }
    this.changed();
  }
  bringBack() {
    if (!this.removed) return;
    const { before, also } = this.removed;
    this.data = before;
    this.removed = null;
    also?.();
    this.store();
  }
  forgetRemoved() {
    this.removed = null;
    this.changed();
  }

  keep(f: Found) {
    this.change([f], () => ({}));
  }
  /** Keeps one that was just cut or extended. Not one that was discarded, which would bring it back. */
  keepChanged(f: Found) {
    if (!this.saved(f.key) && !this.isDiscarded(f.key)) this.keep(f);
  }
  /** Saves one clip in the place of others. It gets every tag and folder they had, and their slides become one slide of it. They go out of every list, as discarded ones do, and can be brought back like those. `undo`: puts the workspace's list back. */
  merge(made: Found, gone: Found[], undo: () => void) {
    const parts = gone.filter((f) => f.key !== made.key);
    const out = new Set(parts.map((f) => f.key));
    const before = this.data.clips[made.key];
    const had = [before, ...parts.map((f) => this.data.clips[f.key])].filter((c) => c !== undefined);
    const every = (of: (c: Clip) => string[]) => [...new Set(had.flatMap(of))];
    const next = Object.fromEntries(Object.entries(this.data.clips).filter(([k]) => !out.has(k)));
    // One that was there before isn't only what was merged into it, so it isn't taken apart into that.
    const from = before ? before.parts : parts.map((f) => f.key);
    next[made.key] = { ...timed(made), name: before?.name ?? "", tags: every((c) => c.tags), folders: every((c) => c.folders), ...(from && { parts: from }) };
    const { [made.key]: _, ...discarded } = this.data.discarded;
    for (const f of parts) discarded[f.key] = this.data.clips[f.key] ?? { name: "", tags: [], folders: [], ...timed(f) };
    const presentations = this.data.presentations.map((p) => {
      const theirs = p.slides.filter((s) => s.clip !== null && out.has(s.clip));
      if (!theirs.length) return p;
      // Its own slide if it has one, or else the first of theirs, with what was written on the others.
      const one = p.slides.find((s) => s.clip === made.key) ?? theirs[0]!;
      const notes = [...new Set([one, ...theirs].map((s) => s.notes).filter(Boolean))].join("\n\n");
      return { ...p, slides: p.slides.filter((s) => s === one || !theirs.includes(s)).map((s) => (s === one ? { ...s, clip: made.key, notes } : s)) };
    });
    this.set({ clips: next, discarded, presentations }, "Merged into one clip", undo);
  }
  /** Those a clip was merged from, whether they were discarded with that or not. `there`: all of its game's moments. */
  partsOf(key: string, there: Found[]): Found[] {
    const c = this.data.clips[key];
    if (!c || c.kind !== MADE) return [];
    const { parts } = c;
    if (parts) return there.filter((f) => parts.includes(f.key));
    // Merged before that was kept: its title and note say what of.
    if (!c.title.includes(" + ")) return [];
    const said = `${c.title}, ${c.note ?? ""}`;
    const called = (f: Found) => (this.data.clips[f.key] ?? this.data.discarded[f.key])?.name || f.title;
    const all = there.filter((f) => f.key !== key && f.of === undefined && f.from >= c.from && this.now(f).to <= this.now(c).to && said.includes(called(f)));
    return all.length > 1 ? all : [];
  }
  /** Takes a merged clip apart: those it was made of are back in its place, as they were. */
  unmerge(key: string, parts: Found[], undo: () => void) {
    const { [key]: _, ...next } = this.data.clips;
    const discarded = { ...this.data.discarded };
    const slid = this.data.presentations.some((p) => p.slides.some((s) => s.clip === key));
    for (const f of parts) {
      const c = discarded[f.key] ?? next[f.key] ?? { name: "", tags: [], folders: [], ...timed(f) };
      delete discarded[f.key];
      if (slid || c.kind === MADE || c.name || c.tags.length || c.folders.length) next[c.key] = c;
    }
    this.set({ clips: next, discarded, presentations: reslide(this.data.presentations, key, parts.map((c) => c.key)) }, `Merge undone, back to ${parts.length} clips`, undo);
  }
  /** Saves the clips one was split into in its place, each with its tags, folders and slide. It goes out of every list, as a discarded one does. */
  split(whole: Found, into: Found[], undo: () => void) {
    const was = this.data.clips[whole.key] ?? { name: "", tags: [], folders: [], ...timed(whole) };
    const { [whole.key]: _, ...next } = this.data.clips;
    for (const f of into) next[f.key] = { ...timed(f), name: "", tags: was.tags, folders: was.folders };
    this.set({ clips: next, discarded: { ...this.data.discarded, [whole.key]: was }, presentations: reslide(this.data.presentations, whole.key, into.map((f) => f.key)) }, `Split into ${into.length} clips`, undo);
  }
  /** Every tag in use but these. */
  tagsBut = (tags: string[]) => [...new Set(Object.values(this.data.clips).flatMap((c) => c.tags))].filter((t) => !tags.includes(t)).sort((a, b) => a.localeCompare(b));
  /** Changes clips, saving those that weren't yet. */
  change(list: Found[], to: (c: Clip) => Partial<Clip>, removed = "") {
    const next = { ...this.data.clips };
    const discarded = { ...this.data.discarded };
    for (const f of list) {
      delete discarded[f.key];
      const c = next[f.key] ?? { name: "", tags: [], folders: [], ...timed(f) };
      next[f.key] = { ...c, ...to(c) };
    }
    this.set({ clips: next, discarded }, removed);
  }
  /** Out of every folder and presentation too. */
  unsave(keys: string[]) {
    const gone = new Set(keys);
    this.set({
      clips: Object.fromEntries(Object.entries(this.data.clips).filter(([k]) => !gone.has(k))),
      presentations: this.data.presentations.map((p) => ({ ...p, slides: p.slides.filter((s) => s.clip === null || !gone.has(s.clip)) })),
    }, keys.length === 1 ? "Clip deleted" : `${keys.length} clips deleted`);
  }
  isDiscarded = (key: string) => !!this.data.discarded[key];
  /** Out of the workspace's lists, and of the Clips screen, folders and presentations. Its cuts and recordings stay. */
  discard(list: Found[]) {
    const gone = new Set(list.map((f) => f.key));
    const discarded = { ...this.data.discarded };
    for (const f of list) discarded[f.key] = this.data.clips[f.key] ?? { name: "", tags: [], folders: [], ...timed(f) };
    this.set({
      clips: Object.fromEntries(Object.entries(this.data.clips).filter(([k]) => !gone.has(k))),
      presentations: this.data.presentations.map((p) => ({ ...p, slides: p.slides.filter((s) => s.clip === null || !gone.has(s.clip)) })),
      discarded,
    }, list.length === 1 ? `Deleted ${this.titleOf(list[0]!)}` : `${list.length} clips deleted`);
  }
  /** Back in the lists. One made on the map is only there as a clip, so that is saved again. */
  restore(key: string) {
    const { [key]: c, ...discarded } = this.data.discarded;
    if (c) this.set({ discarded, ...((c.kind === MADE || c.name || c.tags.length || c.folders.length) && { clips: { ...this.data.clips, [key]: c } }) });
  }
  inFolder(list: Found[], folder: string, on: boolean) {
    this.change(list, (c) => ({ folders: on ? [...new Set([...c.folders, folder])] : c.folders.filter((x) => x !== folder) }), on ? "" : "Taken out of the folder");
  }

  addSection(name: string) {
    this.set({ sections: [...this.data.sections, { id: newId(), name }] });
  }
  renameSection(id: string, name: string) {
    this.set({ sections: this.data.sections.map((s) => (s.id === id ? { ...s, name } : s)) });
  }
  /** Its folders stay, in no section. */
  removeSection(id: string) {
    this.set({ sections: this.data.sections.filter((s) => s.id !== id), folders: this.data.folders.map((f) => (f.section === id ? { ...f, section: null } : f)) }, "Section removed, its folders kept");
  }
  addFolder(name: string, section: string | null = null) {
    const id = newId();
    this.set({ folders: [...this.data.folders, { id, name, section }] });
    return id;
  }
  changeFolder(id: string, to: Partial<Folder>) {
    this.set({ folders: this.data.folders.map((f) => (f.id === id ? { ...f, ...to } : f)) });
  }
  /** Its clips stay saved. */
  removeFolder(id: string) {
    this.place = { on: "saved" };
    this.set({
      folders: this.data.folders.filter((f) => f.id !== id),
      clips: Object.fromEntries(Object.entries(this.data.clips).map(([k, c]) => [k, c.folders.includes(id) ? { ...c, folders: c.folders.filter((x) => x !== id) } : c])),
    }, "Folder removed, its clips kept");
  }

  presentation = (id: string) => id === QUEUE ? this.queue ?? undefined : this.data.presentations.find((p) => p.id === id);
  addPresentation(name: string) {
    const id = newId();
    this.set({ presentations: [...this.data.presentations, { id, name, slides: [] }] });
    return id;
  }
  changePresentation(id: string, to: (p: Presentation) => Partial<Presentation>, removed = "") {
    this.set({ presentations: this.data.presentations.map((p) => (p.id === id ? { ...p, ...to(p) } : p)) }, removed);
  }
  removePresentation(id: string) {
    this.place = { on: "saved" };
    if (this.picking === id) this.picking = null;
    this.set({ presentations: this.data.presentations.filter((p) => p.id !== id) }, "Presentation removed, its clips kept");
  }
  /** Adds the clips that aren't in it yet, at the end. */
  present(list: Found[], id: string) {
    this.change(list, () => ({}));
    this.changePresentation(id, (p) => {
      const has = new Set(p.slides.map((s) => s.clip));
      return { slides: [...p.slides, ...list.filter((f) => !has.has(f.key)).map((f) => ({ id: newId(), clip: f.key, title: "", notes: "" }))] };
    });
  }
  /** Puts a text slide after another, or at the end. */
  addText(id: string, after: string | null) {
    const slide: Slide = { id: newId(), clip: null, title: "", notes: "" };
    this.changePresentation(id, (p) => {
      const i = p.slides.findIndex((s) => s.id === after);
      return { slides: i < 0 ? [...p.slides, slide] : [...p.slides.slice(0, i + 1), slide, ...p.slides.slice(i + 1)] };
    });
    return slide.id;
  }
  /** The pages of a game's scoreboard that a presentation doesn't have in its video. */
  boardLacks = (p: Presentation, file: string) => PAGES.filter((page) => !p.slides.some((s) => s.board === file && s.page === page && !s.out));
  /** Puts a game's final scoreboard after the last of its clips: the teams' stats, fading into the players. A page that is there stays, and one that was taken out of the video is back where it was. Says which slide to show. */
  addBoard(id: string, file: string) {
    let first = "";
    this.changePresentation(id, (p) => {
      let slides = p.slides;
      for (const page of this.boardLacks(p, file)) {
        const was = slides.find((s) => s.board === file && s.page === page);
        const slide: Slide = was ?? { id: newId(), clip: null, board: file, title: "", notes: "", ...(page ? { page } : { join: { kind: "fade", seconds: 1 } }) };
        first ||= slide.id;
        if (was) {
          slides = slides.map((s) => {
            if (s !== was) return s;
            const { out: _, ...rest } = s;
            return rest;
          });
          continue;
        }
        const last = slides.findLastIndex((s) => (s.clip !== null && this.find(s.clip)?.file === file) || (!page && s.board === file));
        const at = last < 0 ? slides.length : last + 1;
        slides = [...slides.slice(0, at), slide, ...slides.slice(at)];
      }
      return { slides };
    });
    return first;
  }
  /** The game a slide is from: its clip's, or its scoreboard's. */
  fileOf = (s: Slide) => s.board ?? (s.clip ? this.find(s.clip)?.file : undefined);
  /** `to`: the place among the slides as they are now that it goes in front of. */
  moveSlide(id: string, slide: string, to: number) {
    this.changePresentation(id, (p) => {
      const from = p.slides.findIndex((s) => s.id === slide);
      if (from < 0) return {};
      const rest = p.slides.filter((s) => s.id !== slide);
      rest.splice(to > from ? to - 1 : to, 0, p.slides[from]!);
      return { slides: rest };
    });
  }

  // What is on screen

  go(place: Place) {
    this.place = place;
    this.changed();
  }
  pickFor(id: string | null) {
    this.picking = id;
    this.changed();
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  snapshot = () => this.version;
  changed() {
    this.version++;
    for (const f of this.listeners) f();
  }
}

export const clips = new Clips();
export function useClips() {
  return useSyncExternalStore(clips.subscribe, clips.snapshot);
}
