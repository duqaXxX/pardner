/**
 * Every line the bot tells in a thread in answer to `/model`, `/effort`, `/bypass-permissions` or `/plan` names
 * the message that held the word in `answers` (session settings design 3.5, round 1 of the app
 * unit), a confirmation, a refusal and a line that says nothing took effect alike, so the app
 * hides the line that confirms the word it sent and no other. A line told for anything else names
 * none. Over the memory chat, which records the options of each `tell`.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { Capabilities } from "../../../src/agent/seam.ts";
import type { ThreadRef } from "../../../src/chat/seam.ts";
import * as texts from "../../../src/core/texts.ts";
import { fill, named } from "../../../src/core/texts.ts";
import { OWNER } from "../../support/memory-chat.ts";
import { hold, say } from "../../support/plain-agent.ts";
import { HoldWorld } from "./hold-world.ts";
import { PLAIN_NAMES } from "./messages-world.ts";
import { BYPASS_MODE, DEFAULT_MODE, ModeAgent, PLAN_MODE } from "./mode-agent.ts";

const LIMIT = { timeout: 8000 };
const WORDS = { model: "model", effort: "effort" };

async function worldOf(t: TestContext, over: Partial<Capabilities> = {}, plan = true) {
  const agent = new ModeAgent({ models: true, live: true, plan, words: WORDS });
  (agent as { capabilities: Capabilities }).capabilities = Object.freeze({
    ...agent.capabilities,
    ...over,
  });
  const world = await HoldWorld.make(t, { agent });
  return { world, agent };
}

/** The lines told in the thread and what each names it answers (`undefined` for none). */
const tells = (world: HoldWorld, ref: ThreadRef) =>
  world.chat
    .calls("tell")
    .filter((call) => call.ref?.channel === ref.channel && call.ref.thread === ref.thread)
    .map((call) => ({
      text: call.args[0] as string,
      answers: (call.args[1] as { answers?: string } | undefined)?.answers,
    }));

/** Types `word` in the thread and returns the lines told since, with the id of the word's message. */
async function typed(world: HoldWorld, ref: ThreadRef, word: string) {
  const before = tells(world, ref).length;
  const sent = await world.says(word, ref.thread);
  await world.settle();
  return { id: sent.id, lines: tells(world, ref).slice(before) };
}

test("a confirmation of a word names the word's message", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  const ref = await world.opened("hello");
  for (const word of [
    "/model big",
    "/effort full",
    "/bypass-permissions on",
    "/plan on",
    "/plan off",
    "/bypass-permissions off",
  ]) {
    const { id, lines } = await typed(world, ref, word);
    assert.equal(lines.length, 1, word);
    assert.equal(lines[0]?.answers, id, word);
  }
});

test("a refusal of a word names the word's message too", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  const ref = await world.opened("hello");
  for (const word of ["/model opsu", "/effort turbo", "/model big extra"]) {
    const { id, lines } = await typed(world, ref, word);
    assert.equal(lines.length, 1, word);
    assert.equal(lines[0]?.answers, id, word);
  }
});

test("two words typed one after the other each name their own message", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  const ref = await world.opened("hello");
  const first = await typed(world, ref, "/model big");
  const second = await typed(world, ref, "/effort full");
  assert.notEqual(first.id, second.id);
  assert.equal(first.lines[0]?.answers, first.id);
  assert.equal(second.lines[0]?.answers, second.id);
});

test("a word made when the turn ends names the word's message", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await world.opened("hello");
  agent.next(say("Working"), hold());
  await world.says("work", ref.thread);
  await world.settle();
  const before = tells(world, ref).length;
  const waiting = world.says("/model big", ref.thread);
  await world.settle();
  agent.sessions[0]?.release();
  const sent = await waiting;
  await world.settle();
  const lines = tells(world, ref).slice(before);
  assert.equal(lines.at(-1)?.answers, sent.id);
});

test("a word a stop dropped names the word's message", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await world.opened("hello");
  agent.next(say("Working"), hold());
  await world.says("work", ref.thread);
  await world.settle();
  const waiting = world.says("/model big", ref.thread);
  await world.settle();
  await world.says("/stop", ref.thread);
  const sent = await waiting;
  await world.settle();
  const line = tells(world, ref).find((one) => one.text === texts.THREAD_SET_STOPPED);
  assert.equal(line?.answers, sent.id);
});

test("a word before the session started names the word's message", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  await world.busy(); // a neighbour in the folder: the hold asks, and Cancel undoes the start
  const { ref, sending, question } = await world.held();
  await world.chat.as(OWNER).answers(question.requestId, { type: "hold", send: false });
  await sending;
  await world.settle();
  for (const word of ["/model big", "/bypass-permissions on", "/plan on"]) {
    const { id, lines } = await typed(world, ref, word);
    assert.equal(lines.at(-1)?.answers, id, word);
  }
});

test("a mode the agent does not offer is refused naming the word's message", LIMIT, async (t) => {
  const { world } = await worldOf(t, {}, false);
  const ref = await world.opened("hello");
  const plan = await typed(world, ref, "/plan on");
  assert.equal(plan.lines.at(-1)?.text, named(texts.PLAN_UNAVAILABLE, PLAIN_NAMES));
  assert.equal(plan.lines.at(-1)?.answers, plan.id);
});

test("a bypass the agent answers with another mode names the word's message", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  agent.answers.set(BYPASS_MODE, DEFAULT_MODE);
  const ref = await world.opened("hello");
  const { id, lines } = await typed(world, ref, "/bypass-permissions on");
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.answers, id);
});

test("a line told for anything else names no word", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await world.opened("hello");
  agent.next(say("Working"), hold());
  await world.says("work", ref.thread);
  await world.settle();
  await world.says("/stop", ref.thread);
  await world.settle();
  const { lines } = await typed(world, ref, "/model");
  assert.deepEqual(lines, []);
  assert.ok(
    tells(world, ref).every((one) => one.answers === undefined),
    "no word of settings was typed",
  );
});

test("a bypass the agent does not offer is refused naming the word's message", LIMIT, async (t) => {
  const { world } = await worldOf(t, {
    permissionModes: { default: DEFAULT_MODE, auto: null, bypass: null, plan: PLAN_MODE },
  });
  const ref = await world.opened("hello");
  for (const word of ["/bypass-permissions on", "/bypass-permissions off"]) {
    const { id, lines } = await typed(world, ref, word);
    assert.equal(lines.at(-1)?.text, named(texts.BYPASS_UNAVAILABLE, PLAIN_NAMES), word);
    assert.equal(lines.at(-1)?.answers, id, word);
  }
});

test("a plan word with a request is refused naming the word's message", LIMIT, async (t) => {
  const { world } = await worldOf(t);
  const ref = await world.opened("hello");
  const { id, lines } = await typed(world, ref, "/plan prepare a plan");
  assert.equal(lines.at(-1)?.text, texts.PLAN_TAKES_NO_TEXT);
  assert.equal(lines.at(-1)?.answers, id);
});

test("a word whose model the agent does not name still names its message", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  agent.usage = "unknown";
  const ref = await world.opened("hello");
  await typed(world, ref, "/model big");
  const before = world.session(ref);
  await before.close(); // an idle close: the agent keeps the model, the new session cannot read it
  await world.settle();
  const { id, lines } = await typed(world, ref, "/effort full");
  assert.equal(
    lines.at(-1)?.text,
    fill(texts.THREAD_SET_NO_MODEL, { effort: "full", mode: "normal" }),
  );
  assert.equal(lines.at(-1)?.answers, id);
});

test("a word whose handler fails is reported naming the word's message", LIMIT, async (t) => {
  const { world, agent } = await worldOf(t);
  const ref = await world.opened("hello");
  agent.modelFails = new Error("the model command was interrupted");
  const { id, lines } = await typed(world, ref, "/model big");
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.answers, id);
});
