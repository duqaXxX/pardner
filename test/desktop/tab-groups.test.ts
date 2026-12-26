/**
 * The hosts of the thread windows and the ends of their tabs (`desktop/main/tab-groups.ts`, #571), over fakes of the window and the view:
 * the order in which a tab ends, that it ends once, and what the host's own events do. The real window and view are
 * `window/thread-host.window.ts`.
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { BrowserWindow, WebContentsView } from "electron";
import type { TabList } from "../../app/host-interface.ts";
import { createTabGroups, markedTitle, STRIP } from "../../desktop/main/tab-groups.ts";

/** A page's contents: its events, and what is asked of it. */
class Contents extends EventEmitter {
  destroyed = false;
  id: number;
  log: string[];
  constructor(id: number, log: string[]) {
    super();
    this.id = id;
    this.log = log;
  }
  isDestroyed = () => this.destroyed;
  focus = () => void this.log.push(`focus ${this.id}`);
  close = () => {
    this.log.push(`close contents ${this.id}`);
    // Electron's `destroyed` comes after `close()` returns.
    setImmediate(() => {
      this.destroyed = true;
      this.emit("destroyed");
    });
  };
}

function view(id: number, log: string[]) {
  const webContents = new Contents(id, log);
  return {
    webContents,
    bounds: undefined as unknown,
    visible: true,
    setBounds(bounds: unknown) {
      this.bounds = bounds;
    },
    setVisible(on: boolean) {
      this.visible = on;
    },
  };
}

// A host's own page, the strip, has an id of its own: 1001, 1002, ...
let strips = 1000;

function window(log: string[], strip = new Contents(++strips, log)) {
  const self = Object.assign(new EventEmitter(), {
    destroyed: false,
    key: false,
    size: [640, 900] as [number, number],
    bounds: { x: 100, y: 100, width: 640, height: 900 },
    title: "",
    webContents: strip,
    isDestroyed: () => self.destroyed,
    isFocused: () => self.key,
    getBounds: () => self.bounds,
    getContentSize: () => self.size,
    setTitle: (title: string) => {
      self.title = title;
    },
    contentView: {
      addChildView: (child: { webContents: Contents }) =>
        void log.push(`add ${child.webContents.id}`),
      removeChildView: (child: { webContents: Contents }) => {
        if (self.destroyed) throw new Error("Object has been destroyed");
        log.push(`remove ${child.webContents.id}`);
      },
    },
    close: () => {
      log.push("close host");
      self.emit("close", { preventDefault: () => {} });
      self.destroy();
    },
    destroy: () => {
      if (self.destroyed) return;
      self.destroyed = true;
      self.emit("closed");
    },
  });
  return self;
}

/** An event a page was sent: the id of its page, the event, the payload. */
type Told = [id: number, event: string, payload: unknown];

/** A tab groups on a log of what the app and the pages were asked, with `over`, `ended`, `leaving`, `moved` and the new hosts recorded in it. */
function rig(options: { attach?: boolean } = {}) {
  const log: string[] = [];
  const told: Told[] = [];
  const opened: { from: unknown; at: unknown; window: ReturnType<typeof window> }[] = [];
  const groups = createTabGroups({
    router: { deliverTo: (id, event, payload) => void told.push([id, event, payload]) },
    ended: (id) => void log.push(`ended ${id}`),
    over: (id, attach) => void log.push(`over ${id} ${attach}`),
    leaving: (id) => void log.push(`leaving ${id}`),
    openHost: (from, at) => {
      const made = window(log);
      opened.push({ from, at, window: made });
      return made as unknown as BrowserWindow;
    },
    moved: (id, to, from) =>
      void log.push(
        `moved ${id} ${(to as unknown as { webContents: Contents }).webContents.id} ${(from as unknown as { webContents: Contents }).webContents.id}`,
      ),
    canAttach: () => options.attach ?? true,
  });
  const host = window(log);
  const asWindow = (of: unknown) => of as BrowserWindow;
  const joined = (id: number, into: ReturnType<typeof window> = host) => {
    const made = view(id, log);
    if (groups.tabsOf(asWindow(into)).length === 0)
      groups.addAt(asWindow(into), made as unknown as WebContentsView, 0);
    else {
      // A tab joins another window's by the one move: it was a window of its own first.
      const own = window(log);
      groups.addAt(asWindow(own), made as unknown as WebContentsView, 0);
      groups.moveTab(id, asWindow(into), groups.tabsOf(asWindow(into)).length);
    }
    return made;
  };
  /** The payloads of one event told to one page, in order. */
  const to = (id: number, event: string) =>
    told.filter(([page, name]) => page === id && name === event).map(([, , payload]) => payload);
  const seen = {
    splice: (): [number, boolean][] =>
      told
        .splice(0)
        .filter(([, event]) => event === "window:seen")
        .map(([id, , payload]) => [id, payload as boolean]),
  };
  return { log, told, to, seen, groups, host, tab: joined, opened, asWindow, view };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

test("a tab ends in order: its preview, its place in the list, its view, its contents, then the window; `over` once the contents are gone", async () => {
  const { log, groups, host, tab } = rig();
  tab(10);
  log.length = 0;
  groups.endTab(10, true);
  assert.deepEqual(log, ["ended 10", "remove 10", "close contents 10", "close host"]);
  assert.deepEqual(groups.tabsOf(host as unknown as BrowserWindow), []);
  assert.equal(groups.hostOf(10), undefined, "an id that is ending is no tab");
  await settled();
  assert.deepEqual(log.slice(4), ["over 10 true"]);
});

test("a tab's end is idempotent: the second call does nothing, the first one's attach stands", async () => {
  const { log, groups, tab } = rig();
  tab(10);
  groups.endTab(10, true);
  const after = [...log];
  groups.endTab(10, false);
  assert.deepEqual(log, after);
  await settled();
  assert.deepEqual(log.slice(after.length), ["over 10 true"]);
  groups.endTab(10, false);
  assert.equal(log.filter((line) => line.startsWith("over")).length, 1);
});

test("the end of a tab whose host is destroyed removes no view, and still closes the preview and the contents", async () => {
  const { log, groups, host, tab } = rig();
  tab(10);
  host.destroyed = true;
  log.length = 0;
  groups.endTab(10, false);
  assert.deepEqual(log, ["ended 10", "close contents 10"]);
  await settled();
  assert.deepEqual(log.slice(2), ["over 10 false"]);
});

test("a host that closes ends the tabs it still holds, which attaches none, and never closes the host again", async () => {
  const { log, groups, host, tab } = rig();
  tab(10);
  tab(11);
  log.length = 0;
  host.destroy();
  assert.deepEqual(log, ["ended 10", "close contents 10", "ended 11", "close contents 11"]);
  await settled();
  assert.deepEqual(log.slice(4).sort(), ["over 10 false", "over 11 false"]);
  assert.deepEqual(groups.tabsOf(host as unknown as BrowserWindow), []);
});

test("the host's close ends the shown tab with the attach it is asked with, and goes through when it is the last one", async () => {
  const { log, groups, host, tab } = rig();
  tab(10);
  log.length = 0;
  const prevented = groups.closing(host as unknown as BrowserWindow, true, false);
  assert.equal(prevented, false);
  // The close that goes through closes the host itself: it is not closed again from here.
  assert.deepEqual(log, ["ended 10", "remove 10", "close contents 10"]);
  await settled();
  assert.deepEqual(log.slice(3), ["over 10 true"]);
});

test("the host's close with another tab left is prevented, and ends the shown tab alone, unless the app is quitting", async () => {
  const { log, groups, host, tab } = rig();
  const window = host as unknown as BrowserWindow;
  tab(10);
  tab(11);
  assert.equal(groups.shownOf(window), 11, "the tab added is the one shown");
  assert.equal(groups.closing(window, true, false), true, "prevented: the host stays");
  assert.deepEqual(groups.tabsOf(window), [10]);
  assert.equal(groups.shownOf(window), 10, "the other tab is shown");
  tab(12);
  log.length = 0;
  assert.equal(groups.closing(window, false, true), false, "a quit is not prevented");
  assert.deepEqual(groups.tabsOf(window), [10]);
  // The host that then closes ends the tabs it still holds, and none attaches.
  host.destroy();
  await settled();
  assert.deepEqual(log.filter((line) => line.startsWith("over")).sort(), [
    "over 10 false",
    "over 11 true",
    "over 12 false",
  ]);
});

test("a close with no tab left, as a host closed after its last tab ended, is not prevented and ends nothing", () => {
  const { groups, host, tab } = rig();
  tab(10);
  groups.endTab(10, false);
  assert.equal(groups.closing(host as unknown as BrowserWindow, true, false), false);
});

test("contents that end by themselves end their tab: the window closes and the app lets go of what it keeps", async () => {
  const { log, groups, host, tab } = rig();
  const made = tab(10);
  log.length = 0;
  made.webContents.destroyed = true;
  made.webContents.emit("destroyed");
  assert.deepEqual(log, ["ended 10", "remove 10", "close host", "over 10 false"]);
  assert.equal(groups.hostOf(10), undefined);
  assert.equal((host as unknown as { destroyed: boolean }).destroyed, true);
});

test("a view whose process is gone ends its tab, which attaches nothing", async () => {
  const { log, tab } = rig();
  const made = tab(10);
  log.length = 0;
  made.webContents.emit("render-process-gone");
  await settled();
  assert.deepEqual(log, [
    "ended 10",
    "remove 10",
    "close contents 10",
    "close host",
    "over 10 false",
  ]);
});

test("a strip whose process is gone destroys its window, and the tabs end with it", async () => {
  const { log, host, tab } = rig();
  tab(10);
  log.length = 0;
  host.webContents.emit("render-process-gone");
  assert.equal(host.destroyed, true);
  assert.deepEqual(log.slice(0, 2), ["ended 10", "close contents 10"]);
  await settled();
  assert.deepEqual(log.slice(2), ["over 10 false"]);
});

test("the strip's own title never replaces the window's", () => {
  const { host, tab } = rig();
  tab(10);
  let prevented = false;
  host.emit("page-title-updated", {
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
});

test("the window's title is the shown tab's title, led by a dot when it is marked, and a report for no tab is ignored", () => {
  const { groups, host, tab } = rig();
  tab(10);
  groups.report(10, { title: "go · #one" });
  assert.equal(host.title, "go · #one");
  groups.report(10, { title: "go · #one", mark: "unread" });
  assert.equal(host.title, "● go · #one");
  groups.report(99, { title: "no tab", mark: "unread" });
  assert.equal(host.title, "● go · #one");
  assert.equal(markedTitle("a", true), "● a");
  assert.equal(markedTitle("a", false), "a");
  assert.equal(markedTitle("", true), "● ");
});

test("a tab's work and status reach the strip's list, and mark the window's title with nothing", () => {
  const { groups, told, a } = pair();
  groups.select(a.webContents.id, 10);
  const listed = () =>
    told
      .filter(([id, event]) => id === a.webContents.id && event === "tabs:changed")
      .map(([, , list]) => (list as TabList).tabs[0])
      .at(-1);
  groups.report(10, { title: "go", work: "running", status: "verify" });
  assert.deepEqual(listed(), { id: 10, title: "go", work: "running", status: "verify" });
  assert.equal(a.title, "go");
  groups.report(10, { title: "go", mark: "waiting", status: "done" });
  assert.deepEqual(listed(), { id: 10, title: "go", mark: "waiting", status: "done" });
  assert.equal(a.title, "● go");
  // A report says all of the tab: what it leaves out is gone.
  groups.report(10, { title: "go", work: "still" });
  assert.deepEqual(listed(), { id: 10, title: "go", work: "still" });
  assert.equal(a.title, "go");
});

test("a tab's report does not set the window's title while another tab is shown, and the title follows the tab shown once its tab ends", () => {
  const { groups, host, tab } = rig();
  tab(10);
  tab(11);
  groups.report(10, { title: "first" });
  assert.equal(host.title, "Thread", "the tab shown is the other one, which has not reported");
  groups.report(11, { title: "second", mark: "unread" });
  assert.equal(host.title, "● second");
  groups.endTab(11, false);
  assert.equal(host.title, "first");
});

test("a page is seen only while its tab is shown, its window not minimised, and the window focused, told at each change and each load", () => {
  const { seen, host, tab } = rig();
  const made = tab(10);
  const told = () => seen.splice().map(([, on]) => on);
  assert.deepEqual(told(), [], "nothing is told before the page has loaded");
  made.webContents.emit("did-finish-load");
  assert.deepEqual(told(), [false], "not seen until the window is focused");
  host.emit("focus");
  assert.deepEqual(told(), [true]);
  host.emit("minimize");
  assert.deepEqual(told(), [false]);
  host.emit("restore");
  assert.deepEqual(told(), [true], "focused still");
  host.emit("blur");
  assert.deepEqual(told(), [false]);
  made.webContents.emit("did-finish-load");
  assert.deepEqual(told(), [false]);
  host.emit("focus");
  made.webContents.emit("did-finish-load");
  assert.deepEqual(told(), [true, true]);
});

test("the shown tab takes the keys back when the window is focused, and a layout takes none", () => {
  const { log, host, tab } = rig();
  tab(10);
  log.length = 0;
  host.key = true;
  host.emit("focus");
  assert.deepEqual(log, ["focus 10"]);
  host.emit("blur");
  host.emit("resize");
  host.emit("enter-full-screen");
  host.emit("leave-full-screen");
  assert.deepEqual(log, ["focus 10"]);
});

// `focus()` of a view makes its window the key window: taken on a focus heard late, several windows pass the keys round without end.
test("a focus heard after the window has lost the keys takes none", () => {
  const { log, host, tab } = rig();
  tab(10);
  log.length = 0;
  host.key = false;
  host.emit("focus");
  assert.deepEqual(log, []);
});

// A click in the strip makes the strip the first responder (macOS): whatever the request changed, the shown tab takes the keys back.
test("a request of the strip from the focused window leaves the keys with the shown tab, whether it changed the tab shown or not", () => {
  const { log, groups, host, tab } = rig();
  tab(10);
  tab(11);
  tab(12);
  host.key = true;
  const strip = host.webContents.id;
  const focusAfter = (act: () => void) => {
    log.length = 0;
    act();
    return log.filter((line) => line.startsWith("focus"));
  };
  assert.deepEqual(
    focusAfter(() => groups.select(strip, 10)),
    ["focus 10"],
    "a click on another tab",
  );
  assert.deepEqual(
    focusAfter(() => groups.select(strip, 10)),
    ["focus 10"],
    "a click on the tab shown",
  );
  assert.deepEqual(
    focusAfter(() => groups.reorder(strip, 10, 2)),
    ["focus 10"],
    "a drag inside the strip",
  );
  assert.deepEqual(
    focusAfter(() => groups.close(strip, 12)),
    ["focus 10"],
    "the x of a tab that is not shown",
  );
  assert.deepEqual(
    focusAfter(() => groups.close(strip, 10)),
    ["focus 11"],
    "the x of the tab shown: the one after it takes the keys once",
  );
  assert.deepEqual(
    focusAfter(() => groups.select(strip, 99)),
    [],
    "a request for a tab this window does not hold",
  );
  host.key = false;
  assert.deepEqual(
    focusAfter(() => groups.select(strip, 11)),
    [],
    "a window that is not the key window takes none",
  );
});

test("the menu's keys and a layout keep their focus: only the tab changed takes the keys, and a layout none", () => {
  const { log, groups, host, tab } = rig();
  tab(10);
  tab(11);
  host.key = true;
  log.length = 0;
  groups.nth(host as unknown as BrowserWindow, 1);
  assert.deepEqual(
    log.filter((line) => line.startsWith("focus")),
    ["focus 10"],
    "Command-1 shows the first tab",
  );
  log.length = 0;
  groups.nth(host as unknown as BrowserWindow, 1);
  groups.reorder(host.webContents.id + 1, 10, 0);
  assert.equal(
    log.length,
    0,
    "the tab shown again, and a request of a page that is no strip, move nothing",
  );
  groups.step(host as unknown as BrowserWindow, 1);
  assert.deepEqual(
    log.filter((line) => line.startsWith("focus")),
    ["focus 11"],
    "Control-Tab",
  );
});

test("a host with one tab is covered by its view, and with two or more the strip's 46 points are left on top and only the shown view is visible", () => {
  const { host, tab } = rig();
  const first = tab(10);
  assert.deepEqual(first.bounds, { x: 0, y: 0, width: 640, height: 900 });
  assert.equal(first.visible, true);
  const second = tab(11);
  assert.equal(first.visible, false);
  assert.equal(second.visible, true);
  assert.deepEqual(second.bounds, { x: 0, y: STRIP, width: 640, height: 900 - STRIP });
  host.size = [800, 500];
  host.emit("resize");
  assert.deepEqual(second.bounds, { x: 0, y: STRIP, width: 800, height: 500 - STRIP });
  assert.deepEqual(first.bounds, { x: 0, y: STRIP, width: 800, height: 500 - STRIP });
});

test("the shown contents are the Edit menu's target, none for a window that is no host", () => {
  const { groups, host, tab } = rig();
  const made = tab(10);
  assert.equal(groups.contentsOf(host as unknown as BrowserWindow), made.webContents);
  assert.equal(groups.contentsOf({} as BrowserWindow), undefined);
});

/** Two hosts, `a` with the tabs 10 and 11 and `b` with 20 and 21 (the last of each shown), and the events cleared. */
function pair() {
  const r = rig();
  const a = r.host;
  const b = window(r.log);
  const views = new Map<number, ReturnType<typeof view>>();
  for (const id of [10, 11]) views.set(id, r.tab(id, a));
  for (const id of [20, 21]) views.set(id, r.tab(id, b));
  r.log.length = 0;
  r.told.length = 0;
  return { ...r, a, b, A: r.asWindow(a), B: r.asWindow(b), views };
}

test("addAt puts a view at its index of a host, shown only when the host held none, and tells the host's pages the new list", async () => {
  const { groups, host, view, asWindow, to, log } = rig();
  const at = (id: number, index: number) => {
    const made = view(id, log);
    groups.addAt(asWindow(host), made as unknown as WebContentsView, index);
    return made;
  };
  const first = at(10, 0);
  assert.equal(groups.shownOf(asWindow(host)), 10);
  const third = at(12, 1);
  at(11, 1);
  at(13, 99);
  assert.deepEqual(
    groups.tabsOf(asWindow(host)),
    [10, 11, 12, 13],
    "an index past the end is the end",
  );
  assert.equal(groups.shownOf(asWindow(host)), 10, "the shown tab stays");
  assert.equal(first.visible, true);
  assert.equal(third.visible, false);
  assert.deepEqual(third.bounds, { x: 0, y: STRIP, width: 640, height: 900 - STRIP });
  assert.deepEqual(to(12, "window:tabbed").at(-1), true);
  assert.deepEqual(
    (to(host.webContents.id, "tabs:changed").at(-1) as { tabs: { id: number }[] }).tabs.map(
      ({ id }) => id,
    ),
    [10, 11, 12, 13],
  );
  groups.show(12);
  assert.equal(groups.shownOf(asWindow(host)), 12);
  // A tab added so ends as any other: its contents' end lets go of it.
  third.webContents.close();
  await settled();
  assert.deepEqual(groups.tabsOf(asWindow(host)), [10, 11, 13]);
  assert.ok(log.includes("over 12 false"));
});

test("a tab moved to another host keeps its page and its id, is shown there, and the app is told with both lists up to date", () => {
  const { log, groups, A, B, a, b } = pair();
  groups.moveTab(11, B, 1);
  assert.deepEqual(groups.tabsOf(A), [10]);
  assert.deepEqual(groups.tabsOf(B), [20, 11, 21]);
  assert.equal(groups.shownOf(B), 11);
  assert.equal(groups.shownOf(A), 10, "the tab shown in the old host is the one that was left");
  assert.equal(groups.hostOf(11), B);
  assert.ok(log.includes(`moved 11 ${b.webContents.id} ${a.webContents.id}`));
  assert.equal(
    log.some(
      (line) =>
        line.startsWith("ended") || line.startsWith("close contents") || line.startsWith("over"),
    ),
    false,
    "nothing ends",
  );
});

test("a tab moved out of the host that showed it leaves the next one shown, and the keys go to it when the host has them", () => {
  const { log, groups, a, A, B } = pair();
  groups.moveTab(11, B, 0);
  assert.equal(groups.shownOf(A), 10);
  assert.equal(
    log.includes("focus 10"),
    false,
    "a host in the background keeps the keys where they are",
  );
  a.key = true;
  groups.moveTab(10, B, 0);
  // The host the owner types in is emptied: it goes. The target is not the key window, so no view is focused.
  assert.equal(a.destroyed, true);
  assert.equal(log.includes("focus 10"), false);
});

test("a host a move empties is destroyed after its list is empty, and ends no tab", () => {
  const { log, groups, a, B } = pair();
  groups.moveTab(10, B, 0);
  const closedWith: number[][] = [];
  a.once("closed", () => closedWith.push(groups.tabsOf(a as unknown as BrowserWindow)));
  groups.moveTab(11, B, 0);
  assert.equal(a.destroyed, true);
  assert.deepEqual(closedWith, [[]], "its list was empty when it closed");
  assert.deepEqual(groups.tabsOf(B), [11, 10, 20, 21]);
  assert.equal(
    log.some((line) => line.startsWith("ended") || line.startsWith("over")),
    false,
  );
});

test("a move of nothing, of a tab to its own host, to a destroyed window or of a tab that is ending changes nothing", () => {
  const { log, groups, A, B, b } = pair();
  groups.moveTab(99, B, 0);
  groups.moveTab(10, A, 0);
  b.destroy();
  log.length = 0;
  groups.moveTab(10, B, 0);
  assert.deepEqual(groups.tabsOf(A), [10, 11]);
  groups.endTab(11, false);
  groups.moveTab(11, A, 0);
  assert.equal(groups.hostOf(11), undefined);
  assert.equal(
    log.some((line) => line.startsWith("moved")),
    false,
  );
});

test("a tab is told whether it is seen and whether it is tabbed by the host it is in now", () => {
  const { groups, to, told, B, a, b } = pair();
  groups.moveTab(11, B, 1);
  assert.deepEqual(to(11, "window:tabbed"), [true]);
  assert.deepEqual(to(10, "window:tabbed"), [false], "the host left with one tab");
  b.emit("focus");
  assert.equal(to(11, "window:seen").at(-1), true, "the new host's focus reaches it");
  told.length = 0;
  a.emit("focus");
  assert.deepEqual(to(11, "window:seen"), [], "it is not in the old host any more");
  assert.deepEqual(to(10, "window:seen"), [true]);
});

test("a page that loads after its tab moved is told by the host it is in now", () => {
  const { groups, told, views, A, b } = pair();
  b.emit("focus");
  groups.moveTab(21, A, 0);
  told.length = 0;
  views.get(21)?.webContents.emit("did-finish-load");
  // A is not focused and holds three tabs: B's focus is not 21's.
  assert.deepEqual(told, [
    [21, "window:seen", false],
    [21, "window:tabbed", true],
    [21, "window:view", 21],
  ]);
});

test("a page is told its own view's id at its load and never again: a view keeps its page and its id when its tab moves", () => {
  const { groups, to, views, B } = pair();
  views.get(11)?.webContents.emit("did-finish-load");
  assert.deepEqual(to(11, "window:view"), [11]);
  groups.moveTab(11, B, 1);
  assert.deepEqual(to(11, "window:view"), [11], "nothing again after the move");
});

test("a tab's window:seen follows the tab shown: the one selected is seen once the host is focused, the one left is not", () => {
  const { groups, to, a, A } = pair();
  a.emit("focus");
  assert.deepEqual([to(10, "window:seen").at(-1), to(11, "window:seen").at(-1)], [false, true]);
  groups.select(a.webContents.id, 10);
  assert.equal(groups.shownOf(A), 10);
  assert.deepEqual([to(10, "window:seen").at(-1), to(11, "window:seen").at(-1)], [true, false]);
});

test("the strip of a host hears the tab list: ids, titles, marks and the one shown, and no other strip does", () => {
  const { groups, told, a, b } = pair();
  groups.report(10, { title: "first", mark: "unread" });
  const heard = (strip: number) =>
    told
      .filter(([id, event]) => id === strip && event === "tabs:changed")
      .map(([, , list]) => list);
  assert.deepEqual(heard(b.webContents.id), []);
  assert.deepEqual(heard(a.webContents.id).at(-1), {
    tabs: [
      { id: 10, title: "first", mark: "unread" },
      { id: 11, title: "Thread" },
    ],
    shown: 11,
  });
  groups.select(a.webContents.id, 10);
  assert.equal((heard(a.webContents.id).at(-1) as { shown: number }).shown, 10);
  groups.endTab(10, false);
  assert.deepEqual((heard(a.webContents.id).at(-1) as { tabs: unknown[] }).tabs.length, 1);
});

test("a strip that loads again is told its list again", () => {
  const { told, a } = pair();
  a.webContents.emit("did-finish-load");
  assert.equal(
    told.filter(([id, event]) => id === a.webContents.id && event === "tabs:changed").length,
    1,
  );
});

test("a tab selected by its own strip is shown, and the keys go to it only when the host has them", () => {
  const { log, groups, a, A } = pair();
  groups.select(a.webContents.id, 10);
  assert.equal(groups.shownOf(A), 10);
  assert.equal(
    log.includes("focus 10"),
    false,
    "the host is in the background: nothing takes the keys",
  );
  a.key = true;
  groups.select(a.webContents.id, 11);
  assert.deepEqual(
    log.filter((line) => line.startsWith("focus")),
    ["focus 11"],
  );
});

test("a select of a tab of another host, of a tab that is ending or gone, or from a page that is no strip of a host does nothing", () => {
  const { groups, a, b, A, B } = pair();
  groups.select(a.webContents.id, 20);
  groups.select(b.webContents.id, 10);
  groups.select(a.webContents.id, 99);
  groups.select(12345, 10);
  assert.deepEqual([groups.shownOf(A), groups.shownOf(B)], [11, 21]);
  groups.endTab(10, false);
  groups.select(a.webContents.id, 10);
  assert.equal(groups.shownOf(A), 11);
});

test("a close from the strip ends the tab and attaches its thread when the main window is there, and the last tab closes the host", async () => {
  for (const attach of [true, false]) {
    const { log, groups, host, tab, asWindow } = rig({ attach });
    tab(10);
    tab(11);
    groups.close(host.webContents.id, 11);
    assert.deepEqual(groups.tabsOf(asWindow(host)), [10]);
    await settled();
    assert.ok(log.includes(`over 11 ${attach}`), String(attach));
    groups.close(host.webContents.id, 10);
    assert.equal(host.destroyed, true, "the last tab closes the host");
  }
});

test("a close of a tab of another host, a stale one, or one named by a thread's page that is not its host's does nothing", async () => {
  const { log, groups, a, b, A, B } = pair();
  groups.close(a.webContents.id, 20);
  groups.close(a.webContents.id, 99);
  groups.close(b.webContents.id, 10);
  await settled();
  assert.deepEqual(
    [groups.tabsOf(A), groups.tabsOf(B)],
    [
      [10, 11],
      [20, 21],
    ],
  );
  assert.equal(
    log.some((line) => line.startsWith("ended")),
    false,
  );
});

test("a reorder moves a tab inside its own host; an index out of range, a tab of another host or a stale one does nothing", () => {
  const { groups, a, b, A, B } = pair();
  groups.reorder(a.webContents.id, 11, 0);
  assert.deepEqual(groups.tabsOf(A), [11, 10]);
  assert.equal(groups.shownOf(A), 11, "the tab shown stays");
  for (const [from, id, index] of [
    [a, 11, 2],
    [a, 11, 99],
    [a, 11, -1],
    [a, 11, 0.5],
    [a, 20, 0],
    [b, 10, 0],
    [a, 99, 0],
  ] as const) {
    groups.reorder(from.webContents.id, id, index);
    assert.deepEqual(groups.tabsOf(A), [11, 10], `${id} to ${index}`);
    assert.deepEqual(groups.tabsOf(B), [20, 21], `${id} to ${index}`);
  }
});

test("a tear makes a host at the point, of the size of the old one, and moves the tab to it", () => {
  const { groups, opened, told, a, A } = pair();
  groups.tear(a.webContents.id, 10, 2000, 50);
  assert.equal(opened.length, 1);
  assert.deepEqual([opened[0]?.from, opened[0]?.at], [a, { x: 2000, y: 50 }]);
  const made = opened[0]?.window as unknown as BrowserWindow;
  assert.deepEqual(groups.tabsOf(made), [10]);
  assert.equal(groups.shownOf(made), 10);
  assert.deepEqual(groups.tabsOf(A), [11]);
  assert.deepEqual(
    told.filter(([id, event]) => id === 10 && event === "window:tabbed").map(([, , on]) => on),
    [false],
  );
});

test("a tear of a host's only tab, of a point inside the host's own bounds, of a tab of another host or of a stale one does nothing", () => {
  const { groups, opened, a, b, A, B } = pair();
  groups.endTab(10, false);
  groups.tear(a.webContents.id, 11, 5000, 5000);
  const { left, top } = { left: a.bounds.x, top: a.bounds.y };
  groups.tear(b.webContents.id, 20, left + 10, top + 10);
  groups.tear(
    b.webContents.id,
    20,
    b.bounds.x + b.bounds.width - 1,
    b.bounds.y + b.bounds.height - 1,
  );
  groups.tear(b.webContents.id, 11, 5000, 5000);
  groups.tear(b.webContents.id, 99, 5000, 5000);
  assert.equal(opened.length, 0);
  assert.deepEqual([groups.tabsOf(A), groups.tabsOf(B)], [[11], [20, 21]]);
  // The edge: the first point past the bounds is a tear.
  groups.tear(b.webContents.id, 20, b.bounds.x + b.bounds.width, b.bounds.y + 10);
  assert.equal(opened.length, 1);
});

test("a join moves a tab of another host to the end of the sender's host and shows it; a tab of the sender's own host or a stale one does nothing", () => {
  const { groups, a, A, B } = pair();
  groups.join(a.webContents.id, 20);
  assert.deepEqual(groups.tabsOf(A), [10, 11, 20]);
  assert.equal(groups.shownOf(A), 20);
  assert.deepEqual(groups.tabsOf(B), [21]);
  groups.join(a.webContents.id, 10);
  groups.join(a.webContents.id, 99);
  assert.deepEqual(groups.tabsOf(A), [10, 11, 20]);
  // A thread's page names its own host as the target: the view 21 is a tab of `b`.
  groups.join(21, 10);
  assert.deepEqual(groups.tabsOf(B), [21, 10]);
  assert.deepEqual(groups.tabsOf(A), [11, 20]);
  // From a page that is no strip and no tab.
  groups.join(777, 11);
  assert.deepEqual(groups.tabsOf(A), [11, 20]);
});

/** What a drag of a tab that ends with the tab where it was leaves: the keys of the key window go back to its shown tab, not to the strip a press made the target. */
test("a drag released inside its own window, or cancelled with Escape, gives the keys back to the shown tab of the key window alone", () => {
  const { groups, log, a, b } = pair();
  const inside = () => groups.tear(a.webContents.id, 10, a.bounds.x + 50, a.bounds.y + 400);
  const focused = () => log.filter((line) => line.startsWith("focus"));
  a.key = true;
  inside();
  assert.deepEqual(focused(), ["focus 11"]);
  assert.deepEqual(groups.tabsOf(a as unknown as BrowserWindow), [10, 11], "nothing moved");
  log.length = 0;
  a.key = false;
  inside();
  assert.deepEqual(focused(), [], "a window that is not the key window takes none");
  // A tear that the host does not own is no drag of this strip: it focuses nothing.
  a.key = true;
  groups.tear(a.webContents.id, 20, a.bounds.x + 50, a.bounds.y + 400);
  groups.tear(b.webContents.id, 10, b.bounds.x + 50, b.bounds.y + 400);
  assert.deepEqual(focused(), []);
});

test("a drag released on the head of its own window gives the keys back to the shown tab", () => {
  const { groups, log, a } = pair();
  a.key = true;
  // The page that takes the drop is the strip or a thread's page of the same host; the tab is one it holds already.
  groups.join(a.webContents.id, 10);
  groups.join(11, 10);
  assert.deepEqual(
    log.filter((line) => line.startsWith("focus")),
    ["focus 11", "focus 11"],
  );
  assert.deepEqual(groups.tabsOf(a as unknown as BrowserWindow), [10, 11]);
  log.length = 0;
  a.key = false;
  groups.join(a.webContents.id, 10);
  assert.deepEqual(
    log.filter((line) => line.startsWith("focus")),
    [],
  );
});

test("a tab that is not shown, taken by another window from the key window, gives the keys of the key window back to its shown tab", () => {
  const { groups, log, a, A } = pair();
  a.key = true;
  assert.equal(groups.shownOf(A), 11);
  // The strip of b asks for the join of a's tab 10: a stays the key window.
  groups.join(20, 10);
  assert.deepEqual(groups.tabsOf(A), [11]);
  assert.deepEqual(
    log.filter((line) => line.startsWith("focus")),
    ["focus 11"],
  );
});

test("a join of a tab that is ending does nothing, and a join into a destroyed host does nothing", async () => {
  const { groups, a, A, B } = pair();
  groups.endTab(20, false);
  groups.join(a.webContents.id, 20);
  assert.deepEqual(groups.tabsOf(A), [10, 11]);
  a.destroy();
  groups.join(a.webContents.id, 21);
  assert.deepEqual(groups.tabsOf(B), [21]);
  await settled();
});

test("the next and the previous tab wrap, the nth is the nth, and none of them touches a window that is no host or has one tab", () => {
  const { groups, A } = pair();
  groups.step(A, 1);
  assert.equal(groups.shownOf(A), 10, "after the last comes the first");
  groups.step(A, -1);
  assert.equal(groups.shownOf(A), 11);
  groups.nth(A, 1);
  assert.equal(groups.shownOf(A), 10);
  groups.nth(A, 3);
  groups.nth(A, 0);
  assert.equal(groups.shownOf(A), 10);
  groups.step(undefined, 1);
  groups.step({} as BrowserWindow, 1);
  groups.endTab(10, false);
  groups.step(A, 1);
  assert.equal(groups.shownOf(A), 11);
});

test("Move Tab to New Window takes the shown tab to a host beside the old one, and does nothing for a host with one tab", () => {
  const { groups, opened, A, B } = pair();
  groups.moveOut(A);
  assert.equal(opened.length, 1);
  assert.equal(opened[0]?.at, undefined);
  assert.deepEqual(groups.tabsOf(A), [10]);
  groups.moveOut(A);
  groups.moveOut(undefined);
  assert.equal(opened.length, 1);
  assert.deepEqual(groups.tabsOf(B), [20, 21]);
});

test("Merge All gathers every tab in one host in order, keeps the tab shown, destroys the others and ends and releases nothing", async () => {
  const { log, groups, opened, a, b, A, B } = pair();
  groups.tear(a.webContents.id, 10, 5000, 5000);
  const third = opened[0]?.window as unknown as ReturnType<typeof window>;
  log.length = 0;
  groups.select(b.webContents.id, 20);
  groups.mergeAll(B);
  assert.deepEqual(groups.tabsOf(B), [20, 21, 11, 10]);
  assert.equal(groups.shownOf(B), 20, "the owner's tab stays shown");
  assert.deepEqual([a.destroyed, third.destroyed, b.destroyed], [true, true, false]);
  await settled();
  assert.equal(
    log.some(
      (line) =>
        line.startsWith("ended") || line.startsWith("over") || line.startsWith("close contents"),
    ),
    false,
  );
  assert.deepEqual(groups.tabsOf(A), []);
  groups.mergeAll({} as BrowserWindow);
  assert.deepEqual(groups.tabsOf(B), [20, 21, 11, 10]);
});

test("when the shown tab ends and a sibling is shown, the sibling takes the keys if the host has them", () => {
  const { log, groups } = pair();
  groups.endTab(11, false);
  assert.equal(log.includes("focus 10"), false, "a host in the background takes none");
  const second = pair();
  second.a.key = true;
  second.groups.endTab(11, false);
  assert.deepEqual(
    second.log.filter((line) => line.startsWith("focus")),
    ["focus 10"],
  );
});

test("a tab that ends without being the shown one does not move the keys", () => {
  const { log, groups, a } = pair();
  a.key = true;
  groups.endTab(10, false);
  assert.equal(
    log.some((line) => line.startsWith("focus")),
    false,
  );
});

test("the red button's close of a host with two tabs gives the keys to the tab left, when the host has them", () => {
  const { log, groups, a, A } = pair();
  a.key = true;
  assert.equal(groups.closing(A, true, false), true);
  assert.deepEqual(
    log.filter((line) => line.startsWith("focus")),
    ["focus 10"],
  );
});

test("the window's title follows the shown tab through a move, a join and a select", () => {
  const { groups, a, b, B } = pair();
  groups.report(10, { title: "ten" });
  groups.report(11, { title: "eleven", mark: "unread" });
  groups.report(20, { title: "twenty" });
  assert.equal(a.title, "● eleven");
  groups.moveTab(11, B, 0);
  assert.equal(a.title, "ten", "the tab left in A is shown");
  assert.equal(b.title, "● eleven", "and B shows the joined one");
  groups.select(b.webContents.id, 20);
  assert.equal(b.title, "twenty");
});

test("an open of a thread that has a window shows its tab there, and does nothing for a tab that is gone", () => {
  const { groups, A, B } = pair();
  groups.show(10);
  assert.equal(groups.shownOf(A), 10);
  groups.show(99);
  groups.endTab(20, false);
  groups.show(20);
  assert.deepEqual([groups.shownOf(A), groups.shownOf(B)], [10, 21]);
});

test("a tab's Quick Look panel is closed before the tab leaves its host, for a move, a tear and a merge alike, and for no move that does not happen", () => {
  const { log, groups, a, b, A, B, opened } = pair();
  groups.moveTab(11, B, 0);
  assert.ok(log.indexOf("leaving 11") >= 0);
  assert.ok(log.indexOf("leaving 11") < log.indexOf("remove 11"), "while the host still holds it");
  assert.ok(log.indexOf("leaving 11") < log.indexOf("add 11"));
  log.length = 0;
  groups.moveTab(99, B, 0);
  groups.moveTab(11, B, 0);
  groups.moveTab(10, A, 0);
  assert.equal(log.length, 0, "a tab that is no tab, or is in its host already, leaves nothing");
  groups.tear(b.webContents.id, 20, 5000, 5000);
  assert.deepEqual(
    log.filter((line) => line.startsWith("leaving")),
    ["leaving 20"],
  );
  assert.equal(opened.length, 1);
  log.length = 0;
  groups.mergeAll(A);
  assert.deepEqual(log.filter((line) => line.startsWith("leaving")).sort(), [
    "leaving 11",
    "leaving 20",
    "leaving 21",
  ]);
  assert.equal(a.destroyed, false);
});

test("a tab that has not reported a title gives its window the untitled one, with no dot, and never another tab's", () => {
  const { groups, a, A, B } = pair();
  groups.report(10, { title: "ten", mark: "unread" });
  groups.report(11, { title: "eleven" });
  groups.select(a.webContents.id, 10);
  assert.equal(a.title, "● ten");
  // A tab that has not reported joins and is shown: the title and the dot of the tab left are not its own.
  groups.moveTab(20, A, 0);
  assert.equal(groups.shownOf(A), 20);
  assert.equal(a.title, "Thread");
  groups.report(20, { title: "twenty", mark: "unread" });
  assert.equal(a.title, "● twenty");
  groups.moveTab(20, B, 0);
  assert.equal(a.title, "● ten", "the tab left in A is shown, with its own title and dot");
  groups.endTab(10, false);
  assert.equal(a.title, "eleven");
});

test("a join into a host that holds no tab, whose last one has just ended and which is closing, attaches nothing to it", () => {
  const { groups, a, b, A, B } = pair();
  // The window closes later than its last tab ends: it is still there, with no tab.
  a.close = () => {};
  groups.endTab(10, false);
  groups.endTab(11, false);
  assert.deepEqual(groups.tabsOf(A), []);
  groups.join(a.webContents.id, 20);
  assert.deepEqual(groups.tabsOf(A), []);
  assert.deepEqual(groups.tabsOf(B), [20, 21]);
  assert.equal(groups.hostOf(20), B);
  assert.equal(b.destroyed, false);
});
