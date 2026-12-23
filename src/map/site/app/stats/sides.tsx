import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { TeamTitle } from "../TeamTitle";
import { TEAMS } from "./format";

// What a match's two sides are called, the same on its game page (GamePage.tsx GameView) and on its map
// (map/MapViewer.tsx): the team that played it, in a team game; Hidden King and Archmother everywhere else.

export interface GameSide {
  name: string;
  /** Under the name: which side of the map a team played. */
  sub?: string;
  logo?: ReactNode;
  href?: string;
}

/** A side's heading: the team's logo and name in the side's colour, or the side's own wordmark (sized by `className`). */
export function SideTitle({ team, side, flip = false, className }: { team: 0 | 1; side: GameSide; flip?: boolean; className?: string }) {
  if (side.name === TEAMS[team].name) return <TeamTitle team={TEAMS[team]} className={className} />;
  return (
    <span className={cn("flex min-w-0 items-center gap-2", flip && "flex-row-reverse")} title={`${side.name}, ${TEAMS[team].name}`}>
      {side.logo}
      <span className={cn("truncate text-base font-bold tracking-tight", TEAMS[team].text)}>{side.name}</span>
    </span>
  );
}
