import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointer, type ReactNode } from "react";
import { FPS } from "../player/view";
import { useDeck, useFrame, type Deck } from "./deck";
import { clock, itemsAt, statsAt, TEAMS, type Kind, type Moment, type Player } from "./match";

/** As the map has them (src/map/site.css, --chart-4 and --chart-2). */
export const TEAM_COLOUR = ["oklch(0.8 0.14 75)", "oklch(0.72 0.13 200)"] as const;
export const SLOT_COLOUR = { weapon: "#c98232", vitality: "#6f9a3a", spirit: "#8d63b8" } as const;
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");
export const thousands = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

export function Video({ deck, show, className, style }: { deck: Deck; show: "program" | number; className?: string; style?: CSSProperties }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => deck.addSurface({ canvas: ref.current!, show }), [deck, show]);
  return <canvas ref={ref} className={cx("block size-full", className)} style={style} />;
}

/** Text that follows the clock. */
export function Live({ deck, text, className }: { deck: Deck; text: (tick: number, frame: number) => string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useFrame(deck, (t, n) => {
    const s = text(t, n);
    if (ref.current && ref.current.textContent !== s) ref.current.textContent = s;
  });
  return <span ref={ref} className={cx("tabular-nums", className)} />;
}

/** Drags along an element, giving how far across (or down) it the pointer is, 0 to 1. */
export function dragAlong(e: RPointer<HTMLElement>, move: (at: number, first: boolean) => void, down = false, el: HTMLElement = e.currentTarget) {
  if (e.button !== 0) return;
  e.preventDefault();
  const rect = el.getBoundingClientRect();
  const at = (p: { clientX: number; clientY: number }) => Math.max(0, Math.min(1, down ? (p.clientY - rect.top) / rect.height : (p.clientX - rect.left) / rect.width));
  move(at(e), true);
  const go = (p: PointerEvent) => move(at(p), false);
  const end = () => {
    removeEventListener("pointermove", go);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
  };
  addEventListener("pointermove", go);
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
}

/** What the player on screen holds, refreshed as they buy. */
export function useHeld(deck: Deck) {
  useDeck(deck);
  const player = deck.player;
  const [held, setHeld] = useState<number[]>([]);
  useFrame(deck, (tick) => {
    const now = itemsAt(deck.player, tick);
    setHeld((was) => (was.length === now.length && was.every((v, i) => v === now[i]) ? was : now));
  });
  return { player, held };
}

export function ItemTile({ deck, id, size, round = 3 }: { deck: Deck; id: number; size: number; round?: number }) {
  const item = deck.match.items[id]!;
  return (
    <span title={`${item.name}, ${item.cost.toLocaleString()} souls`} className="block shrink-0 overflow-hidden" style={{ width: size, height: size, borderRadius: round, background: SLOT_COLOUR[item.slot] }}>
      <img src={item.image} alt={item.name} className="size-full object-cover" />
    </span>
  );
}

export function Portrait({ player, size, colour, round = 999 }: { player: Pick<Player, "portrait" | "team">; size: number; colour?: string; round?: number }) {
  return (
    <span className="block shrink-0 overflow-hidden" style={{ width: size, height: size, borderRadius: round, background: colour ?? TEAM_COLOUR[player.team] }}>
      <img src={player.portrait} alt="" className="size-full object-cover" />
    </span>
  );
}

export function Kda({ deck, className }: { deck: Deck; className?: string }) {
  return <Live deck={deck} className={className} text={(t) => { const s = statsAt(deck.match, deck.player, t); return `${s.kills} / ${s.deaths} / ${s.assists}`; }} />;
}
export function Souls({ deck, className }: { deck: Deck; className?: string }) {
  return <Live deck={deck} className={className} text={(t) => thousands(statsAt(deck.match, deck.player, t).souls)} />;
}

/** The soul lead over the match as an area, Hidden King above the line and Archmother below. */
export function LeadArea({ deck, opacity = 0.5 }: { deck: Deck; opacity?: number }) {
  const { up, down } = useMemo(() => {
    const lead = deck.match.lead;
    const max = Math.max(...lead.map(Math.abs), 1);
    const n = 300;
    const pts = Array.from({ length: n + 1 }, (_, i) => (lead[Math.min(lead.length - 1, Math.round((i / n) * (lead.length - 1)))]! / max) * 48);
    const path = (f: (v: number) => number) => `M0 50 ${pts.map((v, i) => `L${((i / n) * 1000).toFixed(1)} ${(50 - f(v)).toFixed(1)}`).join(" ")} L1000 50 Z`;
    return { up: path((v) => Math.max(0, v)), down: path((v) => Math.min(0, v)) };
  }, [deck]);
  return (
    <svg viewBox="0 0 1000 100" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
      <path d={up} fill={TEAM_COLOUR[0]} opacity={opacity} />
      <path d={down} fill={TEAM_COLOUR[1]} opacity={opacity} />
    </svg>
  );
}

export const matchShare = (deck: Deck, tick: number) => (tick - deck.match.first) / (deck.match.last - deck.match.first);

/** A line at the clock's place, moved without React. `of` gives its place, 0 to 1. */
export function Playhead({ deck, of, down, className, children }: { deck: Deck; of: (tick: number, frame: number) => number; down?: boolean; className?: string; children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFrame(deck, (t, n) => {
    if (ref.current) ref.current.style[down ? "top" : "left"] = `${of(t, n) * 100}%`;
  });
  return <div ref={ref} className={cx("pointer-events-none absolute", className)}>{children}</div>;
}

export const KINDS: { kind: Kind; label: string }[] = [
  { kind: "multikill", label: "Multikills" },
  { kind: "rift", label: "Rift" },
  { kind: "buff", label: "Buffs" },
  { kind: "fight", label: "Fights" },
  { kind: "gank", label: "Ganks" },
  { kind: "objective", label: "Objectives" },
  { kind: "kill", label: "Kills" },
];

/** A shape per kind of moment, so colour can stand for the team. */
export function KindMark({ kind, size = 10, className }: { kind: Kind; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" className={cx("shrink-0", className)} fill="currentColor" aria-label={kind}>
      {kind === "multikill" && <path d="M0 5 5 0 10 5 7.6 5 5 2.4 2.4 5ZM0 10 5 5 10 10 7.6 10 5 7.4 2.4 10Z" />}
      {kind === "rift" && <path fillRule="evenodd" d="M5 0A5 5 0 1 1 5 10 5 5 0 1 1 5 0ZM5 2.2A2.8 2.8 0 1 0 5 7.8 2.8 2.8 0 1 0 5 2.2Z" />}
      {kind === "buff" && <path d="M5 0 9.5 2.5 9.5 7.5 5 10 .5 7.5 .5 2.5Z" />}
      {kind === "fight" && <path d="M5 0 6.2 3.8 10 5 6.2 6.2 5 10 3.8 6.2 0 5 3.8 3.8Z" />}
      {kind === "gank" && <path d="M0 1 6 1 10 5 6 9 0 9 3.5 5Z" />}
      {kind === "objective" && <path d="M5 0 10 5 5 10 0 5Z" />}
      {kind === "kill" && <circle cx="5" cy="5" r="3" />}
    </svg>
  );
}

/** A switch per kind. Choosing some shows only those; with none chosen everything is shown. */
export function KindSwitches({ deck, kinds, flip, className, button }: { deck: Deck; kinds: Set<Kind>; flip: (k: Kind) => void; className?: string; button: (lit: boolean) => string }) {
  return (
    <div className={className}>
      {KINDS.map(({ kind, label }) => {
        const n = deck.match.moments.filter((m) => m.kinds.includes(kind)).length;
        return (
          <button key={kind} aria-pressed={kinds.has(kind)} disabled={!n} title={n ? `Only these, ${n} in the match` : "None in this match"} onClick={() => flip(kind)} className={cx("disabled:opacity-30", button(!kinds.size || kinds.has(kind)))}>
            <KindMark kind={kind} />
            {label}
          </button>
        );
      })}
    </div>
  );
}

/** Moments filtered by kind and by words: a player, hero, team or title. */
export function useMoments(deck: Deck) {
  useDeck(deck);
  const [kinds, setKinds] = useState<Set<Kind>>(new Set());
  const [words, setWords] = useState("");
  // By everything a moment was: a multikill in a rift fight is under both.
  const list = useMemo(() => findMoments(deck, words).filter((m) => !kinds.size || m.kinds.some((k) => kinds.has(k))), [deck, kinds, words]);
  const flip = (k: Kind) => setKinds((was) => {
    const next = new Set(was);
    if (!next.delete(k)) next.add(k);
    return next;
  });
  return { list, kinds, flip, words, setWords };
}

export function findMoments(deck: Deck, words: string): Moment[] {
  const w = words.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!w.length) return deck.match.moments;
  return deck.match.moments.filter((m) => {
    const text = [m.title, m.note, ...m.kinds, m.team === null ? "" : TEAMS[m.team], clock(deck.match, m.from), ...m.people.flatMap((s) => [deck.match.players[s]!.hero, deck.match.players[s]!.name])].join(" ").toLowerCase();
    return w.every((x) => text.includes(x));
  });
}

/** The players who had a part in a moment, on their side's colour. */
export function People({ deck, m, size, round, max = 6 }: { deck: Deck; m: Moment; size: number; round?: number; max?: number }) {
  return (
    <span className="flex shrink-0 items-center gap-0.5">
      {m.people.slice(0, max).map((s) => <span key={s} title={deck.match.players[s]!.hero}><Portrait player={deck.match.players[s]!} size={size} round={round} /></span>)}
      {m.people.length > max && <span className="pl-0.5 tabular-nums">+{m.people.length - max}</span>}
    </span>
  );
}

/** Keeps the chosen row in sight. */
export function useInSight(on: boolean) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (on) ref.current?.scrollIntoView({ block: "nearest" });
  }, [on]);
  return ref;
}

export const seconds = (frames: number) => `${(frames / FPS).toFixed(1)}s`;
export const clipTime = (frame: number) => {
  const s = frame / FPS;
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}.${String(Math.floor(frame % FPS)).padStart(2, "0")}`;
};
