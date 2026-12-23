/**
 * The three lanes by the match metadata's assigned_lane, as deadlock-api's
 * generic-data lane_info names them (checked 2026-11-27): 1 York (yellow),
 * 4 Broadway (blue), 6 Greenwich (green). Two players a side share each.
 * The other numbers are unused; 0 turns up now and then for a player with no lane.
 */
export const LANES = [
  { id: 1, name: "York", color: "#f1cc30" },
  { id: 4, name: "Broadway", color: "#29b1cc" },
  { id: 6, name: "Greenwich", color: "#59b247" },
] as const;

export type LaneId = (typeof LANES)[number]["id"];

export const isLane = (n: unknown): n is LaneId => LANES.some((l) => l.id === n);

/** A lane's name, or null for no lane. */
export const laneName = (n: number | null | undefined): string | null => LANES.find((l) => l.id === n)?.name ?? null;
