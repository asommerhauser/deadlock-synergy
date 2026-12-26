import { KINDS } from "../workspace/parts";
import { clips, type Found } from "./store";

// The tags every clip has by itself, from what happened in it, and the user's own.

export const GROUPS = [
  { id: "kind", name: "Kind" },
  { id: "multikill", name: "Multikills" },
  { id: "objective", name: "Objectives" },
  { id: "player", name: "Players" },
  { id: "hero", name: "Heroes" },
  { id: "team", name: "Teams" },
  { id: "event", name: "Tournaments" },
  { id: "won", name: "Won by" },
  { id: "game", name: "Games" },
  { id: "tag", name: "Your tags" },
] as const;
export type Group = (typeof GROUPS)[number]["id"];
export type Chosen = Partial<Record<Group, string[]>>;

const TIMES = ["", "", "Double kill", "Triple kill", "Quad kill", "Penta kill", "Team wipe"];
/** As moments.ts writes them. */
const FALLS = /(Guardian|Walker|Shrine|Mid boss) falls/g;
const uniq = (list: string[]) => [...new Set(list)];

/** A player's own clip is tagged with only them, not with everyone who was there. */
export const whose = (f: Found) => (f.of === undefined ? f.people : f.people.filter((p) => p.slot === f.of));
/** The values of one group a clip has. Players go by account, the rest by what is shown. */
export function valuesOf(f: Found, group: Group): string[] {
  switch (group) {
    case "kind": return f.kinds;
    case "multikill": return uniq(f.multikills.map((m) => TIMES[Math.min(6, m.kills)]!));
    case "objective": return uniq([...`${f.title}, ${f.note ?? ""}`.matchAll(FALLS)].map((m) => m[1]!));
    case "player": return whose(f).map((p) => p.id);
    case "hero": return uniq(whose(f).map((p) => p.hero));
    case "team": return (clips.data.sides[f.file] ?? []).filter(Boolean);
    case "event": return [clips.data.events[f.file]?.name ?? ""].filter(Boolean);
    case "won": return f.team === null ? [] : [clips.sideName(f.file, f.team)];
    case "game": return [f.file];
    case "tag": return clips.saved(f.key)?.tags ?? [];
  }
}
/** A game where there is little room: who played, which game of the series, and the day. */
export const gameTag = (file: string) => [clips.gameName(file), clips.gameDay(file)].filter(Boolean).join(", ");
function labelOf(f: Found, group: Group, value: string) {
  if (group === "kind") return KINDS.find((k) => k.kind === value)?.label ?? value;
  if (group === "player") return clips.nameOf(f.people.find((p) => p.id === value)!);
  return group === "game" ? gameTag(value) : value;
}

const passes = (f: Found, chosen: Chosen, but?: Group) => GROUPS.every(({ id }) => id === but || !chosen[id]?.length || valuesOf(f, id).some((v) => chosen[id]!.includes(v)));
export function says(f: Found, words: string[]) {
  if (!words.length) return true;
  const text = [clips.titleOf(f), f.title, f.note, clips.gameLabel(f.file), ...f.people.flatMap((p) => [p.name, clips.nameOf(p), p.hero]), ...GROUPS.flatMap(({ id }) => valuesOf(f, id).map((v) => labelOf(f, id, v)))].join(" ").toLowerCase();
  return words.every((w) => text.includes(w));
}

export interface Tag {
  value: string;
  label: string;
  count: number;
}
/** A group's tags, with how many of `these` have each. One of the `chosen` stays when none has it, to be unchosen. */
export function listed(id: Group, these: Found[], chosen: string[], all: Found[], values: (f: Found) => string[]): Tag[] {
  const tags = new Map<string, Tag>();
  for (const f of these)
    for (const v of values(f)) {
      const t = tags.get(v);
      if (t) t.count++;
      else tags.set(v, { value: v, label: labelOf(f, id, v), count: 1 });
    }
  for (const v of chosen) if (!tags.has(v)) tags.set(v, { value: v, label: labelFor(all, id, v), count: 0 });
  const order: readonly string[] | null = id === "kind" ? KINDS.map((k) => k.kind) : id === "multikill" ? TIMES : null;
  return [...tags.values()].sort((a, b) => (order ? order.indexOf(a.value) - order.indexOf(b.value) : id === "game" ? 0 : b.count - a.count || a.label.localeCompare(b.label)));
}
/** What a value is called, going by the first that has it. */
export function labelFor(all: Found[], id: Group, value: string) {
  const f = all.find((f) => valuesOf(f, id).includes(value));
  return f ? labelOf(f, id, value) : value;
}
/** The clips with a chosen tag of every group that has one. Each group counts what choosing its tags would show. */
export function filter(list: Found[], chosen: Chosen, words: string) {
  const said = words.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const match = list.filter((f) => says(f, said));
  const groups = GROUPS.map(({ id, name }) => {
    return { id, name, tags: listed(id, match.filter((f) => passes(f, chosen, id)), chosen[id] ?? [], list, (f) => valuesOf(f, id)) };
  });
  return { list: match.filter((f) => passes(f, chosen)), groups };
}
