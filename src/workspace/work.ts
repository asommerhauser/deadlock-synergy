import type { Stretch } from "./deck";
import type { Match, Moment } from "./match";

// What someone did to a match's moments: their cuts, and notes for the team. Saved by where each moment is in the
// match, as the moments' IDs change when the rules that find them do.

/** One moment's, as saved. */
export interface Saved {
  from: number;
  to: number;
  people: number[];
  cut?: Stretch[];
  note?: string;
}

const sameClip = (s: Saved, m: Moment) => s.from === m.from && s.to === m.to && s.people.join() === m.people.join();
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
      const same = match.moments.find((m) => sameClip(s, m));
      // A note still fits a moment that starts or ends elsewhere now. A cut doesn't: it counts frames and players.
      const near = same ?? match.moments.reduce<Moment | null>((best, m) => (shared(s, m) > Math.max(0, best ? shared(s, best) : 0) ? m : best), null);
      if (s.note && near) this.notes.set(near.id, [this.notes.get(near.id), s.note].filter(Boolean).join("\n\n"));
      if (s.cut && same) this.cuts.set(same.id, s.cut);
      const left: Saved = { from: s.from, to: s.to, people: s.people, ...(s.cut && !same && { cut: s.cut }), ...(s.note && !near && { note: s.note }) };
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
  note(m: Moment) {
    return this.notes.get(m.id) ?? "";
  }
  setNote(m: Moment, note: string) {
    this.notes.set(m.id, note);
    this.changed();
  }

  toSave(): Saved[] {
    const now = this.match.moments.flatMap((m): Saved[] => {
      const cut = this.cuts.get(m.id), note = this.notes.get(m.id);
      return cut || note ? [{ from: m.from, to: m.to, people: m.people, ...(cut && { cut }), ...(note && { note }) }] : [];
    });
    return [...now, ...this.rest];
  }
}
