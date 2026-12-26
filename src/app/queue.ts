import { useSyncExternalStore } from "react";
import { clips, foundOf, momentOf, personOf, type Found, type Person } from "../clips/store";
import { closes, foundEnd, foundStart, leftOut, MADE, pausesIn, recordingTime, revivesIn, riftsIn, type Match, type Moment } from "../workspace/match";
import type { Ask } from "./backend";
import { errorText, library } from "./library";
import { recording, viewsOf, type Went } from "./recording";

// Clips that wait to be recorded, from any game, to do them all in one go. Each has all that Deadlock has to be told of
// everyone in its match, so whose views are recorded can be changed without opening the game. Kept on the PC, so it is
// still there after the app was closed.

export interface Taker extends Person {
  /** Their number in Deadlock, which is told to follow them by it. Not in those that were queued before it was kept. */
  seat?: number;
  /** What there is of their view. `short`: not the start, the end or some of the middle of the clip. `lent`: it is in another clip's recording. */
  had: "none" | "short" | "whole" | "lent";
  /** How long recording it takes, without getting ready for it. */
  seconds: number;
  cuts: [number, number][];
  /** Deaths a Rejuvenator ends, which are recorded. Not in those that were queued before they were. */
  revives?: [number, number][];
}
/** What a clip was extended by, when that is all there is to record of it: what is after a tick, or before one. */
export type Only = { since: number } | { until: number };
export interface Queued {
  /** Where its recordings are kept: clips with the same times share them. */
  id: string;
  clip: Found;
  part: Ask["part"];
  pauses: Ask["pauses"];
  /** Not in those that were queued before it was kept. */
  rifts?: Ask["rifts"];
  /** Everyone in the match, those in the clip first. */
  players: Taker[];
  /** The slots of those whose views are recorded, in the order of `players`. */
  views: number[];
  /** It was put here when it was extended: of those with no recording of it, only what that added is recorded. */
  only?: Only;
  /** Why it couldn't be recorded. */
  problem?: string;
}

const KEPT = "recording queue";
/** A clip that goes wrong is tried this often, as most of what goes wrong is Deadlock playing too slowly. */
const TRIES = 2;
type Place = Pick<Found, "from" | "to" | "foundFrom" | "foundTo">;
export const placeOf = (file: string, m: Place) => `${file}|${foundStart(m)}|${foundEnd(m)}`;

function read(): Queued[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEPT) ?? "[]");
    return Array.isArray(kept) ? (kept as Queued[]) : [];
  } catch {
    return [];
  }
}

/** A clip as it goes in the queue. `views`: whose, or else everyone in it who isn't recorded to its end. */
async function queuedOf(match: Match, file: string, m: Moment, views?: number[], only?: Only): Promise<Queued> {
  const { from } = m;
  const found = foundEnd(m);
  // Deadlock would close the replay, and the recording with it.
  const to = Math.min(m.to, closes(match));
  if (to - from < match.tps) throw new Error("The game is over before this, and Deadlock closes the replay, so it can't be recorded.");
  const filmed = new Map((await viewsOf(match, file, m)).map((v) => [v.slot, v]));
  // All that is recorded of someone with no recording, when the clip was only extended.
  const [first, last] = !only ? [from, to] : "since" in only ? [Math.max(from, only.since), to] : [from, Math.min(to, only.until)];
  const players = [...new Set([...m.people, ...match.players.map((p) => p.slot)])].map((slot): Taker => {
    const v = filmed.get(slot);
    const begins = v ? (v.since ?? v.from) : from;
    const gaps = v && !v.lent ? (v.gaps ?? []) : [];
    const had = !v ? "none" : v.lent ? "lent" : v.to < to || begins > from || gaps.length ? "short" : "whole";
    const p = match.players[slot]!;
    const time = (a: number, b: number) => recordingTime(match, p, a, b);
    const seconds = had === "short" ? (begins > from ? time(from, begins) : 0) + gaps.reduce((n, [a, b]) => n + time(a, b), 0) + (v!.to < to ? time(v!.to, to) : 0) : had === "none" ? time(first, last) : time(from, to);
    return { ...personOf(match, slot), seat: match.raw.players[slot]!.seat, had, seconds, cuts: leftOut(match, p, from, to), revives: revivesIn(match, p, from, to) };
  });
  const wanted = (p: Taker) => (views ? views.includes(p.slot) : m.people.includes(p.slot) && (p.had === "none" || p.had === "short"));
  return { id: placeOf(file, m), clip: foundOf(match, file, m), part: { from, to, foundFrom: foundStart(m), found, tps: match.tps }, pauses: pausesIn(match, from, to), rifts: riftsIn(match), players, views: players.filter(wanted).map((p) => p.slot), ...(only && { only }) };
}

class Queue {
  /** Why something couldn't be added. */
  note: string | null = null;
  private items = read();
  /** The one that is being recorded. */
  private now: string | null = null;
  /** The last change that reads the recordings first. Each waits for the one before, so they land in the order they were asked for. */
  private last: Promise<void> = Promise.resolve();
  private version = 0;
  private listeners = new Set<() => void>();

  constructor() {
    recording.onDone(({ file, from, found, view }) => {
      const q = this.items.find((x) => x.id === placeOf(file, { from, to: found }));
      // One recorded outside the queue counts too, if it is all of the clip.
      if (!q || (q.id !== this.now && (view.since != null || view.to < q.part.to || !!view.gaps?.length))) return;
      const views = q.views.filter((s) => s !== view.slot);
      if (views.length) this.change(q.id, { views, players: q.players.map((p) => (p.slot === view.slot ? { ...p, had: "whole" } : p)) });
      else this.set(this.items.filter((x) => x !== q));
    });
  }

  /** Those there are, in order. A clip that was deleted is left out, and back when that is undone. */
  get list(): Queued[] {
    return this.items.filter(({ clip }) => !clips.ready || (!clips.isDiscarded(clip.key) && (clip.kind !== MADE || !!clips.saved(clip.key))));
  }
  find = (file: string, m: Place) => this.list.find((q) => q.id === placeOf(file, m));
  /** Whether it is being recorded, so it can't be changed. */
  isOn = (q: Queued) => recording.isOn(q.clip.file, q.clip);
  /** Whether the queue is what is being recorded. */
  get running() {
    return this.now !== null;
  }

  /** Puts a clip at the end, or changes the one that is there. `only`: it was just extended, and that is all to record of it. */
  put(match: Match, file: string, m: Moment, views?: number[], only?: Only) {
    return this.after(async () => {
      this.say(null);
      const made = await queuedOf(match, file, m, views, only);
      if (!made.views.length) return this.say(`${clips.titleOf(made.clip)} is recorded already. To record it again, open it and pick whose views under Record.`);
      if (this.isOn(made)) return this.say(`${clips.titleOf(made.clip)} is being recorded now.`);
      const there = this.items.some((q) => q.id === made.id);
      this.set(there ? this.items.map((q) => (q.id === made.id ? made : q)) : [...this.items, made]);
    });
  }
  /** Puts a clip that was just extended at the end, for only what that added. One that is there already gets these views too, and is recorded as it was going to be. */
  extend(match: Match, file: string, m: Moment, views: number[], only: Only) {
    return this.after(async () => {
      const was = this.find(file, m);
      const made = await queuedOf(match, file, m, [...new Set([...(was?.views ?? []), ...views])], was ? was.only : only);
      if (this.isOn(made)) return this.say(`${clips.titleOf(made.clip)} is being recorded now.`);
      this.set(was ? this.items.map((q) => (q.id === made.id ? made : q)) : [...this.items, made]);
    });
  }
  /** After clips were merged into one and their recordings joined: puts it at the end, for those whose recording lacks something. Nothing when none does. */
  fill(match: Match, file: string, m: Moment) {
    return this.after(async () => {
      const was = this.find(file, m);
      const all = await queuedOf(match, file, m);
      // Less than a second of them alive isn't recorded (LEAST_S in record.rs).
      const lacking = all.players.filter((p) => p.had === "short" && p.seconds >= 1).map((p) => p.slot);
      const views = all.players.map((p) => p.slot).filter((s) => lacking.includes(s) || was?.views.includes(s));
      if (!lacking.length || this.isOn(all)) return;
      const made = { ...all, views };
      this.set(was ? this.items.map((q) => (q.id === made.id ? made : q)) : [...this.items, made]);
    });
  }
  /** Does one thing after another, and says what goes wrong. */
  private after(change: () => Promise<void>) {
    this.last = this.last.then(change).catch((e: unknown) => this.say(errorText(e)));
    return this.last;
  }
  /** Puts clips at the end, with the views they lack. Those that are there already stay as they are. */
  async add(list: Found[]) {
    this.say(null);
    const said: string[] = [];
    for (const f of list) {
      if (this.find(f.file, f)) continue;
      try {
        const { match } = await library.game(f.file);
        await this.put(match, f.file, momentOf(match, f));
      } catch (e) {
        this.note = `${clips.gameName(f.file)}: ${errorText(e)}`;
      }
      if (this.note) said.push(this.note);
    }
    if (said.length) this.say(said.length === 1 ? said[0]! : `${said.length} clips weren't added. The first: ${said[0]}`);
  }
  /** After a clip was given other times. */
  async renew(match: Match, file: string, m: Moment) {
    // Whatever was asked for before this has landed by then.
    await this.last;
    const q = this.find(file, m);
    if (q) await this.put(match, file, m, q.views, q.only);
  }

  remove(id: string) {
    this.set(this.items.filter((q) => q.id !== id));
  }
  /** `before`: the one it goes in front of; null for the end. */
  move(id: string, before: string | null) {
    const q = this.items.find((x) => x.id === id);
    if (!q || id === before) return;
    const rest = this.items.filter((x) => x !== q);
    const at = before === null ? -1 : rest.findIndex((x) => x.id === before);
    rest.splice(at < 0 ? rest.length : at, 0, q);
    this.set(rest);
  }
  /** Records a player's view too, or no longer. One is always left. */
  flip(id: string, slot: number) {
    const q = this.items.find((x) => x.id === id);
    if (!q || this.isOn(q)) return;
    const views = q.players.map((p) => p.slot).filter((s) => (s === slot) !== q.views.includes(s));
    if (views.length) this.change(id, { views });
  }

  /** Records all of it, from the top. What is added or moved meanwhile counts. What can't be recorded stays, and says why. */
  async record() {
    if (recording.text !== null) return;
    await clips.load();
    await this.seat();
    const seated = (q: Queued) => q.players.every((p) => p.seat !== undefined);
    const tries = new Map<string, number>();
    const tried = (q: Queued) => tries.get(q.id) ?? 0;
    let done = 0, failed = this.list.filter((q) => q.views.length && !seated(q)).length;
    await recording.run((last: Went | null) => {
      const was = this.items.find((q) => q.id === this.now);
      if (last && !last.able) return this.over(last.why);
      if (last) {
        if (last.why === null) {
          done++;
          if (was) this.remove(was.id);
        } else if (was && tried(was) >= TRIES) {
          done++;
          failed++;
          this.change(was.id, { problem: last.why });
        }
      }
      const left = this.list.filter((q) => q.views.length && tried(q) < TRIES && seated(q));
      const q = left[0];
      if (!q) return this.over(failed ? `${failed === 1 ? "A clip" : `${failed} clips`} couldn't be recorded. The queue says why.` : null);
      tries.set(q.id, tried(q) + 1);
      this.now = q.id;
      this.change(q.id, { problem: undefined });
      const since = q.only && "since" in q.only ? q.only.since : null, until = q.only && "until" in q.only ? q.only.until : null;
      // One from another clip's recording is recorded whole: there is none of this clip's to go on from.
      const people = q.players.filter((p) => q.views.includes(p.slot)).map(({ slot, seat, name, had, cuts, revives }) => ({ slot, seat: seat!, name, rest: had !== "whole", front: since === null, until: had === "lent" ? null : until, since: had === "lent" ? null : since, cuts, revives: revives ?? [] }));
      return { file: q.clip.file, part: { ...q.part, foundFrom: q.part.foundFrom ?? q.part.from }, pauses: q.pauses, rifts: q.rifts ?? [], people, step: `Clip ${done + 1} of ${done + left.length}. ` };
    });
  }
  /** Gives the clips that were queued before players' numbers were kept theirs, from the game, and those from before a Rejuvenator's revives were recorded what is left out now. One whose game can't be opened says why, and isn't recorded. */
  private async seat() {
    for (const { id, clip } of this.items.filter((q) => q.players.some((p) => p.seat === undefined || p.revives === undefined))) {
      try {
        const { match } = await library.game(clip.file);
        const q = this.items.find((x) => x.id === id);
        const { from, to } = q?.part ?? { from: 0, to: 0 };
        if (q) this.change(id, { players: q.players.map((p) => ({ ...p, seat: p.seat ?? match.raw.players[p.slot]?.seat, ...(match.players[p.slot] && { cuts: leftOut(match, match.players[p.slot]!, from, to), revives: revivesIn(match, match.players[p.slot]!, from, to) }) })) });
      } catch (e) {
        this.change(id, { problem: errorText(e) });
      }
    }
  }
  private over(problem: string | null) {
    this.now = null;
    return { problem };
  }

  say(note: string | null) {
    this.note = note;
    this.changed();
  }
  private change(id: string, to: Partial<Queued>) {
    this.set(this.items.map((q) => (q.id === id ? { ...q, ...to } : q)));
  }
  private set(items: Queued[]) {
    this.items = items;
    try {
      localStorage.setItem(KEPT, JSON.stringify(items));
    } catch (e) {
      this.note = `The recording queue isn't saved: ${errorText(e)}`;
    }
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

export const queue = new Queue();
export function useQueue() {
  useSyncExternalStore(queue.subscribe, queue.snapshot);
  return queue;
}
