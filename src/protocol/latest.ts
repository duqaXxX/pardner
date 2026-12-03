/**
 * Which message of one kind a device shows for each sender: the rule of a bot's profile (design 3.3)
 * and of its usage (paged-history design 4.8), written once.
 */

import { idKey } from "./device-log.ts";
import type { MessageHeader } from "./messages.ts";
import type { Bytes } from "./platform.ts";

/**
 * The newest message of `kind` that reads, by sender. The caller hands in every message it accepted
 * (SD 5.6) and opened, in any order, with its position in the relay's sequence. Copies of one name
 * count once, at the place of the first, which counts only if its content reads; a message with files
 * is read as none; the latest place wins, whatever arrived last. Positions of two incarnations are no
 * one order: a caller builds a new one when the reading starts again from the start.
 */
export class Latest<T> {
  readonly #kind: number;
  readonly #read: (content: string) => T | undefined;
  // By sender, then by name: the place of the name's first copy, and its value if that copy reads.
  #senders = new Map<string, Map<string, { position: number; value: T | undefined }>>();

  constructor(kind: number, read: (content: string) => T | undefined) {
    this.#kind = kind;
    this.#read = read;
  }

  take(
    position: number,
    h: Pick<MessageHeader, "kind" | "sender" | "name" | "blobs">,
    content: string,
  ): void {
    if (h.kind !== this.#kind) return;
    const names = this.#senders.get(idKey(h.sender)) ?? new Map();
    this.#senders.set(idKey(h.sender), names);
    const had = names.get(idKey(h.name));
    // The same place is the same message, taken again once it opens: it replaces what was taken.
    if (had && had.position < position) return;
    // A copy with files reads as none, as one whose content does not read: its name still counts here.
    names.set(idKey(h.name), {
      position,
      value: h.blobs.length === 0 ? this.#read(content) : undefined,
    });
  }

  /** The value shown for `sender`, or `undefined`. */
  of(sender: Bytes): T | undefined {
    let shown: { position: number; value: T | undefined } | undefined;
    for (const n of this.#senders.get(idKey(sender))?.values() ?? [])
      if (n.value !== undefined && (!shown || n.position > shown.position)) shown = n;
    return shown?.value;
  }
}
