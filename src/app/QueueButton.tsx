import { useState, type ReactElement } from "react";
import { ContextMenu, Popover } from "radix-ui";
import { Check } from "lucide-react";
import { clips, useClips } from "../clips/store";
import { Button, field, ITEM, LOOK } from "../clips/ui";
import { cx, Portrait } from "../workspace/parts";
import { placeOf, queue, useQueue, type Queued } from "./queue";
import { EACH, lasts } from "./RecordButton";
import { recording, useRecording } from "./recording";

// The clips that wait to be recorded: what is in the queue, in which order, and whose views.

/** Getting to a clip, in seconds: opening its replay and finding its place in it. */
const GETTING_THERE = 10;
const time = (q: Queued) => q.players.filter((p) => q.views.includes(p.slot)).reduce((n, p) => n + p.seconds + EACH, GETTING_THERE);
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** Opens the queue. Says how many clips are in it. */
export function QueueButton() {
  useQueue();
  useClips();
  const { text } = useRecording();
  const n = queue.list.length;
  return (
    <>
      <Popover.Root>
        <Popover.Trigger asChild>
          <button title="Clips to record in one go" className="flex items-center gap-1.5 rounded px-2.5 py-1 whitespace-nowrap hover:bg-white/15 data-[state=open]:bg-white/15">
            {text !== null && <span className="size-2 animate-pulse rounded-full bg-[#e5604d]" aria-label="Recording" />}
            Queue
            {n > 0 && <span className="rounded-full bg-[#e5604d] px-1.5 text-[11px] leading-4 font-semibold text-black tabular-nums">{n}</span>}
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content align="start" sideOffset={6} collisionPadding={8} aria-label="Recording queue" style={LOOK} onOpenAutoFocus={(e) => e.preventDefault()}
            className="z-50 flex max-h-(--radix-popover-content-available-height) w-[440px] flex-col rounded-md border border-(--line) bg-(--panel) text-[13px] leading-5 text-(--text) shadow-2xl outline-none">
            <Manager />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {queue.note && <button onClick={() => queue.say(null)} title={`${queue.note} Click to dismiss.`} className="max-w-[360px] truncate text-[#ff9c8c]">{queue.note}</button>}
    </>
  );
}

function Manager() {
  const { text, problem } = useRecording();
  const [adding, setAdding] = useState(false);
  const { list } = queue;
  const views = list.reduce((n, q) => n + q.views.length, 0);
  return (
    <>
      <div className="flex items-center gap-2 border-b border-(--line) p-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold">{adding ? "Add clips to the queue" : "Recording queue"}</h2>
          {list.length > 0 && <p className="text-(--dim) tabular-nums">{count(list.length, "clip")}, {count(views, "view")}, about {lasts(list.reduce((n, q) => n + time(q), 0))}</p>}
        </div>
        <Button onClick={() => setAdding(!adding)}>{adding ? "Back to the queue" : "Add clips"}</Button>
      </div>
      {adding ? <Picker /> : <List list={list} />}
      <div className="border-t border-(--line) p-3">
        {text !== null ? (
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1" aria-live="polite">{text}</p>
            <Button strong onClick={() => recording.stop()}>Stop</Button>
          </div>
        ) : (
          <>
            {problem && <p role="alert" className="mb-2 text-[#ff9c8c]">{problem}</p>}
            <p className="mb-2 text-[12px] text-(--dim)">Deadlock takes over the screen, so leave the PC alone until it's done. If Deadlock crashes, it is started again and the queue goes on.</p>
            <button type="button" disabled={!list.length} onClick={() => void queue.record()} className="w-full rounded-[3px] bg-[#e5604d] py-1.5 font-semibold text-black enabled:hover:bg-[#f0705d] disabled:opacity-40">{list.length > 1 ? `Record all ${list.length} clips` : "Record"}</button>
          </>
        )}
      </div>
    </>
  );
}

function List({ list }: { list: Queued[] }) {
  const [dragging, setDragging] = useState<string | null>(null);
  /** The gap the dragged one would drop into. */
  const [gap, setGap] = useState<number | null>(null);
  const end = () => {
    setDragging(null);
    setGap(null);
  };
  if (!list.length) return <p className="p-4 text-(--dim)">Nothing in the queue. Press Add clips, right-click a clip or moment, or open Record on one and press Add to queue.</p>;
  return (
    <ol className="min-h-0 flex-1 overflow-y-auto" title="Drag to change the order. Right-click to choose whose views are recorded."
      onDragOver={(e) => { if (dragging) e.preventDefault(); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setGap(null); }}
      onDrop={(e) => {
        e.preventDefault();
        if (dragging && gap !== null) queue.move(dragging, list[gap]?.id ?? null);
        end();
      }}>
      {list.map((q, i) => (
        <Item key={q.id} q={q} i={i} list={list}>
          <li draggable onDragStart={(e) => { setDragging(q.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", clips.titleOf(q.clip)); }} onDragEnd={end}
            onDragOver={(e) => {
              if (!dragging) return;
              const r = e.currentTarget.getBoundingClientRect();
              setGap(e.clientY > r.top + r.height / 2 ? i + 1 : i);
            }}
            className={cx("group relative flex cursor-grab items-center gap-3 border-b border-(--line)/50 py-2 pr-2 pl-3 select-none hover:bg-white/5 data-[state=open]:bg-white/10", dragging === q.id && "opacity-40")}>
            {(gap === i || (gap === i + 1 && i === list.length - 1)) && <span className={cx("pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-[#62c7a0]", gap === i ? "top-0" : "bottom-0")} />}
            <span className="w-5 shrink-0 text-right text-(--dim) tabular-nums">{i + 1}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{clips.titleOf(q.clip)}</span>
              <span className="block truncate text-(--dim)" title={clips.placeOf(q.clip)}>{clips.placeOf(q.clip)}</span>
              <span className="mt-1 flex flex-wrap gap-0.5">
                {q.players.filter((p) => q.views.includes(p.slot)).map((p) => <span key={p.slot} title={`${clips.nameOf(p)}, ${p.hero}`}><Portrait player={p} size={22} round={3} /></span>)}
              </span>
              {q.problem && <span className="mt-1 block text-[12px] text-[#ff9c8c]">{q.problem}</span>}
            </span>
            {queue.isOn(q)
              ? <span className="animate-pulse px-1.5 text-[#ff9c8c]">Recording</span>
              : (
                <>
                  <span className="text-(--dim) tabular-nums">{lasts(time(q))}</span>
                  <button type="button" onClick={() => queue.remove(q.id)} title="Take it out of the queue" aria-label={`Take ${clips.titleOf(q.clip)} out of the queue`} className="grid size-6 place-items-center rounded-[3px] text-(--dim) hover:bg-white/15 hover:text-(--text)">✕</button>
                </>
              )}
          </li>
        </Item>
      ))}
    </ol>
  );
}

const HAD = { none: "", short: "Partly recorded", whole: "Recorded", lent: "Recorded" };

/** A row with its menu: whose views, its place, and taking it out. */
function Item({ q, i, list, children }: { q: Queued; i: number; list: Queued[]; children: ReactElement }) {
  const row = (p: Queued["players"][number]) => {
    const on = q.views.includes(p.slot);
    return (
      <ContextMenu.CheckboxItem key={p.slot} checked={on} disabled={on && q.views.length === 1} onSelect={(e) => e.preventDefault()} onCheckedChange={() => queue.flip(q.id, p.slot)} className={ITEM}>
        <Check className={cx("size-3.5 shrink-0", !on && "invisible")} aria-hidden />
        <Portrait player={p} size={18} round={2} />
        <span className="min-w-0 flex-1 truncate">{p.hero} <span className="opacity-60">{clips.nameOf(p)}</span></span>
        <span className="pl-3 opacity-60">{HAD[p.had]}</span>
      </ContextMenu.CheckboxItem>
    );
  };
  const side = (team: 0 | 1) => (
    <ContextMenu.Group aria-label={clips.sideName(q.clip.file, team)}>
      <ContextMenu.Label className="px-2 pt-1.5 pb-0.5 opacity-60">{clips.sideName(q.clip.file, team)}</ContextMenu.Label>
      {q.players.filter((p) => p.team === team).map(row)}
    </ContextMenu.Group>
  );
  const line = <ContextMenu.Separator className="my-1 h-px bg-(--line)" />;
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild disabled={queue.isOn(q)}>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        {/* The screen under it has keys of its own. */}
        <ContextMenu.Content collisionPadding={8} aria-label={clips.titleOf(q.clip)} style={LOOK} onKeyDown={(e) => e.stopPropagation()}
          className="z-50 max-h-(--radix-context-menu-content-available-height) w-64 overflow-y-auto rounded-md border border-(--line) bg-(--panel) p-1 text-[12px] leading-4 text-(--text) shadow-2xl select-none">
          {side(0)}
          {side(1)}
          {line}
          <ContextMenu.Item className={ITEM} disabled={!i} onSelect={() => queue.move(q.id, list[i - 1]!.id)}>Move up</ContextMenu.Item>
          <ContextMenu.Item className={ITEM} disabled={i === list.length - 1} onSelect={() => queue.move(q.id, list[i + 2]?.id ?? null)}>Move down</ContextMenu.Item>
          {line}
          <ContextMenu.Item className={ITEM} onSelect={() => queue.remove(q.id)}>Take out of the queue</ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

/** The most clips that are listed at once. */
const MOST = 100;

/** The clips on the Clips screen, to put in the queue. */
function Picker() {
  const [words, setWords] = useState("");
  /** Being added: its game may have to be opened for that. */
  const [busy, setBusy] = useState<string | null>(null);
  const asked = words.toLowerCase().split(/\s+/).filter(Boolean);
  const all = clips.all().filter((c) => {
    const said = [clips.titleOf(c), clips.gameLabel(c.file), ...c.tags, ...c.people.flatMap((p) => [p.hero, clips.nameOf(p)])].join(" ").toLowerCase();
    return asked.every((w) => said.includes(w));
  });
  const there = new Set(queue.list.map((q) => q.id));
  return (
    <>
      <div className="p-3 pb-2"><input type="search" autoFocus aria-label="Search clips" value={words} onChange={(e) => setWords(e.target.value)} placeholder="Search your clips" className={cx(field, "w-full py-1.5")} /></div>
      <div className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-1.5">
        {all.slice(0, MOST).map((c) => {
          const has = there.has(placeOf(c.file, c));
          return (
            <button key={c.key} type="button" disabled={has || busy !== null} onClick={() => { setBusy(c.key); void queue.add([c]).finally(() => setBusy(null)); }} className="flex w-full items-center gap-3 rounded-[3px] px-2 py-1 text-left enabled:hover:bg-white/10">
              <span className="min-w-0 flex-1">
                <span className="block truncate">{clips.titleOf(c)}</span>
                <span className="block truncate text-(--dim)" title={clips.placeOf(c)}>{clips.placeOf(c)}</span>
              </span>
              <span className="text-(--dim)">{has ? "In the queue" : busy === c.key ? "Adding" : "Add"}</span>
            </button>
          );
        })}
        {!all.length && <p className="px-2 py-2 text-(--dim)">{words ? "No clips match that." : "No saved clips yet. Moments you haven't saved can be added by right-clicking them."}</p>}
        {all.length > MOST && <p className="px-2 py-2 text-(--dim)">Search to find the other {all.length - MOST}.</p>}
      </div>
    </>
  );
}
