import { invoke } from "@tauri-apps/api/core";
import type { AirNorms } from "@dsm/shared";

/** What the site measures a match's players against for AIR. Needs signing in there, and a match it has. */
export const airNorms = (matchId: number, length: number) => invoke<AirNorms | null>("site_norms", { matchId, length });
