// Keeps the game's network string tables (instancebaseline, userinfo, EntityNames, ...) up to date
// from the packets of a demo, so a DEM_FullPacket can carry a snapshot of them the way Valve's
// replays do: CDemoFullPacket { string_table = 1 (CDemoStringTables), packet = 2 (CDemoPacket) }.
// A seek point without the tables made the game drop the replay with "Netchan 'DEMO' closed
// unexpectedly: Buffer overflow" (2026-11-14).
//
// Tables are made by svc_CreateStringTable (44) and changed by svc_UpdateStringTable (45). Both
// carry a bit-packed list of entries (index step, optional key with a 32-key prefix history,
// optional value). Layout as in haste/demoparser2; checked against Valve's own FullPackets in
// test/string-tables.test.ts.

/** Raw snappy block (no framing), as Source 2 uses for compressed string table data. */
export function unsnappy(src: Uint8Array): Uint8Array {
  let at = 0;
  let length = 0;
  for (let shift = 0; ; shift += 7) {
    const b = src[at++]!;
    length += (b & 0x7f) * 2 ** shift;
    if (b < 0x80) break;
  }
  const out = new Uint8Array(length);
  let o = 0;
  while (at < src.length) {
    const tag = src[at++]!;
    const kind = tag & 3;
    if (kind === 0) {
      let len = tag >> 2;
      if (len >= 60) {
        const bytes = len - 59;
        len = 0;
        for (let i = 0; i < bytes; i++) len += src[at++]! * 2 ** (8 * i);
      }
      len += 1;
      out.set(src.subarray(at, at + len), o);
      at += len;
      o += len;
      continue;
    }
    let len: number;
    let offset: number;
    if (kind === 1) {
      len = ((tag >> 2) & 7) + 4;
      offset = ((tag >> 5) << 8) | src[at++]!;
    } else if (kind === 2) {
      len = (tag >> 2) + 1;
      offset = src[at]! | (src[at + 1]! << 8);
      at += 2;
    } else {
      len = (tag >> 2) + 1;
      offset = (src[at]! | (src[at + 1]! << 8) | (src[at + 2]! << 16)) + src[at + 3]! * 2 ** 24;
      at += 4;
    }
    if (offset === 0 || offset > o) throw new Error("Bad snappy copy offset");
    for (let i = 0; i < len; i++, o++) out[o] = out[o - offset]!;
  }
  if (o !== length) throw new Error("Snappy data shorter than its stated length");
  return out;
}

/** Reads Source 2 packet bits, least significant bit first. */
export class BitReader {
  bit = 0;
  readonly total: number;
  constructor(readonly buf: Uint8Array) {
    this.total = buf.byteLength * 8;
  }
  get left() {
    return this.total - this.bit;
  }
  bits(count: number): number {
    if (count > this.left) throw new Error("Read past the end of the packet");
    let value = 0;
    for (let i = 0; i < count; i++) {
      const b = this.bit + i;
      value += ((this.buf[b >> 3]! >> (b & 7)) & 1) * 2 ** i;
    }
    this.bit += count;
    return value;
  }
  skip(count: number) {
    if (count > this.left) throw new Error("Read past the end of the packet");
    this.bit += count;
  }
  flag(): boolean {
    return this.bits(1) === 1;
  }
  ubitvar(): number {
    const head = this.bits(6);
    const extra = ({ 0x10: 4, 0x20: 8, 0x30: 28 } as Record<number, number>)[head & 0x30];
    return extra ? (head & 15) + this.bits(extra) * 16 : head;
  }
  varuint(): number {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      const b = this.bits(8);
      value += (b & 0x7f) * 2 ** (7 * i);
      if (b < 0x80) return value;
    }
    throw new Error("Varint too long");
  }
  bytes(count: number): Uint8Array {
    if ((this.bit & 7) === 0) {
      if (count * 8 > this.left) throw new Error("Read past the end of the packet");
      const out = this.buf.slice(this.bit >> 3, (this.bit >> 3) + count);
      this.bit += count * 8;
      return out;
    }
    const out = new Uint8Array(count);
    for (let i = 0; i < count; i++) out[i] = this.bits(8);
    return out;
  }
  /** Null-terminated string. */
  string(): string {
    const chars: number[] = [];
    for (;;) {
      const c = this.bits(8);
      if (c === 0) break;
      chars.push(c);
    }
    return new TextDecoder().decode(Uint8Array.from(chars));
  }
}

/** Each net message in a packet's data: its type and protobuf body. */
export function* packetMessages(data: Uint8Array): Generator<{ type: number; body: Uint8Array }> {
  const r = new BitReader(data);
  while (r.left >= 8) {
    const type = r.ubitvar();
    const size = r.varuint();
    yield { type, body: r.bytes(size) };
  }
}

// ---- minimal protobuf reading and writing

type Field = { field: number; varint?: number; bytes?: Uint8Array };

function readVarint(b: Uint8Array, at: number): [number, number] {
  let value = 0;
  for (let i = 0; i < 10; i++) {
    const x = b[at + i]!;
    if (i < 8) value += (x & 0x7f) * 2 ** (7 * i);
    if (x < 0x80) return [value, i + 1];
  }
  throw new Error("Protobuf varint too long");
}

export function protoFields(b: Uint8Array): Field[] {
  const out: Field[] = [];
  let at = 0;
  while (at < b.length) {
    const [key, k] = readVarint(b, at);
    at += k;
    const field = Math.floor(key / 8);
    const wire = key & 7;
    if (wire === 0) {
      const [v, n] = readVarint(b, at);
      at += n;
      out.push({ field, varint: v });
    } else if (wire === 2) {
      const [len, n] = readVarint(b, at);
      at += n;
      out.push({ field, bytes: b.subarray(at, at + len) });
      at += len;
    } else if (wire === 5) at += 4;
    else if (wire === 1) at += 8;
    else throw new Error(`Unknown protobuf wire type ${wire}`);
  }
  return out;
}

const enc = new TextEncoder();
function varint(v: number): number[] {
  const out: number[] = [];
  while (v >= 0x80) {
    out.push((v % 0x80) | 0x80);
    v = Math.floor(v / 0x80);
  }
  out.push(v);
  return out;
}
class Proto {
  parts: Uint8Array[] = [];
  bytes(field: number, value: Uint8Array) {
    this.parts.push(Uint8Array.from([...varint(field * 8 + 2), ...varint(value.byteLength)]), value);
    return this;
  }
  string(field: number, value: string) {
    return this.bytes(field, enc.encode(value));
  }
  int(field: number, value: number) {
    this.parts.push(Uint8Array.from([...varint(field * 8), ...varint(value)]));
    return this;
  }
  done(): Uint8Array {
    const out = new Uint8Array(this.parts.reduce((n, p) => n + p.byteLength, 0));
    let at = 0;
    for (const p of this.parts) {
      out.set(p, at);
      at += p.byteLength;
    }
    return out;
  }
}

// ---- the tables

export const SVC_CREATE_STRING_TABLE = 44;
export const SVC_UPDATE_STRING_TABLE = 45;
export const SVC_CLEAR_ALL_STRING_TABLES = 51;

interface Entry {
  key: string;
  value: Uint8Array | null;
}

export interface StringTable {
  name: string;
  flags: number;
  userDataFixedSize: boolean;
  userDataSizeBits: number;
  varintBitCounts: boolean;
  entries: Entry[];
}

export class StringTables {
  tables: StringTable[] = [];

  /** Applies every string table message in one packet's data; other messages are skipped unread. */
  applyPacket(data: Uint8Array) {
    const r = new BitReader(data);
    while (r.left >= 8) {
      const type = r.ubitvar();
      const size = r.varuint();
      if (type === SVC_CREATE_STRING_TABLE || type === SVC_UPDATE_STRING_TABLE || type === SVC_CLEAR_ALL_STRING_TABLES) this.applyMessage(type, r.bytes(size));
      else r.skip(size * 8);
    }
  }

  applyMessage(type: number, body: Uint8Array) {
    if (type === SVC_CLEAR_ALL_STRING_TABLES) this.tables = [];
    else if (type === SVC_CREATE_STRING_TABLE) this.create(body);
    else if (type === SVC_UPDATE_STRING_TABLE) this.update(body);
  }

  private create(body: Uint8Array) {
    // CSVCMsg_CreateStringTable: name 1, num_entries 2, user_data_fixed_size 3, user_data_size 4,
    // user_data_size_bits 5, flags 6, string_data 7, uncompressed_size 8, data_compressed 9, using_varint_bitcounts 10
    const f = protoFields(body);
    const get = (n: number) => f.find((x) => x.field === n);
    const table: StringTable = {
      name: new TextDecoder().decode(get(1)?.bytes ?? new Uint8Array(0)),
      flags: get(6)?.varint ?? 0,
      userDataFixedSize: (get(3)?.varint ?? 0) !== 0,
      userDataSizeBits: get(5)?.varint ?? 0,
      varintBitCounts: (get(10)?.varint ?? 0) !== 0,
      entries: [],
    };
    this.tables.push(table);
    let data = get(7)?.bytes ?? new Uint8Array(0);
    if ((get(9)?.varint ?? 0) !== 0) data = unsnappy(data);
    readEntries(table, data, get(2)?.varint ?? 0);
  }

  private update(body: Uint8Array) {
    // CSVCMsg_UpdateStringTable: table_id 1, num_changed_entries 2, string_data 3
    const f = protoFields(body);
    const table = this.tables[f.find((x) => x.field === 1)?.varint ?? 0];
    if (!table) throw new Error("Update for a string table that doesn't exist");
    readEntries(table, f.find((x) => x.field === 3)?.bytes ?? new Uint8Array(0), f.find((x) => x.field === 2)?.varint ?? 0);
  }

  /** CDemoStringTables { repeated table_t tables = 1 }, table_t { table_name 1, items 2 { str 1, data 2 }, table_flags 4 }. */
  snapshot(): Uint8Array {
    const out = new Proto();
    for (const t of this.tables) {
      const table = new Proto().string(1, t.name);
      for (const e of t.entries) {
        const item = new Proto().string(1, e.key);
        if (e.value) item.bytes(2, e.value);
        table.bytes(2, item.done());
      }
      table.int(4, t.flags);
      out.bytes(1, table.done());
    }
    return out.done();
  }
}

function readEntries(table: StringTable, data: Uint8Array, count: number) {
  const r = new BitReader(data);
  const history: string[] = [];
  let index = -1;
  for (let i = 0; i < count; i++) {
    index += r.flag() ? 1 : r.varuint() + 2;
    let key: string | null = null;
    if (r.flag()) {
      if (r.flag()) {
        const pos = r.bits(5);
        const len = r.bits(5);
        const prefix = history[pos] ?? "";
        key = prefix.slice(0, len) + r.string();
      } else key = r.string();
      if (history.length >= 32) history.shift();
      history.push(key);
    }
    let value: Uint8Array | null = null;
    if (r.flag()) {
      if (table.userDataFixedSize) {
        const bits = table.userDataSizeBits;
        value = new Uint8Array(Math.ceil(bits / 8));
        for (let b = 0; b < bits; b += 8) value[b >> 3] = r.bits(Math.min(8, bits - b));
      } else {
        const compressed = (table.flags & 1) !== 0 ? r.flag() : false;
        const size = table.varintBitCounts ? r.ubitvar() : r.bits(17);
        value = r.bytes(size);
        if (compressed) value = unsnappy(value);
      }
    }
    while (table.entries.length <= index) table.entries.push({ key: "", value: null });
    const entry = table.entries[index]!;
    if (key !== null) entry.key = key;
    if (value !== null) entry.value = value;
  }
}
