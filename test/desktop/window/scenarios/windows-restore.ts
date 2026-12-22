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
   * of a thread open already, of one listed twice and of a window whose threads are all open by then.
   */
  step: "save" | "one" | "none" | "reopen" | "live";
}

/**
 * The thread windows across a quit and a start (`desktop/main/windows-file.ts`), through the app's own quit, which the run's entry asks
 * once this returns, and its own start. The question is answered by a stand-in of `system.askReopen`.
 */
export default async function (running: Running, { step }: Params) {
  const { windows, system } = running;
  const main = running.window;
  const panel = windows.panel();
  const hostsOpen = () =>
    BrowserWindow.getAllWindows().filter(
      (window) => !window.isDestroyed() && window !== main && window !== panel,
    );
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
    await waitFor("the three thread windows", () => hostsOpen().length === 3);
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

  // The windows saved, in the order they were opened.
  let saved: BrowserWindow[] = [];
  if (step === "save") {
    const first = await open(keyOf("1"));
    for (const key of ["2", "3"]) await open(keyOf(key));
    windows.tabs("merge-all", first);
    await waitFor("one window of three tabs", () => hostsOpen().length === 1);
    windows.tabs({ nth: 3 }, first);
    const second = await open(keyOf("4"));
    first.setBounds({ x: area.x + 40, y: area.y + 30, width: 700, height: 520 });
    second.setBounds({ x: area.x + 420, y: area.y + 90, width: 560, height: 480 });
    saved = [first, second];
  } else if (step === "one") saved = [await open(keyOf("1"))];
  else {
    const only = await open(keyOf("1"));
    // A quit that something refused after its `before-quit`: no `will-quit` follows.
    app.emit("before-quit", { preventDefault: () => {} });
    await waitFor("the save of that quit", () => existsSync(file));
    only.destroy();
    await waitFor("no thread window", () => windows.detached().length === 0);
  }
  const saw = { hosts: saved.map((host) => host.getNormalBounds()), area };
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
