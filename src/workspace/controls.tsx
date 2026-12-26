import { ArchiveRestore, ArrowLeftRight, Columns2, Eraser, LayoutGrid, Map as MapSymbol, MapPinned, Maximize2, Merge, Minus, Pause, PictureInPicture2, Play, Plus, Redo2, Repeat, RotateCcw, Scissors, Snail, Snowflake, Stamp, StepBack, StepForward, Trash2, Undo2, Users, Volume2, VolumeOff, VolumeX, type LucideIcon } from "lucide-react";
import { ContextMenu, Popover } from "radix-ui";
import { laneName } from "../replay/site/lanes";
import { Fragment, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointer, type ReactNode } from "react";
import { SPEEDS, type Deck } from "./deck";
import { boxes, insets, TITLE } from "./split";
import { lanedOrder, playedLane } from "./match";
import { cx, MuteSwitch, OverlaySwitches, Portrait, SoundPick, TEAM_COLOUR } from "./parts";

// The looks' buttons that are symbols. Each look dresses them its own way, with a skin.

export interface Skin {
  /** Size and corners of a button. */
  shape: string;
  lit: string;
  unlit: string;
  glyph: string;
  /** Size and corners of the play button. */
  play: string;
  /** The minus and plus of the watching speed, and the list between them. */
  step: string;
  list: string;
  /** The list of whose sound is heard. */
  pick: string;
}

/** A button that is only a symbol: its name shows on hovering, with the key that does it too. */
export function Icon({ skin, of: Symbol, name, keyed, title, on, disabled, onClick, shape = skin.shape }: { skin: Skin; of: LucideIcon; name: string; keyed?: string; title?: string; on?: boolean; disabled?: boolean; onClick: () => void; shape?: string }) {
  return (
    <button onClick={onClick} disabled={disabled} aria-label={name} aria-pressed={on} title={title ?? (keyed ? `${name} (${keyed})` : name)} className={cx("grid shrink-0 place-items-center disabled:opacity-30", on ? skin.lit : skin.unlit, shape)}>
      <Symbol className={skin.glyph} aria-hidden />
    </button>
  );
}

/** Play, between a frame back and a frame on. */
export function PlayButtons({ deck, skin }: { deck: Deck; skin: Skin }) {
  const name = deck.playing ? "Pause" : "Play";
  const Symbol = deck.playing ? Pause : Play;
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Icon skin={skin} of={StepBack} name="Back a frame" keyed="Left" onClick={() => deck.nudge(-1)} />
      <button onClick={() => deck.toggle()} aria-label={name} title={`${name} (Space)`} className={cx("grid shrink-0 place-items-center rounded-full bg-(--accent) text-(--on-accent) hover:opacity-90", skin.play)}>
        <Symbol className={cx("fill-current", skin.glyph, !deck.playing && "translate-x-px")} aria-hidden />
      </button>
      <Icon skin={skin} of={StepForward} name="On a frame" keyed="Right" onClick={() => deck.nudge(1)} />
    </div>
  );
}

/** Mute, and on a split screen whose sound is heard. `keyed`: the key that mutes too. */
export function MuteIcon({ deck, skin, keyed }: { deck: Deck; skin: Skin; keyed?: string }) {
  return (
    <>
      <MuteSwitch deck={deck} keyed={keyed} button={(label, on, flip, title) => <Icon skin={skin} of={label === "No sound" ? VolumeOff : on ? VolumeX : Volume2} name={label} title={title} on={on} onClick={flip} />} />
      <SoundPick deck={deck} className={cx(skin.pick, "bg-(--bg)")} />
    </>
  );
}
export function LoopIcon({ deck, skin }: { deck: Deck; skin: Skin }) {
  return <Icon skin={skin} of={Repeat} name="Loop" on={deck.loop} onClick={() => deck.setLoop(!deck.loop)} />;
}
export function OverlayIcons({ deck, skin }: { deck: Deck; skin: Skin }) {
  return <OverlaySwitches deck={deck} keyed button={(label, on, flip, title) => <Icon skin={skin} of={label === "Names" ? Users : label === "Minimap" ? MapSymbol : Stamp} name={label} title={title} on={on} onClick={flip} />} />;
}
export function GridIcon({ deck, skin }: { deck: Deck; skin: Skin }) {
  if (!deck.gridded.length) return null;
  return <Icon skin={skin} of={LayoutGrid} name="Every recorded view" keyed="G" on={deck.grid} onClick={() => deck.setGrid(!deck.grid)} />;
}

/** Picks who is in the small window over the map, for the stretch the playhead is in. `style`: the look's colours, as the list is drawn outside the look. */
export function InsetIcon({ deck, skin, style }: { deck: Deck; skin: Skin; style: CSSProperties }) {
  const { insets, on } = deck;
  const none = deck.grid || !on.length;
  const name = "Picture in picture";
  return (
    <Popover.Root>
      <Popover.Trigger disabled={none} aria-label={name} title={none ? `${name}: pick a player first` : `${name}: another player in a small window above the map, for this stretch`} className={cx("grid shrink-0 place-items-center disabled:opacity-30", insets.length ? skin.lit : skin.unlit, skin.shape)}>
        <PictureInPicture2 className={skin.glyph} aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} collisionPadding={8} aria-label={name} style={style} className="z-50 max-h-(--radix-popover-content-available-height) w-72 overflow-y-auto rounded-md border border-(--line) bg-(--panel) p-1.5 text-[12px] leading-4 text-(--text) shadow-2xl outline-none">
          <InsetList deck={deck} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
const SCREENS = { full: { of: Maximize2, name: "Full screen" }, inset: { of: PictureInPicture2, name: "Picture in picture" }, split: { of: Columns2, name: "Split screen" } } as const;
export { SCREENS };

/** Over the video, wherever it is in its box: a button for each way to have more than one player on, and the small windows, which a click makes full screen. All of it is from the playhead on. Without `style` the buttons are left out, for a look that has them elsewhere. */
export function ScreenButtons({ deck, style, className }: { deck: Deck; style?: CSSProperties; className?: string }) {
  if (!screens(deck)) return null;
  const { insets: small } = deck;
  return (
    <div className={cx("pointer-events-none absolute inset-0 grid place-items-center [container-type:size]", className)}>
      <div className="relative aspect-video w-[min(100cqw,177.78cqh)]">
        {small.map((i, k) => {
          const [x, y, w, h] = insets(small.length + 1)[k + 1]!;
          const what = `${deck.heroOf(i)} full screen from here`;
          return (
            <button key={i} aria-label={what} title={`${what}${k ? "" : " (P)"}`} onClick={(e) => { e.stopPropagation(); deck.fullHere(i); }} className="group pointer-events-auto absolute grid place-items-center hover:bg-black/35 hover:ring-2 hover:ring-white focus-visible:ring-2 focus-visible:ring-white"
              style={{ left: `${x * 100}%`, top: `${(y - TITLE / 1080) * 100}%`, width: `${w * 100}%`, height: `${(h + TITLE / 1080) * 100}%` }}>
              <Maximize2 className="size-7 text-white opacity-0 drop-shadow-[0_0_3px_#000] group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden />
            </button>
          );
        })}
        {!deck.fills && <Panes deck={deck} style={style} />}
        {style && <ScreenPair deck={deck} style={style} className="pointer-events-auto absolute right-2 bottom-2" />}
      </div>
    </div>
  );
}
/** Over each part of a split screen: dragged onto another, the two change places. Its button puts someone else there. */
function Panes({ deck, style }: { deck: Deck; style?: CSSProperties }) {
  const { on } = deck;
  const places = boxes(on.length);
  const area = useRef<HTMLDivElement>(null);
  /** The view that is dragged, and the one it is over. */
  const [held, setHeld] = useState<{ view: number; over: number | null } | null>(null);
  /** Whether the press that just ended was a drag, so it isn't a click too. */
  const dragged = useRef(false);
  const [open, setOpen] = useState<number | null>(null);
  const grab = (e: RPointer, view: number) => {
    dragged.current = false;
    if (e.button !== 0) return;
    e.preventDefault();
    const { clientX: x, clientY: y } = e;
    const box = area.current!.getBoundingClientRect();
    let over: number | null = null;
    const move = (p: PointerEvent) => {
      if (!dragged.current && Math.hypot(p.clientX - x, p.clientY - y) < 6) return;
      dragged.current = true;
      const px = (p.clientX - box.left) / box.width, py = (p.clientY - box.top) / box.height;
      const k = places.findIndex(([a, b, w, h]) => px >= a && px < a + w && py >= b && py < b + h);
      over = k < 0 || on[k] === view ? null : on[k]!;
      setHeld({ view, over });
    };
    const end = (p: PointerEvent) => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", end);
      removeEventListener("pointercancel", end);
      setHeld(null);
      if (p.type === "pointerup" && over !== null) deck.swapPanes(view, over);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", end);
    addEventListener("pointercancel", end);
  };
  return (
    <div ref={area} className="absolute inset-0" onClickCapture={(e) => { if (dragged.current) e.stopPropagation(); dragged.current = false; }}>
      {on.map((view, k) => {
        const [x, y, w, h] = places[k]!;
        const name = deck.nameOf(deck.match.players[deck.cast[view]!]!);
        return (
          <div key={view} title={`Drag ${name} onto another player to change places`} onPointerDown={(e) => grab(e, view)}
            className={cx("group pointer-events-auto absolute touch-none select-none", held ? "cursor-grabbing" : "cursor-grab", held?.view === view && "bg-black/50", held?.over === view && "bg-white/20 ring-4 ring-white ring-inset")}
            style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }}>
            {style && (
              <span className="absolute top-2 right-2" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
                <Popover.Root open={open === view} onOpenChange={(to) => setOpen(to ? view : null)}>
                  <Popover.Trigger aria-label={`Switch ${name} for someone else`} title={`Switch ${name} for someone else, from the playhead on`} className="grid size-7 place-items-center rounded-[5px] bg-black/60 text-white opacity-0 group-hover:opacity-100 hover:bg-black/90 focus-visible:opacity-100 data-[state=open]:opacity-100"><ArrowLeftRight className="size-4" aria-hidden /></Popover.Trigger>
                  <Popover.Portal>
                    <Popover.Content align="end" sideOffset={6} collisionPadding={8} aria-label={`Instead of ${name}`} style={style} className="z-50 max-h-(--radix-popover-content-available-height) w-72 overflow-y-auto rounded-md border border-(--line) bg-(--panel) p-1.5 text-[12px] leading-4 text-(--text) shadow-2xl outline-none">
                      <InsetList deck={deck} heading={`Instead of ${name}`} help="Click a player. It starts at the playhead, and the others stay where they are." pick={(i) => { setOpen(null); deck.replacePane(view, i); }} />
                    </Popover.Content>
                  </Popover.Portal>
                </Popover.Root>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

const screens = (deck: Deck) => !deck.grid && deck.showsVideo && deck.on.length > 0 && deck.stretch.on;
/** The two buttons by themselves. */
export function ScreenPair({ deck, style, className }: { deck: Deck; style: CSSProperties; className?: string }) {
  if (!screens(deck)) return null;
  return (
    <div role="group" aria-label="Screen" className={cx("flex gap-1", className)} onClick={(e) => e.stopPropagation()}>
      <ScreenButton deck={deck} style={style} inset />
      <ScreenButton deck={deck} style={style} inset={false} />
    </div>
  );
}
function ScreenButton({ deck, style, inset }: { deck: Deck; style: CSSProperties; inset: boolean }) {
  const [open, setOpen] = useState(false);
  const { of: Symbol, name } = SCREENS[inset ? "inset" : "split"];
  const alone = deck.on.length < 2;
  const lit = !alone && inset === deck.fills;
  const title = alone ? `${name} from here: pick who` : lit ? `End ${name.toLowerCase()} here: only ${deck.heroOf(deck.on[0]!)} from here on` : `${name} from here`;
  return (
    <Popover.Root open={open} onOpenChange={(to) => (alone || !to ? setOpen(to) : lit ? deck.fullHere() : deck.layHere(inset))}>
      <Popover.Trigger aria-label={name} aria-pressed={lit} title={title} className={cx("grid size-7 place-items-center rounded-[5px]", lit ? "bg-white text-black" : "bg-black/60 text-white hover:bg-black/90")}>
        <Symbol className="size-4" aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="end" sideOffset={6} collisionPadding={8} aria-label={name} style={style} className="z-50 max-h-(--radix-popover-content-available-height) w-72 overflow-y-auto rounded-md border border-(--line) bg-(--panel) p-1.5 text-[12px] leading-4 text-(--text) shadow-2xl outline-none">
          <InsetList deck={deck} heading={name} help="Click a player. It starts at the playhead, and what is before stays as it is." pick={(i) => { setOpen(false); deck.layHere(inset, i); }} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function InsetList({ deck, heading = "Picture in picture", help = "Click a player to show them above the map. Click again to take them away. Shift+click adds one more. Alt+click any player, or Alt+1 to 9, does the same.", pick = (i, also) => deck.putInset(i, also) }: { deck: Deck; heading?: string; help?: string; pick?: (view: number, also: boolean) => void }) {
  const { match, insets } = deck;
  const all = useMemo(() => lanedOrder(match).map((slot) => ({ p: match.players[slot]!, lane: laneName(playedLane(match, match.players[slot]!)) })), [match]);
  return (
    <>
      <p className="px-1.5 pt-1 font-semibold">{heading}</p>
      <p className="px-1.5 pb-1.5 text-(--dim)">{help}</p>
      {([0, 1] as const).map((t) => (
        <div key={t} role="group" aria-label={deck.sides[t]} className="border-t border-(--line) py-1">
          <p className="truncate px-1.5 py-1 font-semibold" style={{ color: TEAM_COLOUR[t] }}>{deck.sides[t]}</p>
          {all.filter(({ p }) => p.team === t).map(({ p, lane }) => {
            const i = deck.cast.indexOf(p.slot);
            const lit = insets.includes(i), main = deck.on[0] === i;
            return (
              <button key={p.slot} aria-pressed={lit} disabled={main || i < 0} onClick={(e) => pick(i, e.shiftKey)} title={`${deck.nameOf(p)} (${p.hero})`} className={cx("flex w-full items-center gap-2 rounded-[3px] px-1.5 py-1 text-left select-none disabled:opacity-40", lit ? "bg-(--accent) text-(--on-accent)" : "enabled:hover:bg-(--line)/40")}>
                <Portrait player={p} size={22} round={2} />
                <span className="min-w-0 flex-1 truncate">{deck.nameOf(p)} <span className="opacity-60">{p.hero}</span></span>
                <span className="shrink-0 opacity-60">{main ? "On screen" : !deck.hasView(i) ? "Not recorded" : lane}</span>
              </button>
            );
          })}
        </div>
      ))}
    </>
  );
}

/** The speed it is watched at, between a minus and a plus as in Deadlock's replays. */
export function WatchSpeed({ deck, skin }: { deck: Deck; skin: Skin }) {
  const slower = deck.nextRate(-1), faster = deck.nextRate(1);
  return (
    <div role="group" aria-label="Watching speed" className="flex shrink-0 items-center gap-1">
      <Icon skin={skin} of={Minus} name="Watch slower" keyed="[" disabled={slower === null} onClick={() => slower !== null && deck.setRate(slower)} shape={skin.step} />
      <select aria-label="Watching speed" title="The speed you watch at. Doesn't change the edit. (H for slow motion)" value={deck.rate} onChange={(e) => { deck.setRate(Number(e.target.value)); e.target.blur(); }}
        className={cx("cursor-pointer tabular-nums outline-none focus-visible:ring-1 focus-visible:ring-(--dim)", skin.list, deck.rate === 1 ? "bg-(--bg)" : "bg-(--accent) text-(--on-accent)")}>
        {SPEEDS.map((v) => <option key={v} value={v} className="bg-(--bg) text-(--text)">{v}x</option>)}
      </select>
      <Icon skin={skin} of={Plus} name="Watch faster" keyed="]" disabled={faster === null} onClick={() => faster !== null && deck.setRate(faster)} shape={skin.step} />
    </div>
  );
}

export const dropIcon = (on: boolean) => (on ? Trash2 : ArchiveRestore);

export interface CutAction {
  of: LucideIcon;
  name: string;
  /** What it does, in full. */
  title: string;
  keyed?: string;
  on?: boolean;
  /** Its name in the menu while it is on, as it then does the opposite. */
  back?: string;
  disabled?: boolean;
  run: () => void;
}
/** What cuts the clip, in groups: cutting, taking out, going back. The toolbars and the timeline's menu both have these. */
export function cutActions(deck: Deck): CutAction[][] {
  const { on, empty } = deck.stretch;
  const { selection, selected, cutting, dropping, frozen, holding, mapUp } = deck;
  const many = selection.length > 1;
  const slowing = deck.speeding.filter((s) => s.on);
  const slow = (many ? slowing : deck.speeding).every((s) => s.speed < 1) && (!many || slowing.length > 0);
  const only = cutting && cutting.map((v) => deck.heroOf(v)).join(" and ");
  const theirs = !many && selected?.shared ? deck.heroOf(selected.view) : null;
  const part = many ? `the ${selection.length} selected parts` : selected ? "the selected part" : "this stretch";
  const thaws = !!holding && !selection.length;
  const mapOver = holding ? "this freeze frame" : many ? part : "this stretch";
  return [
    [
      { of: Scissors, name: only ? `Split only ${only}` : "Split", title: only ? `Split only ${only} at the playhead` : "Split at the playhead", keyed: "C", run: () => deck.split() },
      { of: Merge, name: many ? "Join the selected parts" : theirs ? `Join only ${theirs}` : "Join", title: many ? "Join the selected parts to each other, or else each to the one beside it" : theirs ? `Join this part of ${theirs} to the one beside it` : `Join this stretch to the ${deck.at === deck.edit.length - 1 ? "one before" : "next one"}`, keyed: "Shift C", disabled: !deck.canJoin, run: () => deck.joinHere() },
      { of: Snail, name: "Slow motion in the edit", title: slow ? "Back to normal speed" : many ? `Slow motion for ${part}, saved in the edit` : "Slow motion from here, saved in the edit", keyed: "D", on: slow, back: "Back to normal speed", disabled: !slowing.length, run: () => deck.slowHere() },
    ],
    [
      { of: Snowflake, name: "Freeze the last frame", title: frozen ? "Take out the freeze frame" : `Freeze the last frame of ${selected ? "the selected part" : "this stretch"}. Drag its right edge on the timeline to make it longer.`, keyed: "E", on: !!frozen, back: "Take out the freeze frame", disabled: !deck.canFreeze, run: () => deck.freeze() },
      { of: MapPinned, name: "Whole map in the middle", title: mapUp ? `Take the map off ${mapOver}` : `The whole map in the middle of the video, for ${mapOver}`, keyed: "Shift B", on: mapUp, back: "Take the map away", run: () => deck.flipMap() },
    ],
    [
      { of: Eraser, name: thaws ? "Take out the freeze frame" : theirs ? `Take ${theirs} off this part` : `Clear ${part}`, title: thaws ? "Take out the freeze frame" : many ? `Clear ${part}: their players are taken off, and anyone else there stays` : theirs ? `Take only ${theirs} off this part. The others stay.` : `Clear ${part}: nobody is picked for it until you pick someone`, keyed: "Delete", disabled: thaws ? false : selected ? !dropping.on || selection.every((p) => deck.isUnder(p.view, p.k)) : !on || empty || deck.insets.length > 0, run: () => deck.clear() },
      { of: dropIcon(dropping.on), name: `${dropping.on ? "Drop" : "Keep"} ${part}`, title: dropping.on ? `Drop ${part}: the clip skips it, for everyone` : `Keep ${part}`, keyed: "X", run: () => deck.drop() },
    ],
    [
      { of: Undo2, name: "Undo", title: "Undo", keyed: "Ctrl Z", disabled: !deck.canUndo, run: () => deck.undo() },
      { of: Redo2, name: "Redo", title: "Redo", keyed: "Ctrl Y", disabled: !deck.canRedo, run: () => deck.redo() },
      { of: RotateCcw, name: "Start over", title: "Start over: one whole clip again. Undo brings the edit back.", disabled: deck.whole, run: () => deck.startOver() },
    ],
  ];
}

/** Those as buttons, for the left of a timeline. `rule`: what parts the groups. */
export function CutIcons({ deck, skin, rule }: { deck: Deck; skin: Skin; rule?: ReactNode }) {
  return cutActions(deck).map((group, i) => (
    <Fragment key={i}>
      {i > 0 && rule}
      {group.map((a, k) => <Icon key={k} skin={skin} of={a.of} name={a.name} title={a.keyed ? `${a.title} (${a.keyed})` : a.title} on={a.on} disabled={a.disabled} onClick={a.run} />)}
    </Fragment>
  ));
}

/** The same on a right-click, over `children`. `style`: the look's colours, as it is drawn outside the look. */
export function CutMenu({ deck, style, children }: { deck: Deck; style: CSSProperties; children: ReactNode }) {
  const groups = cutActions(deck);
  if (deck.cutting !== null) groups[0]!.splice(1, 0, { of: Scissors, name: "Split everyone", title: "Split everyone on screen at the playhead", run: () => deck.split(true) });
  if (deck.insets.length)
    groups.splice(1, 0, [
      { of: Scissors, name: "Split the small window", title: "Split only the small window at the playhead", keyed: "Alt C", run: () => deck.splitInset() },
      { of: Merge, name: "Join the small window", title: "Join it to the small window beside it", keyed: "Alt Shift C", disabled: !deck.canJoinInset, run: () => deck.joinInset() },
      { of: Eraser, name: "Take the small window away", title: "Take the small window away for this part", keyed: "Alt Delete", run: () => deck.clearInset() },
    ]);
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content collisionPadding={8} aria-label="Cutting" style={style} onCloseAutoFocus={(e) => e.preventDefault()}
          className="z-50 min-w-56 rounded-md border border-(--line) bg-(--panel) p-1 text-[12px] leading-4 text-(--text) shadow-2xl select-none">
          {groups.map((group, i) => (
            <Fragment key={i}>
              {i > 0 && <ContextMenu.Separator className="my-1 h-px bg-(--line)" />}
              {group.map((a) => (
                <ContextMenu.Item key={a.name} title={a.title} disabled={a.disabled} onSelect={a.run} className="flex cursor-default items-center gap-2.5 rounded-[3px] px-2 py-1.5 outline-none data-disabled:opacity-35 data-highlighted:bg-(--accent) data-highlighted:text-(--on-accent)">
                  <a.of className="size-4 shrink-0" aria-hidden />
                  <span className="flex-1">{(a.on && a.back) || a.name}</span>
                  <span className="pl-4 opacity-60">{a.keyed}</span>
                </ContextMenu.Item>
              ))}
            </Fragment>
          ))}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}
