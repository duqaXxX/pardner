/**
 * The application menu of a real app (P10 design 4.9): what follows the pairing and the panel, what
 * a press opens, Undo and Redo in the window in front, and which windows the Window menu lists.
 */
import { app, BrowserWindow, Menu, type MenuItem, nativeTheme } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { anyChannel } from "../any-channel.ts";
import { appWindows, pairWindows } from "../app-windows.ts";
import { CONTENT, HELD, opening } from "../contents.ts";
import { waitFor } from "../wait.ts";

export default async function (running: Running) {
  const { windows } = running;
  const main = running.window;
  const panel = windows.panel();
  await waitFor("the panel's load", () => !panel.webContents.isLoading());
  const run = (window: BrowserWindow, script: string) =>
    window.webContents.executeJavaScript(script);

  const find = (label: string, items = Menu.getApplicationMenu()?.items ?? []): MenuItem => {
    const search = (list: MenuItem[]): MenuItem | undefined => {
      for (const item of list) {
        if (item.label === label) return item;
        const inner = item.submenu && search(item.submenu.items);
        if (inner) return inner;
      }
      return undefined;
    };
    const found = search(items);
    if (!found) throw new Error(`no item ${label}`);
    return found;
  };
  /** A press as the menu makes it, with the window in front. */
  const press = (label: string, window?: BrowserWindow) =>
    (find(label).click as unknown as (...of: unknown[]) => void)({}, window, window?.webContents);
  const enabled = () =>
    ["Settings…", "Devices…", "New Channel…"].map((label) => find(label).enabled);
  const marks = () => ["System", "Light", "Dark"].map((label) => find(label).checked);
  // With nothing stored the app is as the Mac.
  const started = nativeTheme.themeSource;
  const ofKind = (kind: string) =>
    appWindows(running).filter((w) => w.webContents.getURL() === `app://${kind}/`);
  const loaded = async (kind: string) => {
    await waitFor(`the ${kind} window`, () => ofKind(kind)[0]?.webContents.isLoading() === false);
    return ofKind(kind)[0] as BrowserWindow;
  };

  const menus = Menu.getApplicationMenu()?.items.map((item) => item.label);
  const unpaired = { on: enabled(), marks: marks() };
  await pairWindows(running);
  await anyChannel();
  const paired = enabled();
  await run(panel, `host.panelState({ face: "idle", waiting: 0, canCreate: true }).then(() => 1)`);
  const listed = enabled();

  // The File menu's windows, and the app menu's: one of each, raised and told what was asked.
  press("New Channel…", main);
  const form = await loaded("form");
  const formContent = await run(form, "host.windowContent()");
  press("New Channel…", main);
  const forms = ofKind("form").length;
  press("Devices…", main);
  const settings = await loaded("settings");
  const devices = await run(settings, "host.windowContent()");
  await run(settings, "window.told = 0; host.onContentChanged(() => { window.told += 1; }); true");
  press("Settings…", main);
  await waitFor("the new content", async () => (await run(settings, "window.told")) === 1);
  const general = await run(settings, "host.windowContent()");

  // The appearance is the stored setting, whoever writes it, and a page follows it as its colour scheme. The page's own state is
  // what is waited on and read: a `change` event of the colour scheme was lost on the hosted runner and once in six runs on a Mac
  // (`[true]`: Dark heard, Light never, not even after 60 s), and Chromium decides that, not the app (#458).
  const prefersDark = `matchMedia("(prefers-color-scheme: dark)")`;
  const pageIsDark = async (dark: boolean) => (await run(main, `${prefersDark}.matches`)) === dark;
  press("Dark", main);
  await waitFor(
    "the stored Dark",
    async () => (await run(main, "host.prefs()")).appearance === "Dark",
  );
  await waitFor("the page in the dark scheme", () => pageIsDark(true));
  const dark = marks();
  await run(settings, `host.setPrefs({ appearance: "Light" }).then(() => 1)`);
  await waitFor("the page in the light scheme", () => pageIsDark(false));
  const light = marks();
  // And back to the Mac's own, which the page then follows.
  press("System", main);
  await waitFor("the Mac's appearance", () => nativeTheme.themeSource === "system");
  await waitFor("the page in the Mac's appearance", () =>
    pageIsDark(nativeTheme.shouldUseDarkColors),
  );

  // Undo and Redo: the native field's history in the window in front, and `window:edit` to it alone.
  await run(main, opening(CONTENT.composer));
  const composer = await loaded("composer");
  for (const window of [main, composer])
    await run(window, "window.edits = []; host.onEdit((edit) => window.edits.push(edit)); true");
  await run(
    main,
    "const field = document.body.appendChild(document.createElement('input')); field.focus(); true",
  );
  await main.webContents.insertText("typed");
  const value = () => run(main, "document.querySelector('input').value");
  const typed = await value();
  press("Undo", main);
  await waitFor("the undo", async () => (await value()) === "");
  press("Redo", main);
  await waitFor("the redo", async () => (await value()) === "typed");
  const edits = {
    main: await run(main, "window.edits"),
    composer: await run(composer, "window.edits"),
  };
  // With a panel of the system in front no window of ours is: its responder is told.
  const sent: string[] = [];
  const send = Menu.sendActionToFirstResponder;
  Menu.sendActionToFirstResponder = (action) => void sent.push(action);
  press("Undo");
  press("Redo");
  Menu.sendActionToFirstResponder = send;

  // Find…: `window:find` to the main window alone, also with another window in front; the main window comes forward.
  const found: unknown[][] = [];
  const deliverTo = running.router.deliverTo;
  running.router.deliverTo = (id, event, payload) => {
    if (event === "window:find") found.push([id, payload]);
    deliverTo(id, event, payload);
  };
  await run(main, "window.finds = 0; host.onFind(() => { window.finds += 1; }); true");
  // The composer's `host` does not listen for it: whatever reaches its page on that channel is counted.
  await run(
    composer,
    'window.finds = 0; anyChannel.on("window:find", () => { window.finds += 1; }); true',
  );
  const finds = () => run(main, "window.finds");
  press("Find…", main);
  await waitFor("the first find", async () => (await finds()) === 1);
  main.minimize();
  await waitFor("the minimised main window", () => main.isMinimized());
  press("Find…", composer);
  await waitFor("the find with the composer in front", async () => (await finds()) === 2);
  await waitFor("the main window restored", () => !main.isMinimized());
  const findFromFront = {
    heard: { main: await finds(), composer: await run(composer, "window.finds") },
    to: found.map(([id]) => id === main.webContents.id),
    minimized: main.isMinimized(),
  };

  // What the Window menu lists: every window but the main one is kept out of it.
  for (const kind of ["reply", "table", "issue"] as const) await run(main, opening(CONTENT[kind]));
  await run(main, `host.openWindow({ content: ${JSON.stringify(CONTENT.file)}, held: ${HELD} })`);
  const excluded = Object.fromEntries(
    BrowserWindow.getAllWindows().map((window) => [
      window.webContents.getURL().slice("app://".length, -1),
      window.excludedFromShownWindowsMenu,
    ]),
  );

  // A pairing that ends takes the items with it.
  windows.phase({ is: "removed" });
  const removed = enabled();
  press("Settings…", main);
  press("New Channel…", main);
  const after = { settings: ofKind("settings").length, form: ofKind("form").length };

  // With the main window closed, Find… only shows it: an event sent to a page still loading is lost.
  found.length = 0;
  main.destroy();
  await waitFor("the main window's end", () => !running.router.has("main"));
  press("Find…");
  const reopened = await loaded("main");
  // A round trip to the page: the press's own answer to the load has run by then.
  await run(reopened, "1");
  const findWithMainClosed = { shown: reopened !== main, told: found.length };

  return {
    name: app.name,
    menus,
    unpaired,
    paired,
    listed,
    formContent,
    forms,
    devices,
    general,
    started,
    dark,
    light,
    typed,
    edits,
    sent,
    excluded,
    removed,
    after,
    findFromFront,
    findWithMainClosed,
  };
}
