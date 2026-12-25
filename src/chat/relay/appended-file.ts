/**
 * One file of fixed-size records that the bot's store only appends to. How many of them count is written
 * elsewhere (`store.json`), so a record past that count was never stored: the next append covers it.
 */

import { writeAt } from "../../platform-node/write-at.ts";
import { concat } from "../../protocol/bytes.ts";
import type { Bytes } from "../../protocol/platform.ts";

export class AppendedFile {
  readonly #path: string;
  readonly #size: number;
  #count: number;
  #waiting: Bytes[] = [];

  /** The file at `path`, of records of `size` bytes, the first `count` of which are stored. */
  constructor(path: string, size: number, count: number) {
    this.#path = path;
    this.#size = size;
    this.#count = count;
  }

  /** The records stored, and those that wait to be. */
  get length(): number {
    return this.#waiting.reduce((n, records) => n + records.length / this.#size, this.#count);
  }

  /** What `records`, which start at `from`, add to the ones here. Throws when some are missing between the two. */
  after(from: number, records: Bytes): Bytes {
    const held = this.length - from;
    if (held < 0) throw new RangeError("records from past the stored count");
    return records.subarray(held * this.#size);
  }

  /** Adds `records`, which wait for the next `flush`. */
  add(records: Bytes): void {
    if (records.length % this.#size !== 0) throw new RangeError("not whole records");
    if (records.length > 0) this.#waiting.push(records);
  }

  /** Writes what waits after the stored records, flushed; it is stored once the count is (`stored`). */
  flush(): void {
    if (this.#waiting.length === 0) return;
    if (writeAt(this.#path, this.#count * this.#size, concat(this.#waiting)) === "past-end")
      throw new Error(
        `${this.#path} is shorter than what was stored in it: a restart goes on with what it holds`,
      );
  }

  /** The count written elsewhere covers what the last `flush` wrote. */
  stored(): void {
    this.#count = this.length;
    this.#waiting = [];
  }
}
