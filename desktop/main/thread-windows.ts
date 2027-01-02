import {
  type BaseWindow,
  type BrowserWindow,
  type Rectangle,
  screen,
  type WebContents,
} from "electron";
import { placeKey } from "../../app/composer-rules.ts";
import {
  type Content,
  type DetachedThread,
  type Held,
  type PlaceRef,
  WINDOWS,
} from "../../app/host-interface.ts";
import type { Router } from "../../app/main/router.ts";
import type { Windows } from "./handlers.ts";
import type { OpenPages } from "./open-pages.ts";
import type { TabAction } from "./os/app-menu.ts";
import { inTileOrder, threadBounds, tileFor } from "./os/thread-place.ts";
import { cascadeFrom, centredOver, heightIn } from "./os/window-place.ts";
import { createTabGroups, UNTITLED } from "./tab-groups.ts";
import {
  createThreadView,
  createWindow,
  displayOf,
  type LastPlace,
  lastPlace,
  logNotLoaded,
  onScreen,
  placeWindow,
  raise,
} from "./window.ts";
import { keptTabs, type SavedHost } from "./windows-file.ts";

/** What the main process follows of the thread windows. */
export interface ThreadWatch {
  /** A thread's window ended, by any means: what was typed in it is the draft's of its place, which the other pages do not have. */
  threadEnded(place: PlaceRef): void;
  /** The window or the thread's tab `id` is closing, has ended by any means, or leaves its host for another: told twice for a close that goes through. */
  ended(id: number): void;
  /** The set of detached threads changed: how many thread windows (hosts) are open, for the menu's `Arrange Thread Windows`. */
  threads?(count: number): void;
}

/** The threads' windows, as the window manager asks for them and passes them on. The calls of the tabs are said in `Windows`. */
export interface ThreadWindows
  extends Pick<
    Windows,
    "attach" | "report" | "selectTab" | "closeTab" | "reorderTab" | "tearTab" | "joinTab"
  > {
  /**
   * A thread's window: opened again for a thread that has one, it is raised, and its page pulls what it was asked with. Else a host and a
   * view of the thread, placed as the thread window used last (#571).
   */
  open(
    content: Extract<Content, { kind: "thread" }>,
    held: Held | undefined,
    from: number | undefined,
  ): Promise<BrowserWindow>;
  /** The window of a thread that has a live tab, raised on it; none otherwise. */
  raise(thread: DetachedThread): BrowserWindow | undefined;
  /** The window a new one is placed by: the thread's window that asked for it (`from`, #115), else the main one. */
  anchorOf(from?: number): BrowserWindow | undefined;
  /**
   * The close the page `id` asks, true when it is a tab or a thread still in the set: it ends, attaching nothing, as for a deleted
   * thread. A thread's page ends its own tab: its window is the host, which a close would take with every other tab.
   */
  closePage(id: number): boolean;
  /** The owner closes the main window: the thread windows, open or waiting, are kept for the quit and the question, then end, attaching none. */
  mainClosing(): void;
  /** The pairing has ended, or a switch has left the person: the list the main window's close kept is dropped, and what waits. */
  dropClosed(): void;
  /** How many thread windows are open. */
  count(): number;
  /** The threads that have their own window, in the order detached. */
  detached(): DetachedThread[];
  /**
   * The thread windows a quit keeps, in the order opened, each with its normal bounds, its tabs in order and the index of the one shown:
   * those open now, or those the owner's close of the main window closed (`closed`), and those `restore` holds.
   */
  snapshot(): SavedHost[];
  /** The thread windows the owner's last close of the main window closed, until a thread window opens or `forget`; none else. */
  closed(): SavedHost[];
  /** Drops the list `closed` gave, unless a later close of the main window has kept another. */
  forget(hosts: SavedHost[]): void;
  /**
   * Opens the thread windows saved at a quit: each at its saved bounds, kept on the screens there now (`threadBounds`), else as a new
   * thread window opens; its tabs in order and the saved one shown. A thread open already or listed before is left out, and a window left
   * with none is not opened. Nothing once a quit is asked. It resolves once each window it opened is loaded and, where windows show,
   * on screen, or gone. With the main window in full screen it makes none and resolves at once: they open when the main window leaves
   * full screen, the thread it then shows staying in front, and `snapshot` and `mainClosing` keep them until then.
   */
  restore(hosts: SavedHost[]): Promise<void>;
  /**
   * `Arrange Thread Windows` (#571): the open thread windows that are not minimised, in full screen or zoomed, and on the screen of the
   * window in front, are tiled on that screen's work area. The set is read at the press; nothing happens when the tiles do not fit.
   */
  arrange(front: BaseWindow | undefined): void;
  /**
   * The Window menu's keys for the tabs of the window in front (#571, D6). Nothing for a window that is no thread's, but `merge-all`: with
   * the main window in front it gathers into the thread window the owner used last.
   */
  tabs(action: TabAction, front: BaseWindow | undefined): void;
  /** The contents the Edit menu and the keyboard reach in `window`: the page of the tab shown in a thread's window, else none. */
  shownContents(window: BrowserWindow): WebContents | undefined;
}

/**
 * The threads' windows, with the set of detached threads, those with a window of their own (#115), told to the main window at each
 * change. A thread's window is a host of the kind `thread-frame` holding the thread's page as a view, which `tab-groups.ts` follows and
 * ends (#571). A thread leaves the set as its page ends, and the thread goes back to the main window by `attach` or by a close of the
 * window while the main window is open, never by the page's own close, a destroy or a quit. The owner's close of the main window closes
 * every thread window, attaching none, and keeps their list for the quit's save (`snapshot`) and for the question of the main window
 * made again (`closed`).
 */
export function createThreadWindows(options: {
  hidden: boolean;
  router: Router;
  pages: OpenPages;
  watch?: ThreadWatch | undefined;
  /** The main window while it is kept. */
  main(): BrowserWindow | undefined;
  /** Whether a thread's page ends with the pairing. */
  ofPairing: boolean;
  /** A new thread window's size. */
  size(): { width: number; height: number };
  /** Shows the thread beside in the main window. */
  toMain(thread: DetachedThread): void;
  /** The thread the main window's page last said it draws, or none. */
  mainShows(): DetachedThread | undefined;
  quitting(): boolean;
}): ThreadWindows {
  const { hidden, router, pages, watch, main, ofPairing, size, toMain, mainShows, quitting } =
    options;
  // The detached set, by the id of the thread's page (its view's `webContents.id`) in the order detached. A thread is known by
  // `placeKey`; the host of its page is `pages`' to say.
  const threads = new Map<number, DetachedThread>();
  // The thread windows, the newest last: the next one opens beside it.
  const newest = new Set<BrowserWindow>();
  // The thread page the owner focused last, by id, and the normal bounds of the last window closed, kept while the app runs (#571, D3).
  let focused: number | undefined;
  let remembered: Rectangle | undefined;
  /** Where each host last stood neither zoomed, in full screen nor in the Dock: kept where the app puts it, and heard after that. */
  const placed = new WeakMap<BrowserWindow, LastPlace>();
  /** The place a host goes back to from a zoom, a full screen or the Dock. */
  const placeOf = (window: BrowserWindow) =>
    (window.isNormal() ? undefined : placed.get(window)?.get()) ?? window.getNormalBounds();
  // The thread windows the owner's close of the main window closed, kept for the quit's save and the question of the main window made
  // again, while no thread window opens that changes them and the pairing holds.
  let closedWith: SavedHost[] | undefined;
  /** Saved windows that wait for the main window to leave full screen: one shown while it is there goes full screen itself. */
  let waiting: SavedHost[] = [];
  /** The main windows whose leave is listened for. One closed in full screen never leaves it, and the next one is listened to anew. */
  const awaited = new WeakSet<BrowserWindow>();
  /** How often every thread window has been ended at once: by the main window's close, a switch away or the end of the pairing. */
  let endings = 0;

  /** The host of a thread of the set. Each has one to say: a thread is released before its page is over. */
  const windowOf = (id: number) => pages.windowOf(id) as BrowserWindow;

  const anchorOf = (from?: number) =>
    (from !== undefined && threads.has(from) ? windowOf(from) : undefined) ?? main();

  /**
   * The normal bounds of the thread window the owner focused last, else of the newest in the set; a window that is closing has none.
   * `placeOf`, not `getBounds`: a zoomed or full-screen window's are its screen's.
   */
  const referenceBounds = () => {
    const last = focused === undefined ? undefined : windowOf(focused);
    const reference =
      last !== undefined && !last.isDestroyed()
        ? last
        : [...threads.keys()].map(windowOf).findLast((window) => !window.isDestroyed());
    return reference === undefined ? undefined : placeOf(reference);
  };

  /**
   * A thread's window takes the screen and size of the thread window used last, or of the one closed last, except that one used last
   * that fills its screen gives its screen alone and such a one closed last gives nothing (`threadBounds`). With none to follow it is
   * placed by `anchor`, as any window (`placeWindow`).
   */
  const placeOnScreen = (window: BrowserWindow, anchor: BrowserWindow | undefined) => {
    // A thread's window follows the one the owner placed last (#571); with none to follow it is placed as any other. A reference that
    // fills its screen gives its screen alone: the window opens there at the default size, placed as the old path places it.
    const displays = screen.getAllDisplays();
    const areas = displays.map((display) => display.workArea);
    const follow = threadBounds({ reference: referenceBounds(), remembered, areas });
    if (follow?.bounds !== undefined) {
      window.setBounds(follow.bounds);
      return;
    }
    const on = follow !== undefined ? displays[areas.indexOf(follow.screen)] : displayOf(anchor);
    placeWindow(window, "thread", on, [...newest].at(-1));
  };

  // Once for each thread: the page of one that was attached and opened again may still be ending beside the new one.
  const detached = () => [
    ...new Map([...threads.values()].map((held) => [placeKey(held), held])).values(),
  ];
  /** The windows that hold the set, in the order they were opened. */
  const hostsOf = () => [...new Set([...threads.keys()].map(windowOf))];
  /** The id of the page of the thread with this key, unless that page is ending: a second open then makes a window of its own. */
  const liveThread = (key: string) =>
    [...threads].find(
      ([id, held]) => placeKey(held) === key && groups.hostOf(id) !== undefined,
    )?.[0];
  /** The main window and the menu hear the set. */
  const tellDetached = () => {
    router.deliver("threads:detached", detached());
    watch?.threads?.(hostsOf().length);
  };

  /**
   * The thread `id` leaves the set, if it is in it, and no later ask finds it. Its thread, or undefined when it was out already, so that nothing
   * attaches twice. It touches no window and no view: `endTab` ends them.
   */
  const release = (id: number): DetachedThread | undefined => {
    const held = threads.get(id);
    if (held === undefined) return undefined;
    const host = windowOf(id);
    threads.delete(id);
    if (focused === id) focused = undefined;
    if (groups.tabsOf(host).length === 0) newest.delete(host);
    tellDetached();
    return held;
  };

  /**
   * The main window shows the thread beside, unless the app is quitting. Its thread has left the set and the main window has been told
   * so, or the open would come back to the window that is going.
   */
  const toColumn = (thread: DetachedThread) => {
    if (!quitting()) toMain(thread);
  };

  /**
   * What the app keeps for a thread's page, let go when its contents are gone, however its tab ended. The thread goes back to the main
   * window when `attach`.
   */
  const over = (id: number, attach: boolean) => {
    const held = release(id);
    if (held !== undefined) {
      if (attach) toColumn(held);
      // Once the page is gone, no `set` of it is still to come.
      watch?.threadEnded({ channel: held.channel, thread: held.thread, panel: false });
    }
    pages.over(id);
  };

  /** The thread `id` joins the set. */
  const follow = (id: number, { channel, thread }: DetachedThread) => {
    threads.set(id, { channel, thread });
    tellDetached();
  };

  /** The main window while it is there: open or minimised. */
  const mainThere = () => {
    const window = main();
    return window === undefined || window.isDestroyed() ? undefined : window;
  };
  /** Whether a close the owner asks of a tab sends its thread back to the main window: the main window is open or minimised. */
  const canAttach = () => mainThere() !== undefined;

  /** What a thread's host needs beside any other window: the ends, the focus and the last place of its window. */
  const hookHost = (window: BrowserWindow) => {
    // The red button and Command-W, which attach with the main window open or minimised. A `destroy` sends no `close`, and the page's
    // own close has left the set before this hears it.
    window.on("close", (event) => {
      const prevented = groups.closing(window, canAttach(), quitting());
      if (prevented) event.preventDefault();
      else remembered = placeOf(window);
    });
    // The reference of the next one (#571). A window being closed is focused again by macOS after its tab left the set: it is not kept.
    window.on("focus", () => {
      const shown = groups.shownOf(window);
      if (shown !== undefined && threads.has(shown)) focused = shown;
    });
    // `resized` comes once a change of size has ended, and `resize` is not heard: the frames of a zoom's animation say the window is
    // normal. `moved` is `move` on macOS, so it may be a frame that a later event corrects. On the way out of full screen the first
    // `resized` says normal too, of a window still at its zoomed size: nothing is kept until it has left.
    let filling = false;
    window.on("enter-full-screen", () => {
      filling = true;
    });
    window.on("leave-full-screen", () => {
      filling = false;
    });
    placed.set(
      window,
      lastPlace(window, ["moved", "resized"], () => !filling && window.isNormal()),
    );
  };

  /** A tab moved to another host: the pages and the menu hold the new one. */
  const moved = (id: number, to: BrowserWindow, from: BrowserWindow) => {
    pages.moved(id, to);
    if (groups.tabsOf(from).length === 0) newest.delete(from);
    watch?.threads?.(hostsOf().length);
  };

  /** A host window of `size`, titled as a thread is before its page reports one, with its close and focus hooks. Its place is the caller's. */
  const makeHost = (size: { width: number; height: number }) => {
    closedWith = undefined;
    const made = createWindow({ kind: "thread-frame", size, hidden, router });
    made.window.setTitle(UNTITLED);
    hookHost(made.window);
    return made;
  };

  /** Waits for the pages of `window`: one whose pages do not load is destroyed, which ends its tabs without attaching. */
  const loadedOrGone = async (window: BrowserWindow, loads: Promise<void>[]) => {
    try {
      await Promise.all(loads);
    } catch (error) {
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
  };
  const logNoThreadWindow = logNotLoaded("a thread window");

  /**
   * A window shows when it is ready, which may be after its pages have loaded, and takes the front then: its own listener of
   * `ready-to-show` (`window.ts`) was added first. Not `show`, which macOS tells by occlusion and a covered window never has.
   */
  const onScreenOrGone = (window: BrowserWindow): Promise<void> | undefined =>
    hidden || window.isDestroyed() || window.isVisible()
      ? undefined
      : new Promise((resolve) => {
          window.once("ready-to-show", () => resolve());
          window.once("closed", () => resolve());
        });

  /**
   * A new host for a tab that leaves `from`, the size of `from`: where the tab was released, kept whole on that screen (centred on the
   * point, the height cut to the screen's), or, with no point, beside `from` as the next window of its kind opens. It holds no tab yet.
   * `from` may be zoomed or full screen: its normal bounds are followed, as `referenceBounds` follows them.
   */
  const openHost = (from: BrowserWindow, at?: { x: number; y: number }): BrowserWindow => {
    const bounds = placeOf(from);
    const { window, loaded } = makeHost({ width: bounds.width, height: bounds.height });
    const [wide = 0, high = 0] = window.getSize();
    const area = (
      at === undefined ? screen.getDisplayMatching(bounds) : screen.getDisplayNearestPoint(at)
    ).workArea;
    // Opened taller than its screen, its foot would be out of reach.
    const cut = heightIn(area, high, WINDOWS.thread.least.height);
    if (at !== undefined)
      window.setBounds(centredOver({ ...at, width: 0, height: 0 }, [wide, cut], area));
    else {
      if (cut !== high) window.setSize(wide, cut);
      const { x, y } = cascadeFrom(bounds, [wide, cut], area);
      window.setPosition(x, y);
    }
    // A call of the app that changes the size sends neither `moved` nor `resized`.
    placed.get(window)?.keep();
    newest.add(window);
    loadedOrGone(window, [loaded]).catch(logNoThreadWindow);
    return window;
  };

  const groups = createTabGroups({
    router,
    ended: (id) => watch?.ended(id),
    // The same call: the preview of a tab that leaves goes, and the Quick Look panel on the window that holds it.
    leaving: (id) => watch?.ended(id),
    over,
    openHost,
    moved,
    canAttach,
  });

  /**
   * A new host for a thread: at `bounds`, else as high as the main window and placed by `placeOnScreen`, which follows the thread window
   * used last (#571) or the window of `from`. Kept as the newest of its kind once placed.
   */
  const newHost = (from: number | undefined, bounds?: Rectangle) => {
    const made = makeHost(bounds ?? size());
    const { window } = made;
    if (bounds !== undefined) window.setBounds(bounds);
    else {
      // It keeps the window on its screen.
      const beside = mainThere();
      if (beside !== undefined) window.setSize(window.getSize()[0] ?? 0, beside.getSize()[1] ?? 0);
      placeOnScreen(window, anchorOf(from));
    }
    placed.get(window)?.keep();
    newest.add(window);
    return made;
  };

  /**
   * A view of the thread `content` as the tab at `index` of `window`, in the set and the stores before its page loads, so that a second
   * ask while it loads raises this window and the page may pull at once. The stores of the thread are keyed by its view's id, the host's
   * own page being the strip. Its id and its load.
   */
  const addTab = (
    window: BrowserWindow,
    content: Extract<Content, { kind: "thread" }>,
    index: number,
    held?: Held,
  ) => {
    const made = createThreadView({ hidden, router, content });
    const id = made.view.webContents.id;
    groups.addAt(window, made.view, index);
    pages.add(id, window, ofPairing);
    follow(id, content);
    pages.keep(id, content, held);
    return { id, loaded: made.loaded };
  };

  /** A thread's window raised, its tab the one shown, and keeping the keys the window gives it. */
  const raiseThread = (window: BrowserWindow, id: number) => {
    groups.show(id);
    raise(window, hidden);
    groups.contentsOf(window)?.focus();
  };

  const raiseLive = (thread: DetachedThread) => {
    const id = liveThread(placeKey(thread));
    const own = id === undefined ? undefined : groups.hostOf(id);
    if (id === undefined || own === undefined) return undefined;
    raiseThread(own, id);
    return own;
  };

  const open = async (
    content: Extract<Content, { kind: "thread" }>,
    held: Held | undefined,
    from: number | undefined,
  ): Promise<BrowserWindow> => {
    // Opened by hand, it waits no longer: closing its window does not bring it back.
    waiting = unopened(waiting, new Set([placeKey(content)]));
    const again = liveThread(placeKey(content));
    const have = again === undefined ? undefined : groups.hostOf(again);
    if (again !== undefined && have !== undefined) {
      // Opened again with the message it is asked at: the page holds the old, so it is told to pull the new.
      pages.keep(again, content, held);
      router.deliverTo(again, "window:content-changed", undefined);
      raiseThread(have, again);
      return have;
    }
    // Placed before its thread joins the set, which `placeOnScreen` follows.
    const { window, loaded } = newHost(from);
    const tab = addTab(window, content, 0, held);
    await loadedOrGone(window, [loaded, tab.loaded]);
    return window;
  };

  const arrange = (front: BaseWindow | undefined) => {
    if (front === undefined || front.isDestroyed()) return;
    const on = screen.getDisplayMatching(front.getBounds());
    const set = hostsOf().filter(
      (window) =>
        onScreen(window) &&
        !window.isFullScreen() &&
        !window.isMaximized() &&
        screen.getDisplayMatching(window.getBounds()).id === on.id,
    );
    const tiles = tileFor(set.length, on.workArea);
    if (tiles === undefined) return;
    // By where each is now, so that windows already placed keep their tiles.
    const at = new Map(set.map((window) => [window, window.getBounds()]));
    const ordered = inTileOrder(set, (window) => at.get(window) as Rectangle);
    for (const [i, window] of ordered.entries()) {
      window.setBounds(tiles[i] as Rectangle);
      placed.get(window)?.keep();
    }
  };

  /**
   * `Merge All Thread Windows`: every tab goes to the window in front when it is a thread's, else to the thread window the owner used
   * last, else to the first; one that is minimised is passed over for another, and a target that is minimised all the same is restored,
   * so that the tabs are not left out of sight. Each tab keeps its page; the windows left with none are destroyed.
   */
  const merge = (front: BrowserWindow | undefined) => {
    const last = focused === undefined ? undefined : windowOf(focused);
    const candidates = [front, last, ...hostsOf()].filter(
      (window): window is BrowserWindow =>
        window !== undefined && !window.isDestroyed() && groups.tabsOf(window).length > 0,
    );
    const into = candidates.find((window) => !window.isMinimized()) ?? candidates[0];
    if (into === undefined) return;
    if (into.isMinimized()) into.restore();
    groups.mergeAll(into);
  };

  // `placeOf`, as `referenceBounds` reads: a zoomed or full-screen window's own are its screen's.
  const openHosts = (): SavedHost[] =>
    hostsOf().flatMap((window) => {
      // A tab with no thread in the set is not saved.
      const held = (window.isDestroyed() ? [] : groups.tabsOf(window)).flatMap((id) => {
        const one = threads.get(id);
        return one === undefined ? [] : [{ id, channel: one.channel, thread: one.thread }];
      });
      if (held.length === 0) return [];
      const shown = Math.max(
        0,
        held.findIndex(({ id }) => id === groups.shownOf(window)),
      );
      const tabs = held.map(({ channel, thread }) => ({ channel, thread }));
      return [{ bounds: placeOf(window), shown, tabs }];
    });
  /** `hosts` without the threads open, in `taken` or met earlier in them. */
  const unopened = (hosts: SavedHost[], taken = new Set<string>()): SavedHost[] =>
    keptTabs(hosts, (thread) => {
      const key = placeKey(thread);
      if (taken.has(key) || liveThread(key) !== undefined) return false;
      taken.add(key);
      return true;
    });
  /** `hosts` and what waits beside them: what a quit, a switch or a close of the main window keeps. */
  const withWaiting = (hosts: SavedHost[]) => [
    ...hosts,
    ...unopened(waiting, new Set(hosts.flatMap(({ tabs }) => tabs.map(placeKey)))),
  ];
  // A thread window opened since the main window's close has cleared the list: none is open while it is kept.
  const snapshot = () => withWaiting(closedWith ?? openHosts());
  const closed = () => closedWith ?? [];
  const forget = (hosts: SavedHost[]) => {
    if (closedWith === hosts) closedWith = undefined;
  };

  const build = async (hosts: SavedHost[]) => {
    if (quitting()) return;
    const up: Promise<void>[] = [];
    const areas = screen.getAllDisplays().map((display) => display.workArea);
    // One view a thread.
    for (const saved of unopened(hosts)) {
      const { window, loaded } = newHost(
        undefined,
        threadBounds({ remembered: saved.bounds, areas })?.bounds,
      );
      const tabs = saved.tabs.map((thread, at) =>
        addTab(window, { kind: "thread", ...thread }, at),
      );
      const shown = tabs[saved.shown]?.id;
      if (shown !== undefined) groups.show(shown);
      up.push(
        loadedOrGone(window, [loaded, ...tabs.map((tab) => tab.loaded)])
          .then(() => onScreenOrGone(window))
          .catch(logNoThreadWindow),
      );
    }
    await Promise.all(up);
  };

  /**
   * Opens what waited, as `main` has left full screen. The thread the main window shows stays in front: its window if it was among
   * them, else the main window.
   */
  const openWaiting = async (main: BrowserWindow) => {
    const held = waiting;
    waiting = [];
    if (held.length === 0) return;
    // Read before any window is made: the page lets a thread go once it hears that the thread has a window.
    const looked = mainShows();
    const before = endings;
    await build(held);
    // Ended since: what was to come in front is gone, and the main window may be going.
    if (quitting() || endings !== before) return;
    if (looked === undefined || raiseLive(looked) === undefined) raise(main, hidden);
  };

  const restore = async (hosts: SavedHost[]) => {
    const main = mainThere();
    if (quitting() || !main?.isFullScreen()) return build(hosts);
    waiting.push(...hosts);
    if (awaited.has(main)) return;
    awaited.add(main);
    main.once("leave-full-screen", () => {
      awaited.delete(main);
      openWaiting(main).catch(logNoThreadWindow);
    });
  };

  return {
    open,
    raise: raiseLive,
    anchorOf,
    closePage(id) {
      // A tab that is ending is in the set a moment longer, and no longer a tab: it is not closed again.
      if (groups.hostOf(id) === undefined && !threads.has(id)) return false;
      groups.endTab(id, false);
      return true;
    },
    mainClosing() {
      // A close with no thread window open, as of a main window made again whose question is still up, keeps the list it waits on.
      const open = withWaiting(openHosts());
      if (open.length > 0) closedWith = open;
      waiting = [];
      endings += 1;
      pages.end([...threads.keys()]);
    },
    dropClosed() {
      // A re-pairing, maybe to another workspace, never offers these ids.
      closedWith = undefined;
      waiting = [];
      endings += 1;
    },
    count: () => hostsOf().length,
    detached,
    snapshot,
    closed,
    forget,
    restore,
    arrange,
    tabs(action, front) {
      const window = front as BrowserWindow | undefined;
      if (action === "next") groups.step(window, 1);
      else if (action === "previous") groups.step(window, -1);
      else if (action === "move-out") groups.moveOut(window);
      else if (action === "merge-all") merge(window);
      else groups.nth(window, action.nth);
    },
    attach: (id) => groups.endTab(id, true),
    report: groups.report,
    selectTab: groups.select,
    closeTab: groups.close,
    reorderTab: groups.reorder,
    tearTab: groups.tear,
    joinTab: groups.join,
    shownContents: groups.contentsOf,
  };
}
