import { useEffect, useState, type ReactNode } from "react";
import { errorText, jobText, library, useLibrary, type Open } from "../app/library";
import { DeckMap } from "../map/DeckMap";
import { Deck, useDeck } from "../workspace/deck";
import { cx, dragAlong, Playhead, Video } from "../workspace/parts";
import { Work } from "../workspace/work";
import { momentOf, type Found } from "./store";
import { Button } from "./ui";

// A clip playing outside the workspace: beside the lists of clips, and in a presentation. It has a clock of its own with
// a copy of the cuts, so switching views or stopping here changes nothing in the edit.

export interface Showing {
  clip: Found;
  deck: Deck;
  open: Open;
}

/** The clip, once its game is open. What was on before stays until then. `set` readies each deck before it plays; another `slide` opens the same clip again. */
export function useShowing(clip: Found | undefined, set: (deck: Deck) => void, play: boolean, slide = ""): { on: Showing | null; error: string } {
  useLibrary();
  const [on, setOn] = useState<Showing | null>(null);
  const [error, setError] = useState("");
  const key = clip?.key;
  const ready = !!clip && library.ready(clip.file);
  useEffect(() => {
    setError("");
    if (!clip || !ready) return setOn(null);
    let here = true;
    library.game(clip.file).then(
      (open) => {
        if (!here) return;
        const { match } = open;
        const deck = new Deck(match, new Work(match, open.deck?.work.toSave() ?? [], () => {}), momentOf(match, clip));
        set(deck);
        const first = deck.edit.find((s) => s.on);
        if (first) deck.seek(first.from);
        if (play) deck.toggle();
        setOn({ clip, deck, open });
      },
      (e: unknown) => {
        if (!here) return;
        setOn(null);
        setError(errorText(e));
      },
    );
    return () => void (here = false);
    // Its title and tags can change while it plays.
  }, [key, ready, slide]);
  const deck = on?.deck;
  useEffect(() => {
    if (!deck) return;
    // Starting the clock doesn't stop what is set to play; stopping it does.
    return deck.start();
  }, [deck]);
  return { on, error };
}

export function Picture({ deck, zoom, buttons }: { deck: Deck; zoom: number; buttons?: boolean }) {
  useDeck(deck);
  return deck.hasVideo ? <Video deck={deck} show="program" /> : <DeckMap key={deck.match.id ?? ""} deck={deck} zoom={zoom} buttons={buttons} />;
}

/** Why there is nothing to play, and what to do about it. */
export function NotReady({ clip, error }: { clip: Found; error: string }) {
  const { job, note } = useLibrary();
  const ready = library.ready(clip.file);
  let say: ReactNode = error || (ready ? "" : library.has(clip.file) ? "This game's replay hasn't been read by this version of the app yet." : "This game's replay isn't in your folder any more.");
  if (job && !ready) say = jobText(job);
  if (!say) return null;
  return (
    <div className="grid size-full place-content-center justify-items-center gap-3 p-6 text-center">
      <p className="max-w-md">{say}</p>
      {!job && note?.bad && <p className="max-w-md text-[#ff9c8c]">{note.text}</p>}
      {!ready && !job && <Button strong onClick={() => void library.fetch([clip.file])}>{library.has(clip.file) ? "Read it" : "Download and read it"}</Button>}
      {!ready && job && library.canStop && <Button onClick={() => library.cancel()}>Cancel</Button>}
    </div>
  );
}

/** The clip as a bar to drag along: a colour per view, what was dropped in grey. */
export function Scrub({ deck, className }: { deck: Deck; className?: string }) {
  useDeck(deck);
  return (
    <div className={cx("relative cursor-pointer touch-none select-none", className)} onPointerDown={(e) => dragAlong(e, (f) => deck.seek(f * deck.length))}>
      {deck.edit.map((s, i) => (
        <span key={i} className="absolute inset-y-1/4 rounded-[3px]" style={{ left: `${(s.from / deck.length) * 100}%`, width: `calc(${((s.to - s.from) / deck.length) * 100}% - 2px)`, background: s.on ? deck.colours[s.view] : "#ffffff26" }} />
      ))}
      <Playhead deck={deck} of={(_, n) => n / deck.length} className="inset-y-0 -ml-0.5 w-1 rounded-full bg-white shadow-[0_0_0_2px_#000]" />
    </div>
  );
}

/** How long a clip is, uncut. */
export const lasts = (f: Found) => `${Math.round(f.seconds)}s`;
