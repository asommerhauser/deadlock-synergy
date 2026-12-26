import { useEffect, useState } from "react";
import { clips } from "../clips/store";
import { ClipsScreen } from "../clips/ClipsScreen";
import { Presenter } from "../clips/Presenter";
import { GameView } from "../sequence/GameView";
import { cx } from "../workspace/parts";
import { LibraryScreen } from "../library/LibraryScreen";
import { Workspace } from "../workspace/Workspace";
import { inApp } from "./backend";
import { Bar, BarButton, PlayDemo } from "./Bar";
import { Cover } from "./Cover";
import { Games } from "./Games";
import { QueueButton } from "./QueueButton";
import { jobText, library, useLibrary } from "./library";
import { saveOnClose } from "./saver";

/** The longest the app's first screen is waited for, in ms: some of it comes from the internet. */
const START_MS = 8000;

export function App() {
  const { open, screen, replays } = useLibrary();
  const [starting, setStarting] = useState(true);
  useEffect(() => {
    if (!inApp) return;
    void library.refresh();
    // Replays come and go in Deadlock and in Explorer too.
    const again = () => void library.refresh();
    addEventListener("focus", again);
    const closing = saveOnClose(clips.settled);
    return () => {
      removeEventListener("focus", again);
      void closing.then((stop) => stop());
    };
  }, []);
  // Names the teams in the folder's games, which needs the clips loaded.
  useEffect(() => {
    if (!replays) return;
    void library.nameTeams();
  }, [replays]);
  if (!inApp) return <p className="p-6">This needs the app, to reach your replays folder. Start it with: npm run app</p>;

  const tabs = (
    <>
      <BarButton on={screen === "games"} onClick={() => library.show("games")}>Games</BarButton>
      <BarButton on={screen === "library"} onClick={() => library.show("library")} title="Every moment of every game, to look through">Library</BarButton>
      <BarButton on={screen === "clips"} onClick={() => library.show("clips")}>Clips</BarButton>
      {open && <BarButton on={screen === "workspace"} onClick={() => library.show("workspace")}>{open.match.id === null ? open.file : `Match ${open.match.id}`}</BarButton>}
      <QueueButton />
    </>
  );
  if (screen === "present") return <Presenter />;
  if (screen === "film") return <GameView />;
  if (screen === "workspace" && open?.deck) return <Workspace key={open.file} deck={open.deck} file={open.file} bar={<>{tabs}<Status /></>} />;
  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <Bar>{tabs}{screen === "workspace" && open && <span className="ml-auto"><PlayDemo file={open.file} /></span>}{(screen === "clips" || screen === "library") && <Status />}</Bar>
      <main className="min-h-0 flex-1">
        {screen === "workspace" ? <p className="p-6">No kills, ganks or objectives were found in this replay, so there is nothing to show here. You can still watch it in Deadlock.</p> : screen === "library" ? <LibraryScreen /> : screen === "clips" ? <ClipsScreen /> : <Games />}
      </main>
      {starting && <Cover text="Loading" ready={() => library.replays !== null && clips.ready} most={START_MS} done={() => setStarting(false)} />}
    </div>
  );
}

/** The job, or how it went, while a match is on screen. */
function Status() {
  const { job, note } = useLibrary();
  if (job) return <span className="ml-2 truncate">{jobText(job)}</span>;
  if (!note) return null;
  return (
    <span className="ml-2 flex min-w-0 items-center gap-1">
      <span className={cx("truncate", note.bad && "text-[#ff9c8c]")} title={note.text}>{note.text}</span>
      {note.file && <BarButton onClick={() => { library.show("games"); void library.read(note.file!); }}>Open it</BarButton>}
    </span>
  );
}
