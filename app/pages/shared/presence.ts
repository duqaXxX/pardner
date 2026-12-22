/** Which bots are there, from the link's light and the set `link:present` says is connected. */
import type { DevicesState, Events } from "../../host-interface.ts";
import type { Hex } from "./reading/ids.ts";
import { type Thread, threadState } from "./reading/thread.ts";

export interface Presence {
  readonly light: Events["link:light"];
  /** The bots the relay says are connected: undefined before the first `link:present`, null when not known. */
  readonly present: Events["link:present"] | undefined;
}

/** Presence with the person's active bots, which alone can read offline. */
export interface BotsPresence extends Presence {
  readonly activeBots: ReadonlySet<Hex>;
}

/** The person's active bots, from the device list. */
export const activeBotsOf = (devices: DevicesState | undefined): ReadonlySet<Hex> =>
  new Set(devices?.rows.flatMap((row) => (row.kind === "bot" && row.active ? [row.id] : [])));

export type BotLight = "online" | "offline" | "unknown";

/**
 * The light of `bot`, which the caller takes from the device list's active bots: any other id reads offline. A link that is not connected, or
 * no set yet, says nothing of a bot.
 */
export function botLight(bot: Hex, { light, present }: Presence): BotLight {
  if (light !== "connected" || !present) return "unknown";
  return present.includes(bot) ? "online" : "offline";
}

/** Whether `bot` is one of the person's active bots and reads offline: an unknown light says nothing. */
export const isAway = (bot: Hex, presence: BotsPresence): boolean =>
  presence.activeBots.has(bot) && botLight(bot, presence) === "offline";

/** Whether `thread` is drawn `Bot offline`: it runs by its messages, and its bot is away. */
export const runsAway = (thread: Thread, presence: BotsPresence): boolean =>
  thread.bot !== undefined && threadState(thread) === "running" && isAway(thread.bot, presence);
