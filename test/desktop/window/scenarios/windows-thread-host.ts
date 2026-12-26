import { existsSync } from "node:fs";
import { app, BrowserWindow, Menu, type MenuItem, webContents } from "electron";
import type { Content } from "../../../../app/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { newWindows, pairWindows } from "../app-windows.ts";
import { ID, opening } from "../contents.ts";
import { pageOf } from "../thread-views.ts";
import { waitFor } from "../wait.ts";

/** A thread's key as the pages hold it: its opening message's sender and name. */
const keyOf = (n: string) => `${n.repeat(32)}${n.repeat(16)}`;
const thread = (key: string): Content => ({ kind: "thread", channel: ID, thread: key });

/**
 * A thread's window as a host over one view (#571, point 6, unit 1), on the real pages and the real window: what the host is made of, what
 * its events do to the shown view (the focus, the layout), what its title and the Edit menu reach, and that every way a thread ends leaves
 * no page, calls the draft's `threadEnded` once and takes the preview with it. A hidden window is never focused, so the events are emitted.
 */
export default async function (running: Running) {
  await pairWindows(running);
  const { windows, router } = running;
  const main = running.window;
  const alive = () => BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed());
  const page = (window: BrowserWindow, script: string) => pageOf(window).executeJavaScript(script);
  const fromMain = (script: string) => main.webContents.executeJavaScript(script);
  const pages = () => new Set(webContents.getAllWebContents().map((contents) => contents.id));

  // What the main process tells a page of whether it is seen, by the page.
  const told: [number, boolean][] = [];
  const deliverTo = router.deliverTo;
  router.deliverTo = (id, event, payload) => {
    if (event === "window:seen") told.push([id, payload as boolean]);
    deliverTo(id, event, payload);
  };

  const open = async (key: string) => {
    const since = newWindows();
    await fromMain(`${opening(thread(key))}.then(() => true)`);
    const [made] = since();
    if (made === undefined) throw new Error("no thread window");
    await waitFor(
      "both pages to load",
      () => !made.webContents.isLoading() && !pageOf(made).isLoading(),
    );
    return made;
  };
  const viewOf = (host: BrowserWindow) => host.contentView.children[0] as Electron.WebContentsView;

  // The shape: a host whose own page is the strip, with no tab drawn, and one view with the thread's page over the whole of it.
  const host = await open(keyOf("01"));
  const view = viewOf(host);
  const first = pageOf(host);
  const content = host.getContentSize();
  const shape = {
    strip: host.webContents.getURL(),
    stripTitle: await host.webContents.executeJavaScript("document.title"),
    stripTabs: await host.webContents.executeJavaScript(
      'document.querySelectorAll("[role=tab]").length',
    ),
    children: host.contentView.children.length,
    view: pageOf(host).getURL(),
    bounds: view.getBounds(),
    content: { x: 0, y: 0, width: content[0], height: content[1] },
    visible: view.getVisible(),
    // A hidden test window's pages stay awake.
    throttled: pageOf(host).backgroundThrottling,
    title: host.getTitle(),
    listed: !host.excludedFromShownWindowsMenu,
    lights: host.getWindowButtonPosition(),
    // The one place the thread's tab is told it is not seen: its first load, before any focus.
    first: told.filter(([id]) => id === pageOf(host).id).map(([, seen]) => seen),
  };

  // The view follows the window's size.
  host.setSize(800, 500);
  await waitFor("the view to follow the window", () => {
    const [width, height] = host.getContentSize();
    const bounds = view.getBounds();
    return bounds.width === width && bounds.height === height;
  });
  const resized = { bounds: view.getBounds(), content: host.getContentSize() };

  // The focus: a window that becomes the key window hands its keys to its own page, so the shown view takes them back; a layout never does.
  let focuses = 0;
  pageOf(host).focus = () => void focuses++;
  // A hidden test window never holds the keys, and the keys are handed only by a window that does.
  host.isFocused = () => true;
  host.setSize(750, 510);
  await waitFor("the view to follow the window once more", () => view.getBounds().width === 750);
  const afterResize = focuses;
  host.emit("focus");
  const afterFocus = focuses;
  host.emit("blur");
  host.setSize(700, 520);
  await waitFor("the view to follow the window again", () => view.getBounds().width === 700);
  host.emit("enter-full-screen");
  host.emit("leave-full-screen");
  const focus = { afterResize, afterFocus, afterLayout: focuses };

  // The title and the mark are the page's report, which the window shows; the strip's own title never replaces them.
  const report = (title: string, mark?: string) =>
    page(host, `host.reportTab(${JSON.stringify({ title, mark })}).then(() => true)`);
  await report("go · #one · alpha");
  const plain = host.getTitle();
  await report("go · #one · alpha", "unread");
  const marked = host.getTitle();
  await host.webContents.loadURL("app://thread-frame/");
  const reloaded = host.getTitle();
  const stripTitleAfter = await host.webContents.executeJavaScript("document.title");

  // Undo and Redo go to the tab shown, not to the strip.
  const find = (label: string): MenuItem => {
    const search = (list: MenuItem[]): MenuItem | undefined => {
      for (const item of list) {
        if (item.label === label) return item;
        const inner = item.submenu && search(item.submenu.items);
        if (inner) return inner;
      }
      return undefined;
    };
    const found = search(Menu.getApplicationMenu()?.items ?? []);
    if (!found) throw new Error(`no item ${label}`);
    return found;
  };
  const press = (label: string, window: BrowserWindow) =>
    (find(label).click as unknown as (...of: unknown[]) => void)({}, window, window.webContents);
  const native: string[] = [];
  for (const edit of ["undo", "redo"] as const) {
    pageOf(host)[edit] = () => void native.push(`view ${edit}`);
    host.webContents[edit] = () => void native.push(`strip ${edit}`);
  }
  await page(host, "window.edits = []; host.onEdit((edit) => window.edits.push(edit)); true");
  press("Undo", host);
  press("Redo", host);
  await waitFor(
    "the view to hear both",
    async () => (await page(host, "window.edits.length")) >= 2,
  );
  const edit = { native, heard: await page(host, "window.edits") };

  // The end of a thread by each way: no page is left, the draft is told once, and nobody attaches.
  const generation = (key: string) =>
    fromMain(
      `host.draft({ place: ${JSON.stringify({ channel: ID, thread: key })} }).then((d) => d.generation)`,
    ) as Promise<number>;
  const previewed: { id: number; path: string }[] = [];
  const closed: { id: number; owner: boolean }[] = [];
  const realClose = running.system.closePreview;
  running.system.previewFile = (id, path) => void previewed.push({ id, path });
  running.system.closePreview = (id) => {
    const contents = webContents.fromId(id);
    closed.push({
      id,
      owner: contents !== undefined && BrowserWindow.fromWebContents(contents) !== null,
    });
    realClose(id);
  };
  // The first window ends as the red button ends it, and the pages left are counted from there.
  host.close();
  await waitFor("the first window to end", () => host.isDestroyed() && first.isDestroyed());
  const standing = pages();
  const ends: Record<
    string,
    {
      leftPages: number[];
      draft: number;
      preview: boolean;
      closes: { id: number; owner: boolean }[];
      heardLeave: boolean;
      /** How long the page took to go, from the act. */
      took: number;
    }
  > = {};
  const roundTrip = () => fromMain("host.appInfo().then(() => 1)");
  // What a page asked as it left is handled after some file work of the main process: waited for, with a bound, never read at once.
  const heard = async (id: number) => {
    for (let waited = 0; waited < 5000; waited += 25) {
      if (previewed.some((one) => one.id === id)) return true;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return false;
  };
  // Each opening has a thread of its own, a step asked again too.
  let next = 10;
  const end = async (
    name: string,
    act: (host: BrowserWindow) => unknown,
    preview: boolean,
    // A page's last word: what it asks of the main process when it leaves (the composer's draft flush is one).
    onLeave?: string,
  ) => {
    const key = keyOf(String(next));
    next += 1;
    const made = await open(key);
    const id = pageOf(made).id;
    const contents = pageOf(made);
    const start = await generation(key);
    let file = "";
    if (preview) {
      await page(
        made,
        'host.previewFile({ name: "b.pdf", bytes: new Uint8Array([104]) }).then(() => true)',
      );
      file = previewed.at(-1)?.path ?? "";
    }
    closed.length = 0;
    previewed.length = 0;
    if (onLeave !== undefined) await page(made, onLeave);
    let took = 0;
    const began = performance.now();
    contents.once("destroyed", () => {
      took = performance.now() - began;
    });
    await act(made);
    await waitFor(
      "the window and its page to end",
      () => made.isDestroyed() && contents.isDestroyed(),
    );
    await roundTrip();
    ends[name] = {
      leftPages: [...pages()].filter((one) => !standing.has(one)),
      draft: (await generation(key)) - start,
      preview: preview ? existsSync(file) : false,
      closes: closed.filter((one) => one.id === id),
      heardLeave: onLeave === undefined ? false : await heard(id),
      took,
    };
  };
  await end("red button", (made) => made.close(), true);
  await end("the page's own close", (made) => windows.close(pageOf(made).id), true);
  await end("attach", (made) => windows.attach(pageOf(made).id), true);
  // Chromium ends a page that has not answered its close in 500 ms, unheard (`kUnloadTimeout` of `RenderFrameHostImpl::ClosePage`, read
  // 2026-12-25). A page a slow Mac held that long says nothing of the close: another one is asked.
  for (let tries = 0; tries < 5; tries += 1) {
    await end(
      "the page leaves",
      (made) => made.close(),
      false,
      // The page asks for a preview as it leaves: the main process hears it only if the page's `pagehide` ran.
      'addEventListener("pagehide", () => void host.previewFile({ name: "leave.pdf", bytes: new Uint8Array([1]) })); true',
    );
    const last = ends["the page leaves"];
    if (last === undefined || last.heardLeave || last.took < 500) break;
  }
  await end("the end of the pairing", () => windows.phase({ is: "removed" }), true);
  windows.phase({ is: "paired" });
  await end("a crashed strip", (made) => made.webContents.forcefullyCrashRenderer(), false);
  await end("a crashed view", (made) => pageOf(made).forcefullyCrashRenderer(), false);
  await end("a destroyed host", (made) => made.destroy(), true);

  // A page that does not load ends its window and leaves no page: the host loads, the thread's view fails.
  let failing = true;
  app.on("web-contents-created", (_event, contents) => {
    const load = contents.loadURL.bind(contents);
    contents.loadURL = (url, options) =>
      failing && url.startsWith("app://thread/")
        ? Promise.reject(new Error("no thread page"))
        : load(url, options);
  });
  const refused = await fromMain(
    `${opening(thread(keyOf("90")))}.then(() => "opened", (error) => String(error.message))`,
  );
  failing = false;
  const panel = windows.panel();
  const others = () => alive().filter((window) => window !== main && window !== panel);
  await waitFor("the failed window to end", () => others().length === 0);
  await waitFor("its pages to end", () => [...pages()].every((one) => standing.has(one)));
  const failedView = {
    refused,
    windows: others().length,
    leftPages: [...pages()].filter((one) => !standing.has(one)),
    set: windows.detached().map((one) => one.thread),
  };

  return {
    shape,
    resized,
    focus,
    title: { plain, marked, reloaded, stripTitleAfter },
    edit,
    ends,
    failedView,
  };
}
