// Makes mock/match.json for the workspace looks from a match the site has parsed.
//   node scripts/make-mock.mjs [match id] [path to deadlock-scrim-manager]
// The site's own rotation rules find the ganks. Hero and item names and pictures come from deadlock-api.
import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { rolldown } from "rolldown";

const matchId = process.argv[2] ?? "138084688";
const site = resolve(process.argv[3] ?? "../deadlock-scrim-manager");
const out = resolve("mock");
mkdirSync(out, { recursive: true });

const shared = join(site, "packages/shared/src");
const entry = "\0entry";
const bundle = await rolldown({
  input: entry,
  plugins: [{
    name: "entry",
    resolveId: (id) => (id === entry ? id : null),
    load: (id) => (id === entry ? `export * from ${JSON.stringify(join(shared, "rotations.ts"))}; export * from ${JSON.stringify(join(shared, "game-state.ts"))};` : null),
  }],
});
await bundle.write({ file: join(out, "shared.mjs"), format: "esm" });
const { rotations, undelta, clockAt } = await import(pathToFileURL(join(out, "shared.mjs")).href);

const api = async (path) => {
  const r = await fetch(`https://api.deadlock-api.com/v1/assets/${path}`);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
};
const [heroes, shop] = await Promise.all([api("heroes"), api("items/by-type/upgrade")]);
const s = JSON.parse(readFileSync(join(site, `apps/api/.data/blobs/game-states/${matchId}.json`), "utf8"));

const LANES = { 1: "Yellow", 4: "Blue", 6: "Green" };
const SAMPLE = 16; // ticks between positions kept
const heroOf = new Map(heroes.map((h) => [h.id, h]));
const itemOf = new Map(shop.map((i) => [i.id, i]));
const usedItems = {};

const raw = s.players.map((p) => ({ p, x: undelta(p.x), y: undelta(p.y), kills: undelta(p.stats.kills), souls: undelta(p.stats.souls), deaths: undelta(p.stats.deaths), assists: undelta(p.stats.assists) }));
const at = (r, tick) => {
  const i = Math.max(0, Math.min(r.x.length - 1, Math.round((tick - s.first) / s.step) - r.p.from));
  return [r.x[i], r.y[i]];
};
const sec = (tick) => Math.max(0, Math.floor((tick - s.first) / s.tps));
const samples = Math.floor((s.last - s.first) / SAMPLE);

const players = raw.map((r, slot) => {
  const hero = heroOf.get(r.p.hero_id);
  const xs = [], ys = [];
  for (let i = 0; i <= samples; i++) {
    const [x, y] = at(r, s.first + i * SAMPLE);
    xs.push(x); ys.push(y);
  }
  for (const i of r.p.items) {
    const item = itemOf.get(i[2]);
    if (item) usedItems[i[2]] = { name: item.name, slot: item.item_slot_type, tier: item.item_tier, cost: item.cost, image: item.shop_image_webp ?? item.image_webp ?? item.image };
  }
  return {
    slot, team: r.p.team, name: r.p.name, hero: hero?.name ?? "?", portrait: hero?.images.icon_image_small_webp ?? "", icon: hero?.images.minimap_image_webp ?? "",
    xs, ys, dead: r.p.dead, items: r.p.items.filter((i) => usedItems[i[2]]),
    souls: [...r.souls], kills: [...r.kills], deaths: [...r.deaths], assists: [...r.assists],
  };
});

// Deaths, each with whoever's kill count went up nearest to it.
const deaths = raw.flatMap((r, slot) => r.p.dead.map(([tick]) => {
  const t = sec(tick);
  const killer = raw.findIndex((k) => k.p.team !== r.p.team && (k.kills[t + 1] ?? k.kills[t]) > (k.kills[t - 1] ?? 0));
  const [x, y] = at(r, tick);
  return { tick, slot, killer, x, y };
})).sort((a, b) => a.tick - b.tick);

const near = (x, y, tick, range = 3000) => raw.map((r, i) => { const [a, b] = at(r, tick); return [i, Math.hypot(a - x, b - y)]; }).filter((d) => d[1] < range).sort((a, b) => a[1] - b[1]).map((d) => d[0]);
const uniq = (a) => [...new Set(a.filter((i) => i >= 0))];
const hero = (i) => players[i].hero;
const moments = [];

const groups = [];
for (const d of deaths) {
  const g = groups.findLast((g) => d.tick - g.at(-1).tick < 9 * s.tps && Math.hypot(d.x - g.at(-1).x, d.y - g.at(-1).y) < 4500);
  g ? g.push(d) : groups.push([d]);
}
for (const g of groups) {
  const lost = [0, 1].map((t) => g.filter((d) => players[d.slot].team === t).length);
  const from = g[0].tick - 8 * s.tps, to = Math.min(g.at(-1).tick + 4 * s.tps, from + 30 * s.tps);
  const people = uniq([...g.map((d) => d.killer), ...g.map((d) => d.slot), ...near(g[0].x, g[0].y, g[0].tick)]);
  if (g.length >= 3) {
    const up = lost[0] <= lost[1] ? 0 : 1;
    moments.push({ kind: "fight", title: lost[0] === lost[1] ? `Even fight, ${lost[0]} each` : `Fight won ${lost[1 - up]} for ${lost[up]}`, team: lost[0] === lost[1] ? null : up, size: g.length, from, to, people });
  } else for (const d of g.slice(0, 1)) if (d.killer >= 0) moments.push({ kind: "kill", title: `${hero(d.killer)} kills ${hero(d.slot)}`, team: players[d.killer].team, size: 1, from, to, people });
}
for (const r of rotations(s).filter((r) => r.gank)) {
  const from = r.arrived - 6 * s.tps;
  const to = Math.min(Math.max(r.until, r.arrived + 12 * s.tps), from + 30 * s.tps);
  moments.push({ kind: "gank", title: `${hero(r.slot)} ganks ${LANES[r.to] ?? "a"} lane`, note: r.kills.length ? `${r.kills.length} killed` : "nobody killed", ok: r.kills.length > 0, team: r.team, size: 1 + r.kills.length, from, to, people: uniq([r.slot, ...r.kills, ...near(r.x, r.y, r.arrived)]) });
}
const NAMES = { guardian: "Guardian", walker: "Walker", shrine: "Shrine", mid_boss: "Mid boss", patron: "Patron" };
const towers = [];
for (const o of s.objects) {
  if (!NAMES[o.kind]) continue;
  const gone = o.lives.at(-1)?.[1] ?? null;
  if (o.kind !== "mid_boss") towers.push({ kind: o.kind, team: o.team, x: o.x, y: o.y, gone });
  if (gone && gone < s.last - s.tps && o.kind !== "patron")
    moments.push({ kind: "objective", title: o.kind === "mid_boss" ? "Mid boss falls" : `${NAMES[o.kind]} falls${LANES[o.lane] ? `, ${LANES[o.lane]} lane` : ""}`, team: o.team === undefined ? null : 1 - o.team, size: 2, from: gone - 12 * s.tps, to: gone + 4 * s.tps, people: near(o.x, o.y, gone, 5000) });
}
moments.sort((a, b) => a.from - b.from);
moments.forEach((m, i) => (m.id = i));

const lead = players[0].souls.map((_, t) => players.reduce((n, p) => n + (p.team ? -1 : 1) * (p.souls[t] ?? p.souls.at(-1)), 0));
writeFileSync(join(out, "match.json"), JSON.stringify({
  id: s.match_id, tps: s.tps, first: s.first, last: s.last, clock0: clockAt(s, s.first), bounds: s.bounds, winner: s.winner, sample: SAMPLE,
  players, items: usedItems, moments, towers, lead, deaths: deaths.map((d) => [d.tick, d.slot, d.killer]),
}));
copyFileSync(join(site, "apps/site/public/maps/midtown.webp"), join(out, "midtown.webp"));
cpSync(join(site, "apps/site/public/maps/icons"), join(out, "icons"), { recursive: true });
const count = {};
for (const m of moments) count[m.kind] = (count[m.kind] ?? 0) + 1;
console.log(count, moments.filter((m) => m.size >= 4 || m.kind === "gank").slice(0, 8).map((m) => `${m.id} ${m.title} ${((m.to - m.from) / 64).toFixed(0)}s ${m.people.length}p`));
