import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input, UrlSource } from "mediabunny";
import { Sound } from "./sound";

export const FPS = 60;
/** Decoded frames held ahead per view. Each is a graphics card surface, and decoders own only a small pool of them. */
const AHEAD = 8;

/** One player's video: hands out the decoded frame for a frame number. */
export class View {
  private decoder!: VideoDecoder;
  private ready = new Map<number, VideoFrame>();
  private next = 0;
  private wanted = 0;
  private flushed = false;
  error: string | null = null;
  /** Whether it is the recording of another clip, which has all of this one. */
  lent = false;
  /** The clip's frame its recording starts on: before 0 when that was before the clip does. */
  begins = 0;
  /** Frames of the clip in the middle of it that nothing is recorded of yet, `to` not included. They are among the cuts. */
  gaps: [number, number][] = [];
  /** Called whenever a frame comes out of the decoder. */
  onFrame: () => void = () => {};

  private constructor(
    private chunks: EncodedVideoChunk[],
    private config: VideoDecoderConfig,
    /** The video's frame that is the clip's first. Negative when the clip starts before the recording. */
    readonly start: number,
    /** Frames of the clip it has. What the video has after them doesn't count. */
    readonly length: number,
    /** Null in recordings made before sound was. */
    readonly sound: Sound | null,
    /** Frames of the clip that were left out, `to` not included. They are black. */
    private readonly cuts: [number, number][],
    /** The first frame of the clip that was recorded: not 0 when the clip starts earlier since, or only the part it was extended by was recorded. Nothing or black before it, which is one of the cuts. */
    readonly since: number,
  ) {
    this.open();
  }

  /** `start`: the video's frame that is the clip's first. */
  static async load(from: string | Blob, start = 0, length = Infinity, cuts: [number, number][] = [], since = 0): Promise<View> {
    const input = new Input({ source: typeof from === "string" ? new UrlSource(from) : new BlobSource(from), formats: ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    const config = await track?.getDecoderConfig();
    if (!track || !config) throw new Error("There is no playable video in the recording");
    const chunks: EncodedVideoChunk[] = [];
    // Kept in memory for now. Compressed, so about 35 MB for 30 seconds.
    for await (const packet of new EncodedPacketSink(track).packets()) chunks.push(packet.toEncodedVideoChunk());
    const sound = typeof from !== "string" && (await input.getPrimaryAudioTrack()) ? new Sound(from) : null;
    return new View(chunks, { ...config, hardwareAcceleration: "prefer-hardware", optimizeForLatency: true }, start, Math.min(length, chunks.length - start), sound, cuts, since);
  }

  private open() {
    const decoder: VideoDecoder = new VideoDecoder({
      output: (frame) => {
        const n = Math.round((frame.timestamp * FPS) / 1e6) - this.start;
        // Late output of a decoder a seek replaced, or lead-in from the key frame before the one wanted.
        if (decoder !== this.decoder || n < this.wanted) frame.close();
        else {
          this.ready.get(n)?.close();
          this.ready.set(n, frame);
        }
        this.pump();
        this.onFrame();
      },
      error: (e) => {
        if (decoder === this.decoder) this.error = e.message;
      },
    });
    decoder.configure(this.config);
    this.decoder = decoder;
  }

  private pump() {
    if (this.decoder.state !== "configured") return;
    while (this.next < this.chunks.length && this.ready.size + this.decoder.decodeQueueSize < AHEAD) this.decoder.decode(this.chunks[this.next++]!);
    if (this.next >= this.chunks.length && !this.flushed) {
      this.flushed = true;
      this.decoder.flush().catch(() => {}); // Rejects when a seek closes the decoder first.
    }
  }

  seek(n: number) {
    this.clear();
    // One that failed has closed itself.
    if (this.decoder.state !== "closed") this.decoder.close();
    this.error = null;
    this.wanted = n;
    this.flushed = false;
    this.next = Math.max(0, Math.min(n + this.start, this.chunks.length - 1));
    while (this.next > 0 && this.chunks[this.next]!.type !== "key") this.next--;
    this.open();
    this.pump();
  }

  /** Whether there is a picture of a frame of the clip: it was recorded, and not left out. */
  shows(n: number) {
    return n < this.length && !this.cuts.some(([from, to]) => n >= from && n < to);
  }

  /** The first frame from this one on that wasn't left out. */
  after(n: number) {
    return this.cuts.find(([from, to]) => n >= from && n < to)?.[1] ?? n;
  }

  /** Whether a frame is there to be shown. Before the video begins there is nothing to wait for. */
  has(n: number) {
    return n + this.start < 0 || this.ready.has(n);
  }

  /** The frame, still owned by the view. Frames before it are let go. */
  take(n: number): VideoFrame | undefined {
    this.wanted = n;
    for (const [k, f] of this.ready)
      if (k < n) {
        f.close();
        this.ready.delete(k);
      }
    this.pump();
    return this.ready.get(n);
  }

  private clear() {
    for (const f of this.ready.values()) f.close();
    this.ready.clear();
  }

  close() {
    this.sound?.close();
    this.clear();
    if (this.decoder.state !== "closed") this.decoder.close();
  }
}
