import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { SPEEDS, useDeck, useFrame, type Deck } from "../deck";
import { clock, itemsAt, statsAt, TEAMS, type Moment } from "../match";
import { clipTime, cx, dragAlong, GameMap, ItemTile, KindMark, Live, Playhead, Portrait, seconds, thousands, useInSight, Video } from "../parts";

// Look 3. For going over a match with a team: the match runs down the side, Amber's moments on the left of the
// line and Sapphire's on the right. The map is as big as the video, and the cut reads as a list.

const INK = ["#a4640a", "#1f56b8"] as const;

export const coachBoard = {
  name: "Coach's board",
  colours: ["#3fae86", "#de6a92", "#b3ad2c", "#9379de"],
  font: 'Bahnschrift, "Segoe UI", sans-serif',
  vars: { "--bg": "#dfe3e4", "--panel": "#f5f7f7", "--line": "#b9c0c3", "--text": "#1a2226", "--dim": "#59666c", "--accent": "#1a2226", "--on-accent": "#f5f7f7", colorScheme: "light" } as CSSProperties,
};

export function CoachBoard({ deck, search }: { deck: Deck; search: () => void }) {
  useDeck(deck);
  const [zoom, setZoom] = useState(1.8);
  const m = deck.moment;
  return (
    <div className="grid h-full grid-cols-[clamp(300px,26vw,372px)_minmax(0,1fr)_minmax(0,1.15fr)] bg-(--bg) text-[14px] leading-5">
      <Spine deck={deck} search={search} />
      <section className="flex min-h-0 flex-col border-x border-(--line)">
        <div className="flex items-end justify-between gap-3 px-5 pt-4 pb-2">
          <div className="min-w-0">
            <h1 className="text-[26px] leading-8 font-semibold text-balance">{m.title}</h1>
            <p className="text-(--dim)">{clock(deck.match, m.from)} to {clock(deck.match, m.to)}{m.note && `, ${m.note}`}</p>
          </div>
          <Btn onClick={() => setZoom(zoom === 1 ? 1.8 : 1)}>{zoom === 1 ? "Zoom in" : "Whole map"}</Btn>
        </div>
        <div className="min-h-0 flex-1 px-2"><GameMap deck={deck} zoom={zoom} ink={{ land: "#b7c0c3", edge: "#f5f7f7", font: coachBoard.font, trail: true }} /></div>
        <Cards deck={deck} />
      </section>
      <section className="flex min-h-0 flex-col gap-4 overflow-y-auto bg-(--panel) p-5">
        <Screen deck={deck} />
        <Script deck={deck} />
        <Notes key={m.id} deck={deck} />
      </section>
    </div>
  );
}

function Btn({ on, onClick, title, children, disabled }: { on?: boolean; onClick: () => void; title?: string; children: ReactNode; disabled?: boolean }) {
  return <button disabled={disabled} onClick={onClick} title={title} aria-pressed={on} className={cx("border border-(--text) px-3 py-1 whitespace-nowrap disabled:opacity-40", on ? "bg-(--accent) text-(--on-accent)" : "hover:bg-black/8")}>{children}</button>;
}

const PER_MINUTE = 58;
const ROW = 22;

function Spine({ deck, search }: { deck: Deck; search: () => void }) {
  const { match } = deck;
  const y = (tick: number) => ((tick - match.first) / match.tps / 60) * PER_MINUTE + 14;
  // A line of text each, pushed down when two on one side would touch.
  const rows = useMemo(() => {
    const free = [0, 0];
    return match.moments.filter((m) => m.kind !== "kill").map((m) => {
      const side = m.team ?? 0;
      const top = Math.max(y(m.from) - ROW / 2, free[side]!);
      free[side] = top + ROW;
      return { m, side, top };
    });
  }, [match]);
  const height = Math.max(y(match.last), ...rows.map((r) => r.top + ROW)) + 20;
  const minutes = Math.floor((match.last - match.first) / match.tps / 60 / 5);
  return (
    <nav className="flex min-h-0 flex-col bg-(--panel)">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center border-b border-(--line) px-4 py-3">
        <b className="text-[17px] font-semibold" style={{ color: INK[0] }}>{TEAMS[0]}</b>
        <button onClick={search} className="border border-(--line) px-3 py-0.5 text-(--dim) hover:text-(--text)">Search, Ctrl K</button>
        <b className="text-right text-[17px] font-semibold" style={{ color: INK[1] }}>{TEAMS[1]}</b>
      </div>
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        <div className="relative" style={{ height }}>
          <div className="absolute inset-y-0 left-1/2 w-px bg-(--line)" />
          {Array.from({ length: minutes + 1 }, (_, i) => (
            <span key={i} className="absolute left-1/2 z-10 -translate-1/2 bg-(--panel) px-1 text-[12px] text-(--dim) tabular-nums" style={{ top: 14 + i * 5 * PER_MINUTE }}>{i * 5}:00</span>
          ))}
          {match.deaths.map(([tick, slot], i) => (
            <span key={i} title={`${match.players[slot]!.hero} died`} className="absolute left-1/2 h-0.5 w-2" style={{ top: y(tick), background: INK[match.players[slot]!.team === 0 ? 1 : 0], marginLeft: match.players[slot]!.team === 0 ? 1 : -8 }} />
          ))}
          {rows.map((r) => <SpineRow key={r.m.id} deck={deck} {...r} />)}
          <Now deck={deck} y={y} />
        </div>
      </div>
    </nav>
  );
}

function SpineRow({ deck, m, side, top }: { deck: Deck; m: Moment; side: number; top: number }) {
  const on = deck.moment === m;
  const ref = useInSight(on);
  return (
    <button ref={ref} title={`${clock(deck.match, m.from)} ${m.title}${m.note ? `, ${m.note}` : ""}`} onClick={() => deck.open(m)}
      className={cx("absolute flex scroll-my-24 w-[calc(50%-14px)] items-center gap-1.5 px-2 text-[13px] whitespace-nowrap", side ? "right-0" : "left-0 flex-row-reverse text-right", on ? "bg-(--accent) text-(--on-accent)" : "hover:bg-black/8")}
      style={{ top, height: ROW }}>
      <span style={{ color: on ? undefined : m.team === null ? "var(--dim)" : INK[side] }}><KindMark kind={m.kind} size={11} /></span>
      <span className={cx("min-w-0 truncate", (m.kind === "fight" || m.ok) && "font-semibold")}>{m.title.replace(" lane", "")}</span>
    </button>
  );
}

function Now({ deck, y }: { deck: Deck; y: (tick: number) => number }) {
  const [top, setTop] = useState(0);
  useFrame(deck, (t) => setTop(Math.round(y(t))));
  return <div className="pointer-events-none absolute left-1/2 z-20 size-2.5 -translate-1/2 rounded-full bg-[#d2382a]" style={{ top }} />;
}

function Cards({ deck }: { deck: Deck }) {
  return (
    <div className="grid grid-cols-2 border-t border-(--line)">
      {deck.cast.map((slot, i) => <Card key={slot} deck={deck} slot={slot} i={i} />)}
    </div>
  );
}

function Card({ deck, slot, i }: { deck: Deck; slot: number; i: number }) {
  const p = deck.match.players[slot]!;
  const on = deck.stretch.view === i;
  const [held, setHeld] = useState<number[]>([]);
  useFrame(deck, (t) => {
    const now = itemsAt(p, t);
    setHeld((was) => (was.join() === now.join() ? was : now));
  });
  return (
    <button onClick={() => deck.pick(i)} className={cx("flex gap-2.5 border-(--line) p-3 text-left odd:border-r nth-[n+3]:border-t", on ? "bg-(--panel)" : "hover:bg-(--panel)/60")} style={{ boxShadow: on ? `inset 0 4px ${deck.colours[i]}` : undefined }}>
      <Portrait player={p} size={38} round={0} colour={deck.colours[i]} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap justify-between gap-x-2"><b className="font-semibold whitespace-nowrap" style={{ color: INK[p.team] }}>{i + 1}. {p.hero}</b><Live deck={deck} className="text-(--dim)" text={(t) => { const s = statsAt(deck.match, p, t); return `${s.kills}/${s.deaths}/${s.assists}  ${thousands(s.souls)}`; }} /></span>
        <span className="mt-1.5 flex h-[42px] flex-wrap content-start gap-0.5 overflow-hidden">{held.map((id) => <ItemTile key={id} deck={deck} id={id} size={20} round={0} />)}</span>
      </span>
    </button>
  );
}

function Screen({ deck }: { deck: Deck }) {
  const r = deck.recording;
  const here = r?.id === deck.moment.id;
  return (
    <div>
      <div className="relative aspect-video bg-black" onClick={(e) => deck.hasVideo && (deck.grid ? deck.pick(deck.viewAt(e, e.currentTarget)) : deck.toggle())}>
        {deck.hasVideo ? <Video deck={deck} show="program" /> : (
          <div className="absolute inset-0 grid place-content-center justify-items-center gap-3 text-center text-white">
            <p>{here ? `Recording view ${r!.view + 1} of ${deck.cast.length}` : "No video of this one yet. The map still plays."}</p>
            <button disabled={!!r} onClick={() => deck.record()} className="bg-white px-4 py-1.5 font-semibold text-black disabled:opacity-40">Record {deck.cast.length} views</button>
          </div>
        )}
      </div>
      <div className="mt-2.5 flex items-center gap-1.5">
        <Btn on onClick={() => deck.toggle()} title="Space">{deck.playing ? "Pause" : "Play"}</Btn>
        <Btn on={deck.grid} onClick={() => deck.setGrid(!deck.grid)} title="G">All views</Btn>
        <Btn on={deck.loop} onClick={() => deck.setLoop(!deck.loop)}>Loop</Btn>
        <Live deck={deck} className="ml-auto text-[17px]" text={(_, n) => `${clipTime(n)}`} />
      </div>
    </div>
  );
}

function Script({ deck }: { deck: Deck }) {
  return (
    <div>
      <div className="relative h-7 cursor-ew-resize touch-none select-none" onPointerDown={(e) => dragAlong(e, (f) => deck.seek(f * deck.length))}>
        {deck.edit.map((s, k) => <span key={k} className="absolute inset-y-1.5" style={{ left: `${(s.from / deck.length) * 100}%`, width: `calc(${((s.to - s.from) / deck.length) * 100}% - 2px)`, background: s.on ? deck.colours[s.view] : "var(--line)" }} />)}
        <Playhead deck={deck} of={(_, n) => n / deck.length} className="inset-y-0 -ml-px w-0.5 bg-(--text)" />
      </div>
      <ol className="mt-1 border-t border-(--line)">
        {deck.edit.map((s, k) => (
          <li key={k} className={cx("flex items-center gap-2 border-b border-(--line) py-1", deck.at === k && "bg-(--bg)", !s.on && "text-(--dim)")}>
            <button onClick={() => deck.seek(s.from)} className="flex flex-1 items-center gap-2 pl-2 text-left">
              <span className="w-24 tabular-nums">{seconds(s.from)} to {seconds(s.to)}</span>
              <span className="size-3" style={{ background: deck.colours[s.view] }} />
              <span className={cx("font-semibold", !s.on && "line-through")}>{deck.match.players[deck.cast[s.view]!]!.hero}</span>
            </button>
            <select aria-label="Speed" value={s.speed} onChange={(e) => deck.change(k, { speed: Number(e.target.value) })} className="border border-(--line) bg-(--panel) px-1 py-0.5">{SPEEDS.map((v) => <option key={v} value={v}>{v}x</option>)}</select>
            <button onClick={() => deck.change(k, { on: !s.on })} className="w-14 px-2 text-(--dim) hover:text-(--text)">{s.on ? "Drop" : "Keep"}</button>
          </li>
        ))}
      </ol>
      <div className="mt-2.5 flex items-center gap-1.5">
        <Btn onClick={() => deck.split()} title="S">Split here</Btn>
        <Btn disabled={!deck.canUndo} onClick={() => deck.undo()} title="Ctrl Z">Undo</Btn>
        <span className="ml-auto text-(--dim)">Plays for {deck.runs.toFixed(1)}s</span>
      </div>
    </div>
  );
}

const notes = new Map<number, string>();

function Notes({ deck }: { deck: Deck }) {
  return (
    <label className="flex min-h-28 flex-1 flex-col gap-1.5">
      <span className="font-semibold">Notes for the team</span>
      <textarea defaultValue={notes.get(deck.moment.id)} onChange={(e) => notes.set(deck.moment.id, e.target.value)} placeholder="What should have happened here?" className="flex-1 resize-none border border-(--line) bg-white p-3 outline-none placeholder:text-(--dim) focus:border-(--text)" />
    </label>
  );
}
