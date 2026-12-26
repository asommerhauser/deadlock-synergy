import { useEffect, useId, useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from "react";
import { library, useLibrary } from "../app/library";
import { shrunk } from "../app/picture";
import { Flags } from "../workspace/flags";
import { cx, KindMark, Portrait, TEAM_COLOUR } from "../workspace/parts";
import { Slides } from "./Slides";
import { Player } from "./Player";
import { lasts, type Showing } from "./Stage";
import { clips, momentOf, useClips, type Found, type Place } from "./store";
import { filter, gameTag, GROUPS, valuesOf, type Chosen, type Group, type Tag } from "./tags";
import { openClipMenu } from "./menu";
import { AddMenu, Button, ClipMenu, field, LOOK, Name, NewName, playAll, Removed, rename, sectioned, Tags } from "./ui";

// The clips that were kept, from every game: folders, tags and presentations down the left, what is in the chosen one in the middle, and the
// chosen clip playing on the right.

/** What is being dragged onto a folder or a presentation. */
let dragged: Found[] = [];
const same = (a: Place, b: Place) => a.on === b.on && ("id" in a ? a.id : "") === ("id" in b ? b.id : "");

/** Kept while other screens are open. */
let kept: { chosen: Chosen; words: string } = { chosen: {}, words: "" };

export function ClipsScreen() {
  const version = useClips();
  const [chosen, setChosen] = useState(kept.chosen);
  const [words, setWords] = useState(kept.words);
  kept = { chosen, words };
  const { place } = clips;
  const all = useMemo(() => clips.all(), [version]);
  const here = useMemo(() => (place.on === "folder" ? all.filter((c) => c.folders.includes(place.id)) : all), [all, place]);
  const { list, groups } = useMemo(() => filter(here, chosen, words), [here, chosen, words, version]);
  const flip = (group: Group, value: string) => setChosen((was) => {
    const now = was[group] ?? [];
    return { ...was, [group]: now.includes(value) ? now.filter((v) => v !== value) : [...now, value] };
  });
  const presentation = place.on === "presentation" ? clips.presentation(place.id) : undefined;
  return (
    <div className="flex h-full flex-col bg-(--line) text-[13px] leading-5 text-(--text)" style={LOOK}>
      {clips.error && <p role="alert" className="mb-px bg-[#4a211b] px-4 py-2">{clips.error}</p>}
      <div className="grid min-h-0 flex-1 grid-cols-[236px_minmax(0,1fr)] gap-px">
        <Rail groups={presentation ? null : groups} chosen={chosen} flip={flip} />
        {presentation
          ? <Slides key={presentation.id} p={presentation} />
          : <Browse key={JSON.stringify(place)} list={list} total={here.length} chosen={chosen} flip={flip} clear={() => { setChosen({}); setWords(""); }} words={words} setWords={setWords} />}
      </div>
      <Removed />
      <ClipMenu />
    </div>
  );
}

// The left side

function Rail({ groups, chosen, flip }: { groups: ReturnType<typeof filter>["groups"] | null; chosen: Chosen; flip: (g: Group, value: string) => void }) {
  const { data } = clips;
  const saved = Object.values(data.clips);
  const heading = "flex items-center justify-between px-3 pt-4 pb-1 font-semibold";
  return (
    <nav className="min-h-0 overflow-y-auto bg-(--panel) pb-6">
      <div className="px-1 pt-2">
        <PlaceRow to={{ on: "saved" }} count={saved.length}>All clips</PlaceRow>
      </div>

      <h2 className={heading}>Presentations</h2>
      <div className="px-1">
        {data.presentations.map((p) => <PlaceRow key={p.id} to={{ on: "presentation", id: p.id }} count={p.slides.length} drop={(list) => clips.present(list, p.id)}>{p.name}</PlaceRow>)}
        <NewName className="w-full" placeholder="Presentation name" make={(name) => clips.go({ on: "presentation", id: clips.addPresentation(name) })}>New presentation</NewName>
      </div>

      <h2 className={heading}>Folders</h2>
      <div className="px-1">
        {sectioned().map((s) => (
          <div key={s.id} className={cx(s.id && "group/section mt-2")}>
            {s.id && (
              <div className="flex items-center">
                <Name label="Section name" value={s.name} onChange={(name) => clips.renameSection(s.id!, name)} className="flex-1 px-2 py-0.5 text-(--dim)" />
                <button onClick={() => clips.removeSection(s.id!)} title="Remove this section and keep its folders" aria-label={`Remove section ${s.name}`} className="rounded-[3px] px-1.5 text-(--dim) opacity-0 group-hover/section:opacity-100 hover:text-(--text) focus-visible:opacity-100">✕</button>
              </div>
            )}
            <div className={cx(s.id && "ml-2 border-l border-(--line) pl-1")}>
              {s.folders.map((f) => <PlaceRow key={f.id} to={{ on: "folder", id: f.id }} count={saved.filter((c) => c.folders.includes(f.id)).length} drop={(list) => clips.inFolder(list, f.id, true)}>{f.name}</PlaceRow>)}
              <NewName className="w-full" placeholder="Folder name" make={(name) => clips.go({ on: "folder", id: clips.addFolder(name, s.id) })}>New folder</NewName>
            </div>
          </div>
        ))}
        <NewName className="mt-1 w-full" placeholder="Section name" make={(name) => clips.addSection(name)}>New section</NewName>
      </div>

      {groups?.some((g) => g.tags.length) && <h2 className={heading}>Tags</h2>}
      {groups?.map((g) => g.tags.length > 0 && <TagGroup key={g.id} name={g.name} tags={g.tags} on={chosen[g.id] ?? []} flip={(v) => flip(g.id, v)} />)}
    </nav>
  );
}

function PlaceRow({ to, count, drop, children }: { to: Place; count: number; drop?: (list: Found[]) => void; children: ReactNode }) {
  const [over, setOver] = useState(false);
  const on = same(clips.place, to);
  return (
    <button aria-current={on} onClick={() => clips.go(to)}
      onDragOver={(e) => { if (drop && dragged.length) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); drop?.(dragged); }}
      className={cx("flex w-full items-center gap-2 rounded-[3px] px-2 py-1 text-left", on ? "bg-(--accent) text-(--on-accent)" : over ? "bg-white/20" : "hover:bg-white/5")}>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <span className="tabular-nums opacity-60">{count}</span>
    </button>
  );
}

const FEW = 8;
export function TagGroup({ name, tags, on, flip }: { name: string; tags: Tag[]; on: string[]; flip: (value: string) => void }) {
  const [open, setOpen] = useState(() => localStorage.getItem(`tags ${name}`) !== "shut");
  const [every, setEvery] = useState(false);
  const shown = every ? tags : tags.filter((t, i) => i < FEW || on.includes(t.value));
  return (
    <div className="mb-1 px-1">
      <button aria-expanded={open} onClick={() => { localStorage.setItem(`tags ${name}`, open ? "shut" : "open"); setOpen(!open); }} className="flex w-full items-center gap-1.5 rounded-[3px] px-2 py-1 text-left text-(--dim) hover:text-(--text)">
        <svg width="8" height="8" viewBox="0 0 8 8" fill="currentColor" className={cx(open && "rotate-90")} aria-hidden><path d="M1.5 0 7 4 1.5 8Z" /></svg>
        <span className="flex-1">{name}</span>
        {on.length > 0 && <span className="tabular-nums">{on.length} on</span>}
      </button>
      {open && shown.map((t) => (
        <button key={t.value} role="checkbox" aria-checked={on.includes(t.value)} onClick={() => flip(t.value)} className={cx("flex w-full items-center gap-2 rounded-[3px] py-0.5 pr-2 pl-5.5 text-left", on.includes(t.value) ? "bg-white/15 font-semibold" : "hover:bg-white/5")}>
          <span className="min-w-0 flex-1 truncate">{t.label}</span>
          <span className="text-(--dim) tabular-nums">{t.count}</span>
        </button>
      ))}
      {open && tags.length > FEW && <button onClick={() => setEvery(!every)} className="py-0.5 pl-5.5 text-(--dim) hover:text-(--text)">{every ? "Show fewer" : `Show all ${tags.length}`}</button>}
    </div>
  );
}

// The middle

const PAGE = 150;

function Browse({ list, total, chosen, flip, clear, words, setWords }: { list: Found[]; total: number; chosen: Chosen; flip: (g: Group, value: string) => void; clear: () => void; words: string; setWords: (w: string) => void }) {
  const { place, picking } = clips;
  useLibrary();
  /** The clip on the right, and those a menu or a drag is about. */
  const [at, setAt] = useState<string | null>(list[0]?.key ?? null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set(at ? [at] : []));
  const [shown, setShown] = useState(PAGE);
  const rows = useRef<HTMLDivElement>(null);
  const index = list.findIndex((f) => f.key === at);
  // One that was filtered out, or taken out of the folder, gives way to the first.
  const clip = list[index] ?? list[0];
  const chosenClips = list.filter((f) => picked.has(f.key));
  const those = chosenClips.length ? chosenClips : clip ? [clip] : [];
  const folder = place.on === "folder" ? clips.data.folders.find((f) => f.id === place.id) : undefined;
  /** What Play all plays: those selected, when there are several, or else the whole list. Games that aren't read can't play. */
  const several = chosenClips.length > 1;
  const wanted = several ? chosenClips : list;
  const playable = wanted.filter((f) => library.ready(f.file));
  const missing = wanted.length - playable.length;
  const target = picking ? clips.presentation(picking) : undefined;

  const choose = (i: number, e?: { shiftKey: boolean; ctrlKey: boolean }) => {
    const f = list[i];
    if (!f) return;
    if (e?.shiftKey) setPicked(new Set(list.slice(Math.min(i, Math.max(0, index)), Math.max(i, index) + 1).map((x) => x.key)));
    else {
      if (e?.ctrlKey) {
        const next = new Set(picked);
        if (!next.delete(f.key)) next.add(f.key);
        setPicked(next);
      } else setPicked(new Set([f.key]));
      setAt(f.key);
    }
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select, [role=dialog]") || e.altKey) return;
      const now = Math.max(0, index);
      if (e.ctrlKey && e.key.toLowerCase() === "a") setPicked(new Set(list.map((f) => f.key)));
      else if (e.ctrlKey && e.key.toLowerCase() === "z") clips.bringBack();
      else if (e.key === "ArrowDown") choose(Math.min(list.length - 1, now + 1));
      else if (e.key === "ArrowUp") choose(Math.max(0, now - 1));
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  useEffect(() => {
    if (index >= shown) setShown(index + PAGE);
    rows.current?.querySelector(`[aria-current=true]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const on = GROUPS.flatMap(({ id }) => (chosen[id] ?? []).map((value) => ({ id, value })));
  const label = (g: Group, value: string) => (g === "game" ? gameTag(value) : g === "player" ? (clips.data.names[value] ?? clips.all().flatMap((f) => f.people).find((p) => p.id === value)?.name ?? value) : value[0]!.toUpperCase() + value.slice(1));
  return (
    <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_minmax(340px,38%)] gap-px">
      <section className="flex min-h-0 flex-col bg-(--bg)">
        {target && (
          <div className="flex items-center gap-3 bg-[#214b3d] px-4 py-2">
            <p className="min-w-0 flex-1 truncate">Picking clips for <b className="font-semibold">{target.name}</b>, {target.slides.length} in it</p>
            <Button strong onClick={() => { clips.pickFor(null); clips.go({ on: "presentation", id: target.id }); }}>Done</Button>
          </div>
        )}
        <header className="flex flex-col gap-2 border-b border-(--line) p-3">
          <div className="flex items-center gap-2">
            {folder
              ? <Name label="Folder name" value={folder.name} onChange={(name) => clips.changeFolder(folder.id, { name })} className="-ml-1.5 flex-1 px-1.5 text-[17px] leading-6 font-semibold" />
              : <h1 className="flex-1 text-[17px] leading-6 font-semibold">All clips</h1>}
            {folder && clips.data.sections.length > 0 && (
              <select aria-label="Section" title="Section" value={folder.section ?? ""} onChange={(e) => clips.changeFolder(folder.id, { section: e.target.value || null })} className="max-w-36 rounded-[3px] bg-[#303337] px-2 py-1">
                <option value="">No section</option>
                {clips.data.sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            )}
            {folder && <Button title="Its clips stay saved" onClick={() => clips.removeFolder(folder.id)}>Delete folder</Button>}
          </div>
          <input type="search" aria-label="Search clips" value={words} onChange={(e) => setWords(e.target.value)} placeholder="Search by player, hero, team, title or tag" className={cx(field, "py-1.5")} />
          {on.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {on.map(({ id, value }) => <button key={id + value} title="Remove" onClick={() => flip(id, value)} className="max-w-52 truncate rounded-[3px] bg-white/15 px-2 py-0.5 hover:bg-white/25">{label(id, value)} ✕</button>)}
              <button onClick={clear} className="px-1 text-(--dim) hover:text-(--text)">Clear</button>
            </div>
          )}
          <div className="flex h-7 items-center gap-2">
            <p className="flex-1 truncate text-(--dim) tabular-nums">{chosenClips.length > 1 ? `${chosenClips.length} selected` : list.length === total ? `${total} ${total === 1 ? "clip" : "clips"}` : `${list.length} of ${total} clips`}</p>
            {chosenClips.length < 2 && list.length > 1 && <Button title="Ctrl A" onClick={() => setPicked(new Set(list.map((f) => f.key)))}>Select all</Button>}
            {folder && those.length > 0 && <Button onClick={() => clips.inFolder(those, folder.id, false)}>Take out</Button>}
            {place.on === "saved" && those.length > 0 && <Button title="Out of every folder and presentation too" onClick={() => clips.unsave(those.map((f) => f.key))}>Delete</Button>}
            {!target && wanted.length > 1 && (
              <Button disabled={!playable.length} onClick={() => playAll(playable, folder?.name ?? "All clips")}
                title={`One after another, in the order they were played${missing ? `. ${missing} can't play until ${missing === 1 ? "its game is" : "their games are"} read` : ""}`}>
                {missing ? `Play ${playable.length} of ${wanted.length}` : several ? `Play ${wanted.length}` : "Play all"}
              </Button>
            )}
            {target
              ? <Button strong disabled={!those.length} onClick={() => clips.present(those, target.id)}>{those.length > 1 ? `Add ${those.length}` : "Add"}</Button>
              : <AddMenu list={those} className="rounded-[3px] bg-[#f0f1f2] px-2.5 py-1 font-semibold whitespace-nowrap text-[#161719] disabled:opacity-40">{those.length > 1 ? `Add ${those.length} to` : "Add to"}</AddMenu>}
          </div>
        </header>
        <div ref={rows} className="min-h-0 flex-1 overflow-y-auto">
          {list.slice(0, shown).map((f, i) => (
            <div key={f.key}>
              {f.file !== list[i - 1]?.file && <GameHeading file={f.file} />}
              <Row f={f} on={f === clip} picked={picked.has(f.key)} onClick={(e) => choose(i, e)} onContextMenu={(e) => {
                // Of all that are selected, when it is one of them.
                if (!picked.has(f.key)) choose(i);
                const of = picked.has(f.key) && chosenClips.length ? chosenClips : [f];
                openClipMenu(e, of, () => clips.unsave(of.map((x) => x.key)));
              }} inTarget={target?.slides.some((s) => s.clip === f.key)} add={target && (() => clips.present([f], target.id))}
                onDragStart={(e) => {
                  dragged = picked.has(f.key) ? chosenClips : [f];
                  e.dataTransfer.effectAllowed = "copy";
                  e.dataTransfer.setData("text/plain", clips.titleOf(f));
                }} />
            </div>
          ))}
          {shown < list.length && <div className="p-3 text-center"><Button onClick={() => setShown(shown + PAGE)}>Show more</Button></div>}
          {!list.length && <p className="p-4 text-(--dim)">{!clips.ready ? "Loading clips" : total ? "No clips have all of these. Take off a tag, or change the search." : folder ? "Nothing in this folder yet. Drag clips onto it, or choose some in All clips and press Add to." : "No clips yet. Open a game, find a moment worth keeping, and press Save clip."}</p>}
        </div>
      </section>
      <aside className="min-h-0 overflow-y-auto bg-(--panel)">{clip && <Detail key={clip.key} clip={clip} chosen={chosen} flip={flip} />}</aside>
    </div>
  );
}

/** A team's logo, to pick another picture by clicking. */
function LogoPick({ side, url, pick }: { side: string; url: string | null; pick: (url: string) => void }) {
  const [bad, setBad] = useState(false);
  const say = bad ? "That picture couldn't be opened. Pick another." : `Pick a logo for ${side}`;
  return (
    <label title={say} className={cx("grid h-7 min-w-9 shrink-0 cursor-pointer place-items-center rounded-[3px] bg-black/40 px-1 text-[11px] text-(--dim) focus-within:ring-1 focus-within:ring-(--dim) hover:text-(--text)", bad && "text-[#ff9c8c]")}>
      {url && !bad ? <img src={url} alt="" className="size-6 object-contain" /> : "Logo"}
      <input type="file" accept="image/*" aria-label={say} className="sr-only" onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (!file) return;
        const from = URL.createObjectURL(file);
        shrunk(from).then((to) => { setBad(false); pick(to); }, () => setBad(true)).finally(() => URL.revokeObjectURL(from));
      }} />
    </label>
  );
}

/** A time as a date field has it, in this PC's zone: "2026-12-12". */
const dayField = (at: number | null) => {
  if (at === null) return "";
  const d = new Date(at);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
};

export function GameHeading({ file }: { file: string }) {
  const [on, setOn] = useState(false);
  /** Picked and not saved yet. */
  const [logos, setLogos] = useState<[string | null, string | null]>([null, null]);
  const lists = useId();
  const now = clips.logosOf(file);
  const sides = clips.data.sides[file] ?? ["", ""];
  const facts = clips.factsOf(file);
  const where = clips.gameWhere(file);
  return (
    <div className="sticky top-0 z-10 flex min-h-8 items-center gap-2 border-b border-(--line) bg-[#25282b] px-3 py-1">
      {on ? (
        <form className="flex min-w-0 flex-1 flex-col gap-1.5 py-1" onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const said = (name: string) => String(f.get(name) ?? "").trim();
          const names: [string, string] = [said("0"), said("1")];
          clips.nameSides(file, names);
          // A logo is kept by its team's name, so a team with one has to have a name.
          names.forEach((name, i) => logos[i] && clips.setLogo(name, logos[i]));
          // The same day keeps its time. Another is only a day, so noon.
          const day = said("day"), at = clips.playedAt(file);
          clips.describe(file, { event: said("event"), round: said("round"), game: Number(said("game")) || null, at: !day ? null : day === dayField(at) ? at : new Date(`${day}T12:00`).getTime() });
          setOn(false);
        }}>
          <div className="flex items-center gap-2">
            <LogoPick side="Hidden King's team" url={logos[0] ?? now[0]} pick={(url) => setLogos((was) => [url, was[1]])} />
            <input name="0" autoFocus required={!!logos[0]} aria-label="Hidden King's team" placeholder="Hidden King" defaultValue={sides[0]} className={cx(field, "flex-1")} />
            <LogoPick side="Archmother's team" url={logos[1] ?? now[1]} pick={(url) => setLogos((was) => [was[0], url])} />
            <input name="1" required={!!logos[1]} aria-label="Archmother's team" placeholder="Archmother" defaultValue={sides[1]} className={cx(field, "flex-1")} />
          </div>
          <div className="flex items-center gap-2">
            <input name="event" list={`${lists}events`} aria-label="Tournament" placeholder="Tournament" defaultValue={clips.data.events[file]?.name ?? ""} className={cx(field, "flex-2")} />
            <datalist id={`${lists}events`}>{clips.eventNames().map((n) => <option key={n} value={n} />)}</datalist>
            <input name="round" list={`${lists}rounds`} aria-label="Round" placeholder="Round" title="Semi final, Group stage. It is given to the other games of the series too" defaultValue={facts.round ?? ""} className={cx(field, "flex-1")} />
            <datalist id={`${lists}rounds`}>{clips.roundNames().map((n) => <option key={n} value={n} />)}</datalist>
            <input name="game" type="number" min={1} max={9} aria-label="Game of the series" placeholder="Game" title="Which game of the series it was" defaultValue={facts.game ?? ""} className={cx(field, "w-16")} />
            <input name="day" type="date" aria-label="Day it was played" title="The day it was played" defaultValue={dayField(facts.at ?? null)} className={cx(field, "shrink-0 scheme-dark")} />
            <button type="button" onClick={() => setOn(false)} className="rounded-[3px] px-1.5 text-(--dim) hover:text-(--text)">Cancel</button>
            <button className="rounded-[3px] bg-[#f0f1f2] px-2.5 py-1 font-semibold text-[#161719]">Save</button>
          </div>
        </form>
      ) : (
        <>
          <p className="min-w-0 flex-1 truncate" title={clips.gameLabel(file)}><b className="font-semibold">{clips.gameName(file)}</b>{where && <span className="text-(--dim)">, {where}</span>}</p>
          <button onClick={() => { setLogos([null, null]); setOn(true); }} title="Say which teams played, in which tournament and round, and when: to find their clips by it, and to show it over the video" className="rounded-[3px] px-1.5 text-(--dim) hover:text-(--text)">Name game</button>
        </>
      )}
    </div>
  );
}

/** `onDragStart`: it can be dragged. `mark`: says which are saved, in a list where not all are. */
export function Row({ f, on, picked, onClick, onContextMenu, onDragStart, add, inTarget, mark }: { f: Found; on: boolean; picked: boolean; onClick: (e: { shiftKey: boolean; ctrlKey: boolean }) => void; onContextMenu: (e: MouseEvent) => void; onDragStart?: (e: DragEvent) => void; add?: () => void; inTarget?: boolean; mark?: boolean }) {
  const saved = clips.saved(f.key);
  return (
    <div onContextMenu={onContextMenu} title="Right-click to rename or tag it" draggable={!!onDragStart} onDragStart={onDragStart} onDragEnd={() => (dragged = [])} className={cx("flex scroll-mt-10 items-center border-b border-(--line)/50", on ? "bg-(--accent) text-(--on-accent)" : picked ? "bg-white/15" : "hover:bg-white/5")} aria-current={on}>
      <button onClick={onClick} aria-pressed={picked} className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-1.5 text-left select-none">
        <span className="w-9 shrink-0 tabular-nums opacity-70">{f.at}</span>
        <span style={{ color: on || f.team === null ? "currentColor" : TEAM_COLOUR[f.team] }}><KindMark kind={f.kind} size={11} /></span>
        <span className="min-w-0 flex-1">
          <span className={cx("block truncate", saved && "font-semibold")}>{clips.titleOf(f)}</span>
          {(saved?.tags.length || f.note) && <span className="block truncate opacity-60">{[...(saved?.tags ?? []), f.note && clips.say(f, f.note)].filter(Boolean).join(", ")}</span>}
        </span>
        {mark && saved && <Flags of={{ saved: true, views: 0, now: false }} plain={on} />}
        <span className="hidden shrink-0 gap-0.5 lg:flex">
          {f.people.slice(0, 5).map((p) => <span key={p.slot} title={`${clips.nameOf(p)}, ${p.hero}`}><Portrait player={p} size={20} round={2} /></span>)}
          <span className="w-6 text-center tabular-nums opacity-60">{f.people.length > 5 && `+${f.people.length - 5}`}</span>
        </span>
        <span className="w-8 shrink-0 text-right tabular-nums opacity-60">{lasts(f)}</span>
      </button>
      {add
        ? <button disabled={inTarget} onClick={add} className={cx("mr-2 w-14 rounded-[3px] py-0.5 font-semibold", inTarget ? "opacity-50" : on ? "bg-black/15" : "bg-white/10 hover:bg-white/20")}>{inTarget ? "Added" : "Add"}</button>
        : <AddMenu list={[f]} title="Add to a folder or presentation" className={cx("mr-2 size-6 rounded-[3px] text-[16px] leading-none opacity-60 hover:opacity-100", on ? "hover:bg-black/15" : "hover:bg-white/15")}>+</AddMenu>}
    </div>
  );
}

// The right side

function Detail({ clip, chosen, flip }: { clip: Found; chosen: Chosen; flip: (g: Group, value: string) => void }) {
  const { job } = useLibrary();
  const [game, setGame] = useState<Showing | null>(null);
  const saved = clips.saved(clip.key);
  const own = GROUPS.filter((g) => g.id !== "tag" && g.id !== "game" && g.id !== "hero").flatMap((g) => valuesOf(clip, g.id).map((value) => ({ g: g.id, value, label: g.id === "player" ? clip.people.find((p) => p.id === value)!.name : g.id === "won" ? `Won by ${value}` : value[0]!.toUpperCase() + value.slice(1) })));
  const folders = clips.data.folders.filter((f) => saved?.folders.includes(f.id));
  // Notes are typed into the game itself, so it is kept open.
  useEffect(() => {
    library.looking = game?.open ?? null;
    return () => void (library.looking = null);
  }, [game]);
  return (
    <div>
      <Player clip={clip} onOpen={setGame} />
      <div className="flex flex-col gap-4 p-4">
        <div>
          <Name empty label="Title" value={saved?.name ?? ""} placeholder={clips.say(clip, clip.title)} onChange={(name) => rename(clip, name)} className="-ml-1.5 w-full px-1.5 text-[17px] leading-7 font-semibold placeholder:text-(--text)" />
          <p className="text-(--dim)">{clips.placeOf(clip)}{clip.note && `, ${clips.say(clip, clip.note)}`}</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <AddMenu list={[clip]} className="rounded-[3px] bg-[#f0f1f2] px-2.5 py-1 font-semibold text-[#161719]">Add to</AddMenu>
          <Button disabled={!!job || !library.ready(clip.file)} title="Cut it, and see it with everyone's items" onClick={() => void library.openClip(clip)}>Open in workspace</Button>
          {saved && <Button title="Out of every folder and presentation too" onClick={() => clips.unsave([clip.key])}>Delete clip</Button>}
        </div>
        {folders.length > 0 && <p><span className="text-(--dim)">In </span>{folders.map((f) => f.name).join(", ")}</p>}
        <div>
          <p className="mb-1.5 font-semibold">Tags</p>
          <Tags list={[clip]} chosen={chosen.tag} flip={(t) => flip("tag", t)} />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {own.map((t) => <button key={t.g + t.value} aria-pressed={!!chosen[t.g]?.includes(t.value)} title="Show clips with this tag" onClick={() => flip(t.g, t.value)} className={cx("max-w-44 truncate rounded-[3px] px-2 py-0.5", chosen[t.g]?.includes(t.value) ? "bg-[#f0f1f2] text-[#161719]" : "bg-white/8 hover:bg-white/15")}>{t.label}</button>)}
          </div>
        </div>
        {game && <Notes clip={clip} game={game} />}
      </div>
    </div>
  );
}

function Notes({ clip, game: { open } }: { clip: Found; game: Showing }) {
  const work = open.deck?.work;
  const m = momentOf(open.match, clip);
  // One the game no longer lists has nowhere to keep them.
  if (!work || m.id === -1) return null;
  return (
    <label className="flex flex-col gap-1.5">
      <span className="font-semibold">Notes for the team</span>
      <textarea rows={4} defaultValue={work.note(m)} onChange={(e) => work.setNote(m, e.target.value)} placeholder="What should have happened here?" className={cx(field, "resize-y p-2")} />
    </label>
  );
}
