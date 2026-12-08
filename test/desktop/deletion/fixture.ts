/**
 * What the deletion's tests are built on (`ScrollFixture` of `DeletionModelTests.swift`): the page's reading model, folded from views made as
 * the link delivers them, with Alice as the person's own app and one bot. Synthetic ids.
 */
import assert from "node:assert/strict";
import type { Channel } from "../../../desktop/pages/shared/reading/channel.ts";
import { type Ref, refKey } from "../../../desktop/pages/shared/reading/ids.ts";
import type { Message } from "../../../desktop/pages/shared/reading/message.ts";
import { emptyReading, setOwn, takeViews } from "../../../desktop/pages/shared/reading/reading.ts";
import type { AnswerGroup, Thread } from "../../../desktop/pages/shared/reading/thread.ts";
import { hexOf } from "../reading/fixtures.ts";
import { BOT, CHANNEL, row } from "../reading/history-rig.ts";
import { answerNameOf, answerNamesOf } from "../reading/parity/reading-fold.ts";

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
    this.reading = takeViews(this.reading, [view], answerNamesOf([view]));
  }

  /** Alice's prompt to the bot: the opening one, or one inside `thread`. */
  prompt(text: string, thread?: Ref): Ref {
    return this.put({ kind: 2, to: BOT, content: { text }, ...(thread && { thread }) });
  }

  /** The bot's start of a prompt. */
  start(prompt: Ref, thread?: Ref): Ref {
    return this.put({ kind: 3, sender: BOT, re: prompt, content: {}, ...(thread && { thread }) });
  }

  /** A part of the answer being written to `prompt`, which names the answer and not the prompt. Returns the answer's reference. */
  part(markdown: string, prompt: Ref, thread: Ref): Ref {
    const answer = { device: device(BOT), name: answerNameOf(prompt) };
    this.put({ kind: 4, sender: BOT, re: answer, thread, content: { markdown } });
    return answer;
  }

  /** The bot's whole answer to `prompt`. */
  answer(prompt: Ref, thread: Ref): Ref {
    return this.put({ kind: 5, sender: BOT, re: prompt, thread, content: { markdown: "Done." } });
  }

  /** A line of a turn. */
  line(title: string, thread: Ref, prompt: Ref): Ref {
    const task = {
      title,
      status: "complete",
      details: null,
      output: null,
      task: false,
      message: false,
      calls: 0,
      preview: null,
      startedAt: null,
    };
    return this.put({ sender: BOT, re: prompt, thread, content: { say: "task", task } });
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
