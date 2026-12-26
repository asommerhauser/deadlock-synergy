import { useEffect, useRef, useState } from "react";
import { useClips, type Slide } from "../clips/store";
import { useOverlay } from "../workspace/overlay";
import { theatre } from "../workspace/looks/Theatre";
import { drawBoard, tryBoard, type Board } from "./board";

/** A game's scoreboard by itself: on a slide, and while presenting. */
export function BoardView({ file, page, className }: { file: string; page: Slide["page"]; className?: string }) {
  useClips();
  useOverlay();
  const el = useRef<HTMLCanvasElement>(null);
  const [board, setBoard] = useState<Board | string | null>(null);
  useEffect(() => {
    let here = true;
    setBoard(null);
    void tryBoard(file, page).then((b) => here && setBoard(b));
    return () => void (here = false);
  }, [file, page]);
  // Again on each change of a name or a picture, which both draw this component anew.
  useEffect(() => {
    if (board && typeof board !== "string") drawBoard(el.current!.getContext("2d", { alpha: false })!, board, theatre.font);
  });
  if (!board || typeof board === "string") return <div className={className}><p className="grid size-full place-content-center text-(--dim)">{board ?? "Opening the scoreboard"}</p></div>;
  return <canvas ref={el} width={1920} height={1080} className={className} />;
}
