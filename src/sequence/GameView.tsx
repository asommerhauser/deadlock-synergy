import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { setFullscreen, showExport } from "../app/backend";
import { errorText, jobText, library, useLibrary } from "../app/library";
import { boardName, clips, useClips, type Join, type Presentation } from "../clips/store";
import { Button, LOOK } from "../clips/ui";
import { mute, useMuted } from "../player/sound";
import { FPS } from "../player/view";
import { overlay, useOverlay } from "../workspace/overlay";
import { cx, dragAlong, TEAM_COLOUR } from "../workspace/parts";
import { exportVideo, type Told } from "./export";
import { BOARD, Stream, TEXT, useStream, type Scene } from "./stream";

// Game view: a presentation as one video, watched from end to end, with its scenes in a row under it. Between two of
// them the change is picked: a cut, a crossfade or through black. What is on screen is what Export saves.

const time = (frames: number) => {
  const s = Math.max(0, frames) / FPS;
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
};
const nameOf = (s: Scene) => s.slide.title || (s.slide.board ? boardName(s.slide) : s.clip ? clips.titleOf(s.clip) : s.slide.clip ? "Clip that is gone" : "Text");

export function GameView() {
  useClips();
  const { job } = useLibrary();
  const p = clips.presentation(clips.presenting?.id ?? "");
  const [stream, setStream] = useState<Stream | null>(null);
  useEffect(() => {
    const made = new Stream();
    setStream(made);
    return made.start();
  }, []);
  // Read again once a game that was missing has been.
  const slides = p?.slides;
  useEffect(() => {
    if (stream && slides && !job) void stream.set(slides);
  }, [stream, slides, job]);
  const leave = () => {
    clips.presenting = null;
    library.show("clips");
  };
  if (!p) return <div className="grid h-screen place-content-center justify-items-center gap-3 bg-black text-white" style={LOOK}><p>There is nothing to show.</p><Button onClick={leave}>Back</Button></div>;
  return stream && <Screen p={p} stream={stream} leave={leave} />;
}

function Screen({ p, stream, leave }: { p: Presentation; stream: Stream; leave: () => void }) {
  useStream(stream);
  const { job, note } = useLibrary();
  const muted = useMuted();
  const over = useOverlay();
  const [theatre, setTheatre] = useState(false);
  const [idle, setIdle] = useState(false);
  const [saving, setSaving] = useState<Told | null>(null);
  const [result, setResult] = useState<{ saved: string } | { failed: string } | null>(null);
  const stop = useRef<AbortController | null>(null);
  const timer = useRef(0);
  const { scenes, shown, length, playing, ready } = stream;
  const unread = [...new Set(scenes.flatMap((s) => { const file = clips.fileOf(s.slide); return file && !s.slide.out && !library.ready(file) ? [file] : []; }))];
  const left = scenes.filter((s) => s.problem && !s.slide.out);
  /** Left out for another reason than a game that isn't read. */
  const otherwise = ({ slide }: Scene) => { const file = clips.fileOf(slide); return !file || library.ready(file); };
  const out = scenes.filter((s) => s.slide.out);
  const setOut = (s: Scene, to: boolean) => clips.changePresentation(p.id, (x) => ({
    slides: x.slides.map((y) => {
      if (y.id !== s.slide.id) return y;
      const { out: _, ...rest } = y;
      return to ? { ...rest, out: true } : rest;
    }),
  }));
  const mapped = shown.reduce((n, s) => n + s.mapped, 0);

  const save = async () => {
    if (stop.current) return;
    const by = (stop.current = new AbortController());
    setTheatre(false);
    setResult(null);
    setSaving({ done: 0, step: "picture", left: null });
    try {
      const saved = await exportVideo(stream, p.name, setSaving, by.signal);
      if (saved) setResult({ saved });
    } catch (e) {
      setResult({ failed: errorText(e) });
    }
    stop.current = null;
    setSaving(null);
  };
  useEffect(() => () => stop.current?.abort(), []);

  useEffect(() => void setFullscreen(theatre).catch(() => undefined), [theatre]);
  useEffect(() => () => void setFullscreen(false).catch(() => undefined), []);
  const wake = () => {
    setIdle(false);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setIdle(true), 2500);
  };
  useEffect(() => {
    wake();
    return () => clearTimeout(timer.current);
  }, []);
  const go = (by: 1 | -1) => {
    const i = stream.at ? shown.indexOf(stream.at) : 0;
    // Back goes to the start of this scene first, when it is well under way.
    const to = by < 0 && stream.frame - stream.placed[i]!.start > FPS ? i : i + by;
    if (stream.placed[to]) stream.seek(stream.placed[to].start);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (stop.current || e.ctrlKey || e.altKey || e.metaKey || (e.target as HTMLElement).closest("input, textarea, select, [role=dialog]")) return;
      const still = (by: number) => {
        if (stream.playing) stream.pause();
        stream.seek(stream.frame + by);
      };
      const does: Record<string, () => void> = {
        " ": () => !e.repeat && stream.toggle(),
        arrowleft: () => stream.seek(stream.frame - 5 * FPS), arrowright: () => stream.seek(stream.frame + 5 * FPS),
        arrowup: () => go(-1), arrowdown: () => go(1), pageup: () => go(-1), pagedown: () => go(1),
        ",": () => still(-1), ".": () => still(1),
        delete: () => !e.repeat && !theatre && stream.at && setOut(stream.at, true),
        home: () => stream.seek(0), end: () => stream.seek(length - 1),
        f: () => !e.repeat && setTheatre((v) => !v), escape: () => (theatre ? setTheatre(false) : leave()),
        m: () => !e.repeat && mute.flip(),
        t: () => !e.repeat && overlay.flip("bar"), w: () => !e.repeat && overlay.flip("mark"), b: () => !e.repeat && overlay.flip("map"),
      };
      const act = does[e.key.toLowerCase()];
      if (!act) return;
      e.preventDefault();
      act();
    };
    // A clicked button would otherwise keep the space bar for itself.
    const click = (e: MouseEvent) => e.detail > 0 && (document.activeElement as HTMLElement | null)?.closest("button")?.blur();
    addEventListener("keydown", key);
    addEventListener("click", click);
    return () => {
      removeEventListener("keydown", key);
      removeEventListener("click", click);
    };
  });

  const away = theatre && idle && playing;
  const sw = (label: string, on: boolean, flip: () => void, title: string) => <button title={title} aria-pressed={on} disabled={!!saving} onClick={flip} className={cx("rounded-[3px] px-2 py-1 whitespace-nowrap disabled:opacity-40", on ? "bg-[#f0f1f2] text-[#161719]" : "bg-white/10 enabled:hover:bg-white/20")}>{label}</button>;
  return (
    <div className={cx("relative flex h-screen flex-col overflow-hidden bg-(--bg) text-[13px] leading-5 text-(--text)", away && "cursor-none")} style={LOOK} onPointerMove={wake} onPointerDown={wake}>
      {!theatre && (
        <header className="flex items-center gap-2 border-b border-(--line) bg-(--panel) px-3 py-2">
          <Button disabled={!!saving} onClick={leave} title="Esc">Back</Button>
          <h1 className="min-w-0 truncate px-1 text-[15px] font-semibold">{p.name}</h1>
          <p className="flex-1 truncate text-(--dim) tabular-nums">{ready ? `${shown.length} ${shown.length === 1 ? "scene" : "scenes"}, ${time(length)}` : "Opening the clips"}</p>
          <Button disabled={!length || !!saving} onClick={() => setTheatre(true)} title="F">Theatre</Button>
          <Button strong disabled={!ready || !length || !!saving || !!job || unread.length > 0} onClick={() => void save()} title={unread.length ? "Some games have to be read first" : "Save all of it as one MP4, with its sound"}>Export video</Button>
        </header>
      )}
      {!theatre && ready && !saving && (
        <>
          {unread.length > 0 && !job && <Strip tone="warn"><p className="flex-1">{unread.length === 1 ? "One game here has" : `${unread.length} games here have`} to be read before {unread.length === 1 ? "its" : "their"} clips can play.</p><Button onClick={() => void library.fetch(unread)}>Get ready</Button></Strip>}
          {job && <Strip><p>{jobText(job)}</p></Strip>}
          {!job && note?.bad && unread.length > 0 && <Strip tone="bad"><p>{note.text}</p></Strip>}
          {left.some(otherwise) && <Strip tone="warn"><p>Left out: {left.filter(otherwise).map((s) => `${nameOf(s)} (${s.problem})`).join(", ")}</p></Strip>}
          {mapped > 0 && <Strip><p>{time(mapped) === "0:00" ? "Less than a second" : time(mapped)} of this has no recording, so the map plays there, and in the export too.</p></Strip>}
        </>
      )}
      {!theatre && result && ("saved" in result
        ? <Strip tone="good"><p className="min-w-0 flex-1 truncate" title={result.saved}>Saved as {result.saved}</p><Button onClick={() => void showExport(result.saved).catch((e: unknown) => setResult({ failed: errorText(e) }))}>Show in folder</Button><Button onClick={() => setResult(null)}>Close</Button></Strip>
        : <Strip tone="bad"><p className="flex-1">The video wasn't saved. {result.failed}</p><Button onClick={() => setResult(null)}>Close</Button></Strip>)}

      <div className="relative min-h-0 flex-1 bg-black" onClick={() => stream.toggle()} onDoubleClick={() => !saving && setTheatre(!theatre)}>
        <Picture stream={stream} />
        {ready && !length && <p className="absolute inset-0 grid place-content-center text-(--dim)">{p.slides.length ? (out.length ? "Every scene is taken out. Put one back below." : "Nothing here can be played yet.") : "No slides yet. Add clips to the presentation first."}</p>}
        {stream.error && <div className="absolute inset-0 grid place-content-center justify-items-center gap-3 bg-black/80 text-center"><p className="max-w-md">{stream.error}</p><Button onClick={() => stream.again()}>Try again</Button></div>}
        {saving && (
          <div role="status" className="absolute inset-x-0 bottom-0 flex items-center gap-4 bg-black/85 px-4 py-3" onClick={(e) => e.stopPropagation()}>
            <p className="w-56 tabular-nums">{saving.step === "sound" ? "Adding the sound" : `Exporting, ${Math.floor(saving.done * 100)}%${saving.left === null ? "" : `, ${time(saving.left * FPS)} left`}`}</p>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/15"><div className="h-full bg-[#62c7a0]" style={{ width: `${saving.done * 100}%` }} /></div>
            <Button disabled={saving.step === "sound"} onClick={() => stop.current?.abort()}>Cancel</Button>
          </div>
        )}
      </div>

      <footer inert={away || !!saving} className={cx("bg-(--panel)", theatre ? "absolute inset-x-0 bottom-0 bg-black/75 px-4 py-3 transition-opacity duration-300 motion-reduce:transition-none" : "border-t border-(--line) p-3", away && "opacity-0", saving && "opacity-40")}>
        <div className="mb-2 flex items-center gap-2">
          <button title="Space" disabled={!length} onClick={() => stream.toggle()} className="w-16 rounded-[3px] bg-[#f0f1f2] py-1 font-semibold text-[#161719] disabled:opacity-40">{playing ? "Pause" : "Play"}</button>
          <Clock stream={stream} />
          {!theatre && <AddBoard p={p} stream={stream} />}
          {!theatre && <StillLength p={p} stream={stream} />}
          <span className="ml-auto flex gap-1">
            {sw("Names", over.bar, () => overlay.flip("bar"), "Teams and players at the top (T)")}
            {sw("Watermark", over.mark, () => overlay.flip("mark"), "The player on screen (W)")}
            {sw("Minimap", over.map, () => overlay.flip("map"), "Our map over the game's (B)")}
            {sw(muted ? "Unmute" : "Mute", muted, mute.flip, "Only for watching: the export has its sound (M)")}
            {theatre && sw("Leave theatre", false, () => setTheatre(false), "F or Esc")}
          </span>
        </div>
        <Scenes p={p} stream={stream} plain={theatre} takeOut={(s) => setOut(s, true)} />
        {!theatre && out.length > 0 && (
          <div className="mt-2 flex max-h-16 flex-wrap items-center gap-1.5 overflow-y-auto px-1">
            <span className="text-(--dim)">Not in the video:</span>
            {out.map((s) => <button key={s.slide.id} onClick={() => setOut(s, false)} title="Put it back where it was" className="flex max-w-64 items-center gap-1.5 rounded-[3px] bg-white/10 px-2 py-0.5 hover:bg-white/20"><span className="truncate">{nameOf(s)}</span><b className="font-semibold whitespace-nowrap">Put back</b></button>)}
          </div>
        )}
      </footer>
    </div>
  );
}

function Strip({ tone, children }: { tone?: "warn" | "bad" | "good"; children: ReactNode }) {
  return <div className={cx("flex items-center gap-3 px-3 py-1.5", tone === "warn" ? "bg-[#4a3a1b]" : tone === "bad" ? "bg-[#4a211b]" : tone === "good" ? "bg-[#214b3d]" : "bg-white/5")}>{children}</div>;
}

/** The stream's own canvas, as large as fits. */
function Picture({ stream }: { stream: Stream }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const { canvas } = stream;
    canvas.className = "size-full object-contain";
    box.current!.append(canvas);
    return () => canvas.remove();
  }, [stream]);
  return <div ref={box} className="absolute inset-0" />;
}

/** Calls back on each frame that is drawn, and once to begin with. */
function useDrawn(stream: Stream, f: () => void) {
  const latest = useRef(f);
  latest.current = f;
  useEffect(() => stream.onFrame(() => latest.current()), [stream]);
  useEffect(() => void latest.current());
}
function Clock({ stream }: { stream: Stream }) {
  const el = useRef<HTMLSpanElement>(null);
  useDrawn(stream, () => (el.current!.textContent = `${time(stream.frame)} / ${time(stream.length)}`));
  return <span ref={el} className="px-1 text-(--dim) tabular-nums" />;
}

/** Puts a game's final scoreboard after its clips. With more than one game here it asks which. */
function AddBoard({ p, stream }: { p: Presentation; stream: Stream }) {
  const [adding, setAdding] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const games = [...new Set(p.slides.flatMap((s) => (s.board ?? (s.clip && !s.out ? clips.fileOf(s) : undefined)) ?? []))].filter((f) => clips.boardLacks(p, f).length > 0);
  const has = p.slides.some((s) => s.board && !s.out);
  // On to it once it is in the video. Its numbers can take the site a moment.
  const scene = adding ? stream.scenes.find((s) => s.slide.id === adding && !s.slide.out) : undefined;
  useEffect(() => {
    if (!scene) return;
    setAdding(null);
    const at = stream.placeOf(scene);
    if (at) stream.seek(at.start + (at.join === "fade" ? at.joined : at.joined / 2));
  }, [scene]);
  const add = (file: string) => {
    setOpen(false);
    stream.pause();
    setAdding(clips.addBoard(p.id, file));
  };
  const off = !games.length || !!adding || !stream.ready;
  const says = games.length || adding ? "The teams' stats and then the players at the end of the game, after its last clip" : has ? "Every game here has its scoreboard" : "Add clips first";
  const label = adding ? "Adding scoreboard" : "Add scoreboard";
  if (games.length < 2) return <Button disabled={off} title={says} onClick={() => add(games[0]!)}>{label}</Button>;
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger disabled={off} title={says} className="rounded-[3px] bg-white/10 px-2.5 py-1 font-semibold whitespace-nowrap enabled:hover:bg-white/20 disabled:opacity-40">{label}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" align="start" sideOffset={6} collisionPadding={8} style={LOOK} className="z-50 flex max-h-80 min-w-40 flex-col overflow-y-auto rounded-md border border-(--line) bg-(--panel) p-1 text-[13px] leading-5 text-(--text) shadow-2xl outline-none">
          {games.map((f) => <button key={f} onClick={() => add(f)} className="rounded-[3px] px-2 py-1 text-left hover:bg-white/10">{clips.gameLabel(f)}</button>)}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** How long the text or scoreboard that is on is shown. */
function StillLength({ p, stream }: { p: Presentation; stream: Stream }) {
  const slide = stream.at?.slide;
  if (!slide || slide.clip) return null;
  const now = slide.seconds ?? (slide.board ? BOARD : TEXT);
  return (
    <label className="ml-3 flex items-center gap-2">
      <span>Show this for</span>
      <input type="range" min={1} max={15} step={0.5} value={now} onChange={(e) => clips.changePresentation(p.id, (x) => ({ slides: x.slides.map((s) => (s.id === slide.id ? { ...s, seconds: Number(e.target.value) } : s)) }))} className="w-32" />
      <span className="tabular-nums">{now}s</span>
    </label>
  );
}

const JOINS: { kind: Join["kind"] | null; name: string; says: string }[] = [
  { kind: null, name: "Cut", says: "Straight to the next scene" },
  { kind: "fade", name: "Crossfade", says: "One into the other. Both play, so the video gets that much shorter." },
  { kind: "black", name: "Through black", says: "Out to black, then in" },
];
const SHORTEST = 0.2, LONGEST = 3;

/** The scenes in a row, as wide as they are long. Dragging one moves it; the marks between them are the changes. */
function Scenes({ p, stream, plain, takeOut }: { p: Presentation; stream: Stream; plain: boolean; takeOut: (s: Scene) => void }) {
  const row = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState<Scene | null>(null);
  const [gap, setGap] = useState<number | null>(null);
  const { shown, placed, length } = stream;
  const share = (n: number) => (length ? n / length : 0) * 100;
  useDrawn(stream, () => head.current && (head.current.style.left = `${share(stream.frame)}%`));
  const at = stream.at;
  const drop = () => {
    if (dragging && gap !== null) {
      const before = shown[gap];
      clips.moveSlide(p.id, dragging.slide.id, before ? p.slides.findIndex((s) => s.id === before.slide.id) : p.slides.length);
    }
    setDragging(null);
    setGap(null);
  };
  const setJoins = (of: (id: string) => boolean, join: Join | undefined) => clips.changePresentation(p.id, (x) => ({
    slides: x.slides.map((s) => {
      if (!of(s.id)) return s;
      const { join: _, ...rest } = s;
      return join ? { ...rest, join } : rest;
    }),
  }));
  if (!length) return null;
  return (
    <div className="px-1 select-none">
      <div className="relative h-4 cursor-pointer touch-none" title="Drag to go through the video" onPointerDown={(e) => dragAlong(e, (f) => stream.seek(f * (length - 1)))}><span className="absolute inset-x-0 top-1.5 h-1 rounded-full bg-white/15" /></div>
      <div ref={row} className="relative h-14" onDragOver={(e) => {
        if (!dragging) return;
        e.preventDefault();
        const r = row.current!.getBoundingClientRect();
        const n = ((e.clientX - r.left) / r.width) * length;
        const i = placed.findIndex((x) => n < (x.start + x.end) / 2);
        setGap(i < 0 ? placed.length : i);
      }} onDrop={(e) => { e.preventDefault(); drop(); }}>
        {shown.map((s, i) => {
          const { start, end, join, joined } = placed[i]!;
          const from = start + (join === "fade" ? joined / 2 : 0), next = placed[i + 1];
          const to = end - (next?.join === "fade" ? next.joined / 2 : 0);
          return (
            <button key={s.slide.id} draggable={!plain} aria-current={s === at} title={`${nameOf(s)}, ${time(s.length)}${s.clip ? `\n${clips.placeOf(s.clip)}` : s.slide.board ? `\n${clips.gameLabel(s.slide.board)}` : ""}${s.mapped ? "\nPartly or all on the map: not recorded" : ""}${plain ? "" : "\nDrag to move it. Double-click to edit the clip, Delete to take it out of the video."}`}
              onDragStart={(e) => { setDragging(s); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", nameOf(s)); }} onDragEnd={() => { setDragging(null); setGap(null); }}
              onClick={() => stream.seek(from)} onDoubleClick={() => s.clip && !plain && void library.openClip(s.clip)}
              className={cx("absolute inset-y-0 overflow-hidden rounded-[4px] border-t-3 px-3 text-left", s === at ? "bg-white/25" : "bg-white/10 hover:bg-white/15", dragging === s && "opacity-40")}
              style={{ left: `${share(from)}%`, width: `calc(${share(to - from)}% - 2px)`, borderColor: s.clip?.team == null ? "#8a9099" : TEAM_COLOUR[s.clip.team] }}>
              <span className="block truncate font-semibold">{nameOf(s)}</span>
              <span className="block truncate text-(--dim) tabular-nums">{time(s.length)}{s.mapped > 0 && ", map"}</span>
            </button>
          );
        })}
        {!plain && shown.map((s, i) => (
          <button key={s.slide.id} onClick={() => takeOut(s)} aria-label={`Take ${nameOf(s)} out of the video`} title="Take it out of the video (Delete). It stays in the presentation." style={{ left: `calc(${share(placed[i + 1]?.start ?? length)}% - ${i + 1 < shown.length ? 34 : 24}px)` }} className="absolute bottom-1.5 z-20 grid size-5 place-items-center rounded-[3px] bg-black/50 text-[11px] leading-none hover:bg-[#a33a2c]">✕</button>
        ))}
        {!plain && shown.slice(1).map((s, k) => {
          const { start, joined, join } = placed[k + 1]!;
          return <JoinPick key={s.slide.id} left={share(start + (join === "fade" ? joined / 2 : 0))} join={s.slide.join} shorter={!!s.slide.join && joined / FPS < s.slide.join.seconds - 0.05 ? joined / FPS : null} many={shown.length > 2}
            put={(join) => setJoins((id) => id === s.slide.id, join)} all={(join) => { const ids = new Set(shown.slice(1).map((x) => x.slide.id)); setJoins((id) => ids.has(id), join); }}
            watch={() => { stream.seek(start - FPS); if (!stream.playing) stream.toggle(); }} />;
        })}
        {gap !== null && <span className="absolute -inset-y-1 z-20 -ml-px w-0.5 bg-[#62c7a0]" style={{ left: `${share(placed[gap]?.start ?? length)}%` }} />}
        <div ref={head} className="pointer-events-none absolute -top-4 bottom-0 z-20 -ml-px w-0.5 bg-white shadow-[0_0_0_1px_#000]" />
      </div>
    </div>
  );
}

function JoinPick({ left, join, shorter, many, put, all, watch }: { left: number; join: Join | undefined; shorter: number | null; many: boolean; put: (join: Join | undefined) => void; all: (join: Join | undefined) => void; watch: () => void }) {
  const now = JOINS.find((j) => j.kind === (join?.kind ?? null))!;
  const glyph = useMemo(() => ({ cut: <path d="M6 1v10" />, fade: <path d="M1 1l10 10M1 11L11 1" />, black: <path d="M1 1l5 10 5-10" /> })[join?.kind ?? "cut"], [join?.kind]);
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button aria-label={`Change between these scenes: ${now.name}`} title={`${now.name}${join ? `, ${join.seconds}s` : ""}. Click to change it.`} className={cx("absolute top-1/2 z-30 grid size-6 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-black/60 shadow", join ? "bg-[#62c7a0] text-black" : "bg-[#3a3e43] hover:bg-[#565b62]")} style={{ left: `${left}%` }}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>{glyph}</svg>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content side="top" sideOffset={8} collisionPadding={8} style={LOOK} className="z-50 flex w-72 flex-col gap-2 rounded-md border border-(--line) bg-(--panel) p-2 text-[13px] leading-5 text-(--text) shadow-2xl outline-none">
          <div role="radiogroup" aria-label="Change" className="flex flex-col gap-0.5">
            {JOINS.map((j) => (
              <button key={j.name} role="radio" aria-checked={j === now} onClick={() => put(j.kind ? { kind: j.kind, seconds: join?.seconds ?? 1 } : undefined)} className={cx("rounded-[3px] px-2 py-1 text-left", j === now ? "bg-white/20" : "hover:bg-white/10")}>
                <span className="block font-semibold">{j.name}</span><span className="block text-(--dim)">{j.says}</span>
              </button>
            ))}
          </div>
          {join && (
            <label className="flex items-center gap-2 px-2">
              <span>Length</span>
              <input type="range" min={SHORTEST} max={LONGEST} step={0.1} value={join.seconds} onChange={(e) => put({ ...join, seconds: Number(e.target.value) })} className="min-w-0 flex-1" />
              <span className="w-9 text-right tabular-nums">{join.seconds.toFixed(1)}s</span>
            </label>
          )}
          {shorter !== null && <p className="px-2 text-(--dim)">{shorter.toFixed(1)}s here, as one of the scenes is short.</p>}
          <div className="flex gap-1.5 px-1 pb-1"><Button onClick={watch}>Watch it</Button>{many && <Button onClick={() => all(join)}>Use for all</Button>}</div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
