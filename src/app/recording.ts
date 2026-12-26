import { useLayoutEffect, useSyncExternalStore } from "react";
import { FPS, View } from "../player/view";
import { clips, foundOf, keyOf } from "../clips/store";
import type { Deck } from "../workspace/deck";
import { closes, foundEnd, foundStart, leftOut, MADE, pausesIn, revivesIn, riftsIn, type Match, type Moment } from "../workspace/match";
import { cancelRecording, inApp, joinableViews, joinView, listRecorded, listViews, loadView, recordViews, type Ask, type Recorded } from "./backend";

/** Gives the clip that is open the times its window was dragged to, and keeps it. */
export function keepEarly(deck: Deck, file: string) {
  const m = deck.keepEarly();
  if (m) keepTimes(deck, file, m);
}
/** Gives the clip that is open other times. It stays the same clip, wherever it is listed. */
export function retime(deck: Deck, file: string, from: number, to: number) {
  keepTimes(deck, file, deck.retime(from, to));
}
function keepTimes(deck: Deck, file: string, m: Moment) {
  clips.setTimes(deck.match, file, m);
  clips.keepChanged(foundOf(deck.match, file, m));
  void queue().then((q) => q.renew(deck.match, file, m));
}
/** Loaded when it is needed, as it needs this file. */
const queue = async () => (await import("./queue")).queue;

// The one recording under way, and the videos of the moment on screen.

type Done = { file: string; from: number; found: number; view: Recorded };
/** How a clip went. `why`: what went wrong. `able`: another can be recorded after it. */
export interface Went {
  why: string | null;
  able: boolean;
}

class Recording {
  /** What it is doing, while it runs. */
  text: string | null = null;
  /** Why the last one stopped. */
  problem: string | null = null;
  /** What it was asked for. */
  private asked: Ask | null = null;
  private stopping = false;
  private version = 0;
  private listeners = new Set<() => void>();
  private waiting = new Set<(d: Done) => void>();

  /** Records views of a moment, by their place in the clip. Of one that lacks the start or the end of the clip, or some of its middle, only that. `only`: just what is after a tick the clip was extended from, or before one, of everyone. */
  async start(deck: Deck, file: string, views: number[], only: { since: number } | { until: number } | null = null) {
    if (this.text !== null || !views.length) return;
    // Deadlock would close the replay, and the recording with it.
    const to = Math.min(deck.moment.to, closes(deck.match));
    if (to - deck.startsAt < deck.match.tps) {
      this.problem = "The game is over before this, and Deadlock closes the replay, so it can't be recorded.";
      return this.say(null);
    }
    keepEarly(deck, file);
    const { match, moment } = deck;
    const { from } = moment;
    const since = only && "since" in only ? only.since : null, until = only && "until" in only ? only.until : null;
    // Deadlock follows them by their number in the game, not by name: it takes a name that starts with digits for a number.
    // One that isn't loaded may only not be yet: what there is of it is found when it is recorded.
    // One from another clip's recording is recorded whole: there is none of this clip's to go on from.
    const people = views.map((i) => ({ slot: deck.cast[i]!, seat: match.raw.players[deck.cast[i]!]!.seat, name: match.players[deck.cast[i]!]!.name, rest: !deck.isLent(i) && (only !== null || !deck.hasView(i) || deck.isShort(i) || deck.isLate(i) || deck.isHoled(i)), front: !deck.isLent(i) && since === null, until: deck.isLent(i) ? null : until, since: deck.isLent(i) ? null : since, cuts: leftOut(match, match.players[deck.cast[i]!]!, from, to), revives: revivesIn(match, match.players[deck.cast[i]!]!, from, to) }));
    const ask: Ask = { file, part: { from, to, foundFrom: foundStart(moment), found: foundEnd(moment), tps: match.tps }, pauses: pausesIn(match, from, to), rifts: riftsIn(match), people };
    await this.run((last) => (last ? { problem: last.why } : ask));
  }
  /** Records one clip after another. `next`: told how the last one went, says what comes now, or that it is over and what went wrong. `step`: said before how a clip goes. */
  async run(next: (last: Went | null) => (Ask & { step?: string }) | { problem: string | null }) {
    if (this.text !== null) return;
    this.problem = null;
    this.stopping = false;
    let last: Went | null = null;
    try {
      for (;;) {
        const ask = next(last);
        if ("problem" in ask) {
          this.problem = ask.problem;
          break;
        }
        last = await this.one(ask, ask.step ?? "");
      }
    } finally {
      this.asked = null;
      this.say(null);
    }
  }
  private async one(ask: Ask, step: string): Promise<Went> {
    this.asked = ask;
    this.say(`${step}Getting ready`);
    let why: string | null = null, able = true;
    try {
      await recordViews(ask, ({ text, view }) => {
        if (text) this.say(step + text);
        if (view) for (const f of this.waiting) f({ file: ask.file, from: ask.part.foundFrom, found: ask.part.found, view });
      });
    } catch (e) {
      const failed = e as { text?: string; able?: boolean };
      why = failed.text ?? String(e);
      able = failed.able ?? false;
    }
    // Between two clips nothing in Deadlock hears that it was stopped.
    return { why, able: able && !this.stopping };
  }
  /** Joins what the clips that were merged into one have of each player's view into that one's recordings, by the tick. What none of them has, such as what is between two of them, goes in the queue, so only that is recorded. Nothing when they have nothing new. Says how it goes, unless a recording is under way and does. */
  join(match: Match, file: string, made: Moment, parts: Moment[]) {
    // One at a time: the same clip can be asked for twice.
    this.joins = this.joins.then(() => this.joinNow(match, file, made, parts)).catch((e: unknown) => {
      this.problem = `The recordings of the merged clip couldn't be joined: ${String(e)}`;
      this.say(this.text);
    });
    return this.joins;
  }
  private joins: Promise<void> = Promise.resolve();
  private async joinNow(match: Match, file: string, made: Moment, parts: Moment[]) {
    const { from } = made;
    const to = Math.min(made.to, closes(match));
    const part = { from, to, foundFrom: foundStart(made), found: foundEnd(made), tps: match.tps };
    const places = parts.map((m): [number, number] => [foundStart(m), foundEnd(m)]).filter(([a, b]) => a !== part.foundFrom || b !== part.found);
    // Not one that is being recorded: that writes the same files.
    if (!inApp || !places.length || to - from < match.tps || this.isOn(file, made)) return;
    const slots = await joinableViews(file, part, places);
    if (!slots.length) return;
    const quiet = this.text !== null;
    if (!quiet) this.stopping = false;
    try {
      for (const [i, slot] of slots.entries()) {
        if (!quiet && this.stopping) return;
        if (!quiet) this.say(`Joining the recordings of ${match.players[slot]!.hero} (${i + 1} of ${slots.length})`);
        const view = await joinView(file, part, places, slot, leftOut(match, match.players[slot]!, from, to), pausesIn(match, from, to));
        if (view) for (const f of this.waiting) f({ file, from: part.foundFrom, found: part.found, view });
      }
    } finally {
      if (!quiet) this.say(null);
    }
    void queue().then((q) => q.fill(match, file, made));
  }
  /** Whether a player's view of a moment is being recorded, or is about to be. */
  takes(file: string, m: Moment, slot: number) {
    return this.isOn(file, m) && this.asked!.people.some((p) => p.slot === slot);
  }
  /** Whether any view of a moment is being recorded, or is about to be. */
  isOn(file: string, m: Pick<Moment, "from" | "to" | "foundFrom" | "foundTo">) {
    const a = this.asked;
    return !!a && a.file === file && a.part.foundFrom === foundStart(m) && a.part.found === foundEnd(m);
  }
  stop() {
    this.stopping = true;
    void cancelRecording();
  }
  dismiss() {
    this.problem = null;
    this.say(this.text);
  }

  onDone(f: (d: Done) => void) {
    this.waiting.add(f);
    return () => void this.waiting.delete(f);
  }
  private say(text: string | null) {
    this.text = text;
    this.version++;
    for (const f of this.listeners) f();
  }
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  snapshot = () => this.version;
}

export const recording = new Recording();
export function useRecording() {
  useSyncExternalStore(recording.subscribe, recording.snapshot);
  return recording;
}

/** A recording, and the moment it was made of when that is another one. */
export type Filmed = Recorded & { lent?: { from: number; found: number } };
/** The recordings there are of a moment. A player without one has that of another clip, if this whole moment is in it: one that was split, or that this one lies in. */
export async function viewsOf(match: Match, file: string, m: Moment): Promise<Filmed[]> {
  const { from } = m;
  const found = foundEnd(m);
  // Of one that goes on after the replay is closed, all there can be is up to then.
  const end = Math.min(found, closes(match));
  const first = foundStart(m);
  const whole = (v: Recorded) => (v.since ?? v.from) <= from && (v.to ?? 0) >= end && !v.gaps?.some(([a, b]) => b > from && a < end);
  const out = new Map<number, Filmed>((await listViews(file, first, found)).map((v) => [v.slot, v]));
  const others = (await listRecorded(file)).filter((r) => !(r.from === first && r.found === found));
  // Asked for at once, as there can be a clip for each of them.
  const lists = await Promise.all(others.map(async (r) => (r.found > from ? { r, views: await listViews(file, r.from, r.found) } : { r, views: [] })));
  for (const { r, views } of lists)
    for (const v of views) {
      const own = out.get(v.slot);
      if (whole(v) && !(own && (own.lent || whole(own)))) out.set(v.slot, { ...v, since: null, lent: { from: r.from, found: r.found } });
    }
  return [...out.values()];
}

/** Joins the recordings of the clips a merged one was made of into its own. Whenever it is opened too: it can have been merged before recordings were joined, or its clips recorded since. */
export function joinMerged(match: Match, file: string, m: Moment) {
  if (m.kind !== MADE || m.early) return;
  const all = [...match.moments, ...match.own];
  const keys = new Set(clips.partsOf(keyOf(file, m), all.map((x) => foundOf(match, file, x))).map((f) => f.key));
  const parts = all.filter((x) => keys.has(keyOf(file, x)));
  if (parts.length) void recording.join(match, file, m, parts);
}

/** Opens the recording of a player's view of the moment a deck is on. `signal`: stops it once nobody waits for it. */
export async function openView({ match, moment }: Deck, file: string, { slot, start, from: first, to, since, cuts, gaps = [], lent }: Filmed, signal?: AbortSignal): Promise<View> {
  const { from } = moment;
  const frame = (tick: number) => Math.round(((tick - from) / match.tps) * FPS);
  const of = lent ?? { from: foundStart(moment), found: foundEnd(moment) };
  const begins = frame(since ?? first);
  const view = await View.load(await loadView(file, of.from, of.found, slot, signal), start - frame(first), frame(to), [...(begins > 0 ? [[0, begins] as [number, number]] : []), ...[...cuts, ...gaps].map(([a, b]): [number, number] => [frame(a), frame(b)])], Math.max(0, begins));
  view.lent = !!lent;
  view.gaps = gaps.map(([a, b]) => [frame(a), frame(b)]);
  view.begins = begins;
  return view;
}

/** Keeps a deck's videos those of the moment it is on: the ones recorded before, all put up at once, and each new one as it is done. `usedFirst`: those the edit has on screen are put up before the others, which it doesn't wait for. */
export function useViews(deck: Deck | undefined, file: string | undefined, usedFirst = false) {
  const moment: Moment | undefined = deck?.moment;
  // Before anything is drawn, so nothing says there are no recordings while they are being opened.
  useLayoutEffect(() => {
    if (!deck || !moment || !file || !inApp) return;
    // Nothing is recorded of it yet, and its start can still be moving.
    if (moment.early) return;
    const from = foundStart(moment), found = foundEnd(moment);
    let here = true;
    const gone = new AbortController();
    const open = async (all: Filmed[]) => {
      const list = all.filter((v) => deck.cast.includes(v.slot));
      const got = await Promise.allSettled(list.map((v) => openView(deck, file, v, gone.signal)));
      const views = new Map(got.flatMap((g, i) => (g.status === "fulfilled" ? [[deck.cast.indexOf(list[i]!.slot), g.value] as const] : [])));
      if (!here) return views.forEach((v) => v.close());
      if (views.size) deck.setViews(views);
      const bad = got.find((g) => g.status === "rejected");
      if (bad) failed(bad.reason);
    };
    const failed = (e: unknown) => {
      if (here) deck.fail(String(e));
    };
    const lead = (all: Recorded[]) => here && deck.startOn(all.filter((v) => (v.since ?? v.from) <= moment.from).map((v) => deck.cast.indexOf(v.slot)).filter((i) => i >= 0));
    deck.setLoading(true);
    void viewsOf(deck.match, file, moment).then(async (all) => {
      lead(all);
      if (!usedFirst) return open(all);
      const used = new Set(deck.used.map((i) => deck.cast[i]));
      await open(all.filter((v) => used.has(v.slot)));
      if (!here) return;
      deck.setLoading(false);
      await open(all.filter((v) => !used.has(v.slot)));
    }).catch(failed).finally(() => {
      if (!here) return;
      deck.setLoading(false);
      // Once its own are read: joining writes them anew.
      joinMerged(deck.match, file, moment);
    });
    const stop = recording.onDone((d) => {
      if (d.file !== file || d.from !== from || d.found !== found) return;
      lead([d.view]);
      void open([d.view]);
    });
    return () => {
      here = false;
      gone.abort();
      stop();
      deck.loading = false;
      deck.clearViews();
    };
  }, [deck, moment, file, usedFirst]);
}
