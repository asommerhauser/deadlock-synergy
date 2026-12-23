import { ALL_FORMATS, EncodedPacketSink, Input, UrlSource } from "mediabunny";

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
  /** Called whenever a frame comes out of the decoder. */
  onFrame: () => void = () => {};

  private constructor(
    private chunks: EncodedVideoChunk[],
    private config: VideoDecoderConfig,
  ) {
    this.open();
  }

  static async load(url: string): Promise<View> {
    const input = new Input({ source: new UrlSource(url), formats: ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    const config = await track?.getDecoderConfig();
    if (!track || !config) throw new Error(`No playable video in ${url}`);
    const chunks: EncodedVideoChunk[] = [];
    // Kept in memory for now. Compressed, so about 35 MB for 30 seconds.
    for await (const packet of new EncodedPacketSink(track).packets()) chunks.push(packet.toEncodedVideoChunk());
    return new View(chunks, { ...config, hardwareAcceleration: "prefer-hardware", optimizeForLatency: true });
  }

  get length() {
    return this.chunks.length;
  }

  private open() {
    const decoder: VideoDecoder = new VideoDecoder({
      output: (frame) => {
        const n = Math.round((frame.timestamp * FPS) / 1e6);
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
    this.next = n;
    while (this.next > 0 && this.chunks[this.next]!.type !== "key") this.next--;
    this.open();
    this.pump();
  }

  has(n: number) {
    return this.ready.has(n);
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
    this.clear();
    if (this.decoder.state !== "closed") this.decoder.close();
  }
}
