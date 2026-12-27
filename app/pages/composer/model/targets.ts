/**
 * Where the ticks of a panel about one bot go: the open thread, or a new one.
 */
import type { DevicesState } from "../../../host-interface.ts";
import { isActiveBot } from "../../shared/presence.ts";
import { sessions } from "../../shared/reading/derived.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";

/**
 * The open `thread` when it is a session of `bot` and that bot is the person's own, else none, for a new thread: the items of one bot's
 * folder mean nothing to another bot, and a thread that went is never sent to.
 */
export function panelTarget(
  reading: ReadingState,
  devices: DevicesState | undefined,
  channel: string,
  bot: string,
  thread: string | undefined,
): string | undefined {
  const read = reading.channels.get(channel);
  if (!read || !isActiveBot(devices, bot)) return undefined;
  return sessions(read).some((one) => one.key === thread && one.bot === bot) ? thread : undefined;
}
