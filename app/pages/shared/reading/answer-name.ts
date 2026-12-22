/**
 * The name of a bot's answer to a prompt (deletion design 3.2): the first 16 bytes of
 * `sha256(L("blind-relay/1 answer-name") ‖ sender ‖ name)`, as `answerName` of `src/protocol/messages.ts`. A page has no synchronous
 * SHA-256, so it is Web Crypto's `digest`, the platform's own primitive (plan 2.2); the store computes each name once.
 */
import { fromHex, type Hex, type Ref, toHex } from "./ids.ts";

const LABEL = new TextEncoder().encode("blind-relay/1 answer-name");

/** The answer name of the prompt `prompt`. */
export async function answerName(prompt: Ref): Promise<Hex> {
  const device = fromHex(prompt.device);
  const name = fromHex(prompt.name);
  const input = new Uint8Array(1 + LABEL.length + device.length + name.length);
  input.set([LABEL.length]);
  input.set(LABEL, 1);
  input.set(device, 1 + LABEL.length);
  input.set(name, 1 + LABEL.length + device.length);
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", input)).slice(0, 16));
}
