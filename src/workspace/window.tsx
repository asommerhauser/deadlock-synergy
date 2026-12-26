import { useRef, type CSSProperties, type ReactElement } from "react";
import { ContextMenu } from "radix-ui";
import { Check, Plus, Scissors, Undo2 } from "lucide-react";
import { keepEarly, useRecording } from "../app/recording";
import type { Deck } from "./deck";
import { clock, secondsIn, type Moment } from "./match";
import { newClip, splitClip } from "./merge";
import { cx, dragFrom, matchShare } from "./parts";

// The window on the strip of the whole match: the part that is open. Its ends can be dragged, and then Update clip gives
// the clip those times, or a right-click makes another of them. Until then the clip stays as it is.

export const STRIP_HELP = "Drag the ends of the window to change it, then press Update clip, or right-click for a new one. Click an end to go there.";
/** How much finer an end moves with Shift, as a pixel can be more than a second of the match. */
const FINE = 0.1;

const spanOf = (deck: Deck) => {
  const { from, to } = deck.moment;
  return `${clock(deck.match, from)} to ${clock(deck.match, to)}, ${Math.round(secondsIn(deck.match, from, to))}s`;
};

/** Whether a moment's mark is in the window, or on its edge. A right-click there is for the window: the marks are small, and in the list too. */
export const inWindow = ({ moment, match }: Deck, m: Moment) => {
  const edge = (match.last - match.first) * 0.01;
  return m.from >= moment.from - edge && m.from <= moment.to + edge;
};

export function ClipWindow({ deck }: { deck: Deck }) {
  const band = useRef<HTMLSpanElement>(null);
  const { match, moment } = deck;
  const a = matchShare(deck, moment.from), b = matchShare(deck, moment.to);
  const hold = (end: "from" | "to") => {
    /** Where the end is, and how far across the strip the pointer was, on the last move. */
    let at = 0, was = 0;
    return (
      <span title={`${end === "from" ? "Start" : "End"} of the clip. Drag to move it, with Shift to move it finely. Click to go there.`} className={cx("group absolute inset-y-0 z-20 flex w-2.5 cursor-ew-resize touch-none", end === "from" ? "right-full justify-end" : "left-full")}
        onPointerDown={(e) => dragFrom(e, band.current!.parentElement!, (by, first, p) => {
          if (first) [at, was] = [moment[end], 0];
          at += (by - was) * (p.shiftKey ? FINE : 1) * (match.last - match.first);
          was = by;
          deck.dragEnd(end, at, first);
        }, () => deck.toEnd(end))}>
        <span className="h-full w-[3px] bg-white/80 group-hover:w-[5px] group-hover:bg-white" />
      </span>
    );
  };
  return (
    <span ref={band} className={cx("absolute inset-y-0 min-w-0.5", moment.early ? "bg-[#4a9bd6]/45" : "bg-white/20")} style={{ left: `${a * 100}%`, width: `${(b - a) * 100}%` }}>
      {hold("from")}
      {hold("to")}
      {moment.early && <span className={cx("pointer-events-none absolute bottom-0 z-20 rounded-[3px] bg-black/85 px-1.5 py-0.5 text-[11px] leading-4 whitespace-nowrap text-white tabular-nums", b > 0.8 ? "right-full mr-3" : "left-full ml-3")}>{spanOf(deck)}</span>}
    </span>
  );
}

/** What a right-click on the strip opens. `style`: the look's colours, as it is drawn outside the look. */
export function StripMenu({ deck, file, style, children }: { deck: Deck; file: string; style: CSSProperties; children: ReactElement }) {
  const busy = useRecording().isOn(file, deck.moment);
  const { early } = deck.moment;
  const item = "flex cursor-default items-center gap-2.5 rounded-[3px] px-2 py-1.5 outline-none data-disabled:opacity-35 data-highlighted:bg-(--accent) data-highlighted:text-(--on-accent)";
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content collisionPadding={8} aria-label="Clip" style={style} onCloseAutoFocus={(e) => e.preventDefault()} className="z-50 min-w-56 rounded-md border border-(--line) bg-(--panel) p-1 text-[12px] leading-4 text-(--text) shadow-2xl select-none">
          {early && <ContextMenu.Item className={item} disabled={busy} onSelect={() => keepEarly(deck, file)}><Check className="size-4 shrink-0" aria-hidden /><span className="flex-1">Update this clip</span><span className="pl-4 tabular-nums opacity-60">{spanOf(deck)}</span></ContextMenu.Item>}
          <ContextMenu.Item className={item} onSelect={() => newClip(deck, file)}><Plus className="size-4 shrink-0" aria-hidden /><span className="flex-1">New clip</span><span className="pl-4 tabular-nums opacity-60">{spanOf(deck)}</span></ContextMenu.Item>
          {early
            ? <ContextMenu.Item className={item} onSelect={() => deck.resetWindow()}><Undo2 className="size-4 shrink-0" aria-hidden /><span className="flex-1">Put the window back</span><span className="pl-4 opacity-60">Esc</span></ContextMenu.Item>
            : <ContextMenu.Item className={item} disabled={!deck.canSplitClip || busy} onSelect={() => splitClip(deck, file)}><Scissors className="size-4 shrink-0" aria-hidden /><span className="flex-1">Split into 2 clips at the playhead</span><span className="pl-4 tabular-nums opacity-60">{clock(deck.match, deck.tick)}</span></ContextMenu.Item>}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
