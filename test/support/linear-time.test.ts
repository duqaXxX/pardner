import assert from "node:assert/strict";
import { test } from "node:test";
import { linear, within } from "./linear-time.ts";

/**
 * A clock that moves only when a read says so, so that these tests check the growth check's decision and never the
 * machine's speed: a wall clock gave a quadratic path a ratio near 16 against a limit of 10, which a loaded machine
 * crossed (a full suite of 2026-12-12).
 */
function costed(cost: (length: number) => number): {
  clock: () => number;
  read: (text: string) => number;
} {
  let now = 0;
  return {
    clock: () => now,
    read: (text) => {
      now += cost(text.length);
      return text.length;
    },
  };
}

/** A sequence of costs, one per read, so that a test can put a pause on one run. */
function scripted(costs: readonly number[]): {
  clock: () => number;
  read: (text: string) => number;
  reads: () => number;
} {
  let now = 0;
  let index = 0;
  return {
    clock: () => now,
    read: (text) => {
      now += costs[index++] ?? Number.NaN;
      return text.length;
    },
    reads: () => index,
  };
}

const text = (size: number) => "a".repeat(size);

test("a path whose cost grows with the square of the input fails the growth check", () => {
  const { clock, read } = costed((length) => (length / 1_000) ** 2);
  assert.throws(() => linear(text, read, 10_000, clock), /not linear/);
});

test("a linear path passes, and its result is the 1x run's", () => {
  const { clock, read } = costed((length) => length / 100);
  assert.equal(linear(text, read, 10_000, clock), 10_000);
});

test("a pause on the 4x run is read again, and a linear path still passes", () => {
  // The 1x run, then a 4x run slowed by a pause, then a second round at the path's own cost.
  const { clock, read, reads } = scripted([100, 5_000, 100, 400]);
  assert.equal(linear(text, read, 10, clock), 10);
  assert.equal(reads(), 4);
});

test("times under the floor are noise: a steep ratio between them passes", () => {
  const { clock, read } = costed((length) => (length === 10 ? 1 : 40));
  assert.equal(linear(text, read, 10, clock), 10);
});

test("within returns the result of a run under the limit", () => {
  assert.equal(
    within("abc", (text) => text.length),
    3,
  );
});
