/**
 * The sequence index (design 3.9): where the record of each position is, and what it hashes to. Packed in columns, since the
 * relay keeps it for every item of its journal: 73 bytes for each, where an object with two arrays took about 600.
 */
import { noBytes } from "../protocol/bytes.ts";
import type { Bytes } from "../protocol/platform.ts";
import { grown, ID_SIZE, Records } from "../protocol/records.ts";

/** One entry of the index. */
export interface Placed {
  position: number;
  offset: number;
  /** The whole record, its length field included. */
  length: number;
  kind: number;
  id: Bytes;
  chain: Bytes;
}

const ZERO = new Uint8Array(32);

export class PlacedList {
  #ids = new Records(ID_SIZE);
  #chains = new Records(ID_SIZE);
  #kinds = noBytes();
  /** Where each record starts, then where the last one ends. */
  #offsets = new Float64Array(0);

  get length(): number {
    return this.#ids.length;
  }

  push(p: Placed): void {
    const at = this.length;
    this.#ids.push(p.id);
    this.#chains.push(p.chain);
    this.#kinds = grown(this.#kinds, at + 1);
    this.#kinds[at] = p.kind;
    this.#offsets = grown(this.#offsets, at + 2);
    this.#offsets[at] = p.offset;
    this.#offsets[at + 1] = p.offset + p.length;
  }

  /** The entry at `position`, if there is one; its id and chain are views, to be read at once. */
  at(position: number): Placed | undefined {
    if (!(position >= 0 && position < this.length)) return undefined;
    const offset = this.startOf(position);
    return {
      position,
      offset,
      length: this.startOf(position + 1) - offset,
      kind: this.kindOf(position),
      id: this.#ids.at(position),
      chain: this.#chains.at(position),
    };
  }

  /** The kind of the entry at `position`, which is one of the list. */
  kindOf(position: number): number {
    return this.#kinds[position] as number;
  }

  /** The running hash over the first `count` entries: what a head of that length holds, zeros for none. A view, as `at`'s. */
  chainOver(count: number): Bytes {
    return count === 0 ? ZERO : this.#chains.at(count - 1);
  }

  /** Where the record at `position` starts; for the position after the last, where the last ends. */
  startOf(position: number): number {
    return this.#offsets[position] as number;
  }

  /** Gives the entry at `position` another kind: its id and chain are the ones it had. */
  become(position: number, kind: number): void {
    this.#kinds[position] = kind;
  }

  /** The records are where `offsets` says, in the form of `#offsets`. */
  move(offsets: Float64Array<ArrayBuffer>): void {
    this.#offsets = offsets;
  }
}
