import { idKey } from "../../src/protocol/device-log.ts";
import { slotKey } from "../../src/protocol/device-reader.ts";
import type { MessageHeader } from "../../src/protocol/messages.ts";

/**
 * What the tests' bot remembers of the messages it accepted (security design 5.6), in place of the claims of `reading.ts`. The caller
 * builds a new one when it reads the sequence again from the start.
 */
export class Seen {
  #slots = new Set<string>();
  #names = new Set<string>();

  #name = (h: MessageHeader) => `${idKey(h.sender)}${idKey(h.name)}`;

  /**
   * "again": the sender, run and counter were accepted in that epoch (condition 4): refuse it.
   * "copy": a new counter under a name of that sender already shown, a message built again: accepted,
   * not shown a second time. "first": shown. It records nothing: `add` does, once the message is
   * read, so that one a bot has to read again (a file it waits for) is not refused the second time.
   */
  check(h: MessageHeader): "first" | "copy" | "again" {
    if (this.#slots.has(slotKey(h))) return "again";
    return this.#names.has(this.#name(h)) ? "copy" : "first";
  }

  /** Records an accepted message. */
  add(h: MessageHeader): void {
    this.#slots.add(slotKey(h));
    this.#names.add(this.#name(h));
  }
}
