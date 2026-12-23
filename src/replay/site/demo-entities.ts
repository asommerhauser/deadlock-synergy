// Reads the game's entities (players, troopers, camps, towers, ...) out of a demo's packets, whether
// they come from a recorded broadcast or a .dem file. lib/broadcast-dem.ts only repackages those
// packets; this decodes what is inside them, which the game-state timeline (lib/game-state.ts) is
// built from.
//
// The pieces, as every Source 2 demo carries them:
// - DEM_SendTables: CSVCMsg_FlattenedSerializer, the schema: every class's fields with their types
//   and how each is packed.
// - DEM_ClassInfo: class id -> class name.
// - String table "instancebaseline": per class, the field values a new entity starts from.
// - svc_PacketEntities (55), one per tick: for each changed entity a header (create, update,
//   leave, delete), then a Huffman-coded list of field paths, then that many packed values.
//
// Nothing here is generated from a fixed schema: decoders are picked from each field's type and
// encoder strings at run time (as haste and manta do), so a game update that adds fields keeps
// working. A value can only be skipped by decoding it, so every field is decoded; only the classes
// and fields the caller asks for are kept.
import { StringTables } from "./string-tables";

// ---- bits

/** Packet bits, least significant first; reads up to 32 at a time from a 4-5 byte window. */
export class Bits {
  pos = 0;
  readonly total: number;
  constructor(readonly buf: Uint8Array) {
    this.total = buf.byteLength * 8;
  }
  read(n: number): number {
    const buf = this.buf;
    const at = this.pos >> 3;
    const shift = this.pos & 7;
    this.pos += n;
    const low = ((buf[at]! | (buf[at + 1]! << 8) | (buf[at + 2]! << 16) | (buf[at + 3]! << 24)) >>> shift) >>> 0;
    if (shift + n <= 32) return n === 32 ? low : low & ((1 << n) - 1);
    const high = (buf[at + 4]! << (32 - shift)) >>> 0;
    const v = (low | high) >>> 0;
    return n === 32 ? v : v & ((1 << n) - 1);
  }
  /** The next `count` bytes; a view when they sit on a byte boundary, else a shifted copy. */
  bytes(count: number): Uint8Array {
    const at = this.pos >> 3;
    const shift = this.pos & 7;
    this.pos += count * 8;
    if (shift === 0) return this.buf.subarray(at, at + count);
    const buf = this.buf;
    const out = new Uint8Array(count);
    const up = 8 - shift;
    for (let i = 0; i < count; i++) out[i] = (buf[at + i]! >> shift) | (buf[at + i + 1]! << up);
    return out;
  }
  bool(): boolean {
    const b = (this.buf[this.pos >> 3]! >> (this.pos & 7)) & 1;
    this.pos++;
    return b === 1;
  }
  ubitvar(): number {
    const head = this.read(6);
    switch (head & 0x30) {
      case 0x10:
        return (head & 15) | (this.read(4) << 4);
      case 0x20:
        return (head & 15) | (this.read(8) << 4);
      case 0x30:
        return ((head & 15) | (this.read(28) << 4)) >>> 0;
      default:
        return head;
    }
  }
  /** The field path flavour: a run of flag bits picks 2, 4, 10, 17 or 31 bits. */
  ubitvarfp(): number {
    if (this.bool()) return this.read(2);
    if (this.bool()) return this.read(4);
    if (this.bool()) return this.read(10);
    if (this.bool()) return this.read(17);
    return this.read(31);
  }
  /** The low 32 bits of a varint; a longer one (a 64-bit id sent as a plain varint) is still read to its end. */
  varuint32(): number {
    let value = 0;
    for (let shift = 0; shift < 70; shift += 7) {
      const b = this.read(8);
      if (shift < 35) value |= (b & 0x7f) << shift;
      if (b < 0x80) break;
    }
    return value >>> 0;
  }
  varint32(): number {
    const v = this.varuint32();
    return (v >>> 1) ^ -(v & 1);
  }
  /** A number while it fits a double exactly, else a bigint (Steam IDs). */
  varuint64(): number | bigint {
    let low = 0;
    let high = 0;
    for (let i = 0; i < 10; i++) {
      const b = this.read(8);
      const part = b & 0x7f;
      if (i < 4) low |= part << (7 * i);
      else if (i === 4) {
        low |= (part & 15) << 28;
        high |= part >> 4;
      } else high |= part << (7 * i - 32);
      if (b < 0x80) break;
    }
    return wide(low >>> 0, high >>> 0);
  }
  fixed64(): number | bigint {
    const low = this.read(32);
    const high = this.read(32);
    return wide(low, high);
  }
  float(): number {
    scratchU32[0] = this.read(32);
    return scratchF32[0]!;
  }
  string(): string {
    let out = "";
    let plain = true;
    const bytes: number[] = [];
    for (;;) {
      const c = this.read(8);
      if (c === 0) break;
      if (c >= 0x80) plain = false;
      bytes.push(c);
      if (this.pos > this.total) throw new Error("String runs past the end");
    }
    if (plain) {
      for (const c of bytes) out += String.fromCharCode(c);
      return out;
    }
    return utf8.decode(Uint8Array.from(bytes));
  }
  /** Source's "coord": optional whole and fraction parts, 14 and 5 bits. */
  coord(): number {
    const hasInt = this.read(1);
    const hasFract = this.read(1);
    if (!hasInt && !hasFract) return 0;
    const negative = this.bool();
    const whole = hasInt ? this.read(14) + 1 : 0;
    const fract = hasFract ? this.read(5) : 0;
    const v = whole + fract / 32;
    return negative ? -v : v;
  }
  normal(): number {
    const negative = this.bool();
    const v = this.read(11) / 2047;
    return negative ? -v : v;
  }
}

const utf8 = new TextDecoder();
const scratchF32 = new Float32Array(1);
const scratchU32 = new Uint32Array(scratchF32.buffer);
const wide = (low: number, high: number): number | bigint => (high < 0x200000 ? high * 4294967296 + low : (BigInt(high) << 32n) | BigInt(low));

// ---- protobuf, just enough to read the schema and the entity message

interface PField {
  n: number;
  /** Varint value, or the raw 32 bits of a fixed32. */
  v: number;
  b: Uint8Array | null;
  f32: number;
}

function proto(buf: Uint8Array): PField[] {
  const out: PField[] = [];
  let at = 0;
  const varint = () => {
    let value = 0;
    for (let i = 0; i < 10; i++) {
      const x = buf[at++]!;
      if (i < 7) value += (x & 0x7f) * 2 ** (7 * i);
      if (x < 0x80) return value;
    }
    throw new Error("Protobuf varint too long");
  };
  while (at < buf.length) {
    const key = varint();
    const n = Math.floor(key / 8);
    const wire = key & 7;
    if (wire === 0) out.push({ n, v: varint(), b: null, f32: 0 });
    else if (wire === 2) {
      const len = varint();
      out.push({ n, v: 0, b: buf.subarray(at, at + len), f32: 0 });
      at += len;
    } else if (wire === 5) {
      const bits = (buf[at]! | (buf[at + 1]! << 8) | (buf[at + 2]! << 16) | (buf[at + 3]! << 24)) >>> 0;
      scratchU32[0] = bits;
      out.push({ n, v: bits, b: null, f32: scratchF32[0]! });
      at += 4;
    } else if (wire === 1) at += 8;
    else throw new Error(`Unknown protobuf wire type ${wire}`);
  }
  return out;
}

const text = (b: Uint8Array | null | undefined) => (b ? utf8.decode(b) : "");

// ---- the schema

export type Decoder = (r: Bits) => unknown;

const enum Model {
  Simple,
  FixedArray,
  /** A pointer to one nested serializer: a present flag, then its fields. */
  FixedTable,
  /** A vector of plain values: a length, then elements. */
  VarArray,
  /** A vector of nested serializers: a length, then each element's fields. */
  VarTable,
}

export interface Field {
  name: string;
  type: string;
  base: string;
  generic: string | null;
  bitCount: number;
  low: number | null;
  high: number | null;
  flags: number;
  encoder: string;
  serializer: Serializer | null;
  polymorphic: number;
  model: Model;
  decoder: Decoder;
  child: Decoder;
}

export interface Serializer {
  name: string;
  fields: Field[];
}

const f32 = Math.fround;

/** Valve's quantized float (QuantizedFloatDecoder in manta, haste): which flag bits precede the value depends on the range and step, so the setup has to match bit for bit. */
function quantized(bitCount: number, flagsIn: number, lowIn: number | null, highIn: number | null): Decoder {
  let flags = flagsIn;
  let low = f32(lowIn ?? 0);
  let high = f32(highIn ?? 1);
  let bits = bitCount;
  const ROUNDDOWN = 1;
  const ROUNDUP = 2;
  const ZERO = 4;
  const INTEGERS = 8;
  if (flags) {
    if ((low === 0 && flags & ROUNDDOWN) || (high === 0 && flags & ROUNDUP)) flags &= ~ZERO;
    if (low === 0 && flags & ZERO) flags = (flags | ROUNDDOWN) & ~ZERO;
    if (high === 0 && flags & ZERO) flags = (flags | ROUNDUP) & ~ZERO;
    if (low > 0 || high < 0) flags &= ~ZERO;
    if (flags & INTEGERS) flags &= ~(ROUNDUP | ROUNDDOWN | ZERO);
  }
  let steps = 2 ** bits;
  if (flags & ROUNDDOWN) high = f32(high - f32(f32(high - low) / f32(steps)));
  else if (flags & ROUNDUP) low = f32(low + f32(f32(high - low) / f32(steps)));
  if (flags & INTEGERS) {
    const delta = Math.max(1, f32(high - low));
    const range = 2 ** Math.ceil(Math.log2(delta));
    let bc = bits;
    while (2 ** bc <= range) bc++;
    if (bc > bits) {
      bits = bc;
      steps = 2 ** bits;
    }
    high = f32(low + range - f32(range / steps));
  }
  const range = f32(high - low);
  const top = bits === 32 ? 0xfffffffe : 2 ** bits - 1;
  let highLowMul = Math.abs(range) <= 0 ? f32(top) : f32(f32(top) / range);
  if (f32(highLowMul * range) > f32(top) || highLowMul * range > top) {
    for (const mult of [0.9999, 0.99, 0.9, 0.8, 0.7]) {
      highLowMul = f32(f32(f32(top) / range) * f32(mult));
      if (f32(highLowMul * range) > f32(top) || highLowMul * range > top) continue;
      break;
    }
  }
  const decMul = f32(1 / f32(steps - 1));
  const quantize = (v: number) => {
    if (v < low) return low;
    if (v > high) return high;
    const i = Math.trunc(f32(f32(v - low) * highLowMul)) >>> 0;
    return f32(low + f32(f32(high - low) * f32(f32(i) * decMul)));
  };
  if (flags & ROUNDDOWN && quantize(low) === low) flags &= ~ROUNDDOWN;
  if (flags & ROUNDUP && quantize(high) === high) flags &= ~ROUNDUP;
  if (flags & ZERO && quantize(0) === 0) flags &= ~ZERO;
  const down = (flags & ROUNDDOWN) !== 0;
  const up = (flags & ROUNDUP) !== 0;
  const zero = (flags & ZERO) !== 0;
  const span = high - low;
  return (r) => {
    if (down && r.bool()) return low;
    if (up && r.bool()) return high;
    if (zero && r.bool()) return 0;
    return low + span * r.read(bits) * decMul;
  };
}

const dBool: Decoder = (r) => r.bool();
const dUnsigned: Decoder = (r) => r.varuint32();
const dSigned: Decoder = (r) => r.varint32();
const dString: Decoder = (r) => r.string();
const dNoscale: Decoder = (r) => r.float();
const dCoord: Decoder = (r) => r.coord();
const dVarU64: Decoder = (r) => r.varuint64();
const dFixed64: Decoder = (r) => r.fixed64();
const dFixed8: Decoder = (r) => r.read(8);

interface Packing {
  name: string;
  bitCount: number;
  low: number | null;
  high: number | null;
  flags: number;
  encoder: string;
}

function floatDecoder(f: Packing): Decoder {
  if (f.name === "m_flSimulationTime" || f.name === "m_flAnimTime" || f.encoder === "simtime") return dUnsigned;
  if (f.encoder === "coord") return dCoord;
  if (f.bitCount <= 0 || f.bitCount >= 32) return dNoscale;
  return quantized(f.bitCount, f.flags, f.low, f.high);
}

function vectorDecoder(n: number, f: Packing): Decoder {
  if (n === 3 && f.encoder === "normal") {
    return (r) => {
      const hasX = r.bool();
      const hasY = r.bool();
      const x = hasX ? r.normal() : 0;
      const y = hasY ? r.normal() : 0;
      const negZ = r.bool();
      const sq = x * x + y * y;
      const z = sq < 1 ? Math.sqrt(1 - sq) : 0;
      return [x, y, negZ ? -z : z];
    };
  }
  const d = floatDecoder(f);
  if (n === 2) return (r) => [d(r), d(r)];
  if (n === 3) return (r) => [d(r), d(r), d(r)];
  return (r) => [d(r), d(r), d(r), d(r)];
}

function qangleDecoder(f: Packing): Decoder {
  const n = f.bitCount;
  const angle = (r: Bits, bits: number) => (r.read(bits) * 360) / 2 ** bits;
  if (f.encoder === "qangle_pitch_yaw") return (r) => [angle(r, n), angle(r, n), 0];
  if (f.encoder === "qangle_precise") {
    return (r) => {
      const hasX = r.bool();
      const hasY = r.bool();
      const hasZ = r.bool();
      return [hasX ? angle(r, 20) - 180 : 0, hasY ? angle(r, 20) - 180 : 0, hasZ ? angle(r, 20) - 180 : 0];
    };
  }
  if (n > 0) return (r) => [angle(r, n), angle(r, n), angle(r, n)];
  return (r) => {
    const hasX = r.bool();
    const hasY = r.bool();
    const hasZ = r.bool();
    return [hasX ? r.coord() : 0, hasY ? r.coord() : 0, hasZ ? r.coord() : 0];
  };
}

function decoderFor(base: string, f: Packing): Decoder {
  // Small enums and bytes sent as a plain byte instead of a varint.
  if (f.encoder === "fixed8") return dFixed8;
  switch (base) {
    case "bool":
      return dBool;
    case "CUtlString":
    case "CUtlSymbolLarge":
    case "CGlobalSymbol":
      return dString;
    // A char on its own is a small number (Familiar's m_nAvailableHelperCount); char[N] is text, see readSerializers.
    case "char":
    case "int8":
    case "int16":
    case "int32":
    case "int64":
      return dSigned;
    case "uint64":
    case "CStrongHandle":
      return f.encoder === "fixed64" ? dFixed64 : dVarU64;
    case "float32":
    case "float64":
      return floatDecoder(f);
    case "CNetworkedQuantizedFloat":
      return f.bitCount <= 0 || f.bitCount >= 32 ? dNoscale : quantized(f.bitCount, f.flags, f.low, f.high);
    case "GameTime_t":
      return dNoscale;
    case "Vector2D":
      return vectorDecoder(2, f);
    case "Vector":
    case "VectorWS":
      return vectorDecoder(3, f);
    case "Vector4D":
    case "Quaternion":
      return vectorDecoder(4, f);
    case "QAngle":
      return qangleDecoder(f);
    case "CUtlBinaryBlock":
      // A byte count, then the bytes (seen on the pose recipe slots, 2026-12).
      return (r) => {
        const n = r.varuint32();
        const out = new Uint8Array(n);
        for (let i = 0; i < n; i++) out[i] = r.read(8);
        return out;
      };
    case "CTransform": {
      // Position and rotation as six floats (manta's vectorFactory(6)).
      const d = floatDecoder(f);
      return (r) => [d(r), d(r), d(r), d(r), d(r), d(r)];
    }
    default:
      // Handles, enums, colours, tokens, uint8/16/32: all plain varints.
      return dUnsigned;
  }
}

/** Types that are one nested object behind a present flag, written without a "*". */
const POINTER_TYPES = new Set(["CBodyComponent", "CLightComponent", "CPhysicsComponent", "CRenderComponent", "CPlayerLocalData", "CEntityIdentity", "CScriptComponent", "PhysicsRagdollPose_t"]);
const VECTOR_TYPES = new Set(["CUtlVector", "CNetworkUtlVectorBase", "CUtlVectorEmbeddedNetworkVar"]);

function parseType(type: string): { base: string; generic: string | null; pointer: boolean; count: number } {
  let rest = type.trim();
  let count = 0;
  const array = /\[([^\]]*)\]$/.exec(rest);
  if (array) {
    count = Number(array[1]) || 1024;
    rest = rest.slice(0, array.index).trim();
  }
  let pointer = false;
  if (rest.endsWith("*")) {
    pointer = true;
    rest = rest.slice(0, -1).trim();
  }
  const open = rest.indexOf("<");
  if (open < 0) return { base: rest, generic: null, pointer, count };
  return { base: rest.slice(0, open).trim(), generic: rest.slice(open + 1, rest.lastIndexOf(">")).trim(), pointer, count };
}

/** Reads CSVCMsg_FlattenedSerializer (the body of DEM_SendTables, after its varint size). */
export function readSerializers(sendTables: Uint8Array): Map<string, Serializer> {
  // CDemoSendTables { bytes data = 1 }: a varint size, then the message.
  const data = proto(sendTables).find((f) => f.n === 1)?.b;
  if (!data) throw new Error("SendTables without data");
  let at = 0;
  while (data[at]! >= 0x80) at++;
  at++;
  const msg = proto(data.subarray(at));
  const symbols: string[] = [];
  const rawFields: PField[][] = [];
  const rawSerializers: PField[][] = [];
  for (const f of msg) {
    if (f.n === 1 && f.b) rawSerializers.push(proto(f.b));
    else if (f.n === 2) symbols.push(text(f.b));
    else if (f.n === 3 && f.b) rawFields.push(proto(f.b));
  }
  const out = new Map<string, Serializer>();
  const built = new Map<number, Field>();
  const sym = (fs: PField[], n: number) => {
    const f = fs.find((x) => x.n === n);
    return f ? symbols[f.v]! : "";
  };
  const serializerKey = (name: string, version: number) => `${name}#${version}`;
  const byKey = new Map<string, Serializer>();

  const field = (index: number): Field => {
    const done = built.get(index);
    if (done) return done;
    const fs = rawFields[index]!;
    const get = (n: number) => fs.find((x) => x.n === n);
    const type = sym(fs, 1);
    const name = sym(fs, 2);
    const t = parseType(type);
    const packing: Packing = { name, bitCount: get(3)?.v ?? 0, low: get(4) ? get(4)!.f32 : null, high: get(5) ? get(5)!.f32 : null, flags: get(6)?.v ?? 0, encoder: sym(fs, 10) };
    const serName = sym(fs, 7);
    const serializer = serName ? (byKey.get(serializerKey(serName, get(8)?.v ?? 0)) ?? null) : null;
    let model = Model.Simple;
    let decoder: Decoder = dUnsigned;
    let child: Decoder = dUnsigned;
    if (serializer) {
      model = t.pointer || POINTER_TYPES.has(t.base) ? Model.FixedTable : Model.VarTable;
      decoder = model === Model.FixedTable ? dBool : dUnsigned;
    } else if (t.count > 0 && t.base !== "char") {
      model = Model.FixedArray;
      decoder = decoderFor(t.base, packing);
    } else if (VECTOR_TYPES.has(t.base)) {
      model = Model.VarArray;
      child = decoderFor(parseType(t.generic ?? "").base, packing);
    } else if (t.base === "char" && (t.count > 0 || t.pointer)) decoder = dString;
    else decoder = decoderFor(t.base, packing);
    const made: Field = { ...packing, type, base: t.base, generic: t.generic, serializer, polymorphic: fs.filter((x) => x.n === 11).length, model, decoder, child };
    built.set(index, made);
    return made;
  };

  // Serializers come in dependency order: a nested one is listed before the one that holds it.
  for (const s of rawSerializers) {
    const name = sym(s, 1);
    const version = s.find((x) => x.n === 2)?.v ?? 0;
    const indexes: number[] = [];
    for (const f of s) {
      if (f.n !== 3) continue;
      if (f.b) {
        // packed
        let p = 0;
        while (p < f.b.length) {
          let v = 0;
          for (let shift = 0; ; shift += 7) {
            const x = f.b[p++]!;
            v |= (x & 0x7f) << shift;
            if (x < 0x80) break;
          }
          indexes.push(v);
        }
      } else indexes.push(f.v);
    }
    const made: Serializer = { name, fields: indexes.map(field) };
    byKey.set(serializerKey(name, version), made);
    out.set(name, made);
  }
  return out;
}

// ---- field paths

const FIELD_PATH_WEIGHTS = [
  36271, 10334, 1375, 646, 4128, 35, 3, 521, 2942, 560, 471, 10530, 251, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 310, 2, 0, 1837, 149, 300, 634, 0, 0, 1, 76, 271, 99, 25474,
];
const OP_FINISH = 39;

/** The Huffman tree over the 40 field path operations, as flat child arrays; leaves are ~op. */
const HUFFMAN = (() => {
  type Node = { weight: number; value: number; left?: Node; right?: Node };
  let nodes: Node[] = FIELD_PATH_WEIGHTS.map((w, i) => ({ weight: w || 1, value: i }));
  let next = FIELD_PATH_WEIGHTS.length;
  const pop = () => {
    let best = 0;
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i]!;
      const b = nodes[best]!;
      if (a.weight < b.weight || (a.weight === b.weight && a.value > b.value)) best = i;
    }
    const [n] = nodes.splice(best, 1);
    return n!;
  };
  while (nodes.length > 1) {
    const left = pop();
    const right = pop();
    nodes = [...nodes, { weight: left.weight + right.weight, value: next++, left, right }];
  }
  const left: number[] = [];
  const right: number[] = [];
  const flatten = (n: Node): number => {
    if (!n.left || !n.right) return ~n.value;
    const id = left.length;
    left.push(0);
    right.push(0);
    left[id] = flatten(n.left);
    right[id] = flatten(n.right);
    return id;
  };
  flatten(nodes[0]!);
  return { left: Int32Array.from(left), right: Int32Array.from(right) };
})();

/** Field paths of one entity update, back to back: PATH_WIDTH slots each, slot 0 the depth - 1. */
const PATH_WIDTH = 8;
let pathBuf = new Int32Array(PATH_WIDTH * 4096);

/** Reads the field path list of one entity into pathBuf; returns how many. */
function readFieldPaths(r: Bits): number {
  const p = [-1, 0, 0, 0, 0, 0, 0];
  let last = 0;
  let count = 0;
  const { left, right } = HUFFMAN;
  for (;;) {
    let node = 0;
    do node = r.bool() ? right[node]! : left[node]!;
    while (node >= 0);
    const op = ~node;
    if (op === OP_FINISH) return count;
    switch (op) {
      case 0:
        p[last]! += 1;
        break;
      case 1:
        p[last]! += 2;
        break;
      case 2:
        p[last]! += 3;
        break;
      case 3:
        p[last]! += 4;
        break;
      case 4:
        p[last]! += r.ubitvarfp() + 5;
        break;
      case 5:
        p[++last] = 0;
        break;
      case 6:
        p[++last] = r.ubitvarfp();
        break;
      case 7:
        p[last]! += 1;
        p[++last] = 0;
        break;
      case 8:
        p[last]! += 1;
        p[++last] = r.ubitvarfp();
        break;
      case 9:
        p[last]! += r.ubitvarfp();
        p[++last] = 0;
        break;
      case 10:
        p[last]! += r.ubitvarfp() + 2;
        p[++last] = r.ubitvarfp() + 1;
        break;
      case 11:
        p[last]! += r.read(3) + 2;
        p[++last] = r.read(3) + 1;
        break;
      case 12:
        p[last]! += r.read(4) + 2;
        p[++last] = r.read(4) + 1;
        break;
      case 13:
        p[++last]! += r.ubitvarfp();
        p[++last]! += r.ubitvarfp();
        break;
      case 14:
        p[++last] = r.read(5);
        p[++last] = r.read(5);
        break;
      case 15:
        p[++last]! += r.ubitvarfp();
        p[++last]! += r.ubitvarfp();
        p[++last]! += r.ubitvarfp();
        break;
      case 16:
        p[++last] = r.read(5);
        p[++last] = r.read(5);
        p[++last] = r.read(5);
        break;
      case 17:
        p[last]! += 1;
        p[++last]! += r.ubitvarfp();
        p[++last]! += r.ubitvarfp();
        break;
      case 18:
        p[last]! += 1;
        p[++last]! += r.read(5);
        p[++last]! += r.read(5);
        break;
      case 19:
        p[last]! += 1;
        p[++last]! += r.ubitvarfp();
        p[++last]! += r.ubitvarfp();
        p[++last]! += r.ubitvarfp();
        break;
      case 20:
        p[last]! += 1;
        p[++last]! += r.read(5);
        p[++last]! += r.read(5);
        p[++last]! += r.read(5);
        break;
      case 21:
        p[last]! += r.ubitvar() + 2;
        p[++last]! += r.ubitvarfp();
        p[++last]! += r.ubitvarfp();
        break;
      case 22:
        p[last]! += r.ubitvar() + 2;
        p[++last]! += r.read(5);
        p[++last]! += r.read(5);
        break;
      case 23:
        p[last]! += r.ubitvar() + 2;
        p[++last]! += r.ubitvarfp();
        p[++last]! += r.ubitvarfp();
        p[++last]! += r.ubitvarfp();
        break;
      case 24:
        p[last]! += r.ubitvar() + 2;
        p[++last]! += r.read(5);
        p[++last]! += r.read(5);
        p[++last]! += r.read(5);
        break;
      case 25: {
        const n = r.ubitvar();
        p[last]! += r.ubitvar();
        for (let i = 0; i < n; i++) p[++last]! += r.ubitvarfp();
        break;
      }
      case 26: {
        for (let i = 0; i <= last; i++) if (r.bool()) p[i]! += r.varint32() + 1;
        const n = r.ubitvar();
        for (let i = 0; i < n; i++) p[++last] = r.ubitvarfp();
        break;
      }
      case 27:
        p[last--] = 0;
        p[last]! += 1;
        break;
      case 28:
        p[last--] = 0;
        p[last]! += r.ubitvarfp() + 1;
        break;
      case 29:
        while (last > 0) p[last--] = 0;
        p[0]! += 1;
        break;
      case 30:
        while (last > 0) p[last--] = 0;
        p[0]! += r.ubitvarfp() + 1;
        break;
      case 31:
        while (last > 0) p[last--] = 0;
        p[0]! += r.read(3) + 1;
        break;
      case 32:
        while (last > 0) p[last--] = 0;
        p[0]! += r.read(6) + 1;
        break;
      case 33:
        for (let n = r.ubitvarfp(); n > 0; n--) p[last--] = 0;
        p[last]! += 1;
        break;
      case 34:
        for (let n = r.ubitvarfp(); n > 0; n--) p[last--] = 0;
        p[last]! += r.varint32();
        break;
      case 35:
        for (let n = r.ubitvarfp(); n > 0; n--) p[last--] = 0;
        for (let i = 0; i <= last; i++) if (r.bool()) p[i]! += r.varint32();
        break;
      case 36:
        for (let i = 0; i <= last; i++) if (r.bool()) p[i]! += r.varint32();
        break;
      case 37:
        p[last - 1]! += 1;
        break;
      case 38:
        for (let i = 0; i <= last; i++) if (r.bool()) p[i]! += r.read(4) - 7;
        break;
      default:
        throw new Error(`Unknown field path op ${op}`);
    }
    if (last > 6 || last < 0) throw new Error("Field path depth out of range");
    if ((count + 1) * PATH_WIDTH > pathBuf.length) {
      const grown = new Int32Array(pathBuf.length * 2);
      grown.set(pathBuf);
      pathBuf = grown;
    }
    const at = count * PATH_WIDTH;
    pathBuf[at] = last;
    for (let i = 0; i <= last; i++) pathBuf[at + 1 + i] = p[i]!;
    count++;
    if (r.pos > r.total) throw new Error("Field paths run past the end");
  }
}

// ---- entities

export interface Entity {
  index: number;
  serial: number;
  classId: number;
  className: string;
  /** Kept fields by dotted name ("CBodyComponent.m_cellX", "m_vecAbilities.3"). Empty for classes nobody asked for. */
  state: Map<string, unknown>;
}

export interface EntityEvents {
  /**
   * Which fields of a class to keep: true for all, false for none, or a list of names. A plain name
   * is a top-level field with everything under it ("m_pGameRules"); a dotted one is that nested
   * field alone, or everything under it ("CBodyComponent.m_cellX"). Asked once per class.
   */
  want(className: string): boolean | string[];
  created?(e: Entity): void;
  /** Called while the entity still has its last state. */
  deleted?(e: Entity): void;
  /** After each entity update is applied (not on create). */
  updated?(e: Entity): void;
  /** Net messages to hand over whole, by type; the rest of what isn't about entities is skipped. */
  messages?: Record<number, (body: Uint8Array) => void>;
}

interface ClassInfo {
  id: number;
  name: string;
  serializer: Serializer;
  /** Per top-level field: 1 some of it is kept, 0 drop. Null: keep nothing. */
  keep: Uint8Array | null;
  /** Dotted names asked for; null when every kept top-level field is kept whole. */
  nested: string[] | null;
  whole: Set<string>;
  /** Resolved names of kept fields, by packed path; "" for a nested field nobody asked for. */
  names: Map<number | string, string>;
  baselineSource: Uint8Array | null;
  baseline: Map<string, unknown> | null;
}

const SVC_PACKET_ENTITIES = 55;
const NET_TICK = 4;

export class EntityDecoder {
  serializers = new Map<string, Serializer>();
  classes: ClassInfo[] = [];
  classBits = 0;
  entities = new Map<number, Entity>();
  tables = new StringTables();
  /** The game tick of the last packet read (net_Tick). */
  tick = 0;
  /** Field values read so far, for the run log. */
  fieldsRead = 0;

  constructor(private readonly events: EntityEvents) {}

  /** The body of a DEM_SendTables record. */
  sendTables(body: Uint8Array) {
    this.serializers = readSerializers(body);
  }

  /** The body of a DEM_ClassInfo record: CDemoClassInfo { classes = 1 { class_id 1, network_name 2 } }. */
  classInfo(body: Uint8Array) {
    this.classes = [];
    for (const c of proto(body)) {
      if (c.n !== 1 || !c.b) continue;
      const f = proto(c.b);
      const id = f.find((x) => x.n === 1)?.v ?? 0;
      const name = text(f.find((x) => x.n === 2)?.b);
      const serializer = this.serializers.get(name);
      if (!serializer) throw new Error(`Class ${name} has no serializer`);
      const want = this.events.want(name);
      let keep: Uint8Array | null = null;
      let nested: string[] | null = null;
      const whole = new Set<string>();
      if (want === true) keep = new Uint8Array(serializer.fields.length).fill(1);
      else if (want) {
        keep = new Uint8Array(serializer.fields.length);
        const dotted = want.filter((w) => w.includes("."));
        if (dotted.length) nested = dotted;
        for (const w of want) if (!w.includes(".")) whole.add(w);
        const tops = new Set(want.map((w) => w.split(".")[0]!));
        serializer.fields.forEach((field, i) => {
          if (tops.has(field.name)) keep![i] = 1;
        });
      }
      this.classes[id] = { id, name, serializer, keep, nested, whole, names: new Map(), baselineSource: null, baseline: null };
    }
    this.classBits = Math.floor(Math.log2(this.classes.length)) + 1;
  }

  /** The raw bits of one Packet or SignonPacket (a broadcast record's body; a .dem's CDemoPacket.data). */
  packet(data: Uint8Array) {
    const r = new Bits(data);
    while (r.total - r.pos >= 8) {
      const type = r.ubitvar();
      const size = r.varuint32();
      if (r.pos + size * 8 > r.total) throw new Error("Packet message runs past the end");
      if (type === SVC_PACKET_ENTITIES) this.packetEntities(r.bytes(size));
      else if (type === NET_TICK) this.tick = proto(r.bytes(size)).find((f) => f.n === 1)?.v ?? this.tick;
      else if (type === 44 || type === 45 || type === 51) this.tables.applyMessage(type, r.bytes(size));
      else {
        const message = this.events.messages?.[type];
        if (message) message(r.bytes(size));
        else r.pos += size * 8;
      }
    }
  }

  private baselineOf(c: ClassInfo): Map<string, unknown> {
    const table = this.tables.tables.find((t) => t.name === "instancebaseline");
    const key = String(c.id);
    const source = table?.entries.find((e) => e.key === key)?.value ?? null;
    if (source !== c.baselineSource || !c.baseline) {
      c.baselineSource = source;
      c.baseline = new Map();
      if (source) {
        // Field path reads can look a few bytes past the end; give them zeros to look at.
        const padded = new Uint8Array(source.byteLength + 8);
        padded.set(source);
        this.readFields(new Bits(padded), c, c.baseline);
      }
    }
    return c.baseline;
  }

  private packetEntities(body: Uint8Array) {
    let updated = 0;
    let isDelta = false;
    let data: Uint8Array | null = null;
    let pvsBits = 0;
    for (const f of proto(body)) {
      if (f.n === 2) updated = f.v;
      else if (f.n === 3) isDelta = f.v !== 0;
      else if (f.n === 7) data = f.b;
      else if (f.n === 16) pvsBits = f.v;
    }
    if (!data) return;
    if (!isDelta) {
      // A full snapshot: whatever it doesn't list is gone.
      for (const e of this.entities.values()) this.events.deleted?.(e);
      this.entities.clear();
    }
    const padded = new Uint8Array(data.byteLength + 8);
    padded.set(data);
    const r = new Bits(padded);
    let index = -1;
    for (let i = 0; i < updated; i++) {
      index += r.ubitvar() + 1;
      const cmd = r.read(2);
      if (cmd & 1) {
        // Leaves the view; with bit 2, deleted for good. A broadcast sees everything, so both mean gone.
        const e = this.entities.get(index);
        if (e) {
          this.events.deleted?.(e);
          this.entities.delete(index);
        }
        continue;
      }
      if (cmd & 2) {
        const classId = r.read(this.classBits);
        const serial = r.read(17);
        r.varuint32();
        const c = this.classes[classId];
        if (!c) throw new Error(`Entity ${index} has unknown class ${classId}`);
        const old = this.entities.get(index);
        if (old) this.events.deleted?.(old);
        const e: Entity = { index, serial, classId, className: c.name, state: c.keep ? new Map(this.baselineOf(c)) : EMPTY };
        this.entities.set(index, e);
        this.readFields(r, c, e.state);
        this.events.created?.(e);
        continue;
      }
      if (pvsBits > 0 && r.read(2) & 1) continue;
      const e = this.entities.get(index);
      if (!e) throw new Error(`Update for entity ${index}, which doesn't exist`);
      this.readFields(r, this.classes[e.classId]!, e.state);
      this.events.updated?.(e);
    }
  }

  /** One entity's changed fields: the path list, then a value for each. */
  private readFields(r: Bits, c: ClassInfo, state: Map<string, unknown>) {
    const count = readFieldPaths(r);
    this.fieldsRead += count;
    const keep = c.keep;
    for (let i = 0; i < count; i++) {
      const at = i * PATH_WIDTH;
      const last = pathBuf[at]!;
      // Walk the path down the serializers to the field's decoder.
      let s = c.serializer;
      let pos = 1;
      let decoder: Decoder;
      for (;;) {
        const f = s.fields[pathBuf[at + pos]!];
        if (!f) throw new Error(`${c.name}: field path leaves ${s.name}`);
        pos++;
        if (f.model === Model.Simple || f.model === Model.FixedArray) {
          decoder = f.decoder;
          break;
        }
        if (f.model === Model.FixedTable) {
          if (last === pos - 2) {
            decoder = dBool;
            break;
          }
          s = f.serializer!;
          continue;
        }
        if (f.model === Model.VarArray) {
          decoder = last === pos - 1 ? f.child : dUnsigned;
          break;
        }
        // VarTable: the next slot is the element's index.
        if (last >= pos) {
          s = f.serializer!;
          pos++;
          continue;
        }
        decoder = dUnsigned;
        break;
      }
      const value = decoder(r);
      if (keep && keep[pathBuf[at + 1]!]) {
        const name = this.nameOf(c, at, last);
        if (name) state.set(name, value);
      }
    }
    if (r.pos > r.total) throw new Error(`${c.name}: fields run past the end of the packet`);
  }

  private nameOf(c: ClassInfo, at: number, last: number): string {
    let key: number | string;
    if (last <= 2 && pathBuf[at + 1]! < 4096 && pathBuf[at + 2]! < 65536 && pathBuf[at + 3]! < 65536) {
      key = last + 4 * (pathBuf[at + 1]! + 4096 * ((last > 0 ? pathBuf[at + 2]! : 0) + 65536 * (last > 1 ? pathBuf[at + 3]! : 0)));
    } else key = Array.from(pathBuf.subarray(at + 1, at + 2 + last)).join("/");
    const known = c.names.get(key);
    if (known !== undefined) return known;
    const parts: string[] = [];
    let s = c.serializer;
    let pos = 1;
    while (pos <= last + 1) {
      const f = s.fields[pathBuf[at + pos]!]!;
      parts.push(f.name);
      pos++;
      if (f.model === Model.FixedTable) s = f.serializer!;
      else if (f.model === Model.VarTable) {
        if (pos <= last + 1) parts.push(String(pathBuf[at + pos]!));
        pos++;
        s = f.serializer!;
      } else if (pos <= last + 1) {
        parts.push(String(pathBuf[at + pos]!));
        pos++;
      }
    }
    let name = parts.join(".");
    if (c.nested && !c.whole.has(parts[0]!) && !c.nested.some((w) => name === w || name.startsWith(`${w}.`))) name = "";
    c.names.set(key, name);
    return name;
  }
}

const EMPTY: Map<string, unknown> = new Map();

/** Game units from an entity's cell and offset fields: cells are 512 units wide and cell 64 starts at the map's centre (the mid boss sits at cell 64, offset 0). */
export function position(state: Map<string, unknown>): [number, number, number] | null {
  const cx = state.get("CBodyComponent.m_cellX");
  if (typeof cx !== "number") return null;
  const coord = (cell: unknown, vec: unknown) => ((cell as number) ?? 0) * 512 - 32768 + ((vec as number) ?? 0);
  return [coord(cx, state.get("CBodyComponent.m_vecX")), coord(state.get("CBodyComponent.m_cellY"), state.get("CBodyComponent.m_vecY")), coord(state.get("CBodyComponent.m_cellZ"), state.get("CBodyComponent.m_vecZ"))];
}
