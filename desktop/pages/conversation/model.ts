/**
 * What the conversation's column reads of the model before it draws (`ChannelView.swift`, `LinkModel.offlineLine`, `Summary.spoken`):
 * pure, so that a message's block is kept while nothing it reads has changed.
 */
import { botLight, type Presence } from "../shared/presence.ts";
import { queued } from "../shared/reading/derived.ts";
import type { Hex } from "../shared/reading/ids.ts";
import { type Message, refOf } from "../shared/reading/message.ts";
import {
  botName,
  botPictures,
  lastReplyWords,
  mention,
  replies,
  repliesWords,
  senderName,
  shownSessionTitle,
  statePill,
} from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import { awaitsBot, isWord, type Thread, threadState } from "../shared/reading/thread.ts";
import { isBot } from "../shared/rows/grouping.ts";

// MARK: a prompt's notes

/** What follows the bot's name in the line under a prompt whose bot is offline. */
export const OFFLINE_WORDS = "is offline. It gets this message when it is back.";

/**
 * The name of the bot whose offline line stands under `prompt`: none unless the bot has not taken the prompt, is among the person's active
 * bots and reads offline. An unknown light draws nothing.
 */
export function offlineBot(
  prompt: Message,
  thread: Thread | undefined,
  presence: Presence & { readonly activeBots: ReadonlySet<Hex> },
  reading: ReadingState,
): string | undefined {
  const bot = prompt.to;
  if (!thread || bot === undefined || !awaitsBot(thread, refOf(prompt))) return undefined;
  if (!presence.activeBots.has(bot) || botLight(bot, presence) !== "offline") return undefined;
  return botName(bot, reading);
}

/** Whether `prompt` waits behind one of its thread that still runs. */
export const promptQueued = (prompt: Message, thread: Thread | undefined): boolean =>
  thread !== undefined && queued(thread).has(prompt.key);

// MARK: the summary

/** What a summary says to a screen reader: the title when there is one, the bot, the replies, the last reply and the state word. */
export function spokenSummary(thread: Thread, bot: string | undefined): string {
  const state = thread.bot === undefined ? undefined : statePill(threadState(thread));
  return [
    shownSessionTitle(thread),
    bot,
    repliesWords(replies(thread)),
    lastReplyWords(thread),
    state,
  ]
    .filter((words) => words !== undefined)
    .join(", ");
}

// MARK: what a block reads beside its message

/** What a block draws of a message's sender, which is the reading's and not the message's. */
export interface Sender {
  readonly name: string;
  readonly pictures: readonly Uint8Array[];
  readonly bot: boolean;
  /** The `@name` a prompt opens with. */
  readonly mention?: string;
}

export interface Senders {
  /** By message key: the block's own message and, under a typed word, each message of the thread. */
  readonly by: ReadonlyMap<string, Sender>;
  /** The session's bot, as its summary names it. */
  readonly session?: Sender;
}

/** Who sent `message` and whoever answers under it, as its block draws them. */
export function sendersOf(
  message: Message,
  thread: Thread | undefined,
  reading: ReadingState,
): Senders {
  const who = (id: Hex): Sender => ({
    name: senderName(id, reading),
    pictures: botPictures(id, reading),
    bot: isBot(id, reading),
  });
  const by = new Map<string, Sender>();
  const add = (m: Message) => {
    const named = mention(m, reading);
    by.set(m.key, { ...who(m.sender), ...(named !== undefined && { mention: named }) });
  };
  add(message);
  const word = thread !== undefined && isWord(thread);
  if (word) for (const item of thread.items) if (item.item === "message") add(item);
  const bot = word ? undefined : thread?.bot;
  return { by, ...(bot !== undefined && { session: { ...who(bot), bot: true } }) };
}

// The pictures are a new list at each call: its elements are compared.
const same = (a: Sender | undefined, b: Sender | undefined): boolean =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.name === b.name &&
    a.bot === b.bot &&
    a.mention === b.mention &&
    a.pictures.length === b.pictures.length &&
    a.pictures.every((picture, at) => picture === b.pictures[at]));

/** Whether two readings of a block's senders draw the same. */
export const sameSenders = (a: Senders, b: Senders): boolean =>
  same(a.session, b.session) &&
  a.by.size === b.by.size &&
  [...a.by].every(([key, sender]) => same(sender, b.by.get(key)));
