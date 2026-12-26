import { TEAMS, type Item, type Match, type Player } from "../workspace/match";
import { findMoments } from "./moments";
import { undelta, type GameState } from "./site/game-state";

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

const TOWERS = new Set(["guardian", "walker", "shrine", "patron"]);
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

  const { moments, deaths } = findMoments(s, TEAMS, (slot) => players[slot]!.hero);

  const towers: Match["towers"] = [];
  for (const o of s.objects) if (TOWERS.has(o.kind) && o.team !== undefined) towers.push({ kind: o.kind, team: o.team, x: o.x, y: o.y, gone: o.lives.at(-1)?.[1] ?? null });

  const seconds = Math.max(0, ...players.map((p) => p.souls.length));
  return {
    id: s.match_id, tps: s.tps, first: s.first, last: s.last, start_clock: s.start_clock, pauses: s.pauses, bounds: s.bounds, winner: s.winner, sample: SAMPLE,
    players, items,
    moments,
    own: [],
    towers,
    lead: Array.from({ length: seconds }, (_, t) => players.reduce((n, p) => n + (p.team ? -1 : 1) * (p.souls[t] ?? p.souls.at(-1) ?? 0), 0)),
    deaths: deaths.map((d) => [d.tick, d.slot, d.killer]),
    raw: s,
  };
}
