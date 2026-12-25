import { app, BrowserWindow, type WebContents } from "electron";
import type { Content } from "../../../../app/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { pairWindows } from "../app-windows.ts";
import { ID, opening } from "../contents.ts";
import { pageOf } from "../thread-views.ts";
import { waitFor } from "../wait.ts";

/** A thread's key as the pages hold it: its opening message's sender and name. */
const keyOf = (n: string) => `${n.repeat(32)}${n.repeat(16)}`;
const [T1, T2, T3] = ["01", "02", "03"].map(keyOf) as [string, string, string];
const OTHER_CHANNEL = "cd".repeat(32);
const thread = (key: string, more: object = {}): Content => ({
  kind: "thread",
  channel: ID,
  thread: key,
  ...more,
});
const target = (key: string, more: object = {}) => ({ channel: ID, thread: key, ...more });

/**
 * A thread's own window from the main process's side (#115): the set of detached threads, the second ask, the paths that open a
 * thread, and every way such a window ends. A hidden window is never focused or minimised, so both are recorded or said.
 */
export default async function (running: Running) {
  await pairWindows(running);
  const { windows } = running;
  const alive = () => BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed());
  const of = (kind: string) =>
    alive().filter((window) => pageOf(window).getURL().startsWith(`app://${kind}/`));
  const page = (window: BrowserWindow, script: string) => pageOf(window).executeJavaScript(script);

  /** The page each watched window held, which outlives the window's end by a moment. */
  const pages = new Map<BrowserWindow, WebContents>();
  /** Counts the raises and restores of a window. */
  const watched = new Map<BrowserWindow, { focused: number; restored: number }>();
  const watch = (window: BrowserWindow) => {
    const counts = { focused: 0, restored: 0 };
    window.focus = () => void counts.focused++;
    window.restore = () => void counts.restored++;
    watched.set(window, counts);
    pages.set(window, pageOf(window));
    return window;
  };
  const counts = (window: BrowserWindow) => ({ ...watched.get(window) });
  const reset = () => {
    for (const each of watched.values()) Object.assign(each, { focused: 0, restored: 0 });
  };

  /** What a main page hears, in the order it hears it. */
  const listen = (window: BrowserWindow) =>
    page(
      window,
      `window.heard = [];
       host.onDetached((set) => heard.push(["set", set.map((one) => one.thread)]));
       host.onContentChanged(() => {
         heard.push(["told"]);
         host.windowContent().then((content) => heard.push(["content", content]));
       }); 0`,
    );
  let main = watch(running.window);
  await listen(main);
  /** What the main page heard since the last ask, after a round trip of its own, which what was sent before it comes ahead of. */
  const heard = async () => {
    await page(main, "host.appInfo()");
    return page(main, "heard.splice(0)");
  };
  const content = () =>
    waitFor("the content", async () =>
      ((await page(main, "heard")) as unknown[][]).some(([is]) => is === "content"),
    );

  const open = async (asked: Content) => {
    const had = new Set(alive());
    await page(main, `${opening(asked)}.then(() => true)`);
    const [made] = alive().filter((window) => !had.has(window));
    return made === undefined ? undefined : watch(made);
  };
  const detach = async (key: string) => {
    const made = await open(thread(key));
    if (made === undefined) throw new Error("no thread window");
    return made;
  };
  // A thread's window has ended when its host is destroyed and its page is gone: its tab leaves the set with the page.
  const gone = (window: BrowserWindow) =>
    waitFor(
      "the window to end",
      () => window.isDestroyed() && (pages.get(window)?.isDestroyed() ?? true),
    );
  const set = () => windows.detached().map((one) => one.thread);

  // The link's requests, as they leave the main process.
  const dropped: unknown[] = [];
  const link = running.linkProcess();
  if (link === undefined) return { error: "no link process" };
  const post = link.postMessage.bind(link);
  link.postMessage = (message: { channel?: string; argument?: { keep: unknown[] } }) => {
    if (message.channel === "history:drop") dropped.push(message.argument?.keep);
    post(message);
  };
  const drop = async () => {
    await page(main, `host.drop(${JSON.stringify({ channel: ID, upTo: 5, keep: [] })})`);
    return dropped.pop();
  };

  // One window, as the design opens it.
  main.setSize(1100, 600);
  await open({ kind: "reply", title: "t", output: "o" });
  const [reply] = of("reply");
  const one = await detach(T1);
  const first = {
    url: pageOf(one).getURL(),
    width: one.getContentSize()[0],
    height: one.getSize()[1],
    mainHeight: main.getSize()[1],
    resizable: one.isResizable(),
    minimisable: one.isMinimizable(),
    listed: !one.excludedFromShownWindowsMenu,
    // Where the traffic lights stand: set only on a window with a hidden title bar.
    lights: one.getWindowButtonPosition(),
    replyListed: reply === undefined || !reply.excludedFromShownWindowsMenu,
    heard: await heard(),
    pulled: await page(one, "host.windowContent()"),
    keep: await drop(),
  };
  reply?.destroy();
  const [, tall] = one.getSize();
  one.setSize(100, tall ?? 600);
  const narrowest = one.getContentSize()[0];
  one.setSize(640, 100);
  const lowest = one.getContentSize()[1];
  one.setSize(1600, tall ?? 600);
  const widest = one.getContentSize()[0];
  one.setSize(640, tall ?? 600);

  // A second ask raises it and gives it what it was asked with.
  await page(
    one,
    `window.pulls = []; host.onContentChanged(() => host.windowContent().then((c) => pulls.push(c))); 0`,
  );
  reset();
  const againMade = await open(thread(T1, { row: "l12", unfold: "l13" }));
  await waitFor("the thread window to pull", async () => (await page(one, "pulls.length")) === 1);
  const again = {
    made: againMade !== undefined,
    windows: of("thread").length,
    raised: counts(one).focused,
    pulled: await page(one, "pulls"),
    set: set(),
  };

  // Another thread has a window of its own, beside the first.
  const two = await detach(T2);
  const second = {
    windows: of("thread").length,
    moved: one.getPosition().join() !== two.getPosition().join(),
    heard: await heard(),
    keep: await drop(),
  };

  // Every path that opens a thread beside raises its window instead; `inChannel` and another thread go to the main window.
  const paths: Record<string, unknown> = {};
  const ask = async (name: string, act: () => unknown, told: boolean) => {
    reset();
    await act();
    if (told) await content();
    paths[name] = { main: counts(main).focused, one: counts(one).focused, heard: await heard() };
  };
  await ask("notification", () => windows.showMain({ kind: "main", ...target(T1) }), false);
  // The menu panel's to send; it is made at the app's start.
  const panel = windows.panel();
  await waitFor("the panel's load", () => !panel.webContents.isLoading());
  await ask("showMain", () => page(panel, `host.showMain(${JSON.stringify(target(T1))})`), false);
  const mainContent = (asked: object) => opening({ kind: "main", ...target(T1), ...asked });
  await ask("openWindow", () => page(main, mainContent({})), false);
  await ask(
    "inChannel",
    () => windows.showMain({ kind: "main", ...target(T1, { inChannel: true }) }),
    true,
  );
  await ask("attached", () => windows.showMain({ kind: "main", ...target(T3) }), true);
  await ask(
    "otherChannel",
    () => windows.showMain({ kind: "main", channel: OTHER_CHANNEL, thread: T1 }),
    true,
  );
  one.isMinimized = () => true;
  reset();
  await windows.showMain({ kind: "main", ...target(T1) });
  const restored = counts(one).restored;
  one.isMinimized = () => false;

  // The page hears whether it is seen (its tab shown, its window not minimised, and focused) at each change and each load. A hidden window
  // is never focused, so the events are emitted: the page is not seen until the window is told it has the focus.
  await page(one, "window.small = []; host.onSeen((on) => small.push(on)); 0");
  const seen = [
    () => one.emit("focus"),
    () => one.emit("minimize"),
    () => one.emit("restore"),
    () => one.emit("blur"),
    () => pageOf(one).emit("did-finish-load"),
    () => one.emit("focus"),
    () => pageOf(one).emit("did-finish-load"),
  ];
  for (const [at, act] of seen.entries()) {
    act();
    await waitFor("the seen state", async () => (await page(one, "small.length")) > at);
  }
  const heardSeen = await page(one, "small");

  /** How a thread window ended: what the main window heard and whether it was raised. */
  const ended = async (window: BrowserWindow, told: boolean) => {
    await gone(window);
    if (told) await content();
    return { main: counts(main), heard: await heard(), set: set() };
  };
  const press = (window: BrowserWindow, call: string) => {
    // The window ends before the answer can come back to its page: the script is not waited for.
    pageOf(window)
      .executeJavaScript(call)
      .catch(() => {});
  };

  await heard();
  reset();
  press(one, "host.attachThread()");
  const button = { ...(await ended(one, true)), keep: await drop() };

  // The red button and Command-W close the window, which attaches.
  reset();
  two.close();
  const redButton = await ended(two, true);

  const small = await detach(T1);
  await heard();
  reset();
  main.isMinimized = () => true;
  small.close();
  const mainMinimised = await ended(small, true);
  main.isMinimized = () => false;

  // What the page closes, as it does when the thread is deleted, attaches nothing.
  const closing = await detach(T1);
  await heard();
  reset();
  press(closing, "host.closeWindow()");
  const pageClose = await ended(closing, false);

  // A renderer that crashes takes its window with it, and no other.
  const crashing = await detach(T1);
  const staying = await detach(T2);
  await heard();
  reset();
  pageOf(crashing).forcefullyCrashRenderer();
  const crash = { ...(await ended(crashing, false)), other: staying.isDestroyed() };
  staying.destroy();
  await heard();

  // A page that does not load leaves no window and no thread in the set.
  app.once("browser-window-created", (_event, window) => {
    window.loadURL = () => Promise.reject(new Error("no page"));
  });
  reset();
  const refused = await page(
    main,
    `${opening(thread(T1))}.then(() => "opened", (error) => String(error.message))`,
  );
  const failedLoad = {
    refused,
    windows: of("thread").length,
    main: counts(main),
    heard: await heard(),
    set: set(),
  };

  // Attach and detach again before the first window has ended: the new one stays.
  const before = await detach(T1);
  reset();
  windows.attach(pageOf(before).id);
  // Asked twice in one turn, while the first window still ends: the second ask finds the new window, not the one that is going.
  await Promise.all([windows.open(thread(T1)), windows.open(thread(T1))]);
  await gone(before);
  const quickly = { windows: of("thread").length, set: set() };

  // Closing the main window closes every thread window, a window of tabs included, and attaches none.
  const [group] = of("thread") as [BrowserWindow];
  await detach(T2);
  windows.tabs("merge-all", group);
  await waitFor("one window of two tabs", () => of("thread").length === 1);
  await detach(T3);
  const hosts = of("thread");
  main.close();
  await gone(main);
  await waitFor("every thread window to end", () => hosts.every((host) => host.isDestroyed()));
  await waitFor("the set to empty", () => set().length === 0);
  const closedAll = { hosts: hosts.length, threads: of("thread").length, mains: of("main").length };

  // A main window opened later hears the set: a thread opened with the main window closed lives alone.
  await windows.open(thread(T1));
  await windows.showMain();
  main = watch(of("main")[0] as BrowserWindow);
  await listen(main);
  main.webContents.emit("did-finish-load");
  await waitFor("the set", async () => ((await page(main, "heard.length")) as number) > 0);
  const later = await page(main, "heard.splice(0)");

  // With the main window closed, closing only closes; `Attach` opens it on the thread.
  main.close();
  await gone(main);
  await windows.open(thread(T1));
  const [kept] = of("thread") as [BrowserWindow];
  kept.close();
  await gone(kept);
  const closedMain = { mains: of("main").length, set: set() };
  await windows.open(thread(T1));
  const [asked] = of("thread") as [BrowserWindow];
  press(asked, "host.attachThread()");
  await gone(asked);
  await waitFor("the main window", () => of("main").length === 1);
  main = watch(of("main")[0] as BrowserWindow);
  await waitFor("its page", () => !main.webContents.isLoading());
  const reopened = { content: await page(main, "host.windowContent()"), set: set() };

  // A click on the Dock's icon with only thread windows open opens the main window.
  main.close();
  await gone(main);
  await windows.open(thread(T1));
  app.emit("activate");
  await waitFor("the main window", () => of("main").length === 1);
  main = watch(of("main")[0] as BrowserWindow);
  await waitFor("its page", () => !main.webContents.isLoading());
  const dock = { threads: of("thread").length, set: set() };

  // The end of the pairing closes them all, and attaches none.
  await listen(main);
  await windows.open(thread(T2));
  const open2 = of("thread");
  await heard();
  reset();
  windows.phase({ is: "removed" });
  await Promise.all(open2.map(gone));
  const unpaired = { main: counts(main), heard: await heard(), set: set() };
  await windows.open(thread(T1));
  const late = of("thread").length;
  windows.phase({ is: "paired" });

  // Both go in one turn, as the system may take them: the set is told while the main window is ending.
  const together = await detach(T1);
  main.destroy();
  together.destroy();
  await gone(together);
  const both = { set: set(), mains: of("main").length };
  await windows.showMain();
  main = watch(of("main")[0] as BrowserWindow);
  await listen(main);

  // A quit attaches nothing and raises no main window.
  const last = await detach(T1);
  await heard();
  reset();
  app.emit("before-quit", { preventDefault: () => {} });
  last.close();
  const quit = await ended(last, false);

  return {
    first,
    narrowest,
    lowest,
    widest,
    again,
    second,
    paths,
    restored,
    seen: heardSeen,
    button,
    redButton,
    mainMinimised,
    pageClose,
    crash,
    failedLoad,
    quickly,
    closedAll,
    later,
    closedMain,
    reopened,
    dock,
    unpaired,
    late,
    both,
    quit,
  };
}
