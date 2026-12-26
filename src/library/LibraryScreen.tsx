import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { jobText, library, useLibrary } from "../app/library";
import { GameHeading, Row, TagGroup } from "../clips/ClipsScreen";
import { Player } from "../clips/Player";
import { clips, useClips, type Found } from "../clips/store";
import { labelFor, type Chosen, type Group } from "../clips/tags";
import { openClipMenu } from "../clips/menu";
import { AddMenu, Button, ClipMenu, field, LOOK } from "../clips/ui";
import { cx } from "../workspace/parts";
import { index, useIndex } from "./index";
import { FACETS, flipped, search } from "./search";

// Every moment of every game, to look through: what to find down the left, what was found in the middle, and the
// chosen one playing on the right. Nothing here is a clip until it is saved as one.

const PAGE = 150;

/** Kept while other screens are open. */
let kept: { chosen: Chosen; words: string; at: string | null } = { chosen: {}, words: "", at: null };

export function LibraryScreen() {
  const found = useIndex();
  const saved = useClips();
  const { replays, gone, job } = useLibrary();
  const [chosen, setChosen] = useState(kept.chosen);
  const [words, setWords] = useState(kept.words);
  const [at, setAt] = useState(kept.at);
  const [shown, setShown] = useState(PAGE);
  /** Once one was chosen here, the next plays as it is chosen. */
  const [play, setPlay] = useState(false);
  kept = { chosen, words, at };
  const rows = useRef<HTMLDivElement>(null);
  useEffect(() => void clips.load(), []);
  useEffect(() => {
    if (replays) void index.find(replays, gone);
  }, [replays, gone]);

  const all = useMemo(() => index.all(), [found, saved]);
  const typed = useDeferredValue(words);
  const { list, groups } = useMemo(() => search(all, chosen, typed), [all, chosen, typed]);
  const i = list.findIndex((f) => f.key === at);
  // One that was filtered out gives way to the first.
  const now = Math.max(0, i);
  const one = list[now];
  const unread = (replays ?? []).filter((r) => !r.parsed).map((r) => r.file);

  const top = () => {
    setShown(PAGE);
    rows.current?.scrollTo(0, 0);
  };
  const flip = (group: Group, value: string) => { setChosen((was) => flipped(was, group, value)); setPlay(false); top(); };
  const choose = (n: number) => {
    const f = list[n];
    if (!f || f === one) return;
    setAt(f.key);
    setPlay(true);
    if (n >= shown) setShown(n + PAGE);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select, [role=dialog]") || e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowDown") choose(now + 1);
      else if (e.key === "ArrowUp") choose(now - 1);
      else return;
      e.preventDefault();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  useEffect(() => {
    rows.current?.querySelector("[aria-current=true]")?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const on = FACETS.flatMap(({ id }) => (chosen[id] ?? []).map((value) => ({ id, value })));
  return (
    <div className="grid h-full grid-cols-[236px_minmax(0,1fr)_minmax(340px,38%)] gap-px bg-(--line) text-[13px] leading-5 text-(--text)" style={LOOK}>
      <nav aria-label="Find" className="min-h-0 overflow-y-auto bg-(--panel) pt-2 pb-6">
        {groups.map((g) => g.tags.length > 0 && <TagGroup key={g.id} name={g.name} tags={g.tags} on={chosen[g.id] ?? []} flip={(v) => flip(g.id, v)} />)}
      </nav>
      <section className="flex min-h-0 flex-col bg-(--bg)">
        <header className="flex flex-col gap-2 border-b border-(--line) p-3">
          <h1 className="text-[17px] leading-6 font-semibold">Library</h1>
          <input type="search" aria-label="Search every game" value={words} onChange={(e) => { setWords(e.target.value); setPlay(false); top(); }} placeholder="Search every game by player, hero, team or what happened" className={cx(field, "py-1.5")} />
          {on.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {on.map(({ id, value }) => <button key={id + value} title="Remove" onClick={() => flip(id, value)} className="max-w-52 truncate rounded-[3px] bg-white/15 px-2 py-0.5 hover:bg-white/25">{labelFor(all, id, value)} ✕</button>)}
              <button onClick={() => { setChosen({}); setPlay(false); top(); }} className="px-1 text-(--dim) hover:text-(--text)">Clear</button>
            </div>
          )}
          <p className="text-(--dim) tabular-nums">{list.length} {list.length === 1 ? "moment" : "moments"}{index.finding && ", looking through more games"}</p>
          {unread.length > 0 && (
            <div className="flex items-center gap-3 rounded-[3px] bg-white/5 py-1.5 pr-1.5 pl-3">
              <p className="min-w-0 flex-1">{job ? jobText(job) : `${unread.length} ${unread.length === 1 ? "game in your folder isn't" : "games in your folder aren't"} in here until ${unread.length === 1 ? "it is" : "they are"} read.`}</p>
              {job ? library.canStop && <Button onClick={() => library.cancel()}>Stop</Button> : <Button title="About 10 seconds each" onClick={() => void library.readAll(unread)}>{unread.length === 1 ? "Read it" : "Read them"}</Button>}
            </div>
          )}
        </header>
        <div ref={rows} className="min-h-0 flex-1 overflow-y-auto">
          {list.slice(0, shown).map((f, n) => (
            <div key={f.key}>
              {f.file !== list[n - 1]?.file && <GameHeading file={f.file} />}
              <Row f={f} on={f === one} picked={f === one} onClick={() => choose(n)} onContextMenu={(e) => openClipMenu(e, [f])} mark />
            </div>
          ))}
          {shown < list.length && <div className="p-3 text-center"><Button onClick={() => setShown(shown + PAGE)}>Show more</Button></div>}
          {!list.length && <p className="p-4 text-(--dim)">{!index.ready || index.finding ? "Looking through your games" : all.length ? "Nothing has all of these. Take one off, or change the search." : "No games have been read yet. Get one on the Games screen."}</p>}
        </div>
      </section>
      <aside className="min-h-0 overflow-y-auto bg-(--panel)">{one && <Detail key={one.key} f={one} play={play} />}</aside>
      <ClipMenu />
    </div>
  );
}

function Detail({ f, play }: { f: Found; play: boolean }) {
  const { job } = useLibrary();
  return (
    <div>
      <Player clip={f} play={play} />
      <div className="flex flex-col gap-4 p-4">
        <div>
          <h2 className="text-[17px] leading-7 font-semibold">{clips.titleOf(f)}</h2>
          <p className="text-(--dim)">{clips.placeOf(f)}{f.note && `, ${clips.say(f, f.note)}`}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {clips.saved(f.key)
            ? <span title="It's on the Clips screen, where it can be deleted" className="px-2.5 py-1 font-semibold text-[#62c7a0]">Saved</span>
            : <Button strong title="Keep it on the Clips screen" onClick={() => clips.keep(f)}>Save clip</Button>}
          <AddMenu list={[f]} title="Save it, and put it in a folder or a presentation" className="rounded-[3px] bg-white/10 px-2.5 py-1 font-semibold hover:bg-white/20">Add to</AddMenu>
          <Button disabled={!!job || !library.ready(f.file)} title="Record it, cut it, and see it with everyone's items" onClick={() => void library.openClip(f)}>Open in workspace</Button>
        </div>
        <ul className="flex flex-col gap-0.5">
          {f.people.map((p) => <li key={p.slot} className="flex gap-2"><span className="truncate">{clips.nameOf(p)}</span><span className="text-(--dim)">{p.hero}</span></li>)}
        </ul>
      </div>
    </div>
  );
}
