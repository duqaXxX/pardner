/**
 * The test's side of a driven app (the page driver's and the link tests'): commands written to its stdin and their replies read from
 * its stdout (`driver-loop.ts` is the other side), and the evidence of a test that did not pass while the app was open.
 */
import type { ChildProcess } from "node:child_process";
import { afterEach, type TestContext } from "node:test";
import { type Clock, systemClock } from "../../../src/clock.ts";
import { failuresFolder, note } from "../../support/failures.ts";
import type { Outcome } from "./run.ts";
import { limited } from "./wait.ts";
import { decode, encode, REPLY } from "./wire.ts";

/** The longest a capture is waited for: a main process that hangs answers none. */
const CAPTURE_S = 20;

/** What takes the evidence of each app this process holds open. */
const open = new Set<(title: string) => Promise<void>>();

/** Takes the evidence of every app still open, under `title`. It never fails: what was not taken is a line of the log. */
export async function captureOpen(title: string): Promise<void> {
  await Promise.all([...open].map((take) => take(title)));
}

// An `afterEach` runs after the test's body and before its `t.after`, which ends the app: a test that
// closed it in a `finally` would leave nothing. This one runs before the file's own, so a test that
// passed until here is looked at again after them. Scenarios import data from modules that import the
// driver: in Electron's main process (`process.type`) a hook would start Node's test harness, whose
// listeners hide the app's uncaught errors.
if (failuresFolder() !== undefined && (process as { type?: string }).type === undefined)
  afterEach(async (t) => {
    const test = t as TestContext;
    const look = async () => {
      if (!test.passed) await captureOpen(test.fullName);
    };
    if (test.passed) test.after(look);
    else await look();
  });

/**
 * The commands of a run of `startScenario` with `interactive`: `send` resolves with the command's answer, and `ended` when the process
 * has ended, which fails what was unanswered. `what` names it in those errors.
 */
export function drive(
  { child, done }: { child: ChildProcess; done: Promise<Outcome> },
  what: "driver" | "app",
  clock: Clock = systemClock,
) {
  child.stdin?.on("error", () => {}); // the process is gone: `ended` answers the command that wrote
  child.stdout?.setEncoding("utf8"); // a character of several bytes may arrive in two chunks
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  let buffer = "";
  child.stdout?.on("data", (chunk) => {
    const lines = (buffer + chunk).split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.startsWith(REPLY)) continue;
      const { id, value, error } = decode(line.slice(REPLY.length)) as {
        id: number;
        value?: unknown;
        error?: string;
      };
      if (error === undefined) pending.get(id)?.resolve(value);
      else pending.get(id)?.reject(new Error(error));
      pending.delete(id);
    }
  });
  // A process that ends with a command unanswered fails it, with what the process said.
  let over: Error | undefined;
  let last = 0;
  const send = <T>(op: string, args?: unknown, limitS?: number) =>
    new Promise<T>((resolve, reject) => {
      if (over !== undefined) return reject(over);
      pending.set(++last, { resolve: resolve as (value: unknown) => void, reject });
      child.stdin?.write(`${encode({ id: last, op, args, limitS })}\n`);
    });
  const take = (title: string) =>
    limited(clock, CAPTURE_S, "capture", () => send<undefined>("capture", title)).then(
      () => {},
      (error: Error) => note(title, `not captured: ${error.message}`),
    );
  open.add(take);
  const ended = done.then((outcome) => {
    open.delete(take);
    over = new Error(`the ${what} ended: ${JSON.stringify(outcome.result)}`);
    for (const { reject } of pending.values()) reject(over);
    return outcome;
  });
  return { send, ended };
}
