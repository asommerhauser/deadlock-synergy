// Turns a recorded Valve live broadcast (the fragments replay-test.ts saves) into a
// Source 2 .dem file the game can open with `playdemo`.
//
// Both carry the same demo commands; only the packaging differs:
// - Broadcast record: u8 command, i32 LE tick, u8 (always 0), u32 LE size, body
//   (haste_broadcast/src/demostream.rs, demofile-net HttpBroadcastReader.cs).
// - .dem record: uvarint command (| 64 when the body is snappy-compressed),
//   uvarint tick, uvarint size, body (haste_core/src/demofile.rs).
// - .dem file: "PBDEMS2\0", i32 LE offset of the DEM_FileInfo record, i32 LE
//   offset of the DEM_SpawnGroups record, then records.
//
// Bodies: SendTables and ClassInfo are already protobuf in a broadcast and copy
// straight over. Packet and SignonPacket bodies are the raw packet bits, which a
// .dem wraps in CDemoPacket { bytes data = 3 }. The setup fragment's records sit
// at tick -1 in .dem terms (demofile-net reads them with a -1 offset).
//
// Spawn groups (the map and its entity lumps): a broadcast pulls the server's
// CNETMsg_SpawnGroup_* messages out of the packets into DEM_SpawnGroups records,
// each a 6-bit sequence number followed by the message as a packet carries it
// (ubitvar type, varint size, protobuf). Valve re-sends them in later fragments
// for viewers who join late. A .dem keeps them inside the packets, so "packet"
// mode puts each one back into a packet, once. Without them the game waits
// forever for the map to load (seen in the game's console, 2026-11-14).
//
// Still guesses: whether a .dem needs a DEM_SyncTick after setup, and what the
// file header must say. See reports/Deadlock custom lobby demo capture.md.

/**
 * The GUID Counter-Strike 2 demos carry beside "valve_demo_2" (from memory; not read from a Deadlock
 * file). Without one the game reported the file version as all zeros.
 */
import { StringTables } from "./string-tables";

const DEMO_VERSION_GUID = "8e9d71ab-04a1-4c01-bb61-acfede27c046";

export const DEM = { Stop: 0, FileHeader: 1, FileInfo: 2, SyncTick: 3, SendTables: 4, ClassInfo: 5, StringTables: 6, Packet: 7, SignonPacket: 8, FullPacket: 13, SpawnGroups: 15 } as const;

export interface BroadcastRecord {
  command: number;
  tick: number;
  body: Uint8Array;
}

/**
 * What to do with the broadcast's DEM_SpawnGroups records: put each message back into a packet once
 * ("packet", the default), the same but every copy ("packet-all"), copy the records as they are,
 * wrap each in CDemoSpawnGroups, or leave them out.
 */
export type SpawnGroupMode = "packet" | "packet-all" | "raw" | "wrap" | "drop";

/**
 * What goes in the DEM_SpawnGroups record at the end of the file, the one the header points to. The
 * game queues the map from it before it reads any packet, and ignores packets until the map has
 * loaded, so an empty one hangs at the loading screen (seen 2026-11-14). CDemoSpawnGroups is
 * `repeated bytes msgs` holding more than one message type, so each entry must carry its type:
 * "message" writes it as a packet does (ubitvar type, varint size, protobuf); "protobuf" writes the
 * bare protobuf, in case that guess is wrong.
 */
export type SpawnGroupRecord = "message" | "protobuf" | "empty";

export interface DemOptions {
  spawnGroups?: SpawnGroupMode;
  spawnGroupRecord?: SpawnGroupRecord;
  /** Put a DEM_SyncTick between the setup records and the first game tick (default true). */
  syncTick?: boolean;
  /** Fields for the DEM_FileHeader record. */
  header?: {
    mapName?: string;
    buildNum?: number;
    patchVersion?: number;
    serverName?: string;
    gameDirectory?: string;
    /**
     * CDemoFileHeader.fullpackets_version. The game only seeks from DEM_FullPacket records when this is 2
     * (DEMOFILE_FULLPACKETS_VERSION); otherwise it says "fast skipping disabled" and a rewind reopens the
     * file, which fails ("CDemoFile::Open: file already open") and leaves playdemo broken until the game
     * restarts (seen 2026-11-14).
     */
    fullpacketsVersion?: number;
    /**
     * CDemoFileHeader allow_clientside_entities (8) and allow_clientside_particles (9). Valve's replays set
     * both (115163751); ours left them out and played without ability icons (138251136, 2026-11-15).
     * Default true.
     */
    allowClientside?: boolean;
    demoVersionName?: string;
    demoVersionGuid?: string;
    game?: string;
  };
  /** Ticks per second, for the playback time in DEM_FileInfo. */
  tps?: number;
  /**
   * Write DEM_FullPacket seek points (keyframe()), a DEM_StringTables record after the setup's
   * ClassInfo, and mark the header fullpackets_version 2, all laid out as in Valve's replays (checked
   * on 115163751). On by default: a file made this way played and rewound in the game (match
   * 137626231, 2026-11-14), where one without them broke playback on the first rewind.
   */
  keyframes?: boolean;
}

export interface DemSummary {
  bytes: number;
  records: number;
  packets: number;
  /** DEM_FullPacket records written (seek points). */
  keyframes: number;
  /** Seek points stopped partway because a packet's string table messages couldn't be read. */
  keyframesStopped?: boolean;
  firstTick: number | null;
  lastTick: number | null;
  spawnGroups: number;
  /** Spawn group messages put into packets (packet modes). */
  spawnGroupMessages: number;
  /** Spawn group records that didn't fit the usual shape and were left out of the packets instead of failing the file. */
  spawnGroupsSkipped: number;
  /** Packets whose tick isn't one more than the last packet's. */
  tickGaps: number;
}

/** Splits one fragment into its records; throws on bytes that don't fit the broadcast framing. */
export function readBroadcastFragment(bytes: Uint8Array): BroadcastRecord[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const records: BroadcastRecord[] = [];
  let at = 0;
  while (at < bytes.byteLength) {
    if (at + 6 > bytes.byteLength) throw new Error(`Truncated record header at byte ${at}`);
    const command = view.getUint8(at);
    const tick = view.getInt32(at + 1, true);
    // DEM_Stop ends the broadcast and may carry no size field (demofile-net stops reading there).
    if (command === DEM.Stop) {
      records.push({ command, tick, body: new Uint8Array(0) });
      break;
    }
    if (at + 10 > bytes.byteLength) throw new Error(`Truncated record header at byte ${at}`);
    const size = view.getUint32(at + 6, true);
    if (at + 10 + size > bytes.byteLength) throw new Error(`Record at byte ${at} runs past the end (${size} bytes)`);
    records.push({ command, tick, body: bytes.subarray(at + 10, at + 10 + size) });
    at += 10 + size;
  }
  return records;
}

// ---- protobuf and varint writing

class Bytes {
  private chunks: Uint8Array[] = [];
  length = 0;
  push(chunk: Uint8Array) {
    this.chunks.push(chunk);
    this.length += chunk.byteLength;
  }
  concat(): Uint8Array {
    const out = new Uint8Array(this.length);
    let at = 0;
    for (const chunk of this.chunks) {
      out.set(chunk, at);
      at += chunk.byteLength;
    }
    return out;
  }
}

export function uvarint(value: number): Uint8Array {
  // Ticks of -1 are written as the u32 0xFFFFFFFF (haste_core/src/demofile.rs).
  let v = value >>> 0;
  const out: number[] = [];
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return Uint8Array.from(out);
}

const utf8 = new TextEncoder();
const concat = (...parts: Uint8Array[]) => {
  const b = new Bytes();
  for (const p of parts) b.push(p);
  return b.concat();
};
const pbBytes = (field: number, value: Uint8Array) => concat(uvarint((field << 3) | 2), uvarint(value.byteLength), value);
const pbString = (field: number, value: string) => pbBytes(field, utf8.encode(value));
const pbInt = (field: number, value: number) => concat(uvarint(field << 3), uvarint(value));
const pbFloat = (field: number, value: number) => {
  const f = new Uint8Array(4);
  new DataView(f.buffer).setFloat32(0, value, true);
  return concat(uvarint((field << 3) | 5), f);
};

// ---- bit-level packet data (least significant bit first, as Source 2 packs it)

const bitAt = (buf: Uint8Array, bit: number) => (buf[bit >> 3]! >> (bit & 7)) & 1;

function readBits(buf: Uint8Array, bit: number, count: number): number {
  let value = 0;
  for (let i = 0; i < count; i++) value += bitAt(buf, bit + i) * 2 ** i;
  return value;
}

class BitWriter {
  private bytes: number[] = [];
  bits = 0;
  writeBit(b: number) {
    if ((this.bits & 7) === 0) this.bytes.push(0);
    if (b) this.bytes[this.bytes.length - 1]! |= 1 << (this.bits & 7);
    this.bits++;
  }
  /** Copies `count` bits of `buf` starting at bit `from`. */
  copy(buf: Uint8Array, from: number, count: number) {
    for (let i = 0; i < count; i++) this.writeBit(bitAt(buf, from + i));
  }
  done(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

/** Source 2's UBitVar at `at`: 6 bits, whose top two pick 0, 4, 8 or 28 more bits above the low four. Null past the end. */
function readUBitVar(buf: Uint8Array, at: number, total: number): { value: number; bits: number } | null {
  if (at + 6 > total) return null;
  const head = readBits(buf, at, 6);
  const extra = ({ 0x10: 4, 0x20: 8, 0x30: 28 } as Record<number, number>)[head & 0x30] ?? 0;
  if (at + 6 + extra > total) return null;
  if (!extra) return { value: head, bits: 6 };
  return { value: (head & 15) + readBits(buf, at + 6, extra) * 16, bits: 6 + extra };
}

/**
 * Where the net message sits in a broadcast DEM_SpawnGroups body: a ubitvar sequence number, then
 * a ubitvar message type, a varint size and that many bytes. The sequence number is a ubitvar too:
 * 6 bits up to 15, 10 from 16 on (game 11 on 2026-11-14 failed when this read it as a fixed 6 bits).
 * Null when the body doesn't fit that shape.
 */
export function spawnGroupMessage(body: Uint8Array): { sequence: number; type: number; bitStart: number; bitLength: number; bodyBitStart: number; size: number } | null {
  const total = body.byteLength * 8;
  const sequence = readUBitVar(body, 0, total);
  if (!sequence) return null;
  const start = sequence.bits;
  const typeVar = readUBitVar(body, start, total);
  if (!typeVar) return null;
  const type = typeVar.value;
  let at = start + typeVar.bits;
  let size = 0;
  for (let i = 0; ; i++) {
    if (i === 5 || at + 8 > total) return null;
    const b = readBits(body, at, 8);
    at += 8;
    size += (b & 0x7f) * 2 ** (7 * i);
    if (b < 0x80) break;
  }
  const bodyBitStart = at;
  at += size * 8;
  // Whatever follows must be padding, under a byte of it.
  if (at > total || total - at >= 8) return null;
  return { sequence: sequence.value, type, bitStart: start, bitLength: at - start, bodyBitStart, size };
}

/**
 * The bit where a packet's last net message ends (ubitvar type, varint size, bytes, until under a
 * byte is left); what follows is padding. The whole length when the bits don't split into messages.
 */
export function messagesEnd(data: Uint8Array): number {
  const total = data.byteLength * 8;
  let at = 0;
  while (total - at >= 8) {
    const type = readUBitVar(data, at, total);
    if (!type) return total;
    let next = at + type.bits;
    let size = 0;
    for (let i = 0; ; i++) {
      if (i === 5 || next + 8 > total) return total;
      const b = readBits(data, next, 8);
      next += 8;
      size += (b & 0x7f) * 2 ** (7 * i);
      if (b < 0x80) break;
    }
    next += size * 8;
    if (next > total) return total;
    at = next;
  }
  return at;
}

/** A cheap fingerprint, to send each re-sent spawn group message only once. */
function fingerprint(body: Uint8Array): string {
  let h = 0x811c9dc5;
  for (const b of body) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return `${body.byteLength}:${h}`;
}

/** CDemoFileHeader (demo.proto). Only demo_file_stamp is required. */
function fileHeader(h: NonNullable<DemOptions["header"]>): Uint8Array {
  const parts = [pbString(1, "PBDEMS2")];
  if (h.patchVersion !== undefined) parts.push(pbInt(2, h.patchVersion));
  if (h.serverName) parts.push(pbString(3, h.serverName));
  if (h.mapName) parts.push(pbString(5, h.mapName));
  if (h.gameDirectory) parts.push(pbString(6, h.gameDirectory));
  if (h.fullpacketsVersion !== undefined) parts.push(pbInt(7, h.fullpacketsVersion));
  if (h.allowClientside ?? true) parts.push(pbInt(8, 1), pbInt(9, 1));
  if (h.demoVersionName) parts.push(pbString(11, h.demoVersionName));
  if (h.demoVersionGuid) parts.push(pbString(12, h.demoVersionGuid));
  if (h.buildNum !== undefined) parts.push(pbInt(13, h.buildNum));
  if (h.game) parts.push(pbString(14, h.game));
  return concat(...parts);
}

/**
 * Writes a .dem from a recorded broadcast one fragment at a time, so a whole game never has to sit
 * in memory (a Worker has 128 MB; a 12-player game is ~300 MB). Feed it the setup fragment
 * ("start"), the first full snapshot, then every delta in order. Output goes to `sink` in chunks
 * of about `flushBytes`, starting with a 16-byte placeholder header; `finish()` writes the tail and
 * returns the real header, which the caller puts back at byte 0 (the two offsets it holds are only
 * known at the end).
 */
export class DemWriter {
  readonly summary: DemSummary = { bytes: 0, records: 0, packets: 0, keyframes: 0, firstTick: null, lastTick: null, spawnGroups: 0, spawnGroupMessages: 0, spawnGroupsSkipped: 0, tickGaps: 0 };
  private buf = new Bytes();
  private written = 0;
  /** Spawn group messages waiting to ride along at the front of the next game packet. */
  private pending: BitWriter | null = null;
  private seen = new Set<string>();
  /** Each distinct spawn group message, for the DEM_SpawnGroups record at the end. */
  private recorded = new Set<string>();
  private fileMsgs: Uint8Array[] = [];
  private started = false;
  private keyframes: boolean;
  /** The network string tables as of the last packet written, for seek points (keyframes only). */
  private tables: StringTables | null = null;
  private spawnMode: SpawnGroupMode;
  private recordMode: SpawnGroupRecord;

  constructor(
    private readonly sink: (chunk: Uint8Array) => void,
    private readonly options: DemOptions = {},
    private readonly flushBytes = 4 * 1024 * 1024,
  ) {
    this.spawnMode = options.spawnGroups ?? "packet";
    this.recordMode = options.spawnGroupRecord ?? "message";
    this.keyframes = options.keyframes ?? true;
    if (this.keyframes) this.tables = new StringTables();
  }

  /** Bytes handed to the sink so far, plus what is still buffered: the offset of the next record. */
  private get offset() {
    return this.written + this.buf.length;
  }

  private flush(force = false) {
    if (this.buf.length === 0 || (!force && this.buf.length < this.flushBytes)) return;
    const chunk = this.buf.concat();
    this.buf = new Bytes();
    this.written += chunk.byteLength;
    this.sink(chunk);
  }

  private write(command: number, tick: number, body: Uint8Array) {
    this.buf.push(concat(uvarint(command), uvarint(tick), uvarint(body.byteLength)));
    this.buf.push(body);
    this.summary.records++;
    this.flush();
  }

  /** The setup fragment ("/<signup>/start"); its records sit at tick -1. */
  start(setup: Uint8Array) {
    if (this.started) throw new Error("start() was already called");
    this.started = true;
    const head = new Uint8Array(16);
    head.set(utf8.encode("PBDEMS2\0"));
    this.buf.push(head);
    this.write(
      DEM.FileHeader,
      -1,
      fileHeader({
        demoVersionName: "valve_demo_2",
        demoVersionGuid: DEMO_VERSION_GUID,
        game: "citadel",
        mapName: "start",
        ...(this.keyframes ? { fullpacketsVersion: 2 } : {}),
        ...this.options.header,
      }),
    );
    for (const r of readBroadcastFragment(setup)) this.add(r, -1);
    if (this.options.syncTick ?? true) this.write(DEM.SyncTick, -1, new Uint8Array(0));
  }

  /** One full or delta fragment, in broadcast order. */
  push(fragment: Uint8Array) {
    if (!this.started) throw new Error("Call start() with the setup fragment first");
    for (const r of readBroadcastFragment(fragment)) this.add(r, r.tick);
  }

  /**
   * A full snapshot fragment as a seek point. The game rewinds and skips from the nearest one; with
   * none, a rewind reopens the file, which fails and breaks playback until the game restarts. Valve
   * writes CDemoFullPacket { string_table = 1 (network string tables), packet = 2 (the entity
   * snapshot) } right after the packet that carries the same game tick, and gives it that record's
   * tick. In a broadcast the snapshot of fragment n is the state after the last packet of fragment
   * n - 1 (a delta record labelled T carries game tick T + 1 and builds on T), so call this after
   * pushing everything before delta n: after push(full) at the start or after a gap, otherwise straight
   * after delta n - 1. Written after a later packet, a seek leaves the game on a state the next delta
   * doesn't build on, and it crashed (2026-11-14). False when keyframes are off or the fragment has no packet.
   */
  keyframe(fragment: Uint8Array): boolean {
    if (!this.started) throw new Error("Call start() with the setup fragment first");
    if (!this.tables) return false;
    const packet = readBroadcastFragment(fragment).find((r) => r.command === DEM.Packet);
    if (!packet) return false;
    this.write(DEM.FullPacket, this.summary.lastTick ?? packet.tick, concat(pbBytes(1, this.tables.snapshot()), pbBytes(2, pbBytes(3, packet.body))));
    this.summary.keyframes++;
    return true;
  }

  /** Keeps the string tables current; a packet they can't be read from turns seek points off rather than failing the file. */
  private track(data: Uint8Array) {
    if (!this.tables) return;
    try {
      this.tables.applyPacket(data);
    } catch {
      this.tables = null;
      this.summary.keyframesStopped = true;
    }
  }

  /** Writes the end of the file and returns the 16-byte header to put at byte 0. */
  finish(): Uint8Array {
    const s = this.summary;
    const endTick = s.lastTick ?? 0;
    if (this.pending) this.write(DEM.Packet, endTick, pbBytes(3, this.pending.done()));
    this.pending = null;
    this.write(DEM.Stop, endTick, new Uint8Array(0));
    const fileInfoOffset = this.offset;
    const ticks = s.firstTick === null ? 0 : endTick - s.firstTick;
    this.write(DEM.FileInfo, endTick, concat(pbFloat(1, ticks / (this.options.tps ?? 64)), pbInt(2, ticks), pbInt(3, s.packets)));
    // CDemoSpawnGroups { repeated bytes msgs = 3 }: what the game loads the map from.
    const spawnGroupsOffset = this.offset;
    this.write(DEM.SpawnGroups, endTick, this.recordMode === "empty" ? new Uint8Array(0) : concat(...this.fileMsgs.map((m) => pbBytes(3, m))));
    this.flush(true);
    s.bytes = this.written;
    const head = new Uint8Array(16);
    head.set(utf8.encode("PBDEMS2\0"));
    const view = new DataView(head.buffer);
    view.setInt32(8, fileInfoOffset, true);
    view.setInt32(12, spawnGroupsOffset, true);
    return head;
  }

  private add(r: BroadcastRecord, tick: number) {
    const s = this.summary;
    switch (r.command) {
      case DEM.Stop:
        return; // written once, at the end
      case DEM.Packet:
      case DEM.SignonPacket: {
        let data = r.body;
        if (this.pending && r.command === DEM.Packet) {
          // Only the packet's messages, not its padding: the padding plus ours can add up to a whole byte, which
          // the game reads as one more message and drops the replay ("Netchan 'DEMO' closed unexpectedly: Buffer
          // overflow", match 137626231, 2026-11-14).
          this.pending.copy(r.body, 0, messagesEnd(r.body));
          data = this.pending.done();
          this.pending = null;
        }
        this.write(r.command, tick, pbBytes(3, data));
        this.track(data);
        if (r.command === DEM.Packet) {
          if (s.lastTick !== null && tick !== s.lastTick && tick !== s.lastTick + 1) s.tickGaps++;
          s.packets++;
          s.firstTick ??= tick;
          s.lastTick = tick;
        }
        return;
      }
      case DEM.SpawnGroups: {
        s.spawnGroups++;
        const msg = spawnGroupMessage(r.body);
        // Re-sends differ only in their padding bits, so compare the message itself.
        const own = new BitWriter();
        if (msg) own.copy(r.body, msg.bitStart, msg.bitLength);
        const key = fingerprint(own.done());
        if (msg && !this.recorded.has(key)) {
          this.recorded.add(key);
          const bare = new BitWriter();
          bare.copy(r.body, msg.bodyBitStart, msg.size * 8);
          this.fileMsgs.push(this.recordMode === "protobuf" ? bare.done() : own.done());
        }
        if (this.spawnMode === "drop") return;
        if (this.spawnMode === "raw" || this.spawnMode === "wrap") {
          this.write(r.command, tick, this.spawnMode === "wrap" ? pbBytes(3, r.body) : r.body);
          return;
        }
        if (!msg) {
          // Not a sequence number plus one net message. None is known; if one turns up, a replay that may
          // miss one spawn group update beats no replay, so leave it out and count it (the run log says so).
          s.spawnGroupsSkipped++;
          return;
        }
        if (this.spawnMode === "packet" && this.seen.has(key)) return;
        this.seen.add(key);
        s.spawnGroupMessages++;
        if (tick < 0) {
          // During setup: its own signon packet, in the order the server sent it.
          const bits = new BitWriter();
          bits.copy(r.body, msg.bitStart, msg.bitLength);
          const data = bits.done();
          this.write(DEM.SignonPacket, -1, pbBytes(3, data));
          this.track(data);
        } else {
          this.pending ??= new BitWriter();
          this.pending.copy(r.body, msg.bitStart, msg.bitLength);
        }
        return;
      }
      default:
        // SendTables, ClassInfo and anything else already arrive as protobuf.
        this.write(r.command, tick, r.body);
        // Valve's setup has the string tables as they stand right after ClassInfo.
        if (r.command === DEM.ClassInfo && tick < 0 && this.tables) this.write(DEM.StringTables, -1, this.tables.snapshot());
    }
  }
}

/**
 * The whole .dem in memory, for tests and small recordings; DemWriter streams it instead. The first
 * fragment is the full snapshot to start from, and also becomes the first seek point.
 */
export function broadcastToDem(setup: Uint8Array, fragments: Uint8Array[], options: DemOptions = {}): { dem: Uint8Array; summary: DemSummary } {
  const out = new Bytes();
  const writer = new DemWriter((chunk) => out.push(chunk), options);
  writer.start(setup);
  fragments.forEach((fragment, i) => {
    writer.push(fragment);
    if (i === 0) writer.keyframe(fragment);
  });
  const head = writer.finish();
  const dem = out.concat();
  dem.set(head, 0);
  return { dem, summary: writer.summary };
}

// ---- reading a .dem back, to check what we wrote

function readUvarint(bytes: Uint8Array, at: number): [number, number] {
  let value = 0;
  let shift = 0;
  for (let i = 0; i < 5; i++) {
    if (at + i >= bytes.byteLength) throw new Error(`Varint runs past the end at byte ${at}`);
    const b = bytes[at + i]!;
    value |= (b & 0x7f) << shift;
    if (b < 0x80) return [value >>> 0, i + 1];
    shift += 7;
  }
  throw new Error(`Varint too long at byte ${at}`);
}

export interface DemRecord {
  command: number;
  compressed: boolean;
  tick: number;
  offset: number;
  body: Uint8Array;
}

/** Reads every record of a .dem the way haste's DemoFile does; throws on anything malformed. */
export function readDem(dem: Uint8Array): { fileInfoOffset: number; spawnGroupsOffset: number; records: DemRecord[] } {
  if (new TextDecoder().decode(dem.subarray(0, 8)) !== "PBDEMS2\0") throw new Error("Missing PBDEMS2 stamp");
  const view = new DataView(dem.buffer, dem.byteOffset, dem.byteLength);
  const fileInfoOffset = view.getInt32(8, true);
  const spawnGroupsOffset = view.getInt32(12, true);
  const records: DemRecord[] = [];
  let at = 16;
  while (at < dem.byteLength) {
    const offset = at;
    const [raw, a] = readUvarint(dem, at);
    const [tick, b] = readUvarint(dem, at + a);
    const [size, c] = readUvarint(dem, at + a + b);
    at += a + b + c;
    if (at + size > dem.byteLength) throw new Error(`Record at ${offset} runs past the end`);
    records.push({ command: raw & ~64, compressed: (raw & 64) !== 0, tick: tick | 0, offset, body: dem.subarray(at, at + size) });
    at += size;
  }
  return { fileInfoOffset, spawnGroupsOffset, records };
}

/** The data field of a CDemoPacket, or null when the body isn't exactly one field 3. */
export function unwrapPacket(body: Uint8Array): Uint8Array | null {
  if (body[0] !== 0x1a) return null;
  const [len, n] = readUvarint(body, 1);
  return 1 + n + len === body.byteLength ? body.subarray(1 + n) : null;
}

/**
 * The message types in a packet's data (ubitvar type, varint size, bytes, until
 * under a byte is left), or null when the bits don't split cleanly into messages.
 */
export function packetMessageTypes(data: Uint8Array): number[] | null {
  const total = data.byteLength * 8;
  const types: number[] = [];
  let at = 0;
  while (total - at >= 8) {
    let type = readBits(data, at, 6);
    at += 6;
    const extra = { 0x10: 4, 0x20: 8, 0x30: 28 }[type & 0x30];
    if (extra) {
      if (at + extra > total) return null;
      type = (type & 15) | (readBits(data, at, extra) << 4);
      at += extra;
    }
    let size = 0;
    for (let i = 0; ; i++) {
      if (i === 5 || at + 8 > total) return null;
      const b = readBits(data, at, 8);
      at += 8;
      size += (b & 0x7f) * 2 ** (7 * i);
      if (b < 0x80) break;
    }
    at += size * 8;
    if (at > total) return null;
    types.push(type);
  }
  return types;
}
