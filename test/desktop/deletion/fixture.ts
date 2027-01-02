/**
 * What the deletion's tests are built on: the page's reading model, folded from views made as
 * the link delivers them, with Alice as the person's own app and one bot. Synthetic ids.
 */
import assert from "node:assert/strict";
import type { Channel } from "../../../app/pages/shared/reading/channel.ts";
import { type Ref, refKey } from "../../../app/pages/shared/reading/ids.ts";
import type { Message } from "../../../app/pages/shared/reading/message.ts";
import { emptyReading, setOwn, takeViews } from "../../../app/pages/shared/reading/reading.ts";
import type { AnswerGroup, Thread } from "../../../app/pages/shared/reading/thread.ts";
import { hexOf } from "../reading/fixtures.ts";
import { BOT, CHANNEL, row } from "../reading/history-rig.ts";

export { BOT, CHANNEL };
export const ALICE = 2;
/** The ids as the device list and a message's sender write them. */
export const device = (byte: number): string => hexOf(byte, 32);
export const REMOVED = "removed from all your devices and from the relay. This cannot be undone.";
export const WORKING = " A session is working here. Deleting stops it.";

type Options = NonNullable<Parameters<typeof row>[2]>;

export class Fixture {
  reading = setOwn(emptyReading(), new Set([device(ALICE)]), new Set([device(BOT)]));
  #position = 0;

  /** Folds one message of the channel and returns its reference. */
  put(options: Options): Ref {
    const position = ++this.#position;
    this.take(row(CHANNEL, position, options));
    return { device: device(options.sender ?? ALICE), name: hexOf(position, 16) };
  }

  /** Folds one view as it is. */
  take(view: unknown): void {
    this.reading = takeViews(this.reading, [view]);
  }

  /** Alice's prompt to the bot: the opening one, or one inside `thread`. */
  prompt(text: string, thread?: Ref): Ref {
    return this.put({ row: "prompt", to: BOT, content: { text }, ...(thread && { thread }) });
  }

  /** The bot's start of a prompt, which names the turn. */
  start(prompt: Ref, thread?: Ref): Ref {
    return this.put({
      row: "started",
      sender: BOT,
      re: prompt,
      content: {},
      ...(thread && { thread }),
    });
  }

  /** A piece of the reply `turn` writes. */
  piece(markdown: string, turn: Ref, thread: Ref, at = 0): void {
    this.put({ row: "piece", sender: BOT, re: turn, thread, content: { at, markdown } });
  }

  /** The closing message of `turn`. */
  answer(turn: Ref, thread: Ref): Ref {
    const content = { texts: ["Done."] };
    return this.put({ row: "closing", sender: BOT, re: turn, thread, content });
  }

  /** A line of `turn`. */
  line(title: string, thread: Ref, turn: Ref): Ref {
    const content = { at: 0, title, status: "complete" };
    return this.put({ row: "line", sender: BOT, re: turn, thread, content });
  }

  get channel(): Channel {
    const held = this.reading.channels.get(CHANNEL);
    assert.ok(held, "the channel is held");
    return held;
  }

  message(ref: Ref): Message {
    const found = this.channel.messages.find((m) => m.key === refKey(ref));
    assert.ok(found, "the message is held");
    return found;
  }

  thread(root: Ref): Thread {
    const found = this.channel.threads.get(refKey(root));
    assert.ok(found, "the thread is held");
    return found;
  }

  /** The newest segment of an answer in the thread of `root`. */
  group(root: Ref): AnswerGroup {
    const found = this.thread(root).items.findLast((item) => item.item === "answer");
    assert.ok(found?.item === "answer", "an answer is held");
    return found;
  }
}
