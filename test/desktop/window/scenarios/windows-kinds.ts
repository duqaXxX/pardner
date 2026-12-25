import { app, BrowserWindow, screen } from "electron";
import type { Content } from "../../../../app/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { placeIn } from "../../../../desktop/main/os/window-place.ts";
import { anyChannel } from "../any-channel.ts";
import { appWindows, pairWindows } from "../app-windows.ts";
import { CONTENT, ID, opening } from "../contents.ts";
import { ask } from "../drafts.ts";
import { pageOf } from "../thread-views.ts";
import { waitFor } from "../wait.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
  await pairWindows(running);
  await anyChannel();
  for (const [kind, content] of Object.entries(CONTENT)) {
    const had = ids();
    const answer = await ask(main, opening(content));
    const [window] = others(had);
    if (window === undefined) {
      opened[kind] = { answer };
      continue;
    }
    windows[kind] = window;
    const contents = pageOf(window);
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
      // The work area of the screen it opened on, read as it opened: it moves by a point or two while the app starts.
      area: screen.getDisplayMatching(window.getBounds()).workArea,
      visible: window.isVisible(),
      throttling: contents.getBackgroundThrottling(),
      page,
      // Another kind's request: only the main window sends `app:info`. A window's `host` holds neither unless its kind sends it.
      appInfo: await ask(window, 'anyChannel.invoke("app:info")'),
      showMain: await ask(window, 'anyChannel.invoke("window:show-main", {})'),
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

  /** How many windows an ask of the main page makes. */
  const made = async (script: string) => {
    const had = ids();
    await ask(main, script);
    return others(had);
  };

  // A file's, a table's and a New issue window are raised by a second ask for what they show.
  const values: Record<string, unknown> = {};
  for (const kind of ["file", "table", "issue"]) {
    const window = windows[kind];
    if (window === undefined) continue;
    let raises = 0;
    window.focus = () => void raises++;
    values[kind] = { made: (await made(opening(CONTENT[kind]))).length, raises };
  }

  // Another value makes another window: the same path of another bot, another table of one reply, a call's relative path.
  const OTHER = "cd".repeat(32);
  const file = CONTENT.file as Extract<Content, { kind: "file" }>;
  const table = CONTENT.table as Extract<Content, { kind: "table" }>;
  const issue = CONTENT.issue as Extract<Content, { kind: "issue" }>;
  const another = {
    bot: (await made(opening({ ...file, bot: OTHER }))).length,
    table: (await made(opening({ ...table, piece: 1 }))).length,
    relative: (await made(opening({ ...file, source: { is: "path", path: "../a b.txt" } }))).length,
  };

  // One New issue window: another channel's takes its place.
  const first = windows.issue;
  const [taker] = await made(opening({ ...issue, about: { channel: OTHER } }));
  if (first !== undefined)
    await waitFor("the first New issue window to close", () => first.isDestroyed());
  const replaced = {
    made: taker !== undefined,
    closed: first?.isDestroyed(),
    // The one that took its place is the one a second ask raises, and the first value opens anew.
    again: (await made(opening({ ...issue, about: { channel: OTHER } }))).length,
    back: (await made(opening(issue))).length,
  };

  // Another subfolder's repository of the same channel is another issue: it takes the window's place too, and is never raised as it.
  const of = (repository: string) => opening({ ...issue, about: { ...issue.about, repository } });
  const [api] = await made(of("api"));
  const sameApi = (await made(of("api"))).length;
  const [web] = await made(of("web"));
  if (api !== undefined)
    await waitFor("the first repository's New issue window to close", () => api.isDestroyed());
  const repositories = {
    made: api !== undefined,
    again: sameApi,
    other: web !== undefined,
    closed: api?.isDestroyed(),
  };

  // A file's window takes the bytes it was opened with, once; the second ask above replaced them.
  const pullHeld = `host.windowHeld().then((held) => held && { ...held, bytes: Array.from(held.bytes), avatar: held.avatar && Array.from(held.avatar) })`;
  const held = windows.file && [
    await ask(windows.file, pullHeld),
    await ask(windows.file, pullHeld),
  ];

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

  // A file with nothing to show is no ask, and opens nothing.
  const before = BrowserWindow.getAllWindows().length;
  const bad = await ask(main, `host.openWindow(${JSON.stringify({ content: CONTENT.file })})`);
  const refusedOpens = BrowserWindow.getAllWindows().length === before;

  // A window is placed as it opens, by the work area of that moment, which may move while an app starts. What checks that a centred window
  // stays centred puts it in the middle first, by the app's own rule, and so does not lean on an area that held still since then.
  const centre = (window: BrowserWindow) => {
    const { width, height } = window.getBounds();
    const area = screen.getDisplayMatching(window.getBounds()).workArea;
    const { x, y } = placeIn(area, [width, height]);
    window.setPosition(x, y);
  };

  // `window:fit` and `window:close` act on the window that sent them.
  const form = windows.form;
  let fit: unknown;
  let closed = false;
  if (form !== undefined) {
    centre(form);
    // Where it stood before the page set its height, to read a failure by.
    const before = {
      bounds: form.getBounds(),
      area: screen.getDisplayMatching(form.getBounds()).workArea,
    };
    fit = {
      before,
      answer: await ask(form, "host.fitWindow({ height: 333 })"),
      size: form.getContentSize(),
      // It opens at a guessed height and the page then sets the real one: the window must still lie in the middle of its screen.
      area: screen.getDisplayMatching(form.getBounds()).workArea,
      bounds: form.getBounds(),
    };
    // The window ends before the answer can come back to its page: the script is not waited for.
    form.webContents.executeJavaScript("host.closeWindow()").catch(() => {});
    await waitFor("the form window to close", () => form.isDestroyed());
    closed = form.isDestroyed();
  }

  // A table's window fits a short page, one as tall as the screen lets a table ask, one past the screen, then a short one again.
  let placed: unknown;
  const grid = windows.table;
  if (grid !== undefined) {
    centre(grid);
    const area = screen.getDisplayMatching(grid.getBounds()).workArea;
    const at = async (height: number) => {
      await ask(grid, `host.fitWindow({ height: ${height} })`);
      return grid.getBounds();
    };
    const first = grid.getBounds();
    const short = await at(200);
    const tall = await at(area.height - 40);
    const over = await at(Math.min(4000, area.height + 100));
    placed = { area, first, short, tall, over, back: await at(200) };
  }

  // A rename's window and `Edit bot` are narrower than the other forms' and a channel's settings wider, and each keeps its width as it
  // fits its page. The app has one form window, so the one opened above is closed first.
  const renames: number[][][] = [];
  for (const form of [
    { is: "rename", what: "channel" },
    { is: "rename", what: "device" },
    { is: "edit-bot", bot: "02".repeat(32) },
    { is: "settings", channel: "0a".repeat(32) },
  ] as const) {
    const had = ids();
    const content = { kind: "form", form };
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

  // `window:show-main`, the menu panel's to send, raises the main window, which is told and pulls the thread to show; so does a
  // `window:open` of the main kind, sent by another window.
  await main.webContents.executeJavaScript(listen("heard"));
  let mainRaised = 0;
  main.focus = () => void mainRaised++;
  // The panel is made at the app's start.
  const panel = running.windows.panel();
  await waitFor("the panel's load", () => !panel.webContents.isLoading());
  const shown = await ask(panel, `host.showMain({ channel: "${ID}", thread: "t1" })`);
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
    windows: appWindows(running).length,
  };

  // With the main window closed, a new one opens on the main origin; asked twice while it loads, the
  // last target is its first content, and no window is made for the second ask.
  main.destroy();
  const afterClose = appWindows(running).length;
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
    values,
    another,
    replaced,
    repositories,
    held,
    pulled,
    bad,
    refusedOpens,
    renames,
    placed,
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
