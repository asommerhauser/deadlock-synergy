import { useEffect, useState } from "react";
import type { HeroAsset } from "../replay/to-match";
import { clips } from "../clips/store";
import { cx } from "../workspace/parts";
import { assets } from "./backend";
import { loading } from "./Cover";
import { Button, day } from "./Games";
import { errorText, library, useLibrary } from "./library";
import { forget, replayThere, signIn, topTeams, tournamentGames, type SiteError, type Team, type TeamTournament, type TournamentGame } from "./site";

const asSiteError = (e: unknown): SiteError => (typeof e === "object" && e !== null && "sign_in" in e ? (e as SiteError) : { sign_in: false, text: errorText(e) });

/** The site's top teams, and the chosen one's tournament games. */
export function Teams() {
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [team, setTeam] = useState(0);
  const [error, setError] = useState<SiteError | null>(null);
  const [tries, setTries] = useState(0);
  const [signing, setSigning] = useState(false);
  useEffect(() => {
    let here = true;
    topTeams().then(
      (list) => {
        if (!here) return;
        setTeams(list);
        setError(null);
        const last = Number(localStorage.getItem("team"));
        setTeam((list.find((t) => t.id === last) ?? list[0])?.id ?? 0);
      },
      (e: unknown) => here && setError(asSiteError(e)),
    );
    return () => void (here = false);
  }, [tries]);
  const again = () => {
    forget();
    setTeams(null);
    setError(null);
    setTries((n) => n + 1);
  };
  const enter = async () => {
    setSigning(true);
    try {
      if (await signIn()) again();
    } catch (e) {
      setError({ sign_in: true, text: errorText(e) });
    }
    setSigning(false);
  };
  if (error)
    return (
      <div className="flex items-center gap-4 px-5 py-2">
        <p className="flex-1">{signing ? "Finish signing in, in the window that opened." : error.text}</p>
        {error.sign_in ? <Button strong disabled={signing} onClick={() => void enter()}>Sign in with Discord</Button> : <Button onClick={again}>Try again</Button>}
      </div>
    );
  if (!teams) return <p {...loading} className="px-5 py-2 text-[#8d9298]">Loading teams</p>;
  if (!teams.length) return <p className="px-5 py-2 text-[#8d9298]">The site has no teams yet.</p>;
  return (
    <>
      <div className="grid shrink-0 grid-cols-2 gap-1 px-5 pb-3 xl:grid-cols-4">
        {teams.map((t) => (
          <button key={t.id} aria-pressed={team === t.id} title={t.name} onClick={() => { setTeam(t.id); localStorage.setItem("team", String(t.id)); }}
            className={cx("flex min-w-0 items-center gap-2 rounded-[3px] p-1.5 text-left", team === t.id ? "bg-[#f0f1f2] text-[#161719]" : "bg-white/5 hover:bg-white/15")}>
            <span className="w-4 shrink-0 text-right tabular-nums opacity-60">{t.rank}</span>
            <Logo team={t} size={26} />
            <span className="truncate font-semibold">{t.name}</span>
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-4">{team > 0 && <TeamGames key={team} id={team} name={teams.find((t) => t.id === team)?.name ?? ""} failed={setError} />}</div>
    </>
  );
}

function Logo({ team, size }: { team: { name: string; image: string | null } | null; size: number }) {
  return (
    <span className="grid shrink-0 place-items-center overflow-hidden rounded-[3px] bg-[#303337] font-semibold text-[#d9dbde]" style={{ width: size, height: size }}>
      {team?.image ? <img src={team.image} alt="" className="size-full object-contain" /> : (team?.name[0] ?? "?")}
    </span>
  );
}

function TeamGames({ id, name, failed }: { id: number; name: string; failed: (e: SiteError) => void }) {
  const [list, setList] = useState<TeamTournament[] | null>(null);
  const [heroes, setHeroes] = useState(new Map<number, HeroAsset>());
  useEffect(() => {
    let here = true;
    tournamentGames(id).then((l) => here && setList(l), (e: unknown) => here && failed(asSiteError(e)));
    // Without them the games still show.
    assets().then((a) => here && setHeroes(new Map(a.heroes.map((h) => [h.id, h]))), () => {});
    return () => void (here = false);
  }, [id]);
  if (!list) return <p {...loading} className="px-5 py-2 text-[#8d9298]">Loading tournament games</p>;
  if (!list.length) return <p className="px-5 py-2 text-[#8d9298]">This team has no tournament games on the site.</p>;
  return list.map((t) => (
    <section key={t.id}>
      <h3 className="sticky top-0 z-10 flex justify-between gap-3 bg-[#161719] px-5 py-1.5 font-semibold"><span className="truncate">{t.name}</span><span className="font-normal text-[#8d9298] tabular-nums">{t.games.filter((g) => g.won).length} won, {t.games.filter((g) => !g.won).length} lost</span></h3>
      {t.games.map((g) => <GameRow key={g.matchId} g={g} team={name} heroes={heroes} />)}
    </section>
  ));
}

function GameRow({ g, team, heroes }: { g: TournamentGame; team: string; heroes: Map<number, HeroAsset> }) {
  const { job } = useLibrary();
  const [there, setThere] = useState<boolean | null>(null);
  const [asked, setAsked] = useState(false);
  const mine = library.has(`${g.matchId}.dem`);
  useEffect(() => {
    let here = true;
    if (!mine) void replayThere(g.matchId).then((t) => here && (setThere(t), setAsked(true)));
    return () => void (here = false);
  }, [g.matchId, !mine]);
  const get = () => {
    // The game's clips are then listed under both teams.
    const other = g.opponent?.name ?? "";
    clips.nameSides(`${g.matchId}.dem`, g.side ? [other, team] : [team, other], true);
    clips.learn(`${g.matchId}.dem`, { at: g.startedAt });
    void library.get(g.matchId);
  };
  return (
    <div className="flex items-center gap-3 px-5 py-1.5 hover:bg-white/5">
      <Logo team={g.opponent} size={36} />
      <span className="min-w-0 flex-1">
        <span className="block truncate"><span className={g.won ? "text-[#62c7a0]" : "text-[#e57a9b]"}>{g.won ? "Beat" : "Lost to"}</span> <b className="font-semibold">{g.opponent?.name ?? "a team not on the site"}</b></span>
        <span className="block truncate text-[#8d9298] tabular-nums">{day.format(g.startedAt)}, {Math.round(g.seconds / 60)} min, {g.matchId}</span>
      </span>
      <span className="hidden gap-0.5 xl:flex">
        {g.heroes.map((h, i) => {
          const hero = heroes.get(h);
          return <span key={i} title={hero?.name} className="size-6 overflow-hidden rounded-[2px] bg-white/10">{hero?.images.icon_image_small_webp && <img src={hero.images.icon_image_small_webp} alt={hero.name} className="size-full object-cover" />}</span>;
        })}
      </span>
      <span className="w-24 text-right" {...(there === null && !mine && !asked && loading)}>
        {there === false && !mine
          ? <span className="text-[#8d9298]" title="Valve never made one, or has deleted it. It keeps them for a few weeks.">No replay</span>
          : <Button disabled={!!job} onClick={get}>{mine ? "Open" : "Download"}</Button>}
      </span>
    </div>
  );
}
