import type { Stretch } from "./deck";
import { FPS } from "../player/view";
import { shifted } from "./lanes";
import { foundEnd, foundStart, knownBy, type Match, type Moment } from "./match";

// What someone did to a match's moments: their cuts, and notes for the team. Saved by where each moment is in the
// match, as the moments' IDs change when the rules that find them do.

/** One moment's, as saved. `from` and `to` are where it started and ended as found. */
export interface Saved {
  from: number;
  to: number;
  people: number[];
  /** As a moment has it (match.ts). */
  known?: number;
  /** Whose it is, for one of a player's own. */
  of?: number;
  cut?: Stretch[];
  /** The tick the cut's frames count from, when that isn't `from`. */
  at?: number;
  note?: string;
}

const sameClip = (s: Saved, m: Moment) => s.from === foundStart(m) && s.to === foundEnd(m) && s.of === m.of && knownBy(s) === knownBy(m) && s.people.join() === m.people.join();
const shared = (s: Saved, m: Moment) => Math.min(s.to, m.to) - Math.max(s.from, m.from);

export class Work {
  /** By moment ID. */
  private cuts = new Map<number, Stretch[]>();
  private notes = new Map<number, string>();
  /** Of moments that aren't found any more. Kept, as a later version may find them again. */
  private rest: Saved[] = [];

  /** `changed` is called after each change. */
  constructor(private match: Match, saved: readonly Saved[], private changed: () => void) {
    for (const s of saved) {
      const same = (s.of === undefined ? match.moments : match.own).find((m) => sameClip(s, m));
      // A note still fits a moment that starts or ends elsewhere now. A cut doesn't: it counts frames and players.
      const near = same ?? (s.of !== undefined ? null : match.moments.reduce<Moment | null>((best, m) => (shared(s, m) > Math.max(0, best ? shared(s, best) : 0) ? m : best), null));
      if (s.note && near) this.notes.set(near.id, [this.notes.get(near.id), s.note].filter(Boolean).join("\n\n"));
      if (s.cut && same) this.cuts.set(same.id, shifted(s.cut, Math.round((((s.at ?? s.from) - same.from) / match.tps) * FPS)));
      const left: Saved = { from: s.from, to: s.to, people: s.people, ...(s.known !== undefined && { known: s.known }), ...(s.of !== undefined && { of: s.of }), ...(s.cut && !same && { cut: s.cut, ...(s.at !== undefined && { at: s.at }) }), ...(s.note && !near && { note: s.note }) };
      if (left.cut || left.note) this.rest.push(left);
    }
  }

  cut(m: Moment) {
    return this.cuts.get(m.id);
  }
  setCut(m: Moment, cut: Stretch[]) {
    this.cuts.set(m.id, cut);
    this.changed();
  }
  /** Lets go of what was done to one that was never kept. */
  forget(m: Moment) {
    this.cuts.delete(m.id);
    this.notes.delete(m.id);
  }
  note(m: Moment) {
    return this.notes.get(m.id) ?? "";
  }
  setNote(m: Moment, note: string) {
    this.notes.set(m.id, note);
    this.changed();
  }

  /** Has it saved again, after the match's list of moments changed. */
  touch() {
    this.changed();
  }

  toSave(): Saved[] {
    const now = [...this.match.moments, ...this.match.own].flatMap((m): Saved[] => {
      const cut = this.cuts.get(m.id), note = this.notes.get(m.id);
      return cut || note ? [{ from: foundStart(m), to: foundEnd(m), people: m.people, ...(m.known !== undefined && { known: m.known }), ...(m.of !== undefined && { of: m.of }), ...(cut && { cut, ...(m.from !== foundStart(m) && { at: m.from }) }), ...(note && { note }) }] : [];
    });
    return [...now, ...this.rest];
  }
}
