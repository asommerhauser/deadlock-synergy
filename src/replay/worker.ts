import { DemFeeder } from "./feeder";
import { toMatch, type Assets } from "./to-match";

// Reads one replay, away from the page. The app hands out the file a piece at a time (src-tauri/src/replays.rs serve).

export interface Ask {
  /** Where the file is served. */
  url: string;
  size: number;
  assets: Assets;
}
export type Answer = { done: number } | { json: string } | { error: string };

const PIECE = 4 << 20;
const say = (a: Answer) => postMessage(a);

self.onmessage = async ({ data: { url, size, assets } }: MessageEvent<Ask>) => {
  try {
    const piece = async (from: number) => {
      const r = await fetch(`${url}?${from}-${Math.min(size, from + PIECE)}`);
      if (!r.ok) throw new Error(`Can't open the file: ${await r.text()}`);
      return new Uint8Array(await r.arrayBuffer());
    };
    const feeder = new DemFeeder();
    let next = piece(0);
    for (let at = 0; at < size; ) {
      const bytes = await next;
      if (!bytes.byteLength) throw new Error("The file got shorter while it was being read.");
      at += bytes.byteLength;
      // The next piece comes off the disk while this one is parsed.
      if (at < size) (next = piece(at)).catch(() => {});
      feeder.push(bytes);
      say({ done: at });
    }
    const state = feeder.finish();
    if (!state.players.length) throw new Error("It has no players in it.");
    say({ json: JSON.stringify(toMatch(state, assets)) });
  } catch (e) {
    say({ error: e instanceof Error ? e.message : String(e) });
  }
};
