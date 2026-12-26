import { useEffect, useState } from "react";
import { Bookmark, Video } from "lucide-react";
import { inApp, listRecorded } from "../app/backend";
import { recording, useRecording } from "../app/recording";
import { clips, keyOf, useClips } from "../clips/store";
import type { Deck } from "./deck";
import { closes, foundEnd, foundStart, type Moment } from "./match";
import { cx } from "./parts";

// What was done with a moment, on its row in a list: saved as a clip, and recorded.

export interface Flagged {
  saved: boolean;
  /** How many players' views are recorded. */
  views: number;
  /** Being recorded now. */
  now: boolean;
}

const placeOf = (from: number, found: number) => `${from}-${found}`;

/** Says of any of a match's moments what its flags are, and keeps up with clips saved and views recorded. */
export function useFlags(deck: Deck, file: string): (m: Moment) => Flagged {
  useClips();
  useRecording();
  /** The slots recorded, by where the moment is. */
  const [views, setViews] = useState<ReadonlyMap<string, ReadonlySet<number>>>(new Map());
  useEffect(() => {
    if (!inApp) return;
    let here = true;
    const add = (list: { from: number; found: number; slots: number[] }[]) => here && setViews((was) => {
      const next = new Map(was);
      for (const { from, found, slots } of list) next.set(placeOf(from, found), new Set([...(next.get(placeOf(from, found)) ?? []), ...slots]));
      return next;
    });
    setViews(new Map());
    const stop = recording.onDone((d) => d.file === file && add([{ from: d.from, found: d.found, slots: [d.view.slot] }]));
    listRecorded(file).then(add, (e: unknown) => here && deck.fail(String(e)));
    return () => {
      here = false;
      stop();
    };
  }, [deck, file]);
  /** Those of other clips that all of a moment is in count too, as they are played for it (viewsOf in recording.ts). Nothing after the replay is closed can be in any. */
  const places = [...views].map(([place, slots]) => ({ at: place.split("-").map(Number) as [number, number], slots }));
  const count = (m: Moment) => new Set(places.filter(({ at: [from, found] }) => from <= foundStart(m) && found >= Math.min(foundEnd(m), closes(deck.match))).flatMap(({ slots }) => [...slots])).size;
  return (m) => ({ saved: !!clips.saved(keyOf(file, m)), views: count(m), now: recording.isOn(file, m) });
}

/** The flags themselves; nothing for a moment without any. `plain`: in the text's colour, for a row that is lit. */
export function Flags({ of: { saved, views, now }, plain, size = 12 }: { of: Flagged; plain?: boolean; size?: number }) {
  if (!saved && !views && !now) return null;
  const recorded = now ? "Being recorded" : `${views} ${views === 1 ? "view" : "views"} recorded`;
  return (
    <span className="flex shrink-0 items-center gap-1">
      {saved && <span role="img" aria-label="Saved" title="Saved as a clip" className={cx(!plain && "text-[#62c7a0]")}><Bookmark size={size} fill="currentColor" aria-hidden /></span>}
      {(views > 0 || now) && <span role="img" aria-label={recorded} title={recorded} className={cx(!plain && "text-[#e5604d]", now && "animate-pulse")}><Video size={size + 1} fill="currentColor" aria-hidden /></span>}
    </span>
  );
}
