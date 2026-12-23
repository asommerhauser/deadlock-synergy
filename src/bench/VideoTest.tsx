import { useEffect, useRef, useState } from "react";
import { FPS, View } from "../player/view";

// Can the browser engine play four 1080p60 views in step? Every view must have the same frame number before any
// is drawn, so views cannot drift apart: falling behind shows up as skipped or held frames instead.

interface PlayResult {
  speed: number;
  views: number;
  seconds: number;
  expected: number;
  drawn: number;
  /** Frames that should have been shown and never were. */
  skipped: number;
  /** Screen refreshes where the frame due wasn't decoded for every view. */
  held: number;
  worst_gap_ms: number;
  /** Gaps over three frames long: [seconds into the run, ms]. */
  hitches: [number, number][];
  draw_ms_p99: number;
}

const pct = (v: number[], p: number) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * p))] ?? 0;
const round = (n: number) => Math.round(n * 100) / 100;
const refresh = () => new Promise<number>((r) => requestAnimationFrame(r));

function draw(ctx: CanvasRenderingContext2D, views: View[], n: number) {
  const side = views.length > 1 ? 2 : 1;
  const w = ctx.canvas.width / side;
  const h = ctx.canvas.height / side;
  views.forEach((v, i) => {
    const frame = v.take(n);
    if (!frame) throw new Error(`View ${i + 1} lost frame ${n}`);
    ctx.drawImage(frame, (i % side) * w, Math.floor(i / side) * h, w, h);
  });
}

function check(views: View[]) {
  const bad = views.find((v) => v.error);
  if (bad) throw new Error(bad.error!);
}

/** Jumps every view to a frame and draws it. Resolves with how long that took, in ms. */
async function seek(ctx: CanvasRenderingContext2D, views: View[], n: number): Promise<number> {
  const start = performance.now();
  await new Promise<void>((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`Seek to ${n} timed out`)), 5000);
    for (const v of views) {
      v.onFrame = () => {
        if (views.every((x) => x.has(n))) {
          clearTimeout(timer);
          done();
        }
      };
      v.seek(n);
    }
  });
  for (const v of views) v.onFrame = () => {};
  check(views);
  draw(ctx, views, n);
  return performance.now() - start;
}

async function play(ctx: CanvasRenderingContext2D, views: View[], from: number, seconds: number, speed: number): Promise<PlayResult> {
  await seek(ctx, views, from);
  // Let the buffers fill, as pressing play after a pause would.
  await new Promise((r) => setTimeout(r, 200));
  const expected = Math.round(seconds * FPS * speed);
  const start = await refresh();
  let last = from;
  let lastAt = start;
  let drawn = 0;
  let skipped = 0;
  let held = 0;
  let worst = 0;
  const cost: number[] = [];
  const hitches: [number, number][] = [];
  for (;;) {
    const now = await refresh();
    check(views);
    const due = from + Math.floor(((now - start) / 1000) * FPS * speed);
    if (due >= from + expected) break;
    if (due === last) continue;
    // Not ready: show the newest frame every view does have.
    let n = due;
    while (n > last && !views.every((v) => v.has(n))) n--;
    if (n < due) held++;
    if (n === last) {
      // Lets the decoders move on past frames that are already late.
      for (const v of views) v.take(last);
      continue;
    }
    const t = performance.now();
    draw(ctx, views, n);
    cost.push(performance.now() - t);
    drawn++;
    skipped += n - last - 1;
    worst = Math.max(worst, now - lastAt);
    if (now - lastAt > (3000 / FPS) / Math.min(1, speed)) hitches.push([round((now - start) / 1000), round(now - lastAt)]);
    last = n;
    lastAt = now;
  }
  return { speed, views: views.length, seconds, expected, drawn, skipped, held, worst_gap_ms: round(worst), hitches, draw_ms_p99: round(pct(cost, 0.99)) };
}

async function seeks(ctx: CanvasRenderingContext2D, views: View[], times: number) {
  const took: number[] = [];
  // Spread over the clip and over the distance from a key frame, the same every run.
  for (let i = 0; i < times; i++) took.push(await seek(ctx, views, (i * 487 + 59) % (views[0]!.length - 60)));
  return { views: views.length, times, median_ms: round(pct(took, 0.5)), p95_ms: round(pct(took, 0.95)), worst_ms: round(Math.max(...took)) };
}

async function run(canvas: HTMLCanvasElement, say: (s: string) => void) {
  const ctx = canvas.getContext("2d", { alpha: false })!;
  say("Loading");
  const views = await Promise.all([1, 2, 3, 4].map((i) => View.load(`/test-media/view${i}.mp4`)));
  try {
    say("Measuring the screen");
    const t0 = await refresh();
    let t1 = t0;
    for (let i = 0; i < 120; i++) t1 = await refresh();
    const gl = document.createElement("canvas").getContext("webgl");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    const env = {
      agent: navigator.userAgent,
      gpu: info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : null,
      refresh_hz: round(120_000 / (t1 - t0)),
      canvas: [canvas.width, canvas.height],
      visible: document.visibilityState,
    };
    const plays: PlayResult[] = [];
    for (const [speed, seconds] of [[1, 10], [2, 5], [0.25, 3], [1, 10]] as const) {
      say(`Four views at ${speed}x`);
      plays.push(await play(ctx, views, 30, seconds, speed));
    }
    say("Jumping, four views");
    const jump4 = await seeks(ctx, views, 25);
    // To see by eye that all four really drew.
    const picture = canvas.toDataURL("image/jpeg", 0.8);
    say("Opening one view cold");
    const jump1 = await seeks(ctx, views.slice(0, 1), 25);
    return { ok: true, env, plays, jumps: [jump4, jump1], picture };
  } finally {
    for (const v of views) v.close();
  }
}

export function VideoTest() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState("");
  const [result, setResult] = useState<object | null>(null);
  const busy = useRef(false);

  const start = async () => {
    if (busy.current) return;
    busy.current = true;
    const out = await run(canvas.current!, setStatus).catch((e: unknown) => ({ ok: false, error: String(e) }));
    setResult({ ...out, picture: undefined });
    setStatus(out.ok ? "Done" : "Failed");
    if (import.meta.env.DEV) await fetch("/__results", { method: "POST", body: JSON.stringify(out, null, 2) });
    busy.current = false;
  };

  useEffect(() => {
    if (new URLSearchParams(location.search).has("auto")) void start();
  }, []);

  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-3 p-4">
      <header className="flex items-center gap-3">
        <h1 className="text-lg font-semibold">Four-view video test</h1>
        <button className="rounded bg-white/10 px-3 py-1 text-sm hover:bg-white/20" onClick={() => void start()}>Run</button>
        <span className="text-sm text-white/60">{status}</span>
      </header>
      <canvas ref={canvas} width={1920} height={1080} className="aspect-video w-full bg-black" />
      {result !== null && <pre className="overflow-auto text-xs">{JSON.stringify(result, null, 2)}</pre>}
    </main>
  );
}
