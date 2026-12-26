import type { Kind, Moment, Multikill } from "../workspace/match";
import { laneName } from "./site/lanes";
import { GS_SOURCES, undelta, type GameState, type GsTeam } from "./site/game-state";
import { rotations } from "./site/rotations";

// The moments of a match, one for each thing that happened. Deaths close in time and place are one fight, and what
// else went on in it (a multikill, a gank, the rift, a bridge buff, a tower) is said of that fight instead of being
// listed again. Bridge buffs, rifts and objectives with no fight round them are moments of their own.
//
// A moment's people are only those with a part in it: they died, had a kill or an assist, or did or took real damage
// there. Standing nearby is not a part.

/** Seconds between two deaths of one fight, and how far apart they can be. */
const LINK_S = 12;
const LINK_RANGE = 4500;
/** Seconds between two kills of a multikill. */
const MULTI_S = 12;
/** How near each other people in a fight are. */
const FIGHT_RANGE = 3500;
/** Hero damage done, or health lost, that is a part in a fight, as a share of an average player's full health. */
const DEALT = 0.12;
const TAKEN = 0.3;
/** How far from the rift, a bridge buff and an objective a fight can be and still be about it. */
const RIFT_RANGE = 4000;
const BUFF_RANGE = 2800;
const OBJECTIVE_RANGE = 4500;
/** How long before a bridge buff drops its set-up is shown from, and how near its spot counts as setting up. */
const SETUP_S = 12;
const SETUP_RANGE = 2200;

export const BUFF_NAME: Record<string, string> = { gun: "Weapon buff", casting: "Spirit buff", survival: "Survival buff", movement: "Movement buff" };
const OBJECTIVE_NAME: Partial<Record<string, string>> = { guardian: "Guardian", walker: "Walker", shrine: "Shrine", mid_boss: "Mid boss" };
const TIMES = ["", "", "double kill", "triple kill", "quad kill", "penta kill", "team wipe"];
export const multikillName = (n: number) => TIMES[Math.min(n, 6)]!;

export interface Death {
  tick: number;
  slot: number;
  /** -1: nobody's kill. */
  killer: number;
  x: number;
  y: number;
}

export function findMoments(s: GameState, sideNames: readonly [string, string], hero: (slot: number) => string): { moments: Moment[]; deaths: Death[] } {
  const { tps, first } = s;
  const raw = s.players.map((p) => ({ p, x: undelta(p.x), y: undelta(p.y), kills: undelta(p.stats.kills), assists: undelta(p.stats.assists), damage: undelta(p.stats.hero_damage), towers: undelta(p.stats.objective_damage), hp: undelta(p.stats.hp), full: undelta(p.stats.max_hp) }));
  const teamOf = (i: number) => s.players[i]!.team;
  const at = (i: number, tick: number): [number, number] => {
    const r = raw[i]!;
    const k = Math.max(0, Math.min(r.x.length - 1, Math.round((tick - first) / s.step) - r.p.from));
    return [r.x[k] ?? 0, r.y[k] ?? 0];
  };
  const secondOf = (tick: number) => Math.max(0, Math.floor((tick - first) / tps));
  const value = (series: Int32Array, sec: number) => series[Math.max(0, Math.min(series.length - 1, sec))] ?? 0;
  const down = (i: number, tick: number) => s.players[i]!.dead.some(([a, b]) => a <= tick && (b === null || b > tick));
  const apart = (a: readonly [number, number], x: number, y: number) => Math.hypot(a[0] - x, a[1] - y);
  const uniq = (a: number[]) => [...new Set(a.filter((i) => i >= 0))];
  const near = (x: number, y: number, tick: number, range: number) =>
    raw.map((_, i) => [i, apart(at(i, tick), x, y)] as const).filter(([i, d]) => d < range && !down(i, tick)).sort((a, b) => a[1] - b[1]).map((d) => d[0]);

  // ---- deaths, each with its killer. Kill counts are kept by the second and go up within one of the death; each kill
  // is given to one death only, the nearest in time and then in place, so two deaths at once go to the right two.
  const deaths: Death[] = s.players
    .flatMap((p, slot) => p.dead.map(([tick]): Death => { const [x, y] = at(slot, tick); return { tick, slot, killer: -1, x, y }; }))
    .sort((a, b) => a.tick - b.tick);
  const claims: { d: Death; by: number; key: string; cost: number }[] = [];
  raw.forEach((r, by) => {
    for (let sec = 1; sec < r.kills.length; sec++) {
      for (let n = r.kills[sec - 1]!; n < r.kills[sec]!; n++) {
        const tick = first + sec * tps;
        for (const d of deaths) {
          const late = (tick - d.tick) / tps;
          if (late < -1 || late > 2 || teamOf(d.slot) === r.p.team) continue;
          claims.push({ d, by, key: `${by}-${n}`, cost: Math.abs(late - 0.5) + apart(at(by, d.tick), d.x, d.y) / 5000 });
        }
      }
    }
  });
  const used = new Set<string>();
  for (const c of claims.sort((a, b) => a.cost - b.cost)) {
    if (c.d.killer >= 0 || used.has(c.key)) continue;
    used.add(c.key);
    c.d.killer = c.by;
  }

  // ---- who had a part
  interface Part { slot: number; score: number }
  /** Everyone with a part between two ticks, most involved first. `core`: known to be in it; `spots`: where it is. */
  const partIn = (from: number, to: number, list: readonly Death[], core: readonly number[], spots: readonly (readonly [number, number])[]): number[] => {
    const [a, b] = [secondOf(from), secondOf(to)];
    const parts = raw.flatMap((r, slot): Part[] => {
      let dealt = 0;
      let taken = 0;
      let kills = 0;
      let assists = 0;
      for (let sec = a + 1; sec <= b; sec++) {
        const tick = first + sec * tps;
        const helped = value(r.assists, sec) - value(r.assists, sec - 1);
        if (helped > 0 && list.some((d) => teamOf(d.slot) !== r.p.team && Math.abs(tick - d.tick) <= 2 * tps)) assists += helped;
        const hurt = Math.max(0, value(r.damage, sec) - value(r.damage, sec - 1));
        const lost = Math.max(0, value(r.hp, sec - 1) - value(r.hp, sec));
        if (!hurt && !lost) continue;
        const me = at(slot, tick);
        const there = spots.some(([x, y]) => apart(me, x, y) < FIGHT_RANGE) || core.some((c) => c !== slot && apart(me, ...at(c, tick)) < FIGHT_RANGE);
        if (!there) continue;
        dealt += hurt;
        // Troopers and towers hurt too: health lost counts with an enemy in reach.
        if (lost && raw.some((q, i) => q.p.team !== r.p.team && !down(i, tick) && apart(at(i, tick), ...me) < 2500)) taken += lost;
      }
      for (const d of list) if (d.killer === slot) kills++;
      const died = list.some((d) => d.slot === slot);
      const full = raw.reduce((n, q) => n + value(q.full, a), 0) / raw.length || 1;
      const inIt = core.includes(slot) || kills > 0 || assists > 0 || died || dealt >= DEALT * full || taken >= TAKEN * value(r.full, a);
      return inIt ? [{ slot, score: kills * 3 + assists + dealt / full + (died ? 0.5 : 0) }] : [];
    });
    return parts.sort((x, y) => y.score - x.score).map((p) => p.slot);
  };
  /** Where a fight that led to a first death began: back through the seconds its people were hurting someone. */
  const startOf = (tick: number, people: readonly number[]) => {
    const sec = secondOf(tick);
    let from = sec;
    for (let k = sec; k > sec - 14 && from - k <= 3; k--) if (people.some((i) => value(raw[i]!.damage, k) > value(raw[i]!.damage, k - 1))) from = k;
    return Math.min(first + (from - 2) * tps, tick - 6 * tps);
  };

  // ---- fights: deaths near each other in time, and in place or by the same killer
  interface Fight { list: Death[]; from: number; to: number; people: number[]; kinds: Set<Kind>; notes: string[]; rift?: Rift; lane?: number; ganker?: number; buff?: string }
  let groups: Death[][] = [];
  for (const d of deaths) {
    const linked = groups.filter((g) => g.some((o) => d.tick - o.tick < LINK_S * tps && (Math.hypot(d.x - o.x, d.y - o.y) < LINK_RANGE || (d.killer >= 0 && d.killer === o.killer))));
    groups = groups.filter((g) => !linked.includes(g));
    groups.push([...linked.flat(), d].sort((a, b) => a.tick - b.tick));
  }

  // ---- the rift: it is announced, then stands open until a side has cashed it in, which pays that whole side at once
  interface Rift { x: number; y: number; from: number; open: number; to: number; taker: GsTeam | null }
  const rifts: Rift[] = [];
  const KILL = GS_SOURCES.indexOf("kill");
  const riftObjects = s.objects.filter((o) => o.kind === "rift");
  for (const o of riftObjects) {
    if (!o.sub?.includes("cashin")) continue;
    for (const [open, gone] of o.lives) {
      const call = riftObjects.flatMap((q) => (q !== o && Math.hypot(q.x - o.x, q.y - o.y) < 500 ? q.lives : [])).find(([, b]) => b !== null && Math.abs(b - open) < 3 * tps);
      const end = gone ?? s.last;
      // The most a side was paid at once, the same to two of them or more: a tower can fall and pay the other side in
      // the same seconds, but less. Souls for a kill are shared out too, and are no part of it.
      const paid = [0, 1].map((team) => {
        const by = new Map<number, Set<number>>();
        s.players.forEach((p, i) => {
          if (p.team === team) for (const [t, n, source] of p.gains) if (n >= 150 && source !== KILL && t >= end - 6 * tps && t <= end - 2 * tps) for (const k of [n, n + 1]) by.set(k, (by.get(k) ?? new Set()).add(i));
        });
        return Math.max(0, ...[...by].map(([n, v]) => (v.size > 1 ? v.size * n : 0)));
      });
      const taker = gone === null || paid[0] === paid[1] ? null : paid[0]! > paid[1]! ? 0 : 1;
      rifts.push({ x: o.x, y: o.y, from: call?.[0] ?? open, open, to: taker === null ? end : end - 3 * tps, taker });
    }
  }
  const riftOf = (list: readonly Death[]) => rifts.find((r) => list.some((d) => d.tick >= r.from && d.tick <= r.to + 12 * tps && Math.hypot(d.x - r.x, d.y - r.y) < RIFT_RANGE));
  // The fights of one rift are one, unless it went quiet in between.
  for (const r of rifts) {
    const mine = groups.filter((g) => riftOf(g) === r).sort((a, b) => a[0]!.tick - b[0]!.tick);
    for (let i = 1; i < mine.length; i++) {
      const [a, b] = [mine[i - 1]!, mine[i]!];
      if (b[0]!.tick - a.at(-1)!.tick > 20 * tps) continue;
      groups = groups.filter((g) => g !== a && g !== b);
      groups.push((mine[i] = [...a, ...b].sort((x, y) => x.tick - y.tick)));
    }
  }
  const fights = groups.map((list): Fight => {
    const core = uniq(list.flatMap((d) => [d.killer, d.slot]));
    const from = startOf(list[0]!.tick, core);
    const to = list.at(-1)!.tick + 4 * tps;
    const people = partIn(from, to, list, core, list.map((d) => [d.x, d.y] as const));
    return { list, from, to, people, kinds: new Set(), notes: [], rift: riftOf(list) };
  });
  const moments: Omit<Moment, "id">[] = [];
  const alone = (m: Omit<Moment, "id" | "kinds" | "multikills">) => moments.push({ ...m, kinds: [m.kind], multikills: [] });
  /** The fight something was part of: going on at the time, and near the spot. */
  const fightAt = (from: number, to: number, x: number, y: number, range: number) =>
    fights.find((f) => f.from <= to && f.to >= from && f.list.some((d) => Math.hypot(d.x - x, d.y - y) < range));
  const widen = (f: Fight, from: number, to: number) => {
    f.from = Math.min(f.from, from);
    f.to = Math.max(f.to, to);
  };

  for (const r of rifts) {
    const mine = fights.filter((f) => f.rift === r);
    const won = r.taker === null ? null : `${sideNames[r.taker]} takes the rift`;
    for (const f of mine) f.kinds.add("rift");
    const last = mine.find((f) => f.from <= r.to + 4 * tps && f.to >= r.to - 15 * tps);
    if (last) {
      widen(last, last.from, Math.min(r.to + 4 * tps, last.to + 15 * tps));
      if (won) last.notes.push(won);
      continue;
    }
    // Taken without a death: a fight all the same if both sides had a part in the last of it.
    const from = Math.max(r.open - 5 * tps, r.to - 25 * tps);
    const people = partIn(from, r.to, [], [], [[r.x, r.y]]);
    const fought = ([0, 1] as const).every((team) => people.some((i) => teamOf(i) === team));
    const there = near(r.x, r.y, r.to, 2500);
    alone({ kind: "rift", title: fought ? "Rift fight, nobody killed" : r.taker === null ? "Rift, no fight" : `${sideNames[r.taker]} takes the rift, no fight`, note: fought ? (won ?? undefined) : undefined, team: r.taker, size: 2, from, to: r.to + 4 * tps, people: fought ? people : there.length ? there : near(r.x, r.y, r.to, Infinity).slice(0, 1) });
  }

  // ---- ganks, from the site's rules for them. Teammates arriving in a lane together are one.
  const lane = (n: number | undefined) => laneName(n);
  const quiet: { r: ReturnType<typeof rotations>[number]; with: number[] }[] = [];
  for (const r of rotations(s)) {
    if (!r.gank) continue;
    const end = Math.min(r.until + 2 * tps, r.arrived + 30 * tps);
    const f = fights.find((f) => f.people.includes(r.slot) && f.list.some((d) => d.tick >= r.arrived && d.tick <= end && (r.kills.includes(d.slot) || d.slot === r.slot || d.killer === r.slot)));
    if (f) {
      f.kinds.add("gank");
      f.lane ??= r.to;
      f.ganker ??= r.slot;
      continue;
    }
    const same = quiet.find((q) => q.r.team === r.team && q.r.to === r.to && r.arrived - q.r.arrived < 15 * tps);
    if (same) same.with.push(r.slot);
    else quiet.push({ r, with: [r.slot] });
  }
  for (const { r, with: who } of quiet) {
    const [from, to] = [r.arrived - 6 * tps, Math.min(Math.max(r.until, r.arrived + 12 * tps), r.arrived + 24 * tps)];
    alone({ kind: "gank", title: `${hero(r.slot)} ganks ${lane(r.to) ?? "a lane"}`, note: "nobody killed", team: r.team, size: 1, from, to, people: uniq([...who, ...partIn(from, to, [], who, [[r.x, r.y]])]) });
  }

  // ---- bridge buffs: always there, fight or not, from the set-up before they drop
  const taken = s.spawners.flatMap((sp) => sp.drops.flatMap(([dropped, gone, buff, by]) => (gone === null ? [] : [{ x: sp.x, y: sp.y, dropped, gone, name: BUFF_NAME[buff] ?? "bridge buff", by }]))).sort((a, b) => a.gone - b.gone);
  const pairs: (typeof taken)[] = [];
  for (const b of taken) {
    const with_ = pairs.find((p) => p.length < 2 && p[0]!.x !== b.x && b.gone - p[0]!.gone <= 15 * tps && Math.abs(b.dropped - p[0]!.dropped) <= 2 * tps);
    if (with_) with_.push(b);
    else pairs.push([b]);
  }
  for (const p of pairs) {
    const end = p.at(-1)!.gone;
    // One that lay there a while is shown from just before it was taken.
    const from = Math.max(p[0]!.dropped - SETUP_S * tps, p[0]!.gone - 20 * tps);
    const sayOne = (b: (typeof p)[number]) => (b.by < 0 ? `${b.name} taken` : `${hero(b.by)} takes the ${b.name}`);
    const say = p.map(sayOne).join(", ");
    const setUp = uniq(p.flatMap((b) => [b.by, ...[b.dropped - 5 * tps, b.dropped, b.gone].flatMap((t) => (t >= from ? near(b.x, b.y, t, SETUP_RANGE) : []))]));
    const fight = p.map((b) => fightAt(b.dropped - 10 * tps, b.gone + 10 * tps, b.x, b.y, BUFF_RANGE)).find(Boolean);
    if (fight) {
      fight.kinds.add("buff");
      fight.buff = say;
      widen(fight, Math.max(from, fight.from - 25 * tps), end + 3 * tps);
      fight.people = uniq([...fight.people, ...p.map((b) => b.by)]);
      continue;
    }
    const sides = uniq(p.map((b) => b.by)).map(teamOf);
    // With a taker unknown it can't be said whose they were.
    const known = p.every((b) => b.by >= 0);
    const one = known && new Set(sides).size === 1 ? sides[0]! : null;
    alone({ kind: "buff", title: p.length === 1 ? sayOne(p[0]!) : one !== null ? `${sideNames[one]} takes both bridge buffs` : known ? "Bridge buffs, one each" : "Bridge buffs taken", note: p.length === 1 ? undefined : say, team: one, size: 1, from, to: end + 4 * tps, people: setUp });
  }

  // ---- objectives
  for (const o of s.objects) {
    const name = OBJECTIVE_NAME[o.kind];
    if (!name) continue;
    for (const [, gone] of o.lives) {
      if (gone === null || gone >= s.last - tps) continue;
      const taker = o.team === undefined ? null : o.team === 0 ? 1 : 0;
      const what = o.kind === "mid_boss" ? "Mid boss falls" : `${name} falls${lane(o.lane) ? `, ${lane(o.lane)}` : ""}`;
      const fight = fightAt(gone - 10 * tps, gone + 6 * tps, o.x, o.y, OBJECTIVE_RANGE);
      if (fight) {
        fight.kinds.add("objective");
        fight.notes.push(what);
        widen(fight, fight.from, gone + 3 * tps);
        continue;
      }
      const [a, b] = [secondOf(gone - 15 * tps), secondOf(gone + tps)];
      const hit = raw.flatMap((r, i) => { const n = value(r.towers, b) - value(r.towers, a); return n > 0 && (taker === null || r.p.team === taker) && apart(at(i, gone), o.x, o.y) < OBJECTIVE_RANGE ? [{ i, n }] : []; }).sort((x, y) => y.n - x.n).map((x) => x.i);
      const people = hit.length ? hit : o.kind === "mid_boss" ? near(o.x, o.y, gone, 2500) : [];
      // Troopers can take one with nobody about: then whoever was closest.
      alone({ kind: "objective", title: what, team: taker, size: o.kind === "mid_boss" ? 3 : 2, from: gone - 12 * tps, to: gone + 4 * tps, people: people.length ? people : near(o.x, o.y, gone, Infinity).slice(0, 1) });
    }
  }

  // ---- each fight named by what matters most in it
  for (const f of fights) {
    const multikills: Multikill[] = [];
    for (const slot of uniq(f.list.map((d) => d.killer))) {
      let run: number[] = [];
      const end = () => { if (run.length > 1) multikills.push({ slot, kills: run.length, from: run[0]!, to: run.at(-1)! }); };
      for (const d of f.list) {
        if (d.killer !== slot) continue;
        if (run.length && d.tick - run.at(-1)! > MULTI_S * tps) { end(); run = []; }
        run.push(d.tick);
      }
      end();
    }
    multikills.sort((a, b) => b.kills - a.kills || a.from - b.from);
    if (multikills.length) f.kinds.add("multikill");
    const king = f.list.filter((d) => teamOf(d.slot) === 1).length;
    const mother = f.list.length - king;
    const single = f.list.length === 1 ? f.list[0]! : null;
    if (!single) f.kinds.add("fight");
    const order: Exclude<Kind, "death" | "map" | "opening" | "ending">[] = ["rift", "multikill", "gank", "buff", "fight", "objective", "kill"];
    if (!f.kinds.size || (single && !f.kinds.has("rift") && !f.kinds.has("gank"))) f.kinds.add("kill");
    const kinds = order.filter((k) => f.kinds.has(k));
    const kind = kinds[0]!;
    const count = `${Math.max(king, mother)} for ${Math.min(king, mother)}`;
    const result = single ? (single.killer < 0 ? `${hero(single.slot)} dies` : `${hero(single.killer)} kills ${hero(single.slot)}`) : king === mother ? `even, ${king} each` : `won ${count}`;
    const best = multikills[0];
    const fight = single ? result : `Fight ${result}`;
    const many = multikills.map((m) => `${hero(m.slot)} ${multikillName(m.kills)}`);
    const title = { rift: single ? `Rift fight, ${result}` : `Rift fight ${result}`, multikill: many[0] ?? "", gank: `${f.ganker === undefined ? "" : hero(f.ganker)} ganks ${lane(f.lane) ?? "a lane"}`, buff: single ? `Bridge fight, ${result}` : `Bridge fight ${result}`, fight, objective: fight, kill: result }[kind];
    const notes = [kind === "multikill" || kind === "gank" ? fight : "", ...(kind === "multikill" ? many.slice(1) : many), f.buff ?? "", ...f.notes].filter(Boolean);
    const team = king === mother ? (kind === "multikill" ? teamOf(best!.slot) : null) : king > mother ? 0 : 1;
    // The player a multikill or a gank is named after comes first, so it opens on their view.
    const lead = kind === "gank" ? f.ganker! : (best?.slot ?? -1);
    moments.push({ kind, kinds, title, note: notes.join(", ") || undefined, team, size: f.list.length + (best ? best.kills : 0) + (f.kinds.has("rift") ? 1 : 0), from: f.from, to: f.to, people: uniq([lead, ...f.people]), multikills });
  }

  return {
    deaths,
    // A replay can start or stop in the middle of one.
    moments: moments
      .map((m) => ({ ...m, from: Math.max(s.first, Math.round(m.from)), to: Math.min(s.last, Math.round(m.to)) }))
      .filter((m) => m.to - m.from >= tps && m.people.length)
      .sort((a, b) => a.from - b.from)
      .map((m, id) => ({ ...m, id })),
  };
}

