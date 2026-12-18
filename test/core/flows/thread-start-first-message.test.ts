/**
 * The start a thread's first message chose (new thread settings window design, 5): a top-level
 * message with `start` opens its thread with it over the channel's defaults, which stay as they
 * are; a hold's Cancel or a stop keeps it for the next message, also across a restart (it is the
 * thread's entry in `state.json` until the first session id is stored). Over the memory chat, the
 * plain agent with models and modes (`ModeAgent`) and the real core.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import type { ChannelDefaults } from "../../../src/chat/seam.ts";
import * as texts from "../../../src/core/texts.ts";
import { AsyncEvent } from "../../support/fake-clock.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { hold, saved, say } from "../../support/plain-agent.ts";
import { MessagesWorld } from "./messages-world.ts";
import { BYPASS_MODE, ModeAgent, PLAN_MODE } from "./mode-agent.ts";

const LIMIT = { timeout: 20000 };
const START: ChannelDefaults = { model: "big", effort: "full", mode: "bypass" };
const DEFAULTS: ChannelDefaults = { model: "standard", effort: "brief", mode: "normal" };

const agentOf = () =>
  new ModeAgent({
    models: true,
    live: true,
    plan: true,
    words: { model: "model", effort: "effort" },
  });

/** A world whose first turn says `hi`; with `first` false the test scripts the agent's turns itself. */
async function worldOf(t: TestContext, first = true) {
  const agent = agentOf();
  if (first) agent.next(say("hi"), saved("saved-1", 1));
  const world = await MessagesWorld.make(t, { agent });
  t.after(() => agent.openGates());
  world.state.setDefaults(world.channel, DEFAULTS);
  return { world, agent };
}

/** The first message of a new thread of the main channel, with `start`, handed over by hand. */
function opening(world: MessagesWorld, start: ChannelDefaults | undefined, text = "hello") {
  const ref = world.chat.openThread(world.channel, text);
  const sending = world.send({
    ref,
    id: ref.thread,
    topLevel: true,
    text,
    ...(start !== undefined && { start }),
  });
  return { ref, sending };
}

/** The thread's entry as `state.json` holds it on disk. */
function onDisk(world: MessagesWorld, ref: { channel: string; thread: string }) {
  const file = JSON.parse(readFileSync(join(world.folder, "state.json"), "utf8")) as {
    channels: Record<string, { defaults?: unknown; threads: Record<string, { start?: unknown }> }>;
  };
  return file.channels[ref.channel]?.threads[ref.thread];
}

/** A thread of the folder whose first turn does not end, so that the next first message meets the hold. */
async function busyElsewhere(world: MessagesWorld, agent: ModeAgent) {
  agent.next(hold());
  await world.opened("busy elsewhere");
}

test(
  "a thread starts with its message's start over the channel's defaults, which stay as they are",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const { ref, sending } = opening(world, START);
    await sending;
    await world.settle();
    assert.deepEqual(agent.recorded[0]?.models, ["big"]);
    assert.deepEqual(agent.recorded[0]?.efforts, ["full"]);
    assert.deepEqual(agent.recorded[0]?.modes, [BYPASS_MODE]);
    assert.equal(world.state.thread(ref.channel, ref.thread)?.effort, "full");
    assert.equal(world.state.thread(ref.channel, ref.thread)?.bypass, true);
    assert.deepEqual(world.state.channel(world.channel)?.defaults, DEFAULTS);
    const written = JSON.parse(readFileSync(join(world.folder, "state.json"), "utf8"));
    assert.deepEqual(written.channels[world.channel].defaults, DEFAULTS, "and on disk");
    // The next thread has no start of its own: it reads the channel's defaults.
    agent.next(say("again"), saved("saved-2", 1));
    const next = await world.opened("second");
    assert.deepEqual(agent.recorded[1]?.models, ["standard"]);
    assert.equal(world.state.thread(next.channel, next.thread)?.effort, "brief");
    assert.equal(world.state.thread(next.channel, next.thread)?.bypass, null);
  },
);

test("a channel with no defaults starts a thread with the message's start", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  world.state.setDefaults(world.channel, { model: "default", effort: "default", mode: "normal" });
  const { sending } = opening(world, { ...START, mode: "normal" });
  await sending;
  await world.settle();
  assert.deepEqual(agent.recorded[0]?.models, ["big"]);
  assert.deepEqual(agent.recorded[0]?.modes, []);
});

test(
  "Plan with bypass from a message stores bypass off until the plan is approved",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const { ref, sending } = opening(world, {
      model: "default",
      effort: "default",
      mode: "plan",
      bypass: true,
    });
    await sending;
    await world.settle();
    assert.deepEqual(agent.recorded[0]?.modes, [PLAN_MODE]);
    assert.equal(world.state.thread(ref.channel, ref.thread)?.bypass, false);
    const settings = world.sessions.get(ref.channel, ref.thread)?.settings();
    assert.deepEqual([settings?.mode, settings?.bypass], ["plan", true]);
  },
);

test("the thread's start is on disk until its first session id is stored", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  agent.gates.start = new AsyncEvent();
  const { ref, sending } = opening(world, START);
  await world.settle();
  assert.deepEqual(onDisk(world, ref)?.start, START, "kept while the thread has no session id");
  assert.equal(world.state.thread(ref.channel, ref.thread)?.sessionId, null);
  agent.gates.start.set();
  await sending;
  await world.settle();
  assert.ok(world.state.thread(ref.channel, ref.thread)?.sessionId, "the agent gave the id");
  assert.equal(world.state.thread(ref.channel, ref.thread)?.start, null);
  assert.equal("start" in (onDisk(world, ref) ?? {}), false, "gone from the file with it");
});

test("a message with no start writes no start", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  const { ref, sending } = opening(world, undefined);
  await sending;
  assert.equal(world.state.thread(ref.channel, ref.thread)?.start, null);
  assert.equal("start" in (onDisk(world, ref) ?? {}), false);
});

test(
  "a defaults word at the top ignores the start: the channel's default changes, no thread opens",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t);
    const ref = world.chat.openThread(world.channel, "/model big");
    await world.send({
      ref,
      id: ref.thread,
      topLevel: true,
      text: "/model big",
      start: { ...START, mode: "plan" },
    });
    assert.equal(world.state.channel(world.channel)?.defaults?.model, "big");
    assert.equal(world.state.channel(world.channel)?.defaults?.mode, "normal");
    assert.equal(world.state.thread(ref.channel, ref.thread), null);
    assert.equal(agent.recorded.length, 0);
  },
);

test(
  "a same-folder hold's Cancel keeps the start for the next message, whatever the defaults became",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t, false);
    await busyElsewhere(world, agent);
    agent.next(say("hi"), saved("saved-1", 1));
    const { ref, sending } = opening(world, START);
    const open = await world.asked("hold", ref);
    await world.chat.as(OWNER).answers(open.requestId, { type: "hold", send: false });
    await sending;
    assert.ok(world.shown(ref).includes(texts.NOT_SENT));
    assert.equal(world.sessions.get(ref.channel, ref.thread)?.startChoice?.model, "big");
    assert.deepEqual(world.state.thread(ref.channel, ref.thread)?.start, START);
    // The owner changes the channel's defaults, and writes again: the thread keeps its own start.
    world.state.setDefaults(world.channel, { model: "small", effort: "brief", mode: "normal" });
    const again = world.says("again", ref.thread);
    const second = await world.asked("hold", ref);
    await world.chat.as(OWNER).answers(second.requestId, { type: "hold", send: true });
    await again;
    await world.settle();
    const last = agent.recorded.at(-1);
    assert.deepEqual(last?.models, ["big"]);
    assert.deepEqual(last?.modes, [BYPASS_MODE]);
    assert.deepEqual(last?.efforts, ["full"]);
    assert.equal(
      world.state.thread(ref.channel, ref.thread)?.start,
      null,
      "used: the id is stored",
    );
  },
);

test("a stop while the start settles keeps the start for the next message", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const gate = new AsyncEvent();
  agent.gates.start = gate;
  const { ref, sending } = opening(world, START);
  await world.settle();
  await world.says("/stop", ref.thread);
  await world.settle();
  gate.set();
  await sending;
  await world.settle();
  assert.deepEqual(await world.prompts(), []);
  assert.equal(world.sessions.get(ref.channel, ref.thread)?.startChoice?.model, "big");
  assert.deepEqual(world.state.thread(ref.channel, ref.thread)?.start, START);
  world.state.setDefaults(world.channel, DEFAULTS);
  delete agent.gates.start;
  await world.says("again", ref.thread);
  await world.settle();
  assert.deepEqual(await world.prompts(), ["again"]);
  assert.deepEqual(agent.recorded.at(-1)?.models, ["big"]);
  assert.deepEqual(agent.recorded.at(-1)?.modes, [BYPASS_MODE]);
  assert.equal(world.state.thread(ref.channel, ref.thread)?.start, null);
});

test(
  "a manager built again on the same state.json after a Cancel starts the next message with the stored start",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t, false);
    await busyElsewhere(world, agent);
    agent.next(say("hi"), saved("saved-1", 1));
    const { ref, sending } = opening(world, START);
    const open = await world.asked("hold", ref);
    await world.chat.as(OWNER).answers(open.requestId, { type: "hold", send: false });
    await sending;
    assert.deepEqual(onDisk(world, ref)?.start, START);
    agent.openGates();
    await world.sessions.closeAll();
    // The restart: a new store and manager on the file, the defaults changed meanwhile.
    const later = agentOf();
    later.next(say("hi"), saved("saved-9", 1));
    const again = await MessagesWorld.make(t, { agent: later, restartOf: world });
    again.state.setDefaults(again.channel, { model: "small", effort: "brief", mode: "normal" });
    assert.deepEqual(again.state.thread(ref.channel, ref.thread)?.start, START);
    await again.says("again", ref.thread);
    await again.settle();
    assert.deepEqual(await again.prompts(), ["again"]);
    assert.deepEqual(later.recorded[0]?.models, ["big"]);
    assert.deepEqual(later.recorded[0]?.modes, [BYPASS_MODE]);
    assert.deepEqual(later.recorded[0]?.efforts, ["full"]);
    assert.equal(again.state.thread(ref.channel, ref.thread)?.start, null);
  },
);

test(
  "a restart between the queued prompt and the agent's session id still finds the start",
  LIMIT,
  async (t) => {
    const { world, agent } = await worldOf(t, false);
    agent.next(hold());
    // The process stops before the agent's session id is written: the write never lands.
    t.mock.method(world.state, "setSession", () => {});
    const { ref, sending } = opening(world, START);
    await sending;
    await world.settle();
    assert.deepEqual(await world.prompts(), ["hello"], "the prompt was queued");
    assert.equal(world.state.thread(ref.channel, ref.thread)?.sessionId, null);
    assert.deepEqual(onDisk(world, ref)?.start, START, "the entry keeps it");
    agent.openGates();
    await world.sessions.closeAll();
    const later = agentOf();
    later.next(say("hi"), saved("saved-9", 1));
    const again = await MessagesWorld.make(t, { agent: later, restartOf: world });
    again.state.setDefaults(again.channel, { model: "small", effort: "brief", mode: "normal" });
    await again.says("once more", ref.thread);
    await again.settle();
    assert.deepEqual(later.recorded[0]?.models, ["big"]);
    assert.deepEqual(later.recorded[0]?.modes, [BYPASS_MODE]);
    assert.equal(again.state.thread(ref.channel, ref.thread)?.start, null);
  },
);

test("a thread pruned with no session takes its start with it", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t, false);
  await busyElsewhere(world, agent);
  const { ref, sending } = opening(world, START);
  const open = await world.asked("hold", ref);
  await world.chat.as(OWNER).answers(open.requestId, { type: "hold", send: false });
  await sending;
  const removed = world.state.prune(() => 1_000, 1_000 + 86_401);
  assert.ok(removed.some((r) => r.ref.thread === ref.thread));
  assert.equal(world.state.thread(ref.channel, ref.thread), null);
  assert.equal(onDisk(world, ref), undefined);
});
