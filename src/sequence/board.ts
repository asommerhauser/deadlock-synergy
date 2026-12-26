import { LANES, GS_POST, airLength, buffTotal, clockAt, mapStats, seerFull, tickAtClock, airRun, farmTakes, playerFarm, playerSeer, seerRun, seerText, undelta, type AirAt, type AirNorms, type BuffCount, type GsStat } from "@dsm/shared";
import { errorText, library } from "../app/library";
import { clips, type Slide } from "../clips/store";
import { airNorms } from "../map/norms";
import { BUFFS } from "../map/site/app/map/icons";
import { compact, formatMetric } from "../map/site/app/stats/format";
import { clock, fellAt, itemsAt, TEAMS, type Match, type Player } from "../workspace/match";
import { COLOUR, contain, crest, cut, face, LIT, overlay, picture, raise, shade, size, slab } from "../workspace/overlay";

// The scoreboard at the end of a game, as a scene of a sequence: a table for each team, one over the
// other in the same columns, in the teams' names and logos. Its other page has the two teams' stats, as the site's
// page of a game does (stats/TeamStats.tsx there). Drawn on a canvas, as the rest of the video is.

interface Line {
  p: Player;
  account: number;
  lane: number;
  stat: Record<GsStat, number>;
  air: AirAt | null;
  /** Their part of the side's SEER. */
  seer: number | null;
  items: number[];
}
type Pair = readonly [number | null, number | null];
/** A stat of both sides. */
interface Row {
  label: string;
  values: Pair;
  text: (v: number) => string;
  /** `split`: a total the sides share out. `each`: a rate out of a whole. */
  bar?: "split" | "each";
  /** The lower number is the better one. */
  low?: boolean;
  buffs?: readonly [BuffCount, BuffCount];
}
interface Teams {
  main: Row[];
  objectives: Row[];
  rest: Row[];
}
export interface Board {
  file: string;
  /** On the page of the teams' stats. */
  teams: Teams | null;
  match: Match;
  /** Each side's players: by lane, and the richest first in it. */
  lines: readonly [Line[], Line[]];
  /** On the match clock, as it ended. */
  time: string;
  /** Without the site's numbers AIR has no column. */
  air: boolean;
  /** What was drawn last, and what the names and pictures were then. */
  still: HTMLCanvasElement | null;
  key: string;
}

/** The longest the site is waited for, in ms. */
const SITE_MS = 6000;
const orAfter = <T>(ask: Promise<T>, otherwise: T) =>
  Promise.race([ask.catch(() => otherwise), new Promise<T>((resolve) => setTimeout(resolve, SITE_MS, otherwise))]);

/** What the two sides did, from the same sums as the site's. A stat the replay doesn't have is left out. */
function teamsOf(match: Match): Teams {
  const { raw } = match;
  const end = fellAt(match) ?? raw.last;
  const { farm } = mapStats(raw);
  const pair = (of: (side: 0 | 1) => number | null): Pair => [of(0), of(1)];
  const add = (of: (p: (typeof raw.players)[number]) => number | null | undefined) => pair((side) => {
    const have = raw.players.filter((p) => p.team === side).map(of).filter((v) => v != null);
    return have.length ? have.reduce((n, v) => n + v, 0) : null;
  });
  const stat = (key: GsStat) => add((p) => undelta(p.stats[key]).at(-1));
  const objects = (kinds: string[]) => raw.objects.filter((o) => kinds.includes(o.kind));
  // What one side lost is what the other took.
  const taken = (...kinds: string[]) => pair((side) => objects(kinds).filter((o) => o.team === 1 - side && o.lives.some(([, gone]) => gone !== null)).length);
  const bosses = pair((side) => objects(["mid_boss"]).flatMap((o) => o.lives).filter(([, gone, by]) => gone !== null && raw.players[by]?.team === side).length);
  const ten = tickAtClock(raw, 600);
  const early = (clockAt(raw, end) ?? 0) >= 600 ? add((p) => undelta(p.stats.souls)[Math.floor((ten - raw.first) / raw.tps)]) : null;
  const down = add((p) => p.dead.reduce((n, [from, to]) => (from < end ? n + (clockAt(raw, Math.min(end, to ?? end)) ?? 0) - (clockAt(raw, from) ?? 0) : n), 0));
  const neutral = GS_POST.indexOf("neutral_kills");
  const whole = (v: number) => Math.round(v).toLocaleString("en-US");
  const row = (label: string, values: Pair | null | undefined, text: Row["text"] = compact, more: Partial<Row> = {}): Row[] => (!values || (values[0] === null && values[1] === null) ? [] : [{ label, values, text, ...more }]);
  return {
    main: [
      ...row("Souls", stat("souls"), compact, { bar: "split" }),
      ...row("SEER", farm && pair((side) => seerFull(farm.seer, side).ratio), seerText, { bar: "each" }),
      ...row("Lane priority", farm?.priority.share, (v) => `${Math.round(v * 100)}%`, { bar: "split" }),
      ...row("Hero damage", stat("hero_damage"), compact, { bar: "split" }),
    ],
    objectives: [
      // The lanes' and the base's together, as the site counts them.
      ...row("Guardians", taken("guardian", "base_guardian"), whole),
      ...row("Walkers", taken("walker"), whole),
      ...row("Shrines", taken("shrine"), whole),
      ...row("Mid boss", bosses, whole),
      ...row("Bridge buffs", farm?.buffs && [buffTotal(farm.buffs[0]), buffTotal(farm.buffs[1])], whole, { buffs: farm?.buffs }),
      ...row("Objective damage", stat("objective_damage")),
    ],
    rest: [
      ...row("Healing", stat("healing")),
      ...row("Last hits", stat("last_hits"), whole),
      ...row("Neutrals", add((p) => p.post?.at(-1)?.[neutral]), whole),
      ...row("Denies", stat("denies"), whole),
      ...row("Souls at 10:00", early),
      ...row("Time dead", down, (v) => `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, "0")}`, { low: true }),
    ],
  };
}

/** Works out a game's scoreboard. The game has to be read already. */
export async function openBoard(file: string, page: Slide["page"]): Promise<Board> {
  const { match } = await library.game(file);
  const { raw } = match;
  const length = airLength(raw);
  const [norms] = await Promise.all([
    // The teams' page has no AIR on it.
    !page && match.id !== null && length !== null ? orAfter<AirNorms | null>(airNorms(match.id, length), null) : null,
    // The site's names for the players and the teams.
    orAfter(library.named(file), undefined),
  ]);
  const end = raw.last;
  const air = norms ? airRun(raw, norms).at(end) : null;
  const takes = raw.troopers ? farmTakes(raw) : null;
  const seers = takes ? playerSeer(raw, seerRun(raw, takes), playerFarm(raw, takes, -Infinity, end), -Infinity, end) : [];
  const all = match.players.map((p): Line => {
    const of = raw.players[p.slot]!;
    const stat = Object.fromEntries(Object.entries(of.stats).map(([k, v]) => [k, undelta(v).at(-1) ?? 0])) as Record<GsStat, number>;
    return { p, account: of.account_id, lane: of.lane, stat, air: air?.[p.slot] ?? null, seer: seers[p.slot]?.total ?? null, items: itemsAt(p, end) };
  });
  const lane = (l: Line) => LANES.findIndex((x) => x.id === l.lane);
  const of = (side: 0 | 1) => all.filter((l) => l.p.team === side).sort((a, b) => lane(a) - lane(b) || b.stat.souls - a.stat.souls || a.p.slot - b.p.slot);
  return {
    file, match, teams: page ? teamsOf(match) : null, air: air !== null, time: clock(match, fellAt(match) ?? match.last), still: null, key: "",
    lines: [of(0), of(1)],
  };
}
/** The same, or why there is none. */
export const tryBoard = (file: string, page: Slide["page"]): Promise<Board | string> => openBoard(file, page).catch(errorText);

// The columns. Of the site's own ratings only AIR and SEER, the rest is what the game itself counts.

interface Column {
  label: string;
  wide: number;
  value: (l: Line) => number | null;
  text: (l: Line) => string;
  /** What a side's players add up to. */
  sum: (lines: Line[]) => string;
}
const seerSaid = (v: number | null) => (v !== null && v < 0 ? `−${seerText(-v)}` : seerText(v));
const added = (lines: Line[], key: GsStat) => lines.reduce((n, l) => n + l.stat[key], 0);
const total = (label: string, wide: number, key: GsStat, text: (v: number) => string = compact): Column => ({ label, wide, value: (l) => l.stat[key], text: (l) => text(l.stat[key]), sum: (lines) => text(added(lines, key)) });
const columnsOf = (air: boolean, seer: boolean): Column[] => [
  {
    label: "K / D / A", wide: 150,
    value: (l) => (l.stat.kills + l.stat.assists) / Math.max(1, l.stat.deaths),
    text: (l) => `${l.stat.kills} / ${l.stat.deaths} / ${l.stat.assists}`,
    sum: (lines) => `${added(lines, "kills")} / ${added(lines, "deaths")} / ${added(lines, "assists")}`,
  },
  total("Souls", 105, "souls"),
  ...(seer ? [{ label: "SEER", wide: 95, value: (l: Line) => l.seer, text: (l: Line) => seerSaid(l.seer), sum: (lines: Line[]) => seerSaid(lines.reduce((n, l) => n + (l.seer ?? 0), 0)) }] : []),
  // A rating of one player: a side has none.
  ...(air ? [{ label: "AIR", wide: 90, value: (l: Line) => l.air?.air ?? null, text: (l: Line) => formatMetric("air", l.air?.air ?? null), sum: () => "" }] : []),
  total("Hero dmg", 120, "hero_damage"),
  total("Obj dmg", 115, "objective_damage"),
  total("Healing", 110, "healing"),
  total("Last hits", 110, "last_hits", String),
  total("Denies", 95, "denies", String),
];

// Places on a 1920 x 1080 picture.

const W = 1920, H = 1080;
const EDGE = 44;
const HEAD = { y: 36, h: 150 };
/** Each team's table: its name and the columns', its players, and what they add up to. */
const TABLE = { y: 204, head: 40, rows: 336, sum: 38, gap: 18 };
/** What the columns have of the width. The player and their items have the rest. */
const NUMBERS = 990;
/** Where a player's name and their items start, from the left edge. */
const NAME = 80, ITEMS = 372;
const FACE = 48;
const ITEM = 34;
const DIM = "#9ba1ac";

type Ctx = CanvasRenderingContext2D;

/** The ground, the teams and how it ended: the same on both pages, so only what is under it changes as one fades into the other. */
function paintHead(ctx: Ctx, { match, lines, file, time }: Board, font: string) {
  const sides = clips.sidesOf(file), logos = clips.logosOf(file).map(picture);

  ctx.fillStyle = "#0c0d10";
  ctx.fillRect(0, 0, W, H);
  // Each side's colour comes in from its own edge, with its logo large and faint in it.
  for (const side of [0, 1] as const) {
    const x = side ? W : 0;
    const glow = ctx.createRadialGradient(x, 0, 0, x, 0, 1050);
    glow.addColorStop(0, `${COLOUR[side]}66`);
    glow.addColorStop(1, `${COLOUR[side]}00`);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    const logo = logos[side];
    if (!logo) continue;
    ctx.globalAlpha = 0.05;
    contain(ctx, logo, side ? W - 820 : 60, 270, 760, 760);
    ctx.globalAlpha = 1;
  }

  // The teams
  for (const side of [0, 1] as const) {
    const { y, h } = HEAD;
    const out = side ? W - EDGE : EDGE, to = side ? -1 : 1;
    const logo = logos[side];
    if (logo) crest(ctx, logo, side ? out - 132 : out, y + 6, 132);
    const x = out + to * (logo ? 158 : 0);
    const room = 620 - (logo ? 158 : 0);
    ctx.save();
    raise(ctx, 8);
    ctx.textAlign = side ? "right" : "left";
    ctx.fillStyle = "#fff";
    const name = sides[side].toUpperCase();
    size(ctx, font, 700, [name], room, 68, 34);
    ctx.fillText(cut(ctx, name, room), x, y + h / 2 - 16);
    // The side they played, when that isn't already their name, and that they won.
    ctx.font = `600 25px ${font}`;
    const under = [...(sides[side] === TEAMS[side] ? [] : [TEAMS[side].toUpperCase()])];
    let at = x;
    for (const word of under) {
      ctx.fillStyle = LIT[side];
      ctx.fillText(word, at, y + h / 2 + 38);
      at += to * (ctx.measureText(word).width + 18);
    }
    ctx.restore();
    if (match.winner === side) {
      ctx.font = `700 22px ${font}`;
      const wide = ctx.measureText("WINNER").width + 36;
      const left = side ? at - wide : at;
      slab(ctx, side, left, y + h / 2 + 20, wide, 34, 9);
      ctx.fillStyle = shade(ctx, 0, y + h / 2 + 20, 0, y + h / 2 + 54, [0, LIT[side]], [1, COLOUR[side]]);
      ctx.fill();
      ctx.fillStyle = "#120e08";
      ctx.textAlign = "center";
      ctx.fillText("WINNER", left + wide / 2, y + h / 2 + 38);
    }
  }
  // Between them the tournament, the kills and how long it took.
  const event = clips.eventOf(file);
  const mid = W / 2;
  ctx.textAlign = "center";
  if (event) {
    const said = [event.name, event.stage].filter(Boolean).join(", ").toUpperCase();
    const logo = picture(clips.eventLogo(file));
    const wide = logo ? Math.min(90, (logo.naturalWidth / logo.naturalHeight) * 36) + 12 : 0;
    size(ctx, font, 600, [said], 480 - wide, 24, 15);
    const text = cut(ctx, said, 480 - wide);
    const from = mid - (wide + ctx.measureText(text).width) / 2;
    if (logo) contain(ctx, logo, from, HEAD.y - 6, wide - 12, 36);
    ctx.fillStyle = "#c3c8d2";
    ctx.textAlign = "left";
    ctx.fillText(text, from + wide, HEAD.y + 13);
    ctx.textAlign = "center";
  }
  ctx.font = `700 84px ${font}`;
  for (const side of [0, 1] as const) {
    ctx.fillStyle = match.winner === null || match.winner === side ? "#fff" : DIM;
    ctx.textAlign = side ? "left" : "right";
    ctx.fillText(String(added(lines[side], "kills")), mid + (side ? 34 : -34), HEAD.y + 78);
  }
  ctx.textAlign = "center";
  ctx.fillStyle = DIM;
  ctx.fillRect(mid - 12, HEAD.y + 74, 24, 5);
  ctx.font = `600 24px ${font}`;
  ctx.fillText(time, mid, HEAD.y + 137);
}

function paintPlayers(ctx: Ctx, { match, lines, file, air }: Board, font: string) {
  const sides = clips.sidesOf(file);
  const everyone = lines.flat();
  const columns = columnsOf(air, everyone.some((l) => l.seer !== null));
  const share = NUMBERS / columns.reduce((n, c) => n + c.wide, 0);
  let edge = W - EDGE - NUMBERS;
  /** The middle of each column, the same for both teams. */
  const places = columns.map((c) => ((edge += c.wide * share), edge - (c.wide * share) / 2));
  /** The most anyone in the game has of each. */
  const most = columns.map((c) => Math.max(...everyone.map((l) => c.value(l) ?? -Infinity)));
  const wide = W - EDGE * 2;
  const high = TABLE.rows / Math.max(6, ...lines.map((l) => l.length));
  const face = Math.min(FACE, high - 6);

  for (const side of [0, 1] as const) {
    const top = TABLE.y + side * (TABLE.head + TABLE.rows + TABLE.sum + TABLE.gap);

    // The team and the columns' names
    ctx.fillStyle = shade(ctx, EDGE, 0, W - EDGE, 0, [0, `${COLOUR[side]}b3`], [1, `${COLOUR[side]}33`]);
    ctx.fillRect(EDGE, top, wide, TABLE.head);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "left";
    ctx.font = `700 23px ${font}`;
    ctx.fillText(cut(ctx, sides[side], wide - NUMBERS - 40), EDGE + 18, top + TABLE.head / 2 + 1);
    ctx.textAlign = "center";
    ctx.font = `600 18px ${font}`;
    columns.forEach((c, i) => ctx.fillText(c.label, places[i]!, top + TABLE.head / 2 + 1));

    // The players
    lines[side].forEach((l, i) => {
      const y = top + TABLE.head + i * high, middle = y + high / 2;
      ctx.fillStyle = i % 2 ? "rgb(255 255 255 / 0.035)" : "rgb(255 255 255 / 0.075)";
      ctx.fillRect(EDGE, y, wide, high);
      ctx.fillStyle = LANES.find((x) => x.id === l.lane)?.color ?? DIM;
      ctx.fillRect(EDGE, y, 5, high);
      ctx.fillStyle = `${COLOUR[side]}40`;
      ctx.fillRect(EDGE + 18, middle - face / 2, face, face);
      const portrait = picture(l.p.portrait);
      if (portrait) contain(ctx, portrait, EDGE + 18, middle - face / 2, face, face);

      ctx.textAlign = "left";
      ctx.fillStyle = "#fff";
      const room = ITEMS - NAME - 16;
      const name = clips.data.names[l.account] ?? l.p.name;
      size(ctx, font, 700, [name], room, 25, 17);
      ctx.fillText(cut(ctx, name, room), EDGE + NAME, middle - 9);
      ctx.fillStyle = DIM;
      ctx.font = `400 16px ${font}`;
      ctx.fillText(cut(ctx, `${l.p.hero}, ${l.stat.level}`, room), EDGE + NAME, middle + 15);

      // In one row, smaller when there are many.
      const step = Math.min(ITEM + 3, (wide - NUMBERS - ITEMS - 12) / Math.max(1, l.items.length));
      l.items.forEach((id, k) => {
        const item = match.items[id];
        const img = item && picture(item.image);
        const x = EDGE + ITEMS + k * step, each = step - 3;
        ctx.fillStyle = "rgb(255 255 255 / 0.08)";
        ctx.fillRect(x, middle - each / 2, each, each);
        if (img) contain(ctx, img, x, middle - each / 2, each, each);
      });

      ctx.textAlign = "center";
      columns.forEach((c, k) => {
        const v = c.value(l);
        const best = v !== null && v > 0 && v === most[k];
        ctx.fillStyle = best ? LIT[side] : "#e4e6eb";
        size(ctx, font, best ? 700 : 500, [c.text(l)], c.wide * share - 10, 25, 15);
        ctx.fillText(c.text(l), places[k]!, middle + 1);
      });
    });

    // The team added up
    const y = top + TABLE.head + TABLE.rows;
    ctx.fillStyle = `${COLOUR[side]}33`;
    ctx.fillRect(EDGE, y, wide, TABLE.sum);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "left";
    ctx.font = `600 19px ${font}`;
    ctx.fillText("Total", EDGE + NAME, y + TABLE.sum / 2 + 1);
    ctx.textAlign = "center";
    columns.forEach((c, i) => {
      const said = c.sum(lines[side]);
      size(ctx, font, 700, [said], c.wide * share - 10, 21, 13);
      ctx.fillText(said, places[i]!, y + TABLE.sum / 2 + 1);
    });
  }
}

/** Both sides' numbers with what they are between them. The better one has its side's colour. */
function paintRow(ctx: Ctx, font: string, { label, values, text, bar, low, buffs }: Row, x: number, y: number, w: number, h: number) {
  const said = values.map((v) => (v === null ? "—" : text(v)));
  const [a, b] = [values[0] ?? 0, values[1] ?? 0];
  // Numbers that read the same are level.
  const ahead = said[0] === said[1] || values.includes(null) ? null : a > b !== !!low ? 0 : 1;
  const middle = bar ? y + h / 2 - 11 : y + h / 2;
  ctx.textAlign = "center";
  ctx.fillStyle = bar ? "#fff" : "#c3c8d2";
  ctx.font = `600 ${bar ? 28 : 25}px ${font}`;
  ctx.fillText(label, x + w / 2, middle);
  for (const side of [0, 1] as const) {
    const to = side ? -1 : 1, out = side ? x + w : x;
    ctx.textAlign = side ? "right" : "left";
    ctx.fillStyle = ahead === side ? LIT[side] : ahead === null ? "#fff" : DIM;
    ctx.font = `700 ${bar ? 42 : 32}px ${font}`;
    ctx.fillText(said[side]!, out, middle);
    // Which buffs, beside how many.
    let at = out + to * (ctx.measureText(said[side]!).width + 18);
    for (const [kind, n] of Object.entries(buffs?.[side] ?? {})) {
      const icon = BUFFS[kind] && picture(`/maps/icons/${BUFFS[kind].icon}`);
      if (!icon) continue;
      contain(ctx, icon, side ? at - 30 : at, middle - 15, 30, 30);
      at += to * 33;
      ctx.font = `600 19px ${font}`;
      ctx.fillStyle = "#c3c8d2";
      ctx.fillText(String(n), at, middle + 1);
      at += to * (ctx.measureText(String(n)).width + 12);
    }
  }
  if (!bar) return;
  const by = y + h - 25, bh = 12;
  const fill = (side: 0 | 1, from: number, to: number) => {
    if (to <= from) return;
    ctx.fillStyle = shade(ctx, side ? to : from, 0, side ? from : to, 0, [0, `${COLOUR[side]}8c`], [1, LIT[side]]);
    ctx.fillRect(from, by, to - from, bh);
  };
  if (bar === "split") {
    const meet = x + (a + b > 0 ? a / (a + b) : 0.5) * w;
    fill(0, x, meet - 2);
    fill(1, meet + 2, x + w);
    return;
  }
  const each = (w - 24) / 2;
  ctx.fillStyle = "rgb(255 255 255 / 0.1)";
  ctx.fillRect(x, by, each, bh);
  ctx.fillRect(x + w - each, by, each, bh);
  const part = (v: number) => Math.max(0, Math.min(1, v)) * each;
  fill(0, x, x + part(a));
  fill(1, x + w - part(b), x + w);
}

function paintTeams(ctx: Ctx, { main, objectives, rest }: Teams, font: string) {
  const w = W - EDGE * 2, pad = 30, top = 212;
  const high = 94;
  const panel = (x: number, y: number, wide: number, tall: number) => {
    ctx.fillStyle = "rgb(255 255 255 / 0.05)";
    ctx.fillRect(x, y, wide, tall);
  };
  const list = (rows: Row[], x: number, y: number, wide: number, each: number) => rows.forEach((r, i) => {
    if (i) {
      ctx.fillStyle = "rgb(255 255 255 / 0.09)";
      ctx.fillRect(x + pad, y + i * each, wide - pad * 2, 1);
    }
    paintRow(ctx, font, r, x + pad, y + i * each, wide - pad * 2, each);
  });
  panel(EDGE, top, w, main.length * high);
  list(main, EDGE, top, w, high);
  // The objectives on the left, the rest beside them.
  const y = top + main.length * high + 20;
  const half = (w - 20) / 2, tall = H - 32 - y;
  const each = tall / Math.max(6, objectives.length, rest.length);
  for (const [rows, x] of [[objectives, EDGE], [rest, EDGE + half + 20]] as const) {
    panel(x, y, half, tall);
    list(rows, x, y, half, each);
  }
}

/** Draws a board over a whole 1920 x 1080 canvas. It stands still, so it is only made again when a name or a picture is another. */
export function drawBoard(to: Ctx, board: Board, font: string) {
  const key = `${overlay.snapshot()} ${clips.snapshot()}`;
  if (!board.still || board.key !== key) {
    board.still ??= Object.assign(document.createElement("canvas"), { width: W, height: H });
    board.key = key;
    const ctx = board.still.getContext("2d", { alpha: false })!;
    ctx.save();
    ctx.textBaseline = "middle";
    ctx.fontStretch = "semi-condensed";
    paintHead(ctx, board, face(font));
    if (board.teams) paintTeams(ctx, board.teams, face(font));
    else paintPlayers(ctx, board, face(font));
    ctx.restore();
  }
  to.drawImage(board.still, 0, 0);
}
