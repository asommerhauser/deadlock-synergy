import { useEffect, useRef, useState } from "react";
import { library, useLibrary } from "../app/library";
import { cx, KindMark, TEAM_COLOUR } from "../workspace/parts";
import { BoardView } from "../sequence/BoardView";
import { Player } from "./Player";
import { lasts, type Showing } from "./Stage";
import { boardName, clips, momentOf, type Presentation, type Slide } from "./store";
import { Button, field, Name, present, watch } from "./ui";

// Putting a presentation together: its slides in order, and the chosen one on the right with its title and notes.

export function Slides({ p }: { p: Presentation }) {
  const { job } = useLibrary();
  const [at, setAt] = useState<string | null>(p.slides[0]?.id ?? null);
  const [dragging, setDragging] = useState<string | null>(null);
  /** The gap the dragged slide would drop into. */
  const [gap, setGap] = useState<number | null>(null);
  const list = useRef<HTMLOListElement>(null);
  const index = Math.max(0, p.slides.findIndex((s) => s.id === at));
  const slide = p.slides[index];
  const found = p.slides.map((s) => (s.clip ? clips.find(s.clip) : undefined));
  const files = [...new Set(p.slides.flatMap((s) => clips.fileOf(s) ?? []))];
  const unread = files.filter((f) => !library.ready(f));
  const total = found.reduce((n, f) => n + (f?.seconds ?? 0), 0);
  const remove = (s: Slide) => {
    setAt((p.slides[index + 1] ?? p.slides[index - 1])?.id ?? null);
    clips.changePresentation(p.id, (x) => ({ slides: x.slides.filter((y) => y.id !== s.id) }), "Slide removed");
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select, [role=dialog]")) return;
      const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
      if (e.ctrlKey && e.key.toLowerCase() === "z") clips.bringBack();
      else if (by && e.altKey && slide) {
        if (p.slides[index + by]) clips.moveSlide(p.id, slide.id, by > 0 ? index + 2 : index - 1);
      } else if (by) setAt(p.slides[index + by]?.id ?? slide?.id ?? null);
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  useEffect(() => void list.current?.querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest" }), [at]);
  return (
    <div className="grid min-h-0 grid-cols-[minmax(0,1fr)_minmax(340px,38%)] gap-px">
      <section className="flex min-h-0 flex-col bg-(--bg)">
        <header className="flex flex-col gap-2 border-b border-(--line) p-3">
          <div className="flex items-center gap-2">
            <Name label="Presentation name" value={p.name} onChange={(name) => clips.changePresentation(p.id, () => ({ name }))} className="-ml-1.5 flex-1 px-1.5 text-[17px] leading-6 font-semibold" />
            <Button onClick={() => clips.removePresentation(p.id)}>Delete</Button>
            <Button disabled={!p.slides.length} title="All of it as one video, with fades between the clips, to watch or to export" onClick={() => watch(p.id)}>Game view</Button>
            <Button strong disabled={!p.slides.length} onClick={() => present(p.id)}>Present</Button>
          </div>
          <div className="flex items-center gap-2">
            <p className="flex-1 truncate text-(--dim) tabular-nums">{p.slides.length} {p.slides.length === 1 ? "slide" : "slides"}{files.length > 0 && `, ${files.length} ${files.length === 1 ? "game" : "games"}, about ${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, "0")} of clips`}</p>
            <Button onClick={() => setAt(clips.addText(p.id, slide?.id ?? null))} title="A slide of only words, to open with or to go between games">Add text slide</Button>
            <Button onClick={() => { clips.pickFor(p.id); clips.go({ on: "saved" }); }}>Add clips</Button>
          </div>
          {unread.length > 0 && !job && (
            <div className="flex items-center gap-3 rounded-[3px] bg-[#4a3a1b] px-3 py-1.5">
              <p className="flex-1">{unread.length === 1 ? "One game here has" : `${unread.length} games here have`} to be read before you can present {unread.length === 1 ? "its" : "their"} clips.</p>
              <Button onClick={() => void library.fetch(unread)}>Get ready</Button>
            </div>
          )}
        </header>
        <ol ref={list} className="min-h-0 flex-1 overflow-y-auto" onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setGap(null); }}
          onDragOver={(e) => { if (dragging) e.preventDefault(); }}
          onDrop={(e) => {
            e.preventDefault();
            if (dragging && gap !== null) clips.moveSlide(p.id, dragging, gap);
            setDragging(null);
            setGap(null);
          }}>
          {p.slides.map((s, i) => {
            const f = found[i];
            const on = i === index;
            const small = cx("grid size-6 place-items-center rounded-[3px] opacity-60 enabled:hover:opacity-100 disabled:opacity-20", on ? "enabled:hover:bg-black/15" : "enabled:hover:bg-white/15");
            return (
              <li key={s.id} draggable aria-current={on} onDragStart={(e) => { setDragging(s.id); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", s.title); }} onDragEnd={() => { setDragging(null); setGap(null); }}
                onDragOver={(e) => {
                  if (!dragging) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  setGap(e.clientY > r.top + r.height / 2 ? i + 1 : i);
                }}
                className={cx("relative flex items-center border-b border-(--line)/50", on ? "bg-(--accent) text-(--on-accent)" : "hover:bg-white/5", dragging === s.id && "opacity-40")}>
                {(gap === i || (gap === i + 1 && i === p.slides.length - 1)) && <span className={cx("absolute inset-x-0 z-10 h-0.5 bg-[#62c7a0]", gap === i ? "-top-px" : "-bottom-px")} />}
                <button onClick={() => setAt(s.id)} onDoubleClick={() => present(p.id, i)} className="flex min-w-0 flex-1 cursor-grab items-center gap-3 px-3 py-2 text-left select-none">
                  <span className="w-6 shrink-0 text-right text-[15px] tabular-nums opacity-60">{i + 1}</span>
                  <span className="grid w-3 shrink-0 place-items-center" style={{ color: on || !f || f.team === null ? "currentColor" : TEAM_COLOUR[f.team] }}>{f && <KindMark kind={f.kind} size={11} />}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{s.title || (f ? clips.titleOf(f) : s.board ? boardName(s) : "Untitled text slide")}</span>
                    <span className="block truncate opacity-60">{f ? clips.placeOf(f) : s.clip ? "This clip is gone" : s.board ? clips.gameLabel(s.board) : s.notes || "Text"}</span>
                  </span>
                  <span className="shrink-0 tabular-nums opacity-60">{f && lasts(f)}</span>
                </button>
                <span className="flex pr-2">
                  <button className={small} disabled={!i} aria-label="Move up" title="Move up (Alt Up)" onClick={() => clips.moveSlide(p.id, s.id, i - 1)}>↑</button>
                  <button className={small} disabled={i === p.slides.length - 1} aria-label="Move down" title="Move down (Alt Down)" onClick={() => clips.moveSlide(p.id, s.id, i + 2)}>↓</button>
                  <button className={small} aria-label="Remove slide" title="Remove" onClick={() => remove(s)}>✕</button>
                </span>
              </li>
            );
          })}
          {!p.slides.length && <li className="p-4 text-(--dim)">No slides yet. Press Add clips to pick from the ones you've saved, or drag clips onto this presentation's name.</li>}
        </ol>
      </section>
      <aside className="min-h-0 overflow-y-auto bg-(--panel)">{slide && <SlideDetail key={slide.id} p={p} slide={slide} at={index} />}</aside>
    </div>
  );
}

function SlideDetail({ p, slide, at }: { p: Presentation; slide: Slide; at: number }) {
  const { job } = useLibrary();
  const [game, setGame] = useState<Showing | null>(null);
  const clip = slide.clip ? clips.find(slide.clip) : undefined;
  const put = (to: Partial<Slide>) => clips.changePresentation(p.id, (x) => ({ slides: x.slides.map((s) => (s.id === slide.id ? { ...s, ...to } : s)) }));
  const own = game && clip ? game.open.deck?.work.note(momentOf(game.open.match, clip)) : "";
  if (slide.board)
    return (
      <div>
        <BoardView key={String(library.ready(slide.board))} file={slide.board} page={slide.page} className="aspect-video w-full bg-black" />
        <div className="flex flex-col items-start gap-3 p-4">
          <p><b className="block font-semibold">{boardName(slide)}</b><span className="text-(--dim)">{clips.gameLabel(slide.board)}, at the end of the game</span></p>
          <Button onClick={() => present(p.id, at)}>Present from here</Button>
        </div>
      </div>
    );
  return (
    <div>
      {clip && <Player clip={clip} onOpen={setGame} />}
      <div className="flex flex-col gap-4 p-4">
        <label className="flex flex-col gap-1.5">
          <span className="font-semibold">Title</span>
          <input autoFocus={!clip && !slide.title} value={slide.title} onChange={(e) => put({ title: e.target.value })} placeholder={clip ? clips.titleOf(clip) : "Game 2, their comeback"} className={cx(field, "py-1.5 text-[15px]")} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="font-semibold">{clip ? "Notes" : "Text"}</span>
          <textarea rows={5} value={slide.notes} onChange={(e) => put({ notes: e.target.value })} placeholder={clip ? own || "What to say here. Press N while presenting to show or hide it." : "Shown under the title"} className={cx(field, "resize-y p-2")} />
        </label>
        <div className="flex flex-wrap gap-1.5">
          <Button onClick={() => present(p.id, at)}>Present from here</Button>
          {clip && <Button disabled={!!job || !library.ready(clip.file)} title="Cut it, and see it with everyone's items" onClick={() => void library.openClip(clip)}>Open in workspace</Button>}
        </div>
      </div>
    </div>
  );
}
