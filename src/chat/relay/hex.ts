/** Hex text and the sentence that tells the owner to pair again, shared by the pairing and the store. */
import { noBytes, toHex } from "../../protocol/bytes.ts";
import type { Reference } from "../../protocol/messages.ts";
import type { Bytes } from "../../protocol/platform.ts";

/** The wizard refuses an existing `.env`, so a start says to move it. */
export const AGAIN = "move the instance's .env away, then run setup again";

export { toHex };
export const fromHex = (text: unknown): Bytes =>
  typeof text === "string" ? Uint8Array.from(Buffer.from(text, "hex")) : noBytes();

const ID = /^[0-9a-f]{64}(?:[0-9a-f]{2})+$/;

/** The message an id names, the sender's 64 hex digits and then the name's; `undefined` for text that is no such id. */
export const referenceOf = (id: string): Reference | undefined =>
  ID.test(id) ? { device: fromHex(id.slice(0, 64)), name: fromHex(id.slice(64)) } : undefined;

/** The id of a message: the sender's 64 hex digits and then the name's, as a thread's id holds its root. */
export const idOf = (m: Reference): string => toHex(m.device) + toHex(m.name);

/** The device that sent the message `id`, in hex (`ChatProvider.originOf`); `undefined` for text that is no id. */
export const senderOf = (id: string): string | undefined => {
  const message = referenceOf(id);
  return message && toHex(message.device);
};
