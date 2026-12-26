import { useMemo, useState } from "react";
import { Skull } from "lucide-react";
import { LANES } from "../replay/site/lanes";
import { statAt } from "../map/site/app/map/state";
import { mapState } from "../map/state";
import { useDeck, useFrame, type Deck } from "./deck";
import { inBar, playedLane, type Player } from "./match";
import { cx, Portrait, TEAM_COLOUR } from "./parts";

/** The share of full health under which a bar turns red. */
const LOW = 0.3;

/** Everyone's health at the clock's place, a side each in the order of the game's top bar. Both sides are always there, whatever the fog or the team switch leaves out. */
export function HealthBars({ deck }: { deck: Deck }) {
  useDeck(deck);
  return (
    <div role="group" aria-label="Health" className="@container shrink-0 border-b border-(--line) bg-(--panel) px-2 py-1.5 select-none">
      <div className="grid gap-2 @min-[760px]:grid-cols-2">
        {([0, 1] as const).map((side) => (
          <div key={side} role="group" aria-label={deck.sides[side]} className="min-w-0 rounded-[4px] border-t-2 px-1.5 pt-1 pb-1"
            style={{ borderColor: TEAM_COLOUR[side], background: `color-mix(in oklab, ${TEAM_COLOUR[side]} 9%, transparent)` }}>
            <div className="mb-0.5 flex items-center gap-1.5 text-[11px] leading-4 font-semibold" style={{ color: TEAM_COLOUR[side] }}>
              {deck.logos[side] && <img src={deck.logos[side]} alt="" className="size-4 shrink-0 object-contain" />}
              <span className="truncate">{deck.sides[side]}</span>
            </div>
            <div className="grid grid-cols-6 gap-1">
              {inBar(deck.match, side).map((p) => <Health key={p.slot} deck={deck} player={p} />)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Health({ deck, player }: { deck: Deck; player: Player }) {
  const [{ hp, max, left }, setNow] = useState<{ hp: number; max: number; /** Seconds until they are back, "" when they never are, null when alive. */ left: number | "" | null }>({ hp: 0, max: 0, left: null });
  useFrame(deck, (tick) => {
    const state = mapState(deck);
    const of = state.players[player.slot]!;
    const down = player.dead.find(([a, b]) => a <= tick && (b === null || b > tick));
    const next = {
      hp: down ? 0 : Math.max(0, statAt(state, of, "hp", tick)),
      max: statAt(state, of, "max_hp", tick),
      left: !down ? null : down[1] === null ? "" as const : Math.ceil((down[1] - tick) / deck.match.tps),
    };
    setNow((was) => (was.hp === next.hp && was.max === next.max && was.left === next.left ? was : next));
  });
  const i = deck.cast.indexOf(player.slot);
  const on = deck.isOn(i);
  const lane = useMemo(() => LANES.find((l) => l.id === playedLane(deck.match, player)), [deck.match, player]);
  const part = max > 0 ? Math.min(1, hp / max) : 0;
  const dead = left !== null;
  const says = dead ? `dead${left === "" ? "" : `, back in ${left}s`}` : `${hp.toLocaleString()} / ${max.toLocaleString()} health`;
  return (
    <button onClick={(e) => deck.choose(i, e)} aria-pressed={on} aria-label={`${player.hero}, ${says}`} title={`${deck.nameOf(player)} (${player.hero})${lane ? `, ${lane.name} lane` : ""}: ${says}. Shift+click for a split screen.`}
      className={cx("flex min-w-0 items-center gap-1.5 rounded-[3px] p-0.5 text-left", on ? "bg-white/15" : "hover:bg-white/5")}>
      <span className={cx("shrink-0", dead && "opacity-40 grayscale")}><Portrait player={player} size={26} round={3} colour={deck.colours[i]} /></span>
      <span className="min-w-0 flex-1">
        <span className="flex h-3.5 items-center gap-1 text-[11px] leading-none font-semibold tabular-nums">
          {lane && <span className="size-1.5 shrink-0 rounded-[1px]" style={{ background: lane.color }} aria-hidden />}
          {dead ? <><Skull className="size-3 shrink-0 text-[#ff7a66]" aria-hidden />{left !== "" && `${left}s`}</> : hp}
        </span>
        <span className="mt-0.5 block h-2 overflow-hidden rounded-[2px] bg-black/60">
          <span className="block h-full transition-[width] duration-200 motion-reduce:transition-none" style={{ width: `${part * 100}%`, background: part < LOW ? "#f0523f" : TEAM_COLOUR[player.team] }} />
        </span>
      </span>
    </button>
  );
}
