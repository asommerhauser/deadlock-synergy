import { useSyncExternalStore } from "react";
import { loadKept, saveKept } from "../app/backend";
import { VERSION } from "../replay/version";
import { clock, TEAMS, type Kind, type Match, type Moment } from "../workspace/match";

// The clips of every game: the moments found in each, and what the user made of them (saved clips, folders in
// sections, tags, presentations). The first can always be found again from the replays; the second is saved on each
// change. Notes and cuts are the match's own (workspace/work.ts), so a clip has them wherever it is opened.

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
}
/** One that was saved: its own copy, so it stays when the app starts finding moments differently. */
export interface Clip extends Found {
  /** Empty: the title it was found with. */
  name: string;
  tags: string[];
  folders: string[];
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
  /** The key of a clip, or null for a slide of only text. */
  clip: string | null;
  /** Empty: the clip's own, as are the notes. */
  title: string;
  notes: string;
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
}
interface Game {
  /** Which file, read by which version. */
  stamp: string;
  match: number | null;
  players: Person[];
  /** In the order of the match's moments, so a place in it is a moment's ID. */
  list: (Omit<Found, "file" | "match" | "people"> & { people: number[] })[];
}

export type Place = { on: "all" | "saved" } | { on: "folder" | "presentation"; id: string };

const newId = () => crypto.randomUUID();
const empty = (): Data => ({ version: 1, clips: {}, sections: [], folders: [], presentations: [], sides: {} });
export const stampOf = (r: { size: number; modified: number }) => `${r.size} ${r.modified} ${VERSION}`;
export const keyOf = (file: string, m: Pick<Moment, "kind" | "from" | "to" | "people">) => [file, m.kind, m.from, m.to, m.people[0]].join("|");

export function foundOf(match: Match, file: string, m: Moment): Found {
  return hydrate(file, { ...gameOf(match, file, ""), list: [row(match, file, m)] })[0]!;
}
const row = (match: Match, file: string, m: Moment): Game["list"][number] => ({
  key: keyOf(file, m), from: m.from, to: m.to, at: clock(match, m.from), seconds: (m.to - m.from) / match.tps, kind: m.kind, kinds: m.kinds,
  multikills: m.multikills.map(({ slot, kills }) => ({ slot, kills })), title: m.title, note: m.note, team: m.team, size: m.size, people: m.people,
});
const gameOf = (match: Match, file: string, stamp: string): Game => ({
  stamp, match: match.id,
  players: match.players.map((p) => ({ slot: p.slot, id: String(match.raw.players[p.slot]?.account_id || p.name), name: p.name, hero: p.hero, portrait: p.portrait, team: p.team })),
  list: match.moments.map((m) => row(match, file, m)),
});
const hydrate = (file: string, g: Game): Found[] => g.list.map((r) => ({ ...r, file, match: g.match, people: r.people.map((s) => g.players[s]!) }));

/** The moment a clip is of. One the match no longer lists is made again from the clip. */
export function momentOf(match: Match, c: Found): Moment {
  return match.moments.find((m) => keyOf(c.file, m) === c.key)
    ?? { id: -1, kind: c.kind, kinds: c.kinds, multikills: [], title: c.title, note: c.note, team: c.team, size: c.size, from: c.from, to: c.to, people: c.people.map((p) => p.slot) };
}

/** Writes one file at a time, and only the newest of what came in meanwhile. */
function saver(name: "clips" | "found", failed: (e: unknown) => void) {
  let next: (() => string) | null = null;
  let busy = false;
  let done = Promise.resolve();
  const write = async () => {
    while (next) {
      const now: () => string = next;
      next = null;
      await saveKept(name, now()).catch(failed);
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
  removed: { text: string; before: Data } | null = null;
  place: Place = { on: "all" };
  /** The presentation clips are being picked for. */
  picking: string | null = null;
  /** The one on screen, and the slide it opens on. */
  presenting: { id: string; at: number } | null = null;

  private games = new Map<string, Game>();
  private lists = new Map<string, Found[]>();
  private readable = false;
  private loading: Promise<void> | null = null;
  private listeners = new Set<() => void>();
  private version = 0;
  private writer = saver("clips", (e) => this.fail(e));
  // It is found again next time, so failing to keep it is no matter.
  private foundWriter = saver("found", () => undefined);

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
    try {
      const json = await loadKept("found");
      for (const [file, g] of Object.entries(json ? (JSON.parse(json) as Record<string, Game>) : {})) this.put(file, g);
    } catch {
      // Found again from the games.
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

  // What was found

  private put(file: string, g: Game) {
    this.games.set(file, g);
    this.lists.set(file, hydrate(file, g));
  }
  knows = (file: string, stamp: string) => this.games.get(file)?.stamp === stamp;
  /** A game whose replay is gone is known by the version alone. */
  knowsGone = (file: string) => !!this.games.get(file)?.stamp.endsWith(` ${VERSION}`);
  learn(file: string, stamp: string, match: Match) {
    if (this.knows(file, stamp)) return;
    this.put(file, gameOf(match, file, stamp));
    this.follow(file);
    this.foundWriter.save(() => JSON.stringify(Object.fromEntries(this.games)));
    this.changed();
  }
  /** After a game is read again its moments can start and end elsewhere: its clips go to the one that is now there. */
  private follow(file: string) {
    const list = this.lists.get(file)!;
    const now = new Set(list.map((f) => f.key));
    const moved = new Map<string, string>();
    const next = { ...this.data.clips };
    for (const c of Object.values(this.data.clips)) {
      if (c.file !== file || now.has(c.key)) continue;
      const shared = (f: Found) => Math.min(f.to, c.to) - Math.max(f.from, c.from);
      const best = list.filter((f) => f.kinds.includes(c.kind) && shared(f) > 0 && !next[f.key]).sort((a, b) => shared(b) - shared(a))[0];
      if (!best) continue;
      delete next[c.key];
      next[best.key] = { ...c, ...best };
      moved.set(c.key, best.key);
    }
    if (!moved.size) return;
    this.set({ clips: next, presentations: this.data.presentations.map((p) => ({ ...p, slides: p.slides.map((s) => (s.clip && moved.has(s.clip) ? { ...s, clip: moved.get(s.clip)! } : s)) })) });
  }
  /** Every moment and clip, the newest game first and each in the order it was played. */
  all(): Found[] {
    const by = new Map<string, Found[]>();
    for (const [file, list] of this.lists) by.set(file, list.map((f) => this.data.clips[f.key] ?? f));
    for (const c of Object.values(this.data.clips)) {
      const list = by.get(c.file);
      if (!list) by.set(c.file, [c]);
      else if (!list.includes(c)) list.push(c);
    }
    return [...by.values()].filter((l) => l.length).sort((a, b) => (b[0]!.match ?? 0) - (a[0]!.match ?? 0) || (a[0]!.file < b[0]!.file ? -1 : 1)).flatMap((l) => l.sort((a, b) => a.from - b.from));
  }
  find = (key: string): Found | undefined => this.data.clips[key] ?? this.lists.get(key.split("|")[0]!)?.find((f) => f.key === key);
  saved = (key: string): Clip | undefined => this.data.clips[key];
  titleOf = (f: Found) => this.data.clips[f.key]?.name || f.title;

  // Names of games and sides

  sideName = (file: string, side: 0 | 1) => this.data.sides[file]?.[side] || TEAMS[side];
  gameName(file: string) {
    const s = this.data.sides[file];
    return s?.[0] || s?.[1] ? `${s[0] || TEAMS[0]} vs ${s[1] || TEAMS[1]}` : /^\d+\.dem$/i.test(file) ? `Match ${file.slice(0, -4)}` : file.replace(/\.dem$/i, "");
  }
  /** `fill`: only where nothing was typed. */
  nameSides(file: string, [a, b]: [string, string], fill = false) {
    const was = this.data.sides[file] ?? ["", ""];
    const now: [string, string] = fill ? [was[0] || a, was[1] || b] : [a, b];
    if (now[0] !== was[0] || now[1] !== was[1]) this.set({ sides: { ...this.data.sides, [file]: now } });
  }

  // Changing. Data is replaced, never changed in place, so what it was before can be brought back.

  private set(to: Partial<Data>, removed = "") {
    this.removed = removed ? { text: removed, before: this.data } : null;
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
    this.data = this.removed.before;
    this.removed = null;
    this.store();
  }
  forgetRemoved() {
    this.removed = null;
    this.changed();
  }

  /** Changes clips, saving those that weren't yet. */
  change(list: Found[], to: (c: Clip) => Partial<Clip>, removed = "") {
    const next = { ...this.data.clips };
    for (const f of list) {
      const c = next[f.key] ?? { name: "", tags: [], folders: [], ...f };
      next[f.key] = { ...c, ...to(c) };
    }
    this.set({ clips: next }, removed);
  }
  /** Out of every folder and presentation too. */
  unsave(keys: string[]) {
    const gone = new Set(keys);
    this.set({
      clips: Object.fromEntries(Object.entries(this.data.clips).filter(([k]) => !gone.has(k))),
      presentations: this.data.presentations.map((p) => ({ ...p, slides: p.slides.filter((s) => s.clip === null || !gone.has(s.clip)) })),
    }, keys.length === 1 ? "Clip removed" : `${keys.length} clips removed`);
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

  presentation = (id: string) => this.data.presentations.find((p) => p.id === id);
  addPresentation(name: string) {
    const id = newId();
    this.set({ presentations: [...this.data.presentations, { id, name, slides: [] }] });
    return id;
  }
  changePresentation(id: string, to: (p: Presentation) => Partial<Presentation>, removed = "") {
    this.set({ presentations: this.data.presentations.map((p) => (p.id === id ? { ...p, ...to(p) } : p)) }, removed);
  }
  removePresentation(id: string) {
    this.place = { on: "all" };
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
