import { useSyncExternalStore } from "react";
import { loadKept, loadParsed, saveKept, type Replay } from "../app/backend";
import { addTails } from "../app/tails";
import { clips, foundOf, type Found, type Person } from "../clips/store";
import { addEnding } from "../replay/ending";
import { addOpening } from "../replay/opening";
import { ownMoments } from "../replay/own";
import { VERSION } from "../replay/version";
import type { Match } from "../workspace/match";

// Every moment of every game that was read, to look through. It is separate from the clips (clips/store.ts): nothing
// in here was chosen by the user, and all of it can be found again from the games. It is kept so that listing them
// doesn't mean opening each game.

/** Raise it when replay/own.ts, replay/opening.ts, replay/ending.ts, replay/tail.ts or what is kept here changes: the games are then gone through again. */
const LIST = 4;

interface Game {
  /** Which file, read by which version. */
  stamp: string;
  match: number | null;
  players: Person[];
  /** The match's moments, and each player's own. */
  list: (Omit<Found, "file" | "match" | "people"> & { people: number[] })[];
}
interface Kept {
  list: typeof LIST;
  games: Record<string, Game>;
}

/** One whose replay is gone is known by the versions alone. */
const stampOf = (r?: Replay) => `${r?.size ?? 0} ${r?.modified ?? 0} ${VERSION}`;

function gameOf(match: Match, file: string, stamp: string): Game {
  const people = new Map<number, Person>();
  const list = new Map<string, Game["list"][number]>();
  for (const m of [...match.moments, ...match.own]) {
    const { file: _, match: __, people: all, ...rest } = foundOf(match, file, m);
    for (const p of all) people.set(p.slot, p);
    // Two kills of one player on the same tick are the same stretch of the game, so they are one here.
    const same = list.get(rest.key);
    if (same) same.note = [same.note, rest.title].filter(Boolean).join(", ");
    else list.set(rest.key, { ...rest, people: all.map((p) => p.slot) });
  }
  return { stamp, match: match.id, players: [...people.values()], list: [...list.values()] };
}
function foundIn(file: string, g: Game): Found[] {
  const people = new Map(g.players.map((p) => [p.slot, p]));
  return g.list.map((f) => ({ ...f, file, match: g.match, people: f.people.map((slot) => people.get(slot)!) }));
}

class Index {
  ready = false;
  /** Games being gone through now. */
  finding = false;

  private games = new Map<string, Game>();
  private lists = new Map<string, Found[]>();
  private loading: Promise<void> | null = null;
  private writing = Promise.resolve();
  private listeners = new Set<() => void>();
  private version = 0;

  private load() {
    return (this.loading ??= this.read());
  }
  private async read() {
    try {
      const kept = JSON.parse((await loadKept("found")) ?? "{}") as Partial<Kept>;
      if (kept.list === LIST) for (const [file, g] of Object.entries(kept.games ?? {})) this.put(file, g);
    } catch {
      // Found again from the games.
    }
    this.ready = true;
    this.changed();
  }
  private put(file: string, g: Game) {
    this.games.set(file, g);
    this.lists.set(file, foundIn(file, g));
  }
  private knows = (file: string, r?: Replay) => {
    const stamp = this.games.get(file)?.stamp;
    return r ? stamp === stampOf(r) : !!stamp?.endsWith(` ${VERSION}`);
  };
  private save() {
    // Not kept is no matter: it is found again next time.
    this.writing = this.writing.then(() => saveKept("found", JSON.stringify({ list: LIST, games: Object.fromEntries(this.games) } satisfies Kept))).catch(() => undefined);
  }

  /** Lists a game that was just opened. Its moments have to be as they were found: none extended, and none made by hand. */
  async learn(file: string, r: Replay | undefined, match: Match) {
    // Made before anything is waited for, as the match is changed after.
    const game = gameOf(match, file, stampOf(r));
    await this.load();
    // Which moments have a tail can change with what was done with them (app/tails.ts).
    const keys = (g?: Game) => g?.list.map((f) => f.key).join();
    if (this.knows(file, r) && keys(this.games.get(file)) === keys(game)) return;
    this.put(file, game);
    this.save();
    this.changed();
  }

  /** Lists the games read before that aren't listed yet, one at a time. */
  async find(replays: Replay[], gone: string[]) {
    if (this.finding) return;
    this.finding = true;
    await this.load();
    const all: [string, Replay | undefined][] = [...replays.filter((r) => r.parsed).map((r): [string, Replay] => [r.file, r]), ...gone.map((file): [string, undefined] => [file, undefined])];
    let some = false;
    for (const [file, r] of all) {
      if (this.knows(file, r)) continue;
      const match = await loadParsed(file).catch(() => null);
      if (!match) continue;
      match.own = ownMoments(match);
      addOpening(match);
      addEnding(match);
      await addTails(match, file);
      this.put(file, gameOf(match, file, stampOf(r)));
      some = true;
      this.changed();
    }
    if (some) this.save();
    this.finding = false;
    this.changed();
  }

  /** The newest game first, and each in the order it was played. */
  all(): Found[] {
    return [...this.lists.values()].sort((a, b) => (b[0]?.match ?? 0) - (a[0]?.match ?? 0)).flatMap((list) => list.map(clips.now).sort((a, b) => a.from - b.from));
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  snapshot = () => this.version;
  private changed() {
    this.version++;
    for (const f of this.listeners) f();
  }
}

export const index = new Index();
export function useIndex() {
  return useSyncExternalStore(index.subscribe, index.snapshot);
}
