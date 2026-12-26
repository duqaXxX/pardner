/**
 * The main script of a test run: Electron runs it in place of `desktop/main/index.ts`, starts the
 * app the way the product does (with the options of the run), then hands the running app to a
 * scenario and writes what it returns. The run's settings come in `PARDNER_TEST_RUN`; the product's
 * entry reads no variable, so none of this reaches a release build. With a folder for the evidence
 * of failures (`failures.ts`), a scenario with no driver is captured as it ends: its test mostly
 * asserts once the app has quit, and the folder is kept only when a test fails.
 */
import childProcess from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, BrowserWindow, webContents } from "electron";
import { type Options, start } from "../../../desktop/main/app.ts";
import { beforeLimitMs, capture } from "./capture.ts";
import { fakeNotifications, type Seed } from "./notification.ts";
import { fakeAppearance, fakePower, fakeTray } from "./tray.ts";

const run: {
  options: Options;
  scenario: string;
  params: unknown;
  result: string;
  /**
   * The run ends itself after this long (code 124) when its caller has not ended it. The timer needs
   * this process's loop: a run whose test is gone, hung or not, is ended by the guard of `run.ts`.
   */
  limitMs?: number;
  holdReady?: boolean;
  /** A driver's run, which its test's side captures. */
  interactive?: boolean;
} = JSON.parse(process.env.PARDNER_TEST_RUN ?? "{}");
// The limit may pass while the app is still starting: the window's load then fails, and that failure
// must not replace the limit's code.
let overdue = false;
if (run.limitMs !== undefined)
  setTimeout(() => {
    overdue = true;
    app.exit(124);
  }, run.limitMs).unref();

// One capture after the other, so that the app does not quit under one still running.
let captured = Promise.resolve();
function takeEvidence(): Promise<void> {
  if (run.interactive) return captured;
  const name = basename(run.scenario, ".ts");
  const title = run.params === undefined ? name : `${name} ${JSON.stringify(run.params)}`;
  captured = captured.then(() => capture(title, webContents.getAllWebContents()));
  return captured;
}
// A scenario that hangs is captured while its app is still there: the caller's limit ends it.
const early = run.limitMs === undefined ? undefined : beforeLimitMs(run.limitMs);
const timer = early === undefined ? undefined : setTimeout(takeEvidence, early).unref();

/**
 * What the app had when `ready` was over, in a run with `holdReady`: the app then waits until a
 * second instance has started, so the window is still to be made when that event comes (Electron
 * emits it only after `ready`), with no timing to race. A file in the data folder tells the test
 * that the lock is held and the wait begun. `programs` are those the app had started by then.
 */
const held: { listeners: number; windows: number; programs: string[] } | undefined = run.holdReady
  ? { listeners: 0, windows: 0, programs: [] }
  : undefined;
if (held !== undefined) {
  const started: string[] = [];
  const execFile = childProcess.execFile;
  childProcess.execFile = ((file: string, ...rest: unknown[]) => {
    started.push(file);
    return (execFile as (...all: unknown[]) => unknown)(file, ...rest);
  }) as typeof execFile;
  syncBuiltinESMExports();
  const whenReady = app.whenReady.bind(app);
  app.whenReady = () =>
    whenReady().then(() => {
      held.listeners = app.listenerCount("second-instance");
      held.windows = BrowserWindow.getAllWindows().length;
      held.programs = [...started];
      mkdirSync(app.getPath("userData"), { recursive: true });
      writeFileSync(join(app.getPath("userData"), "hold-ready"), "");
      return new Promise<void>((resolve) => app.once("second-instance", () => resolve()));
    });
}

// The app sweeps its previews' folder as it starts: never the one of this Mac's temporary folder.
const temp = join(dirname(run.result), "temp");

// No run reaches macOS's notifications: the maker is a fake, whose history the run may fill.
const { notifications: seed } = (run.params ?? {}) as { notifications?: Seed };

// No top-level `await`: Electron emits `ready` only once the entry module has been evaluated.
start({
  temp,
  tray: fakeTray,
  macAppearance: fakeAppearance,
  macPower: fakePower,
  notifications: fakeNotifications(seed),
  // A run asks GitHub for no update, whatever keys the app carries.
  updateKeys: [],
  ...run.options,
})
  .then(async (started) => {
    if (started === undefined) throw new Error("the app did not start: another instance holds it");
    const scenario = await import(pathToFileURL(run.scenario).href);
    writeFileSync(
      run.result,
      JSON.stringify((await scenario.default(started, run.params, held)) ?? null),
    );
    clearTimeout(timer);
    await takeEvidence();
    app.quit();
  })
  .catch(async (error) => {
    writeFileSync(run.result, JSON.stringify({ error: String(error) }));
    clearTimeout(timer);
    await takeEvidence();
    app.exit(overdue ? 124 : 1);
  });
