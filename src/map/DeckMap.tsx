import { Fragment, useMemo, useRef, type ReactNode } from "react";
import { useDeck, useFrame, type Deck } from "../workspace/deck";
import { placeAt } from "../workspace/match";
import { Live } from "../workspace/parts";
import type { Drawing } from "./site/app/map/Draw";
import { MapCanvas, type Home, type Layers, type Mark } from "./site/app/map/MapCanvas";
import { useHeroes } from "./site/app/stats/heroes";
import { cn } from "./site/lib/utils";
import { mapState } from "./state";

// The map in the workspace's looks: the same one as the map window, on the deck's clock, with the clip's players
// ringed in the colours of their views and everyone else dimmed. Enemies the side on screen couldn't see are left out,
// unless that is switched off.

const LAYERS: Layers = { boxes: true, waves: true, denies: true, buys: false, names: true, trails: true };
/** Ground kept in view round a fight, in the game's units. */
const ROOM = 6000;
const none = () => undefined;
/** Drawing is for the map window. */
const undrawn: Drawing = { on: false, setOn: none, tool: "pen", setTool: none, color: "ink", setColor: none, width: 3.5, setWidth: none, store: { current: { past: [], shapes: [], future: [] } }, change: none, undo: none, redo: none };

/** Whose sight the maps are kept to. Nothing for a match whose replay was read without it. */
export function FogSwitch({ deck, button }: { deck: Deck; button: (label: string, on: boolean, pick: () => void, title: string) => ReactNode }) {
  if (!mapState(deck).sight) return null;
  const side = (team: 0 | 1) => [team, deck.sides[team], `Only what ${deck.sides[team]} could see, whoever is on screen`] as const;
  const choices = [["player", "Player", "Only what the team of the player on screen could see (V)"], side(0), side(1), ["all", "Off", "Everyone on the map (V)"]] as const;
  return (
    <>
      <span className="self-center px-1 text-(--dim)">Fog</span>
      {choices.map(([sight, label, title]) => <Fragment key={sight}>{button(label, deck.sight === sight, () => deck.setSight(sight), title)}</Fragment>)}
    </>
  );
}

/** `zoom` 1 is all of the map; closer in it is centred on the moment. `bare`: a small one, without names, trails or buttons.
 *  A click on a player whose view is recorded goes to it, then calls `onPicked`. */
export function DeckMap({ deck, zoom = 1, bare, buttons = !bare, onPicked }: { deck: Deck; zoom?: number; bare?: boolean; buttons?: boolean; onPicked?: () => void }) {
  useDeck(deck);
  const state = mapState(deck);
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
  // Those who were pulled in have their colour too.
  const lit = deck.inOrder.join();
  const cast = useMemo(() => new Map(lit.split(",").filter(Boolean).map((i) => [deck.cast[Number(i)]!, colours[Number(i)]!])), [deck, moment, lit, colours]);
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
  const picks = new Set(deck.cast.filter((_, i) => deck.hasView(i)));
  const pick = (slot: number) => {
    deck.pick(deck.cast.indexOf(slot));
    onPicked?.();
  };
  const pressed = useRef({ x: 0, y: 0 });
  return (
    <div
      className={cn("site relative size-full", !buttons && "[&_button]:hidden")}
      onPointerDownCapture={(e) => (pressed.current = { x: e.clientX, y: e.clientY })}
      onClick={(e) => {
        // A click is the look's (play, close the list); moving the map or a press on its buttons isn't one.
        if (Math.hypot(e.clientX - pressed.current.x, e.clientY - pressed.current.y) > 4 || (e.target as HTMLElement).closest("button")) e.stopPropagation();
      }}
    >
      <MapCanvas state={state} tick={tick} heroes={heroes} layers={layers} control={false} fog={state.sight ? deck.fog : null} drawing={undrawn} marks={marks} focus={focus} onHover={none} picks={picks} onPick={pick} cast={cast} home={home} />
      <span title="Game time" className="pointer-events-none absolute top-2 left-1/2 z-10 -translate-x-1/2 rounded-[3px] bg-black/70 px-2 py-0.5 text-[13px] leading-5 font-semibold text-white"><Live deck={deck} text={() => deck.clock()} /></span>
    </div>
  );
}
