import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { SPEEDS, useDeck, type Deck } from "../deck";
import { clock, TEAMS } from "../match";
import { cx, dragAlong, GameMap, ItemTile, Kda, KindMark, LeadArea, Live, matchShare, Playhead, Portrait, seconds, Souls, TEAM_COLOUR, useHeld, useInSight, useMoments, Video } from "../parts";

// Look 2. The footage is the window. Everything else floats over it and leaves while you watch.

export const theatre = {
  name: "Theatre",
  colours: ["#7fe0c0", "#ff9ab5", "#e4e77a", "#c2b0ff"],
  font: '"Segoe UI Variable Display", "Segoe UI", sans-serif',
  vars: { "--bg": "#000", "--panel": "#101214", "--line": "#ffffff26", "--text": "#fff", "--dim": "#ffffffa6", "--accent": "#fff", "--on-accent": "#000" } as CSSProperties,
};

export function Theatre({ deck, search }: { deck: Deck; search: () => void }) {
  useDeck(deck);
  const [list, setList] = useState(false);
  const [idle, setIdle] = useState(false);
  const timer = useRef(0);
  const wake = () => {
    setIdle(false);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setIdle(true), 2500);
  };
  useEffect(() => {
    wake();
    const key = (e: KeyboardEvent) => {
      if (!(e.target instanceof HTMLInputElement) && !e.ctrlKey && e.key.toLowerCase() === "m") setList((v) => !v);
    };
    addEventListener("keydown", key);
    return () => {
      removeEventListener("keydown", key);
      clearTimeout(timer.current);
    };
  }, []);
  const away = idle && deck.playing && !list;
  const fade = cx("transition-opacity duration-300 motion-reduce:transition-none", away && "pointer-events-none opacity-0");
  return (
    <div className={cx("relative h-full overflow-hidden bg-black text-[14px]", away && "cursor-none")} onPointerMove={wake} onPointerDown={wake}>
      <div className="absolute inset-0" onClick={(e) => (list ? setList(false) : deck.grid && deck.hasVideo ? deck.pick(deck.viewAt(e, e.currentTarget)) : deck.toggle())}>
        {deck.hasVideo ? <Video deck={deck} show="program" /> : <GameMap deck={deck} zoom={1.6} ink={{ land: "#2c3136", edge: "#000", font: theatre.font, trail: true }} />}
      </div>

      <header className={cx("absolute inset-x-0 top-0 flex items-start gap-4 bg-linear-to-b from-black/80 to-transparent p-5 pb-16", fade, "pointer-events-none")}>
        <button onClick={() => setList(!list)} title="All moments (M)" className="pointer-events-auto rounded-full bg-white/15 px-4 py-2 font-semibold backdrop-blur-md hover:bg-white/25">Moments</button>
        <div className="max-w-[340px] pt-0.5">
          <h1 className="text-[20px] leading-6 font-semibold text-balance">{deck.moment.title}</h1>
          <p className="text-(--dim)"><Live deck={deck} text={() => deck.clock()} />{deck.moment.note && `, ${deck.moment.note}`}</p>
        </div>
      </header>

      {deck.hasVideo && (
        <div className={cx("absolute top-[84px] right-5 size-[208px] overflow-hidden rounded-full bg-black/60 p-2 backdrop-blur-md", fade)}>
          <GameMap deck={deck} ink={{ land: "#565e66", edge: "#000", font: theatre.font, small: true }} />
        </div>
      )}

      <div className={cx("absolute inset-x-0 bottom-0 bg-linear-to-t from-black via-black/75 to-transparent px-5 pt-24 pb-4", fade, "pointer-events-none")}>
        <div className="pointer-events-auto">
          {!deck.hasVideo && <Record deck={deck} />}
          <div className="mb-3 flex items-end gap-5">
            <Cast deck={deck} />
            <Build deck={deck} />
          </div>
          <Cut deck={deck} />
          <Ribbon deck={deck} />
        </div>
      </div>

      <Drawer deck={deck} open={list} close={() => setList(false)} search={search} />
    </div>
  );
}

function Record({ deck }: { deck: Deck }) {
  const r = deck.recording;
  const here = r?.id === deck.moment.id;
  return (
    <div className="mb-6 flex items-center justify-center gap-4">
      <p>{here ? `Recording view ${r!.view + 1} of ${deck.cast.length}` : "Not recorded yet, so this is the map."}</p>
      {here ? (
        <span className="h-1.5 w-40 overflow-hidden rounded-full bg-white/20"><span className="block h-full bg-white" style={{ width: `${((r!.view + r!.done) / deck.cast.length) * 100}%` }} /></span>
      ) : (
        <button disabled={!!r} onClick={() => deck.record()} className="rounded-full bg-white px-5 py-2 font-semibold text-black disabled:opacity-40">Record {deck.cast.length} views</button>
      )}
    </div>
  );
}

function Cast({ deck }: { deck: Deck }) {
  return (
    <div className="flex items-center gap-2">
      {deck.cast.map((slot, i) => {
        const on = !deck.grid && deck.stretch.view === i;
        const p = deck.match.players[slot]!;
        return (
          <button key={slot} title={`${p.name} (${i + 1})`} onClick={() => deck.pick(i)} className={cx("flex items-center gap-2.5 rounded-full p-1 transition-[background-color]", on ? "pr-4 text-black" : "bg-white/15 backdrop-blur-md hover:bg-white/25")} style={on ? { background: deck.colours[i] } : undefined}>
            <Portrait player={p} size={40} colour={deck.colours[i]} />
            {on && <span className="text-left leading-4"><b className="block font-semibold">{p.hero}</b><span className="text-[12px]">{p.name}</span></span>}
          </button>
        );
      })}
      <Pill on={deck.grid} onClick={() => deck.setGrid(!deck.grid)} title="All views (G)">All four</Pill>
    </div>
  );
}

function Pill({ on, onClick, title, children }: { on?: boolean; onClick: () => void; title?: string; children: ReactNode }) {
  return <button onClick={onClick} title={title} aria-pressed={on} className={cx("rounded-full px-4 py-2 font-semibold whitespace-nowrap backdrop-blur-md", on ? "bg-white text-black" : "bg-white/15 hover:bg-white/25")}>{children}</button>;
}

function Build({ deck }: { deck: Deck }) {
  const { player, held } = useHeld(deck);
  return (
    <div className="ml-auto flex items-center gap-4">
      <div className="text-right leading-5"><Kda deck={deck} className="block font-semibold" /><span className="text-(--dim)"><Souls deck={deck} /> souls, <span style={{ color: TEAM_COLOUR[player.team] }}>{TEAMS[player.team]}</span></span></div>
      <div className="grid grid-flow-col grid-rows-2 gap-1">{held.map((id) => <ItemTile key={id} deck={deck} id={id} size={30} round={6} />)}</div>
    </div>
  );
}

function Cut({ deck }: { deck: Deck }) {
  const strip = useRef<HTMLDivElement>(null);
  const s = deck.stretch;
  const speed = SPEEDS.indexOf(s.speed);
  return (
    <div className="flex items-center gap-3">
      <button onClick={() => deck.toggle()} aria-label={deck.playing ? "Pause" : "Play"} className="grid size-12 shrink-0 place-items-center rounded-full bg-white text-black">
        <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor">{deck.playing ? <path d="M3 2h4v14H3zM11 2h4v14h-4z" /> : <path d="M4 1.5 16 9 4 16.5z" />}</svg>
      </button>
      <div ref={strip} className="relative flex h-12 flex-1 cursor-pointer touch-none select-none" onPointerDown={(e) => dragAlong(e, (f) => deck.seek(f * deck.length))}>
        {deck.edit.map((x, k) => (
          <div key={k} className="absolute inset-y-0 flex items-center gap-2 overflow-hidden rounded-[10px] px-2.5 text-[13px] font-semibold text-black" style={{ left: `calc(${(x.from / deck.length) * 100}% + 1.5px)`, width: `calc(${((x.to - x.from) / deck.length) * 100}% - 3px)`, background: x.on ? deck.colours[x.view] : "#ffffff30", opacity: x.on ? 1 : 0.7 }}>
            {x.on ? <><Portrait player={deck.match.players[deck.cast[x.view]!]!} size={28} colour="#0003" />{x.speed !== 1 && `${x.speed}x`}</> : <span className="text-white">Dropped</span>}
          </div>
        ))}
        {deck.edit.slice(0, -1).map((x, k) => (
          <div key={k} className="absolute inset-y-0 z-10 w-3 -translate-x-1/2 cursor-col-resize" style={{ left: `${(x.to / deck.length) * 100}%` }}
            onPointerDown={(e) => { e.stopPropagation(); dragAlong(e, (f, first) => deck.moveCut(k, f * deck.length, first), false, strip.current!); }} />
        ))}
        <Playhead deck={deck} of={(_, n) => n / deck.length} className="-inset-y-1.5 z-20 -ml-0.5 w-1 rounded-full bg-white shadow-[0_0_0_2px_#000]" />
      </div>
      <Pill onClick={() => deck.split()} title="S">Split</Pill>
      <Pill onClick={() => deck.change(deck.at, { on: !s.on })} title="X">{s.on ? "Drop" : "Keep"}</Pill>
      <Pill onClick={() => deck.change(deck.at, { speed: SPEEDS[(speed + SPEEDS.length - 1) % SPEEDS.length]! })} title="Slower, then round again (J and L)">{s.speed}x</Pill>
      <span className="w-12 text-right text-(--dim) tabular-nums" title="Length of the edit">{deck.runs.toFixed(1)}s</span>
    </div>
  );
}

function Ribbon({ deck }: { deck: Deck }) {
  const [over, setOver] = useState<number | null>(null);
  const shown = deck.match.moments.filter((m) => m.kind !== "kill");
  const m = over === null ? null : deck.match.moments[over]!;
  return (
    <div className="relative mt-4 h-9">
      <LeadArea deck={deck} opacity={0.55} />
      {shown.map((x) => (
        <button key={x.id} aria-label={x.title} onPointerEnter={() => setOver(x.id)} onPointerLeave={() => setOver(null)} onClick={() => deck.open(x)} className="absolute top-1/2 -translate-1/2 p-1 hover:z-10 hover:scale-150" style={{ left: `${matchShare(deck, x.from) * 100}%`, color: x === deck.moment ? "#fff" : x.team === null ? "#ffffffa6" : TEAM_COLOUR[x.team] }}>
          <KindMark kind={x.kind} size={x === deck.moment ? 16 : 11} />
        </button>
      ))}
      {m && <div className="pointer-events-none absolute bottom-full mb-1 -translate-x-1/2 rounded-lg bg-white px-3 py-1.5 whitespace-nowrap text-black" style={{ left: `${Math.max(9, Math.min(91, matchShare(deck, m.from) * 100))}%` }}>{clock(deck.match, m.from)} <b className="font-semibold">{m.title}</b></div>}
      <Playhead deck={deck} of={(t) => matchShare(deck, t)} className="inset-y-0 w-0.5 bg-white" />
    </div>
  );
}

function Drawer({ deck, open, close, search }: { deck: Deck; open: boolean; close: () => void; search: () => void }) {
  const { list } = useMoments(deck, ["fight", "gank", "objective"]);
  return (
    <aside inert={!open} className={cx("absolute inset-y-0 left-0 z-30 flex w-[380px] flex-col bg-(--panel)/90 backdrop-blur-xl transition-transform duration-300 ease-out motion-reduce:transition-none", !open && "-translate-x-full")}>
      <div className="flex items-center justify-between p-5 pb-3"><h2 className="text-[20px] font-semibold">Moments</h2><div className="flex gap-2"><Pill onClick={search} title="Ctrl K">Search</Pill><Pill onClick={close} title="M">Close</Pill></div></div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {list.map((m) => <DrawerRow key={m.id} deck={deck} id={m.id} done={close} />)}
      </div>
    </aside>
  );
}

function DrawerRow({ deck, id, done }: { deck: Deck; id: number; done: () => void }) {
  const m = deck.match.moments[id]!;
  const on = deck.moment === m;
  const ref = useInSight(on);
  return (
    <button ref={ref} onClick={() => { deck.open(m); done(); }} className={cx("flex w-full scroll-my-24 items-center gap-3 rounded-xl px-3 py-2.5 text-left", on ? "bg-white text-black" : "hover:bg-white/10")}>
      <span className="flex -space-x-2.5">{m.people.slice(0, 3).map((s) => <Portrait key={s} player={deck.match.players[s]!} size={32} />)}</span>
      <span className="min-w-0 flex-1"><b className="block truncate font-semibold">{m.title}</b><span className={on ? "text-black/60" : "text-(--dim)"}>{clock(deck.match, m.from)}, {seconds(((m.to - m.from) / 64) * 60)}{deck.recorded.has(m.id) && ", recorded"}</span></span>
    </button>
  );
}
