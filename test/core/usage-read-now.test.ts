/**
 * The read the owner asks for (`UsageCache.readNow`): it passes the ttl and the turns' holds, is
 * shared with a read already running and starts at most one process in 15 seconds.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type Usage, UsageCache } from "../../src/core/turn-end.ts";

const TTL = 5 * 60_000;
const WALL = 1_000_000_000;

const windowed = (resetsAt: number | null): Usage => ({
  session: { percent: 1, resetsAt },
  week: null,
  account: null,
});
const unwindowed: Usage = { session: null, week: { percent: 9, resetsAt: null }, account: null };

/** A cache over a clock the test moves; a read answers `answer`, fails while `fails`, and waits for `release` while `held`. */
function cached(changed: () => void = () => {}) {
  const state = {
    reads: 0,
    clock: 0,
    fails: false,
    answer: windowed(WALL + 1),
    held: false,
    release: () => {},
  };
  const cache = new UsageCache(
    async () => {
      state.reads += 1;
      if (state.held) await new Promise<void>((resolve) => (state.release = resolve));
      if (state.fails) throw new Error("no answer");
      return state.answer;
    },
    { ttl: TTL, clock: () => state.clock, now: () => WALL, warn: () => {}, changed },
  );
  return { cache, state };
}

const free = () => false;

test("it reads inside the ttl, and the limits and their date are the new read's", async () => {
  let told = 0;
  const { cache, state } = cached(() => {
    told += 1;
  });
  await cache.refreshIfStale();
  state.answer = windowed(WALL + 2);
  assert.equal(await cache.readNow(free), "read");
  assert.equal(state.reads, 2);
  assert.equal(cache.current?.session?.resetsAt, WALL + 2);
  assert.equal(cache.readAt, WALL);
  assert.equal(told, 2, "the read is told on as any other");
});

test("a read that fails answers failed and keeps the older limits", async () => {
  const { cache, state } = cached();
  await cache.refreshIfStale();
  state.fails = true;
  assert.equal(await cache.readNow(free), "failed");
  assert.deepEqual(cache.current, windowed(WALL + 1));
});

test("callers during a forced read share it, whatever the clock says, and get its outcome", async () => {
  for (const fails of [false, true]) {
    const { cache, state } = cached();
    state.held = true;
    state.fails = fails;
    const first = cache.readNow(free);
    // Past the 15 seconds and still running: the probe may take a minute.
    state.clock = 40_000;
    const second = cache.readNow(free);
    assert.equal(state.reads, 1);
    state.release();
    const outcome = fails ? "failed" : "read";
    assert.deepEqual(await Promise.all([first, second]), [outcome, outcome]);
    assert.equal(state.reads, 1);
  }
});

test("a read of another cause that is running is awaited, and no other is started", async () => {
  for (const fails of [false, true]) {
    const { cache, state } = cached();
    state.held = true;
    state.fails = fails;
    const other = cache.refreshIfStale();
    const asked = cache.readNow(free);
    let answered = false;
    void asked.then(() => {
      answered = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(answered, false, "it waits for the read that runs");
    state.release();
    assert.equal(await asked, fails ? "failed" : "read");
    await other;
    assert.equal(state.reads, 1);
  }
});

test("a call made while a read of another cause tells its limits reports them as read", async () => {
  let asked: Promise<string> | undefined;
  const { cache, state } = cached(() => {
    asked ??= cache.readNow(free);
  });
  await cache.refreshIfStale();
  assert.equal(await asked, "read", "the read had given its limits and had not been put away yet");
  assert.equal(state.reads, 1);
});

test("a sink that fails when told of the read is no failed read", async () => {
  const { cache } = cached(() => {
    throw new Error("the sink failed");
  });
  assert.equal(await cache.readNow(free), "read");
});

test("less than 15 s after a forced read started, its outcome is repeated with no process", async () => {
  for (const fails of [false, true]) {
    const { cache, state } = cached();
    state.fails = fails;
    const outcome = fails ? "failed" : "read";
    assert.equal(await cache.readNow(free), outcome);
    state.fails = !fails;
    state.clock = 14_999;
    assert.equal(await cache.readNow(free), outcome);
    assert.equal(state.reads, 1);
    state.clock = 15_000;
    assert.equal(await cache.readNow(free), fails ? "read" : "failed");
    assert.equal(state.reads, 2);
  }
});

test("the 15 s count from the read's start, not from its end", async () => {
  const { cache, state } = cached();
  state.held = true;
  const first = cache.readNow(free);
  state.clock = 14_000;
  state.release();
  await first;
  state.held = false;
  state.clock = 15_000;
  assert.equal(await cache.readNow(free), "read");
  assert.equal(state.reads, 2);
});

test("a read of another cause running inside the 15 s is what a call waits for", async () => {
  const { cache, state } = cached();
  state.fails = true;
  assert.equal(await cache.readNow(free), "failed");
  state.fails = false;
  state.held = true;
  state.clock = 1_000;
  cache.invalidate();
  const other = cache.refreshIfStale();
  const asked = cache.readNow(free);
  state.release();
  assert.equal(await asked, "read");
  await other;
  assert.equal(state.reads, 2);
});

test("inside the 15 s of a failed forced read, limits another read gave since answer the call", async () => {
  const { cache, state } = cached();
  state.fails = true;
  assert.equal(await cache.readNow(free), "failed");
  state.clock = 1_000;
  cache.invalidate();
  await cache.refreshIfStale();
  assert.equal(await cache.readNow(free), "failed", "the other read failed too");
  state.fails = false;
  state.clock = 2_000;
  cache.invalidate();
  await cache.refreshIfStale();
  state.clock = 3_000;
  assert.equal(await cache.readNow(free), "read");
  assert.equal(state.reads, 3, "no process of its own");
});

test("a forced read starts the ttl only when it named an account", async () => {
  const named: Usage = {
    ...windowed(WALL + 1),
    account: { name: "alice@example.com", plan: "Pro" },
  };
  for (const answer of ["failed", "no account", "named"] as const) {
    const { cache, state } = cached();
    state.fails = answer === "failed";
    if (answer === "named") state.answer = named;
    await cache.readNow(free);
    state.fails = false;
    await cache.refreshIfStale();
    assert.equal(state.reads, answer === "named" ? 1 : 2, answer);
  }
});

test("a read of another cause starts the ttl whether it fails or names no account", async () => {
  for (const fails of [false, true]) {
    const { cache, state } = cached();
    state.fails = fails;
    await cache.refreshIfStale();
    state.fails = false;
    await cache.refreshIfStale();
    assert.equal(state.reads, 1);
  }
});

test("a read of another cause does not start the 15 s", async () => {
  const { cache, state } = cached();
  await cache.refreshIfStale();
  assert.equal(await cache.readNow(free), "read");
  assert.equal(state.reads, 2);
});

test("while blocked no process starts, and nothing holds the next call back", async () => {
  const { cache, state } = cached();
  assert.equal(await cache.readNow(() => true), "failed");
  assert.equal(state.reads, 0);
  assert.equal(await cache.readNow(free), "read");
  assert.equal(state.reads, 1);
});

test("the read is started in the step of the call, before any wait", () => {
  const { cache, state } = cached();
  state.held = true;
  void cache.readNow(free);
  assert.equal(state.reads, 1);
  assert.notEqual(cache.inFlight, null);
  state.release();
});

test("it passes the hold of an after-turn read that brought no reset", async () => {
  const { cache, state } = cached();
  state.answer = windowed(null);
  await cache.refreshIfStale();
  await cache.readAfterTurn();
  await cache.readAfterTurn();
  assert.equal(state.reads, 2, "the turns' ends are held back");
  assert.equal(await cache.readNow(free), "read");
  assert.equal(state.reads, 3);
});

test("it passes the hold of an after-turn read that brought no window", async () => {
  const { cache, state } = cached();
  state.answer = unwindowed;
  await cache.refreshIfStale();
  await cache.readAfterTurn();
  await cache.readAfterTurn();
  assert.equal(state.reads, 2, "the turns' ends are held back");
  assert.equal(await cache.readNow(free), "read");
  assert.equal(state.reads, 3);
});

test("it sets neither hold: a turn's end after it still reads", async () => {
  for (const answer of ["failed", "no reset", "no window"] as const) {
    const { cache, state } = cached();
    state.answer = windowed(null);
    await cache.refreshIfStale();
    state.fails = answer === "failed";
    if (answer === "no window") state.answer = unwindowed;
    await cache.readNow(free);
    state.fails = false;
    // The turn's end asks of what the cache holds: a window with no reset, or none.
    await cache.readAfterTurn();
    assert.equal(state.reads, 3, answer);
  }
});
