import { useSyncExternalStore } from "react";
import type { Answer, Ask } from "../replay/worker";
import { clips, keyOf, momentOf, type Found } from "../clips/store";
import { index } from "../library/index";
import { addEnding } from "../replay/ending";
import { addOpening } from "../replay/opening";
import { ownMoments } from "../replay/own";
import { Deck } from "../workspace/deck";
import type { Match } from "../workspace/match";
import { Work } from "../workspace/work";
import { addTails } from "./tails";
import { assets, cancelDownload, downloadReplay, gamesWithoutReplay, listReplays, loadParsed, loadWork, matchStarted, replayUrl, saveParsed, type Downloaded, type Replay } from "./backend";
import { gameOfSeries, playedIn, whoPlayed } from "./site";
import { shrunk } from "./picture";
import { saveNow, saveSoon } from "./saver";

// The replays, and the one job at a time that brings a game in: download, read, save, open. It lives outside the
// screens, so a download carries on while a match is being looked at.

export interface Job {
  /** The match being fetched, or the file being read. */
  name: string;
  step: "finding" | "downloading" | "reading" | "opening";
  done: number;
  total: number | null;
}
export interface Open {
  file: string;
  match: Match;
  /** Null when the replay has no moments to show. */
  deck: Deck | null;
}

/** Matches kept open at once. An older one is opened again from what was saved of it. */
const OPEN = 3;
/** How old the site's names for the open match can get, in ms. */
const ASK_AGAIN = 60_000;

export const errorText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : String(e));

class Library {
  replays: Replay[] | null = null;
  job: Job | null = null;
  /** How the last job went. `file`: one that is ready but wasn't put in front of whatever was on screen. */
  note: { text: string; bad: boolean; file?: string } | null = null;
  open: Open | null = null;
  screen: "games" | "library" | "clips" | "present" | "film" | "workspace" = "games";
  /** The game of the clip on the clips screen: its notes can be typed in there, so it isn't let go. */
  looking: Open | null = null;
  /** Games that were read but whose replay is gone. */
  gone: string[] = [];

  /** The latest last. */
  private opened = new Map<string, Open>();
  private stop: (() => void) | null = null;
  private listeners = new Set<() => void>();
  private version = 0;

  has(file: string) {
    return this.replays?.find((r) => r.file.toLowerCase() === file.toLowerCase());
  }

  show(screen: Library["screen"]) {
    this.screen = screen;
    this.changed();
  }

  async refresh() {
    try {
      [this.replays, this.gone] = await Promise.all([listReplays(), gamesWithoutReplay()]);
    } catch (e) {
      this.replays ??= [];
      this.note = { text: errorText(e), bad: true };
    }
    this.changed();
  }

  /** Downloads a match's replay, then reads and opens it. One already in the folder is only opened. */
  async get(matchId: number) {
    if (this.job) return;
    await this.refresh();
    const there = this.has(`${matchId}.dem`);
    if (there) return this.read(there.file);
    await this.run({ name: String(matchId), step: "finding", done: 0, total: null }, async () => {
      this.stop = () => void cancelDownload();
      const got = await downloadReplay(matchId, (done, total) => this.update({ step: "downloading", done, total }));
      await this.refresh();
      await this.bring(got.file, got);
    });
  }

  /** Opens a replay from the folder, reading it first if that hasn't been done. */
  async read(file: string) {
    if (this.job) return;
    await this.run({ name: file, step: "opening", done: 0, total: null }, () => this.bring(file, null));
  }

  /** Opens a clip in the workspace. */
  async openClip(c: Found) {
    if (this.job) return;
    await this.run({ name: clips.gameName(c.file), step: "opening", done: 0, total: null }, async () => {
      const open = await this.game(c.file);
      const m = momentOf(open.match, c);
      open.deck ??= new Deck(open.match, await this.workOn(c.file, open.match, []), m);
      open.deck.open(m);
      this.open = open;
      this.screen = "workspace";
    });
  }

  /** Whether a game opens at once, without reading its replay. */
  ready = (file: string) => this.has(file)?.parsed ?? this.gone.includes(file);

  /** Reads games, downloading those that aren't here, without opening them. */
  async fetch(files: string[]) {
    await this.run({ name: files[0]!, step: "finding", done: 0, total: null }, async () => {
      for (const file of files) {
        if (this.ready(file)) continue;
        const id = /^(\d+)\.dem$/i.exec(file)?.[1];
        if (!this.has(file)) {
          if (!id) throw new Error(`${file} isn't in your replays folder any more, and it has no match ID to download it by.`);
          this.stop = () => void cancelDownload();
          this.update({ name: id, step: "finding", done: 0, total: null });
          await downloadReplay(Number(id), (done, total) => this.update({ step: "downloading", done, total }));
          await this.refresh();
        }
        await this.game(file, (to) => this.update(to));
      }
    });
  }

  /** Reads games from the folder without opening them. One that can't be read doesn't keep the others from it; Stop does. */
  async readAll(files: string[]) {
    await this.run({ name: files[0]!, step: "opening", done: 0, total: null }, async () => {
      const failed: string[] = [];
      for (const file of files) {
        if (this.ready(file)) continue;
        this.stopped = false;
        await this.game(file, (to) => this.update(to)).catch((e: unknown) => {
          if (this.stopped) throw e;
          failed.push(errorText(e));
        });
      }
      if (failed.length) throw new Error(failed.length === 1 ? failed[0] : `${failed.length} games couldn't be read. The first: ${failed[0]}`);
    });
  }

  /** Matches the site has said the teams of, or that it has none, and when. */
  private asked = new Map<number, number>();
  private naming = false;
  /**
   * Names the sides of team games in the folder and the tournament they were in, gets their logos, and says when each
   * game was played and which game of its series it was, where nobody has. Not signed in or no connection: tried again
   * when the folder is next looked at.
   */
  async nameTeams() {
    if (this.naming) return;
    this.naming = true;
    try {
      // Before it is loaded, a name would be lost.
      await clips.load();
      let site = true;
      for (const { file } of this.replays ?? []) {
        const sides = clips.data.sides[file];
        // The open one's players may have been given other names since.
        if (file !== this.open?.file && sides?.[0] && sides[1] && clips.logosOf(file).every(Boolean) && clips.eventLogo(file) && clips.playedAt(file) !== null) continue;
        // Without the site the rest are still dated.
        site = await this.nameGame(file, site).then(() => site, () => false);
      }
    } catch {
      // The files' own names do until then.
    } finally {
      this.naming = false;
    }
  }
  /** Matches deadlock-api was asked the day of. */
  private dated = new Set<number>();
  /**
   * Asks the site who played a game and when, once each time the app runs. The open one again after a while, for a
   * name changed there. `site`: false to only ask deadlock-api for the day, which needs no sign-in.
   */
  private async nameGame(file: string, site = true) {
    const id = Number(/^(\d+)(?:_\w+)?\.dem$/i.exec(file)?.[1]);
    const last = this.asked.get(id);
    if (!id || (last !== undefined && (file !== this.open?.file || Date.now() - last < ASK_AGAIN))) return;
    let failed: unknown;
    const who = site ? await whoPlayed(id).catch((e: unknown) => void (failed = e ?? "The site didn't answer.")) : undefined;
    // The site has private lobbies too. deadlock-api has the rest, and is asked once.
    if (clips.playedAt(file) === null) {
      let at = who?.started_at ? Date.parse(who.started_at) : null;
      if (!at && !this.dated.has(id)) {
        at = await matchStarted(id).catch(() => null);
        this.dated.add(id);
      }
      clips.learn(file, { at });
    }
    if (failed) throw failed;
    if (!who) return;
    const { teams, names } = who;
    const [a, b] = teams;
    clips.namePlayers(names);
    if (a || b) clips.nameSides(file, [a?.name ?? "", b?.name ?? ""], true);
    for (const t of teams) {
      // One picked by hand stays, and one that can't be read is done without.
      if (t?.image && !clips.logo(t.name)) await shrunk(t.image).then((url) => clips.setLogo(t.name, url), () => undefined);
    }
    // After the teams, which are shown even when these fail.
    clips.learn(file, { game: await gameOfSeries(id, who.ids).catch(() => null) });
    const event = await playedIn(id);
    if (event) {
      clips.setEvent(file, event.name, event.stage);
      if (event.image) await shrunk(event.image).then((url) => clips.setEventLogo(event.name, url), () => undefined);
    }
    this.asked.set(id, Date.now());
  }

  private names = new Map<string, Promise<void>>();
  /** Once the site has said who played a game that was opened, or can't be asked. */
  named = (file: string) => this.names.get(file) ?? Promise.resolve();

  /** The user stopped the job. */
  private stopped = false;
  cancel() {
    this.stopped = true;
    this.stop?.();
  }

  private async run(job: Job, work: () => Promise<void>) {
    if (this.job) return;
    this.job = job;
    this.note = null;
    this.changed();
    try {
      await work();
    } catch (e) {
      this.note = { text: errorText(e), bad: true };
    }
    this.job = null;
    this.stop = null;
    this.changed();
  }

  private async bring(file: string, got: Downloaded | null) {
    const times = got ? [`Downloaded ${megabytes(got.sent)} in ${got.seconds.toFixed(1)}s.`] : [];
    const open = await this.game(file, (to) => this.update(to), times);
    const text = times.join(" ");
    if (this.screen === "games") {
      this.open = open;
      this.screen = "workspace";
      if (text) this.note = { text: `${file}: ${text}`, bad: false };
    } else this.note = { text: `${file} is ready. ${text}`, bad: false, file };
  }

  /** Games being opened, so asking twice opens one. */
  private coming = new Map<string, Promise<Open>>();
  /**
   * A game: one still open, or what was saved of it, or read from its replay when `told` is given, which hears how far
   * that is. `times` is given what to say of it.
   */
  async game(file: string, told?: (to: Partial<Job>) => void, times: string[] = []): Promise<Open> {
    const stamp = this.has(file);
    // The file can have been replaced since it was opened.
    const key = `${file} ${stamp?.size} ${stamp?.modified}`;
    let open = this.opened.get(key);
    if (!open) {
      const made = this.coming.get(key) ?? this.make(file, stamp, told, times);
      this.coming.set(key, made);
      try {
        open = await made;
      } finally {
        this.coming.delete(key);
      }
    }
    this.opened.delete(key);
    this.opened.set(key, open);
    // Not waited for. Without an answer, the names from before or from the game do.
    this.names.set(file, this.nameGame(file).catch(() => undefined));
    for (const [k, o] of this.opened) {
      if (this.opened.size <= OPEN) break;
      if (o !== this.open && o !== this.looking && o !== open) this.opened.delete(k);
    }
    return open;
  }
  private async make(file: string, stamp: Replay | undefined, told: ((to: Partial<Job>) => void) | undefined, times: string[]): Promise<Open> {
    if (told) this.stop = null;
    told?.({ name: file, step: "opening", done: 0, total: null });
    let match = await loadParsed(file).catch(() => null);
    if (!match) {
      if (!told) throw new Error("This game has to be read from its replay first.");
      const started = performance.now();
      const json = await this.parse(file, stamp?.size ?? 0);
      times.push(`Read in ${((performance.now() - started) / 1000).toFixed(1)}s.`);
      match = JSON.parse(json) as Match;
      await saveParsed(file, json).catch((e: unknown) => times.push(errorText(e)));
      await this.refresh();
    }
    await clips.load();
    match.own = ownMoments(match);
    addOpening(match);
    addEnding(match);
    // What was just cut or noted counts there.
    await saveNow(this.unsaved);
    await addTails(match, file);
    void index.learn(file, this.has(file), match);
    clips.follow(file, match);
    clips.addMade(file, match);
    clips.extend(file, match);
    // Fetched ahead, so a purchase or a switch of player shows its pictures at once.
    for (const url of [...Object.values(match.items).map((i) => i.image), ...match.players.map((p) => p.portrait)]) if (url) new Image().src = url;
    // The largest that wasn't discarded.
    const start = match.moments.filter((m) => !clips.isDiscarded(keyOf(file, m))).sort((a, b) => b.size - a.size || b.people.length - a.people.length)[0];
    return { file, match, deck: match.moments.length ? new Deck(match, await this.workOn(file, match, times), start) : null };
  }

  /** The notes and cuts made on a match before, saved again as they change. */
  private async workOn(file: string, match: Match, times: string[]): Promise<Work> {
    await saveNow(this.unsaved);
    try {
      const work: Work = new Work(match, await loadWork(file), () => saveSoon(file, work, this.unsaved));
      return work;
    } catch (e) {
      // Not saved over: what is there may still be saved by hand.
      times.push(`Couldn't open your notes and cuts of this match, so new ones won't be saved: ${errorText(e)}`);
      return new Work(match, [], () => {});
    }
  }
  private unsaved = (e: unknown) => {
    this.note = { text: errorText(e), bad: true };
    this.changed();
  };

  private async parse(file: string, size: number): Promise<string> {
    const names = await assets();
    return new Promise((resolve, reject) => {
      const worker = new Worker(new URL("../replay/worker.ts", import.meta.url), { type: "module" });
      const end = (then: () => void) => {
        worker.terminate();
        this.stop = null;
        then();
      };
      const failed = (why: string) => end(() => reject(new Error(`${file} is in your folder, but it couldn't be read: ${why}`)));
      this.stop = () => end(() => reject(new Error(`Stopped reading ${file}. It is still in your folder.`)));
      worker.onmessage = ({ data }: MessageEvent<Answer>) => {
        if ("done" in data) this.update({ step: "reading", done: data.done, total: size });
        else if ("json" in data) end(() => resolve(data.json));
        else failed(data.error);
      };
      worker.onerror = (e) => failed(e.message || "the reader didn't start");
      this.update({ step: "reading", done: 0, total: size });
      worker.postMessage({ url: replayUrl(file), size, assets: names } satisfies Ask);
    });
  }

  get canStop() {
    return this.stop !== null;
  }

  private update(to: Partial<Job>) {
    if (this.job) this.job = { ...this.job, ...to };
    this.changed();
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

export const library = new Library();
export function useLibrary() {
  useSyncExternalStore(library.subscribe, library.snapshot);
  return library;
}

export const megabytes = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;
export function jobText({ name, step, done, total }: Job) {
  if (step === "finding") return `Looking for the replay of ${name}`;
  if (step === "opening") return `Opening ${name}`;
  if (step === "reading") return `Reading ${name}, ${total ? Math.floor((done / total) * 100) : 0}%`;
  return `Downloading ${name}, ${megabytes(done)}${total ? ` of ${megabytes(total)}` : ""}`;
}
