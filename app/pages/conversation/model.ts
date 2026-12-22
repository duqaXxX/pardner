/**
 * What the conversation's column reads of the model before it draws:
 * pure, so that a message's block is kept while nothing it reads has changed.
 */
import { queued } from "../shared/reading/derived.ts";
import type { Message } from "../shared/reading/message.ts";
import {
  lastReplyWords,
  mention,
  OFFLINE_STATE,
  replies,
  repliesWords,
  shownSessionTitle,
  statePill,
} from "../shared/reading/naming.ts";
import type { ReadingState } from "../shared/reading/reading.ts";
import { isWord, type Thread, threadState } from "../shared/reading/thread.ts";
import { type Sender, sameSender, senderOf } from "../shared/rows/sender.ts";

// MARK: a prompt's notes

/** Whether `prompt` waits behind one of its thread that still runs. */
export const promptQueued = (prompt: Message, thread: Thread | undefined): boolean =>
  thread !== undefined && queued(thread).has(prompt.key);

// MARK: the summary

/** What a summary says to a screen reader: the title when there is one, the bot, the replies, the last reply, the state word and whether a reply is unread. `away` is `runsAway` of the thread. */
export function spokenSummary(
  thread: Thread,
  bot: string | undefined,
  away = false,
  unread = false,
): string {
  const state =
    thread.bot === undefined ? undefined : away ? OFFLINE_STATE : statePill(threadState(thread));
  return [
    shownSessionTitle(thread),
    bot,
    repliesWords(replies(thread)),
    lastReplyWords(thread),
    state,
    unread ? "Unread reply" : undefined,
  ]
    .filter((words) => words !== undefined)
    .join(", ");
}

// MARK: what a block reads beside its message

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
  const by = new Map<string, Sender>();
  const add = (m: Message) => {
    const named = mention(m, reading);
    by.set(m.key, {
      ...senderOf(m.sender, reading),
      ...(named !== undefined && { mention: named }),
    });
  };
  add(message);
  const word = thread !== undefined && isWord(thread);
  if (word) for (const item of thread.items) if (item.item === "message") add(item);
  const bot = word ? undefined : thread?.bot;
  return { by, ...(bot !== undefined && { session: { ...senderOf(bot, reading), bot: true } }) };
}

/** Whether two readings of a block's senders draw the same. */
export const sameSenders = (a: Senders, b: Senders): boolean =>
  sameSender(a.session, b.session) &&
  a.by.size === b.by.size &&
  [...a.by].every(([key, sender]) => sameSender(sender, b.by.get(key)));
