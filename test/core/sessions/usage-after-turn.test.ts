// The read of the usage limits at a turn's end: the read a turn's start makes is older than the
// message that opens a 5-hour window, so it has no reset for it.
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { TurnEndFields } from "../../../src/chat/seam.ts";
import { type Usage, UsageCache } from "../../../src/core/turn-end.ts";
import {
  authFail,
  fail,
  hold,
  PlainAgent,
  type PlainStep,
  say,
} from "../../support/plain-agent.ts";
import { settledTurn } from "../../support/settle.ts";
import { AskingWorld } from "../flows/asking-world.ts";

async function until(what: string, done: () => boolean): Promise<void> {
  for (let round = 0; round < 500 && !done(); round += 1) await settledTurn();
  assert.ok(done(), what);
}

const RESET = Date.now() + 3_600_000;
const window = (percent: number, resetsAt: number | null): Usage => ({
  session: { percent, resetsAt },
  week: null,
  account: null,
});

/** A world whose usage reads each wait for the test to answer them, in order. */
async function held(
  t: TestContext,
  updating?: () => Promise<boolean>,
  steps: readonly PlainStep[] = [say("done")],
  changed?: () => void,
) {
  const reads: ((usage: Usage) => void)[] = [];
  const usage = new UsageCache(
    () =>
      new Promise<Usage>((resolve) => {
        reads.push(resolve);
      }),
    changed === undefined ? {} : { changed },
  );
  const agent = new PlainAgent({ usageLimits: true });
  const world = await AskingWorld.make(t, {
    agent,
    usage,
    ...(updating !== undefined && { updating }),
  });
  const { session } = world.thread();
  agent.next(...steps);
  return { world, session, agent, usage, reads };
}

/** Turns of the event loop enough for a read that was going to start to have started. */
async function quiet(): Promise<void> {
  for (let round = 0; round < 50; round += 1) await settledTurn();
}

test("a turn whose start read has no reset is followed by a read that has one, with no second prompt", async (t) => {
  const { session, agent, usage, reads } = await held(t);
  const turn = await session.submit("hello");
  await until("the turn's start reads", () => reads.length === 1);
  reads[0]?.(window(0, null));
  await turn.done.wait();
  await until("a read after the turn's end", () => reads.length === 2);
  reads[1]?.(window(1, RESET));
  await until("the reset is in the cache", () => usage.current?.session?.resetsAt === RESET);
  assert.equal(agent.sessions[0]?.prompts.length, 1);
  await quiet();
  assert.equal(reads.length, 2);
});

test("a turn whose start read has the reset is followed by no read", async (t) => {
  const { session, reads } = await held(t);
  const turn = await session.submit("hello");
  await until("the turn's start reads", () => reads.length === 1);
  reads[0]?.(window(3, RESET));
  await turn.done.wait();
  await quiet();
  assert.equal(reads.length, 1);
});

test("the read after a turn waits for the turn-start read that is still running", async (t) => {
  const { session, reads } = await held(t);
  const turn = await session.submit("hello");
  await turn.done.wait();
  await quiet();
  assert.equal(reads.length, 1, "the turn's own read is still the only one");
  reads[0]?.(window(0, null));
  await until("a read after the turn-start one settled", () => reads.length === 2);
  reads[1]?.(window(1, RESET));
});

test("the read after a turn waits for the turn-start read that has not reached the cache yet", async (t) => {
  let answer: (updating: boolean) => void = () => {};
  const first = new Promise<boolean>((resolve) => {
    answer = resolve;
  });
  let asked = 0;
  // The connect asks first, then the turn-start read, whose answer alone waits.
  const { session, usage, reads } = await held(t, () =>
    asked++ === 1 ? first : Promise.resolve(false),
  );
  // An earlier reading with no reset, gone stale: what both of the turn's reads would replace.
  const earlier = usage.refreshIfStale();
  reads[0]?.(window(0, null));
  await earlier;
  usage.invalidate();
  const turn = await session.submit("hello");
  await turn.done.wait();
  await quiet();
  assert.equal(reads.length, 1, "no read before the turn-start one");
  answer(false);
  await until("the turn-start read", () => reads.length === 2);
  reads[1]?.(window(3, RESET));
});

test("the turn-end message is drawn without waiting for a usage read in flight", async (t) => {
  const { world, session, reads } = await held(t);
  const turn = await session.submit("hello");
  await until("the turn's start reads", () => reads.length === 1);
  await turn.done.wait();
  // The read is never answered and the clock never moves: a message that waited for it would not come.
  await until("the turn-end message", () => world.chat.calls("showTurnEnd").length === 1);
  const drawn = world.chat.calls("showTurnEnd")[0]?.args[0] as TurnEndFields;
  assert.equal(drawn.sessionLimit, null, "nothing was read yet");
});

test("starts blocked while the turn-start read runs: no read after the turn", async (t) => {
  const { world, session, reads } = await held(t);
  const turn = await session.submit("hello");
  await turn.done.wait();
  await quiet();
  assert.equal(reads.length, 1);
  world.sessions.blockStarts();
  reads[0]?.(window(0, null));
  await quiet();
  assert.equal(reads.length, 1);
});

test("the session closed while the turn-start read runs, then starts blocked: no read after the turn", async (t) => {
  const { world, session, reads } = await held(t);
  const turn = await session.submit("hello");
  await until("the turn's start reads", () => reads.length === 1);
  await turn.done.wait();
  await quiet();
  assert.equal(reads.length, 1);
  // A closed session has left the manager's map, so `blockStarts` does not reach it.
  await session.close();
  world.sessions.blockStarts();
  reads[0]?.(window(0, null));
  await quiet();
  assert.equal(reads.length, 1);
});

test("a turn that ended in the agent's authentication failure is followed by no read, the next turn is", async (t) => {
  // Held until the turn-start read has answered: the failure of a real request comes after it.
  const { session, agent, usage, reads } = await held(t, undefined, [hold(), authFail("log in")]);
  const turn = await session.submit("hello");
  await until("the turn's start reads", () => reads.length === 1);
  reads[0]?.(window(0, null));
  await quiet();
  agent.sessions[0]?.release();
  await turn.done.wait();
  await quiet();
  assert.equal(reads.length, 1);
  agent.next(say("done"));
  const next = await session.submit("again");
  await until("the next turn's start reads", () => reads.length === 2);
  reads[1]?.(window(0, null));
  await next.done.wait();
  await until("a read after the next turn's end", () => reads.length === 3);
  reads[2]?.(window(1, RESET));
  await until("the reset is in the cache", () => usage.current?.session?.resetsAt === RESET);
});

test("a turn is followed by its read when the read it waited for rejects", async (t) => {
  let broken = false;
  const { session, agent, usage, reads } = await held(t, undefined, [hold(), say("done")], () => {
    // What the cache tells its sink runs outside the read's own `try`, so it rejects the read, once.
    if (!broken) return;
    broken = false;
    throw new Error("the sink failed");
  });
  const turn = await session.submit("hello");
  await until("the turn's start reads", () => reads.length === 1);
  reads[0]?.(window(0, null));
  await quiet();
  // Another session's read, still running when the turn ends.
  usage.invalidate();
  usage.refreshIfStale().catch(() => {});
  await until("another read runs", () => reads.length === 2);
  agent.sessions[0]?.release();
  await turn.done.wait();
  await quiet();
  broken = true;
  reads[1]?.(window(0, null));
  await until("a read after the turn's end", () => reads.length === 3);
  reads[2]?.(window(1, RESET));
});

test("a turn that failed for another reason is followed by a read", async (t) => {
  const { session, reads } = await held(t, undefined, [fail("overloaded")]);
  const turn = await session.submit("hello");
  await until("the turn's start reads", () => reads.length === 1);
  reads[0]?.(window(0, null));
  await turn.done.wait();
  await until("a read after the turn's end", () => reads.length === 2);
  reads[1]?.(window(1, RESET));
});

test("an update elsewhere that begins while the turn-start read runs: no read after the turn", async (t) => {
  let updating = false;
  const { session, reads } = await held(t, async () => updating);
  const turn = await session.submit("hello");
  await until("the turn's start reads", () => reads.length === 1);
  await turn.done.wait();
  await quiet();
  updating = true;
  reads[0]?.(window(0, null));
  await quiet();
  assert.equal(reads.length, 1);
});
