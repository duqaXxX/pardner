/** Fixed-size records in one buffer: what a device keeps for every position of the sequence, in memory and in its store's files in the same bytes. */

import type { Bytes } from "./platform.ts";

/** `held`, or a copy with room for `length` elements and half as many again: appending costs no copy of the whole each time. */
export function grown<T extends Uint8Array | Uint32Array | Float64Array>(
  held: T,
  length: number,
): T {
  if (length <= held.length) return held;
  const more = new (held.constructor as new (length: number) => T)(Math.ceil(length * 1.5));
  more.set(held);
  return more;
}

/** Records of `size` bytes, one after the other, only ever appended to: an id kept as an array of its own costs 256 bytes, one of these 32. */
export class Records {
  readonly size: number;
  #bytes: Bytes = new Uint8Array(0);
  #length = 0;

  constructor(size: number) {
    this.size = size;
  }

  /** The whole records of a file's `bytes`, `count` at most: what a store reads back. It takes the buffer over. */
  static of(size: number, bytes: Bytes = new Uint8Array(0), count = Number.POSITIVE_INFINITY) {
    const records = new Records(size);
    records.#bytes = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length); // a Node Buffer's `slice` is no copy
    records.#length = Math.min(Math.floor(bytes.length / size), count);
    return records;
  }

  get length(): number {
    return this.#length;
  }

  push(record: Bytes): void {
    if (record.length !== this.size) throw new RangeError(`a record of ${record.length} bytes`);
    this.#bytes = grown(this.#bytes, (this.#length + 1) * this.size);
    this.#bytes.set(record, this.#length * this.size);
    this.#length += 1;
  }

  /** The record at `index`, below `length`: a view, to be read at once. */
  at(index: number): Bytes {
    if (index < 0 || index >= this.#length) throw new RangeError("no such record");
    return this.#bytes.subarray(index * this.size, (index + 1) * this.size);
  }

  /** A copy of the records from `index` on, as they follow each other in a file. */
  since(index: number): Bytes {
    return this.#bytes.slice(index * this.size, this.#length * this.size);
  }
}

/** An id's record. */
export const ID_SIZE = 32;
/** A message's or a deletion's name. */
export const NAME_SIZE = 16;
/** An item's record: its kind, its channel and its header's digest, zeros for one it has not (no id or digest is all zeros). */
export const ITEM_SIZE = 1 + 2 * ID_SIZE;

/**
 * What a device read at a position beside its id: the item's kind, the channel of an epoch entry or a message, and a message's
 * `headerDigest`. A tombstone or a stub served there later must say the same. `channel` and `header` are absent where the item
 * did not decode (a newer form's).
 */
export interface KeptItem {
  kind: number;
  channel?: Bytes | undefined;
  header?: Bytes | undefined;
}

/** The record of `item`: `ITEM_SIZE` bytes, as a store holds it. */
export function itemRecord(item: KeptItem): Bytes {
  const record = new Uint8Array(ITEM_SIZE);
  record[0] = item.kind;
  if (item.channel) record.set(item.channel, 1);
  if (item.header) record.set(item.header, 1 + ID_SIZE);
  return record;
}

/** The item of a record, its values views of it. */
export function itemOf(record: Bytes): KeptItem {
  const value = (at: number) => {
    const bytes = record.subarray(at, at + ID_SIZE);
    return bytes.some((b) => b !== 0) ? bytes : undefined;
  };
  const [channel, header] = [value(1), value(1 + ID_SIZE)];
  return { kind: record[0] as number, ...(channel && { channel }), ...(header && { header }) };
}
