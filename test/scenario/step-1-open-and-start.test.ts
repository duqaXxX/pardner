/**
 * Step 1 of the scenario the memory chat carries: a message opens a thread, nothing is asked, and
 * the prompt is sent after the channel's defaults are applied. The real daemon runs with the plain
 * agent and the memory chat selected by name in its `.env` (`world.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { say } from "../support/plain-agent.ts";
import { World } from "./world.ts";

test("a message in a bound channel opens a thread, asks nothing and sends the prompt", async (t) => {
  const world = World.make(t, { effort: null });
  await world.start();
  world.script(say("Hello there."));
  const sent = await world.owner.says(world.channel, "start the work");
  const thread = sent.ref.thread;
  await world.until(() => world.chat.messages(world.channel, thread).length === 2, "the reply");

  // The thread is the owner's message and the reply: no request, no summary line.
  assert.deepEqual(world.chat.requests(), []);
  assert.deepEqual(world.kinds(thread)[0], ["message", "start the work"]);
  assert.ok(world.kinds(thread).every(([kind]) => kind !== "request"));
  assert.deepEqual(world.chat.texts(world.channel), ["start the work"]);
  assert.deepEqual(world.prompts(), ["start the work"]);
  // Nothing was set: the session started once, at the agent's own effort.
  assert.deepEqual(
    world.plain.starts.map((start) => start.effort),
    [null],
  );
  await world.finish();
});

test("the channel's default effort starts the session at that effort", async (t) => {
  const world = World.make(t);
  await world.start();
  world.script(say("Hello there."));
  const sent = await world.owner.says(world.channel, "start the work");
  await world.until(
    () => world.chat.messages(world.channel, sent.ref.thread).length === 2,
    "the reply",
  );

  // The agent was started again at the chosen effort, since it cannot change one on a live
  // session, and the prompt went to that session, once, as the owner wrote it.
  assert.deepEqual(
    world.plain.starts.map((start) => [start.effort, start.resume]),
    [
      [null, null],
      ["full", null],
    ],
  );
  assert.deepEqual(world.prompts(), ["start the work"]);
  assert.deepEqual(
    world.plain.sessions.map((session) => session.prompts.length),
    [0, 1],
  );
  assert.deepEqual(world.chat.requests(), []);
  await world.finish();
});

test("an effort the agent lacks starts the session at its own", async (t) => {
  for (const effort of ["default", "high"]) {
    const world = World.make(t, { effort });
    await world.start();
    await world.owner.says(world.channel, "start the work");
    await world.until(() => world.prompts().length === 1, "the prompt");

    assert.deepEqual(
      world.plain.starts.map((start) => start.effort),
      [null],
    );
    await world.finish();
  }
});
