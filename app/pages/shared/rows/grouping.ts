/**
 * Which messages share a head, and who is a bot: pure, so that the channel and a
 * thread draw by one rule.
 */
import type { Channel } from "../reading/channel.ts";
import { messageAt } from "../reading/derived.ts";
import type { Hex } from "../reading/ids.ts";
import { isNotice, type Message } from "../reading/message.ts";
import { dated } from "../reading/naming.ts";
import type { ReadingState } from "../reading/reading.ts";
import { isWord, showsSummary } from "../reading/thread.ts";

/** The head a message or the start of an answer draws: its author and when. */
export interface Head {
  readonly author: Hex;
  readonly time: number;
}

/** The calendar day of a moment in the machine's time zone, as the day separators read it. */
const dayOf = (ms: number): number => {
  const date = new Date(dated(ms));
  return date.getFullYear() * 10_000 + date.getMonth() * 100 + date.getDate();
};

/** Whether `head` stands under the head `above`: the same author on the same day. `above` is none when anything else is drawn between, or nothing is. */
export const joins = (above: Head | undefined, head: Head): boolean =>
  above !== undefined && above.author === head.author && dayOf(above.time) === dayOf(head.time);

/**
 * The positions of the messages that join the one above. `drawsBelow` says a summary or lines stand under a message, `isTinted` that its
 * block is the open thread's, which always draws its own head and so neither joins nor is joined.
 */
export function joined(
  messages: readonly Message[],
  drawsBelow: (message: Message) => boolean,
  isTinted: (message: Message) => boolean,
): ReadonlySet<number> {
  const out = new Set<number>();
  let above: Head | undefined;
  for (const message of messages) {
    const head = { author: message.sender, time: message.time };
    const tinted = isTinted(message);
    if (!tinted && joins(above, head)) out.add(message.position);
    above = tinted || drawsBelow(message) ? undefined : head;
  }
  return out;
}

/** Whether `message` opens the thread `open` names: the one message whose block is the selected band. A typed word opens none. */
export function opensThread(message: Message, channel: Channel, open: string | undefined): boolean {
  const thread = channel.threads.get(message.key);
  return thread !== undefined && !isWord(thread) && thread.key === open;
}

/** The joined messages among `messages`, those the channel's own list draws (the whole timeline when absent), `open` being the key of the open thread. */
export const channelJoins = (
  channel: Channel,
  open: string | undefined,
  messages = channel.timeline.flatMap((position) => messageAt(channel, position) ?? []),
): ReadonlySet<number> =>
  joined(
    messages,
    (message) => {
      const thread = channel.threads.get(message.key);
      return thread !== undefined && (isWord(thread) || showsSummary(thread, message.kind));
    },
    (message) => opensThread(message, channel, open),
  );

/** Whether `sender` is a bot: the device log names it one, or it published a profile, which only a bot can. */
export const isBot = (sender: Hex, reading: ReadingState): boolean =>
  reading.ownBots.has(sender) || reading.profiles.has(sender);

/** Whether `message` is a bot's notice, which a thread draws as a compact system event: the one rule of its grouping and its drawing. */
export const isSystemEvent = (message: Message, reading: ReadingState): boolean =>
  isNotice(message) && isBot(message.sender, reading);
