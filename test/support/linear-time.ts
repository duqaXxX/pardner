/**
 * The time limits of the tests of hostile input. A wall-clock limit of one second flakes when the suites run
 * together (a load of 61 was measured on 2026-12-05), so a run has two checks that do not depend on how fast
 * the machine is: a generous absolute limit, which only a hang or a very slow path breaks, and a growth check,
 * which asks what a 4x input costs over a 1x input. Both read the CPU time of the thread that runs the read, never
 * the wall clock: a wall clock counts the time other processes hold the cores, and a loaded full suite read a linear
 * path at 61 ms and 618 ms, over the ratio, where the same path costs about 34 ms and 211 ms (2026-12-12).
 */
import assert from "node:assert/strict";

/** The most one run may take: a bound against a hang, never a measure of speed. */
export const LIMIT_MS = 10_000;
/** The input a growth check adds to the 1x one: 4x. */
const GROWTH = 4;
/** What the 4x input may cost over the 1x one: a linear path gives about 4, a quadratic one about 16. */
const RATIO = 10;
/**
 * A time under this is noise (a collection, a scheduler pause): the ratio of two such times says nothing. The value is
 * 50 since a macOS runner (3 cores) read 23 ms for a million NUL characters and 285 ms for four million, a ratio of 12
 * on a path that is linear (CI of 2026-12-07); a quadratic path costs seconds at a million characters, far over it.
 */
const FLOOR_MS = 50;
/** The 4x input is run up to this many times and its best time counts, so that a pause of the machine does not fail a linear path. */
const ROUNDS = 3;

/** The clock a run is measured with, in milliseconds: the thread's CPU time, or a test's own. */
type Clock = () => number;

/** The CPU time this thread has used (`process.threadCpuUsage`, Node 23.9 and later), in milliseconds. */
const machine: Clock = () => {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1_000;
};

function timed<I, T>(
  input: I,
  read: (input: I) => T,
  what: string,
  clock: Clock = machine,
): { result: T; ms: number } {
  const start = clock();
  const result = read(input);
  const ms = clock() - start;
  assert.ok(
    ms < LIMIT_MS,
    `${what} took ${ms.toFixed(0)} ms of CPU, over the limit of ${LIMIT_MS} ms`,
  );
  return { result, ms };
}

/** Runs `read` on `text` and asserts it ends within `LIMIT_MS`. */
export function within<T>(text: string, read: (text: string) => T): T {
  return timed(text, read, `${text.length} characters`).result;
}

/**
 * Runs `read` on `build(size)` and returns its result, asserting that it ends within `LIMIT_MS` and that
 * `build(4 * size)` costs under 10x as much. Both times are the best of up to three runs, and the check
 * ends at the first run that passes, so a path that is linear costs one round on a quiet machine. `clock` measures
 * the runs: the thread's CPU time, unless a test of this check gives its own.
 */
export function linear<I, T>(
  build: (size: number) => I,
  read: (input: I) => T,
  size = 1_000_000,
  clock: Clock = machine,
): T {
  const small = build(size);
  const large = build(size * GROWTH);
  const first = timed(small, read, `a size of ${size}`, clock);
  let one = first.ms;
  let four = Number.POSITIVE_INFINITY;
  for (let round = 0; round < ROUNDS; round++) {
    if (round > 0) one = Math.min(one, timed(small, read, `a size of ${size}`, clock).ms);
    four = Math.min(four, timed(large, read, `a size of ${size * GROWTH}`, clock).ms);
    if (four <= RATIO * Math.max(one, FLOOR_MS)) return first.result;
  }
  assert.fail(
    `a size of ${size} took ${one.toFixed(0)} ms of CPU and ${GROWTH}x that took ${four.toFixed(0)} ms: the cost is not linear`,
  );
}
