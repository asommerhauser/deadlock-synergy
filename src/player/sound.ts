import { useSyncExternalStore } from "react";

/** Slower than this there is only rumble, so nothing is played. */
const SLOWEST = 0.25;
/** Seconds the sound may be off before it jumps, and before it hurries or waits a little instead. */
const FAR = 0.12;
const NEAR = 0.025;
/** Seconds a jump takes to be heard, so it goes that much further on. */
const LEAD = 0.06;
/** Seconds it may be off while it settles: more, and the clock itself went elsewhere. */
const ELSEWHERE = 1;
/** How long one view's sound takes to fade into the next one's, and to come and go where there is nothing to blend with. In ms. */
const BLEND = 250;
const QUICK = 60;
/** How long the last view is heard on while the next one's sound isn't there yet. In ms. */
const HOLD = 400;
/** Seconds before a cut that the next view's sound starts, unheard, so it is in step by then. */
export const CUE = 1.5;
/** How long after a jump the sound is left to settle, and the clock can stand still before it stops. In ms. */
const SETTLE = 400;
const STUCK = 100;
/** Not a frame for this long: the window is covered, and the sound would go on alone. In ms. */
const LOST = 300;

/** Whether the sound is off, everywhere in the app and also the next time it is opened. */
class Mute {
  on = localStorage.getItem("muted") === "yes";
  private listeners = new Set<() => void>();
  flip = () => {
    this.on = !this.on;
    localStorage.setItem("muted", this.on ? "yes" : "no");
    for (const f of this.listeners) f();
  };
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
}
export const mute = new Mute();
export const useMuted = () => useSyncExternalStore(mute.subscribe, () => mute.on);

/** A recording's sound. It follows the clock of the video, never the other way round. */
export class Sound {
  private readonly url: string;
  private readonly el: HTMLAudioElement;
  /** How far it is faded in, 0 to 1. */
  private level = 0;
  /** Over that, for a clip that fades into another. */
  gain = 1;
  private jumped = 0;
  private from = 0;
  private lost = 0;

  constructor(file: Blob) {
    this.url = URL.createObjectURL(file);
    this.el = new Audio(this.url);
    this.el.preload = "auto";
    this.el.volume = 0;
  }

  get heard() {
    return !this.el.paused && this.level > 0;
  }

  /** Called on every frame it is to be in step: `at` is the clock's place in the recording, in seconds. Says whether it is playing there. */
  follow(at: number, speed: number, ms: number): boolean {
    const { el } = this;
    const now = performance.now();
    this.keep();
    if (el.paused) {
      el.playbackRate = speed;
      this.jump(at + LEAD * speed, now);
      // Refused until something in the app was clicked; tried again on the next frame.
      el.play().catch(() => {});
      return false;
    }
    if (el.seeking) return false;
    const off = el.currentTime - at;
    const settling = now - this.jumped < SETTLE;
    if (Math.abs(off) > (settling ? ELSEWHERE : FAR) * Math.max(1, speed)) {
      // A jump in the middle of a sound clicks, so it is faded out first.
      if (this.level > 0) this.fade(-ms / QUICK);
      else this.jump(at + LEAD * speed, now);
      return false;
    }
    if (!settling) {
      const correcting = el.playbackRate !== speed;
      const rate = Math.abs(off) > (correcting ? NEAR / 3 : NEAR) ? speed * (off > 0 ? 0.95 : 1.05) : speed;
      if (rate !== el.playbackRate) el.playbackRate = rate;
    }
    return el.currentTime > this.from;
  }
  private jump(at: number, now: number) {
    this.jumped = now;
    this.from = at;
    this.el.currentTime = at;
  }
  /** Has it play on by itself until the next frame. */
  keep(speed?: number) {
    clearTimeout(this.lost);
    this.lost = window.setTimeout(() => this.rest(), LOST);
    if (speed !== undefined && this.el.playbackRate !== speed) this.el.playbackRate = speed;
  }
  /** Louder or softer by a part of the whole way. Two that cross are as loud together as one alone. */
  fade(by: number) {
    this.level = Math.max(0, Math.min(1, this.level + by));
    this.el.volume = Math.sin((this.level * Math.PI) / 2) * this.gain;
  }
  rest() {
    clearTimeout(this.lost);
    if (!this.el.paused) this.el.pause();
    this.fade(-1);
  }
  close() {
    this.rest();
    this.el.removeAttribute("src");
    this.el.load();
    URL.revokeObjectURL(this.url);
  }
}

/** A sound, and the clock's place in it in seconds. */
type Place = { sound: Sound; at: number };

/** Blends the sounds of a clip's views into each other where the edit goes from one to another. */
export class Mix {
  /** How loud all of it is, 0 to 1. */
  gain = 1;
  private last = 0;
  private at = -1;
  private moved = 0;
  private held = 0;

  /** Called on every frame. `on`: the one to hear. `next`: the one a cut is about to go to. `jumping`: the clock is on its way elsewhere, and what is heard after isn't known yet. */
  run(all: Sound[], { on, next, speed, playing, jumping }: { on: Place | null; next: Place | null; speed: number; playing: boolean; jumping: boolean }) {
    const now = performance.now();
    const ms = Math.min(50, now - this.last);
    this.last = now;
    for (const s of all) s.gain = this.gain;
    if (!on || on.at !== this.at) this.moved = now;
    this.at = on?.at ?? -1;
    if (!playing || mute.on || speed < SLOWEST || now - this.moved > STUCK) {
      this.held = 0;
      for (const s of all) this.leave(s, ms / QUICK);
      return;
    }
    const there = !!on && on.sound.follow(on.at, speed, ms);
    if (next) next.sound.follow(next.at, speed, ms);
    const late = jumping || (!!on && !there);
    this.held = late ? this.held + ms : 0;
    const others = all.filter((s) => s !== on?.sound);
    const blending = others.some((s) => s.heard);
    for (const s of others) {
      if (late && this.held < HOLD && s.heard) s.keep(on ? speed : undefined);
      else if (s !== next?.sound) this.leave(s, ms / BLEND, on ? speed : undefined);
      else s.fade(-ms / BLEND);
    }
    if (there) on.sound.fade(ms / (blending ? BLEND : QUICK));
  }
  private leave(s: Sound, by: number, speed?: number) {
    if (s.heard) {
      s.keep(speed);
      s.fade(-by);
    }
    if (!s.heard) s.rest();
  }
}
