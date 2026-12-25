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
import { drive } from "../window/driver-sender.ts";
import { literal } from "../window/page-driver.ts";
import { startScenario } from "../window/run.ts";
import { REPLY } from "../window/wire.ts";
import { pageSide, RECORD } from "./page-side.ts";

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
  const { child } = run;
  t.after(() => {
    try {
      process.kill(-(child.pid as number), "SIGKILL");
    } catch {}
  });
  const { send, ended } = drive(run, "app");

  const page = pageSide(<T>(expression: string) => send<T>("eval", expression));
  return {
    ...page,
    userData: run.userData,
    /** Runs `expression` in the Settings window, which the main window's page asked for. */
    inSettings: <T>(expression: string) => send<T>("settings", expression),
    /** Runs `expression` in the thread's window that is open. */
    inThread: <T>(expression: string) => send<T>("thread", expression),
    threadOpen: () => send<boolean>("threadOpen"),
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
