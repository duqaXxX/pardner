/** How a device shows a prompt of the sequence (security design 5.8), for the tests of what a bot writes about it. */
import { bytesEqual } from "../../src/protocol/bytes.ts";
import { refKey } from "../../src/protocol/device-reader.ts";
import { rowOf } from "../../src/protocol/items.ts";
import type { Message } from "../../src/protocol/messages.ts";

/** A closing message wins; then a removed bot, as the model's R9; then the turn's end or the `not-run`. */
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
  const prompted = refKey({ device: sender, name });
  const starts = new Set<string>(); // the turns of the prompt: what ends a turn names its start
  let said: PromptState = "open";
  for (const { header: h } of messages) {
    if (!bytesEqual(h.sender, bot) || !h.re) continue;
    const row = rowOf(h);
    const re = refKey(h.re);
    if (row === "started" && re === prompted)
      starts.add(refKey({ device: h.sender, name: h.name }));
    else if (row === "closing" && starts.has(re)) return "answered";
    else if (row === "ended" && starts.has(re)) said = "cut";
    else if (row === "not-run" && re === prompted && said === "open") said = "unread";
  }
  return !botActive ? "removed" : said;
}
