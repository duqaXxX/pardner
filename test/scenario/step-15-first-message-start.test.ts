/**
 * Step 15 of the scenario the memory chat carries: a channel message that carries a start (the
 * settings the owner chose for the thread it opens) starts the thread with it over the channel's
 * defaults, which stay as they are; a second message in the thread meets the one session and
 * applies the start no more. The real daemon runs with the plain agent and the memory chat.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { say } from "../support/plain-agent.ts";
import { World } from "./world.ts";

test("a channel message with a start opens the thread with it once, and the channel's defaults stay", async (t) => {
  const world = World.make(t); // the channel's default effort is full
  await world.start();
  world.script(say("First."), say("Second."));
  const sent = await world.owner.says(world.channel, "start the work", {
    start: { model: "default", effort: "brief", mode: "normal" },
  });
  const thread = sent.ref.thread;
  await world.ended(thread);
  // The session was started again at the start's effort, and the prompt went to that one.
  assert.deepEqual(
    world.plain.starts.map((start) => start.effort),
    [null, "brief"],
  );
  await world.owner.says(world.channel, "go on", { thread });
  await world.ended(thread, 2);

  assert.deepEqual(world.prompts(), ["start the work", "go on"]);
  assert.equal(
    world.plain.sessions.length,
    2,
    "one session ran the thread, the first process was dropped",
  );
  assert.deepEqual(
    world.plain.starts.map((start) => start.effort),
    [null, "brief"],
    "the second message started nothing",
  );
  assert.deepEqual(world.chat.requests(), []);
  const state = JSON.parse(readFileSync(join(world.config, "state.json"), "utf8"));
  const channel = state.channels[world.channel];
  assert.equal(channel.defaults.effort, "full", "the channel's default is not the thread's");
  assert.equal(channel.threads[thread].effort, "brief");
  assert.equal("start" in channel.threads[thread], false, "used: its session id is stored");
  await world.finish();
});
