import { useEffect } from "react";
import { mute } from "../player/sound";
import { useDeck, type Deck } from "../workspace/deck";
import { cuttingRoom } from "../workspace/looks/CuttingRoom";
import { clipTime, cx, Live, MuteSwitch, OverlaySwitches, Portrait, SlowSwitch, SoundPick } from "../workspace/parts";
import { NotReady, Picture, Scrub, useShowing, type Showing } from "./Stage";
import type { Found } from "./store";

const PLAIN = (deck: Deck) => {
  deck.colours = cuttingRoom.colours;
  deck.font = cuttingRoom.font;
  deck.loop = false;
};

/** A clip playing small, with its views under it. `play`: it starts by itself. */
export function Player({ clip, play = false, onOpen }: { clip: Found; play?: boolean; onOpen?: (game: Showing | null) => void }) {
  const { on, error } = useShowing(clip, PLAIN, play);
  useEffect(() => onOpen?.(on), [on]);
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      const muting = e.key.toLowerCase() === "m" && !e.ctrlKey && !e.altKey && !e.metaKey;
      if ((e.key !== " " && !muting) || (e.target as HTMLElement).closest("input, textarea, select, [role=dialog]")) return;
      e.preventDefault();
      if (!e.repeat) muting ? mute.flip() : on.deck.toggle();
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
        <SlowSwitch deck={deck} button={(label, on, next, title) => <button title={title} aria-pressed={on} onClick={(e) => { next(); e.currentTarget.blur(); }} className={cx("rounded-[3px] px-2 py-1 whitespace-nowrap", on ? "bg-[#f0f1f2] text-[#161719]" : "bg-white/10 hover:bg-white/20")}>{label}</button>} />
        <MuteSwitch deck={deck} button={(label, on, flip, title) => <button title={title} aria-pressed={on} onClick={(e) => { flip(); e.currentTarget.blur(); }} className="rounded-[3px] bg-white/10 px-2 py-1 whitespace-nowrap hover:bg-white/20">{label}</button>} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1">
        {deck.ranked.map((i) => {
          const slot = deck.cast[i]!;
          const p = deck.match.players[slot]!;
          return <button key={slot} title={`${deck.nameOf(p)}, ${p.hero}${deck.inClip(i) ? "" : ", not in the clip"}. Shift+click for a split screen, Alt+click for picture in picture.`} aria-pressed={deck.isOn(i)} onClick={(e) => deck.choose(i, e)} className="overflow-hidden rounded-[3px]" style={{ outline: `2px solid ${deck.isOn(i) ? deck.colours[i] : "transparent"}` }}><Portrait player={p} size={28} round={3} /></button>;
        })}
        <span className="ml-auto flex gap-1">
          <SoundPick deck={deck} className="max-w-36 rounded-[3px] bg-(--bg) px-2 py-1" />
          <OverlaySwitches deck={deck} button={(label, on, flip, title) => <button title={title} aria-pressed={on} onClick={(e) => { flip(); e.currentTarget.blur(); }} className={cx("rounded-[3px] px-2 py-1 whitespace-nowrap", on ? "bg-[#f0f1f2] text-[#161719]" : "bg-white/10 hover:bg-white/20")}>{label}</button>} />
        </span>
      </div>
    </div>
  );
}
