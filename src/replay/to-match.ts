import type { Item, Match, Moment, Player } from "../workspace/match";
import { undelta, type GameState } from "./site/game-state";
import { rotations } from "./site/rotations";

// Turns the parser's timeline of a match into what the workspace shows, its list of moments included.

/** What is used of deadlock-api's heroes and items. */
export interface HeroAsset {
  id: number;
  name: string;
  images: { icon_image_small_webp?: string | null; minimap_image_webp?: string | null };
}
export interface ItemAsset {
  id: number;
  name: string;
  item_slot_type: Item["slot"];
  item_tier: number;
  cost: number | null;
  image?: string | null;
  image_webp?: string | null;
  shop_image_webp?: string | null;
}
export interface Assets {
  heroes: HeroAsset[];
  items: ItemAsset[];
}

const LANES: Record<number, string> = { 1: "Yellow", 4: "Blue", 6: "Green" };
const NAMES: Partial<Record<string, string>> = { guardian: "Guardian", walker: "Walker", shrine: "Shrine", mid_boss: "Mid boss", patron: "Patron" };
/** Ticks between positions kept. */
const SAMPLE = 16;

export function toMatch(s: GameState, assets: Assets): Match {
  const heroOf = new Map(assets.heroes.map((h) => [h.id, h]));
  const itemOf = new Map(assets.items.map((i) => [i.id, i]));
  const items: Match["items"] = {};

  const raw = s.players.map((p) => ({ p, x: undelta(p.x), y: undelta(p.y), souls: undelta(p.stats.souls), kills: undelta(p.stats.kills), deaths: undelta(p.stats.deaths), assists: undelta(p.stats.assists) }));
  type Raw = (typeof raw)[number];
  const at = (r: Raw, tick: number): [number, number] => {
    const i = Math.max(0, Math.min(r.x.length - 1, Math.round((tick - s.first) / s.step) - r.p.from));
    return [r.x[i] ?? 0, r.y[i] ?? 0];
  };
  const sec = (tick: number) => Math.max(0, Math.floor((tick - s.first) / s.tps));
  const samples = Math.floor((s.last - s.first) / SAMPLE);

  const players = raw.map((r, slot): Player => {
    const hero = heroOf.get(r.p.hero_id);
    const xs: number[] = [], ys: number[] = [];
    for (let i = 0; i <= samples; i++) {
      const [x, y] = at(r, s.first + i * SAMPLE);
      xs.push(x);
      ys.push(y);
    }
    for (const [, , id] of r.p.items) {
      const item = itemOf.get(id);
      if (item) items[id] = { name: item.name, slot: item.item_slot_type, tier: item.item_tier, cost: item.cost ?? 0, image: item.shop_image_webp ?? item.image_webp ?? item.image ?? "" };
    }
    return {
      slot, team: r.p.team, name: r.p.name, hero: hero?.name ?? "Unknown hero", portrait: hero?.images.icon_image_small_webp ?? "", icon: hero?.images.minimap_image_webp ?? "",
      xs, ys, dead: r.p.dead, items: r.p.items.filter((i) => items[i[2]]),
      souls: [...r.souls], kills: [...r.kills], deaths: [...r.deaths], assists: [...r.assists],
    };
  });

  // Deaths, each with whoever's kill count went up around then: the nearest, when several did.
  const deaths = raw.flatMap((r, slot) => r.p.dead.map(([tick]) => {
    const t = sec(tick);
    const [x, y] = at(r, tick);
    const away = (k: number) => { const [a, b] = at(raw[k]!, tick); return Math.hypot(a - x, b - y); };
    const killers = raw.flatMap((k, i) => (k.p.team !== r.p.team && (k.kills[t + 1] ?? k.kills[t] ?? 0) > (k.kills[t - 1] ?? 0) ? [i] : []));
    return { tick, slot, killer: killers.sort((a, b) => away(a) - away(b))[0] ?? -1, x, y };
  })).sort((a, b) => a.tick - b.tick);

  /** Players around a spot, nearest first. */
  const near = (x: number, y: number, tick: number, range = 3000) =>
    raw.map((r, i) => { const [a, b] = at(r, tick); return [i, Math.hypot(a - x, b - y)] as const; }).filter((d) => d[1] < range).sort((a, b) => a[1] - b[1]).map((d) => d[0]);
  const uniq = (a: number[]) => [...new Set(a.filter((i) => i >= 0))];
  const hero = (i: number) => players[i]!.hero;
  const moments: Omit<Moment, "id">[] = [];

  const groups: (typeof deaths)[] = [];
  for (const d of deaths) {
    const g = groups.findLast((g) => { const last = g.at(-1)!; return d.tick - last.tick < 9 * s.tps && Math.hypot(d.x - last.x, d.y - last.y) < 4500; });
    if (g) g.push(d);
    else groups.push([d]);
  }
  for (const g of groups) {
    const d = g[0]!;
    const from = d.tick - 8 * s.tps, to = Math.min(g.at(-1)!.tick + 4 * s.tps, from + 30 * s.tps);
    const people = uniq([...g.map((d) => d.killer), ...g.map((d) => d.slot), ...near(d.x, d.y, d.tick)]);
    if (g.length >= 3) {
      const amber = g.filter((d) => players[d.slot]!.team === 0).length, sapphire = g.length - amber;
      const even = amber === sapphire;
      moments.push({ kind: "fight", title: even ? `Even fight, ${amber} each` : `Fight won ${Math.max(amber, sapphire)} for ${Math.min(amber, sapphire)}`, team: even ? null : amber < sapphire ? 0 : 1, size: g.length, from, to, people });
    } else if (d.killer >= 0) moments.push({ kind: "kill", title: `${hero(d.killer)} kills ${hero(d.slot)}`, team: players[d.killer]!.team, size: 1, from, to, people });
  }

  for (const r of rotations(s)) {
    if (!r.gank) continue;
    const from = r.arrived - 6 * s.tps;
    const to = Math.min(Math.max(r.until, r.arrived + 12 * s.tps), from + 30 * s.tps);
    moments.push({ kind: "gank", title: `${hero(r.slot)} ganks ${LANES[r.to] ?? "a"} lane`, note: r.kills.length ? `${r.kills.length} killed` : "nobody killed", ok: r.kills.length > 0, team: r.team, size: 1 + r.kills.length, from, to, people: uniq([r.slot, ...r.kills, ...near(r.x, r.y, r.arrived)]) });
  }

  const towers: Match["towers"] = [];
  for (const o of s.objects) {
    const name = NAMES[o.kind];
    if (!name) continue;
    const gone = o.lives.at(-1)?.[1] ?? null;
    if (o.kind !== "mid_boss" && o.team !== undefined) towers.push({ kind: o.kind, team: o.team, x: o.x, y: o.y, gone });
    if (!gone || gone >= s.last - s.tps || o.kind === "patron") continue;
    // Troopers can take one with nobody about: then whoever was closest.
    const around = near(o.x, o.y, gone, 5000);
    const lane = o.lane === undefined ? undefined : LANES[o.lane];
    moments.push({ kind: "objective", title: o.kind === "mid_boss" ? "Mid boss falls" : `${name} falls${lane ? `, ${lane} lane` : ""}`, team: o.team === undefined ? null : o.team === 0 ? 1 : 0, size: 2, from: gone - 12 * s.tps, to: gone + 4 * s.tps, people: around.length ? around : near(o.x, o.y, gone, Infinity).slice(0, 1) });
  }

  const seconds = Math.max(0, ...players.map((p) => p.souls.length));
  return {
    id: s.match_id, tps: s.tps, first: s.first, last: s.last, start_clock: s.start_clock, pauses: s.pauses, bounds: s.bounds, winner: s.winner, sample: SAMPLE,
    players, items,
    // A replay can start or stop in the middle of one.
    moments: moments.map((m) => ({ ...m, from: Math.max(s.first, m.from), to: Math.min(s.last, m.to) })).filter((m) => m.to - m.from >= s.tps && m.people.length).sort((a, b) => a.from - b.from).map((m, id) => ({ ...m, id })),
    towers,
    lead: Array.from({ length: seconds }, (_, t) => players.reduce((n, p) => n + (p.team ? -1 : 1) * (p.souls[t] ?? p.souls.at(-1) ?? 0), 0)),
    deaths: deaths.map((d) => [d.tick, d.slot, d.killer]),
  };
}
