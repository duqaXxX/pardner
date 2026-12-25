/** The one queue: tasks run one at a time, in the order asked, and each answers its own caller. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate as macrotask } from "node:timers/promises";
import { serial } from "../src/serial.ts";
import { AsyncEvent } from "./support/fake-clock.ts";
import { lcg } from "./support/lcg.ts";

test("a task starts after the call returns, and after the one before it has ended", async () => {
  const turn = serial();
  const log: string[] = [];
  const held = new AsyncEvent();
  const first = turn(() => {
    log.push("first starts");
    return held.wait();
  });
  const second = turn(async () => void log.push("second starts"));
  assert.deepEqual(log, []);
  await macrotask();
  assert.deepEqual(log, ["first starts"]);
  held.set();
  await Promise.all([first, second]);
  assert.deepEqual(log, ["first starts", "second starts"]);
});

test("a task that rejects or throws fails its own caller and stops none after it", async () => {
  const turn = serial();
  const rejected = turn(() => Promise.reject(new Error("rejected")));
  // It runs inside `then`, so a throw before the first `await` is a rejection like any other.
  const thrown = turn((): Promise<void> => {
    throw new Error("thrown");
  });
  const next = turn(async () => "next");
  await assert.rejects(rejected, { message: "rejected" });
  await assert.rejects(thrown, { message: "thrown" });
  assert.equal(await next, "next");
  // Also for a task asked once the queue stood still after a failure.
  await assert.rejects(turn(() => Promise.reject(new Error("last"))));
  assert.equal(await turn(async () => "later"), "later");
});

test("a task receives nothing from the one before it", async () => {
  const turn = serial();
  await turn(async () => "one");
  assert.equal(await turn(async (label = "default") => label), "default");
});

test("a last turn ends once every task asked before it has ended, well or badly", async () => {
  const turn = serial();
  const log: string[] = [];
  const held = new AsyncEvent();
  const failing = assert.rejects(
    turn(async () => {
      await held.wait();
      log.push("in hand");
      throw new Error("in hand");
    }),
  );
  void turn(async () => void log.push("waiting"));
  const last = turn(async () => {}).then(() => log.push("last"));
  await macrotask();
  assert.deepEqual(log, []);
  held.set();
  await Promise.all([failing, last]);
  assert.deepEqual(log, ["in hand", "waiting", "last"]);
});

// `pairing.ts` relies on it: a task of one of its queues waits for a turn of the other.
test("a task may wait for a turn of another queue", async () => {
  const acts = serial();
  const writes = serial();
  assert.equal(await acts(() => writes(async () => "written")), "written");
});

test("random plans: one task at a time, in the order asked, each with its own outcome", async () => {
  const pick = lcg(697n);
  for (let plan = 0; plan < 500; plan++) {
    const turn = serial();
    const log: string[] = [];
    const outcomes: Promise<void>[] = [];
    let asked = 0;
    // A task may ask further ones, which run after it, and does not wait for them.
    const ask = (depth: number) => {
      const id = String(asked++);
      const ticks = pick(4);
      const end = (["value", "rejects", "throws"] as const)[pick(3)];
      const more = depth > 0 ? pick(3) : 0;
      const run = async () => {
        for (let tick = 0; tick < ticks; tick++) await null;
        log.push(`end ${id}`);
        if (end === "rejects") throw new Error(id);
        return id;
      };
      const result = turn(() => {
        log.push(`start ${id}`);
        for (let child = 0; child < more; child++) ask(depth - 1);
        if (end !== "throws") return run();
        log.push(`end ${id}`);
        throw new Error(id);
      });
      outcomes.push(
        result.then(
          (value) => assert.deepEqual([end, value], ["value", id]),
          (error: Error) => {
            assert.notEqual(end, "value");
            assert.equal(error.message, id);
          },
        ),
      );
    };
    for (let call = pick(5); call >= 0; call--) {
      // Some calls come while a task runs, some once the queue stands still.
      for (let tick = pick(4); tick > 0; tick--) await null;
      if (pick(4) === 0) await macrotask();
      ask(2);
    }
    // The array grows while it is read: a task's own calls are made before its outcome.
    for (const outcome of outcomes) await outcome;
    const expected = Array.from({ length: asked }, (_, id) => [`start ${id}`, `end ${id}`]);
    assert.deepEqual(log, expected.flat(), `plan ${plan}`);
  }
});
