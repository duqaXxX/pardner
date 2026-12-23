import { existsSync } from "node:fs";
import disk from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { app, BrowserWindow, screen, WebContentsView } from "electron";
import type { Content } from "../../../../app/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { pairWindows } from "../app-windows.ts";
import { ID, opening } from "../contents.ts";
import { waitFor } from "../wait.ts";

/** A thread's key as the pages hold it: its opening message's sender and name. */
const keyOf = (n: string) => `${n.repeat(32)}${n.repeat(16)}`;
const thread = (key: string): Content => ({ kind: "thread", channel: ID, thread: key });

export interface Params {
  /**
   * `save`: a window of three tabs, the third shown, and a window of one, each at bounds of its own; `one`: a single thread window; `none`:
   * a quit that never reached `will-quit` saved one window, which is then closed. The three end the link before the run's quit, so that its
   * stop is over at once. `reopen`: a start over the file a `save` left, answered `Reopen`. `live`: a restore, straight from the windows,
   * of a thread open already, of one listed twice and of a window whose threads are all open by then. `close`: the windows of `save`, then
   * the main window closed, which closes them. `rules`: what a quit would keep (`snapshot`) after each event that sets or clears the list
   * of the main window's close. `again`: the windows of `save`, the main window closed and made again, and the question it asks answered
   * by `answers`, one for each close and make, then the run's quit. `twice`: the windows of `save`, the main window closed, made again and,
   * while its question is up, closed again with no thread window open, then the run's quit. `unpair`: a thread window, the main window
   * closed, then the pairing ended and held again.
   */
  step:
    | "save"
    | "one"
    | "none"
    | "reopen"
    | "live"
    | "close"
    | "rules"
    | "again"
    | "twice"
    | "unpair";
  /** The thread windows a `reopen` waits for: 3 when not given. */
  reopened?: number;
  /** `again`'s answers in turn, true for `Reopen`; `never` leaves the last question up through the quit. */
  answers?: (boolean | "never")[];
}

/**
 * The thread windows across a quit and a start (`desktop/main/windows-file.ts`), through the app's own quit, which the run's entry asks
 * once this returns, and its own start. The question is answered by a stand-in of `system.askReopen`.
 */
export default async function (running: Running, { step, reopened = 3, answers = [] }: Params) {
  const { windows, system } = running;
  const main = running.window;
  const panel = windows.panel();
  // A main window made again has loaded before it is counted (`reveal`); a host restored may not have.
  const isMain = (window: BrowserWindow) =>
    window === main || window.webContents.getURL() === "app://main/";
  const hostsOpen = () =>
    BrowserWindow.getAllWindows().filter(
      (window) => !window.isDestroyed() && !isMain(window) && window !== panel,
    );
  const mainsOpen = () =>
    BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed() && isMain(window));
  const file = join(app.getPath("userData"), "windows.json");
  const area = screen.getPrimaryDisplay().workArea;

  // What each tab's page pulls, by the id of its view: the thread it was opened with.
  const pulled = new Map<number, string>();
  const take = windows.take;
  windows.take = (id) => {
    const content = take(id);
    if (content?.kind === "thread") pulled.set(id, content.thread);
    return content;
  };
  /** The thread windows open, once every page has loaded and pulled its thread: bounds, threads in order, the index of the one shown. */
  const loaded = async () => {
    const hosts = hostsOpen();
    await waitFor("every page to load and pull its thread", () =>
      hosts.every((host) =>
        host.contentView.children.every(
          (view) => view instanceof WebContentsView && pulled.has(view.webContents.id),
        ),
      ),
    );
    return hosts.map((host) => {
      const views = host.contentView.children.filter(
        (child): child is WebContentsView => child instanceof WebContentsView,
      );
      return {
        bounds: host.getNormalBounds(),
        tabs: views.map((view) => pulled.get(view.webContents.id)),
        shown: views.findIndex((view) => view.getVisible()),
      };
    });
  };

  if (step === "reopen") {
    const asked: number[] = [];
    system.askReopen = async (threads) => {
      asked.push(threads);
      return true;
    };
    await pairWindows(running);
    await waitFor("the thread windows", () => hostsOpen().length === reopened);
    return {
      asked,
      fileLeft: existsSync(file),
      area,
      hosts: await loaded(),
      detached: windows.detached().map((one) => one.thread),
    };
  }

  await pairWindows(running);
  const open = async (key: string) => {
    const had = new Set(hostsOpen());
    await main.webContents.executeJavaScript(`${opening(thread(key))}.then(() => true)`);
    const host = hostsOpen().find((window) => !had.has(window));
    if (host === undefined) throw new Error("no thread window");
    return host;
  };
  /** The main window closed by the owner: the thread windows go with it. */
  const closeMain = async (window: BrowserWindow) => {
    const closed = new Promise<void>((resolve) => window.once("closed", () => resolve()));
    window.close();
    await closed;
    await waitFor("no thread window", () => windows.detached().length === 0);
    // A closed main window holds its name for one more turn (`window.ts`): made again in the same one, it throws. The wait above takes no
    // turn when the thread windows are already gone.
    await new Promise((resolve) => setImmediate(resolve));
  };
  const reveal = async () => {
    const shown = await windows.showMain();
    await waitFor("the main window's page", () => !shown.webContents.isLoading());
    return shown;
  };
  // The question a main window made again asks: each ask is recorded and waits for the scenario's answer.
  const asked: number[] = [];
  let answer: (reopen: boolean) => void = () => {};
  system.askReopen = async (threads) => {
    asked.push(threads);
    return new Promise((resolve) => {
      answer = resolve;
    });
  };

  if (step === "live") {
    await open(keyOf("1"));
    const bounds = { x: area.x + 40, y: area.y + 30, width: 600, height: 500 };
    const ref = (key: string) => ({ channel: ID, thread: keyOf(key) });
    // The restore builds its windows before it returns.
    windows.restore([
      { bounds, shown: 0, tabs: [ref("1")] },
      { bounds, shown: 2, tabs: [ref("2"), ref("1"), ref("3"), ref("2")] },
      { bounds, shown: 0, tabs: [ref("3"), ref("4")] },
    ]);
    return { hosts: await loaded(), detached: windows.detached().map((one) => one.thread) };
  }

  if (step === "rules") {
    const kept = () => windows.snapshot().map((host) => host.tabs.map((tab) => tab.thread));
    const byOpen = (key: string) => windows.open(thread(key));

    await open(keyOf("1"));
    await open(keyOf("2"));
    await closeMain(main);
    const closed = { list: kept(), threads: hostsOpen().length, mains: mainsOpen().length };
    const again = await reveal();
    await waitFor("the question", () => asked.length === 1);
    // The main window made again keeps the list while its question is up; `Start without them` drops it.
    const asking = kept();
    answer(false);
    await waitFor("the list dropped", () => windows.snapshot().length === 0);
    const shown = kept();

    await byOpen(keyOf("3"));
    await closeMain(again);
    const before = kept();
    await byOpen(keyOf("4"));
    const opened = kept();
    for (const host of hostsOpen()) host.close();
    await waitFor("no thread window", () => windows.detached().length === 0);
    const afterThread = kept();

    // A quit closes the main window too: Electron closes each window itself after `before-quit`.
    const last = await reveal();
    await byOpen(keyOf("5"));
    app.emit("before-quit", { preventDefault: () => {} });
    const quitting = new Promise<void>((resolve) => last.once("closed", () => resolve()));
    last.close();
    await quitting;
    const quit = { threads: hostsOpen().length, list: kept() };
    // The last main window was made with no list: it asked nothing.
    return { closed, asking, shown, before, opened, afterThread, quit, asked };
  }

  if (step === "unpair") {
    const kept = () => windows.snapshot().map((host) => host.tabs.map((tab) => tab.thread));
    await open(keyOf("1"));
    await closeMain(main);
    const closed = kept();
    windows.phase({ is: "removed" });
    const ended = kept();
    windows.phase({ is: "paired" });
    // The main window the end of the pairing made again has loaded: its question would be up a few turns later.
    await waitFor("the main window's page", () =>
      mainsOpen().some((window) => !window.webContents.isLoading()),
    );
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
    return { closed, ended, asked };
  }

  // The windows saved, in the order they were opened.
  let saved: BrowserWindow[] = [];
  if (step === "save" || step === "close" || step === "again" || step === "twice") {
    const first = await open(keyOf("1"));
    for (const key of ["2", "3"]) await open(keyOf(key));
    windows.tabs("merge-all", first);
    await waitFor("one window of three tabs", () => hostsOpen().length === 1);
    windows.tabs({ nth: 3 }, first);
    const second = await open(keyOf("4"));
    first.setBounds({ x: area.x + 40, y: area.y + 30, width: 700, height: 520 });
    second.setBounds({ x: area.x + 420, y: area.y + 90, width: 560, height: 480 });
    saved = [first, second];
    if (step === "close") {
      const bounds = saved.map((host) => host.getNormalBounds());
      const closed = new Promise<void>((resolve) => main.once("closed", () => resolve()));
      main.close();
      await closed;
      await waitFor("no thread window", () => windows.detached().length === 0);
      const left = BrowserWindow.getAllWindows().filter(
        (window) => !window.isDestroyed() && window !== panel,
      ).length;
      return quitNow(running, { hosts: bounds, area, left });
    }
    if (step === "again") {
      const bounds = saved.map((host) => host.getNormalBounds());
      let shown = main;
      // The thread windows each answer left.
      const after: Awaited<ReturnType<typeof loaded>>[] = [];
      for (const [turn, reply] of answers.entries()) {
        await closeMain(shown);
        shown = await reveal();
        await waitFor(`question ${turn + 1}`, () => asked.length === turn + 1);
        if (reply === "never") break;
        answer(reply);
        // What a quit keeps: the windows back, or nothing once `Start without them` has dropped the list.
        const count = reply ? 2 : 0;
        await waitFor("the answer taken", () => windows.snapshot().length === count);
        await waitFor("the thread windows", () => hostsOpen().length === count);
        after.push(await loaded());
      }
      return quitNow(running, { hosts: bounds, asked, after });
    }
    if (step === "twice") {
      const bounds = saved.map((host) => host.getNormalBounds());
      await closeMain(main);
      const shown = await reveal();
      await waitFor("the question", () => asked.length === 1);
      await closeMain(shown);
      const list = windows.snapshot().map((host) => host.tabs.map((tab) => tab.thread));
      return quitNow(running, { hosts: bounds, asked, list });
    }
  } else if (step === "one") saved = [await open(keyOf("1"))];
  else {
    const only = await open(keyOf("1"));
    // A quit that something refused after its `before-quit`: no `will-quit` follows.
    app.emit("before-quit", { preventDefault: () => {} });
    await waitFor("the save of that quit", () => existsSync(file));
    only.destroy();
    await waitFor("no thread window", () => windows.detached().length === 0);
  }
  return quitNow(running, { hosts: saved.map((host) => host.getNormalBounds()), area });
}

/** Ends the link, then slows the file's rename and delete, so that the run's quit, which the entry asks next, must wait for its save. */
async function quitNow<T>(running: Running, saw: T): Promise<T> {
  // No link process: the stop of the run's quit is over at once, which is when a save that the quit does not wait for is lost.
  const link = running.linkProcess();
  if (!link) throw new Error("the app forked no link");
  const gone = new Promise((resolve) => link.once("exit", resolve));
  process.kill(link.pid as number, "SIGKILL");
  await gone;
  // The rename that ends a write and the delete take 300 ms from here: a quit that does not wait for them ends first, every time.
  for (const name of ["rename", "rm"] as const) {
    const real = disk[name] as (...args: unknown[]) => Promise<void>;
    Object.assign(disk, {
      [name]: async (...args: unknown[]) => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return real(...args);
      },
    });
  }
  syncBuiltinESMExports();
  return saw;
}
