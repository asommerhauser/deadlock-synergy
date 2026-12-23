import { useSyncExternalStore } from "react";
import type { Answer, Ask } from "../replay/worker";
import { Deck } from "../workspace/deck";
import type { Match } from "../workspace/match";
import { Work } from "../workspace/work";
import { assets, cancelDownload, downloadReplay, listReplays, loadParsed, loadWork, replayUrl, saveParsed, type Downloaded, type Replay } from "./backend";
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

export const errorText = (e: unknown) => (typeof e === "string" ? e : e instanceof Error ? e.message : String(e));

class Library {
  replays: Replay[] | null = null;
  job: Job | null = null;
  /** How the last job went. `file`: one that is ready but wasn't put in front of whatever was on screen. */
  note: { text: string; bad: boolean; file?: string } | null = null;
  open: Open | null = null;
  screen: "games" | "workspace" = "games";

  /** The latest last. */
  private opened = new Map<string, Open>();
  private stop: (() => void) | null = null;
  private listeners = new Set<() => void>();
  private version = 0;

  has(file: string) {
    return this.replays?.find((r) => r.file.toLowerCase() === file.toLowerCase());
  }

  show(screen: "games" | "workspace") {
    this.screen = screen;
    this.changed();
  }

  async refresh() {
    try {
      this.replays = await listReplays();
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

  cancel() {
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
    const stamp = this.has(file);
    // The file can have been replaced since it was opened.
    const key = `${file} ${stamp?.size} ${stamp?.modified}`;
    let open = this.opened.get(key);
    if (!open) {
      this.stop = null;
      this.update({ name: file, step: "opening", done: 0, total: null });
      let match = await loadParsed(file).catch(() => null);
      if (!match) {
        const started = performance.now();
        const json = await this.parse(file, stamp?.size ?? 0);
        times.push(`Read in ${((performance.now() - started) / 1000).toFixed(1)}s.`);
        match = JSON.parse(json) as Match;
        await saveParsed(file, json).catch((e: unknown) => times.push(errorText(e)));
        await this.refresh();
      }
      // Fetched ahead, so a purchase or a switch of player shows its pictures at once.
      for (const url of [...Object.values(match.items).map((i) => i.image), ...match.players.map((p) => p.portrait)]) if (url) new Image().src = url;
      open = { file, match, deck: match.moments.length ? new Deck(match, await this.workOn(file, match, times)) : null };
    }
    this.opened.delete(key);
    this.opened.set(key, open);
    const text = times.join(" ");
    if (this.screen === "games") {
      this.open = open;
      this.screen = "workspace";
      if (text) this.note = { text: `${file}: ${text}`, bad: false };
    } else this.note = { text: `${file} is ready. ${text}`, bad: false, file };
    for (const [k, o] of this.opened) {
      if (this.opened.size <= OPEN) break;
      if (o !== this.open && o !== open) this.opened.delete(k);
    }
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
