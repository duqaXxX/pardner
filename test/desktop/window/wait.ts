import type { Clock } from "../../../src/clock.ts";
import { TIMED_OUT, within } from "../../../src/core/files/waiting.ts";

/** What `work` answers, failed with `what` when `seconds` of `clock` pass first: it then runs on, unseen. */
export async function limited<T>(
  clock: Clock,
  seconds: number,
  what: string,
  work: () => T | Promise<T>,
): Promise<T> {
  const value = await within(clock, seconds, async () => await work());
  if (value === TIMED_OUT) throw new Error(`${what}: no answer in ${seconds * 1000} ms`);
  return value;
}

/** Waits for a condition, polling, and fails with what it waited for when the bound passes: a test never waits a fixed time. */
export async function waitFor(
  what: string,
  condition: () => boolean | Promise<boolean>,
  boundMs = 60_000,
): Promise<void> {
  const end = Date.now() + boundMs;
  while (!(await condition())) {
    if (Date.now() > end) throw new Error(`gave up after ${boundMs} ms waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
