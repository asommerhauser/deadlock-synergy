import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointer, type ReactNode, type RefObject } from "react";
import { LayoutGrid, Skull, Snowflake } from "lucide-react";
import { mute, useMuted } from "../player/sound";
import { FPS } from "../player/view";
import { useDeck, useFrame, type Deck, type Stretch } from "./deck";
import { overlay, useOverlay } from "./overlay";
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

/** A stretch's colour on a timeline: its player's, or a band for each on a split screen. */
export function stretchColour(deck: Deck, s: Stretch) {
  const all = deck.viewsOf(s).map((i) => deck.colours[i]!);
  if (all.length < 2) return all[0] ?? "transparent";
  return `linear-gradient(${all.map((c, i) => `${c} ${(i / all.length) * 100}% ${((i + 1) / all.length) * 100}%`).join(", ")})`;
}

/** Whose views are listed and in the grid: both sides', or one's. Nothing when only one side has any. */
export function TeamSwitch({ deck, button }: { deck: Deck; button: (label: string, on: boolean, pick: () => void) => ReactNode }) {
  const there = new Set(deck.inOrder.map((i) => deck.match.players[deck.cast[i]!]!.team));
  if (there.size < 2 && (deck.team === null || there.has(deck.team))) return null;
  return ([null, 0, 1] as const).map((t) => <Fragment key={t}>{button(t === null ? "Both teams" : deck.sides[t], deck.team === t, () => deck.setTeam(t))}</Fragment>);
}

/** Turns the sound off and on, once a view is recorded. `keyed`: the key that does it too. */
export function MuteSwitch({ deck, keyed = "M", button }: { deck: Deck; keyed?: string; button: (label: string, on: boolean, flip: () => void, title: string) => ReactNode }) {
  useDeck(deck);
  const muted = useMuted();
  if (!deck.hasVideo) return null;
  const none = deck.hasView(deck.heard) && !deck.hasSound(deck.heard);
  return button(none ? "No sound" : muted ? "Unmute" : "Mute", muted && !none, mute.flip, none ? "This view was recorded without sound. Record it again to hear it." : `${muted ? "Turn the sound on" : "Turn the sound off"} (${keyed})`);
}

/** Chooses whose sound is heard on a split screen. Nothing when one view is on, or none has any. */
export function SoundPick({ deck, className }: { deck: Deck; className?: string }) {
  useDeck(deck);
  const { on, heard, chosenSound } = deck;
  if (on.length < 2 || !on.some((i) => deck.hasSound(i))) return null;
  return (
    <select aria-label="Whose sound is heard" title="Whose sound is heard on the split screen. Auto is the first player who has any: someone waiting to respawn has none." value={chosenSound ?? "auto"}
      onChange={(e) => { deck.setSound(e.target.value === "auto" ? null : Number(e.target.value)); e.target.blur(); }}
      className={cx("min-w-0 cursor-pointer truncate outline-none focus-visible:ring-1 focus-visible:ring-(--dim)", className)}>
      <option value="auto" className="bg-(--bg) text-(--text)">Auto ({deck.playerOf(heard)})</option>
      {on.map((i) => <option key={i} value={i} disabled={!deck.hasSound(i)} className="bg-(--bg) text-(--text)">{deck.playerOf(i)}{!deck.hasSound(i) && " (no sound)"}</option>)}
    </select>
  );
}

/** Turns what is drawn over a recording on and off: the teams and players at the top, the watermark, and our minimap. `keyed`: T, W and B do it too. */
export function OverlaySwitches({ deck, keyed, button }: { deck: Deck; keyed?: boolean; button: (label: string, on: boolean, flip: () => void, title: string) => ReactNode }) {
  useDeck(deck);
  const { bar, mark, map } = useOverlay();
  // The grid and a split are too small for any. With small windows, the first view still fills the picture.
  if (!deck.hasVideo || deck.grid || (deck.on.length > 1 && !deck.fills)) return null;
  return (
    <>
      {button("Names", bar, () => overlay.flip("bar"), `Tournament, team names, logos and players at the top of the video${keyed ? " (T)" : ""}`)}
      {button("Watermark", mark, () => overlay.flip("mark"), `The player and team on screen, beside the abilities${keyed ? " (W)" : ""}`)}
      {button("Minimap", map, () => overlay.flip("map"), `Our own minimap over the game's${keyed ? " (B)" : ""}`)}
    </>
  );
}

/** Slow motion for watching, which leaves the edit's speeds as they are. `keyed`: the key that does it too. */
export function SlowSwitch({ deck, keyed, button }: { deck: Deck; keyed?: string; button: (label: string, on: boolean, next: () => void, title: string) => ReactNode }) {
  useDeck(deck);
  const slow = deck.rate !== 1;
  return button(slow ? `${deck.rate < 1 ? "Slow " : ""}${deck.rate}x` : "Slow", slow, () => deck.slower(), `Slow motion: half speed, a quarter, a tenth, then normal. Doesn't change the edit.${keyed ? ` (${keyed})` : ""}`);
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

/** Drags something from where it is, giving how far across `el` it went, -1 to 1, and the pointer. A press that hardly moves is a click. */
export function dragFrom(e: RPointer<HTMLElement>, el: HTMLElement, move: (by: number, first: boolean, p: PointerEvent) => void, click?: () => void) {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const x = e.clientX;
  const { width } = el.getBoundingClientRect();
  let moved = false;
  const go = (p: PointerEvent) => {
    if (!moved && Math.abs(p.clientX - x) < 4) return;
    move((p.clientX - x) / width, !moved, p);
    moved = true;
  };
  const end = (p: PointerEvent) => {
    removeEventListener("pointermove", go);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    if (!moved && p.type === "pointerup") click?.();
  };
  addEventListener("pointermove", go);
  addEventListener("pointerup", end);
  addEventListener("pointercancel", end);
}

/** The cuts over a timeline: dragged to move them, double-clicked to take them out. `of`: the timeline. `skip`: the cuts that are left out. `click`: a press that isn't a drag. */
export function CutHandles({ deck, of, className, skip, click }: { deck: Deck; of: RefObject<HTMLElement | null>; className: string; skip?: (after: Stretch) => boolean; click?: (e: RPointer<HTMLElement>) => void }) {
  return deck.edit.slice(0, -1).map((s, k) => !skip?.(deck.edit[k + 1]!) && (
    <div key={k} title="Drag to move this cut. Double-click to join the two parts." className={cx("absolute inset-y-0 z-10 -translate-x-1/2 cursor-col-resize touch-none", className)} style={{ left: `${deck.share(s.to) * 100}%` }}
      onPointerDown={(e) => dragFrom(e, of.current!, (by, first) => deck.moveCut(k, s.to + by * deck.span, first), () => click?.(e))}
      onDoubleClick={() => deck.join(k)} />
  ));
}

/** Where the match was paused, over a timeline. Playing skips it. */
export function PauseMarks({ deck }: { deck: Deck }) {
  return deck.pauses.map(([from, to]) => (
    <div key={from} title="The match was paused here. Playing skips it." className="absolute inset-y-0 bg-[repeating-linear-gradient(135deg,#000b_0_4px,#0006_4px_8px)]" style={{ left: `${deck.share(from) * 100}%`, width: `${(deck.share(to) - deck.share(from)) * 100}%` }} />
  ));
}

/** The freeze frames over a timeline: dragged by the right edge to last longer or shorter, double-clicked to take them out. `of`: the timeline. `fixed`: only shown. */
export function Freezes({ deck, of, className, fixed }: { deck: Deck; of: RefObject<HTMLElement | null>; className?: string; fixed?: boolean }) {
  return deck.holds.map((h) => {
    const { span } = deck;
    const start = deck.place(h.at + 1) - h.long;
    return (
      <div key={h.at} title={`Freeze frame, ${seconds(h.long)}${fixed ? "" : ". Drag its right edge to make it longer or shorter. Double-click to take it out."}`} className={cx("absolute z-10 flex cursor-pointer touch-none items-center gap-1 overflow-hidden rounded-[3px] bg-[#d5ecfa]/90 pl-1 text-[11px] leading-none font-semibold whitespace-nowrap text-black tabular-nums", className)} style={{ left: `${(start / span) * 100}%`, width: `${(h.long / span) * 100}%` }}
        onPointerDown={(e) => { e.stopPropagation(); if (!fixed && e.button === 0) deck.select(null); dragAlong(e, (f) => deck.seekTo(f), false, of.current!); }}
        onDoubleClick={fixed ? undefined : () => deck.thaw(h.at)}>
        <Snowflake className="size-3 shrink-0" aria-hidden />{seconds(h.long)}{h.map && " Map"}
        {!fixed && (
          <span className="group absolute inset-y-0 right-0 grid w-3 cursor-ew-resize place-items-center" onPointerDown={(e) => dragFrom(e, of.current!, (by, first) => deck.setHold(h.at, h.long + by * span, first))}>
            <span className="h-1/2 max-h-4 w-[3px] rounded-full bg-black/45 group-hover:bg-black" />
          </span>
        )}
      </div>
    );
  });
}

/** What a stretch says of itself on a timeline: its speed, and that it has the map up. */
export const stretchText = (s: Stretch) => [s.speed !== 1 && `${s.speed}x`, s.map && "Map"].filter(Boolean).join(" ");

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

/** Going to a place on a strip of the whole match, by a press or a drag. The marks on it are buttons of their own. */
export function dragMatch(e: RPointer<HTMLElement>, deck: Deck) {
  if ((e.target as HTMLElement).closest("button")) return;
  const { first, last } = deck.match;
  dragAlong(e, (at) => deck.goTo(first + at * (last - first)));
}

/** A line at the clock's place, moved without React. `of` gives its place, 0 to 1. */
export function Playhead({ deck, of, down, className, children }: { deck: Deck; of: (tick: number, frame: number) => number; down?: boolean; className?: string; children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFrame(deck, (t, n) => {
    if (ref.current) ref.current.style[down ? "top" : "left"] = `${of(t, n) * 100}%`;
  });
  return <div ref={ref} className={cx("pointer-events-none absolute", className)}>{children}</div>;
}

/** The time where the pointer is along a strip, over it. It goes in the strip. `text`: what to say of a place on it, 0 to 1. */
export function HoverTime({ text }: { text: (at: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const latest = useRef(text);
  latest.current = text;
  useEffect(() => {
    const tip = ref.current!, strip = tip.parentElement!;
    const move = (e: PointerEvent) => {
      const box = strip.getBoundingClientRect();
      const at = Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
      tip.hidden = false;
      tip.textContent = latest.current(at);
      // Never past either end of the strip.
      const half = tip.offsetWidth / 2;
      tip.style.left = `${Math.max(half, Math.min(box.width - half, at * box.width))}px`;
    };
    const leave = () => void (tip.hidden = true);
    strip.addEventListener("pointermove", move);
    strip.addEventListener("pointerleave", leave);
    return () => {
      strip.removeEventListener("pointermove", move);
      strip.removeEventListener("pointerleave", leave);
    };
  }, []);
  return <span ref={ref} hidden className="pointer-events-none absolute bottom-full z-50 mb-1 -translate-x-1/2 rounded-[3px] bg-white px-1.5 py-0.5 text-[12px] leading-4 font-semibold whitespace-nowrap text-black tabular-nums shadow" />;
}

/** A skull while a player is dead at the clock's place, with the seconds until they are back. Nothing while they live. */
export function DeadBadge({ deck, player, className }: { deck: Deck; player: Player; className?: string }) {
  /** Seconds left, "" when they never come back, null when alive. */
  const [left, setLeft] = useState<number | "" | null>(null);
  useFrame(deck, (tick) => {
    const down = player.dead.find(([a, b]) => a <= tick && (b === null || b > tick));
    setLeft(!down ? null : down[1] === null ? "" : Math.ceil((down[1] - tick) / deck.match.tps));
  });
  if (left === null) return null;
  return (
    <span role="img" aria-label={`${player.hero} is dead`} className={cx("pointer-events-none flex items-center gap-1 rounded-[3px] bg-black/80 px-1 py-0.5 text-[11px] leading-3 font-semibold text-white tabular-nums", className)}>
      <Skull className="size-3 text-[#ff7a66]" aria-hidden />{left}
    </span>
  );
}

/** A player's deaths on a track as long as the clip: a skull where they died, which goes there, and a band until they were back. */
export function DeathMarks({ deck, player }: { deck: Deck; player: Player }) {
  const { from, to } = deck.moment;
  const share = (tick: number) => deck.share(((tick - from) / (to - from)) * deck.length) * 100;
  return player.dead.filter(([a, b]) => a < to && (b === null || b > from)).map(([a, b]) => {
    const start = Math.max(0, share(a));
    return (
      <Fragment key={a}>
        <span className="pointer-events-none absolute inset-y-[3px]" style={{ left: `${start}%`, width: `${Math.min(100, share(b ?? to)) - start}%`, background: "repeating-linear-gradient(135deg, #000a 0 4px, #0006 4px 8px)" }} />
        {a >= from && (
          <button title={`${player.hero} died at ${clock(deck.match, a)}`} aria-label={`Go to ${player.hero}'s death at ${clock(deck.match, a)}`} onClick={() => deck.seek(Math.ceil(((a - from) / deck.match.tps) * FPS))}
            className="absolute top-1/2 z-10 grid size-[18px] -translate-y-1/2 place-items-center rounded-[3px] bg-black text-[#ff7a66] hover:bg-[#ff7a66] hover:text-black" style={{ left: `clamp(0px, calc(${start}% - 9px), calc(100% - 18px))` }}>
            <Skull className="size-3.5" aria-hidden />
          </button>
        )}
      </Fragment>
    );
  });
}

export const KINDS: { kind: Kind; label: string }[] = [
  { kind: "multikill", label: "Multikills" },
  { kind: "rift", label: "Rift" },
  { kind: "buff", label: "Buffs" },
  { kind: "fight", label: "Fights" },
  { kind: "gank", label: "Ganks" },
  { kind: "objective", label: "Objectives" },
  { kind: "kill", label: "Kills" },
  { kind: "death", label: "Deaths" },
  { kind: "map", label: "Map clips" },
  { kind: "opening", label: "Openings" },
  { kind: "ending", label: "Endings" },
];
/** Those with a switch in a match. It has one opening and one ending, which are always about the first and the last in the list. */
const SWITCHES = KINDS.filter((k) => k.kind !== "opening" && k.kind !== "ending");
/** Those of everyone's moments. Deaths are only listed for a player. */
export const MATCH_KINDS = SWITCHES.filter((k) => k.kind !== "death");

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
      {kind === "map" && <path d="M5 0A3.8 3.8 0 0 1 8.8 3.8C8.8 6.4 5 10 5 10S1.2 6.4 1.2 3.8A3.8 3.8 0 0 1 5 0ZM5 2.4A1.4 1.4 0 1 0 5 5.2 1.4 1.4 0 1 0 5 2.4Z" fillRule="evenodd" />}
      {kind === "opening" && <path d="M1 0 10 5 1 10Z" />}
      {kind === "ending" && <path d="M1 0H2.6V1H9.5L7.7 3.6 9.5 6.2H2.6V10H1Z" />}
      {kind === "death" && <path d="M2 .5 5 3.5 8 .5 9.5 2 6.5 5 9.5 8 8 9.5 5 6.5 2 9.5 .5 8 3.5 5 .5 2Z" />}
    </svg>
  );
}

/** A switch per kind. A click shows only that kind, or everything again if it was the only one; Ctrl+click adds or removes a kind. `all`: one more, for every kind. */
export function KindSwitches({ count, theirs, kinds, flip, all, className, button }: { count: (k: Kind) => number; /** Players are picked. */ theirs?: boolean; kinds: Set<Kind>; flip: (k: Kind, add: boolean) => void; all?: () => void; className?: string; button: (lit: boolean) => string }) {
  return (
    <div className={className}>
      {all && <button aria-pressed={!kinds.size} title="Every kind of moment" onClick={all} className={button(!kinds.size)}><LayoutGrid className="size-2.5" aria-hidden />All</button>}
      {(theirs ? SWITCHES : MATCH_KINDS).map(({ kind, label }) => {
        const n = count(kind);
        // Only once some were made.
        if (kind === "map" && !n && !kinds.has(kind)) return null;
        return (
          <button key={kind} aria-pressed={kinds.has(kind)} disabled={!n && !kinds.has(kind)} title={n ? `Only these, ${n} ${theirs ? "of theirs" : "in the match"}. Ctrl+click to add or remove.` : theirs ? "None of theirs" : "None in this match"} onClick={(e) => flip(kind, e.ctrlKey || e.metaKey)} className={cx("disabled:opacity-30", button(!kinds.size || kinds.has(kind)))}>
            <KindMark kind={kind} />
            {label}
          </button>
        );
      })}
    </div>
  );
}

const flipped = <T,>(was: Set<T>, x: T) => {
  const next = new Set(was);
  if (!next.delete(x)) next.add(x);
  return next;
};
/** The kinds that are one player's doing. With players picked these are only their own; of the rest, those they had a part in. */
export const OWN: ReadonlySet<Kind> = new Set<Kind>(["multikill", "gank", "buff", "kill", "death"]);

/** Moments filtered by kind, by whose they were and by player: any of the kinds, and any of the players. */
export function useMoments(deck: Deck) {
  useDeck(deck);
  const [kinds, setKinds] = useState<Set<Kind>>(new Set());
  const [side, setSide] = useState<0 | 1 | null>(null);
  const [who, setWho] = useState<Set<number>>(new Set());
  const { match } = deck;
  const { list, counts, count } = useMemo(() => {
    const { moments } = deck;
    const { players } = match;
    const own = match.own.filter((m) => !deck.hidden(m));
    const sided = moments.filter((m) => side === null || m.team === side);
    /** One kind, of these players or of everyone. By everything a moment was: a multikill in a rift fight is under both. */
    const ofKind = (kind: Kind, slots: Set<number>) =>
      slots.size && OWN.has(kind)
        // A player's own go with their team, their deaths too.
        ? own.filter((m) => m.kind === kind && slots.has(m.of!) && (side === null || players[m.of!]!.team === side))
        : sided.filter((m) => m.kinds.includes(kind) && (!slots.size || m.people.some((s) => slots.has(s))));
    const find = (slots: Set<number>) =>
      kinds.size
        ? [...new Set([...kinds].flatMap((k) => ofKind(k, slots)))].sort((a, b) => a.from - b.from)
        : sided.filter((m) => !slots.size || m.people.some((s) => slots.has(s)));
    return {
      list: find(who),
      /** By slot, how many each player would have. */
      counts: players.map((p) => find(new Set([p.slot])).length),
      count: (kind: Kind) => ofKind(kind, who).length,
    };
  }, [match, deck.moments, match.own, deck.hidden, kinds, side, who]);
  // The keys step through what is listed.
  useEffect(() => {
    deck.listing = list;
    return () => void (deck.listing = null);
  }, [deck, list]);
  const flip = (k: Kind, add: boolean) => setKinds((was) => (add ? flipped(was, k) : new Set(was.size === 1 && was.has(k) ? [] : [k])));
  const allKinds = () => setKinds(new Set());
  const pickWho = (next: Set<number>) => {
    setWho(next);
    // Deaths are only a player's.
    if (!next.size) setKinds((was) => (was.has("death") ? flipped(was, "death") : was));
  };
  const flipWho = (slot: number) => pickWho(flipped(who, slot));
  const anyone = () => pickWho(new Set());
  const clear = () => { allKinds(); setSide(null); anyone(); };
  return { list, counts, count, kinds, flip, allKinds, side, setSide, who, flipWho, anyone, clear };
}

export function findMoments(deck: Deck, words: string): Moment[] {
  const w = words.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!w.length) return deck.moments;
  return deck.moments.filter((m) => {
    const text = [m.title, m.note, deck.titleOf(m), deck.lineOf(m), deck.say(`${m.title} ${m.note ?? ""}`), ...m.kinds, m.team === null ? "" : `${TEAMS[m.team]} ${deck.sides[m.team]}`, clock(deck.match, m.from), ...m.people.flatMap((s) => [deck.match.players[s]!.hero, deck.match.players[s]!.name, deck.nameOf(deck.match.players[s]!)])].join(" ").toLowerCase();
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
