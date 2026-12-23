import { useEffect } from "react";
import { clips } from "../clips/store";
import { ClipsScreen } from "../clips/ClipsScreen";
import { Presenter } from "../clips/Presenter";
import { cx } from "../workspace/parts";
import { Workspace } from "../workspace/Workspace";
import { inApp } from "./backend";
import { Bar, BarButton, PlayDemo } from "./Bar";
import { Games } from "./Games";
import { jobText, library, useLibrary } from "./library";
import { saveOnClose } from "./saver";

export function App() {
  const { open, screen, replays } = useLibrary();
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
  // Lists the moments of every game read so far.
  useEffect(() => {
    if (replays) void library.findMoments();
  }, [replays]);
  if (!inApp) return <p className="p-6">This needs the app, to reach your replays folder. Start it with: npm run app</p>;

  const tabs = (
    <>
      <BarButton on={screen === "games"} onClick={() => library.show("games")}>Games</BarButton>
      <BarButton on={screen === "clips"} onClick={() => library.show("clips")}>Clips</BarButton>
      {open && <BarButton on={screen === "workspace"} onClick={() => library.show("workspace")}>{open.match.id === null ? open.file : `Match ${open.match.id}`}</BarButton>}
    </>
  );
  if (screen === "present") return <Presenter />;
  if (screen === "workspace" && open?.deck) return <Workspace key={open.file} deck={open.deck} file={open.file} bar={<>{tabs}<Status /></>} />;
  return (
    <div className="flex h-screen flex-col overflow-hidden">
      <Bar>{tabs}{screen === "workspace" && open && <span className="ml-auto"><PlayDemo file={open.file} /></span>}{screen === "clips" && <Status />}</Bar>
      <main className="min-h-0 flex-1">
        {screen === "workspace" ? <p className="p-6">No kills, ganks or objectives were found in this replay, so there is nothing to show here. You can still watch it in Deadlock.</p> : screen === "clips" ? <ClipsScreen /> : <Games />}
      </main>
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
