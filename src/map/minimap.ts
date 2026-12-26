import { lifeAt, pathBetween, sightAt, type GsObject, type GsTeam } from "@dsm/shared";
import type { Player } from "../workspace/match";
import { picture } from "../workspace/overlay";
import { BUFFS, mapIcon, type MapIconName } from "./site/app/map/icons";
import { campAt, countdown, deadAt, frontAt, healthAt, laneTag, lifePart, placeAt, spawnerAt, waveAlong, waveAt, type MapState } from "./site/app/map/state";

// Our own minimap over the game's in a recording. It is drawn on the video's canvas, so it is in anything made of that
// picture. See-through, in the shape of the game's and a little larger. What is behind it is blurred, or the game's map would show
// through as a second one. The look is CompLock's: dark ground, plain marks, large heroes.

type Ctx = CanvasRenderingContext2D;

/** Where it is on a 1920 x 1080 picture: a circle over the game's, which is 376 across, round 1700, 853. A little higher
 *  than that, or its lower end would be cut off. */
const BOX = { x: 1485, y: 626, w: 426, h: 426, round: 213 };
/** The whole map's square in it. The game's is 377 to a side. */
const MAP = { x: 1487, y: 628, side: 422 };
/** The game's circle bulges out round each base. */
const BASES = [{ x: 1723, y: 659 }, { x: 1676, y: 1019 }];
const BULGE = 56;
/** The side of the map the sizes of the marks are for. */
const SIZED = 436;
/** The same when it is grown over the whole picture. */
const FULL = { x: 0, y: 0, w: 1920, h: 1080, round: 0 };
const FULL_MAP = { x: 440, y: 20, side: 1040 };
/** Or put up in the middle of it, with the picture still round it. */
const MIDDLE = { x: 480, y: 60, w: 960, h: 960, round: 24 };
const MIDDLE_MAP = { x: 500, y: 80, side: 920 };
/** How much smaller the marks are on the grown map than the map itself would make them. */
const FINER = 0.62;
const GROUND = "#0b0c0f";
/** How solid the ground is in the corner, over what the game darkens there itself. Grown, it is all solid. */
const SOLID = 0.15;
/** How much smaller the picture behind it is blurred at, and how far, in pixels of that. */
const SHRUNK = 8;
const BLUR = 3;
/** Over what is missing of someone's or something's health. */
const MISSING = "rgb(11 12 15 / 0.72)";
const STREETS = "#59616f";
/** Both sides' marks, and the discs behind their heroes. */
const SIDE = ["#e8b354", "#5f7fec"] as const;
const DISC = ["#d98a14", "#4a70cc"] as const;
const CAMP = "#8fb8a8";
const HERO = 14;
const WATCHED = 16.5;
/** Seconds of the way behind a player, and that a death stays marked. */
const TRAIL = 5;
const FELL = 5;
/** What isn't drawn at either end of a lane, in the game's units: it runs on behind the patron. */
const BEHIND = 2700;

const tints = new Map<string, HTMLCanvasElement>();
/** A picture in one colour. Null until it is loaded, which has everything drawn again. */
function tinted(url: string, color: string) {
  const key = `${url}|${color}`;
  const had = tints.get(key);
  if (had) return had;
  const img = picture(url);
  if (!img) return null;
  const el = document.createElement("canvas");
  el.width = img.naturalWidth;
  el.height = img.naturalHeight;
  const ctx = el.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  ctx.globalCompositeOperation = "source-in";
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, el.width, el.height);
  tints.set(key, el);
  return el;
}

const behind = document.createElement("canvas");
const blurred = document.createElement("canvas");
/** Draws what is already on the canvas in a box again, blurred. The box is in the context's own units. */
function blur(ctx: Ctx, x: number, y: number, w: number, h: number) {
  const t = ctx.getTransform();
  for (const c of [behind, blurred]) {
    c.width = Math.ceil(w / SHRUNK);
    c.height = Math.ceil(h / SHRUNK);
  }
  const small = behind.getContext("2d")!;
  small.imageSmoothingQuality = "high";
  small.drawImage(ctx.canvas, t.e + x * t.a, t.f + y * t.d, w * t.a, h * t.d, 0, 0, behind.width, behind.height);
  const soft = blurred.getContext("2d")!;
  // Under the blur, which fades out at the edges.
  soft.drawImage(behind, 0, 0);
  soft.filter = `blur(${BLUR}px)`;
  soft.drawImage(behind, 0, 0);
  ctx.drawImage(blurred, x, y, w, h);
}

export interface MinimapOf {
  state: MapState;
  tick: number;
  players: readonly Player[];
  /** Slot of the player on screen. */
  watched: number;
  /** The side whose sight it is kept to. Null: everyone is shown. */
  fog: GsTeam | null;
  font: string;
  /** 0 in the corner, 1 over the whole picture, or in the middle of it. */
  grown: number;
  middle?: boolean;
  nameOf: (p: Player) => string;
}

/** Draws it over a recording that fills the box. */
export function drawMinimap(ctx: Ctx, [left, top, width, height]: readonly [number, number, number, number], of: MinimapOf) {
  const { state, tick, players, watched, font, grown, middle, nameOf } = of;
  const full = middle ? MIDDLE : FULL, fullMap = middle ? MIDDLE_MAP : FULL_MAP;
  const between = (a: number, b: number) => a + (b - a) * grown;
  const box = { x: between(BOX.x, full.x), y: between(BOX.y, full.y), w: between(BOX.w, full.w), h: between(BOX.h, full.h), round: between(BOX.round, full.round) };
  const map = { x: between(MAP.x, fullMap.x), y: between(MAP.y, fullMap.y), side: between(MAP.side, fullMap.side) };
  /** What every size below is times. */
  const u = (map.side / SIZED) * between(1, FINER);
  const fog = state.sight ? of.fog : null;
  const { raw } = state;
  const [minX, minY, maxX, maxY] = raw.bounds;
  const sx = (x: number) => map.x + ((x - minX) / (maxX - minX)) * map.side;
  const sy = (y: number) => map.y + (1 - (y - minY) / (maxY - minY)) * map.side;

  ctx.save();
  ctx.translate(left, top);
  ctx.scale(width / 1920, height / 1080);
  ctx.imageSmoothingQuality = "high";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.roundRect(box.x, box.y, box.w, box.h, box.round);
  const larger = map.side / MAP.side;
  // In the middle it is a plain square, so they go as it gets there.
  const bulge = BULGE * larger * (middle ? 1 - grown : 1);
  for (const b of BASES) {
    const x = map.x + (b.x - MAP.x) * larger, y = map.y + (b.y - MAP.y) * larger;
    ctx.moveTo(x + bulge, y);
    ctx.arc(x, y, bulge, 0, Math.PI * 2);
  }
  ctx.clip();
  if (grown < 1) blur(ctx, BOX.x - 40, BOX.y - 60, 1920 - BOX.x + 40, 1080 - BOX.y + 60);
  ctx.globalAlpha = between(SOLID, 1);
  ctx.fillStyle = GROUND;
  ctx.fillRect(0, 0, 1920, 1080);
  ctx.globalAlpha = 1;

  const streets = tinted("/maps/midtown.webp", STREETS);
  if (streets) {
    ctx.globalAlpha = 0.3;
    ctx.drawImage(streets, map.x, map.y, map.side, map.side);
    ctx.globalAlpha = 1;
  }

  const icon = (name: MapIconName, x: number, y: number, size: number, color?: string) => {
    const r = size * u;
    const img = color ? tinted(mapIcon(name), color) : picture(mapIcon(name));
    if (img) ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
  };
  const pill = (text: string, x: number, y: number) => {
    ctx.font = `700 ${13 * u}px ${font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const w = ctx.measureText(text).width + 10 * u;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - 9 * u, w, 18 * u, 4 * u);
    ctx.fillStyle = "#1d2026";
    ctx.fill();
    ctx.fillStyle = "#fff";
    ctx.fillText(text, x, y + u);
  };
  const line = (points: [number, number][], w: number, color: string) => {
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(sx(x), sy(y)) : ctx.moveTo(sx(x), sy(y))));
    ctx.lineWidth = w * u;
    ctx.strokeStyle = color;
    ctx.stroke();
  };

  // Lanes, in each side's colour up to where the waves meet, with the troopers as dots at the front of each wave.
  ctx.lineCap = "round";
  for (const l of state.lanes) {
    const front = frontAt(state, l, tick);
    const end = l.length - BEHIND;
    if (front === null) line(pathBetween(l.path, l.lengths, BEHIND, end), 2, "#4a4f59");
    else {
      const meet = Math.max(BEHIND, Math.min(end, front));
      line(pathBetween(l.path, l.lengths, BEHIND, meet), 2.5, SIDE[0]);
      line(pathBetween(l.path, l.lengths, meet, end), 2.5, SIDE[1]);
    }
  }
  for (const l of state.lanes)
    for (const w of l.waves) {
      const at = waveAt(state, w, tick);
      if (!at) continue;
      const mid = waveAlong(l, at);
      const n = Math.min(4, Math.ceil(at.n));
      for (let i = 0; i < n; i++) {
        const along = Math.max(0, Math.min(l.length, mid + (i - (n - 1) / 2) * 330 * between(1, FINER)));
        const [x, y] = pathBetween(l.path, l.lengths, along, along)[0]!;
        ctx.beginPath();
        ctx.arc(sx(x), sy(y), 3.2 * u, 0, Math.PI * 2);
        ctx.fillStyle = SIDE[w.team];
        ctx.fill();
        ctx.lineWidth = u;
        ctx.strokeStyle = GROUND;
        ctx.stroke();
      }
    }

  // Which lane is which: a square in its colour, with its letter.
  for (const l of state.lanes) {
    const tag = laneTag(l);
    for (const [px, py] of tag?.spots ?? []) {
      const x = sx(px), y = sy(py), r = 6.5 * u;
      ctx.beginPath();
      ctx.roundRect(x - r, y - r, r * 2, r * 2, 3 * u);
      ctx.fillStyle = tag!.color;
      ctx.fill();
      ctx.lineWidth = 1.5 * u;
      ctx.strokeStyle = GROUND;
      ctx.stroke();
      ctx.font = `800 ${10 * u}px ${font}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = GROUND;
      ctx.fillText(tag!.letter, x, y + 0.5 * u);
    }
  }

  for (const c of state.camps) if (c.tier !== "mid" && campAt(state, c, tick).up > 0) icon(c.tier === "vault" ? "vault.svg" : `camp${c.tier}.svg`, sx(c.x), sy(c.y), 5.5, CAMP);

  // Objectives as the game has them: what is missing of one's health is dark, from the top. A fallen one is gone.
  const diamond = (x: number, y: number, r: number) => {
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r, y);
    ctx.closePath();
  };
  const objective = (o: GsObject, size: number, hollow: boolean) => {
    const r = size * u;
    const hp = healthAt(o, tick);
    if (!hp) return;
    const x = sx(o.x), y = sy(o.y);
    diamond(x, y, r);
    ctx.fillStyle = SIDE[o.team ?? 0];
    ctx.fill();
    if (hollow) {
      diamond(x, y, r * 0.45);
      ctx.fillStyle = GROUND;
      ctx.fill();
    }
    if (hp.part < 0.999) {
      ctx.save();
      diamond(x, y, r);
      ctx.clip();
      ctx.fillStyle = MISSING;
      ctx.fillRect(x - r, y - r, r * 2, r * 2 * (1 - hp.part));
      ctx.restore();
    }
    diamond(x, y, r);
    ctx.lineWidth = 1.5 * u;
    ctx.strokeStyle = GROUND;
    ctx.stroke();
  };
  for (const o of state.of.patron) {
    if (!healthAt(o, tick)) continue;
    // The base, open towards the middle of the map.
    const down = o.team === 1;
    ctx.beginPath();
    ctx.arc(sx(o.x), sy(o.y) + (down ? -4 : 4) * u, 25 * u, down ? Math.PI : 0, down ? Math.PI * 2 : Math.PI);
    ctx.lineCap = "butt";
    ctx.lineWidth = 12 * u;
    ctx.strokeStyle = SIDE[o.team ?? 0];
    ctx.stroke();
    objective(o, 9, false);
  }
  for (const o of state.of.base_guardian) objective(o, 5.5, false);
  for (const o of state.of.shrine) objective(o, 7.5, true);
  for (const o of state.of.guardian) objective(o, 10, false);
  for (const o of state.of.walker) objective(o, 14, true);

  for (const s of state.spawners) {
    const at = spawnerAt(state, s, tick);
    const x = sx(s.x), y = sy(s.y);
    const buff = "buff" in at ? BUFFS[at.buff] : undefined;
    if (buff) icon(buff.icon, x, y, 9);
    else if ("next" in at && at.next !== null) pill(countdown(at.next), x, y);
  }
  const up = (o: GsObject) => lifeAt(o.lives, tick).up;
  for (const o of state.of.mid_boss) if (up(o)) icon("mid-boss.webp", sx(o.x), sy(o.y), 14);
  for (const o of state.of.rejuv) if (up(o)) icon("rejuv.webp", sx(o.x), sy(o.y), 9);
  for (const o of state.of.rift) if (up(o)) icon("rift.webp", sx(o.x), sy(o.y), 15);
  for (const o of state.of.urn) if (up(o)) icon("urn.webp", sx(o.x), sy(o.y), 14);

  // Players: an enemy out of sight is faint, where they were last seen. The one on screen is on top of everyone.
  const shown = state.players
    .flatMap((p) => {
      if (deadAt(p, tick)) return [];
      const sight = fog === null || p.team === fog ? null : sightAt(p, tick);
      const lost = !!sight && !sight.inView;
      if (lost && sight.last === null) return [];
      const at = placeAt(state, p, lost ? sight.last! : tick);
      return at ? [{ p, at, lost }] : [];
    })
    .sort((a, b) => Number(a.p.slot === watched) - Number(b.p.slot === watched) || Number(b.lost) - Number(a.lost));
  const steps = Math.round((TRAIL * raw.tps) / raw.step);
  for (const { p, at, lost } of shown) {
    if (lost) continue;
    ctx.strokeStyle = SIDE[p.team];
    ctx.lineWidth = 3 * u;
    let from = at;
    for (let i = 1; i <= steps; i++) {
      const then = tick - i * raw.step;
      const next = placeAt(state, p, then);
      // Not over a teleport, back past a respawn, or from before they were in sight.
      if (!next || Math.abs(next.x - from.x) + Math.abs(next.y - from.y) > 1200 || deadAt(p, then) || (fog !== null && p.team !== fog && !sightAt(p, then).inView)) break;
      ctx.globalAlpha = 0.6 * (1 - i / (steps + 1));
      ctx.beginPath();
      ctx.moveTo(sx(from.x), sy(from.y));
      ctx.lineTo(sx(next.x), sy(next.y));
      ctx.stroke();
      from = next;
    }
    ctx.globalAlpha = 1;
  }
  for (const { p, at, lost } of shown) {
    const x = sx(at.x), y = sy(at.y);
    const me = p.slot === watched;
    const r = (me ? WATCHED : HERO) * u;
    if (me) {
      // Where they look. The picture's y runs down.
      const light = ctx.createRadialGradient(x, y, r, x, y, 62 * u);
      light.addColorStop(0, "rgb(255 255 255 / 0.42)");
      light.addColorStop(1, "rgb(255 255 255 / 0)");
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.arc(x, y, 62 * u, -at.yaw - 0.6, -at.yaw + 0.6);
      ctx.closePath();
      ctx.fillStyle = light;
      ctx.fill();
    }
    ctx.globalAlpha = lost ? 0.4 : 1;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = DISC[p.team];
    ctx.fill();
    ctx.lineWidth = (me ? 2.5 : 1.5) * u;
    ctx.strokeStyle = me ? "#fff" : GROUND;
    ctx.stroke();
    const face = picture(players[p.slot]?.icon ?? null);
    // Not known of one out of sight.
    const life = lost ? 1 : lifePart(state, p, tick);
    if (face || life < 0.999) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, r - 1.5 * u, 0, Math.PI * 2);
      ctx.clip();
    }
    if (face) {
      const s = ((r - u) * 2) / Math.max(face.naturalWidth, face.naturalHeight);
      ctx.drawImage(face, x - (face.naturalWidth * s) / 2, y - (face.naturalHeight * s) / 2, face.naturalWidth * s, face.naturalHeight * s);
    }
    if (life < 0.999) {
      // What is missing of their health is dark, from the top, as on the objectives.
      ctx.fillStyle = MISSING;
      ctx.fillRect(x - r, y - r, r * 2, r * 2 * (1 - life));
    }
    if (face || life < 0.999) ctx.restore();
    ctx.globalAlpha = 1;
  }
  // There is room for names once it is large. Over every face, or a crowd would hide them.
  if (grown > 0.6) {
    ctx.font = `600 15px ${font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 4;
    ctx.strokeStyle = GROUND;
    ctx.fillStyle = "#fff";
    for (const { p, at, lost } of shown) {
      const name = players[p.slot] ? nameOf(players[p.slot]!) : "";
      const x = sx(at.x), y = sy(at.y) + (p.slot === watched ? WATCHED : HERO) * u + 11;
      ctx.globalAlpha = ((grown - 0.6) / 0.4) * (lost ? 0.5 : 1);
      ctx.strokeText(name, x, y);
      ctx.fillText(name, x, y);
    }
    ctx.globalAlpha = 1;
  }

  // Where someone just fell, over whoever stands there.
  ctx.lineCap = "round";
  for (const p of state.players)
    for (const [died] of p.dead) {
      const ago = (tick - died) / raw.tps;
      const at = ago < 0 || ago > FELL ? null : placeAt(state, p, died);
      if (!at) continue;
      const x = sx(at.x), y = sy(at.y);
      ctx.globalAlpha = Math.min(1, (FELL - ago) / 1.5);
      for (const [w, color] of [[7 * u, GROUND], [3.5 * u, SIDE[p.team]]] as const) {
        ctx.beginPath();
        ctx.moveTo(x - 7 * u, y - 7 * u);
        ctx.lineTo(x + 7 * u, y + 7 * u);
        ctx.moveTo(x + 7 * u, y - 7 * u);
        ctx.lineTo(x - 7 * u, y + 7 * u);
        ctx.lineWidth = w;
        ctx.strokeStyle = color;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }

  // Whose wait it is, and how long there is left of it.
  const mine = players[watched];
  const down = grown > 0.6 && !middle ? deadAt(state.players[watched]!, tick) : null;
  if (mine && down) {
    ctx.globalAlpha = (grown - 0.6) / 0.4;
    const face = picture(mine.portrait);
    if (face) ctx.drawImage(face, 48, 48, 84, 84);
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#fff";
    ctx.font = `700 28px ${font}`;
    ctx.fillText(nameOf(mine), 148, 74, 280);
    ctx.fillStyle = "#a9afba";
    ctx.font = `500 21px ${font}`;
    ctx.fillText(down.back === null ? "Dead" : `Back in ${countdown((down.back - tick) / raw.tps)}`, 148, 108, 280);
    ctx.globalAlpha = 1;
  }
  if (middle) {
    // Half of it is cut off with everything else outside the box.
    ctx.beginPath();
    ctx.roundRect(box.x, box.y, box.w, box.h, box.round);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#59616f";
    ctx.stroke();
  }
  ctx.restore();
}
