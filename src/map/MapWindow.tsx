import { useDeck, type Deck } from "../workspace/deck";
import { MapViewer } from "./site/app/map/MapViewer";
import { mapState } from "./state";

/** The scrim manager's map viewer over the whole workspace, on the match that is open. */
export function MapWindow({ deck, file }: { deck: Deck; file: string }) {
  useDeck(deck);
  const { match } = deck;
  const id = match.id === null ? file : String(match.id);
  return (
    <div className="site flex h-full flex-col bg-background text-foreground">
      <MapViewer key={id} state={mapState(match)} id={id} at={deck.tick} moments={match.moments} moment={deck.moment} opens={deck.opens} onMoment={(m) => deck.open(m)} />
    </div>
  );
}
