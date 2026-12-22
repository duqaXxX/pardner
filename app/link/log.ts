/**
 * The link's log (P1 design 2.4): words from this closed list and nothing else, so that no line can
 * carry an argument, a payload, a key, a name or a path. The one file of the link that writes out
 * (a source test holds it): to standard error, which the product's process discards and a test reads.
 */
import type { LinkStoreNote } from "./link-store.ts";

export type LogWord =
  /** What a load of the link's store started again from. */
  | LinkStoreNote
  | "store-write-failed"
  | "outbox-write-failed"
  | "dial-failed"
  | "relay-other-key"
  | "relay-certificate-unread"
  /** The link ended its own connection: a deadline, a frame it does not take. */
  | "connection-dropped"
  | "give-back-refused"
  /** A call of the protocol package, or an effect of one, threw. */
  | "call-failed"
  | "listener-failed"
  | "network-unread";

/** Writes the line of `word` to standard error. */
export function log(word: LogWord): void {
  console.error(`pardner link: ${word}`);
}
