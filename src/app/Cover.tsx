import { useEffect, useRef, useState } from "react";
import { assets, listRecorded } from "./backend";
import { library } from "./library";
import { MAP_ICONS, mapIcon } from "../map/site/app/map/icons";
import type { Deck } from "../workspace/deck";
import { picturesLoading } from "../workspace/overlay";

// One wait over a screen that is being put together, so it is seen all at once instead of piece by piece.

/** How often it looks, in ms, and how many looks in a row have to find nothing missing: what has just come can ask for more. */
const EVERY = 50;
const STILL = 3;

/** On what stands in for something that isn't there yet. A cover waits for them to be gone. */
export const loading = { "data-loading": "" } as const;

const complete = () => !document.querySelector("[data-loading]") && [...document.images].every((i) => i.complete || i.loading === "lazy");

/** Hides what is under it until `ready` says so and nothing in it is still loading, or for `most` ms, so something that never comes doesn't keep the rest from being used. */
export function Cover({ text, ready, most, done }: { text: string; ready: () => boolean; most: number; done?: () => void }) {
  const [up, setUp] = useState(true);
  const now = useRef({ ready, done });
  now.current = { ready, done };
  useEffect(() => {
    if (!up) return;
    const since = performance.now();
    let still = 0;
    const timer = setInterval(() => {
      still = now.current.ready() && complete() ? still + 1 : 0;
      if (still >= STILL || performance.now() - since > most) {
        setUp(false);
        now.current.done?.();
      }
    }, EVERY);
    // Nothing that can't be seen is to be played or cut.
    const keys = (e: KeyboardEvent) => {
      e.stopPropagation();
      e.preventDefault();
    };
    addEventListener("keydown", keys, true);
    return () => {
      clearInterval(timer);
      removeEventListener("keydown", keys, true);
    };
  }, [up]);
  if (!up) return null;
  return (
    <div role="status" className="fixed inset-0 z-[100] grid place-content-center bg-[#161719] text-[15px] text-[#d9dbde]" style={{ fontFamily: '"Segoe UI Variable Text", "Segoe UI", sans-serif' }}>
      <p>{text}</p>
    </div>
  );
}

/** Once it is loaded, or can't be. */
const picture = (url: string | null | undefined) => new Promise<void>((done) => {
  if (!url) return done();
  const img = new Image();
  img.onload = img.onerror = () => done();
  img.src = url;
});
const within = (ms: number, all: Promise<unknown>) => Promise.race([all.catch(() => undefined), new Promise((done) => setTimeout(done, ms))]);

/** How long the site is waited for, for the names of the teams and players, in ms. */
const SITE_MS = 4000;
/** What a match needs that isn't in the page: the map's pictures, the names, and what is recorded of it. */
function gather(deck: Deck, file: string) {
  const heroes = assets().then((a) => Promise.all(deck.match.raw.players.map((p) => picture(a.heroes.find((h) => h.id === p.hero_id)?.images.icon_image_small_webp))));
  return Promise.allSettled([
    heroes,
    document.fonts.ready,
    listRecorded(file),
    within(SITE_MS, library.named(file)),
    ...["/maps/midtown.webp", ...MAP_ICONS.map(mapIcon), ...deck.match.players.map((p) => p.portrait)].map(picture),
  ]);
}

/** Over the workspace until the match, its recordings and its pictures are all there. */
export function MatchCover({ deck, file }: { deck: Deck; file: string }) {
  const got = useRef(false);
  useEffect(() => {
    let here = true;
    void gather(deck, file).then(() => here && (got.current = true));
    return () => void (here = false);
  }, [deck, file]);
  return <Cover text="Opening the match" ready={() => got.current && !deck.loading && deck.settled && !picturesLoading()} most={15_000} />;
}
