/** A deletion that waits for the person's yes, and the words that ask it (deletion design 3.8). */
import type { Hex, Ref } from "../reading/ids.ts";

export interface Ask {
  readonly subject: "message" | "prompt" | "exchange" | "reply" | "thread" | "channel";
  readonly channel: Hex;
  /** The messages to delete; none for a whole channel. */
  readonly targets: readonly Ref[];
  /** A turn is at work in what is deleted (D4): the text says so. */
  readonly working: boolean;
}

const TITLES: Record<Ask["subject"], string> = {
  message: "Delete this message?",
  prompt: "Delete this message?",
  exchange: "Delete this exchange?",
  reply: "Delete this reply?",
  thread: "Delete this thread?",
  channel: "Delete this channel?",
};

/** The question's title. */
export const askTitle = (ask: Ask): string => TITLES[ask.subject];

const REMOVED = "removed from all your devices and from the relay. This cannot be undone.";

const TEXTS: Record<Ask["subject"], string> = {
  message: `It is ${REMOVED}`,
  prompt: `The bot's answer is deleted with it. Both are ${REMOVED}`,
  exchange: `Your prompt is deleted with it. Both are ${REMOVED}`,
  reply: `Everything the bot wrote in it, steps and files included, is ${REMOVED}`,
  thread: `Every message in it, the bot's answers included, is ${REMOVED}`,
  channel: `Every thread and message in it is ${REMOVED} Your project files and Claude Code's own history on the bot's computer stay.`,
};

/** What the deletion removes, and that a turn at work is stopped. */
export const askText = (ask: Ask): string =>
  ask.working
    ? `${TEXTS[ask.subject]} A session is working here. Deleting stops it.`
    : TEXTS[ask.subject];
