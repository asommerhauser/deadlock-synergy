import { useEffect } from "react";
import { useDeck, type Deck } from "../workspace/deck";
import { cuttingRoom } from "../workspace/looks/CuttingRoom";
import { clipTime, Live, Portrait } from "../workspace/parts";
import { NotReady, Picture, Scrub, useShowing, type Showing } from "./Stage";
import type { Found } from "./store";

const PLAIN = (deck: Deck) => {
  deck.colours = cuttingRoom.colours;
  deck.font = cuttingRoom.font;
  deck.loop = false;
};

/** A clip playing small, with its views under it. */
export function Player({ clip, onOpen }: { clip: Found; onOpen?: (game: Showing | null) => void }) {
  const { on, error } = useShowing(clip, PLAIN, false);
  useEffect(() => onOpen?.(on), [on]);
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== " " || (e.target as HTMLElement).closest("input, textarea, select, [role=dialog]")) return;
      e.preventDefault();
      if (!e.repeat) on.deck.toggle();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [on]);
  return (
    <div>
      <div className="relative aspect-[4/3] max-h-[52vh] w-full bg-black" onClick={() => on?.deck.toggle()}>
        {on && !error ? <Picture deck={on.deck} zoom={1.8} /> : <NotReady clip={clip} error={error} />}
      </div>
      {on && <Controls deck={on.deck} />}
    </div>
  );
}

function Controls({ deck }: { deck: Deck }) {
  useDeck(deck);
  return (
    <div className="border-b border-(--line) p-3">
      <div className="flex items-center gap-3">
        <button title="Space" onClick={(e) => { deck.toggle(); e.currentTarget.blur(); }} className="w-16 rounded-[3px] bg-[#f0f1f2] py-1 font-semibold text-[#161719]">{deck.playing ? "Pause" : "Play"}</button>
        <Scrub deck={deck} className="h-7 flex-1" />
        <Live deck={deck} text={(_, n) => clipTime(n).slice(0, -3)} className="text-(--dim)" />
      </div>
      <div className="mt-2 flex flex-wrap gap-1">
        {deck.cast.map((slot, i) => {
          const p = deck.match.players[slot]!;
          return <button key={slot} title={`${p.name}, ${p.hero}`} aria-pressed={deck.stretch.view === i} onClick={() => deck.pick(i)} className="overflow-hidden rounded-[3px]" style={{ outline: `2px solid ${deck.stretch.view === i ? deck.colours[i] : "transparent"}` }}><Portrait player={p} size={28} round={3} /></button>;
        })}
      </div>
    </div>
  );
}
