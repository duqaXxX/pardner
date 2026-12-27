/**
 * The app's side of a driven app (`scenarios/page-driver.ts`, `scenarios/link-drive.ts`): the commands read from stdin, one at a
 * time, each answered on stdout, until `close`. A line is a message of `wire.ts`; `driver-sender.ts` is the test's side.
 */
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { WebContents } from "electron";
import { type Clock, systemClock } from "../../../src/clock.ts";
import { capture } from "./capture.ts";
import { limited } from "./wait.ts";
import { decode, encode, REPLY } from "./wire.ts";

/** The longest a command takes from its start, one with no limit of its own; the longest wait of one is 90 s. */
const COMMAND_S = 120;

export type Commands = Record<string, (args: never) => unknown>;

/**
 * Answers `commands` until `close` or the end of stdin, and `capture`, which takes every page of `app` (Electron's `webContents`), as
 * its line arrives.
 */
export async function answer(
  commands: Commands,
  app: { getAllWebContents(): WebContents[] },
  {
    clock = systemClock,
    input = process.stdin as Readable,
    output = process.stdout as Writable,
  }: { clock?: Clock; input?: Readable; output?: Writable } = {},
): Promise<void> {
  const reply = (message: object) => output.write(`${REPLY}${encode(message)}\n`);
  const read = (line: string) =>
    decode(line) as { id: number; op: string; args: never; limitS?: number };
  const lines = createInterface({ input });
  // Outside the queue: the command the queue waits for may be the one that hangs.
  lines.on("line", (line) => {
    const { id, op, args } = read(line);
    if (op === "capture")
      void capture(args, app.getAllWebContents(), clock).then(() => reply({ id }));
  });
  for await (const line of lines) {
    const { id, op, args, limitS = COMMAND_S } = read(line);
    if (op === "capture") continue;
    if (op === "close") {
      reply({ id });
      break;
    }
    try {
      const command = commands[op] ?? (() => Promise.reject(new Error(`no op ${op}`)));
      reply({ id, value: await limited(clock, limitS, op, () => command(args)) });
    } catch (error) {
      reply({ id, error: String(error) });
    }
  }
}
