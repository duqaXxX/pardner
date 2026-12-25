/** How a device shows a prompt of the sequence (security design 5.8), for the tests of what a bot writes about it. */
import { bytesEqual } from "../../src/protocol/bytes.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import type { Message } from "../../src/protocol/messages.ts";

/** An answer wins; then a removed bot, as the model's R9; then the bot's cut or not-read notice. */
export type PromptState = "answered" | "cut" | "unread" | "removed" | "open";

/**
 * The state of `prompt` in the accepted `messages`. Only what the bot it is addressed to wrote
 * counts; `botActive` is whether the device log still holds that bot.
 */
export function promptState(
  messages: readonly Message[],
  prompt: Message,
  botActive: boolean,
): PromptState {
  const { to: bot, sender, name } = prompt.header;
  if (!bot) return "open";
  const key = refKey({ device: sender, name });
  let said: PromptState = "open";
  for (const { header: h } of messages) {
    if (!bytesEqual(h.sender, bot) || !h.re || refKey(h.re) !== key) continue;
    if (h.kind === 5) return "answered";
    if (h.kind === 6) said = "cut";
    else if (h.kind === 7 && said === "open") said = "unread";
  }
  return !botActive ? "removed" : said;
}
