import { lifeAt, type GsKind, type GsTeam } from "@dsm/shared";
import { GRID } from "./control";
import { deadAt, placeAt, waveAt, type MapState } from "./state";

// The ground a side has in sight: a cone where each player is looking, and a soft light around their troopers and
// towers. Which enemies are in view is the game's own record (GsPlayer.seen); the ground isn't recorded, so this is
// an estimate, and walls don't cut it. Measured on eight Dec 2026 matches, with one player near and no trooper or
// tower of theirs: an enemy within 1,200 units is in view over 90% of the time straight ahead, about 70% at 45
// degrees to the side and 20% past it; straight ahead it is half the time at about 2,400. Right beside a player
// they mostly are whichever way the player faces.

/** How far each one's light runs before it is gone, world units; it is at half strength at about three quarters of that. */
const REACH = { cone: 3100, beside: 600, wave: 1100, tower: 2600 };
/** Half the cone's angle: the light is whole up to the first and gone at the second (degrees). */
const CONE = { whole: 44, gone: 48 };
/** How strong the light of troopers and towers is next to a player's: the cones have to read over it. */
const FAINT = 0.3;
const TOWERS: GsKind[] = ["guardian", "walker", "base_guardian", "shrine", "patron"];
const SIZE = 512;
/** Milliseconds between looks while the match plays. */
const EVERY = 50;

export function litGround(state: MapState) {
  const el = document.createElement("canvas");
  el.width = el.height = SIZE;
  const ctx = el.getContext("2d")!;
  let mask: { of: Uint8Array; el: HTMLCanvasElement } | null = null;
  let drawn = { at: -Infinity, tick: -1, team: -1, color: "", inside: null as Uint8Array | null };
  const [minX, minY, maxX, maxY] = state.raw.bounds;
  // Each kind of light is drawn once and stamped from there: making the gradients afresh every look costs frames.
  const size = (reach: number) => Math.ceil((reach / (maxX - minX)) * SIZE);
  const stamps = { cone: coneOf(size(REACH.cone)), beside: glowOf(size(REACH.beside)), wave: glowOf(size(REACH.wave)), tower: glowOf(size(REACH.tower)) };
  /** `yaw`: a world angle, counter-clockwise; the picture's y runs down. */
  const light = (kind: keyof typeof stamps, x: number, y: number, yaw = 0) => {
    const stamp = stamps[kind];
    ctx.setTransform(Math.cos(yaw), -Math.sin(yaw), Math.sin(yaw), Math.cos(yaw), ((x - minX) / (maxX - minX)) * SIZE, (1 - (y - minY) / (maxY - minY)) * SIZE);
    ctx.drawImage(stamp, -stamp.width / 2, -stamp.height / 2);
    ctx.resetTransform();
  };
  return {
    /** A picture of the map's square with the side's sight in `color`, kept to the ground `inside` the map. */
    at(tick: number, team: GsTeam, color: string, inside: Uint8Array | null) {
      const now = performance.now();
      const same = drawn.team === team && drawn.color === color && drawn.inside === inside;
      if (same && (drawn.tick === tick || now - drawn.at < EVERY)) return el;
      drawn = { at: now, tick, team, color, inside };
      ctx.globalCompositeOperation = "source-over";
      ctx.clearRect(0, 0, SIZE, SIZE);
      // Troopers and towers first and dimmed as one, so their lights don't add up to a player's.
      for (const l of state.lanes) {
        for (const w of l.waves) {
          const at = w.team === team ? waveAt(state, w, tick) : null;
          if (at) light("wave", at.x, at.y);
        }
      }
      for (const kind of TOWERS) for (const o of state.of[kind]) if (o.team === team && lifeAt(o.lives, tick).up) light("tower", o.x, o.y);
      ctx.globalCompositeOperation = "destination-in";
      ctx.globalAlpha = FAINT;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, SIZE, SIZE);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      for (const p of state.players) {
        const at = p.team !== team || deadAt(p, tick) ? null : placeAt(state, p, tick);
        if (!at) continue;
        light("beside", at.x, at.y);
        light("cone", at.x, at.y, at.yaw);
      }
      ctx.globalCompositeOperation = "source-in";
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, SIZE, SIZE);
      if (inside) {
        if (mask?.of !== inside) mask = { of: inside, el: maskOf(inside) };
        ctx.globalCompositeOperation = "destination-in";
        ctx.drawImage(mask.el, 0, 0, SIZE, SIZE);
      }
      return el;
    },
  };
}

/** A round light, `r` pixels to its edge. */
function glowOf(r: number) {
  const el = document.createElement("canvas");
  el.width = el.height = r * 2;
  const ctx = el.getContext("2d")!;
  const g = ctx.createRadialGradient(r, r, 0, r, r, r);
  g.addColorStop(0, "#fff");
  g.addColorStop(0.55, "#fff");
  g.addColorStop(1, "#fff0");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, r * 2, r * 2);
  return el;
}

/** The part of a round light towards its right. */
function coneOf(r: number) {
  const el = glowOf(r);
  const ctx = el.getContext("2d")!;
  const wide = ctx.createConicGradient(0, r, r);
  for (const [at, color] of [[0, "#fff"], [CONE.whole, "#fff"], [CONE.gone, "#fff0"], [360 - CONE.gone, "#fff0"], [360 - CONE.whole, "#fff"], [360, "#fff"]] as const) wide.addColorStop(at / 360, color);
  ctx.globalCompositeOperation = "destination-in";
  ctx.fillStyle = wide;
  ctx.fillRect(0, 0, r * 2, r * 2);
  return el;
}

/** The map's outline as a picture: solid where there is ground. */
function maskOf(inside: Uint8Array) {
  const el = document.createElement("canvas");
  el.width = el.height = GRID;
  const ctx = el.getContext("2d")!;
  const px = ctx.createImageData(GRID, GRID);
  for (let c = 0; c < inside.length; c++) px.data[c * 4 + 3] = inside[c] ? 255 : 0;
  ctx.putImageData(px, 0, 0);
  return el;
}
