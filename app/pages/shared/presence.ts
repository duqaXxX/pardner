/** Which bots are there, from the link's light and the set `link:present` says is connected. */
import type { DeviceRow, DevicesState, Events } from "../../host-interface.ts";
import type { Hex } from "./reading/ids.ts";
import { type Thread, threadState } from "./reading/thread.ts";

export interface Presence {
  readonly light: Events["link:light"];
  /** The bots the relay says are connected: undefined before the first `link:present`, null when not known. */
  readonly present?: Events["link:present"] | undefined;
}

/** Presence with the person's active bots, which alone can read offline. */
export interface BotsPresence extends Presence {
  readonly activeBots: ReadonlySet<Hex>;
}

/** This Mac's own device; none until the list says it. */
export const thisDevice = (devices: DevicesState | undefined): Hex | undefined =>
  devices?.rows.find((row) => row.isThisMac)?.id;

/** The person's active bots, in the device list's order: none before the list is read. */
export const activeBots = (devices: DevicesState | undefined): readonly DeviceRow[] =>
  devices?.rows.filter((row) => row.kind === "bot" && row.active) ?? [];

/** The row of `id`, if it is one of the person's active bots. */
export const activeBot = (devices: DevicesState | undefined, id: string): DeviceRow | undefined =>
  activeBots(devices).find((row) => row.id === id);

/** Whether `id` is one of the person's active bots. */
export const isActiveBot = (devices: DevicesState | undefined, id: string): boolean =>
  activeBot(devices, id) !== undefined;

/** The ids of the person's active bots. */
export const activeBotsOf = (devices: DevicesState | undefined): ReadonlySet<Hex> =>
  new Set(activeBots(devices).map((row) => row.id));

/** What a page holds of its link for the presence: `devices` is the person's device list. */
interface LinkPresence {
  readonly present?: Events["link:present"] | undefined;
  readonly devices?: DevicesState | undefined;
}

/** The presence a link's state says: none while no light is heard. */
export function botsPresence(
  link: LinkPresence & { readonly light: Events["link:light"] },
): BotsPresence;
export function botsPresence(
  link: LinkPresence & { readonly light?: Events["link:light"] | undefined },
): BotsPresence | undefined;
export function botsPresence({
  light,
  present,
  devices,
}: LinkPresence & { readonly light?: Events["link:light"] | undefined }): BotsPresence | undefined {
  return light && { light, present, activeBots: activeBotsOf(devices) };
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

/** Whether `bot` is one of the person's active bots and reads offline: an unknown light says nothing. */
export const isAway = (bot: Hex, presence: BotsPresence): boolean =>
  presence.activeBots.has(bot) && botLight(bot, presence) === "offline";

/** Whether `thread` is drawn `Bot offline`: it runs by its messages, and its bot is away. */
export const runsAway = (thread: Thread, presence: BotsPresence): boolean =>
  thread.bot !== undefined && threadState(thread) === "running" && isAway(thread.bot, presence);

/** Whether `thread` says that the details of its steps are on the relay: it holds one drawn from the copy alone, and the link is not connected. */
export const detailsAway = (thread: Thread, { light }: Presence): boolean =>
  light !== "connected" && thread.items.some((item) => item.item === "line" && item.alone);
