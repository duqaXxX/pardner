/**
 * The order of what the owner sends into one thread or one channel, as the core takes it: a
 * prompt still reading its files, a stop and a typed message each take
 * their place in line when the provider hands them over, whatever each takes to finish. The
 * plain agent and the memory chat; a prompt that reads its files slowly stands in for a check
 * that takes longer for one message than for the one sent after it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import * as texts from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { type PlainAgent, say } from "../../support/plain-agent.ts";
import { MessagesWorld } from "./messages-world.ts";

const LIMIT = { timeout: 8000 };

/** A prompt whose files are still being read: `done` lets `content()` return. */
function slowPrompt(text: string, done: AsyncEvent) {
  return {
    content: async () => {
      await done.wait();
      return text;
    },
  };
}

const notSent = (lines: readonly string[]) =>
  lines.filter((line) => line === texts.NOT_SENT).length;

test(
  "a stop typed right after a prompt drops the prompt and posts no Nothing is running",
  LIMIT,
  async (t) => {
    const world = await MessagesWorld.make(t);
    const ref = await world.opened();
    const done = new AsyncEvent();
    const sending = world.send({ ref, id: "m-2", text: "second", ...slowPrompt("second", done) });
    await world.settle();
    await world.says("/stop", ref.thread); // handed over after the prompt, while it still reads
    done.set();
    await sending;
    await world.settle();
    // The prompt is not sent, by its ticket (`Not sent.`) or by the session's own stop.
    assert.deepEqual(await world.prompts(), ["first"]);
    assert.equal(notSent(world.shown(ref)), 1);
    assert.ok(!world.shown(ref).includes(texts.NOTHING_TO_STOP_THREAD));
    // Handed over the other way round, the prompt goes: the order is what the stop acts on.
    (world.agent as PlainAgent).next(say("fine"));
    await world.says("third", ref.thread);
    assert.deepEqual(await world.prompts(), ["first", "third"]);
  },
);

test(
  "a top-level stop is handed over after a thread's message sent before it",
  LIMIT,
  async (t) => {
    const world = await MessagesWorld.make(t);
    const ref = await world.opened();
    const done = new AsyncEvent();
    const sending = world.send({ ref, id: "m-2", text: "second", ...slowPrompt("second", done) });
    await world.settle();
    await world.says("/stop"); // the channel's own stop, handed over after the thread's prompt
    done.set();
    await sending;
    await world.settle();
    assert.deepEqual(await world.prompts(), ["first"]);
    assert.equal(notSent(world.shown(ref)), 1);
    assert.ok(!world.inChannel().includes(texts.NOTHING_TO_STOP));
  },
);

test(
  "a top-level stop is still handed over after a prompt of a new thread that answers last",
  LIMIT,
  async (t) => {
    const world = await MessagesWorld.make(t);
    // The first message of a new thread, whose files are read after the stop was handed over.
    const ref = world.chat.openThread(world.channel, "a new prompt");
    const done = new AsyncEvent();
    const sending = world.send({
      ref,
      id: "m-new",
      topLevel: true,
      text: "a new prompt",
      ...slowPrompt("a new prompt", done),
    });
    await world.settle();
    await world.says("/stop");
    done.set();
    await sending;
    await world.settle();
    assert.deepEqual(await world.prompts(), []);
    assert.equal(notSent(world.shown(ref)), 1);
    assert.equal(world.chat.requests().length, 0, "no setup is asked for the dropped prompt");
  },
);
