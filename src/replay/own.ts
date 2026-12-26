import type { Match, Moment } from "../workspace/match";
import { BUFF_NAME, multikillName } from "./moments";
import { laneName } from "./site/lanes";
import { rotations } from "./site/rotations";

// Each player's own moments: every kill, death, multikill, gank and bridge buff of theirs, one by one. The match's
// moments (moments.ts) have each thing that happened once, whoever did it, so one player's kill can be deep inside a
// fight there. These are worked out when a game is opened and aren't saved with it.

/** Seconds shown before a kill or a death, and after it. */
const BEFORE_S = 10;
const AFTER_S = 4;

export function ownMoments(match: Match): Moment[] {
  const { tps, players, raw } = match;
  const hero = (slot: number) => players[slot]!.hero;
  const uniq = (list: number[]) => [...new Set(list.filter((slot) => slot >= 0))];
  /** Everyone who had a part in what was going on then, so their views can be picked too. */
  const around = (tick: number, slots: number[]) =>
    match.moments.filter((m) => m.from <= tick && m.to >= tick && slots.every((s) => m.people.includes(s))).sort((a, b) => a.to - a.from - (b.to - b.from))[0]?.people ?? [];
  const out: Omit<Moment, "id">[] = [];
  const add = (of: number, tick: number, others: number[], m: Pick<Moment, "kind" | "title" | "from" | "to"> & Partial<Moment>) =>
    out.push({ kinds: [m.kind], multikills: [], team: players[of]!.team, size: 1, ...m, of, people: uniq([of, ...others, ...around(tick, uniq([of, ...others]))]) });

  for (const [tick, slot, killer] of match.deaths) {
    const when = { from: tick - BEFORE_S * tps, to: tick + AFTER_S * tps };
    if (killer >= 0) add(killer, tick, [slot], { kind: "kill", title: `${hero(killer)} kills ${hero(slot)}`, ...when });
    add(slot, tick, [killer], { kind: "death", title: killer >= 0 ? `${hero(slot)} dies to ${hero(killer)}` : `${hero(slot)} dies`, team: players[slot]!.team === 0 ? 1 : 0, ...when });
  }

  for (const k of match.moments.flatMap((m) => m.multikills)) {
    const killed = match.deaths.filter(([tick, , killer]) => killer === k.slot && tick >= k.from && tick <= k.to).map(([, slot]) => slot);
    add(k.slot, k.from, killed, { kind: "multikill", title: `${hero(k.slot)} ${multikillName(k.kills)}`, note: `Kills ${killed.map(hero).join(", ")}`, multikills: [k], size: k.kills, from: k.from - BEFORE_S * tps, to: k.to + AFTER_S * tps });
  }

  for (const r of rotations(raw)) {
    if (!r.gank) continue;
    add(r.slot, r.arrived, r.kills, {
      kind: "gank", title: `${hero(r.slot)} ganks ${laneName(r.to) ?? "a lane"}`, note: r.kills.length ? `Kills ${r.kills.map(hero).join(", ")}` : "Nobody killed",
      from: r.arrived - 6 * tps, to: Math.min(Math.max(r.until + 2 * tps, r.arrived + 12 * tps), r.arrived + 30 * tps),
    });
  }

  for (const [, gone, buff, by] of raw.spawners.flatMap((s) => s.drops))
    if (gone !== null && by >= 0) add(by, gone, [], { kind: "buff", title: `${hero(by)} takes the ${BUFF_NAME[buff] ?? "bridge buff"}`, from: gone - 12 * tps, to: gone + AFTER_S * tps });

  return out
    .map((m) => ({ ...m, from: Math.max(match.first, Math.round(m.from)), to: Math.min(match.last, Math.round(m.to)) }))
    .filter((m) => m.to - m.from >= tps)
    .sort((a, b) => a.from - b.from)
    // Below -1, which is one the match doesn't list.
    .map((m, i) => ({ ...m, id: -2 - i }));
}
