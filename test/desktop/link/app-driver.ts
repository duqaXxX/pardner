/**
 * The running app, driven from a test that holds the relay: the product's main window, router and
 * link (`scenarios/link-drive.ts`), with the page's side of `page-side.ts` over it. The link's
 * output is piped, for the run to read what the product discards.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { tempDirSync } from "../../support/temp.ts";
import { literal } from "../window/page-driver.ts";
import { startScenario } from "../window/run.ts";
import { decode, encode } from "../window/wire.ts";
import { pageSide, RECORD } from "./page-side.ts";

const REPLY = "@@driver ";

export interface Notices {
  /** The times a press brought the app forward. */
  activated: number;
  log: string[];
  made: { id: string; number: number; closed: boolean; body?: string; buttons: string[] }[];
}

export interface Printed {
  stdout: string;
  stderr: string;
}

/** Each file of a keys folder with its blob in hex: the names are fixed, a key made again has another blob. */
export const blobs = (keys: string) =>
  readdirSync(keys)
    .sort()
    .map((file) => [file, readFileSync(join(keys, file)).toString("hex")]);

/** Starts the app on `userData` (a fresh folder when none is given); `t` ends it if the test does not. */
export function openApp(t: TestContext, userData?: string) {
  const printedFile = join(tempDirSync("pardner-test-link-"), "printed.json");
  const run = startScenario({
    name: "link-drive",
    options: { linkPiped: true },
    params: { record: RECORD, printed: printedFile },
    interactive: true,
    userData,
    limitMs: 600_000,
  });
  const { child, done } = run;
  t.after(() => {
    try {
      process.kill(-(child.pid as number), "SIGKILL");
    } catch {}
  });
  child.stdin?.on("error", () => {}); // the process is gone: `ended` answers the command that wrote
  child.stdout?.setEncoding("utf8");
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
  let over: Error | undefined;
  const ended = done.then((outcome) => {
    over = new Error(`the app ended: ${JSON.stringify(outcome.result)}`);
    for (const { reject } of pending.values()) reject(over);
    return outcome;
  });
  let last = 0;
  const send = <T>(op: string, args?: unknown) =>
    new Promise<T>((resolve, reject) => {
      if (over !== undefined) return reject(over);
      pending.set(++last, { resolve: resolve as (value: unknown) => void, reject });
      child.stdin?.write(`${encode({ id: last, op, args })}\n`);
    });

  const page = pageSide(<T>(expression: string) => send<T>("eval", expression));
  return {
    ...page,
    userData: run.userData,
    /** Runs `expression` in the Settings window, which the main window's page asked for. */
    inSettings: <T>(expression: string) => send<T>("settings", expression),
    /**
     * Calls `host.<method>` in the Settings window, asked for first: the devices and a paired Mac's relay address are its to
     * change, and the main window may not.
     */
    async callSettings<T = unknown>(method: string, argument?: unknown): Promise<T> {
      await page.call("openWindow", { content: { kind: "settings" } });
      const given = argument === undefined ? "" : literal(argument);
      return send<T>("settings", `host.${method}(${given})`);
    },
    /** The app's notifications, as its fake maker holds them (`link-drive.ts`). */
    notices: () => send<Notices>("notices"),
    /** The text of the menu bar's hidden panel, empty until its page has loaded. */
    panel: () => send<string>("panel"),
    /** Unlocks the Mac and presses the button `button` of the notification `id`. */
    press: (id: string, button: number) => send<undefined>("press", { id, button }),
    /** Kills the link's process; resolves once the app forked the next one. */
    crash: () => send<undefined>("crash"),
    /** What Chromium's resolver answers for `localhost` in this app. */
    chromium: () => send<string>("chromium"),
    /** Quits the app as the person does, and gives what the link's processes and the main one printed. */
    async close(): Promise<{ link: Printed; main: Printed }> {
      await send("close");
      const { exit, result } = await ended;
      assert.equal(exit.code, 0, JSON.stringify(result));
      assert.equal(exit.timedOut, false);
      return {
        link: JSON.parse(readFileSync(printedFile, "utf8")) as Printed,
        // The driver's own replies carry what the page heard: they are not the app's output.
        main: {
          stdout: exit.stdout
            .split("\n")
            .filter((line) => !line.startsWith(REPLY))
            .join("\n"),
          stderr: exit.stderr,
        },
      };
    },
  };
}
