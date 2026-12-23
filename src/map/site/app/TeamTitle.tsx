import { cn } from "../lib/utils";
import type { Team } from "./stats/format";

/**
 * A side's in-game wordmark (Hidden King, Archmother), tinted with the side's
 * colour. The image is white on transparent, so it's used as a mask over the
 * colour: the same art reads in both themes. Size it with a height class.
 */
export function TeamTitle({ team, className }: { team: Team; className?: string }) {
  return (
    <span
      role="img"
      aria-label={team.name}
      className={cn("inline-block h-5 shrink-0", team.bg, className)}
      style={{
        aspectRatio: team.titleAspect,
        maskImage: `url(${team.title})`,
        WebkitMaskImage: `url(${team.title})`,
        maskSize: "contain",
        WebkitMaskSize: "contain",
        maskRepeat: "no-repeat",
        WebkitMaskRepeat: "no-repeat",
        maskPosition: "center",
        WebkitMaskPosition: "center",
      }}
    />
  );
}
