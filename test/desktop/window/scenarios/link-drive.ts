/**
 * The main-process half of `link/app-driver.ts`: the running app, its main window listening with
 * `params.record`, steered by commands read from stdin, one at a time, each answered on stdout. What
 * every link process prints is left in `params.printed` when the app quits.
 */
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import {
  app,
  BrowserWindow,
  powerMonitor,
  session,
  type UtilityProcess,
  utilityProcess,
  type WebContents,
} from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { log, made } from "../notification.ts";
import { waitFor } from "../wait.ts";
import { decode, encode } from "../wire.ts";

export default async function (running: Running, params: { record: string; printed: string }) {
  const printed = { stdout: "", stderr: "" };
  const collect = (child: UtilityProcess | undefined) => {
    for (const name of ["stdout", "stderr"] as const)
      child?.[name]?.on("data", (chunk) => {
        printed[name] += chunk;
      });
  };
  collect(running.linkProcess());
  const fork = utilityProcess.fork.bind(utilityProcess);
  utilityProcess.fork = (path, args, options) => {
    const child = fork(path, args, options);
    collect(child);
    return child;
  };
  app.once("quit", () => writeFileSync(params.printed, JSON.stringify(printed)));
  // A press that opens the app is counted, in place of the system taking the front.
  let activated = 0;
  app.focus = () => {
    activated++;
  };

  const contents = running.window.webContents;
  await contents.executeJavaScript(params.record);
  // The router tells a window the state it keeps when its page has loaded: said again, now that
  // this page listens.
  contents.emit("did-finish-load");

  // Electron says only that a script threw: the message is caught here and thrown again outside.
  const evaluate = async (page: WebContents, expression: string) => {
    const run = (await page.executeJavaScript(
      `(async () => { try { return { value: await (${expression}) }; }
        catch (error) { return { error: String(error?.message ?? error) }; } })()`,
    )) as { value?: unknown; error?: string };
    if (run.error !== undefined) throw new Error(run.error);
    return run.value;
  };

  const commands: Record<string, (args: never) => unknown> = {
    eval: (expression: string) => evaluate(contents, expression),
    // The Settings window the page asked for, once its page has loaded.
    settings: async (expression: string) => {
      const page = () =>
        BrowserWindow.getAllWindows().find(
          (window) => window.webContents.getURL() === "app://settings/",
        )?.webContents;
      await waitFor("the Settings window", () => page()?.isLoading() === false, 30_000);
      return evaluate(page() as WebContents, expression);
    },
    // What the menu bar's hidden panel shows: it has read what its page lists.
    panel: () => {
      const page = BrowserWindow.getAllWindows().find(
        (window) => window.webContents.getURL() === "app://menu-panel/",
      )?.webContents;
      return page === undefined || page.isLoading()
        ? ""
        : evaluate(page, "document.body.innerText");
    },
    crash: async () => {
      const link = running.linkProcess();
      if (link?.pid === undefined) throw new Error("no link runs");
      process.kill(link.pid, "SIGKILL");
      await waitFor("the next link", () => running.linkProcess() !== link, 90_000);
    },
    // The notifications the maker was asked for, and what was asked of it and of them.
    notices: () => ({
      activated,
      log: [...log],
      made: made.map(({ id, number, closed, options }) => ({
        id,
        number,
        closed,
        body: options.body,
        buttons: options.actions?.map((action) => action.text) ?? [],
      })),
    }),
    // The unlock macOS tells of, then the press on a button of the notification `id`.
    press: ({ id, button }: { id: string; button: number }) => {
      powerMonitor.emit("unlock-screen");
      made.findLast((one) => one.id === id)?.emit("action", { actionIndex: button });
    },
    chromium: () =>
      session.defaultSession.resolveHost("localhost").then(
        (found) => `resolved ${found.endpoints.length}`,
        (error) => String(error),
      ),
  };

  const reply = (message: object) => process.stdout.write(`@@driver ${encode(message)}\n`);
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, op, args } = decode(line) as { id: number; op: string; args: never };
    if (op === "close") {
      reply({ id });
      break;
    }
    try {
      reply({
        id,
        value: await (commands[op] ?? (() => Promise.reject(new Error(`no op ${op}`))))(args),
      });
    } catch (error) {
      reply({ id, error: String(error) });
    }
  }
  return "closed";
}
