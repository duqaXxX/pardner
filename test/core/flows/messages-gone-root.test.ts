/**
 * A first message the chat no longer has (#221): a root that goes while the thread's session
 * starts or a hold waits cancels the wait first (a hold's question is deleted, its asker answers
 * nothing) and forgets the thread after.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { ThreadRef } from "../../../src/chat/seam.ts";
import { logger } from "../../../src/core/flows/talk.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { hold, type PlainAgent } from "../../support/plain-agent.ts";
import { MessagesWorld } from "./messages-world.ts";
import { ModeAgent } from "./mode-agent.ts";

/** What the thread forgot and froze: no entry, no hold, no request, and nothing reached the agent. */
async function assertForgotten(world: MessagesWorld, ref: ThreadRef): Promise<void> {
  assert.equal(world.state.thread(ref.channel, ref.thread), null, "entry forgotten");
  assert.equal(world.sessions.held(ref.channel, ref.thread), false, "hold freed");
  assert.deepEqual(world.chat.requests(), [], "no request left");
  assert.deepEqual(await world.prompts(), [], "nothing sent");
}

/** The root is deleted by the owner: gone for the chat, then told to the core. */
async function deleteRoot(world: MessagesWorld, ref: ThreadRef): Promise<void> {
  world.chat.keepThread(ref);
  await world.chat.as(OWNER).deletes({ id: ref.thread, ref });
}

/** A world whose agent holds the next process start until the returned gate is set. */
async function holdingStart(t: TestContext) {
  const agent = new ModeAgent();
  const gate = new AsyncEvent();
  agent.gates.start = gate;
  const world = await MessagesWorld.make(t, { agent });
  return { world, gate };
}

test("rootGone while the thread's session starts answers the message with nothing and forgets the thread", async (t) => {
  t.mock.method(logger, "info", () => {});
  const { world, gate } = await holdingStart(t);
  const ref = world.chat.openThread(world.channel, "hello");
  const sending = world.send({ ref, id: ref.thread, topLevel: true, text: "hello" });
  await world.settle();
  // The forget waits for the session's start to end, as a close does.
  const gone = deleteRoot(world, ref);
  await world.settle();
  gate.set();
  await Promise.all([sending, gone]);
  await world.settle();
  assert.ok(!world.shown(ref).some((line) => line.includes("Not sent")), "says nothing");
  assert.deepEqual(world.chat.dropped, [], "not even a line the chat would drop");
  await assertForgotten(world, ref);
});

test("rootGone while a hold waits does the same", async (t) => {
  t.mock.method(logger, "info", () => {});
  const world = await MessagesWorld.make(t);
  const ref = await world.opened("one");
  const neighbour = await world.opened("two");
  (world.agent as PlainAgent).next(hold());
  await world.says("a long job", neighbour.thread);
  await world.settle();
  const sending = world.says("and this", ref.thread);
  await world.asked("hold", ref);
  await deleteRoot(world, ref);
  await sending;
  await world.settle();
  assert.equal(world.state.thread(ref.channel, ref.thread), null);
  assert.equal(world.sessions.held(ref.channel, ref.thread), false);
  assert.deepEqual(
    world.chat.requests().filter((r) => r.ref.thread === ref.thread),
    [],
  );
  assert.equal((await world.prompts()).includes("and this"), false);
});

test("a reply queued behind the start is dropped while the thread is marked gone", async (t) => {
  const lines: string[] = [];
  t.mock.method(logger, "info", (line: string) => lines.push(line));
  const { world, gate } = await holdingStart(t);
  const closing = new AsyncEvent();
  const closeHeld = world.sessions.closeHeld.bind(world.sessions);
  // The session stays open and the thread marked gone while the queued reply runs.
  t.mock.method(world.sessions, "closeHeld", async (channel: string, thread: string) => {
    await closing.wait();
    return closeHeld(channel, thread);
  });
  const ref = world.chat.openThread(world.channel, "hello");
  const first = world.send({ ref, id: ref.thread, topLevel: true, text: "hello" });
  await world.settle();
  const second = world.says("and this", ref.thread);
  await world.settle();
  const gone = deleteRoot(world, ref);
  await world.settle();
  gate.set();
  await world.settle();
  assert.ok(
    lines.some((line) => line.includes("dropped a message")),
    "the queued reply was dropped by the check",
  );
  assert.deepEqual(world.chat.requests(), [], "no request");
  closing.set();
  await Promise.all([first, second, gone]);
  await world.settle();
  await assertForgotten(world, ref);
});

test("a thread held by a delete is not marked gone; a gone one is, until freed", async (t) => {
  const world = await MessagesWorld.make(t);
  const ref = await world.opened();
  assert.equal(world.sessions.holdDeleted(ref.channel, ref.thread), true);
  assert.equal(world.sessions.gone(ref.channel, ref.thread), false);
  world.sessions.free(ref.channel, ref.thread);
  assert.equal(world.sessions.holdGone(ref.channel, ref.thread), true);
  assert.equal(world.sessions.gone(ref.channel, ref.thread), true);
  world.sessions.free(ref.channel, ref.thread);
  assert.equal(world.sessions.gone(ref.channel, ref.thread), false);
});

test("rootGone while the start's model command runs forgets the thread and tells nothing", async (t) => {
  t.mock.method(logger, "info", () => {});
  const agent = new ModeAgent({ models: true });
  const gate = new AsyncEvent();
  agent.gates.setModel = gate;
  const world = await MessagesWorld.make(t, { agent });
  const ref = world.chat.openThread(world.channel, "hello");
  const before = world.inChannel();
  world.state.setDefaults(world.channel, { model: "big", effort: "default", mode: "normal" });
  const sending = world.send({
    ref,
    id: ref.thread,
    topLevel: true,
    text: "hello",
  });
  await world.settle();
  assert.deepEqual(agent.recorded.at(-1)?.models, ["big"], "the model command runs");
  const gone = deleteRoot(world, ref);
  await world.settle();
  gate.set();
  await Promise.all([sending, gone]);
  await world.settle();
  assert.deepEqual(world.inChannel().slice(before.length), [], "nothing told in the channel");
  assert.ok(
    !world.shown(ref).some((line) => /could not|gone|Not sent/i.test(line)),
    "nothing in the thread",
  );
  await assertForgotten(world, ref);
});

/**
 * A world whose start is stuck inside the agent's model command, until the process is interrupted:
 * then the command fails, as the agent's does.
 */
async function stuckModelCommand(t: TestContext) {
  const agent = new ModeAgent({ models: true });
  const gate = new AsyncEvent();
  agent.gates.setModel = gate;
  agent.modelFails = Object.assign(new Error("interrupted"), { name: "Interrupted" });
  const world = await MessagesWorld.make(t, { agent });
  t.after(() => gate.set());
  const ref = world.chat.openThread(world.channel, "hello");
  world.state.setDefaults(world.channel, { model: "big", effort: "default", mode: "normal" });
  const sending = world.send({
    ref,
    id: ref.thread,
    topLevel: true,
    text: "hello",
  });
  await world.settle();
  assert.deepEqual(agent.recorded.at(-1)?.models, ["big"], "the model command runs");
  const process = agent.sessions[0];
  assert.ok(process !== undefined);
  const interrupt = process.interrupt.bind(process);
  process.interrupt = async () => {
    gate.set();
    await interrupt();
  };
  return { world, ref, sending, gate };
}

test("rootGone while the start's model command is stuck interrupts it, forgets the thread and tells nothing [CR2-1]", async (t) => {
  t.mock.method(logger, "info", () => {});
  const { world, ref, sending } = await stuckModelCommand(t);
  const before = world.inChannel();
  let forgot = false;
  const gone = deleteRoot(world, ref).then(() => {
    forgot = true;
  });
  await world.settle();
  assert.ok(forgot, "the forget did not wait for a command that never ends");
  await Promise.all([sending, gone]);
  await world.settle();
  assert.deepEqual(world.inChannel().slice(before.length), [], "nothing told in the channel");
  assert.ok(
    !world.shown(ref).some((line) => /could not|gone|Not sent|Interrupted/i.test(line)),
    "nothing in the thread",
  );
  await assertForgotten(world, ref);
});

test("a start that fails while the thread is being forgotten tells nothing [CR2-4]", async (t) => {
  t.mock.method(logger, "info", () => {});
  const agent = new ModeAgent({ models: true });
  const gate = new AsyncEvent();
  agent.gates.setModel = gate;
  agent.modelFails = Object.assign(new Error("no such model"), { name: "ModelRefused" });
  const world = await MessagesWorld.make(t, { agent });
  const ref = world.chat.openThread(world.channel, "hello");
  const before = world.inChannel();
  world.state.setDefaults(world.channel, { model: "big", effort: "default", mode: "normal" });
  const sending = world.send({
    ref,
    id: ref.thread,
    topLevel: true,
    text: "hello",
  });
  await world.settle();
  const gone = deleteRoot(world, ref);
  await world.settle();
  gate.set(); // the command ends, with its own failure
  await Promise.all([sending, gone]);
  await world.settle();
  assert.deepEqual(world.inChannel().slice(before.length), [], "nothing told in the channel");
  assert.ok(
    !world.shown(ref).some((line) => /ModelRefused|could not|gone|Not sent/i.test(line)),
    "nothing in the thread",
  );
  await assertForgotten(world, ref);
});

test("a thread the chat reports deleted while its start's model command runs tells nothing [CR2-3]", async (t) => {
  t.mock.method(logger, "info", () => {});
  const { world, ref, sending, gate } = await stuckModelCommand(t);
  const before = world.inChannel();
  // What the chat tells the core once the relay returns the deletion of the thread.
  const deleting = world.inbound.deleted?.({ stop: [], threads: [ref], channels: [] });
  await world.settle();
  gate.set();
  await Promise.all([sending, deleting]);
  await world.settle();
  assert.deepEqual(world.inChannel().slice(before.length), [], "nothing told in the channel");
  assert.ok(
    !world.shown(ref).some((line) => /Interrupted|could not|gone|Not sent/i.test(line)),
    "nothing in the thread",
  );
  assert.equal(world.state.thread(ref.channel, ref.thread), null, "forgotten");
  assert.equal(world.sessions.held(ref.channel, ref.thread), false, "hold freed");
  assert.deepEqual(await world.prompts(), [], "nothing sent");
});
