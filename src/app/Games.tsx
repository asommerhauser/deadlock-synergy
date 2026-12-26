import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { HeroAsset } from "../replay/to-match";
import { clips, useClips } from "../clips/store";
import { cx, thousands } from "../workspace/parts";
import { assets, findPlayers, playerMatches, type HistoryMatch, type Replay, type SteamPlayer } from "./backend";
import { PlayDemo } from "./Bar";
import { loading } from "./Cover";
import { Teams } from "./Teams";
import { errorText, jobText, library, megabytes, useLibrary } from "./library";

export const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function Games() {
  return (
    <div className="flex h-full flex-col bg-[#161719] text-[13px] leading-5 text-[#d9dbde]" style={{ fontFamily: '"Segoe UI Variable Text", "Segoe UI", sans-serif' }}>
      <JobStrip />
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-px bg-[#303337]">
        <section className="flex min-h-0 flex-col bg-[#161719]">
          <ByMatch />
          <Browse />
        </section>
        <Folder />
      </div>
    </div>
  );
}

export function Button({ onClick, disabled, strong, children }: { onClick?: () => void; disabled?: boolean; strong?: boolean; children: ReactNode }) {
  return <button type={onClick ? "button" : "submit"} onClick={onClick} disabled={disabled} className={cx("rounded-[3px] px-3 py-1.5 font-semibold whitespace-nowrap disabled:opacity-40", strong ? "bg-[#f0f1f2] text-[#161719]" : "bg-white/10 enabled:hover:bg-white/20")}>{children}</button>;
}
const field = "min-w-0 flex-1 rounded-[3px] bg-black/40 px-3 py-1.5 outline-none placeholder:text-[#8d9298] focus:ring-1 focus:ring-[#8d9298]";

function JobStrip() {
  const { job, note, canStop } = useLibrary();
  if (!job && !note) return null;
  return (
    <div role="status" className={cx("shrink-0 border-b border-[#303337]", note?.bad && !job && "bg-[#4a211b]")}>
      <div className="flex min-h-11 items-center gap-4 px-5 py-2">
        <p className="flex-1 tabular-nums">{job ? jobText(job) : note!.text}</p>
        {job && canStop && <Button onClick={() => library.cancel()}>Cancel</Button>}
        {!job && note?.file && <Button onClick={() => void library.read(note.file!)}>Open it</Button>}
      </div>
      {job && <div className="h-1 bg-black/40"><div className="h-full bg-[#62c7a0]" style={{ width: `${job.total ? (job.done / job.total) * 100 : 0}%` }} /></div>}
    </div>
  );
}

function ByMatch() {
  const { job } = useLibrary();
  const [text, setText] = useState("");
  const id = /^\d{1,12}$/.test(text.trim()) ? Number(text) : 0;
  const go = (e: FormEvent) => {
    e.preventDefault();
    if (id) void library.get(id);
  };
  return (
    <form onSubmit={go} className="p-5">
      <label htmlFor="match" className="mb-2 block text-[17px] font-semibold">Match ID</label>
      <div className="flex gap-2">
        <input id="match" value={text} onChange={(e) => setText(e.target.value)} inputMode="numeric" placeholder="157115250" className={field} />
        <Button strong disabled={!id || !!job}>{id && library.has(`${id}.dem`) ? "Open" : "Download"}</Button>
      </div>
      {text.trim() && !id && <p className="mt-2 text-[#ff9c8c]">A match ID is only digits.</p>}
    </form>
  );
}

/** Two ways to find a game without its ID. */
function Browse() {
  const [tab, setTab] = useState(() => (localStorage.getItem("browse") === "player" ? "player" : "teams"));
  const tabs = [["teams", "Top teams"], ["player", "A player's matches"]] as const;
  return (
    <>
      <div className="flex shrink-0 gap-5 border-t border-[#303337] px-5 pt-4 pb-3">
        {tabs.map(([id, label]) => <button key={id} aria-pressed={tab === id} onClick={() => { setTab(id); localStorage.setItem("browse", id); }} className={cx("text-[17px] font-semibold", tab !== id && "text-[#8d9298] hover:text-[#d9dbde]")}>{label}</button>)}
      </div>
      {tab === "teams" ? <Teams /> : <ByPlayer />}
    </>
  );
}

interface Known {
  id: number;
  name: string;
}
const KNOWN = "players";
const known = (): Known[] => {
  try {
    return JSON.parse(localStorage.getItem(KNOWN) ?? "[]") as Known[];
  } catch {
    return [];
  }
};

/** An account ID from what was typed: the ID itself, a SteamID64, or a profile link with one in it. */
function accountId(text: string): number | null {
  const digits = /^(?:https?:\/\/steamcommunity\.com\/profiles\/)?(\d+)\/?$/.exec(text)?.[1];
  if (!digits) return null;
  const n = BigInt(digits), base = 76561197960265728n;
  const id = n >= base ? n - base : n;
  return id > 0n && id < 2n ** 32n ? Number(id) : null;
}

function ByPlayer() {
  const [text, setText] = useState("");
  const [players, setPlayers] = useState(known);
  const [found, setFound] = useState<SteamPlayer[] | null>(null);
  const [player, setPlayer] = useState<Known | null>(() => known()[0] ?? null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const choose = (p: Known) => {
    const next = [p, ...players.filter((k) => k.id !== p.id)].slice(0, 6);
    localStorage.setItem(KNOWN, JSON.stringify(next));
    setPlayers(next);
    setPlayer(p);
    setFound(null);
    setError("");
  };
  const go = async (e: FormEvent) => {
    e.preventDefault();
    const said = text.trim();
    if (!said) return;
    const id = accountId(said);
    if (id) return choose(players.find((p) => p.id === id) ?? { id, name: `Account ${id}` });
    setBusy(true);
    setError("");
    try {
      const list = await findPlayers(/^https?:\/\/steamcommunity\.com\/id\/([^/]+)/.exec(said)?.[1] ?? said);
      setFound(list);
      setPlayer(null);
      if (!list.length) setError(`Nobody called "${said}" was found. Try their account ID or Steam ID.`);
    } catch (e) {
      setError(errorText(e));
    }
    setBusy(false);
  };
  return (
    <>
      <form onSubmit={(e) => void go(e)} className="px-5 pb-3">
        <div className="flex gap-2">
          <input id="player" aria-label="Player" value={text} onChange={(e) => setText(e.target.value)} placeholder="Steam name, account ID or profile link" className={field} />
          <Button disabled={!text.trim() || busy}>Find</Button>
        </div>
        {players.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {players.map((p) => <button type="button" key={p.id} aria-pressed={player?.id === p.id} onClick={() => choose(p)} className={cx("max-w-40 truncate rounded-[3px] px-2 py-0.5", player?.id === p.id ? "bg-[#f0f1f2] text-[#161719]" : "bg-white/10 hover:bg-white/20")}>{p.name}</button>)}
          </div>
        )}
        {error && <p className="mt-2 text-[#ff9c8c]">{error}</p>}
      </form>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {found?.map((p) => (
          <button key={p.account_id} onClick={() => choose({ id: p.account_id, name: p.personaname })} className="flex w-full items-center gap-3 px-5 py-2 text-left hover:bg-white/5">
            <img src={p.avatar} alt="" className="size-8 rounded-[3px]" />
            <span className="min-w-0 flex-1 truncate font-semibold">{p.personaname}</span>
            <span className="text-[#8d9298] tabular-nums">{p.account_id}</span>
          </button>
        ))}
        {player && <History key={player.id} id={player.id} />}
      </div>
    </>
  );
}

function History({ id }: { id: number }) {
  const { job } = useLibrary();
  const [list, setList] = useState<HistoryMatch[] | null>(null);
  const [heroes, setHeroes] = useState(new Map<number, HeroAsset>());
  const [error, setError] = useState("");
  const [shown, setShown] = useState(30);
  useEffect(() => {
    let here = true;
    playerMatches(id).then((l) => here && setList(l.sort((a, b) => b.start_time - a.start_time)), (e: unknown) => here && setError(errorText(e)));
    // Without them the matches still show, by number.
    assets().then((a) => here && setHeroes(new Map(a.heroes.map((h) => [h.id, h]))), () => {});
    return () => void (here = false);
  }, [id]);
  if (error) return <p className="px-5 py-2 text-[#ff9c8c]">{error}</p>;
  if (!list) return <p {...loading} className="px-5 py-2 text-[#8d9298]">Loading matches</p>;
  if (!list.length) return <p className="px-5 py-2 text-[#8d9298]">The Deadlock API has no matches of this player.</p>;
  return (
    <>
      {list.slice(0, shown).map((m) => {
        const hero = heroes.get(m.hero_id);
        const won = m.match_result === m.player_team;
        return (
          <div key={m.match_id} className="flex items-center gap-3 px-5 py-1.5 hover:bg-white/5">
            <span className="size-9 shrink-0 overflow-hidden rounded-[3px] bg-white/10">{hero?.images.icon_image_small_webp && <img src={hero.images.icon_image_small_webp} alt="" className="size-full object-cover" />}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate"><b className="font-semibold">{hero?.name ?? `Hero ${m.hero_id}`}</b> <span className={won ? "text-[#62c7a0]" : "text-[#e57a9b]"}>{won ? "won" : "lost"}</span>{m.game_mode === 4 && ", Street Brawl"}</span>
              <span className="block truncate text-[#8d9298] tabular-nums">{day.format(m.start_time * 1000)}, {Math.round(m.match_duration_s / 60)} min</span>
            </span>
            <span className="text-right tabular-nums"><span className="block">{m.player_kills} / {m.player_deaths} / {m.player_assists}</span><span className="block text-[#8d9298]">{thousands(m.net_worth)}</span></span>
            <span className="w-24 text-right"><Button disabled={!!job} onClick={() => { clips.learn(`${m.match_id}.dem`, { at: m.start_time * 1000 }); void library.get(m.match_id); }}>{library.has(`${m.match_id}.dem`) ? "Open" : "Download"}</Button></span>
          </div>
        );
      })}
      {shown < list.length && <div className="p-3 text-center"><Button onClick={() => setShown(shown + 50)}>Show more</Button></div>}
    </>
  );
}

/** When a replay's game was played, or when the file got here while that isn't known. */
const when = (r: Replay) => clips.playedAt(r.file) ?? r.modified;

function Folder() {
  const { replays } = useLibrary();
  useClips();
  // The newest game first, so a series is together and in order.
  const list = replays && [...replays].sort((a, b) => when(b) - when(a));
  return (
    <section className="flex min-h-0 flex-col bg-[#1e2022]">
      <h2 className="px-5 pt-5 pb-2 text-[17px] font-semibold">In your replays folder</h2>
      <div className="min-h-0 flex-1 overflow-y-auto pb-4">
        {list?.map((r) => <FolderRow key={r.file} r={r} />)}
        {!replays && <p {...loading} className="px-5 py-2 text-[#8d9298]">Looking in the folder</p>}
        {replays?.length === 0 && <p className="px-5 py-2 text-[#8d9298]">No replays yet. Download one by its match ID, or from a player's matches.</p>}
      </div>
    </section>
  );
}

function FolderRow({ r }: { r: Replay }) {
  const { job } = useLibrary();
  useClips();
  const name = clips.gameName(r.file);
  const played = clips.playedAt(r.file);
  // The file's own name, where the game is called by its teams.
  const id = clips.data.sides[r.file]?.some(Boolean) && r.file.replace(/\.dem$/i, "");
  const more = [clips.gameEvent(r.file), played === null ? `downloaded ${day.format(r.modified)}` : day.format(played), id, megabytes(r.size), !r.parsed && "not read yet"].filter(Boolean).join(", ");
  return (
    <div className="flex items-center gap-3 px-5 py-1.5 hover:bg-white/5">
      <span className="min-w-0 flex-1">
        <b className="block truncate font-semibold tabular-nums" title={name}>{name}</b>
        <span className="block truncate text-[#8d9298] tabular-nums" title={more}>{more}</span>
      </span>
      <PlayDemo file={r.file} className="text-[12px] text-[#8d9298]" />
      <span className="w-16 text-right"><Button disabled={!!job} onClick={() => void library.read(r.file)}>{r.parsed ? "Open" : "Read"}</Button></span>
    </div>
  );
}
