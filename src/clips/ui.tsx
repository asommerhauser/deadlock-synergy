import { useRef, useState, type ReactNode } from "react";
import { DropdownMenu, Popover } from "radix-ui";
import { Check, ChevronRight } from "lucide-react";
import { cuttingRoom } from "../workspace/looks/CuttingRoom";
import { cx } from "../workspace/parts";
import { inBar } from "../workspace/match";
import { putPeople, rowActions } from "../workspace/merge";
import { library } from "../app/library";
import { queue } from "../app/queue";
import { closeClipMenu, useClipMenu } from "./menu";
import { clips, inOrder, QUEUE, useClips, type Found, type Folder } from "./store";

/** The clips screen's colours, the cutting room's. Menus are drawn outside the screen, so they need them too. */
export const LOOK = { ...cuttingRoom.vars, fontFamily: cuttingRoom.font };

export function Button({ onClick, disabled, strong, title, children }: { onClick: () => void; disabled?: boolean; strong?: boolean; title?: string; children: ReactNode }) {
  return <button type="button" title={title} onClick={onClick} disabled={disabled} className={cx("rounded-[3px] px-2.5 py-1 font-semibold whitespace-nowrap disabled:opacity-40", strong ? "bg-[#f0f1f2] text-[#161719]" : "bg-white/10 enabled:hover:bg-white/20")}>{children}</button>;
}
export const field = "min-w-0 rounded-[3px] bg-black/40 px-2 py-1 outline-none placeholder:text-(--dim) focus:ring-1 focus:ring-(--dim)";

/** A name that is changed by typing over it. One left empty goes back to what it was. */
export function Name({ value, onChange, label, className, placeholder, empty }: { value: string; onChange: (name: string) => void; label: string; className?: string; placeholder?: string; /** Can be left empty. */ empty?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const end = () => {
    const now = text?.trim();
    if (now !== undefined && now !== value && (now || empty)) onChange(now);
    setText(null);
  };
  return (
    <input aria-label={label} title={label} value={text ?? value} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={end}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setText(null);
      }}
      className={cx("min-w-0 truncate rounded-[3px] bg-transparent outline-none placeholder:text-(--dim) hover:bg-white/5 focus:bg-black/40 focus:ring-1 focus:ring-(--dim)", className)} />
  );
}

/** Asks for a name in place, then makes something of it. */
export function NewName({ children, placeholder, make, className }: { children: ReactNode; placeholder: string; make: (name: string) => void; className?: string }) {
  const [on, setOn] = useState(false);
  if (!on) return <button type="button" onClick={() => setOn(true)} className={cx("rounded-[3px] px-2 py-1 text-left text-(--dim) hover:bg-white/5 hover:text-(--text)", className)}>{children}</button>;
  return (
    <form className="flex px-1 py-0.5" onSubmit={(e) => {
      e.preventDefault();
      const name = String(new FormData(e.currentTarget).get("name")).trim();
      if (name) make(name);
      setOn(false);
    }}>
      <input name="name" autoFocus aria-label={placeholder} placeholder={placeholder} className={cx(field, "w-full")} onBlur={(e) => e.currentTarget.form?.requestSubmit()}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          e.preventDefault();
          setOn(false);
        }} />
    </form>
  );
}

/** Folders by section, those in none first. */
export function sectioned(): { id: string | null; name: string; folders: Folder[] }[] {
  const { sections, folders } = clips.data;
  return [{ id: null, name: "" }, ...sections].map((s) => ({ ...s, folders: folders.filter((f) => f.section === s.id) }));
}

/** Puts clips in folders and presentations. */
export function AddMenu({ list, className, children, title }: { list: Found[]; className: string; children: ReactNode; title?: string }) {
  useClips();
  const inIt = (folder: string) => list.filter((f) => clips.saved(f.key)?.folders.includes(folder)).length;
  const row = "flex w-full items-center gap-2 rounded-[3px] px-2 py-1 text-left hover:bg-white/10";
  return (
    <Popover.Root>
      <Popover.Trigger asChild><button type="button" title={title} disabled={!list.length} className={className} onClick={(e) => e.stopPropagation()}>{children}</button></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} collisionPadding={8} onClick={(e) => e.stopPropagation()} style={LOOK}
          className="z-50 flex max-h-(--radix-popover-content-available-height) w-72 flex-col overflow-y-auto rounded-md border border-(--line) bg-(--panel) p-1.5 text-[13px] leading-5 text-(--text) shadow-2xl outline-none">
          <p className="px-2 py-1 font-semibold">Folders</p>
          {sectioned().map((s) => s.folders.length > 0 && (
            <div key={s.id}>
              {s.name && <p className="px-2 pt-1 text-(--dim)">{s.name}</p>}
              {s.folders.map((f) => {
                const n = inIt(f.id);
                const all = n === list.length;
                return (
                  <button key={f.id} type="button" role="checkbox" aria-checked={all ? true : n ? "mixed" : false} onClick={() => clips.inFolder(list, f.id, !all)} className={row}>
                    <span className="grid size-4 shrink-0 place-items-center rounded-[3px] border border-(--dim) text-[11px] leading-none">{all ? "✓" : n ? "–" : ""}</span>
                    <span className="truncate">{f.name}</span>
                  </button>
                );
              })}
            </div>
          ))}
          <NewName placeholder="Folder name" make={(name) => clips.inFolder(list, clips.addFolder(name), true)}>New folder</NewName>
          <p className="mt-1.5 border-t border-(--line) px-2 pt-2 pb-1 font-semibold">Presentations</p>
          {clips.data.presentations.map((p) => {
            const has = new Set(p.slides.map((s) => s.clip));
            const all = list.every((f) => has.has(f.key));
            return (
              <button key={p.id} type="button" disabled={all} onClick={() => clips.present(list, p.id)} className={cx(row, "disabled:hover:bg-transparent")}>
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className="text-(--dim)">{all ? "Added" : "Add"}</span>
              </button>
            );
          })}
          <NewName placeholder="Presentation name" make={(name) => clips.present(list, clips.addPresentation(name))}>New presentation</NewName>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The user's tags of some clips, to take off and add to. One only some of them have says how many; a click on it gives it to all. */
export function Tags({ list, chosen = [], flip, offer }: { list: Found[]; /** Tags the clips are filtered by. */ chosen?: string[]; flip?: (tag: string) => void; /** With the tags already in use, to pick from. */ offer?: boolean }) {
  useClips();
  const [text, setText] = useState("");
  const of = (f: Found) => clips.saved(f.key)?.tags ?? [];
  const tags = [...new Set(list.flatMap(of))];
  const everyones = (t: string) => list.every((f) => of(f).includes(t));
  const known = clips.tagsBut(tags);
  const add = (said: string) => {
    // The same tag typed another way is the same tag.
    const tag = [...tags, ...known].find((k) => k.toLowerCase() === said.trim().toLowerCase()) ?? said.trim();
    if (tag && !everyones(tag)) clips.change(list, (c) => ({ tags: c.tags.includes(tag) ? c.tags : [...c.tags, tag] }));
    setText("");
  };
  const typed = text.trim().toLowerCase();
  const offered = offer ? known.filter((t) => t.toLowerCase().includes(typed)).slice(0, 20) : [];
  return (
    <>
      <div className="flex flex-wrap gap-1.5">
        {tags.map((t) => {
          const all = everyones(t);
          const label = all ? t : `${t}, ${list.filter((f) => of(f).includes(t)).length} of ${list.length}`;
          return (
            <span key={t} className={cx("flex max-w-full rounded-[3px]", all ? "bg-[#214b3d]" : "border border-[#214b3d]")}>
              {flip || !all
                ? <button type="button" aria-pressed={flip && chosen.includes(t)} title={all ? "Show clips with this tag" : "Give it to all of them"} onClick={() => (all ? flip?.(t) : add(t))} className="min-w-0 truncate py-0.5 pl-2">{label}</button>
                : <span className="min-w-0 truncate py-0.5 pl-2">{label}</span>}
              <button type="button" title="Take this tag off" aria-label={`Remove tag ${t}`} onClick={() => clips.change(list, (c) => ({ tags: c.tags.filter((x) => x !== t) }))} className="px-1.5 opacity-60 hover:opacity-100">✕</button>
            </span>
          );
        })}
        <form onSubmit={(e) => { e.preventDefault(); add(text); }}>
          <input value={text} onChange={(e) => setText(e.target.value)} list={offer ? undefined : "known-tags"} autoComplete="off" aria-label="Add a tag" placeholder="Add a tag" className={cx(field, "w-28 py-0.5")} />
          {!offer && <datalist id="known-tags">{known.map((t) => <option key={t} value={t} />)}</datalist>}
        </form>
      </div>
      {offered.length > 0 && (
        <div role="group" aria-label="Tags in use" className="mt-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
          {offered.map((t) => <button key={t} type="button" title="Add this tag" onClick={() => add(t)} className="max-w-full truncate rounded-[3px] bg-white/8 px-2 py-0.5 hover:bg-white/15">+ {t}</button>)}
        </div>
      )}
    </>
  );
}

/** Gives a clip a name. Empty, or the title it was found with: it goes by that again. */
export function rename(f: Found, to: string) {
  const name = to.trim() === clips.say(f, f.title) ? "" : to.trim();
  if (name !== (clips.saved(f.key)?.name ?? "")) clips.change([f], () => ({ name }));
}

export const MENU = "z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-40 overflow-y-auto rounded-md border border-(--line) bg-(--panel) p-1 text-[12px] leading-4 text-(--text) shadow-2xl select-none";
export const ITEM = "flex cursor-default items-center gap-2 rounded-[3px] px-2 py-1 outline-none data-disabled:opacity-40 data-highlighted:bg-(--accent) data-highlighted:text-(--on-accent)";

/** A line of a menu with a tick, which leaves the menu open. */
function Tick({ on, flip, disabled, children }: { on: boolean; flip: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <DropdownMenu.CheckboxItem checked={on} disabled={disabled} onSelect={(e) => e.preventDefault()} onCheckedChange={flip} className={ITEM}>
      <Check className={cx("size-3.5 shrink-0", !on && "invisible")} aria-hidden />
      <span className="max-w-48 truncate">{children}</span>
    </DropdownMenu.CheckboxItem>
  );
}
function Sub({ name, children }: { name: string; children: ReactNode }) {
  return (
    <DropdownMenu.Sub>
      <DropdownMenu.SubTrigger className={ITEM}><span className="flex-1">{name}</span><ChevronRight className="size-3.5" aria-hidden /></DropdownMenu.SubTrigger>
      <DropdownMenu.Portal><DropdownMenu.SubContent collisionPadding={8} style={LOOK} className={MENU}>{children}</DropdownMenu.SubContent></DropdownMenu.Portal>
    </DropdownMenu.Sub>
  );
}

/** What a right-click on a clip opens. In the workspace it also has its players, merging and splitting. */
export function ClipMenu() {
  const menu = useClipMenu();
  return menu && <Menu key={`${menu.x} ${menu.y} ${menu.list[0]?.key}`} {...menu} />;
}
function Menu({ list, x, y, rows, remove }: NonNullable<ReturnType<typeof useClipMenu>>) {
  useClips();
  const one = list.length === 1 ? list[0]! : null;
  /** What is being typed, once that was picked. */
  const [typing, setTyping] = useState<"name" | "tag" | null>(null);
  const moment = rows && one ? rows.moments[0]! : null;
  const [people, setPeople] = useState(moment?.people ?? []);
  const tagged = (t: string) => list.every((f) => clips.saved(f.key)?.tags.includes(t));
  const flipTag = (t: string, on: boolean) => clips.change(list, (c) => ({ tags: on ? [...new Set([...c.tags, t])] : c.tags.filter((k) => k !== t) }));
  /** The players are put in once the menu closes, as that opens the clip again. */
  const settle = () => {
    if (rows && moment && people.join() !== moment.people.join()) putPeople(rows.deck, rows.file, moment, people);
  };
  /** Closes the menu for something else. The menu's own closing comes after, and then has nothing left to do. */
  const picked = useRef(false);
  const pick = (what: () => void) => () => {
    picked.current = true;
    settle();
    what();
  };
  if (typing) return <Typed {...{ x, y }} label={typing === "name" ? "Name" : "New tag"} value={typing === "name" ? clips.titleOf(one!) : ""} done={(text) => {
    if (typing === "name") rename(one!, text);
    else if (text.trim()) flipTag(clips.tagsBut([]).find((t) => t.toLowerCase() === text.trim().toLowerCase()) ?? text.trim(), true);
  }} />;
  return (
    <DropdownMenu.Root open modal={false} onOpenChange={(on) => {
      if (on || picked.current) return;
      settle();
      closeClipMenu();
    }}>
      <DropdownMenu.Trigger asChild><span aria-hidden className="pointer-events-none fixed size-0" style={{ left: x, top: y }} /></DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={2} collisionPadding={8} aria-label="Clip" style={LOOK} onCloseAutoFocus={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()} className={MENU}>
          {one && <DropdownMenu.Item className={ITEM} onSelect={pick(() => setTyping("name"))}>Rename</DropdownMenu.Item>}
          {rows && moment && (
            <Sub name="Players">
              {([0, 1] as const).map((team) => (
                <DropdownMenu.Group key={team} aria-label={rows.deck.sides[team]} className={cx(team === 1 && "mt-1 border-t border-(--line) pt-1")}>
                  {inBar(rows.deck.match, team).map((p) => {
                    const on = people.includes(p.slot);
                    return <Tick key={p.slot} on={on} disabled={on && people.length === 1} flip={() => setPeople(on ? people.filter((s) => s !== p.slot) : [...people, p.slot])}>{p.hero}</Tick>;
                  })}
                </DropdownMenu.Group>
              ))}
            </Sub>
          )}
          <Sub name="Tags">
            {clips.tagsBut([]).map((t) => <Tick key={t} on={tagged(t)} flip={() => flipTag(t, !tagged(t))}>{t}</Tick>)}
            <DropdownMenu.Item className={ITEM} onSelect={pick(() => setTyping("tag"))}>New tag...</DropdownMenu.Item>
          </Sub>
          <DropdownMenu.Item className={ITEM} onSelect={pick(() => { closeClipMenu(); void queue.add(list); })}>{one ? "Add to recording queue" : `Add ${list.length} to recording queue`}</DropdownMenu.Item>
          {rows && rowActions(rows.deck, rows.file, rows.moments).map((a) => (
            <DropdownMenu.Item key={a.name} disabled={!!a.not} className={ITEM} onSelect={pick(() => { closeClipMenu(); a.run(); })}>
              <span className="flex-1">{a.name}</span>{a.not && <span className="pl-3">{a.not}</span>}
            </DropdownMenu.Item>
          ))}
          {remove && <DropdownMenu.Item className={ITEM} onSelect={pick(() => { closeClipMenu(); remove(); })}>{one ? "Delete" : `Delete ${list.length} clips`}</DropdownMenu.Item>}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
/** One line to type in where the menu was. Enter or a click elsewhere keeps it, Escape doesn't. */
function Typed({ x, y, label, value, done }: { x: number; y: number; label: string; value: string; done: (text: string) => void }) {
  const [text, setText] = useState(value);
  const at = useRef({ getBoundingClientRect: () => new DOMRect(x, y, 0, 0) });
  const close = (keep: boolean) => {
    if (keep) done(text);
    closeClipMenu();
  };
  return (
    <Popover.Root open onOpenChange={(on) => !on && close(true)}>
      <Popover.Anchor virtualRef={at} />
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={2} collisionPadding={8} aria-label={label} style={LOOK} onEscapeKeyDown={(e) => { e.preventDefault(); close(false); }} onCloseAutoFocus={(e) => e.preventDefault()}
          className="z-50 w-56 rounded-md border border-(--line) bg-(--panel) p-1 text-[12px] leading-4 text-(--text) shadow-2xl outline-none">
          <form onSubmit={(e) => { e.preventDefault(); close(true); }}>
            <input autoFocus value={text} maxLength={120} aria-label={label} placeholder={label} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.currentTarget.select()} className={cx(field, "w-full")} />
          </form>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** What was just removed, with a button to bring it back. */
export function Removed() {
  useClips();
  if (!clips.removed) return null;
  return (
    <div role="status" className="fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-3 rounded-md bg-[#f0f1f2] py-1.5 pr-2 pl-4 text-[13px] leading-5 text-[#161719] shadow-2xl">
      {clips.removed.text}
      <button onClick={() => clips.bringBack()} className="rounded-[3px] px-2 py-0.5 font-semibold hover:bg-black/10">Undo</button>
      <button onClick={() => clips.forgetRemoved()} aria-label="Close" className="rounded-[3px] px-2 py-0.5 hover:bg-black/10">✕</button>
    </div>
  );
}

/** Opens a presentation as one video. */
export function watch(id: string) {
  clips.presenting = { id, at: 0 };
  library.show("film");
}

/** Plays clips one after another, full screen, in the order they were played. Nothing is saved. */
export function playAll(list: Found[], name: string) {
  clips.queue = { id: QUEUE, name, slides: inOrder(list).map((f) => ({ id: f.key, clip: f.key, title: "", notes: "" })) };
  present(QUEUE);
}

/** Starts presenting, full screen. */
export function present(id: string, at = 0) {
  clips.presenting = { id, at };
  library.show("present");
}
