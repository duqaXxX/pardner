import { createHash } from "node:crypto";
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
  type Phase,
  type PlaceRef,
  WINDOWS,
  type WindowKind,
} from "../../app/host-interface.ts";
import { endsPairing } from "../../app/main/composer-drafts.ts";
import type { Router } from "../../app/main/router.ts";
import { createContentStore } from "./content-store.ts";
import type { MainTarget, Windows } from "./handlers.ts";
import type { TabAction } from "./os/app-menu.ts";
import { inTileOrder, threadBounds, tileFor } from "./os/thread-place.ts";
import { CENTRED_WITHIN, cascadeFrom, centredOver, heightIn, placeIn } from "./os/window-place.ts";
import { createTabGroups, UNTITLED } from "./tab-groups.ts";
import { createThreadView, createWindow, logNotLoaded } from "./window.ts";
import type { SavedHost } from "./windows-file.ts";

type Form = Extract<Content, { kind: "form" }>["form"];

/**
 * The kinds that have one window, which takes what it is opened again with: it is raised and told its
 * new content. The form and message windows take none (`showForm`), and the menu bar's panel is only made
 * (`panel`).
 */
const ONE: ReadonlySet<WindowKind> = new Set(["main", "settings", "menu-panel"]);

/**
 * The kinds that end with the pairing: they show a copy of their own of what was read under it, which no event takes back, or a
 * thread's messages. New issue holds the templates, the repository's name and the bot's name.
 */
const OF_PAIRING: ReadonlySet<WindowKind> = new Set([
  "file",
  "table",
  "reply",
  "form",
  "issue",
  "thread",
]);

/**
 * Whether Settings ends at `phase`: at every phase but `paired` and a `starting`, which says nothing
 * yet. A failed fault ends it too, where the other kinds stay: the window is reset there.
 */
const endsSettings = (phase: Phase): boolean => phase.is !== "paired" && phase.is !== "starting";

/** What a phase has the main window hold: the recovery key shown on it (`sheet`), or typed in it (P9 design 4.4). */
const holds = (phase: Phase): "sheet" | "entry" | undefined => {
  if (phase.is === "sheet") return "sheet";
  return phase.is === "recovering" && phase.step.is === "type-key" ? "entry" : undefined;
};

/**
 * What tells one window from another for the kinds that have one for each value they show:
 * a reply's title and output, a table's text, piece and size,
 * a file's channel, thread, bot, source and subject, a thread's channel and key (not the row it is asked at). A digest, since the main process keeps no
 * reply's or table's text (design 3.1). In JSON, which says where a string ends and keeps apart the
 * halves of a character that UTF-8 would read alike.
 */
const digestOf = (content?: Content): string | undefined => {
  let value: unknown[];
  if (content?.kind === "reply") value = [content.title, content.output];
  else if (content?.kind === "table") value = [content.text, content.piece, content.size];
  else if (content?.kind === "thread") value = [content.channel, content.thread];
  else if (content?.kind === "file") {
    const { channel, thread, bot, source, about } = content;
    const from =
      source.is === "path"
        ? [source.path]
        : [source.blob, source.name, source.size, source.type, source.at];
    value = [channel, thread, bot, source.is, from, about && [about.channel, about.thread]];
  } else return undefined;
  return createHash("sha256")
    .update(JSON.stringify([content.kind, ...value]))
    .digest("hex");
};

/** The place a New issue window writes for: its bot, and the channel, the thread and the subfolder's repository of the issue. */
const placeOfIssue = ({ channel, bot, about }: Extract<Content, { kind: "issue" }>): string =>
  JSON.stringify([channel, bot, about.channel, about.thread, about.repository]);

/** What the main process follows of the windows it makes, told when a window ends too: the composer's stub and a set-up's held message. */
export interface Watch {
  /** The window of a composer's place opened or ended: the pages that show the place are told its state again. */
  composer(place: PlaceRef): void;
  /** A thread's window ended, by any means: what was typed in it is the draft's of its place, which the other pages do not have. */
  threadEnded(place: PlaceRef): void;
  /** A set-up's window `id` ended, by any means. */
  setupClosed(id: number): void;
  /** A message window `id` ended, by any means. */
  startClosed(id: number): void;
  /** The window or the thread's tab `id` is closing, has ended by any means, or leaves its host for another: told twice for a close that goes through. */
  ended(id: number): void;
  /** Whether Settings opens, told at each phase: what the menu's items for it follow. */
  paired?(on: boolean): void;
  /** The set of detached threads changed: how many thread windows (hosts) are open, for the menu's `Arrange Thread Windows`. */
  threads?(count: number): void;
  /** A pairing is held, told at each `paired` phase, or the one held in this run has ended: the saved thread windows follow it. */
  pairing?(held: boolean): void;
  /** A main window was made and its page has loaded: at the start, and after each close of it. */
  main?(): void;
}

/**
 * The windows of the app (design 3.1), by kind: one window of a kind in `ONE`, one form window
 * whatever its form and beside it one message window (the form `start`), one New issue window, one of a reply, a table, a file or a
 * thread for each value it shows (`digestOf`), one of a composer for each place (centred over the window it is placed by).
 * The others open on that window's screen (`placeOnScreen`): the main one, or the thread's window that asked (`anchorOf`); a thread's window follows the thread window used last instead. Each is made by `createWindow`, so
 * each has the same page process, lock-down and router registration. `showMain` also answers the
 * window it raised, the main one (which the app's start needs) unless its target is a detached thread. Leaving the paired screen shows the main window when it
 * is closed or minimised.
 *
 * It keeps the set of detached threads, those with a window of their own (#115), and tells it to the main window at each change. A
 * thread's window is a host of the kind `thread-frame` holding the thread's page as a view, which `tab-groups.ts` follows and ends (#571).
 * An open of such a thread beside (`main` content with no `inChannel`) raises its window. A thread leaves the set as its page ends, and
 * the thread goes back to the main window by `attach` or by a close of the window while the main window is open, never by the page's own
 * close, a destroy or a quit. The owner's close of the main window closes every thread window, attaching none, and keeps their list for
 * the quit's save (`snapshot`) and for the question of the main window made again (`closed`).
 */
export function createWindows(options: {
  hidden: boolean;
  router: Router;
  watch?: Watch;
  /** Turns the Mac's secure keyboard entry on or off. */
  secureInput(on: boolean): void;
}): Omit<Windows, "showMain"> & {
  showMain(target?: MainTarget): Promise<BrowserWindow>;
  /** The threads that have their own window, in the order detached. */
  detached(): DetachedThread[];
  /**
   * The thread windows a quit keeps, in the order opened, each with its normal bounds, its tabs in order and the index of the one shown:
   * those open now, or those the owner's close of the main window closed (`closed`).
   */
  snapshot(): SavedHost[];
  /** The thread windows the owner's last close of the main window closed, until a thread window opens or `forget`; none else. */
  closed(): SavedHost[];
  /** Drops the list `closed` gave, unless a later close of the main window has kept another. */
  forget(hosts: SavedHost[]): void;
  /**
   * Opens the thread windows saved at a quit: each at its saved bounds, kept on the screens there now (`threadBounds`), else as a new
   * thread window opens; its tabs in order and the saved one shown. A thread open already or listed before is left out, and a window left
   * with none is not opened. Nothing once a quit is asked.
   */
  restore(hosts: SavedHost[]): void;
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
  /** Whether a composer's window of the place is open. */
  composerOpen(place: PlaceRef): boolean;
  /** Closes the place's window, if it has one. */
  closeComposer(place: PlaceRef): void;
  /** The menu bar's panel, made hidden on the first ask and kept (P10 design 4.1). */
  panel(): BrowserWindow;
  /** Whether the main window is open and not minimised. */
  mainOnScreen(): boolean;
  /** `showMain` for a caller with no one to tell of a load that fails; nothing once a quit is asked. */
  reveal(): void;
  /**
   * The link's phase changed: the end of a pairing closes Settings and the windows of `OF_PAIRING`, and none opens until the next; a
   * phase that shows or takes the recovery key protects the main window.
   */
  phase(phase: Phase): void;
  /** The app was asked to quit: the main window may be closed, whatever the phase holds, and `reveal` shows it no more. */
  quitting(): void;
} {
  const { hidden, router, watch, secureInput } = options;
  const byId = new Map<number, BrowserWindow>();
  const one = new Map<WindowKind, BrowserWindow>();
  const values = new Map<string, BrowserWindow>();
  const composers = new Map<string, BrowserWindow>();
  const ofPairing = new Map<number, BrowserWindow>();
  // The windows of a value and their kinds, the newest last: the next of a kind opens beside it.
  const cascades = new Map<BrowserWindow, WindowKind>();
  // Undefined until a pairing is held in this run: false once that one has ended.
  let paired: boolean | undefined;
  // Whether no Settings opens: until a pairing is read in this run, since the main process may be what
  // asks for it, and from a phase that ends it until the next pairing.
  let settingsOver = true;
  // Whether the paired screen shows: a `starting` says nothing of it.
  let onPaired = false;
  let quit = false;
  let holding: ReturnType<typeof holds>;
  let formWindow: { window: BrowserWindow; form: Form } | undefined;
  // The message window has a place of its own: a set-up or a channel's settings left open never holds a message back.
  let messageWindow: { window: BrowserWindow; channel: string; bot: string } | undefined;
  let issueWindow: { window: BrowserWindow; place: string } | undefined;
  // The detached set, by the id of the thread's page (its view's `webContents.id`) in the order detached, each with its host window and
  // the digest of its content, which tells a second open of the thread (`liveThread`).
  const threads = new Map<number, DetachedThread & { window: BrowserWindow; value: string }>();
  // The thread page the owner focused last, by id, and the normal bounds of the last window closed, kept while the app runs (#571, D3).
  let focused: number | undefined;
  let remembered: Rectangle | undefined;
  // The thread windows the owner's close of the main window closed, kept for the quit's save and the question of the main window made
  // again, while no thread window opens that changes them and the pairing holds.
  let closedWith: SavedHost[] | undefined;
  const contents = createContentStore();
  const helds = createContentStore<Held>();

  const raise = (window: BrowserWindow) => {
    if (window.isMinimized()) window.restore();
    if (!hidden) window.show();
    window.focus();
  };
  const sizeOf = (kind: WindowKind, content?: Content) => {
    const size = WINDOWS[kind].size;
    if (!("share" in size)) {
      // The forms of another width than the others: the name alone, the set-up and the channel's settings.
      const form = content?.kind === "form" ? content.form.is : undefined;
      const widths = {
        create: undefined,
        rename: 420,
        "edit-bot": 420,
        setup: 720,
        settings: 680,
        start: 720,
      };
      const width = form && widths[form];
      return width === undefined ? size : { ...size, width };
    }
    // A share of the main window's size.
    const main = WINDOWS.main.size as { width: number; height: number }; // a fixed size
    const open = one.get("main")?.getContentSize();
    const width = open?.[0] ?? main.width;
    const height = open?.[1] ?? main.height;
    return { width: Math.round(width * size.share), height: Math.round(height * size.share) };
  };

  /** The main window as the phase wants it; one made while the phase holds is given the same. */
  const protect = (window: BrowserWindow) => {
    window.setContentProtection(holding !== undefined);
    // No close takes the sheet away. `quitting` lets a quit through.
    window.setClosable(holding !== "sheet");
    secureInput(holding !== undefined && window.isFocused());
  };

  /** The window a new one is placed by: the thread's window that asked for it (#115), else the main one. */
  const anchorOf = (from?: number) =>
    (from === undefined ? undefined : threads.get(from)?.window) ?? one.get("main");

  /**
   * The window is placed over the centre of `anchor`; with none open, the system places it.
   * Over a thread's window, which may be narrower than a composer's, it is kept whole on that window's screen.
   */
  const centreOn = (window: BrowserWindow, anchor: BrowserWindow | undefined) => {
    if (anchor === undefined || anchor.isDestroyed()) return;
    const over = anchor.getBounds();
    const [width = 0, height = 0] = window.getSize();
    if (anchor !== one.get("main")) {
      window.setBounds(
        centredOver(over, [width, height], screen.getDisplayMatching(over).workArea),
      );
      return;
    }
    window.setPosition(
      Math.round(over.x + (over.width - width) / 2),
      Math.round(over.y + (over.height - height) / 2),
    );
  };

  /**
   * The normal bounds of the thread window the owner focused last, else of the newest in the set; a window that is closing has none.
   * `getNormalBounds`, not `getBounds`: a zoomed or full-screen window's are its screen's.
   */
  const referenceBounds = () => {
    const last = focused === undefined ? undefined : threads.get(focused);
    const reference =
      last !== undefined && !last.window.isDestroyed()
        ? last
        : [...threads.values()].findLast(({ window }) => !window.isDestroyed());
    return reference?.window.getNormalBounds();
  };

  /**
   * A window opens on the screen its `anchor` is on (`anchorOf`, P10 design 4.10): centred, New
   * issue under the top, and the next of a reply, a table or a file beside the newest one of its kind
   * on that screen. With no anchor, or a minimised one, the system places it, unless there is one
   * to stand beside. A thread's window takes the screen and size of the thread window used last, or
   * of the one closed last, except that a zoomed one used last gives its screen alone and a zoomed one closed last gives nothing (`threadBounds`).
   */
  const placeOnScreen = (
    window: BrowserWindow,
    kind: WindowKind,
    anchor: BrowserWindow | undefined,
  ) => {
    // A thread's window follows the one the owner placed last (#571); with none to follow it is placed as any other. A zoomed reference
    // gives its screen alone: the window opens there at the default size, placed as the old path places it.
    const displays = screen.getAllDisplays();
    const areas = displays.map((display) => display.workArea);
    const follow =
      kind === "thread"
        ? threadBounds({ reference: referenceBounds(), remembered, areas })
        : undefined;
    if (follow?.bounds !== undefined) {
      window.setBounds(follow.bounds);
      return;
    }
    const on =
      follow !== undefined
        ? displays[areas.indexOf(follow.screen)]
        : anchor === undefined || anchor.isDestroyed() || anchor.isMinimized()
          ? undefined
          : screen.getDisplayMatching(anchor.getBounds());
    const size = window.getSize() as [number, number];
    const spec = WINDOWS[kind];
    if (on !== undefined && "least" in spec) {
      // Opened taller than its screen, its foot would be out of reach.
      const height = heightIn(on.workArea, size[1], spec.least.height);
      if (height !== size[1]) {
        window.setSize(size[0], height);
        size[1] = height;
      }
    }
    const prior = [...cascades].findLast(([, of]) => of === kind)?.[0];
    if (prior !== undefined && !prior.isDestroyed()) {
      const bounds = prior.getBounds();
      const beside = screen.getDisplayMatching(bounds);
      if (on === undefined || on.id === beside.id) {
        const { x, y } = cascadeFrom(bounds, size, beside.workArea);
        window.setPosition(x, y);
        return;
      }
    }
    if (on === undefined) return;
    const { x, y } = placeIn(on.workArea, size, kind === "issue" ? "top" : "centred");
    window.setPosition(x, y);
  };

  // Once for each thread: the page of one that was attached and opened again may still be ending beside the new one.
  const detached = () => [
    ...new Map(
      [...threads.values()].map(({ channel, thread }) => [
        `${channel}/${thread}`,
        { channel, thread },
      ]),
    ).values(),
  ];
  /** The windows that hold the set, in the order they were opened. */
  const hostsOf = () => [...new Set([...threads.values()].map(({ window }) => window))];
  /** The id of the page of the thread with this digest, unless that page is ending: a second open then makes a window of its own. */
  const liveThread = (value: string) =>
    [...threads].find(([id, held]) => held.value === value && groups.hostOf(id) !== undefined)?.[0];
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
    threads.delete(id);
    if (focused === id) focused = undefined;
    if (groups.tabsOf(held.window).length === 0) cascades.delete(held.window);
    tellDetached();
    return held;
  };

  /**
   * The main window shows the thread beside, unless the app is quitting. Its thread has left the set and the main window has been told
   * so, or the open would come back to the window that is going.
   */
  const toColumn = ({ channel, thread }: DetachedThread) => {
    if (quit) return;
    show("main", { kind: "main", channel, thread }).catch(logNotLoaded("the main window"));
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
    contents.drop(id);
    helds.drop(id);
    byId.delete(id);
    ofPairing.delete(id);
  };

  /**
   * The windows of the ids go, and none attaches its thread: as at `close`, every preview goes while its window is still there; then each
   * window is destroyed once, which ends the other tabs a host holds.
   */
  const endAll = (windows: [number, BrowserWindow][]) => {
    for (const [id] of windows) watch?.ended(id);
    // Not `close()`, which a page's `beforeunload` may refuse, and which a host of several tabs answers by closing one.
    for (const window of new Set(windows.map(([, of]) => of)))
      if (!window.isDestroyed()) window.destroy();
  };

  /** The thread `id` joins the set, held by `window`. */
  const follow = (
    window: BrowserWindow,
    id: number,
    { channel, thread }: DetachedThread,
    value: string,
  ) => {
    threads.set(id, { channel, thread, window, value });
    tellDetached();
  };

  /** Whether a close the owner asks of a tab sends its thread back to the main window: the main window is open or minimised. */
  const canAttach = () => {
    const main = one.get("main");
    return main !== undefined && !main.isDestroyed();
  };

  /** What a thread's host needs beside any other window: the ends and the focus of its window. */
  const hookHost = (window: BrowserWindow) => {
    // The red button and Command-W, which attach with the main window open or minimised. A `destroy` sends no `close`, and the page's
    // own close has left the set before this hears it.
    window.on("close", (event) => {
      const prevented = groups.closing(window, canAttach(), quit);
      if (prevented) event.preventDefault();
      else remembered = window.getNormalBounds();
    });
    // The reference of the next one (#571). A window being closed is focused again by macOS after its tab left the set: it is not kept.
    window.on("focus", () => {
      const shown = groups.shownOf(window);
      if (shown !== undefined && threads.has(shown)) focused = shown;
    });
  };

  /** A tab moved to another host: the set, the pairing and the menu hold the new one. */
  const moved = (id: number, to: BrowserWindow, from: BrowserWindow) => {
    const held = threads.get(id);
    if (held !== undefined) held.window = to;
    byId.set(id, to);
    if (ofPairing.has(id)) ofPairing.set(id, to);
    if (groups.tabsOf(from).length === 0) cascades.delete(from);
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

  /**
   * A new host for a tab that leaves `from`, the size of `from`: where the tab was released, kept whole on that screen (centred on the
   * point, the height cut to the screen's), or, with no point, beside `from` as the next window of its kind opens. It holds no tab yet;
   * one whose page does not load is destroyed, which ends its tab without attaching. `from` may be zoomed or full screen: its normal
   * bounds are followed, as `referenceBounds` follows them.
   */
  const openHost = (from: BrowserWindow, at?: { x: number; y: number }): BrowserWindow => {
    const bounds = from.getNormalBounds();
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
    cascades.set(window, "thread");
    loaded.catch((error) => {
      if (!window.isDestroyed()) window.destroy();
      logNotLoaded("a thread window")(error);
    });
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
    const made = makeHost(bounds ?? sizeOf("thread"));
    const { window } = made;
    if (bounds !== undefined) window.setBounds(bounds);
    else {
      // It keeps the window on its screen.
      const main = one.get("main");
      if (main !== undefined && !main.isDestroyed())
        window.setSize(window.getSize()[0] ?? 0, main.getSize()[1] ?? 0);
      placeOnScreen(window, "thread", anchorOf(from));
    }
    cascades.set(window, "thread");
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
    byId.set(id, window);
    ofPairing.set(id, window);
    follow(window, id, content, digestOf(content) as string);
    if (held !== undefined) helds.keep(id, held);
    contents.keep(id, content);
    return { id, loaded: made.loaded };
  };

  /** A thread's window raised, its tab the one shown, and keeping the keys the window gives it. */
  const raiseThread = (window: BrowserWindow, id: number) => {
    groups.show(id);
    raise(window);
    groups.contentsOf(window)?.focus();
  };

  /**
   * A thread's window: opened again for a thread that has one, it is raised, and its page pulls what it was asked with. Else a host and a
   * view of the thread, placed as the thread window used last (#571).
   */
  async function showThread(
    content: Extract<Content, { kind: "thread" }>,
    held: Held | undefined,
    from: number | undefined,
  ): Promise<BrowserWindow> {
    const value = digestOf(content) as string;
    const again = liveThread(value);
    const have = again === undefined ? undefined : groups.hostOf(again);
    if (again !== undefined && have !== undefined) {
      // Opened again with the row it is asked at: the page holds the old, so it is told to pull the new.
      contents.keep(again, content);
      if (held !== undefined) helds.keep(again, held);
      router.deliverTo(again, "window:content-changed", undefined);
      raiseThread(have, again);
      return have;
    }
    // Placed before its thread joins the set, which `placeOnScreen` follows.
    const { window, loaded } = newHost(from);
    const tab = addTab(window, content, 0, held);
    try {
      await Promise.all([loaded, tab.loaded]);
    } catch (error) {
      // Its tab ends with the window: no attach, as for a destroy.
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
    return window;
  }

  async function show(
    kind: WindowKind,
    content?: Content,
    held?: Held,
    from?: number,
  ): Promise<BrowserWindow> {
    // A detached thread has no column: an open of it raises its window, but for its conversation (`inChannel`).
    if (content?.kind === "main" && content.thread !== undefined && !content.inChannel) {
      const { channel, thread } = content;
      const id = liveThread(digestOf({ kind: "thread", channel, thread }) as string);
      const own = id === undefined ? undefined : groups.hostOf(id);
      if (id !== undefined && own !== undefined) {
        raiseThread(own, id);
        return own;
      }
    }
    if (content?.kind === "thread") return showThread(content, held, from);
    const value = digestOf(content);
    const issue = content?.kind === "issue" ? placeOfIssue(content) : undefined;
    const place: PlaceRef | undefined =
      content?.kind === "composer"
        ? {
            channel: content.channel,
            ...(content.thread !== undefined && { thread: content.thread }),
            panel: content.panel,
          }
        : undefined;
    const placeId = place === undefined ? undefined : placeKey(place);
    const have =
      value !== undefined
        ? values.get(value)
        : issue !== undefined
          ? issueWindow?.place === issue
            ? issueWindow.window
            : undefined
          : placeId !== undefined
            ? composers.get(placeId)
            : one.get(kind);
    if (have !== undefined) {
      // Opened again with something new: the page holds the old, so it is told to pull the new. A file's window takes the new copy, its bytes
      // and header; its content is what made it the same window, so none is kept. Another window of a value, of an issue or of a composer's
      // place has what it was opened with.
      const again = have.webContents.id;
      const single = content !== undefined && ONE.has(kind);
      if (single) contents.keep(again, content);
      if (held !== undefined) helds.keep(again, held);
      if (single || held !== undefined)
        router.deliverTo(again, "window:content-changed", undefined);
      raise(have);
      return have;
    }
    const { window, loaded } = createWindow({
      kind,
      size: sizeOf(kind, content),
      hidden,
      router,
      content,
    });
    // Kept before the load, so that a second ask while this loads raises this window, and the page may pull at once.
    const id = window.webContents.id;
    byId.set(id, window);
    if (OF_PAIRING.has(kind)) ofPairing.set(id, window);
    if (ONE.has(kind)) one.set(kind, window);
    // Before it is kept as the newest of its kind. The composer's and the main window have places of their own, the panel the item's.
    if (kind !== "main" && kind !== "menu-panel" && kind !== "composer")
      placeOnScreen(window, kind, anchorOf(from));
    if (value !== undefined) {
      values.set(value, window);
      cascades.set(window, kind);
    }
    if (issue !== undefined) issueWindow = { window, place: issue };
    if (held !== undefined) helds.keep(id, held);
    if (content?.kind === "form") {
      const { form } = content;
      if (form.is === "start") messageWindow = { window, channel: form.channel, bot: form.bot };
      else formWindow = { window, form };
    }
    if (content !== undefined) contents.keep(id, content);
    if (place !== undefined && placeId !== undefined) {
      composers.set(placeId, window);
      centreOn(window, anchorOf(from));
      // The stub of the small composer starts with the window, not when its page has loaded.
      watch?.composer(place);
    }
    if (kind === "main") {
      // The owner's close, the red button or Command-W, takes the thread windows with it; a quit closes each window itself. A `destroy`
      // sends no `close`.
      window.on("close", () => {
        if (quit) return;
        // A close with no thread window open, as of a main window made again whose question is still up, keeps the list it waits on.
        const open = openHosts();
        if (open.length > 0) closedWith = open;
        endAll([...threads].map(([id, { window: host }]) => [id, host]));
      });
      // Before the page loads: it asks for the key as soon as it hears the phase.
      protect(window);
      // The secure keyboard entry is the whole Mac's: held only while this window has the focus.
      window.on("focus", () => secureInput(holding !== undefined));
      window.on("blur", () => secureInput(false));
      window.once("closed", () => secureInput(false));
    }
    // While the window is still there for its Quick Look panel to be closed; `closed` also covers one destroyed.
    window.on("close", () => watch?.ended(id));
    window.once("closed", () => {
      watch?.ended(id);
      byId.delete(id);
      ofPairing.delete(id);
      cascades.delete(window);
      contents.drop(id);
      helds.drop(id);
      if (one.get(kind) === window) one.delete(kind);
      if (value !== undefined && values.get(value) === window) values.delete(value);
      if (issueWindow?.window === window) issueWindow = undefined;
      if (formWindow?.window === window) formWindow = undefined;
      if (messageWindow?.window === window) messageWindow = undefined;
      if (place !== undefined && placeId !== undefined && composers.get(placeId) === window) {
        composers.delete(placeId);
        watch?.composer(place);
      }
      if (content?.kind === "form" && content.form.is === "setup") watch?.setupClosed(id);
      if (content?.kind === "form" && content.form.is === "start") watch?.startClosed(id);
    });
    try {
      await loaded;
    } catch (error) {
      // The panel is kept: the menu bar loads its page again when the process that failed it is gone.
      if (kind !== "menu-panel" && !window.isDestroyed()) window.destroy();
      throw error;
    }
    if (kind === "main") watch?.main?.();
    return window;
  }

  /**
   * The message window asked for the channel and bot of the open one raises it and is `busy`; for another it takes its place, made
   * before the old one is closed: the old one's message is still in its composer's draft.
   */
  async function showMessage(channel: string, bot: string, content: Content) {
    const open = messageWindow;
    if (open?.channel === channel && open.bot === bot) {
      raise(open.window);
      return { is: "busy" } as const;
    }
    const shown = show("form", content);
    const made = messageWindow?.window;
    open?.window.close();
    try {
      await shown;
    } catch (error) {
      // A later ask took its place while it loaded, which ends its load with an error: that is no failure of this one.
      if (messageWindow === undefined || messageWindow.window === made) throw error;
    }
    return { is: "opened" } as const;
  }

  /**
   * A form asked while one is open raises it and is dropped. Two exceptions: the message
   * window opens beside it (`showMessage`), and the set-up of the channel whose settings are
   * open takes their place, the new window made before the old one is closed.
   */
  async function showForm(
    content: Extract<Content, { kind: "form" }>,
    from: number | undefined,
  ): ReturnType<Windows["open"]> {
    const asked = content.form;
    if (asked.is === "start") return showMessage(asked.channel, asked.bot, content);
    const open = formWindow;
    const replaces =
      asked.is === "setup" && open?.form.is === "settings" && open.form.channel === asked.channel;
    if (open !== undefined && !replaces) {
      raise(open.window);
      if (asked.is !== "setup") return undefined;
      // A set-up opened from the channel's settings is being set up as well: it holds no message, and a mention is told so.
      const same =
        open.form.is === "setup" &&
        open.form.mode !== "change" &&
        open.form.channel === asked.channel &&
        open.form.bot === asked.bot;
      return { is: same ? "setting-up" : "busy" };
    }
    const shown = show("form", content, undefined, from);
    open?.window.close();
    await shown;
    return asked.is === "setup" ? { is: "opened" } : undefined;
  }

  /**
   * A New issue asked for the place of the open one raises it; for another place it takes its
   * place, made before the old one is closed, as `showForm` does.
   */
  async function showIssue(content: Extract<Content, { kind: "issue" }>): Promise<void> {
    const open = issueWindow;
    const replaces = open !== undefined && open.place !== placeOfIssue(content);
    const shown = show("issue", content);
    if (replaces) open.window.close();
    await shown;
  }

  const arrange = (front: BaseWindow | undefined) => {
    if (front === undefined || front.isDestroyed()) return;
    const on = screen.getDisplayMatching(front.getBounds());
    const set = hostsOf().filter(
      (window) =>
        !window.isDestroyed() &&
        !window.isMinimized() &&
        !window.isFullScreen() &&
        !window.isMaximized() &&
        screen.getDisplayMatching(window.getBounds()).id === on.id,
    );
    const tiles = tileFor(set.length, on.workArea);
    if (tiles === undefined) return;
    // By where each is now, so that windows already placed keep their tiles.
    const at = new Map(set.map((window) => [window, window.getBounds()]));
    const ordered = inTileOrder(set, (window) => at.get(window) as Rectangle);
    for (const [i, window] of ordered.entries()) window.setBounds(tiles[i] as Rectangle);
  };

  /**
   * `Merge All Thread Windows`: every tab goes to the window in front when it is a thread's, else to the thread window the owner used
   * last, else to the first; one that is minimised is passed over for another, and a target that is minimised all the same is restored,
   * so that the tabs are not left out of sight. Each tab keeps its page; the windows left with none are destroyed.
   */
  const merge = (front: BrowserWindow | undefined) => {
    const last = focused === undefined ? undefined : threads.get(focused)?.window;
    const candidates = [front, last, ...hostsOf()].filter(
      (window): window is BrowserWindow =>
        window !== undefined && !window.isDestroyed() && groups.tabsOf(window).length > 0,
    );
    const into = candidates.find((window) => !window.isMinimized()) ?? candidates[0];
    if (into === undefined) return;
    if (into.isMinimized()) into.restore();
    groups.mergeAll(into);
  };

  // `getNormalBounds`, as `referenceBounds` reads: a zoomed or full-screen window's own are its screen's.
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
      return [{ bounds: window.getNormalBounds(), shown, tabs }];
    });
  // A thread window opened since the main window's close has cleared the list: none is open while it is kept.
  const snapshot = () => closedWith ?? openHosts();
  const closed = () => closedWith ?? [];
  const forget = (hosts: SavedHost[]) => {
    if (closedWith === hosts) closedWith = undefined;
  };

  const restore = (hosts: SavedHost[]) => {
    if (quit) return;
    const areas = screen.getAllDisplays().map((display) => display.workArea);
    // One view a thread: one open already, or met earlier in this call, is left out, and a window left with none is not built.
    const seen = new Set<string>();
    for (const saved of hosts) {
      const kept = saved.tabs.flatMap((thread, index) => {
        const content = { kind: "thread" as const, ...thread };
        const value = digestOf(content) as string;
        if (seen.has(value) || liveThread(value) !== undefined) return [];
        seen.add(value);
        return [{ content, index }];
      });
      if (kept.length === 0) continue;
      const { window, loaded } = newHost(
        undefined,
        threadBounds({ remembered: saved.bounds, areas })?.bounds,
      );
      const tabs = kept.map(({ content, index }, at) => ({
        index,
        ...addTab(window, content, at),
      }));
      // A shown tab that was left out leaves the first one shown.
      const shown = tabs.find(({ index }) => index === saved.shown)?.id;
      if (shown !== undefined) groups.show(shown);
      // As `openHost`'s: a window whose pages do not load is destroyed, which ends its tabs without attaching.
      Promise.all([loaded, ...tabs.map((tab) => tab.loaded)]).catch((error) => {
        if (!window.isDestroyed()) window.destroy();
        logNotLoaded("a thread window")(error);
      });
    }
  };

  const mainOnScreen = () => {
    const main = one.get("main");
    return main !== undefined && !main.isDestroyed() && !main.isMinimized();
  };
  const reveal = () => {
    if (quit) return;
    show("main").catch(logNotLoaded("the main window"));
  };

  return {
    mainOnScreen,
    reveal,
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
    panel() {
      // `show` makes the window and keeps it before its first await.
      if (!one.has("menu-panel")) show("menu-panel").catch(logNotLoaded("the menu bar panel"));
      return one.get("menu-panel") as BrowserWindow;
    },
    open: async (content, held, from) => {
      // An ask that a page sent before it heard of the end: nothing of it is shown or kept.
      if (paired === false && OF_PAIRING.has(content.kind)) return undefined;
      if (settingsOver && content.kind === "settings") return undefined;
      if (content.kind === "form") return showForm(content, from);
      if (content.kind === "issue") await showIssue(content);
      else await show(content.kind, content, held, from);
      return undefined;
    },
    take: (id) => contents.take(id),
    takeHeld: (id) => helds.take(id),
    fit(id, height) {
      const window = byId.get(id);
      if (window === undefined) return;
      // Read before it grows: grown, it may lie mostly on a display below.
      const area = screen.getDisplayMatching(window.getBounds()).workArea;
      const was = window.getBounds();
      // A window opens at a guessed height, placed by it: one still in the middle of its screen is kept there at the real height.
      const centred =
        Math.abs(was.y + was.height / 2 - (area.y + area.height / 2)) <= CENTRED_WITHIN &&
        Math.abs(was.x + was.width / 2 - (area.x + area.width / 2)) <= CENTRED_WITHIN;
      window.setContentSize(window.getContentSize()[0] ?? 0, height);
      const bounds = window.getBounds();
      if (centred) {
        const { y } = placeIn(area, [bounds.width, bounds.height]);
        if (y !== bounds.y) window.setPosition(bounds.x, y);
      } else if (bounds.y + bounds.height > area.y + area.height)
        // The system keeps the top edge, so a taller window can end below the screen, its foot out of reach: it is moved up.
        window.setPosition(bounds.x, Math.max(area.y, area.y + area.height - bounds.height));
    },
    close: (id) => {
      // What the page closes never attaches, as for a deleted thread. A thread's page ends its own tab: `byId` holds its host, which a
      // close would take with every other tab. A tab that is ending is in the set a moment longer, and no longer a tab: it is not closed again.
      if (groups.hostOf(id) !== undefined || threads.has(id)) groups.endTab(id, false);
      else byId.get(id)?.close();
    },
    startWindow: (channel, bot) => {
      const open = messageWindow;
      return open !== undefined &&
        !open.window.isDestroyed() &&
        open.channel === channel &&
        open.bot === bot
        ? open.window.webContents.id
        : undefined;
    },
    setupWindow: (channel, bot) => {
      const { window, form } = formWindow ?? {};
      return window !== undefined &&
        !window.isDestroyed() &&
        form?.is === "setup" &&
        form.mode === "first" &&
        form.channel === channel &&
        form.bot === bot
        ? window.webContents.id
        : undefined;
    },
    showMain: (target) => show("main", target),
    composerOpen: (place) => composers.has(placeKey(place)),
    closeComposer: (place) => composers.get(placeKey(place))?.close(),
    phase(phase) {
      holding = holds(phase);
      const main = one.get("main");
      if (main !== undefined && !main.isDestroyed()) protect(main);
      if (phase.is === "paired") settingsOver = false;
      else if (endsSettings(phase)) {
        settingsOver = true;
        // Not `close()`, as below.
        one.get("settings")?.destroy();
      }
      watch?.paired?.(!settingsOver);
      if (phase.is === "paired") {
        paired = true;
        watch?.pairing?.(true);
      } else if (paired && endsPairing(phase)) {
        paired = false;
        // A re-pairing, maybe to another workspace, never offers these ids.
        closedWith = undefined;
        watch?.pairing?.(false);
        endAll([...ofPairing]);
      }
      if (phase.is !== "starting") {
        const left = onPaired && phase.is !== "paired";
        onPaired = phase.is === "paired";
        // The owner is shown why the paired screen is gone, also with the window closed.
        if (left && !mainOnScreen()) reveal();
      }
    },
    quitting() {
      quit = true;
      const main = one.get("main");
      if (main !== undefined && !main.isDestroyed()) main.setClosable(true);
    },
  };
}
