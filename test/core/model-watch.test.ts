/**
 * The read of the agent's models at the daemon's start (bot setup design 3.1): asked once, again
 * every `RETRY_SECONDS` only while no list is known, never reported after the stop.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentModels, ModelInfo } from "../../src/agent/seam.ts";
import { ModelWatch, RETRY_LIMIT_SECONDS, RETRY_SECONDS } from "../../src/core/model-watch.ts";
import { FakeClock } from "../support/fake-clock.ts";

const LIMIT = { timeout: 10_000 };

function model(value: string): ModelInfo {
  return {
    value,
    isDefault: false,
    resolvedModel: null,
    displayName: value,
    description: null,
    supportsEffort: false,
    supportedEffortLevels: [],
  };
}
const LISTED: AgentModels = { models: [model("opus")], account: { name: "alice", plan: null } };

/** A watch over reads the test scripts: each call takes the next outcome. */
function world(outcomes: Array<AgentModels | Error>, known = () => false) {
  const clock = new FakeClock();
  const reported: AgentModels[] = [];
  let reads = 0;
  const watch = new ModelWatch({
    read: async () => {
      const next = outcomes[reads] ?? new Error("no more outcomes");
      reads += 1;
      if (next instanceof Error) throw next;
      return next;
    },
    known,
    report: (read) => reported.push(read),
    clock,
  });
  return { watch, clock, reported, reads: () => reads };
}

/** Lets the loop's reads and waits run: they are promises, never timers. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

test(
  "the list and the account are reported once at the start, and nothing is read again",
  LIMIT,
  async () => {
    const w = world([LISTED]);
    w.watch.start();
    await settle();
    assert.deepEqual(w.reported, [LISTED]);
    await w.clock.advance(RETRY_SECONDS * 3);
    assert.equal(w.reads(), 1);
    w.watch.stop();
  },
);

test(
  "a read that fails is tried again after five minutes, and reported when it works",
  LIMIT,
  async () => {
    const w = world([new Error("no login"), new Error("no network"), LISTED]);
    w.watch.start();
    await settle();
    assert.equal(w.reads(), 1);
    assert.deepEqual(w.reported, []);
    await w.clock.advance(RETRY_SECONDS - 1);
    assert.equal(w.reads(), 1);
    await w.clock.advance(1);
    assert.equal(w.reads(), 2);
    await w.clock.advance(RETRY_SECONDS * 2 - 1);
    assert.equal(w.reads(), 2, "the second wait is twice the first");
    await w.clock.advance(1);
    assert.equal(w.reads(), 3);
    assert.deepEqual(w.reported, [LISTED]);
    await w.clock.advance(RETRY_LIMIT_SECONDS * 3);
    assert.equal(w.reads(), 3);
    w.watch.stop();
  },
);

test("the wait between tries doubles up to an hour and stays there", LIMIT, async () => {
  const w = world(Array.from({ length: 12 }, () => new Error("no login")));
  w.watch.start();
  await settle();
  assert.equal(RETRY_SECONDS, 300);
  assert.equal(RETRY_LIMIT_SECONDS, 3600);
  let reads = 1;
  // 300, 600, 1200, 2400, then 3600 for good.
  for (const seconds of [300, 600, 1200, 2400, 3600, 3600, 3600]) {
    await w.clock.advance(seconds - 1);
    assert.equal(w.reads(), reads, `no read ${seconds - 1} seconds into a wait of ${seconds}`);
    await w.clock.advance(1);
    reads += 1;
    assert.equal(w.reads(), reads, `a read after ${seconds} seconds`);
  }
  w.watch.stop();
});

test("a report that throws is not a failed read: nothing is read again", LIMIT, async () => {
  const clock = new FakeClock();
  let reads = 0;
  const watch = new ModelWatch({
    read: async () => {
      reads += 1;
      return LISTED;
    },
    known: () => false,
    report: () => {
      throw new Error("the chat is gone");
    },
    clock,
  });
  watch.start();
  await settle();
  await clock.advance(RETRY_SECONDS * 4);
  assert.equal(reads, 1);
  watch.stop();
});

test("a list with no model counts as none: the read is tried again", LIMIT, async () => {
  const empty: AgentModels = { models: [], account: null };
  const w = world([empty, LISTED]);
  w.watch.start();
  await settle();
  assert.equal(w.reads(), 1);
  await w.clock.advance(RETRY_SECONDS);
  assert.equal(w.reads(), 2);
  assert.equal(w.reported.at(-1), LISTED);
  w.watch.stop();
});

test(
  "a session that listed the models ends the retries, and its list is not overwritten",
  LIMIT,
  async () => {
    let session = false;
    const w = world([new Error("slow"), LISTED], () => session);
    w.watch.start();
    await settle();
    session = true; // a thread connected meanwhile and told its own list
    await w.clock.advance(RETRY_SECONDS);
    assert.equal(w.reads(), 1);
    assert.deepEqual(w.reported, []);
    w.watch.stop();
  },
);

test("a read that ends after a session listed the models reports nothing", LIMIT, async () => {
  let session = false;
  const reported: AgentModels[] = [];
  const watch = new ModelWatch({
    read: async () => {
      session = true; // a thread connected while the probe's session started
      return LISTED;
    },
    known: () => session,
    report: (read) => reported.push(read),
    clock: new FakeClock(),
  });
  watch.start();
  await settle();
  assert.deepEqual(reported, []);
  watch.stop();
});

test("a stop drops the wait for the next try", LIMIT, async () => {
  const w = world([new Error("no login"), LISTED]);
  w.watch.start();
  await settle();
  w.watch.stop();
  await w.clock.advance(RETRY_SECONDS * 2);
  assert.equal(w.reads(), 1);
  assert.deepEqual(w.reported, []);
});

test("a read that ends after the stop is not reported", LIMIT, async () => {
  const clock = new FakeClock();
  const reported: AgentModels[] = [];
  let answer: (read: AgentModels) => void = () => {};
  const watch = new ModelWatch({
    read: () => new Promise<AgentModels>((resolve) => (answer = resolve)),
    known: () => false,
    report: (read) => reported.push(read),
    clock,
  });
  watch.start();
  await settle();
  watch.stop();
  answer(LISTED);
  await settle();
  assert.deepEqual(reported, []);
});

test("start twice reads once", LIMIT, async () => {
  const w = world([LISTED]);
  w.watch.start();
  w.watch.start();
  await settle();
  assert.equal(w.reads(), 1);
  w.watch.stop();
});
