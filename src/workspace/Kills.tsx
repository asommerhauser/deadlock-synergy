import { useMemo } from "react";
import { ChevronRight } from "lucide-react";
import { FPS } from "../player/view";
import { useDeck, type Deck } from "./deck";
import { clock, type Player } from "./match";
import { cx, Portrait } from "./parts";
import { Grip, useSize } from "./sizes";

// Who kills and who dies in the clip that is open, to choose whose view is worth recording or watching.

/** Seconds before a death that a click on it goes to. */
const BEFORE = 3;

export function Kills({ deck }: { deck: Deck }) {
  useDeck(deck);
  const tall = useSize("cutting.kills");
  const { match, moment } = deck;
  const { fell, tally } = useMemo(() => {
    const fell = match.deaths.filter(([tick]) => tick >= moment.from && tick <= moment.to).sort((a, b) => a[0] - b[0]);
    const tally = match.players
      .map((p) => ({ p, kills: fell.filter(([, , by]) => by === p.slot).length, deaths: fell.filter(([, who]) => who === p.slot).length }))
      .filter((t) => t.kills || t.deaths)
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    return { fell, tally };
  }, [match, moment]);
  const pick = (p: Player) => deck.pick(deck.cast.indexOf(p.slot));
  const button = (p: Player, dead = false) => (
    <button onClick={() => pick(p)} title={`Show ${deck.nameOf(p)} (${p.hero})`} className="flex min-w-0 flex-1 items-center gap-1.5 rounded-[3px] p-0.5 text-left hover:bg-white/10">
      <span className={cx("shrink-0", dead && "opacity-50 grayscale")}><Portrait player={p} size={18} round={2} /></span>
      <span className={cx("truncate", dead && "text-(--dim)")}>{deck.nameOf(p)}</span>
    </button>
  );
  return (
    <section aria-label="Kills in this clip" className={cx("relative flex min-h-[29px] flex-col border-t border-(--line)", tall.px === null && "max-h-[min(25%,180px)]")} style={{ height: tall.px ?? undefined }}>
      {/* 29: down to its title. */}
      <Grip size={tall} edge="top" min={29} max={0.75} />
      <span className="pointer-events-none absolute top-0.5 left-1/2 h-[3px] w-8 -translate-x-1/2 rounded-full bg-(--dim)/60" aria-hidden />
      <p className="flex shrink-0 justify-between px-2.5 pt-2 pb-1 font-semibold">Kills in this clip <span className="font-normal text-(--dim) tabular-nums">{fell.length}</span></p>
      <div className="min-h-0 flex-1 overflow-y-auto pb-1.5">
        {!fell.length && <p className="px-2.5 text-(--dim)">Nobody dies in this clip.</p>}
        {tally.length > 0 && (
          <div className="mx-1.5 mb-1 border-b border-(--line) pb-1">
            {tally.map(({ p, kills, deaths }) => (
              <div key={p.slot} className="flex items-center gap-1">
                {button(p)}
                <span className={cx("w-12 text-right tabular-nums", !kills && "text-(--dim)")}>{kills} {kills === 1 ? "kill" : "kills"}</span>
                <span className={cx("w-14 pr-1 text-right tabular-nums", deaths ? "text-[#ff7a66]" : "text-(--dim)")}>{deaths} {deaths === 1 ? "death" : "deaths"}</span>
              </div>
            ))}
          </div>
        )}
        {fell.map(([tick, who, by]) => (
          <div key={`${tick}-${who}`} className="flex items-center gap-1 px-1.5">
            <button onClick={() => deck.seek(Math.max(0, deck.frameOf(tick) - BEFORE * FPS))} title={`Go to ${BEFORE} seconds before this`} className="w-9 shrink-0 rounded-[3px] px-1 py-0.5 text-left text-(--dim) tabular-nums hover:bg-white/10 hover:text-(--text)">{clock(match, tick)}</button>
            {match.players[by] ? button(match.players[by]) : <span className="min-w-0 flex-1 truncate p-0.5 text-(--dim)">No player</span>}
            <ChevronRight className="size-3 shrink-0 text-(--dim)" aria-label="killed" />
            {button(match.players[who]!, true)}
          </div>
        ))}
      </div>
    </section>
  );
}
