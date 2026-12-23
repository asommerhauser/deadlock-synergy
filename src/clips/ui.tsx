import { useState, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { cuttingRoom } from "../workspace/looks/CuttingRoom";
import { cx } from "../workspace/parts";
import { library } from "../app/library";
import { clips, useClips, type Found, type Folder } from "./store";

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

/** Starts presenting, full screen. */
export function present(id: string, at = 0) {
  clips.presenting = { id, at };
  library.show("present");
}
