import {
  app,
  BrowserWindow,
  Menu,
  type MenuItem,
  screen,
  type WebContents,
  WebContentsView,
  webContents,
} from "electron";
import type { Content } from "../../../../app/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { electronSystem, menuPoint as placedMenu } from "../../../../desktop/main/system.ts";
import { anyChannel } from "../any-channel.ts";
import { newWindows, pairWindows } from "../app-windows.ts";
import { ID, opening } from "../contents.ts";
import { waitFor } from "../wait.ts";

/** A thread's key as the pages hold it: its opening message's sender and name. */
const keyOf = (n: string) => `${n.repeat(32)}${n.repeat(16)}`;
const thread = (key: string): Content => ({ kind: "thread", channel: ID, thread: key });

/**
 * The thread windows as tabs of one host, in the main process (#571, point 6, unit 2), on the real pages and windows: join, select, close,
 * reorder, tear and merge, what each does to the views, the title, `window:seen` and the menu, and what each refuses. A hidden window is
 * never focused, so the focus is said (`isFocused`) and the events emitted. Each section starts from no thread window.
 */
export default async function (running: Running) {
  await pairWindows(running);
  await anyChannel();
  const { windows, system } = running;
  const main = running.window;
  const panel = windows.panel();
  const alive = () => BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed());
  const hostsOpen = () => alive().filter((window) => window !== main && window !== panel);
  const pages = () => new Set(webContents.getAllWebContents().map((contents) => contents.id));
  const standing = pages();
  const contentsOf = (id: number) => webContents.fromId(id) as WebContents;
  const run = (contents: WebContents, script: string) =>
    contents.executeJavaScript(script).catch((error) => {
      throw new Error(`${error} in: ${script} (${contents.getURL()})`);
    });
  const fromMain = (script: string) => run(main.webContents, script);

  // What the main window is asked to show: an attach asks for the thread, and the main page pulls it. Read where the page pulls it.
  const asked: (string | undefined)[] = [];
  const take = windows.take;
  windows.take = (id) => {
    const content = take(id);
    if (id === main.webContents.id && content?.kind === "main") asked.push(content.thread);
    return content;
  };
  /** The threads the main window was asked to show since the last call, once `wanted` of them have been asked (a bound, never a fixed time). */
  const attached = async (wanted = 0) => {
    await waitFor(`${wanted} asks of the main window`, () => asked.length >= wanted);
    await fromMain("host.appInfo()");
    return asked.splice(0);
  };
  const set = () => windows.detached().map((one) => one.thread);

  // The keys a view is given, which a hidden window cannot show: the calls of `focus` are counted. A window has the keys when it is said to.
  const focuses: number[] = [];
  const counted = new Set<number>();
  const count = (id: number) => {
    if (counted.has(id)) return;
    counted.add(id);
    const contents = contentsOf(id);
    const focus = contents.focus.bind(contents);
    contents.focus = () => {
      focuses.push(id);
      focus();
    };
  };
  const keys = (window: BrowserWindow, on: boolean) => {
    window.isFocused = () => on;
  };

  /** The strip of a host listens to the lists it is told, once it has loaded. */
  const listen = async (host: BrowserWindow) => {
    await waitFor("the strip to load", () => !host.webContents.isLoading());
    await run(host.webContents, "window.lists = []; host.onTabs((list) => lists.push(list)); 0");
  };
  /** Opens a thread's window; its page listens to what it is told, and so does its strip. */
  const open = async (key: string) => {
    const since = newWindows();
    await fromMain(`${opening(thread(key))}.then(() => true)`);
    const [host] = since();
    if (host === undefined) throw new Error("no thread window");
    const view = host.contentView.children[0] as WebContentsView;
    const id = view.webContents.id;
    await waitFor(
      "both pages to load",
      () => !host.webContents.isLoading() && !view.webContents.isLoading(),
    );
    count(id);
    await run(
      view.webContents,
      "window.told = { seen: [], tabbed: [] }; host.onSeen((on) => told.seen.push(on)); host.onTabbed((on) => told.tabbed.push(on)); 0",
    );
    await run(host.webContents, "window.lists = []; host.onTabs((list) => lists.push(list)); 0");
    return { host, id, key };
  };
  type Opened = Awaited<ReturnType<typeof open>>;

  /** A request from a strip or a thread's page, answered `ok` or with the refusal's text. */
  const ask = (from: WebContents, call: string) =>
    run(from, `${call}.then(() => "ok", (error) => String(error.message))`) as Promise<string>;
  const strip = (host: BrowserWindow, call: string) => ask(host.webContents, call);
  const told = (id: number) =>
    run(contentsOf(id), "told") as Promise<{ seen: boolean[]; tabbed: boolean[] }>;
  const list = (host: BrowserWindow) =>
    run(host.webContents, "lists.at(-1)") as Promise<{
      tabs: { id: number; title: string; mark?: string }[];
      shown: number | null;
    }>;
  /** The views of a host: each one's id, bounds and visibility. */
  const views = (host: BrowserWindow) =>
    host.contentView.children
      .filter((child): child is WebContentsView => child instanceof WebContentsView)
      .map((view) => ({
        id: view.webContents.id,
        bounds: view.getBounds(),
        visible: view.getVisible(),
      }));
  const ids = (host: BrowserWindow) => views(host).map((view) => view.id);
  const shownOf = (host: BrowserWindow) => views(host).find((view) => view.visible)?.id;
  const report = (id: number, title: string, mark?: string) =>
    run(contentsOf(id), `host.reportTab(${JSON.stringify({ title, mark })}).then(() => true)`);
  /** Waits for the strip to list `wanted` in order, and gives its list. */
  const listed = async (host: BrowserWindow, wanted: number[]) => {
    await waitFor(
      `the strip to list ${wanted.join(", ")}`,
      async () => (await list(host))?.tabs.map((tab) => tab.id).join() === wanted.join(),
    );
    return list(host);
  };
  const lastOf = (id: number, event: "seen" | "tabbed", wanted: boolean) =>
    waitFor(
      `${event} of ${id} to be ${wanted}`,
      async () => (await told(id))[event].at(-1) === wanted,
    );
  const gone = (...pageIds: number[]) =>
    waitFor(`the pages ${pageIds.join(", ")} to go`, () => pageIds.every((id) => !pages().has(id)));
  /** Every thread window ends, the way a destroy ends them, which attaches none. */
  const clear = async () => {
    for (const window of hostsOpen()) window.destroy();
    await waitFor("every page of a thread to go", () =>
      [...pages()].every((id) => standing.has(id)),
    );
    await attached();
  };
  /** `other` joins the window of `into` by that window's strip, and the strip lists it last. */
  const joinTo = async (into: Opened, other: Opened) => {
    const was = (await list(into.host))?.tabs.map((tab) => tab.id) ?? [into.id];
    await strip(into.host, `host.joinTab({ id: ${other.id} })`);
    return listed(into.host, [...was, other.id]);
  };

  // The menu: its items by label, and a press as Electron makes it.
  const find = (label: string, accelerator?: string): MenuItem => {
    const search = (items: MenuItem[]): MenuItem | undefined => {
      for (const item of items) {
        if (item.label === label && (accelerator === undefined || item.accelerator === accelerator))
          return item;
        const inner = item.submenu && search(item.submenu.items);
        if (inner) return inner;
      }
      return undefined;
    };
    const found = search(Menu.getApplicationMenu()?.items ?? []);
    if (!found) throw new Error(`no item ${label}`);
    return found;
  };
  const press = (label: string, window: BrowserWindow, accelerator?: string) =>
    (find(label, accelerator).click as unknown as (...of: unknown[]) => void)(
      {},
      window,
      window.webContents,
    );
  /** What the Window menu says of the thread windows: whether the two items that count hosts are on. */
  const menu = () => ({
    arrange: find("Arrange Thread Windows").enabled,
    merge: find("Merge All Thread Windows").enabled,
  });
  const area = screen.getPrimaryDisplay().workArea;
  /** A tear at a point inside the source window is no tear: the window is put at the top left, where the area's far corner is outside it. */
  const corner = (host: BrowserWindow) => {
    host.setBounds({ x: area.x + 20, y: area.y + 20, width: 640, height: 500 });
    // As macOS tells the owner's own move and resize, which a `setBounds` that changes the size does not.
    host.emit("moved");
    host.emit("resized");
  };
  const within = (box: Electron.Rectangle) =>
    box.x >= area.x &&
    box.y >= area.y &&
    box.x + box.width <= area.x + area.width &&
    box.y + box.height <= area.y + area.height;
  /** The red button: the window is asked to close, and whether the app's hook prevented it is read from the event, last of its listeners. */
  const redButton = async (window: BrowserWindow) => {
    let prevented: boolean | undefined;
    window.once("close", (event) => {
      prevented = event.defaultPrevented;
    });
    window.close();
    await waitFor("the close event", () => prevented !== undefined);
    return prevented;
  };

  // --- Join: the strip of a window takes the tab of another, which keeps its page, its id and its place in the set.
  const a = await open(keyOf("01"));
  const b = await open(keyOf("02"));
  await report(a.id, "alpha");
  await report(b.id, "beta", "waiting");
  const twoHosts = { menu: menu(), hosts: hostsOpen().length };
  const joined = await strip(a.host, `host.joinTab({ id: ${b.id} })`);
  const afterJoin = {
    answer: joined,
    list: await listed(a.host, [a.id, b.id]),
    hostGone: b.host.isDestroyed(),
    views: views(a.host),
    content: a.host.getContentSize(),
    set: set(),
    hosts: hostsOpen().length,
    menu: menu(),
    title: a.host.getTitle(),
    kept: pages().has(a.id) && pages().has(b.id),
  };
  await lastOf(a.id, "tabbed", true);
  await lastOf(b.id, "tabbed", true);

  // --- A menu a page asks for opens at the page's point, which the host places from its own corner: the shown view sits under the strip.
  const solo = await open(keyOf("0z"));
  const point = { x: 10, y: 20 };
  const popOptions: { x?: number; y?: number; window?: unknown }[] = [];
  const popup = Menu.prototype.popup;
  // A menu is never popped for a person here: the options the system gave it are kept, and it closes with no choice.
  Menu.prototype.popup = (options) => {
    popOptions.push({ x: options?.x, y: options?.y, window: options?.window });
    options?.callback?.();
  };
  const popped = async (host: BrowserWindow, id: number, at?: { x: number; y: number }) => {
    popOptions.length = 0;
    await electronSystem().popMenu(id, [{ label: "A", enabled: true }], at);
    const [one] = popOptions;
    return { x: one?.x, y: one?.y, host: one?.window === host };
  };
  const shownContents = contentsOf(shownOf(a.host) as number);
  // A failed call must not leave the stub on `Menu` for the scenarios that follow.
  const menuPoint = await (async () => {
    try {
      return {
        tabbed: placedMenu(a.host, shownContents, point),
        ownPage: placedMenu(a.host, a.host.webContents, point),
        alone: placedMenu(solo.host, contentsOf(solo.id), point),
        // What `popMenu` hands the menu is that point, and a point past the window's content is brought to its edge.
        popped: await popped(a.host, shownContents.id, point),
        clamped: await popped(a.host, shownContents.id, { x: 100_000, y: 100_000 }),
        unplaced: await popped(a.host, shownContents.id),
        size: a.host.getContentSize(),
      };
    } finally {
      Menu.prototype.popup = popup;
    }
  })();
  solo.host.destroy();
  await gone(solo.id);

  // --- Select: the strip's own request shows another tab; the keys follow only a window that has them.
  keys(a.host, false);
  focuses.length = 0;
  const selectedInBackground = {
    answer: await strip(a.host, `host.selectTab({ id: ${a.id} })`),
    shown: shownOf(a.host),
    focus: [...focuses],
    title: a.host.getTitle(),
  };
  keys(a.host, true);
  focuses.length = 0;
  await strip(a.host, `host.selectTab({ id: ${b.id} })`);
  const selectedWithKeys = {
    shown: shownOf(a.host),
    focus: [...focuses],
    title: a.host.getTitle(),
    // A click on the tab already shown, and a reorder that moves nothing: the click took the keys into the strip, the thread takes them back.
    again: await (async () => {
      focuses.length = 0;
      await strip(a.host, `host.selectTab({ id: ${b.id} })`);
      return [...focuses];
    })(),
    reordered: await (async () => {
      focuses.length = 0;
      await strip(a.host, `host.reorderTab({ id: ${b.id}, index: 1 })`);
      return [...focuses];
    })(),
    // A drag that ends where it began: released inside its own window (or cancelled with Escape), or on a strip that holds the tab already.
    tornInside: await (async () => {
      focuses.length = 0;
      const { x, y } = a.host.getBounds();
      await strip(a.host, `host.tearTab({ id: ${b.id}, x: ${x + 50}, y: ${y + 300} })`);
      return { focus: [...focuses], hosts: hostsOpen().length };
    })(),
    joinedOwn: await (async () => {
      focuses.length = 0;
      await strip(a.host, `host.joinTab({ id: ${b.id} })`);
      return [...focuses];
    })(),
  };
  keys(a.host, false);
  // `window:seen` follows the tab shown, and the window's focus and blur.
  a.host.emit("focus");
  await lastOf(b.id, "seen", true);
  await lastOf(a.id, "seen", false);
  await strip(a.host, `host.selectTab({ id: ${a.id} })`);
  await lastOf(a.id, "seen", true);
  await lastOf(b.id, "seen", false);
  a.host.emit("blur");
  await lastOf(a.id, "seen", false);
  const seenFollows = { shown: shownOf(a.host), title: a.host.getTitle() };

  // --- What a request does not do: an id that is stale, of another window, or asked by a page that may not ask.
  const c = await open(keyOf("03"));
  const state = () => ({ views: ids(a.host), shown: shownOf(a.host), others: ids(c.host) });
  const before = state();
  const refusals: Record<string, string> = {};
  for (const [name, call] of Object.entries({
    "select stale": "host.selectTab({ id: 987654 })",
    "close stale": "host.closeTab({ id: 987654 })",
    "reorder stale": "host.reorderTab({ id: 987654, index: 0 })",
    "tear stale": "host.tearTab({ id: 987654, x: 9000, y: 9000 })",
    "join stale": "host.joinTab({ id: 987654 })",
    "select foreign": `host.selectTab({ id: ${c.id} })`,
    "close foreign": `host.closeTab({ id: ${c.id} })`,
    "reorder foreign": `host.reorderTab({ id: ${c.id}, index: 0 })`,
    "tear foreign": `host.tearTab({ id: ${c.id}, x: 9000, y: 9000 })`,
    "join own": `host.joinTab({ id: ${b.id} })`,
  }))
    refusals[name] = await strip(a.host, call);
  const fromThread: Record<string, string> = {};
  for (const [name, call] of Object.entries({
    select: `anyChannel.invoke("tabs:select", { id: ${a.id} })`,
    close: `anyChannel.invoke("tabs:close", { id: ${a.id} })`,
    reorder: `anyChannel.invoke("tabs:reorder", { id: ${a.id}, index: 0 })`,
    tear: `anyChannel.invoke("tabs:tear", { id: ${a.id}, x: 9000, y: 9000 })`,
  }))
    fromThread[name] = await ask(contentsOf(a.id), call);
  const unchanged = {
    before,
    after: state(),
    hosts: hostsOpen().length,
    answers: { refusals, fromThread },
  };

  // A tab that is ending is no tab: a join, a select, a reorder or a close of it in the same turn does nothing, and a close its page asks for
  // does not reach its host, whose other tab stays.
  const d = await open(keyOf("04"));
  await joinTo(a, d);
  windows.attach(d.id);
  windows.joinTab(c.host.webContents.id, d.id);
  windows.selectTab(a.host.webContents.id, d.id);
  windows.reorderTab(a.host.webContents.id, d.id, 0);
  windows.closeTab(a.host.webContents.id, d.id);
  windows.tearTab(a.host.webContents.id, d.id, area.x + area.width - 60, area.y + area.height - 60);
  windows.close(d.id);
  await gone(d.id);
  const ending = {
    views: ids(a.host),
    shown: shownOf(a.host),
    others: ids(c.host),
    hosts: hostsOpen().length,
    attached: await attached(1),
    thread: d.key,
  };

  // --- Join from a thread's own page (a drop on its head), a reorder, and the layout of a host in the background.
  const droppedByPage = await ask(contentsOf(a.id), `host.joinTab({ id: ${c.id} })`);
  const pageJoin = {
    answer: droppedByPage,
    list: await listed(a.host, [a.id, b.id, c.id]),
    hostGone: c.host.isDestroyed(),
    shown: shownOf(a.host),
  };
  const reorders: string[] = [];
  for (const call of [
    `host.reorderTab({ id: ${c.id}, index: 0 })`,
    `host.reorderTab({ id: ${c.id}, index: 3 })`,
    `host.reorderTab({ id: ${c.id}, index: 4096 })`,
  ])
    reorders.push(await strip(a.host, call));
  await report(c.id, "gamma");
  const reordered = await listed(a.host, [c.id, a.id, b.id]);
  const afterReorder = {
    answers: reorders,
    shown: reordered.shown,
    titles: reordered.tabs.map((tab) => tab.title),
    marks: reordered.tabs.map((tab) => tab.mark),
  };
  keys(a.host, false);
  focuses.length = 0;
  a.host.setSize(700, 520);
  await waitFor("the views to follow the window", () =>
    views(a.host).every((view) => view.bounds.width === a.host.getContentSize()[0]),
  );
  a.host.emit("enter-full-screen");
  a.host.emit("leave-full-screen");
  const layout = {
    content: a.host.getContentSize(),
    views: views(a.host),
    focus: [...focuses],
    shown: shownOf(a.host),
  };

  // --- The tab shown ends: the one after it is shown (the one before, for the last), and takes the keys only in a window that has them.
  // `c` is the shown tab and first: the next is `a`.
  const closeInBackground = await strip(a.host, `host.closeTab({ id: ${c.id} })`);
  await gone(c.id);
  const background = {
    answer: closeInBackground,
    list: await listed(a.host, [a.id, b.id]),
    shown: shownOf(a.host),
    focus: [...focuses],
    attached: await attached(1),
    set: set(),
  };
  const e = await open(keyOf("05"));
  await joinTo(a, e);
  await strip(a.host, `host.selectTab({ id: ${e.id} })`);
  keys(a.host, true);
  focuses.length = 0;
  await strip(a.host, `host.closeTab({ id: ${e.id} })`);
  await gone(e.id);
  const withKeys = {
    list: await listed(a.host, [a.id, b.id]),
    shown: shownOf(a.host),
    focus: [...focuses],
  };
  // A tab that is not the shown one ends by the strip's `x`: the click took the keys into the strip, and the tab shown takes them back.
  const f = await open(keyOf("06"));
  await joinTo(a, f);
  await strip(a.host, `host.selectTab({ id: ${a.id} })`);
  focuses.length = 0;
  await strip(a.host, `host.closeTab({ id: ${f.id} })`);
  await gone(f.id);
  const unshown = { shown: shownOf(a.host), focus: [...focuses] };
  keys(a.host, false);
  await attached();
  // The red button closes the tab shown and leaves the host with the other, which an attach brings to the main window.
  a.host.emit("focus");
  const prevented = await redButton(a.host);
  await gone(a.id);
  const afterRed = {
    prevented,
    thread: a.key,
    list: await listed(a.host, [b.id]),
    attached: await attached(1),
    tabbed: await (async () => {
      await lastOf(b.id, "tabbed", false);
      return (await told(b.id)).tabbed.at(-1);
    })(),
    views: views(a.host),
    content: a.host.getContentSize(),
  };
  a.host.emit("blur");
  // And its last tab closes the host.
  const lastPrevented = await redButton(a.host);
  await gone(b.id);
  await waitFor("the window to go", () => a.host.isDestroyed());
  const lastClosed = { prevented: lastPrevented, attached: await attached(1), thread: b.key };
  await clear();

  // --- Tear: a new window at the point, the size of the old one, with the tab and its page.
  const g = await open(keyOf("07"));
  const h = await open(keyOf("08"));
  await joinTo(g, h);
  corner(g.host);
  await waitFor("the views to follow the window", () =>
    views(g.host).every((view) => view.bounds.width === g.host.getContentSize()[0]),
  );
  const sinceTear = newWindows();
  const inside = { x: area.x + 100, y: area.y + 100 };
  const outside = { x: area.x + area.width - 60, y: area.y + area.height - 60 };
  const insideAnswer = await strip(
    g.host,
    `host.tearTab({ id: ${h.id}, x: ${inside.x}, y: ${inside.y} })`,
  );
  const edge = g.host.getBounds();
  const lastInside = await strip(
    g.host,
    `host.tearTab({ id: ${h.id}, x: ${edge.x + edge.width - 1}, y: ${edge.y + edge.height - 1} })`,
  );
  const noTear = {
    answers: [insideAnswer, lastInside],
    hosts: hostsOpen().length,
    views: ids(g.host),
  };
  const tore = await strip(
    g.host,
    `host.tearTab({ id: ${h.id}, x: ${outside.x}, y: ${outside.y} })`,
  );
  const torn = sinceTear()[0] as BrowserWindow;
  await listed(g.host, [g.id]);
  const tear = {
    answer: tore,
    hosts: hostsOpen().length,
    views: torn === undefined ? [] : ids(torn),
    expected: h.id,
    sourceViews: ids(g.host),
    size: torn?.getSize(),
    sourceSize: g.host.getSize(),
    inside: torn !== undefined && within(torn.getBounds()),
    set: set(),
    menu: menu(),
    // `window:tabbed` reaches a page a moment after the move: waited for, never read at once.
    tabbed: await (async () => {
      await lastOf(g.id, "tabbed", false);
      await lastOf(h.id, "tabbed", false);
      return [(await told(g.id)).tabbed.at(-1), (await told(h.id)).tabbed.at(-1)];
    })(),
    attached: await attached(),
    pageKept: pages().has(h.id),
  };
  const bounds = torn.getContentSize();
  const tornLayout = {
    bounds: views(torn)[0]?.bounds,
    content: { x: 0, y: 0, width: bounds[0], height: bounds[1] },
  };
  // A tab alone in its window is not torn again.
  await listen(torn);
  const alone = {
    answer: await strip(torn, `host.tearTab({ id: ${h.id}, x: ${area.x + 5}, y: ${area.y + 5} })`),
    hosts: hostsOpen().length,
  };
  // A second open of the torn thread raises its new window and makes none.
  let raised = 0;
  torn.focus = () => void raised++;
  await fromMain(`${opening(thread(h.key))}.then(() => true)`);
  const secondOpen = { raised, hosts: hostsOpen().length, shown: shownOf(torn) };
  // The red button of the torn window attaches its tab, as the first window's does.
  const tornRed = { prevented: await redButton(torn), attached: await attached(1), thread: h.key };
  await clear();

  // A point far off every screen is kept whole on one; a window whose page does not load ends its tab, which attaches nothing.
  const i = await open(keyOf("09"));
  const j = await open(keyOf("10"));
  await joinTo(i, j);
  corner(i.host);
  const far = await strip(i.host, `host.tearTab({ id: ${j.id}, x: 900000, y: -900000 })`);
  const farHost = hostsOpen().find((window) => window !== i.host);
  const farTear = {
    answer: far,
    made: farHost !== undefined,
    inside: farHost !== undefined && within(farHost.getBounds()),
  };
  await joinTo(i, j);
  await attached();
  app.once("web-contents-created", (_event, contents) => {
    contents.loadURL = () => Promise.reject(new Error("no strip"));
  });
  const failedTear = await strip(
    i.host,
    `host.tearTab({ id: ${j.id}, x: ${area.x + area.width - 60}, y: ${area.y + area.height - 60} })`,
  );
  await gone(j.id);
  const failed = {
    answer: failedTear,
    list: await listed(i.host, [i.id]),
    hosts: hostsOpen().length,
    attached: await attached(),
    set: set(),
    thread: j.key,
  };
  await clear();

  // --- The Quick Look panel of a tab is not closed by the end of another tab of its window.
  const previewed: number[] = [];
  const panels: number[] = [];
  // The window that holds the tab as the panel is closed: the panel stays on the window that opened it.
  const panelOwners: (BrowserWindow | null)[] = [];
  system.previewFile = (id) => void previewed.push(id);
  system.closePreview = (id) => {
    panels.push(id);
    const owner = webContents.fromId(id);
    panelOwners.push(owner === undefined ? null : BrowserWindow.fromWebContents(owner));
  };
  const q1 = await open(keyOf("11"));
  const q2 = await open(keyOf("12"));
  await joinTo(q1, q2);
  await run(
    contentsOf(q1.id),
    'host.previewFile({ name: "b.pdf", bytes: new Uint8Array([104]) }).then(() => true)',
  );
  await waitFor("the preview", () => previewed.length === 1);
  windows.attach(q2.id);
  await gone(q2.id);
  const afterOther = [...panels];
  windows.close(q1.id);
  await gone(q1.id);
  const quickLook = { owner: q1.id, previewed: [...previewed], afterOther, afterOwn: [...panels] };
  await clear();

  // A tab that moves to another window takes its panel off the window that holds it, while it holds it.
  const r1 = await open(keyOf("23"));
  const r2 = await open(keyOf("24"));
  await joinTo(r1, r2);
  await run(
    contentsOf(r2.id),
    'host.previewFile({ name: "c.pdf", bytes: new Uint8Array([105]) }).then(() => true)',
  );
  await waitFor("the preview of the tab to move", () => previewed.at(-1) === r2.id);
  panels.length = 0;
  panelOwners.length = 0;
  press("Move Tab to New Window", r1.host);
  await waitFor("the window the tab moved to", () => hostsOpen().length === 2);
  const movedTo = hostsOpen().find((window) => ids(window).join() === String(r2.id));
  const quickLookMoved = {
    closed: [...panels],
    tab: r2.id,
    heldBy: panelOwners[0] === r1.host,
    movedTo: movedTo !== undefined,
  };
  // What the app keeps by a tab's id follows the tab to its new window: a fit of the page resizes that window, and not the old one.
  const heightBefore = r1.host.getContentSize()[1] ?? 0;
  const fitTo = (movedTo?.getContentSize()[1] ?? 0) + 100;
  windows.fit(r2.id, fitTo);
  const fitted = {
    movedTo: movedTo?.getContentSize()[1],
    wanted: fitTo,
    old: r1.host.getContentSize()[1],
    oldBefore: heightBefore,
  };
  await clear();

  // --- Move Tab to New Window from a zoomed window: the new one follows the size the zoomed one returns to, not its screen's.
  const z1 = await open(keyOf("25"));
  const z2 = await open(keyOf("26"));
  await joinTo(z1, z2);
  corner(z1.host);
  const normal = z1.host.getNormalBounds();
  const zoomed = z1.host as { getBounds: unknown; getContentSize: unknown };
  zoomed.getBounds = () => ({ ...area });
  zoomed.getContentSize = () => [area.width, area.height];
  press("Move Tab to New Window", z1.host);
  const zoomedOut = hostsOpen().find((window) => window !== z1.host) as BrowserWindow;
  delete zoomed.getBounds;
  delete zoomed.getContentSize;
  const fromZoomed = {
    size: zoomedOut.getSize(),
    normal: [normal.width, normal.height],
    inside: within(zoomedOut.getBounds()),
  };
  await clear();

  // A tab torn from a window taller than the screen's work area opens cut to it, so that its foot is within reach.
  const y1 = await open(keyOf("35"));
  const y2 = await open(keyOf("36"));
  await joinTo(y1, y2);
  corner(y1.host);
  const tall = y1.host as { getNormalBounds: unknown };
  tall.getNormalBounds = () => ({
    x: area.x + 20,
    y: area.y + 20,
    width: 640,
    height: area.height + 600,
  });
  await strip(
    y1.host,
    `host.tearTab({ id: ${y2.id}, x: ${area.x + area.width - 60}, y: ${area.y + area.height - 60} })`,
  );
  const tallOut = hostsOpen().find((window) => window !== y1.host) as BrowserWindow;
  const cutToScreen = {
    height: tallOut.getBounds().height,
    work: area.height,
    inside: within(tallOut.getBounds()),
  };
  // The new window, placed where the tab was let go and moved by no one since, zoomed: it goes back to that place.
  const openedAt = tallOut.getBounds();
  tallOut.isNormal = () => false;
  tallOut.getNormalBounds = () => ({ ...area });
  const zoomedKept = {
    opened: openedAt,
    saved: running.windows.snapshot().find((host) => host.tabs[0]?.thread === keyOf("36"))?.bounds,
  };
  await clear();

  // The window a join empties is gone from the places a new window is put beside: with one used last that fills its screen, the
  // next opens beside the window that is left, and not at the centre.
  const c1 = await open(keyOf("37"));
  const c2 = await open(keyOf("38"));
  await joinTo(c1, c2);
  c1.host.setBounds(area);
  // As one macOS filled its screen with: normal to AppKit, and covering the work area.
  c1.host.isNormal = () => true;
  const c3 = await open(keyOf("39"));
  const placedAt = c3.host.getBounds();
  const beside = {
    dx: placedAt.x - c1.host.getBounds().x,
    dy: placedAt.y - c1.host.getBounds().y,
  };
  await clear();

  // --- The end of the pairing ends the tabs of a window that was joined, and attaches none.
  const p1 = await open(keyOf("21"));
  const p2 = await open(keyOf("22"));
  await joinTo(p1, p2);
  // The second tab's panel: its host is still there when the end asks for it to be closed, as for the first's.
  await run(
    contentsOf(p2.id),
    'host.previewFile({ name: "d.pdf", bytes: new Uint8Array([106]) }).then(() => true)',
  );
  await waitFor("the preview of the second tab", () => previewed.at(-1) === p2.id);
  panels.length = 0;
  panelOwners.length = 0;
  windows.phase({ is: "removed" });
  await gone(p1.id, p2.id);
  const unpairedPanel = { closed: [...panels], tab: p2.id, heldBy: panelOwners[0] === p1.host };
  await waitFor("the windows to go", () => hostsOpen().length === 0);
  const unpaired = { hosts: hostsOpen().length, attached: await attached(), set: set() };
  windows.phase({ is: "paired" });
  // A tab torn into a window of its own is held by that window when the pairing ends, as much as by the window it left.
  const t1 = await open(keyOf("40"));
  const t2 = await open(keyOf("41"));
  await joinTo(t1, t2);
  press("Move Tab to New Window", t1.host);
  await waitFor("the window the tab moved to", () => hostsOpen().length === 2);
  windows.phase({ is: "removed" });
  await waitFor("the two windows to go", () => hostsOpen().length === 0);
  await gone(t1.id, t2.id);
  const unpairedTorn = { hosts: hostsOpen().length, attached: await attached() };
  windows.phase({ is: "paired" });

  // --- Merge All: every tab in one window, in order; nothing is released or ended.
  const m1 = await open(keyOf("13"));
  const m2 = await open(keyOf("14"));
  const m3 = await open(keyOf("15"));
  await joinTo(m1, m2);
  corner(m1.host);
  const hostsBeforeMerge = hostsOpen().length;
  const setBefore = set();
  const mergeMenu = menu();
  m1.host.emit("focus");
  press("Merge All Thread Windows", m1.host);
  const merged = await listed(m1.host, [m1.id, m2.id, m3.id]);
  m1.host.emit("blur");
  await lastOf(m3.id, "tabbed", true);
  const merge = {
    menu: mergeMenu,
    ids: merged.tabs.map((tab) => tab.id),
    hostsBefore: hostsBeforeMerge,
    hostsAfter: hostsOpen().length,
    survivor: hostsOpen().length === 1 && hostsOpen().every((window) => window === m1.host),
    shown: shownOf(m1.host) === m2.id,
    setKept: set().join() === setBefore.join(),
    pagesKept: [m1.id, m2.id, m3.id].every((id) => pages().has(id)),
    attached: await attached(),
    menuAfter: menu(),
  };
  // With the main window in front, the tabs gather in the thread window the owner used last.
  m2.host.emit("focus");
  m2.host.emit("blur");
  await strip(
    m1.host,
    `host.tearTab({ id: ${m2.id}, x: ${area.x + area.width - 60}, y: ${area.y + area.height - 60} })`,
  );
  const split = hostsOpen().length;
  const lastUsed = hostsOpen().find((window) => window !== m1.host) as BrowserWindow;
  await listen(lastUsed);
  lastUsed.emit("focus");
  lastUsed.emit("blur");
  press("Merge All Thread Windows", main);
  await listed(lastUsed, [m2.id, m1.id, m3.id]);
  const mergedFromMain = {
    split,
    hostsAfter: hostsOpen().length,
    survivorIsLastUsed:
      hostsOpen().length === 1 && hostsOpen().every((window) => window === lastUsed),
  };
  await clear();

  // --- Merge All does not gather the tabs in a minimised window, which would leave nothing in view: another is taken, else the target is restored.
  const n1 = await open(keyOf("27"));
  const n2 = await open(keyOf("28"));
  const n3 = await open(keyOf("29"));
  await joinTo(n1, n2);
  n3.host.emit("focus");
  n3.host.emit("blur");
  n1.host.isMinimized = () => true;
  press("Merge All Thread Windows", n1.host);
  await listed(n3.host, [n3.id, n1.id, n2.id]);
  const mergeAround = {
    hostsAfter: hostsOpen().length,
    survivorIsOther: hostsOpen()[0] === n3.host,
  };
  await clear();
  const o1 = await open(keyOf("30"));
  const o2 = await open(keyOf("31"));
  const restored: BrowserWindow[] = [];
  for (const one of [o1, o2]) {
    one.host.isMinimized = () => true;
    one.host.restore = () => void restored.push(one.host);
  }
  press("Merge All Thread Windows", o2.host);
  await listed(o2.host, [o2.id, o1.id]);
  const mergeRestored = {
    hostsAfter: hostsOpen().length,
    survivorIsFront: hostsOpen()[0] === o2.host,
    restored: restored.map((window) => (window === o2.host ? "front" : "other")),
  };
  await clear();

  // --- The keys of the Window menu act on the window in front.
  const k1 = await open(keyOf("16"));
  const k2 = await open(keyOf("17"));
  const k3 = await open(keyOf("18"));
  await joinTo(k1, k2);
  await joinTo(k1, k3);
  const list3 = (await list(k1.host)).tabs.map((tab) => tab.id);
  await strip(k1.host, `host.selectTab({ id: ${list3[0]} })`);
  const keyed: Record<string, unknown> = { order: list3 };
  const at = () => list3.indexOf(shownOf(k1.host) as number) + 1;
  press("Select Next Tab", k1.host, "Command+Shift+]");
  keyed.next = at();
  press("Select Next Tab", k1.host, "Control+Tab");
  keyed.nextAgain = at();
  press("Select Previous Tab", k1.host, "Command+Shift+[");
  keyed.previous = at();
  press("Select Previous Tab", k1.host, "Control+Shift+Tab");
  press("Select Previous Tab", k1.host, "Control+Shift+Tab");
  keyed.wraps = at();
  press("Select Tab 3", k1.host, "Command+3");
  keyed.third = at();
  press("Select Tab 1", k1.host, "Command+1");
  keyed.first = at();
  press("Select Tab 9", k1.host, "Command+9");
  keyed.ninth = at();
  press("Select Next Tab", main, "Command+Shift+]");
  keyed.mainInFront = at();
  // An open of a thread that has a window shows its tab: by a second open of the thread, and by a notification's press.
  keyed.shownBeforeOpen = at();
  focuses.length = 0;
  await fromMain(`${opening(thread(k3.key))}.then(() => true)`);
  keyed.openedThird = at();
  keyed.focusedByOpen = [...focuses];
  focuses.length = 0;
  await windows.showMain({ kind: "main", channel: ID, thread: k2.key });
  keyed.pressedSecond = at();
  keyed.focusedByPress = [...focuses];
  keyed.tabIds = list3;
  press("Move Tab to New Window", k1.host);
  await waitFor("the window the tab moved to", () => hostsOpen().length === 2);
  const out = hostsOpen().find((window) => window !== k1.host) as BrowserWindow;
  keyed.moved = {
    tabsLeft: ids(k1.host).length,
    tabsOut: ids(out).length,
    outInside: within(out.getBounds()),
  };
  press("Move Tab to New Window", out);
  keyed.single = { hosts: hostsOpen().length, tabs: ids(out).length };
  await clear();

  // --- A quit with a two-tab host quits: the host closes, every page goes, and nothing is attached.
  const q3 = await open(keyOf("19"));
  const q4 = await open(keyOf("20"));
  await joinTo(q3, q4);
  const tabsAtQuit = ids(q3.host);
  await attached();
  app.emit("before-quit", { preventDefault: () => {} });
  const quitPrevented = await redButton(q3.host);
  await waitFor("the window to go", () => q3.host.isDestroyed());
  await gone(...tabsAtQuit);
  const quit = {
    prevented: quitPrevented,
    tabs: tabsAtQuit.length,
    attached: await attached(),
    set: set(),
  };

  return {
    ids: {
      a: a.id,
      b: b.id,
      c: c.id,
      d: d.id,
      e: e.id,
      f: f.id,
      g: g.id,
      h: h.id,
      i: i.id,
      j: j.id,
    },
    quickIds: { q1: q1.id, q2: q2.id },
    mergeIds: { m1: m1.id, m2: m2.id, m3: m3.id },
    twoHosts,
    afterJoin,
    menuPoint,
    selectedInBackground,
    selectedWithKeys,
    seenFollows,
    unchanged,
    ending,
    pageJoin,
    afterReorder,
    layout,
    background,
    withKeys,
    unshown,
    afterRed,
    lastClosed,
    noTear,
    tear,
    tornLayout,
    alone,
    secondOpen,
    tornRed,
    unpaired,
    unpairedPanel,
    farTear,
    failed,
    quickLook,
    quickLookMoved,
    fitted,
    fromZoomed,
    cutToScreen,
    beside,
    zoomedKept,
    unpairedTorn,
    mergeAround,
    mergeRestored,
    merge,
    mergedFromMain,
    keyed,
    quit,
  };
}
