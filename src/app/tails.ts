import { clips, keyOf } from "../clips/store";
import { withTail } from "../replay/tail";
import { closes, type Match, type Moment } from "../workspace/match";
import type { Saved } from "../workspace/work";
import { listRecorded, loadWork } from "./backend";

/**
 * Gives a game's moments their tails (replay/tail.ts). A clip is known by where it was found to start and end, so one
 * that something was done with before there were tails keeps its end: it was saved, discarded, cut, noted, queued or
 * recorded. Goes before anything else is done with the moments.
 */
export async function addTails(match: Match, file: string) {
  const [work, recorded, { queue }] = await Promise.all([loadWork(file).catch(() => null), listRecorded(file).catch(() => null), import("./queue"), clips.load()]);
  // While it can't be told what was done, only those known to have a tail get it.
  const unsure = !work || !recorded;
  const { data } = clips;
  const used = (m: Moment) => {
    const key = keyOf(file, m);
    return [data.clips, data.discarded, data.ends, data.starts, data.people].some((all) => key in all)
      || !!work?.some((s: Saved) => s.from === m.from && s.to === m.to && s.of === m.of)
      || !!recorded?.some((r) => r.from === m.from && r.found === m.to)
      || !!queue.find(file, m);
  };
  /** Whether another clip's recording has all of it, so it plays that (viewsOf in recording.ts). */
  const lent = (m: Moment) => !!recorded?.some((r) => r.from <= m.from && r.found >= Math.min(m.to, closes(match)));
  const put = (m: Moment) => {
    const long = withTail(match, m);
    if (long === m || used(long)) return long;
    return unsure || used(m) || (lent(m) && !lent(long)) ? m : long;
  };
  match.moments = match.moments.map(put);
  match.own = match.own.map(put);
}
