import { useEffect, useState } from "react";
import { setFullscreen } from "../app/backend";
import { Scrub } from "../clips/Stage";
import { useDeck, type Deck } from "../workspace/deck";
import { clipTime, cx, Live, Portrait } from "../workspace/parts";
import { DeckMap, FogSwitch } from "./DeckMap";

/** The moment's map over the whole screen. Picking a player whose view is recorded goes to that view. */
export function FullMap({ deck, close }: { deck: Deck; close: () => void }) {
  useDeck(deck);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    void setFullscreen(true).catch(() => undefined);
    return () => void setFullscreen(false).catch(() => undefined);
  }, []);
  const button = (on = false) => cx("rounded-[3px] px-3 py-1.5 whitespace-nowrap", on ? "bg-(--accent) text-(--on-accent)" : "bg-(--line)/50 hover:bg-(--line)");
  const recorded = deck.cast.map((slot, i) => ({ slot, i })).filter(({ i }) => deck.hasView(i));
  return (
    <div role="region" aria-label="Full screen map" className="fixed inset-0 z-40 flex flex-col bg-(--bg) text-[13px] text-(--text)">
      <div className="min-h-0 flex-1"><DeckMap deck={deck} zoom={zoom} onPicked={close} /></div>
      <div className="flex flex-wrap items-center gap-2 border-t border-(--line) bg-(--panel) p-2">
        <button onClick={() => deck.toggle()} title="Space" className={cx(button(true), "w-16")}>{deck.playing ? "Pause" : "Play"}</button>
        <Scrub deck={deck} className="h-8 min-w-60 flex-1" />
        <Live deck={deck} className="text-[15px]" text={(_, n) => clipTime(n)} />
        {recorded.map(({ slot, i }) => {
          const p = deck.match.players[slot]!;
          return (
            <button key={slot} onClick={() => { deck.pick(i); close(); }} title={`Go to ${deck.nameOf(p)}'s view`} className={cx(button(), "flex items-center gap-1.5 py-1 pl-1")}>
              <Portrait player={p} size={24} round={3} colour={deck.colours[i]} />{p.hero}
            </button>
          );
        })}
        <button onClick={() => setZoom(zoom === 1 ? 2.5 : 1)} className={button()}>{zoom === 1 ? "Fight" : "Whole map"}</button>
        <div role="group" aria-label="Fog of war" className="flex items-center gap-1 empty:hidden">
          <FogSwitch deck={deck} button={(label, on, pick, title) => <button onClick={pick} aria-pressed={on} title={title} className={button(on)}>{label}</button>} />
        </div>
        <button onClick={close} title="Esc or F" className={button()}>Close</button>
      </div>
    </div>
  );
}
