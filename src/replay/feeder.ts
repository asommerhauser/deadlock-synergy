import { DEM, unwrapPacket } from "./site/broadcast-dem";
import type { GameState } from "./site/game-state";
import { GameStateBuilder } from "./site/game-state-builder";
import { unsnappy } from "./site/string-tables";

// DemFeeder of the site's apps/api/src/lib/game-states.ts, without the parts that file things on the site.

/** Feeds one .dem record to a builder: packets as their data, compressed bodies opened. */
function feedDemRecord(builder: GameStateBuilder, command: number, compressed: boolean, body: Uint8Array) {
  if (command !== DEM.Packet && command !== DEM.SignonPacket && command !== DEM.SendTables && command !== DEM.ClassInfo) return;
  const plain = compressed ? unsnappy(body) : body;
  if (command === DEM.Packet || command === DEM.SignonPacket) {
    const data = unwrapPacket(plain);
    if (data) builder.record(command, data);
  } else builder.record(command, plain);
}

/** A .dem taken in a piece at a time: a replay is hundreds of MB. */
export class DemFeeder {
  private readonly builder = new GameStateBuilder();
  private buf: Uint8Array = new Uint8Array(0);
  private at = 0;
  private stamped = false;

  /** A varint at `pos`: [value, bytes], or null when the buffer ends inside it. */
  private uvarint(pos: number): [number, number] | null {
    let value = 0;
    for (let i = 0; i < 10; i++) {
      if (pos + i >= this.buf.byteLength) return null;
      const b = this.buf[pos + i]!;
      value += (b & 0x7f) * 2 ** (7 * i);
      if (b < 0x80) return [value, i + 1];
    }
    throw new Error("Not a replay: a record header doesn't end.");
  }

  push(chunk: Uint8Array) {
    if (chunk.byteLength) {
      // A new buffer each time: what the builder kept of the old one stays as it was.
      const next = new Uint8Array(this.buf.byteLength - this.at + chunk.byteLength);
      next.set(this.buf.subarray(this.at));
      next.set(chunk, this.buf.byteLength - this.at);
      this.buf = next;
      this.at = 0;
    }
    if (!this.stamped && this.buf.byteLength >= 16) {
      if (new TextDecoder().decode(this.buf.subarray(0, 8)) !== "PBDEMS2\0") throw new Error("Not a replay: no PBDEMS2 stamp.");
      this.stamped = true;
      this.at = 16;
    }
    while (this.stamped) {
      const command = this.uvarint(this.at);
      const tick = command && this.uvarint(this.at + command[1]);
      const size = command && tick && this.uvarint(this.at + command[1] + tick[1]);
      if (!command || !tick || !size) break;
      const start = this.at + command[1] + tick[1] + size[1];
      if (start + size[0] > this.buf.byteLength) break;
      feedDemRecord(this.builder, command[0] & ~64, (command[0] & 64) !== 0, this.buf.subarray(start, start + size[0]));
      this.at = start + size[0];
    }
  }

  finish(): GameState {
    if (!this.stamped) throw new Error("Not a replay: no PBDEMS2 stamp.");
    return this.builder.finish();
  }
}
