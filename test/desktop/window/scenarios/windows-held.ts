import { type BrowserWindow, screen } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { closeMain, mainAgain, newWindows, openThreadWindow, pairWindows } from "../app-windows.ts";
import { ID, keyOf } from "../contents.ts";
import { waitFor } from "../wait.ts";

const ref = (n: string) => ({ channel: ID, thread: keyOf(n) });

/**
 * Saved thread windows restored while the main window is in full screen (`desktop/main/thread-windows.ts`). The full screen is the
 * run's own word (`isFullScreen`, then `leave-full-screen`), since a hidden window has none; which window comes in front is read from
 * the calls to `focus`, since a hidden window holds no keys.
 */
export default async function (running: Running) {
  const { windows, system } = running;
  const main = running.window;
  await pairWindows(running);

  let full = true;
  /** The name of the window raised last, or empty. */
  let front = "";
  const watched = (window: BrowserWindow, name: string) => {
    window.focus = () => {
      front = name;
    };
  };
  const asMain = (window: BrowserWindow) => {
    window.isFullScreen = () => full;
    watched(window, "main");
  };
  asMain(main);

  const area = screen.getPrimaryDisplay().workArea;
  const bounds = { x: area.x + 40, y: area.y + 30, width: 600, height: 500 };
  const saved = (...keys: string[]) => ({ bounds, shown: 0, tabs: keys.map(ref) });
  const kept = () => windows.snapshot().map((host) => host.tabs.map((tab) => tab.thread));
  /** The main page's own word of what it draws. */
  const says = (window: BrowserWindow, drawn: object) =>
    window.webContents.executeJavaScript(
      `host.showingThread(${JSON.stringify(drawn)}).then(() => true)`,
    );
  /** Leaves full screen and answers the windows made by it, in the order made, each watched under `names`. */
  const leave = (window: BrowserWindow, names: string[]) => {
    full = false;
    front = "";
    const since = newWindows();
    window.emit("leave-full-screen");
    const made = since().sort((a, b) => a.id - b.id);
    made.forEach((one, at) => {
      watched(one, names[at] ?? "?");
    });
    return made.length;
  };
  const raised = async () => {
    await waitFor("a window raised", () => front !== "");
    return front;
  };
  const hold = async (...hosts: ReturnType<typeof saved>[]) => {
    full = true;
    const since = newWindows();
    await windows.restore(hosts);
    return since().length;
  };

  const made = await hold(saved("1"), saved("2", "3"));
  const held = { made, kept: kept() };

  // Opened by hand while it waits, then closed: it went back to the main window and waits no more.
  const hand = await openThreadWindow(main, ID, keyOf("2"));
  const opened = kept();
  hand.close();
  await waitFor("no thread window", () => windows.detached().length === 0);
  const byHand = { opened, closed: kept() };

  await says(main, { thread: ref("3") });
  const count = leave(main, ["1", "3"]);
  const first = { count, front: await raised(), kept: kept() };

  await hold(saved("4"));
  await says(main, { thread: ref("9") });
  leave(main, ["4"]);
  const another = await raised();

  // Another page's word, as of a main window that is gone, is not this window's.
  await hold(saved("5"));
  windows.showsThread(main.webContents.id + 1000, ref("5"));
  leave(main, ["5"]);
  const stale = await raised();

  // Nothing waits: the leave raises nothing.
  full = true;
  leave(main, []);
  const idle = front;

  // The main window closed while one waits: the list asked about holds it, and the next main window, in full screen, opens at its own leave.
  const asked: number[] = [];
  let answer: (reopen: boolean) => void = () => {};
  system.askReopen = async (threads) => {
    asked.push(threads);
    return new Promise((resolve) => {
      answer = resolve;
    });
  };
  await hold(saved("6"));
  await closeMain(running, main);
  const next = await mainAgain(running);
  full = true;
  asMain(next);
  await waitFor("the question", () => asked.length === 1);
  const before = newWindows();
  answer(true);
  await waitFor("the answer to be taken", () => windows.closed().length === 0);
  // A copy: a later close of the main window asks again.
  const waiting = { asked: [...asked], made: before().length, kept: kept() };
  const again = leave(next, ["1", "3", "4", "5", "6"]);
  const reopened = { count: again, front: await raised() };

  /** What is raised when `end` comes while the windows of `name` load: the failed load is what tells that the wait for them is over. */
  const endedWhileLoading = async (window: BrowserWindow, name: string, end: () => unknown) => {
    const failed: string[] = [];
    const log = console.error;
    console.error = (line: unknown) => void failed.push(String(line));
    await hold(saved(name));
    leave(window, [name]);
    await end();
    await waitFor("the load to fail", () =>
      failed.some((line) => line.includes("a thread window")),
    );
    await new Promise((resolve) => setImmediate(resolve));
    console.error = log;
    return front;
  };
  const unpaired = await endedWhileLoading(next, "8", () => windows.phase({ is: "unpaired" }));
  windows.phase({ is: "paired" });
  const shut = await endedWhileLoading(next, "9", () => closeMain(running, next));
  const last = await mainAgain(running);
  full = true;
  asMain(last);
  const ended = [unpaired, shut];

  // The person left: what waits is dropped with the rest.
  await hold(saved("7"));
  windows.depart();
  const departed = kept();

  return { held, byHand, first, another, stale, idle, waiting, reopened, ended, departed };
}
