import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { SPEEDS, useDeck, type Deck } from "../deck";
import { clock, TEAMS, type Moment } from "../match";
import { clipTime, cx, dragAlong, GameMap, ItemTile, Kda, KindMark, KINDS, LeadArea, Live, matchShare, Playhead, Portrait, seconds, Souls, TEAM_COLOUR, useHeld, useInSight, useMoments, Video } from "../parts";

// Look 1. A dense editor, everything in reach: a track per player, and the cut is whichever track is lit.

export const cuttingRoom = {
  name: "Cutting room",
  colours: ["#62c7a0", "#e57a9b", "#c3cc5a", "#ab93ea"],
  font: '"Segoe UI Variable Text", "Segoe UI", sans-serif',
  vars: { "--bg": "#161719", "--panel": "#1e2022", "--line": "#303337", "--text": "#d9dbde", "--dim": "#8d9298", "--accent": "#f0f1f2", "--on-accent": "#161719" } as CSSProperties,
};

const LABELS = 132;

export function CuttingRoom({ deck, search }: { deck: Deck; search: () => void }) {
  useDeck(deck);
  return (
    <div className="grid h-full grid-cols-[272px_minmax(0,1fr)_288px] grid-rows-[minmax(0,1fr)_auto] gap-px bg-(--line) text-[12px] leading-4">
      <Moments deck={deck} search={search} />
      <section className="flex min-h-0 flex-col bg-(--bg)">
        <Monitor deck={deck} />
        <Sources deck={deck} />
      </section>
      <Inspector deck={deck} />
      <Timeline deck={deck} />
    </div>
  );
}

function Moments({ deck, search }: { deck: Deck; search: () => void }) {
  const { list, kinds, flip, words, setWords } = useMoments(deck);
  return (
    <aside className="flex min-h-0 flex-col bg-(--panel)">
      <div className="flex gap-1.5 border-b border-(--line) p-2">
        <input value={words} onChange={(e) => setWords(e.target.value)} placeholder="Filter by player, hero, team" className="min-w-0 flex-1 rounded-[3px] bg-(--bg) px-2 py-1.5 outline-none placeholder:text-(--dim) focus:ring-1 focus:ring-(--dim)" />
        <button onClick={search} title="Search everything" className="rounded-[3px] bg-(--bg) px-2 text-(--dim) hover:text-(--text)">Ctrl K</button>
      </div>
      <div className="grid grid-cols-4 border-b border-(--line)">
        {KINDS.map(({ kind, label }) => (
          <button key={kind} aria-pressed={kinds.has(kind)} onClick={() => flip(kind)} className={cx("flex flex-col items-center gap-1 py-1.5", kinds.has(kind) ? "text-(--text)" : "text-(--dim) opacity-50")}>
            <KindMark kind={kind} />
            {label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.map((m) => <Row key={m.id} deck={deck} m={m} />)}
        {!list.length && <p className="p-4 text-(--dim)">No moments match. Clear the filter or turn a kind back on.</p>}
      </div>
    </aside>
  );
}

function Row({ deck, m }: { deck: Deck; m: Moment }) {
  const on = deck.moment === m;
  const ref = useInSight(on);
  return (
    <button ref={ref} onClick={() => deck.open(m)} className={cx("flex w-full scroll-my-20 items-center gap-2 px-2.5 py-1.5 text-left", on ? "bg-(--accent) text-(--on-accent)" : "hover:bg-white/5")}>
      <span className={cx("w-8 shrink-0 tabular-nums", !on && "text-(--dim)")}>{clock(deck.match, m.from)}</span>
      <span style={{ color: m.team === null ? "currentColor" : TEAM_COLOUR[m.team] }}><KindMark kind={m.kind} /></span>
      <span className="min-w-0 flex-1 truncate">{m.title}</span>
      {deck.recorded.has(m.id) && <span title="Recorded" className="size-1.5 shrink-0 rounded-full bg-[#e5604d]" />}
    </button>
  );
}

function Monitor({ deck }: { deck: Deck }) {
  return (
    <div className="relative min-h-0 flex-1 bg-black" onClick={(e) => (deck.grid && deck.hasVideo ? deck.pick(deck.viewAt(e, e.currentTarget)) : deck.toggle())}>
      <div className="absolute inset-0">
        {deck.hasVideo ? <Video deck={deck} show="program" /> : <GameMap deck={deck} zoom={2} ink={{ land: "#3a3e44", edge: "#000", font: cuttingRoom.font, trail: true }} />}
      </div>
      {!deck.hasVideo && <NotRecorded deck={deck} />}
    </div>
  );
}

function NotRecorded({ deck }: { deck: Deck }) {
  const r = deck.recording;
  return (
    <div className="absolute inset-x-0 bottom-0 flex items-center gap-3 bg-black/70 px-3 py-2" onClick={(e) => e.stopPropagation()}>
      <span className="flex-1">{r?.id === deck.moment.id ? `Recording view ${r.view + 1} of ${deck.cast.length}` : "No video yet. This is the map."}</span>
      <button disabled={!!r} onClick={() => deck.record()} className="rounded-[3px] bg-[#e5604d] px-3 py-1.5 font-semibold text-black disabled:opacity-40">Record {deck.cast.length} views</button>
    </div>
  );
}

function Sources({ deck }: { deck: Deck }) {
  return (
    <div className="flex items-stretch gap-2 border-t border-(--line) p-2">
      {deck.cast.map((slot, i) => {
        const on = !deck.grid && deck.stretch.view === i;
        return (
          <button key={slot} onClick={() => deck.pick(i)} className="relative aspect-video h-[72px] overflow-hidden bg-black" style={{ outline: `2px solid ${on ? deck.colours[i] : "transparent"}`, outlineOffset: 1 }}>
            {deck.hasVideo ? <Video deck={deck} show={i} /> : <span className="grid size-full place-items-center text-(--dim)">No video</span>}
            <span className="absolute bottom-0 left-0 px-1.5 py-0.5 text-[11px] font-semibold text-black" style={{ background: deck.colours[i] }}>{i + 1} {deck.match.players[slot]!.hero}</span>
          </button>
        );
      })}
      <div className="ml-auto flex flex-col items-end justify-between py-0.5">
        <Live deck={deck} className="text-[20px] leading-6 font-semibold" text={(_, n) => clipTime(n)} />
        <div className="flex gap-1">
          <Tool on={deck.grid} onClick={() => deck.setGrid(!deck.grid)} title="All views (G)">Grid</Tool>
          <Tool on={deck.loop} onClick={() => deck.setLoop(!deck.loop)} title="Loop">Loop</Tool>
          <Tool on={deck.playing} onClick={() => deck.toggle()} title="Space">{deck.playing ? "Pause" : "Play"}</Tool>
        </div>
      </div>
    </div>
  );
}

function Tool({ on, onClick, title, children }: { on?: boolean; onClick: () => void; title?: string; children: ReactNode }) {
  return <button onClick={onClick} title={title} aria-pressed={on} className={cx("rounded-[3px] px-2.5 py-1", on ? "bg-(--accent) text-(--on-accent)" : "bg-(--panel) hover:bg-white/10")}>{children}</button>;
}

function Inspector({ deck }: { deck: Deck }) {
  const { player, held } = useHeld(deck);
  const [zoom, setZoom] = useState(1);
  const s = deck.stretch;
  return (
    <aside className="flex min-h-0 flex-col overflow-y-auto bg-(--panel)">
      <div className="relative aspect-square shrink-0 border-b border-(--line) bg-(--bg) p-2">
        <GameMap deck={deck} zoom={zoom} ink={{ land: "#34383d", edge: "#161719", font: cuttingRoom.font, trail: zoom > 1, small: zoom === 1 }} />
        <div className="absolute right-2 bottom-2 flex gap-1">
          {[1, 2.5].map((z) => <Tool key={z} on={zoom === z} onClick={() => setZoom(z)}>{z === 1 ? "Map" : "Fight"}</Tool>)}
        </div>
      </div>
      <div className="border-b border-(--line) p-3">
        <div className="flex items-center gap-2.5">
          <Portrait player={player} size={36} round={3} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold">{player.name}</p>
            <p className="text-(--dim)">{player.hero}, <span style={{ color: TEAM_COLOUR[player.team] }}>{TEAMS[player.team]}</span></p>
          </div>
          <div className="text-right"><Kda deck={deck} className="block" /><Souls deck={deck} className="block text-(--dim)" /></div>
        </div>
        <div className="mt-3 flex min-h-8 flex-wrap gap-1">{held.map((id) => <ItemTile key={id} deck={deck} id={id} size={32} />)}</div>
      </div>
      <div className="p-3">
        <p className="mb-2 flex justify-between"><span className="font-semibold">Stretch {deck.at + 1} of {deck.edit.length}</span><span className="text-(--dim)">{seconds(s.to - s.from)}</span></p>
        <div className="flex rounded-[3px] bg-(--bg) p-0.5">
          {SPEEDS.map((v) => <button key={v} onClick={() => deck.change(deck.at, { speed: v })} aria-pressed={s.speed === v} className={cx("flex-1 rounded-[2px] py-1 tabular-nums", s.speed === v ? "bg-(--accent) text-(--on-accent)" : "text-(--dim) hover:text-(--text)")}>{v}</button>)}
        </div>
        <div className="mt-2 grid grid-cols-3 gap-1">
          <Tool onClick={() => deck.split()} title="S">Split</Tool>
          <Tool onClick={() => deck.change(deck.at, { on: !s.on })} title="X">{s.on ? "Drop" : "Keep"}</Tool>
          <Tool onClick={() => deck.undo()} title="Ctrl Z">Undo</Tool>
        </div>
      </div>
    </aside>
  );
}

function Timeline({ deck }: { deck: Deck }) {
  const lanes = useRef<HTMLDivElement>(null);
  const share = (n: number) => `${(n / deck.length) * 100}%`;
  return (
    <section className="col-span-3 grid bg-(--panel) select-none" style={{ gridTemplateColumns: `${LABELS}px minmax(0,1fr)` }}>
      <div className="flex items-center border-b border-(--line) px-2.5 text-(--dim)">Match</div>
      <MatchStrip deck={deck} />
      <div className="flex items-center justify-between px-2.5 text-(--dim)"><span>Clip</span><span className="tabular-nums">{deck.runs.toFixed(1)}s</span></div>
      <div className="relative h-6 cursor-ew-resize border-b border-(--line)" onPointerDown={(e) => dragAlong(e, (f) => deck.seek(f * deck.length))}>
        {Array.from({ length: Math.floor(deck.length / 60) + 1 }, (_, s) => (
          <span key={s} className="absolute bottom-0 border-l border-(--dim)/50 pl-1 text-[10px] leading-3 text-(--dim) tabular-nums" style={{ left: share(s * 60), height: s % 5 ? 5 : 14 }}>{s % 5 ? "" : `${s}s`}</span>
        ))}
        <Playhead deck={deck} of={(_, n) => n / deck.length} className="top-0 bottom-0 z-10"><span className="absolute -left-[5px] bottom-0 border-x-[5px] border-t-8 border-x-transparent border-t-[#e5604d]" /></Playhead>
      </div>
      <div className="pb-2">
        {deck.cast.map((slot, i) => (
          <button key={slot} onClick={() => deck.pick(i)} className="flex h-[30px] w-full items-center gap-2 px-2.5 hover:bg-white/5">
            <span className="w-2 text-(--dim)">{i + 1}</span>
            <Portrait player={deck.match.players[slot]!} size={20} round={2} colour={deck.colours[i]} />
            <span className="truncate">{deck.match.players[slot]!.hero}</span>
          </button>
        ))}
      </div>
      <div ref={lanes} className="relative mb-2">
        {deck.cast.map((slot, i) => (
          <div key={slot} className="relative h-[30px] border-b border-(--line)/60">
            {deck.edit.map((s, k) => {
              const used = s.view === i;
              return (
                <button key={k} title={used ? undefined : `Show ${deck.match.players[slot]!.hero} here`} onClick={() => !used && deck.change(k, { view: i })}
                  className={cx("absolute inset-y-[3px] overflow-hidden px-1.5 text-left text-[11px] font-semibold text-black", !used && "opacity-0 hover:opacity-25")}
                  style={{ left: share(s.from), width: `calc(${share(s.to - s.from)} - 2px)`, background: deck.colours[i], ...(used && !s.on && { background: "transparent", border: `1px dashed ${deck.colours[i]}`, color: "var(--dim)" }) }}>
                  {used && (s.on ? (s.speed === 1 ? "" : `${s.speed}x`) : "Dropped")}
                </button>
              );
            })}
          </div>
        ))}
        {deck.edit.slice(0, -1).map((s, k) => (
          <div key={k} className="absolute inset-y-0 z-10 w-2 -translate-x-1/2 cursor-col-resize hover:bg-white/40" style={{ left: share(s.to) }}
            onPointerDown={(e) => dragAlong(e, (f, first) => deck.moveCut(k, f * deck.length, first), false, lanes.current!)} />
        ))}
        <Playhead deck={deck} of={(_, n) => n / deck.length} className="inset-y-0 z-20 w-px bg-[#e5604d]" />
      </div>
    </section>
  );
}

function MatchStrip({ deck }: { deck: Deck }) {
  return (
    <div className="relative h-11 border-b border-(--line) bg-(--bg)">
      <LeadArea deck={deck} opacity={0.35} />
      {deck.match.moments.map((m) => (
        <button key={m.id} title={`${clock(deck.match, m.from)} ${m.title}`} onClick={() => deck.open(m)} className={cx("absolute -translate-x-1/2 p-0.5 hover:z-10 hover:scale-150", m.kind === "kill" ? "bottom-0" : m.kind === "gank" ? "top-[16px]" : "top-0")}
          style={{ left: `${matchShare(deck, m.from) * 100}%`, color: m.team === null ? "#fff" : TEAM_COLOUR[m.team] }}>
          <KindMark kind={m.kind} size={m.kind === "kill" ? 7 : 11} />
        </button>
      ))}
      <Playhead deck={deck} of={(t) => matchShare(deck, t)} className="inset-y-0 w-px bg-[#e5604d]" />
    </div>
  );
}
