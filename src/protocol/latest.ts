/**
 * Which message of one kind a device shows for each sender: the rule of a bot's profile (design 3.3)
 * and of its usage (paged-history design 4.8), written once.
 */

import { idKey } from "./device-log.ts";
import { rowOf } from "./items.ts";
import type { MessageHeader } from "./messages.ts";
import type { Bytes } from "./platform.ts";
import type { RowName } from "./table.ts";

/** A name's first copy: its place, and its value if that copy reads. */
interface Place<T> {
  position: number;
  value: T | undefined;
}

/** `inOrder`: the caller hands the messages in the sequence's order, so a value older than the newest is never shown and is let go; its name and place stay, for a later copy. */
export interface LatestOptions {
  inOrder?: boolean;
}

/**
 * The newest message of the row `row` that reads, by sender. The caller hands in every message it accepted
 * (SD 5.6) and opened, in any order, with its position in the relay's sequence. Copies of one name
 * count once, at the place of the first, which counts only if its content reads; a message with files
 * is read as none; the latest place wins, whatever arrived last. Positions of two incarnations are no
 * one order: a caller builds a new one when the reading starts again from the start.
 */
export class Latest<T> {
  readonly #row: RowName;
  readonly #read: (content: string) => T | undefined;
  readonly #inOrder: boolean;
  #senders = new Map<string, Map<string, Place<T>>>(); // by sender, then by name
  #newest = new Map<string, Place<T>>(); // by sender, in order alone: the one place that keeps its value

  constructor(
    row: RowName,
    read: (content: string) => T | undefined,
    { inOrder = false }: LatestOptions = {},
  ) {
    this.#row = row;
    this.#read = read;
    this.#inOrder = inOrder;
  }

  take(
    position: number,
    h: Pick<MessageHeader, "type" | "topic" | "closes" | "to" | "sender" | "name" | "blobs">,
    content: string,
  ): void {
    if (rowOf(h) !== this.#row) return;
    const names = this.#senders.get(idKey(h.sender)) ?? new Map();
    this.#senders.set(idKey(h.sender), names);
    const had = names.get(idKey(h.name));
    // The same place is the same message, taken again once it opens: it replaces what was taken.
    if (had && had.position < position) return;
    // A copy with files reads as none, as one whose content does not read: its name still counts here.
    const place = { position, value: h.blobs.length === 0 ? this.#read(content) : undefined };
    names.set(idKey(h.name), place);
    if (!this.#inOrder || place.value === undefined) return;
    const newest = this.#newest.get(idKey(h.sender));
    if (newest && newest.position > position) place.value = undefined;
    else {
      if (newest) newest.value = undefined;
      this.#newest.set(idKey(h.sender), place);
    }
  }

  /** The value shown for `sender`, or `undefined`. */
  of(sender: Bytes): T | undefined {
    let shown: Place<T> | undefined;
    for (const n of this.#senders.get(idKey(sender))?.values() ?? [])
      if (n.value !== undefined && (!shown || n.position > shown.position)) shown = n;
    return shown?.value;
  }
}
