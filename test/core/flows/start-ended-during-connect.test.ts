/**
 * A forget or a thread's deletion that lands while the first prompt's session connects ends the
 * start: the model command that follows the connect is never sent, so one that never answers
 * cannot hold the thread (review U1b, R4-1).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ThreadRef } from "../../../src/chat/seam.ts";
import { logger } from "../../../src/core/flows/talk.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { MessagesWorld } from "./messages-world.ts";
import { ModeAgent } from "./mode-agent.ts";

async function deleteRoot(world: MessagesWorld, ref: ThreadRef): Promise<void> {
  world.chat.keepThread(ref);
  await world.chat.as(OWNER).deletes({ id: ref.thread, ref });
}

test("a forgotten first message during the connect ends the start before its model command", async (t) => {
  t.mock.method(logger, "info", () => {});
  const agent = new ModeAgent({ models: true });
  const connect = new AsyncEvent();
  const model = new AsyncEvent();
  agent.gates.start = connect;
  agent.gates.setModel = model;
  agent.modelFails = Object.assign(new Error("interrupted"), { name: "Interrupted" });
  const world = await MessagesWorld.make(t, { agent });
  t.after(() => {
    connect.set();
    model.set();
  });
  const ref = world.chat.openThread(world.channel, "hello");
  world.state.setDefaults(world.channel, { model: "big", effort: "default", mode: "normal" });
  const sending = world.send({
    ref,
    id: ref.thread,
    topLevel: true,
    text: "hello",
  });
  await world.settle();
  let forgot = false;
  const gone = deleteRoot(world, ref).then(() => {
    forgot = true;
  });
  await world.settle();
  connect.set(); // the connect ends after the forget asked the start to end
  await world.settle();
  assert.deepEqual(
    agent.recorded.at(-1)?.models,
    [],
    "no model command is sent to a thread being forgotten",
  );
  assert.ok(forgot, "the forget hangs on the model command no one interrupted");
  await Promise.all([sending, gone]);
});

test("a deletion of the thread during the connect ends the start before its model command", async (t) => {
  t.mock.method(logger, "info", () => {});
  const agent = new ModeAgent({ models: true });
  const connect = new AsyncEvent();
  const model = new AsyncEvent();
  agent.gates.start = connect;
  agent.gates.setModel = model;
  agent.modelFails = Object.assign(new Error("interrupted"), { name: "Interrupted" });
  const world = await MessagesWorld.make(t, { agent });
  t.after(() => {
    connect.set();
    model.set();
  });
  const ref = world.chat.openThread(world.channel, "hello");
  world.state.setDefaults(world.channel, { model: "big", effort: "default", mode: "normal" });
  const sending = world.send({
    ref,
    id: ref.thread,
    topLevel: true,
    text: "hello",
  });
  await world.settle();
  let done = false;
  const deleting = world.inbound.deleted?.({ stop: [], threads: [ref], channels: [] })?.then(() => {
    done = true;
  });
  await world.settle();
  connect.set();
  await world.settle();
  assert.deepEqual(
    agent.recorded.at(-1)?.models,
    [],
    "no model command is sent to a thread being deleted",
  );
  assert.ok(done, "the delete hangs on the model command no one interrupted");
  await Promise.all([sending, deleting]);
});
