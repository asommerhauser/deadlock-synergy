import { useMemo, useState } from "react";
import { clips } from "../clips/store";
import { useDeck, type Deck } from "../workspace/deck";
import { ClipStrip } from "./ClipStrip";
import type { Range } from "./range";
import { MapViewer } from "./site/app/map/MapViewer";
import { mapState } from "./state";

/** The scrim manager's map viewer over the whole workspace, on the match that is open. What is this app's own is in a strip under it. */
export function MapWindow({ deck, file, close }: { deck: Deck; file: string; close: () => void }) {
  useDeck(deck);
  const [range, setRange] = useState<Range | null>(null);
  const { match, logos } = deck;
  const id = match.id === null ? file : String(match.id);
  const plain = mapState(deck);
  // With the teams' logos, as the site has them. The other maps have no place for them.
  const state = useMemo(() => {
    const side = (i: 0 | 1) => ({ ...plain.sides[i], ...(logos[i] && { logo: <img src={logos[i]} alt="" className="size-6 shrink-0 rounded-md object-cover" /> }) });
    return { ...plain, sides: [side(0), side(1)] as typeof plain.sides };
  }, [plain, logos]);
  return (
    <div className="site flex h-full flex-col bg-background text-foreground">
      <MapViewer key={id} state={state} id={id} title={clips.gameLabel(file)} at={deck.tick} moment={deck.moment} opens={deck.opens} range={range} onBack={close}>
        {(play, go) => <ClipStrip deck={deck} file={file} state={state} play={play} range={range} setRange={setRange} onShow={(m) => (m === deck.moment ? go(m) : deck.open(m))} close={close} />}
      </MapViewer>
    </div>
  );
}
