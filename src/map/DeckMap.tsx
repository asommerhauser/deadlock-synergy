import { useMemo, useRef } from "react";
import { useDeck, useFrame, type Deck } from "../workspace/deck";
import { placeAt } from "../workspace/match";
import type { Drawing } from "./site/app/map/Draw";
import { MapCanvas, type Home, type Layers, type Mark } from "./site/app/map/MapCanvas";
import { useHeroes } from "./site/app/stats/heroes";
import { cn } from "./site/lib/utils";
import { mapState } from "./state";

// The map in the workspace's looks: the same one as the map window, on the deck's clock, with the clip's players
// ringed in the colours of their views and everyone else dimmed.

const LAYERS: Layers = { boxes: true, waves: true, denies: true, buys: false, names: true, trails: true };
/** Ground kept in view round a fight, in the game's units. */
const ROOM = 6000;
const none = () => undefined;
/** Drawing is for the map window. */
const undrawn: Drawing = { on: false, setOn: none, tool: "pen", setTool: none, color: "ink", setColor: none, width: 3.5, setWidth: none, store: { current: { past: [], shapes: [], future: [] } }, change: none, undo: none, redo: none };

/** `zoom` 1 is all of the map; closer in it is centred on the moment. `bare`: a small one, without names, trails or buttons. */
export function DeckMap({ deck, zoom = 1, light, bare, buttons = !bare }: { deck: Deck; zoom?: number; light?: boolean; bare?: boolean; buttons?: boolean }) {
  useDeck(deck);
  const state = mapState(deck.match);
  const heroes = useHeroes();
  const tick = useRef(deck.tick);
  const marks = useRef<Mark[]>([]);
  const focus = useRef<number | null>(null);
  useFrame(deck, (t) => {
    tick.current = t;
    focus.current = deck.player.slot;
  });
  focus.current = deck.player.slot;
  const { moment, colours } = deck;
  const cast = useMemo(() => new Map(moment.people.map((slot, i) => [slot, colours[i]!])), [moment, colours]);
  const home = useMemo((): Home => {
    if (zoom === 1) return { zoom: 1, x: 0, y: 0 };
    const { match } = deck;
    const at = (slot: number, tick: number) => placeAt(match, match.players[slot]!, tick);
    // Round where its people fell, not as close in when that was all over the place.
    const fell = match.deaths.filter(([tick, slot]) => tick >= moment.from && tick <= moment.to && moment.people.includes(slot)).map(([tick, slot]) => at(slot, tick));
    if (fell.length) {
      const [x, y] = ([0, 1] as const).map((axis) => [Math.min(...fell.map((s) => s[axis])), Math.max(...fell.map((s) => s[axis]))] as const) as [readonly [number, number], readonly [number, number]];
      const fits = (match.bounds[2] - match.bounds[0]) / (Math.max(x[1] - x[0], y[1] - y[0]) + ROOM);
      return { zoom: Math.max(1.01, Math.min(zoom, fits)), x: (x[0] + x[1]) / 2, y: (y[0] + y[1]) / 2 };
    }
    // Nobody did: where its people are late enough into it that they have got there. The middle one of them each way,
    // so somebody far off doesn't pull it away from the rest.
    const spots = moment.people.map((slot) => at(slot, moment.from + (moment.to - moment.from) * 0.6));
    const middle = (axis: 0 | 1) => spots.map((s) => s[axis]).sort((a, b) => a - b)[Math.floor(spots.length / 2)] ?? 0;
    return { zoom, x: middle(0), y: middle(1) };
  }, [deck, moment, zoom]);
  const layers = useMemo(() => ({ ...LAYERS, names: !bare, trails: !bare }), [bare]);
  const pressed = useRef({ x: 0, y: 0 });
  return (
    <div
      className={cn("site size-full", light && "light", !buttons && "[&_button]:hidden")}
      onPointerDownCapture={(e) => (pressed.current = { x: e.clientX, y: e.clientY })}
      onClick={(e) => {
        // A click is the look's (play, close the list); moving the map or a press on its buttons isn't one.
        if (Math.hypot(e.clientX - pressed.current.x, e.clientY - pressed.current.y) > 4 || (e.target as HTMLElement).closest("button")) e.stopPropagation();
      }}
    >
      <MapCanvas state={state} tick={tick} heroes={heroes} layers={layers} control={false} fog={null} drawing={undrawn} marks={marks} focus={focus} onHover={none} cast={cast} home={home} />
    </div>
  );
}
