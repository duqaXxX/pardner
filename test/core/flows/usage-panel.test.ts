/**
 * The usage read the owner asks the app for (`ChatInbound.panelUsage`): the gate before the read,
 * the read itself and what the bot answers. The cache's own rules are in `usage-read-now.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFlows } from "../../../src/core/flows/flows.ts";
import * as texts from "../../../src/core/texts.ts";
import { type Usage, UsageCache } from "../../../src/core/turn-end.ts";
import { PlainAgent } from "../../support/plain-agent.ts";
import { MessagesWorld } from "./messages-world.ts";

const READ_AT = 1_780_000_000_000;
const LIMITS: Usage = {
  session: { percent: 12, resetsAt: READ_AT + 60_000 },
  week: { percent: 40, resetsAt: null },
  account: null,
};

/** The flows of a world whose agent reports limits, over a cache whose reads the test answers. */
async function asking(t: Parameters<typeof MessagesWorld.make>[0], limits = true) {
  const world = await MessagesWorld.make(t, {
    agent: new PlainAgent(limits ? { usageLimits: true } : {}),
  });
  const state = { reads: 0, answer: LIMITS as Usage | Error };
  const usage = new UsageCache(
    async () => {
      state.reads += 1;
      if (state.answer instanceof Error) throw state.answer;
      return state.answer;
    },
    { now: () => READ_AT, warn: () => {} },
  );
  const stopping = new AbortController();
  const { inbound } = buildFlows({ ...world.deps, usage, stopped: stopping.signal });
  const ask = () => inbound.panelUsage();
  return { world, state, usage, stopping, ask, sessions: world.sessions };
}

const refused = (refusal: string) => ({ refusal });

test("it reads the limits now and answers them with their date", async (t) => {
  const { state, ask } = await asking(t);
  assert.deepEqual(await ask(), {
    at: READ_AT,
    session: LIMITS.session,
    week: LIMITS.week,
  });
  assert.equal(state.reads, 1);
});

test("an account with no plan is answered with its cost, as the bot's state says it", async (t) => {
  const { state, usage, ask } = await asking(t);
  state.answer = { session: null, week: null, account: null };
  usage.noteCost(1.5);
  assert.deepEqual(await ask(), { at: READ_AT, session: null, week: null, cost: 1.5 });
});

test("a read that fails is a refusal, whatever older limits the cache holds", async (t) => {
  const { state, usage, ask } = await asking(t);
  usage.current = LIMITS;
  usage.readAt = READ_AT - 1;
  state.answer = new Error("no answer");
  assert.deepEqual(await ask(), refused(texts.USAGE_UNREADABLE));
  assert.equal(state.reads, 1);
});

test("a read that leaves nothing to say is the same refusal", async (t) => {
  const { state, ask } = await asking(t);
  state.answer = { session: null, week: null, account: null };
  assert.deepEqual(await ask(), refused(texts.USAGE_UNREADABLE));
});

test("an agent that reports no limits is a refusal, and nothing is read", async (t) => {
  const { state, ask } = await asking(t, false);
  assert.deepEqual(await ask(), refused(texts.USAGE_UNREADABLE));
  assert.equal(state.reads, 0);
});

test("a daemon that holds no usage cache is a refusal", async (t) => {
  const world = await MessagesWorld.make(t, { agent: new PlainAgent({ usageLimits: true }) });
  const { inbound } = buildFlows(world.deps);
  assert.deepEqual(await inbound.panelUsage(), refused(texts.USAGE_UNREADABLE));
});

test("while this daemon's install blocks the starts, nothing is read", async (t) => {
  const { state, sessions, ask } = await asking(t);
  const release = sessions.blockStarts();
  assert.deepEqual(await ask(), refused(texts.USAGE_UPDATING));
  assert.equal(state.reads, 0);
  release();
  assert.deepEqual(await ask(), { at: READ_AT, session: LIMITS.session, week: LIMITS.week });
  assert.equal(state.reads, 1);
});

test("while another process updates pardner, nothing is read", async (t) => {
  const { state, sessions, ask } = await asking(t);
  t.mock.method(sessions, "refusesStarts", async () => true);
  assert.deepEqual(await ask(), refused(texts.USAGE_UPDATING));
  assert.equal(state.reads, 0);
});

test("an install that begins while the other process is asked about stops the read", async (t) => {
  const { state, sessions, ask } = await asking(t);
  t.mock.method(sessions, "refusesStarts", async () => {
    sessions.blockStarts();
    return false;
  });
  assert.deepEqual(await ask(), refused(texts.USAGE_UPDATING));
  assert.equal(state.reads, 0);
});

test("a bot that is stopping reads nothing and asks nothing", async (t) => {
  const { state, sessions, stopping, ask } = await asking(t);
  const gate = t.mock.method(sessions, "refusesStarts", async () => false);
  stopping.abort();
  assert.deepEqual(await ask(), refused(texts.USAGE_STOPPING));
  assert.equal(gate.mock.callCount(), 0);
  assert.equal(state.reads, 0);
});

test("a stop that comes while the other process is asked about stops the read", async (t) => {
  const { state, sessions, stopping, ask } = await asking(t);
  t.mock.method(sessions, "refusesStarts", async () => {
    stopping.abort();
    return false;
  });
  assert.deepEqual(await ask(), refused(texts.USAGE_STOPPING));
  assert.equal(state.reads, 0);
});
