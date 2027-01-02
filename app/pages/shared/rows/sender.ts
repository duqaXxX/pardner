/**
 * What a column draws of who sent a message, and the line under a prompt whose bot is away:
 * the conversation's blocks and the thread's rows read the same.
 */
import { shownInProse } from "../../../../src/notification/marks.ts";
import { type BotsPresence, isAway } from "../presence.ts";
import type { Hex } from "../reading/ids.ts";
import { type Message, refOf } from "../reading/message.ts";
import {
  bareSenderName,
  botDescription,
  botPictures,
  isBot,
  senderName,
  shownBot,
  updateWords,
} from "../reading/naming.ts";
import type { ReadingState } from "../reading/reading.ts";
import { awaitsBot, type Thread } from "../reading/thread.ts";

/** What a block draws of a message's sender, which is the reading's and not the message's. */
export interface Sender {
  readonly name: string;
  /** The name bare, which the mark takes its initial from. */
  readonly markName: string;
  readonly pictures: readonly Uint8Array[];
  readonly bot: boolean;
  /** A bot's description, if its owner gave it one. */
  readonly description?: string | undefined;
  /** The `@name` a prompt opens with. */
  readonly mention?: string;
}

/** The device `id` as a row draws its sender. */
export const senderOf = (id: Hex, reading: ReadingState): Sender => ({
  name: senderName(id, reading),
  markName: bareSenderName(id, reading),
  pictures: botPictures(id, reading),
  bot: isBot(id, reading),
  description: botDescription(id, reading),
});

/** Whether two readings of a sender draw the same: the pictures are a new list at each call, so its elements are compared. */
export const sameSender = (a: Sender | undefined, b: Sender | undefined): boolean =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.name === b.name &&
    a.markName === b.markName &&
    a.bot === b.bot &&
    a.description === b.description &&
    a.mention === b.mention &&
    a.pictures.length === b.pictures.length &&
    a.pictures.every((picture, at) => picture === b.pictures[at]));

/** What follows the bot's name in the line under a prompt whose bot is offline. */
export const OFFLINE_WORDS = "is offline. It gets this message when it is back.";

/**
 * The name of the bot whose offline line stands under `prompt`: none unless the bot has not taken the prompt, is among the person's active
 * bots and reads offline. An unknown light draws nothing.
 */
export function offlineBot(
  prompt: Message,
  thread: Thread | undefined,
  presence: BotsPresence,
  reading: ReadingState,
): string | undefined {
  const bot = prompt.to;
  if (!thread || bot === undefined || !awaitsBot(thread, refOf(prompt))) return undefined;
  if (!isAway(bot, presence)) return undefined;
  return shownBot(bot, reading);
}

/** The name of the bot `prompt` went to, when the prompt ended because that bot was removed (messages design 6). */
export function removedBot(
  prompt: Message,
  thread: Thread | undefined,
  reading: ReadingState,
): string | undefined {
  const { key, to } = prompt;
  const gone = thread?.whys.get(key) === "bot-removed" && thread.prompts.get(key) === "cut";
  return gone && to !== undefined ? shownBot(to, reading) : undefined;
}

/** The line under `prompt` when the bot it went to was too old to read it (messages design 11, rule 3). */
export function updateNote(
  prompt: Message,
  thread: Thread | undefined,
  reading: ReadingState,
): string | undefined {
  const { key, to } = prompt;
  return thread?.whys.get(key) === "newer-bot" && to !== undefined
    ? updateWords(shownInProse(shownBot(to, reading)))
    : undefined;
}
