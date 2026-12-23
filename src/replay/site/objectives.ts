/**
 * Objectives the match metadata records, in map order. Guardians count the
 * lane and base Guardians together (the lane ones fall nearly every game), and
 * the Patron is left out: taking it is the win. The Soul Urn, Rifts and
 * Sinner's Sacrifice aren't in the metadata (as of the 2026-09-29 update), so
 * they can't be counted.
 */
export const OBJECTIVES = ["guardian", "walker", "shrine", "mid_boss", "rejuvenator"] as const;

export type Objective = (typeof OBJECTIVES)[number];

export const OBJECTIVE_LABELS: Record<Objective, string> = {
  guardian: "Guardians",
  walker: "Walkers",
  shrine: "Shrines",
  mid_boss: "Mid Boss",
  rejuvenator: "Rejuvenator",
};
