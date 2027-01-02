/**
 * The link's log (P1 design 2.4): words from this closed list and nothing else, so that no line can
 * carry an argument, a payload, a key, a name or a path. The host writes them out (`LinkHost.log`):
 * the link's code has no other way out of its process (a source test holds it).
 */
import type { LinkStoreNote } from "./link-store.ts";

export type LogWord =
  /** What a load of the link's store started again from. */
  | LinkStoreNote
  | "store-write-failed"
  | "outbox-write-failed"
  /** The copy's folder was not taken: this connection has none. */
  | "copy-not-opened"
  /** The copy of a removed device, or a part of it, is still there. */
  | "copy-not-erased"
  | "dial-failed"
  | "relay-other-key"
  /** The link ended its own connection: a deadline, a frame it does not take. */
  | "connection-dropped"
  | "give-back-refused"
  /** The protocol package gave up reading a channel: a message in it is one it cannot handle. */
  | "channel-unreadable"
  /** A call of the protocol package, or an effect of one, threw. */
  | "call-failed"
  | "listener-failed"
  | "network-unread";
