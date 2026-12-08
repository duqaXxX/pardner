/** Which bots are there (`LinkModel.botLight` of the Swift app), from the link's light and the set `link:present` says is connected. */
import type { Events } from "../../host-interface.ts";
import type { Hex } from "./reading/ids.ts";

export interface Presence {
  readonly light: Events["link:light"];
  /** The bots the relay says are connected: undefined before the first `link:present`, null when not known. */
  readonly present: Events["link:present"] | undefined;
}

export type BotLight = "online" | "offline" | "unknown";

/**
 * The light of `bot`, which the caller takes from the device list's active bots: any other id reads offline. A link that is not connected, or
 * no set yet, says nothing of a bot.
 */
export function botLight(bot: Hex, { light, present }: Presence): BotLight {
  if (light !== "connected" || !present) return "unknown";
  return present.includes(bot) ? "online" : "offline";
}
