/**
 * The composer's side of the first mention of a bot not set up (`ComposerModel`'s `isSetUp`, `needsSetup`, `removedFolder` and the check in
 * `submit`, `ChannelsModel.canBind` and `setupAsked`): when a message waits for the set-up window, where the page may ask for it, and the words
 * of the answers. The hold, put back and send of the held message are the main process's (plan 5.6).
 */
import type { ChannelsState, DevicesState } from "../../../host-interface.ts";
import { shownInProse } from "../../shared/markdown/marks.ts";
import type { Hex } from "../../shared/reading/ids.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";

/** Whether the bot's state or its answer to a `/bind` in the channel, whichever is placed later, says a folder it can work in: not one the bot removed. */
export function isSetUp(reading: ReadingState, channel: Hex, bot: Hex): boolean {
  const answer = reading.channels.get(channel)?.bound.get(bot);
  return answer !== undefined && answer.bind.state === "usable" && !answer.unbound;
}

/** Whether the bot removed the channel's folder, by its state or a later answer: a word still reaches it (#118 of the frozen app). */
export const removedFolder = (reading: ReadingState, channel: Hex, bot: Hex): boolean =>
  reading.channels.get(channel)?.bound.get(bot)?.unbound === true;

/** Whether a prompt to the bot waits for its set-up: a bot of this release (its profile carries `root`) not set up here. An older bot is sent to as before. */
export const needsSetup = (reading: ReadingState, channel: Hex, bot: Hex): boolean =>
  reading.profiles.get(bot)?.root !== undefined && !isSetUp(reading, channel, bot);

/**
 * Whether a channel takes a set-up window or a send: the device list is read and the channel is not in `faulted`, which the link refuses every
 * prompt for. `channels` is absent before the link told its state, and nothing is then faulted.
 */
export const canBind = (
  devices: DevicesState | undefined,
  channels: Pick<ChannelsState, "faulted"> | undefined,
  channel: Hex,
): boolean => (devices?.rows.length ?? 0) > 0 && !channels?.faulted.includes(channel);

const segments = new Intl.Segmenter();
/** Whether the first Character of `text` is a `/` alone: a mark on it makes another one. */
const startsWithSlash = (text: string): boolean =>
  text.startsWith("/") &&
  segments.segment(text.slice(0, 64))[Symbol.iterator]().next().value?.segment === "/";

/** What a send of a channel's labelled message does about the set-up. */
export type FirstMention =
  /** The bot is ready (or an older one): the message goes. */
  | { readonly is: "send" }
  /** Nothing goes: the page asks `composer:setup` for the bot's window, and the text stays. */
  | { readonly is: "ask"; readonly bot: Hex }
  /** Nothing goes and nothing is asked: the channel takes no set-up window (not read, or faulted). The text stays. */
  | { readonly is: "wait" };

/**
 * What a send of `text` to `bot` from a channel's composer does: it holds for the set-up when the bot's first set-up window is open (`settingUp`),
 * or when it needs one and the text is not a word of the daemon to a bot whose folder was removed (it answers `/status` and `/bind` itself). Only
 * a channel's composer asks; a thread's has no label. While the window is open the answer is `ask` whatever `canBind` says, as Swift's `setupAsked`
 * checks `isSettingUp` first: the page gets the notice. Otherwise a page asks only where `canBind` holds.
 */
export function firstMention(world: {
  reading: ReadingState;
  channel: Hex;
  bot: Hex;
  text: string;
  canBind: boolean;
  settingUp?: boolean;
}): FirstMention {
  const { reading, channel, bot, text } = world;
  if (world.settingUp === true) return { is: "ask", bot };
  const holds =
    needsSetup(reading, channel, bot) &&
    !(startsWithSlash(text) && removedFolder(reading, channel, bot));
  if (!holds) return { is: "send" };
  return world.canBind ? { is: "ask", bot } : { is: "wait" };
}

/** The notice under the composer for `window:open`'s answer of a set-up: none when it opened. */
export function setupNotice(
  answer: { is: "opened" | "setting-up" | "busy" } | undefined,
  name: string,
): string | undefined {
  const shown = shownInProse(name);
  if (answer?.is === "setting-up") return `${shown} is being set up in this channel.`;
  if (answer?.is === "busy") return `Close the open window to set up ${shown}.`;
  return undefined;
}
