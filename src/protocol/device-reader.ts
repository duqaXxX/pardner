import { idKey } from "./device-log.ts";
import type { MessageHeader, Reference } from "./messages.ts";

/** The key of a prompt, by its sender and name: the store's, and every device's. */
export const refKey = (r: Reference): string => `${idKey(r.device)}${idKey(r.name)}`;

/** The triple condition 4 counts (security design 5.6): epoch, sender, run and counter, the slot a message takes in its epoch. */
export const slotKey = (h: MessageHeader): string =>
  `${idKey(h.epoch)}${idKey(h.sender)}${idKey(h.run)}${h.counter}`;
