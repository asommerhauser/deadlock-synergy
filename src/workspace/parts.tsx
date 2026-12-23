import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointer, type ReactNode } from "react";
import midtown from "../assets/midtown.webp";
import { FPS } from "../player/view";
import { useDeck, useFrame, type Deck } from "./deck";
import { clock, isDead, itemsAt, placeAt, statsAt, TEAMS, type Kind, type Moment, type Player } from "./match";

export const TEAM_COLOUR = ["#e2a13b", "#5f93f0"] as const;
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

const art = new Image();
art.src = midtown;
const heads = new Map<string, HTMLImageElement>();
function head(url: string) {
  let img = heads.get(url);
  if (!img) {
    heads.set(url, (img = new Image()));
    img.src = url;
  }
  return img;
}

export interface MapInk {
  land: string;
  trail?: boolean;
  /** Smaller marks and no pictures. */
  small?: boolean;
  /** Edge of the marks, usually what is behind the map. */
  edge: string;
  font: string;
}

/** The match map at the clock's moment. `zoom` 1 is all of it, centred on the moment as it grows. */
export function GameMap({ deck, ink, zoom = 1, className }: { deck: Deck; ink: MapInk; zoom?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const land = useRef<{ colour: string; canvas: HTMLCanvasElement } | null>(null);
  const view = useRef({ zoom, x: 0, y: 0 });
  useDeck(deck);

  const draw = (tick: number) => {
    const el = ref.current;
    if (!el) return;
    const px = devicePixelRatio;
    const w = Math.round(el.clientWidth * px), h = Math.round(el.clientHeight * px);
    if (el.width !== w || el.height !== h) [el.width, el.height] = [w, h];
    const ctx = el.getContext("2d")!;
    ctx.clearRect(0, 0, w, h);
    const m = deck.match;
    const [x0, y0, x1, y1] = m.bounds;
    // Centre on the two it is about, late enough that they have got there. Closer in, more so.
    const centre = deck.cast.slice(0, 2).map((s) => placeAt(m, m.players[s]!, deck.moment.from + (deck.moment.to - deck.moment.from) * 0.6));
    const pull = 1 - 1 / zoom;
    view.current = { zoom, x: (centre.reduce((n, c) => n + c[0], 0) / centre.length) * pull, y: (centre.reduce((n, c) => n + c[1], 0) / centre.length) * pull };
    const side = Math.min(w, h) * zoom;
    const sx = (x: number) => w / 2 + ((x - view.current.x) / (x1 - x0)) * side;
    const sy = (y: number) => h / 2 - ((y - view.current.y) / (y1 - y0)) * side;

    if (art.complete && art.naturalWidth) {
      if (land.current?.colour !== ink.land) {
        const c = document.createElement("canvas");
        c.width = c.height = 1024;
        const a = c.getContext("2d")!;
        a.drawImage(art, 0, 0);
        a.globalCompositeOperation = "source-in";
        a.fillStyle = ink.land;
        a.fillRect(0, 0, 1024, 1024);
        land.current = { colour: ink.land, canvas: c };
      }
      ctx.drawImage(land.current.canvas, sx(x0), sy(y1), side, side);
    }
    const grow = Math.sqrt(zoom);
    for (const t of m.towers) {
      if (t.gone !== null && t.gone <= tick) continue;
      const r = (t.kind === "guardian" ? 2.5 : t.kind === "patron" ? 5 : 3.5) * px * grow * (ink.small ? 0.8 : 1);
      ctx.fillStyle = TEAM_COLOUR[t.team];
      ctx.save();
      ctx.translate(sx(t.x), sy(t.y));
      ctx.rotate(Math.PI / 4);
      ctx.fillRect(-r, -r, r * 2, r * 2);
      ctx.restore();
    }
    const watched = deck.player.slot;
    // The rest first, then the clip's players, then the one on screen.
    const order = [...m.players].sort((a, b) => rank(a) - rank(b));
    function rank(p: Player) {
      return p.slot === watched ? 2 : deck.cast.includes(p.slot) ? 1 : 0;
    }
    for (const p of order) {
      const i = deck.cast.indexOf(p.slot);
      const colour = i < 0 ? TEAM_COLOUR[p.team] : deck.colours[i]!;
      const down = isDead(p, tick);
      const [x, y] = placeAt(m, p, tick);
      if (ink.trail && i >= 0 && !down) {
        ctx.lineWidth = 2 * px;
        ctx.strokeStyle = colour;
        let last: [number, number] | null = null;
        for (let k = 24; k >= 0; k--) {
          const at = placeAt(m, p, tick - k * 16);
          if (last && Math.hypot(at[0] - last[0], at[1] - last[1]) < 1500) {
            ctx.globalAlpha = (1 - k / 24) * 0.8;
            ctx.beginPath();
            ctx.moveTo(sx(last[0]), sy(last[1]));
            ctx.lineTo(sx(at[0]), sy(at[1]));
            ctx.stroke();
          }
          last = at;
        }
        ctx.globalAlpha = 1;
      }
      const cxp = sx(x), cyp = sy(y);
      if (down) {
        const r = 4 * px;
        ctx.strokeStyle = colour;
        ctx.lineWidth = 2 * px;
        ctx.beginPath();
        ctx.moveTo(cxp - r, cyp - r);
        ctx.lineTo(cxp + r, cyp + r);
        ctx.moveTo(cxp + r, cyp - r);
        ctx.lineTo(cxp - r, cyp + r);
        ctx.stroke();
        continue;
      }
      const face = !ink.small && i >= 0;
      const r = (face ? (p.slot === watched ? 14 : 11) : p.slot === watched ? 6 : ink.small ? 3.5 : 5) * px;
      ctx.beginPath();
      ctx.arc(cxp, cyp, r + 2 * px, 0, 7);
      ctx.fillStyle = ink.edge;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cxp, cyp, r, 0, 7);
      ctx.fillStyle = colour;
      ctx.fill();
      const img = face ? head(p.icon) : null;
      if (img?.complete && img.naturalWidth) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(cxp, cyp, r - 2 * px, 0, 7);
        ctx.fillStyle = "#15161a";
        ctx.fill();
        ctx.clip();
        ctx.drawImage(img, cxp - r, cyp - r, r * 2, r * 2);
        ctx.restore();
      }
      if (p.slot === watched) {
        ctx.beginPath();
        ctx.arc(cxp, cyp, r + 4 * px, 0, 7);
        ctx.strokeStyle = colour;
        ctx.lineWidth = 1.5 * px;
        ctx.stroke();
      }
    }
  };
  useFrame(deck, draw);
  useEffect(() => {
    const again = () => draw(deck.tick);
    const watch = new ResizeObserver(again);
    watch.observe(ref.current!);
    art.addEventListener("load", again);
    again();
    // Pictures arrive late the first time.
    const t = setTimeout(again, 800);
    return () => {
      watch.disconnect();
      art.removeEventListener("load", again);
      clearTimeout(t);
    };
  });
  return <canvas ref={ref} className={cx("block size-full", className)} />;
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

export function Portrait({ player, size, colour, round = 999 }: { player: Player; size: number; colour?: string; round?: number }) {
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

/** The soul lead over the match as an area, Amber above the line and Sapphire below. */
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
  { kind: "fight", label: "Fights" },
  { kind: "gank", label: "Ganks" },
  { kind: "objective", label: "Objectives" },
  { kind: "kill", label: "Kills" },
];

/** A shape per kind of moment, so colour can stand for the team. */
export function KindMark({ kind, size = 10, className }: { kind: Kind; size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 10 10" className={cx("shrink-0", className)} fill="currentColor" aria-label={kind}>
      {kind === "fight" && <path d="M5 0 6.2 3.8 10 5 6.2 6.2 5 10 3.8 6.2 0 5 3.8 3.8Z" />}
      {kind === "gank" && <path d="M0 1 6 1 10 5 6 9 0 9 3.5 5Z" />}
      {kind === "objective" && <path d="M5 0 10 5 5 10 0 5Z" />}
      {kind === "kill" && <circle cx="5" cy="5" r="3" />}
    </svg>
  );
}

/** Moments filtered by kind and by words: a player, hero, team or title. */
export function useMoments(deck: Deck, start: Kind[] = ["fight", "gank", "objective", "kill"]) {
  useDeck(deck);
  const [kinds, setKinds] = useState<Set<Kind>>(new Set(start));
  const [words, setWords] = useState("");
  const list = useMemo(() => findMoments(deck, words).filter((m) => kinds.has(m.kind)), [deck, kinds, words]);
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
    const text = [m.title, m.note, m.kind, m.team === null ? "" : TEAMS[m.team], clock(deck.match, m.from), ...m.people.slice(0, 4).flatMap((s) => [deck.match.players[s]!.hero, deck.match.players[s]!.name])].join(" ").toLowerCase();
    return w.every((x) => text.includes(x));
  });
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
