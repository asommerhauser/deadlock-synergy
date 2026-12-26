import type { Found } from "../clips/store";
import { GROUPS, listed, says, valuesOf, whose, type Chosen, type Group, type Tag } from "../clips/tags";
import { OWN } from "../workspace/parts";

// Finding moments in the library, by the same rule as the cutting room's filter: with a player or a hero chosen,
// multikills, kills, deaths, ganks and buffs are that player's own, each by itself. Fights, rifts and objectives are
// those they had a part in. With nobody chosen, it is each thing that happened once.

/** The user's own tags are on clips, not on these. */
export const FACETS = GROUPS.filter((g) => g.id !== "tag");

const any = (chosen: Chosen, g: Group) => !!chosen[g]?.length;
const has = (chosen: Chosen, g: Group, v: string) => !any(chosen, g) || chosen[g]!.includes(v);

/** Whether somebody is chosen, or is about to be. */
const theirs = (chosen: Chosen, but?: Group) => any(chosen, "player") || any(chosen, "hero") || but === "player" || but === "hero";

/** Those of a moment's players who are chosen: one person has to be both the player and the hero. */
const chosenOf = (f: Found, chosen: Chosen, but?: Group) => whose(f).filter((p) => (but === "player" || has(chosen, "player", p.id)) && (but === "hero" || has(chosen, "hero", p.hero)));

/** `but`: leaves that group out, for counting what choosing in it would show. */
function fits(f: Found, chosen: Chosen, but?: Group): boolean {
  const who = theirs(chosen, but);
  const kinds = but === "kind" ? [] : (chosen.kind ?? []);
  const multi = but === "multikill" || any(chosen, "multikill");
  if (f.of !== undefined) {
    if (!who) return false;
    if (multi ? f.kind !== "multikill" || (kinds.length > 0 && !kinds.includes("multikill")) : but !== "kind" && !kinds.includes(f.kind)) return false;
  } else {
    // Somebody else's multikill in the same fight isn't theirs.
    if (who && multi) return false;
    if (kinds.length && !f.kinds.some((k) => kinds.includes(k) && !(who && OWN.has(k)))) return false;
  }
  if (who && !chosenOf(f, chosen, but).length) return false;
  return FACETS.every(({ id }) => id === but || id === "kind" || id === "player" || id === "hero" || !any(chosen, id) || valuesOf(f, id).some((v) => chosen[id]!.includes(v)));
}

function values(f: Found, group: Group, chosen: Chosen): string[] {
  if (group === "kind") return f.of === undefined && theirs(chosen) ? f.kinds.filter((k) => !OWN.has(k)) : f.kinds;
  if (group === "player") return chosenOf(f, chosen, "player").map((p) => p.id);
  if (group === "hero") return [...new Set(chosenOf(f, chosen, "hero").map((p) => p.hero))];
  return valuesOf(f, group);
}

export function search(all: Found[], chosen: Chosen, words: string): { list: Found[]; groups: { id: Group; name: string; tags: Tag[] }[] } {
  const said = words.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const match = said.length ? all.filter((f) => says(f, said)) : all;
  return {
    list: match.filter((f) => fits(f, chosen)),
    groups: FACETS.map(({ id, name }) => ({ id, name, tags: listed(id, match.filter((f) => fits(f, chosen, id)), chosen[id] ?? [], all, (f) => values(f, id, chosen)) })),
  };
}

/** Chooses a value or lets go of it. Deaths are only a player's, so they go with the last one. */
export function flipped(was: Chosen, group: Group, value: string): Chosen {
  const now = was[group] ?? [];
  const next = { ...was, [group]: now.includes(value) ? now.filter((v) => v !== value) : [...now, value] };
  return theirs(next) ? next : { ...next, kind: next.kind?.filter((k) => k !== "death") };
}
