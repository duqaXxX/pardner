import { app, BrowserWindow } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { CONTENT, ID } from "../contents.ts";
import { waitFor } from "../wait.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A page's call, answered as `{ value }` or `{ error }`: the page's own view of what the main process did. */
const ask = (window: BrowserWindow, call: string) =>
  window.webContents.executeJavaScript(
    `${call}.then((value) => ({ value }), (error) => ({ error: String(error.message) }))`,
  );
const others = (had: Set<number>) => BrowserWindow.getAllWindows().filter((w) => !had.has(w.id));
const ids = () => new Set(BrowserWindow.getAllWindows().map((w) => w.id));

/**
 * Opens every kind of window from the main window's page, and reads off each: where it loaded, its
 * page process's settings, its size, what its page can reach, and what its page may ask of the main process.
 */
export default async function (running: Running) {
  const main = running.window;
  const opened: Record<string, unknown> = {};
  const windows: Record<string, BrowserWindow> = {};
  for (const [kind, content] of Object.entries(CONTENT)) {
    const had = ids();
    const answer = await ask(main, `host.openWindow(${JSON.stringify({ content })})`);
    const [window] = others(had);
    if (window === undefined) {
      opened[kind] = { answer };
      continue;
    }
    windows[kind] = window;
    const contents = window.webContents;
    const url = contents.getURL();
    // A page that asks to navigate or to open a window finds both refused, as the main window's does.
    const page = await contents.executeJavaScript(
      `({ require: typeof require, process: typeof process, popup: window.open("app://main/") === null,
          host: typeof window.host })`,
    );
    await contents.executeJavaScript('location.assign("app://main/index.html"); 0');
    // A refusal has no event to wait on: the page is given a moment to be wrongly navigated.
    await sleep(150);
    opened[kind] = {
      answer,
      url,
      urlAfterNavigation: contents.getURL(),
      size: window.getContentSize(),
      visible: window.isVisible(),
      throttling: contents.getBackgroundThrottling(),
      page,
      // Another kind's request: only the main window sends `app:info`.
      appInfo: await ask(window, "host.appInfo()"),
      showMain: await ask(window, "host.showMain({})"),
    };
  }

  // The OS's own sandbox on every page process, read from the live app.
  const renderers = app
    .getAppMetrics()
    .filter((metric) => metric.type === "Tab")
    .map((metric) => metric.sandboxed);

  // A kind that has one window raises it: opening settings again from the main page and from the window itself.
  const settings = windows.settings;
  let raised = 0;
  if (settings !== undefined) settings.focus = () => void raised++;
  const count = BrowserWindow.getAllWindows().length;
  const again = [
    await ask(main, `host.openWindow(${JSON.stringify({ content: CONTENT.settings })})`),
    settings &&
      (await ask(settings, `host.openWindow(${JSON.stringify({ content: CONTENT.settings })})`)),
  ];
  const second = { raised, sameCount: BrowserWindow.getAllWindows().length === count, again };

  // Two windows of a kind that has many.
  const tables = BrowserWindow.getAllWindows().length;
  await ask(main, `host.openWindow(${JSON.stringify({ content: CONTENT.table })})`);
  const manyOfAKind = BrowserWindow.getAllWindows().length === tables + 1;

  // A page takes its content once.
  const pulled: Record<string, unknown> = {};
  for (const kind of ["reply", "table", "file", "settings"]) {
    const window = windows[kind];
    if (window === undefined) continue;
    pulled[kind] = [
      await ask(window, "host.windowContent()"),
      await ask(window, "host.windowContent()"),
    ];
  }
  pulled.main = await ask(main, "host.windowContent()");

  // A path that is not normalised is refused, whoever sends it, and opens nothing.
  const badPath = { ...CONTENT.file, source: { is: "path", path: "/a/../b" } };
  const before = BrowserWindow.getAllWindows().length;
  const bad = await ask(main, `host.openWindow(${JSON.stringify({ content: badPath })})`);
  const refusedOpens = BrowserWindow.getAllWindows().length === before;

  // `window:fit` and `window:close` act on the window that sent them.
  const form = windows.form;
  let fit: unknown;
  let closed = false;
  if (form !== undefined) {
    fit = {
      answer: await ask(form, "host.fitWindow({ height: 333 })"),
      size: form.getContentSize(),
    };
    // The window ends before the answer can come back to its page: the script is not waited for.
    form.webContents.executeJavaScript("host.closeWindow()").catch(() => {});
    await waitFor("the form window to close", () => form.isDestroyed());
    closed = form.isDestroyed();
  }

  // A rename's window is narrower than the other forms', and keeps its width as it fits its page. The
  // app has one form window, so the one opened above is closed first.
  const renames: number[][][] = [];
  for (const what of ["channel", "device"] as const) {
    const had = ids();
    const content = { kind: "form", form: { is: "rename", what } };
    await ask(main, `host.openWindow(${JSON.stringify({ content })})`);
    const [window] = others(had);
    if (window === undefined) continue;
    const opened = window.getContentSize();
    await ask(window, "host.fitWindow({ height: 210 })");
    renames.push([opened, window.getContentSize()]);
    window.destroy();
  }

  // A window of a kind that has one, opened again with other content, is told and pulls the new content.
  const listen = (name: string) =>
    `globalThis.${name} = []; host.onContentChanged(() => host.windowContent().then((c) => ${name}.push(c))); 0`;
  let reopenedSettings: unknown;
  let announcedToMain: unknown;
  if (settings !== undefined) {
    await settings.webContents.executeJavaScript(listen("pulled"));
    // Counts only: a second listener that pulled would take the content from the one under test.
    await main.webContents.executeJavaScript(
      "globalThis.announced = []; host.onContentChanged(() => announced.push(1)); 0",
    );
    await ask(
      main,
      `host.openWindow(${JSON.stringify({ content: { kind: "settings", pane: "Bots" } })})`,
    );
    await waitFor("the settings window to pull the new content", async () => {
      const pulled = (await settings.webContents.executeJavaScript("pulled")) as unknown[];
      return pulled.length >= 1;
    });
    reopenedSettings = await settings.webContents.executeJavaScript("pulled");
    // Read after the positive wait: what was announced to the main window by then is all it was told.
    announcedToMain = await main.webContents.executeJavaScript("announced");
  }

  // `window:show-main` raises the main window, which is told and pulls the thread to show; so does a
  // `window:open` of the main kind, sent by another window.
  await main.webContents.executeJavaScript(listen("heard"));
  let mainRaised = 0;
  main.focus = () => void mainRaised++;
  const shown = await ask(main, `host.showMain({ channel: "${ID}", thread: "t1" })`);
  // Each target is pulled before the next is asked: the content is the window's single latest one, so
  // a pull that comes after the second ask would take that one and the first would be lost (a slow
  // runner did this, the page answering the second pull with null: the accepted case of the ledger).
  await waitFor("the main window to pull the first target", async () => {
    const heard = (await main.webContents.executeJavaScript("heard")) as unknown[];
    return heard.length >= 1;
  });
  const viaOpen = await ask(
    settings ?? main,
    `host.openWindow(${JSON.stringify({ content: { kind: "main", channel: ID } })})`,
  );
  await waitFor("the main window to pull both targets", async () => {
    const heard = (await main.webContents.executeJavaScript("heard")) as unknown[];
    return heard.length >= 2;
  });
  const heard = await main.webContents.executeJavaScript("heard");
  const showMain = {
    shown,
    viaOpen,
    mainRaised,
    heard,
    windows: BrowserWindow.getAllWindows().length,
  };

  // With the main window closed, a new one opens on the main origin; asked twice while it loads, the
  // last target is its first content, and no window is made for the second ask.
  main.destroy();
  const afterClose = BrowserWindow.getAllWindows().length;
  const target = (thread: string) => ({ kind: "main", channel: ID, thread }) as const;
  await Promise.all([
    running.windows.showMain(target("t2")),
    running.windows.showMain(target("t3")),
  ]);
  const mains = BrowserWindow.getAllWindows().filter(
    (w) => w.webContents.getURL() === "app://main/",
  );
  const reopened = mains.map((w) => w.webContents.getURL());
  const firstPull = mains[0] && [
    await ask(mains[0], "host.windowContent()"),
    await ask(mains[0], "host.windowContent()"),
  ];

  return {
    opened,
    renderers,
    second,
    manyOfAKind,
    pulled,
    bad,
    refusedOpens,
    renames,
    fit,
    closed,
    showMain,
    reopenedSettings,
    announcedToMain,
    afterClose,
    reopened,
    firstPull,
  };
}
