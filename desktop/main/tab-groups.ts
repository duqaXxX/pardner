import type { BrowserWindow, WebContents, WebContentsView } from "electron";
import type { TabList, TabReport } from "../../app/host-interface.ts";
import type { Router } from "../../app/main/router.ts";

/** `title` led by the dot the Window menu and Mission Control show, when `marked`. */
export const markedTitle = (title: string, marked: boolean): string =>
  marked ? `● ${title}` : title;

/** The height of the strip of tabs a host with two or more tabs shows on top, in points (#571, design 3). */
export const STRIP = 46;

/** What a tab shows in its strip, and its window in its title bar, before its page has reported a title. */
export const UNTITLED = "Thread";

/** One tab of a host: a thread's view, with what its page reports of it. */
interface Tab {
  /** The view's `webContents.id`, which every store of the thread is keyed by. */
  id: number;
  view: WebContentsView;
  /** The view's contents, kept: a view that has lost its contents answers none. */
  contents: WebContents;
  /** None until the page has reported. */
  reported: TabReport | undefined;
}

/** A host window and the tabs it holds, in order, with the part of the owner's state that tells a tab is seen (#571, D8). */
interface Host {
  window: BrowserWindow;
  /** The id of the strip's page, the host window's own: where a request of the strip comes from. */
  strip: number;
  tabs: Tab[];
  /** The id of the tab shown. */
  shown: number | undefined;
  focused: boolean;
  minimised: boolean;
}

export interface TabGroupsOptions {
  /** Tells a view whether it is seen and whether it is tabbed, and a host's strip its tabs. */
  router: Pick<Router, "deliverTo">;
  /** The first thing a tab's end does, even when its host is gone: the tab's Quick Look panel and preview files go. */
  ended(id: number): void;
  /**
   * A tab is about to leave its host for another: its Quick Look panel and preview file go first. The panel stays on the window that opened
   * it, and a close asked through the new host would find nothing (Electron's `PreviewFile` and `CloseFilePreview`).
   */
  leaving(id: number): void;
  /** The tab's contents are gone, and `attach` is what its end was asked with: the app lets go of what it keeps for the thread. */
  over(id: number, attach: boolean): void;
  /**
   * A new host window for a tab of `from` that leaves it, with the size of `from`: placed at the screen point `at` and kept on that
   * screen, or beside `from` when there is none. It holds no tab yet.
   */
  openHost(from: BrowserWindow, at?: { x: number; y: number }): BrowserWindow;
  /** The tab `id` has moved from the host `from` to `to`, and the list of each is up to date: the app keeps its host for the thread. */
  moved(id: number, to: BrowserWindow, from: BrowserWindow): void;
  /** Whether a close the owner asked of a tab sends its thread back to the main window: the main window is there. */
  canAttach(): boolean;
}

export interface TabGroups {
  /**
   * Adds the view `view` to `window` as its tab at `index` (the end past it), shown only when the host held none, and makes the window a
   * host (which follows what it does). The page of the view is loading or has loaded.
   */
  addAt(window: BrowserWindow, view: WebContentsView, index: number): void;
  /** The host that holds the tab `id`; none once the tab has ended. */
  hostOf(id: number): BrowserWindow | undefined;
  /** The ids of the tabs of `window`, in order. */
  tabsOf(window: BrowserWindow): number[];
  /** The id of the tab shown in `window`. */
  shownOf(window: BrowserWindow): number | undefined;
  /** The contents of the tab shown in `window`: where the Edit menu and the keyboard go. */
  contentsOf(window: BrowserWindow): WebContents | undefined;
  /** What a tab's page reports of it, all of it each time; nothing for an id that is no tab. */
  report(id: number, reported: TabReport): void;
  /**
   * The host's `close`: the shown tab ends (`attach`, see `endTab`), unless it is the last one, and the host stays when it holds
   * another tab and the app is not `quitting`. True when the close is to be prevented.
   */
  closing(window: BrowserWindow, attach: boolean, quitting: boolean): boolean;
  /**
   * The one end of a tab, in this order: its preview goes (`ended`); it leaves its host's list, another tab is shown and the host is laid out;
   * its view is removed and its contents closed; the host closes when it holds no other tab. Once the contents are gone `over` is told, with
   * `attach`. Called twice for an id, the second does nothing.
   */
  endTab(id: number, attach: boolean): void;
  /**
   * The one move of a tab to another host, which a join, a tear and a merge are: the tab `id` goes to `index` of `to` (a window that is no
   * host yet becomes one), shown there unless `show` is false. Its page, its view and its id are kept. A host it leaves empty is destroyed,
   * once its list is up to date. A tab that is no live tab, or is in `to` already, does nothing.
   */
  moveTab(id: number, to: BrowserWindow, index: number, show?: boolean): void;
  /**
   * What a page asks of the tabs (#571). `from` is the id of the page that sent it: the strip of a host, or a thread's view. Each does nothing
   * unless `id` is a live tab of the host `from` belongs to (the tab of another host for `join`), and `index` and the point are in range.
   */
  select(from: number, id: number): void;
  /** The tab ends and its thread goes back to the main window, as for the red button. */
  close(from: number, id: number): void;
  reorder(from: number, id: number, index: number): void;
  /** A host that holds one tab ignores it, and so does a point inside the host's own bounds (a drag cancelled, or dropped on the host). */
  tear(from: number, id: number, x: number, y: number): void;
  /** The tab `id` of another host goes to the end of the sender's: not into a host that holds no tab, which is closing. */
  join(from: number, id: number): void;
  /** The tab `id` is the one shown in its host (an open of a thread that has a window): nothing for an id that is no live tab. */
  show(id: number): void;
  /** The menu's keys: the next or the previous tab of `window`, the nth one (from 1), the shown one in a window of its own, all of them in `window`. */
  step(window: BrowserWindow | undefined, by: 1 | -1): void;
  nth(window: BrowserWindow | undefined, n: number): void;
  moveOut(window: BrowserWindow | undefined): void;
  mergeAll(window: BrowserWindow): void;
}

/**
 * The hosts of the thread windows and the tabs they hold (#571, point 6). A host is a `BrowserWindow` whose own page is the strip, and each
 * tab is a `WebContentsView` over it. A view is closed by the app, not by Electron: Electron does not destroy the contents of a window's
 * views when the window goes (`docs/api/base-window.md`, "Resource management").
 */
export function createTabGroups(options: TabGroupsOptions): TabGroups {
  const { router, ended, over, leaving, openHost, moved, canAttach } = options;
  const hosts = new Map<BrowserWindow, Host>();
  // The hosts by the id of their strip's page, which a request of the strip names itself by.
  const strips = new Map<number, Host>();
  // The tabs that have not ended, by id.
  const tabs = new Map<number, { host: Host; tab: Tab }>();
  // What a tab's end was asked with, until its contents are gone.
  const ending = new Map<number, boolean>();

  const alive = (host: Host) => !host.window.isDestroyed();
  const shownTab = (host: Host) => host.tabs.find((tab) => tab.id === host.shown);
  /** The host a page's request comes from: its own strip's, or the host of the thread's view. */
  const senderHost = (from: number) => strips.get(from) ?? tabs.get(from)?.host;

  /**
   * Bounds and visibility of every view; it never focuses: `webContents.focus()` makes the host the key window on macOS, so a layout of a
   * host in the background would take the focus from the window the owner types in, and read its thread. With two or more tabs the strip
   * is over the top of the host.
   */
  const layout = (host: Host) => {
    if (!alive(host)) return;
    const [width = 0, height = 0] = host.window.getContentSize();
    const tabbed = host.tabs.length > 1;
    const top = tabbed ? Math.min(STRIP, height) : 0;
    for (const { id, view } of host.tabs) {
      view.setBounds({ x: 0, y: top, width, height: height - top });
      view.setVisible(id === host.shown);
    }
  };

  const seenIn = (host: Host, tab: Tab) => tab.id === host.shown && !host.minimised && host.focused;
  const tellSeen = (host: Host, only?: Tab) => {
    for (const tab of only === undefined ? host.tabs : [only])
      router.deliverTo(tab.id, "window:seen", seenIn(host, tab));
  };
  const tellTabbed = (host: Host, only?: Tab) => {
    for (const tab of only === undefined ? host.tabs : [only])
      router.deliverTo(tab.id, "window:tabbed", host.tabs.length > 1);
  };
  /** The strip of the host, and no other, hears its tabs. */
  const tellTabs = (host: Host) => {
    const list: TabList = {
      tabs: host.tabs.map(({ id, reported }) => ({ id, title: UNTITLED, ...reported })),
      shown: host.shown ?? null,
    };
    router.deliverTo(host.strip, "tabs:changed", list);
  };
  /** The window shows the title and the mark of the tab shown: a view's own title does not reach it. */
  const retitle = (host: Host) => {
    const tab = shownTab(host);
    if (tab !== undefined && alive(host))
      host.window.setTitle(
        markedTitle(tab.reported?.title ?? UNTITLED, tab.reported?.mark !== undefined),
      );
  };
  /** Everything a change of the list or of the tab shown changes, except the keys. */
  const refresh = (host: Host) => {
    if (!alive(host)) return;
    layout(host);
    tellSeen(host);
    tellTabbed(host);
    retitle(host);
    tellTabs(host);
  };
  /**
   * The keys go to the tab shown, when its window is the one the owner types in: only then, since `focus()` of a view makes its host the
   * key window, and a host in the background would take the keys and read its thread.
   */
  const focusShown = (host: Host) => {
    const contents = alive(host) && host.window.isFocused() ? shownTab(host)?.contents : undefined;
    if (contents !== undefined && !contents.isDestroyed()) contents.focus();
  };

  /** The tab leaves the list of its host; the one after it, else the one before, is shown if it was. True when the shown tab changed. */
  const leave = (host: Host, tab: Tab): boolean => {
    const at = host.tabs.indexOf(tab);
    host.tabs.splice(at, 1);
    if (host.shown !== tab.id) return false;
    host.shown = (host.tabs[at] ?? host.tabs[at - 1])?.id;
    return true;
  };

  const end = (id: number, attach: boolean, closeHost: boolean) => {
    const found = tabs.get(id);
    if (found === undefined) return;
    const { host, tab } = found;
    tabs.delete(id);
    ending.set(id, attach);
    // While the host is still there for the Quick Look panel to find its window.
    ended(id);
    const changed = leave(host, tab);
    if (alive(host)) {
      refresh(host);
      host.window.contentView.removeChildView(tab.view);
      if (changed) focusShown(host);
    }
    // `close()` alone destroys the page with no `pagehide`, where closing its window ran it: the composer sends its last text then.
    if (!tab.contents.isDestroyed()) tab.contents.close({ waitForBeforeUnload: true });
    if (closeHost && host.tabs.length === 0 && alive(host)) host.window.close();
  };

  const select = (host: Host, id: number) => {
    if (host.shown === id) return;
    host.shown = id;
    refresh(host);
    focusShown(host);
  };

  /**
   * A request of the strip: a click on it makes the strip the first responder (macOS), so whatever the request did, the shown tab takes the
   * keys back. A request that changed the tab shown has done it already.
   */
  const fromStrip = (host: Host, act: () => void) => {
    const before = host.shown;
    act();
    if (host.shown === before) focusShown(host);
  };

  const move = (id: number, to: BrowserWindow, index: number, show: boolean) => {
    const found = tabs.get(id);
    if (found === undefined || to.isDestroyed() || found.host.window === to) return;
    const { host: from, tab } = found;
    // While the tab is still a view of the host that opened its panel.
    leaving(id);
    const into = hostFor(to);
    leave(from, tab);
    into.tabs.splice(Math.max(0, Math.min(index, into.tabs.length)), 0, tab);
    if (show || into.shown === undefined) into.shown = id;
    found.host = into;
    if (alive(from)) from.window.contentView.removeChildView(tab.view);
    to.contentView.addChildView(tab.view);
    moved(id, to, from.window);
    // The old host's list is up to date before an emptied host is destroyed: its `closed` ends the tabs it still holds.
    refresh(from);
    refresh(into);
    if (from.tabs.length === 0) {
      if (alive(from)) from.window.destroy();
    } else focusShown(from);
    if (into.shown === id) focusShown(into);
  };

  /** The host of `window`: made, with the events that follow it, the first time. */
  function hostFor(window: BrowserWindow): Host {
    const known = hosts.get(window);
    if (known !== undefined) return known;
    const strip = window.webContents.id;
    const host: Host = {
      window,
      strip,
      tabs: [],
      shown: undefined,
      focused: false,
      minimised: false,
    };
    hosts.set(window, host);
    strips.set(strip, host);
    // The strip's own title is not the window's.
    window.on("page-title-updated", (event) => event.preventDefault());
    window.on("resize", () => layout(host));
    window.on("enter-full-screen", () => layout(host));
    window.on("leave-full-screen", () => layout(host));
    window.on("focus", () => {
      host.focused = true;
      // On macOS the window hands the keys back to its own page, the strip, when it becomes the key window: the shown tab takes them
      // again, after that. This may be heard late, with another window the key window: several would pass the keys round without end.
      focusShown(host);
      tellSeen(host);
    });
    window.on("blur", () => {
      host.focused = false;
      tellSeen(host);
    });
    window.on("minimize", () => {
      host.minimised = true;
      tellSeen(host);
    });
    window.on("restore", () => {
      host.minimised = false;
      tellSeen(host);
    });
    // A strip that loads again has lost its list.
    window.webContents.on("did-finish-load", () => tellTabs(host));
    // A strip that crashed leaves a window with nothing to draw its tabs: it goes, and its tabs end with it.
    window.webContents.on("render-process-gone", () => {
      if (!window.isDestroyed()) window.destroy();
    });
    // Once the window is gone each tab it still holds ends, which attaches none: a destroy sends no `close`, and the pairing's end and a
    // crash of the strip are no choice of the owner.
    window.once("closed", () => {
      hosts.delete(window);
      strips.delete(strip);
      for (const { id } of [...host.tabs]) end(id, false, false);
    });
    return host;
  }

  /** The host `from` belongs to, and the tab `id` of it: what a request that names a tab of the sender's own window needs. */
  const ownTab = (from: number, id: number) => {
    const host = senderHost(from);
    const found = tabs.get(id);
    return found?.host === host ? host : undefined;
  };

  /** A tab leaves `host` for a window of its own, `at` a point of the screen or beside it. */
  const tearOut = (host: Host, id: number, at?: { x: number; y: number }) => {
    if (host.tabs.length < 2) return;
    move(id, openHost(host.window, at), 0, true);
  };

  return {
    addAt(window, view, index) {
      const host = hostFor(window);
      const { webContents } = view;
      const { id } = webContents;
      const tab: Tab = { id, view, contents: webContents, reported: undefined };
      host.tabs.splice(Math.max(0, Math.min(index, host.tabs.length)), 0, tab);
      host.shown ??= id;
      tabs.set(id, { host, tab });
      window.contentView.addChildView(view);

      // A page that loads again has lost what it was told. Its host is the one it is in now: a tab moves.
      webContents.on("did-finish-load", () => {
        const now = tabs.get(id)?.host;
        if (now === undefined) return;
        tellSeen(now, tab);
        tellTabbed(now, tab);
        // The view's own id: it does not change when the tab moves, so the load is the only time it is told.
        router.deliverTo(id, "window:view", id);
      });
      // A blank tab would keep the thread detached.
      webContents.on("render-process-gone", () => end(id, false, true));
      // Any end of the contents cleans up, also one that no `endTab` asked for.
      webContents.once("destroyed", () => {
        end(id, false, true);
        const attach = ending.get(id) ?? false;
        ending.delete(id);
        over(id, attach);
      });
      // The tabs it joins are tabbed now, and the strip lists one more; a first tab is told at its load.
      if (host.tabs.length > 1) refresh(host);
      else layout(host);
    },
    hostOf: (id) => tabs.get(id)?.host.window,
    tabsOf: (window) => hosts.get(window)?.tabs.map((tab) => tab.id) ?? [],
    shownOf: (window) => hosts.get(window)?.shown,
    contentsOf: (window) => {
      const host = hosts.get(window);
      return host === undefined ? undefined : shownTab(host)?.contents;
    },
    report(id, reported) {
      const found = tabs.get(id);
      if (found === undefined) return;
      found.tab.reported = reported;
      if (found.host.shown === id) retitle(found.host);
      tellTabs(found.host);
    },
    closing(window, attach, quitting) {
      const host = hosts.get(window);
      const shown = host?.shown;
      if (host === undefined || shown === undefined) return false;
      const prevent = host.tabs.length > 1 && !quitting;
      // The close that goes through closes the host itself: the host is not closed again from here.
      end(shown, attach, false);
      return prevent;
    },
    endTab: (id, attach) => end(id, attach, true),
    moveTab: (id, to, index, show = true) => move(id, to, index, show),
    show(id) {
      const host = tabs.get(id)?.host;
      if (host !== undefined) select(host, id);
    },
    select(from, id) {
      const host = ownTab(from, id);
      if (host !== undefined) fromStrip(host, () => select(host, id));
    },
    close(from, id) {
      const host = ownTab(from, id);
      if (host !== undefined) fromStrip(host, () => end(id, canAttach(), true));
    },
    reorder(from, id, index) {
      const host = ownTab(from, id);
      const tab = tabs.get(id)?.tab;
      if (host === undefined || tab === undefined) return;
      if (!Number.isInteger(index) || index < 0 || index >= host.tabs.length) return;
      host.tabs.splice(host.tabs.indexOf(tab), 1);
      host.tabs.splice(index, 0, tab);
      tellTabs(host);
      focusShown(host);
    },
    tear(from, id, x, y) {
      const host = ownTab(from, id);
      if (host === undefined) return;
      const { x: left, y: top, width, height } = host.window.getBounds();
      // A drag cancelled with Escape, or released over the host itself, changes nothing but the keys: the press on the strip took them.
      if (x >= left && x < left + width && y >= top && y < top + height) return focusShown(host);
      tearOut(host, id, { x, y });
    },
    join(from, id) {
      const into = senderHost(from);
      // A host whose last tab has ended is closing: nothing joins it.
      if (into === undefined || into.tabs.length === 0) return;
      // A tab the window already holds is no move: the drag ended where it began, and the keys go back to the shown tab.
      if (tabs.get(id)?.host === into) focusShown(into);
      else move(id, into.window, into.tabs.length, true);
    },
    step(window, by) {
      const host = window === undefined ? undefined : hosts.get(window);
      if (host === undefined || host.tabs.length < 2) return;
      const at = host.tabs.findIndex((tab) => tab.id === host.shown);
      const next = host.tabs[(at + by + host.tabs.length) % host.tabs.length];
      if (next !== undefined) select(host, next.id);
    },
    nth(window, n) {
      const host = window === undefined ? undefined : hosts.get(window);
      const tab = host?.tabs[n - 1];
      if (host !== undefined && tab !== undefined) select(host, tab.id);
    },
    moveOut(window) {
      const host = window === undefined ? undefined : hosts.get(window);
      if (host?.shown !== undefined) tearOut(host, host.shown);
    },
    mergeAll(window) {
      const into = hosts.get(window);
      if (into === undefined) return;
      for (const other of [...hosts.values()])
        if (other !== into)
          for (const { id } of [...other.tabs]) move(id, window, into.tabs.length, false);
    },
  };
}
