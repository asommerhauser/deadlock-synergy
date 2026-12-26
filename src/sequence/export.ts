import { CanvasSource, Mp4OutputFormat, Output, StreamTarget, type StreamTargetChunk } from "mediabunny";
import { cancelExport, finishExport, startExport, writeExport } from "../app/backend";
import { FPS } from "../player/view";
import type { Stream } from "./stream";

// Saves a sequence as an MP4: draws it frame by frame, each encoded on the graphics card and written to disk as it goes,
// then has ffmpeg put the sound to it. It runs as fast as the videos decode, not at the speed they play.

/** Bits a second. About twice what the recordings have, as this is encoded a second time. */
const BITRATE = 28e6;
/** Seconds between frames that stand on their own, for jumping in the finished video. */
const KEYS = 2;

export interface Told {
  /** 0 to 1. */
  done: number;
  step: "picture" | "sound";
  /** Seconds left, once that can be told. */
  left: number | null;
}

/** Says where it was saved, or null when it was stopped. */
export async function exportVideo(stream: Stream, name: string, told: (t: Told) => void, stop: AbortSignal): Promise<string | null> {
  const total = stream.length;
  if (!total) throw new Error("There is nothing to export.");
  stream.pause();
  stream.busy = true;
  let output: Output | null = null;
  let finished = false;
  try {
    await startExport(name);
    const target = new StreamTarget(new WritableStream<StreamTargetChunk>({ write: ({ data, position }) => writeExport(data, position) }), { chunked: true, chunkSize: 8 * 2 ** 20 });
    output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
    const video = new CanvasSource(stream.canvas, { codec: "avc", bitrate: BITRATE, keyFrameInterval: KEYS, latencyMode: "quality", hardwareAcceleration: "prefer-hardware" });
    output.addVideoTrack(video, { frameRate: FPS });
    await output.start();
    stream.seek(0);
    const began = performance.now();
    for (let n = 0; n < total; n++) {
      await stream.render(n, () => stop.aborted);
      if (stop.aborted) return null;
      await video.add(n / FPS, 1 / FPS);
      if (n % 15 === 0) {
        const spent = (performance.now() - began) / 1000;
        told({ done: n / total, step: "picture", left: spent > 2 ? (spent / (n + 1)) * (total - n) : null });
      }
    }
    await output.finalize();
    if (stop.aborted) return null;
    told({ done: 1, step: "sound", left: null });
    const saved = await finishExport(total, stream.sound());
    finished = true;
    return saved;
  } finally {
    if (output && output.state !== "finalized") await output.cancel().catch(() => undefined);
    if (!finished) await cancelExport().catch(() => undefined);
    stream.busy = false;
    stream.seek(stream.frame);
  }
}
