/**
 * What the conversation's tests build: the rows' `Session` (a prompt of alice's that the bot started) with what a channel's own list
 * holds beside it, and the link's events of it. Synthetic content.
 */
import type { Json, Reading } from "../../../app/host-interface.ts";
import type { Message } from "../../../app/pages/shared/reading/message.ts";
import type { Thread } from "../../../app/pages/shared/reading/thread.ts";
import { CHANNEL, hexOf } from "../reading/fixtures.ts";
import { ALICE, BOT, keyOf, type Ref, Session, task } from "../rows/session.ts";

export const CHANNEL_ID = hexOf(CHANNEL, 32);
export const ALICE_ID = hexOf(ALICE, 32);
export const BOT_ID = hexOf(BOT, 32);

export class Talk extends Session {
  /** A prompt to the bot at the top of the channel, which the bot has not taken. */
  prompted(text = "hello", time?: number): Ref {
    return this.put("prompt", ALICE, { text }, { to: BOT, ...(time !== undefined && { time }) });
  }

  /** A text between people at the top of the channel. */
  said(markdown: string, from = ALICE, time?: number): Ref {
    return this.put("text", from, { markdown }, { ...(time !== undefined && { time }) });
  }

  /** A line of the bot under the typed word `word`. */
  under(word: Ref, title: string, fields: Record<string, unknown> = {}): Ref {
    return this.put(
      "line",
      BOT,
      { at: 0, ...task(title, fields) },
      { re: this.wordTurn, thread: word },
    );
  }

  message([sender, name]: Ref): Message {
    const key = keyOf([sender, name]);
    const message = this.channel.messages.find((m) => m.key === key);
    if (!message) throw new Error(`no message ${key}`);
    return message;
  }

  threadAt(ref: Ref): Thread {
    const thread = this.channel.threads.get(keyOf(ref));
    if (!thread) throw new Error("no thread");
    return thread;
  }
}

/** The `delivered` event of the views the talk made since `from` of them. */
export const delivered = (talk: Session, from = 0): Reading => ({
  is: "delivered",
  views: talk.views.slice(from) as unknown as Json[],
});
