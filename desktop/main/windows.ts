import { createHash } from "node:crypto";
import { type BrowserWindow, type Rectangle, screen } from "electron";
import { placeKey } from "../../app/composer-rules.ts";
import {
  type Content,
  type DetachedThread,
  type Held,
  holds,
  type Phase,
  type PlaceRef,
  WINDOWS,
  type WindowKind,
} from "../../app/host-interface.ts";
import { endsPairing } from "../../app/main/composer-drafts.ts";
import { type Form, holdsAMessage, settingUp } from "../../app/main/form-rules.ts";
import type { Router } from "../../app/main/router.ts";
import type { MainTarget, Windows } from "./handlers.ts";
import { createOpenPages } from "./open-pages.ts";
import { CENTRED_WITHIN, centredOver, placeIn } from "./os/window-place.ts";
import { createThreadWindows, type ThreadWatch, type ThreadWindows } from "./thread-windows.ts";
import {
  createWindow,
  displayOf,
  type LastPlace,
  lastPlace,
  logNotLoaded,
  onScreen,
  placeWindow,
  raise,
} from "./window.ts";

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

/**
 * What tells one window from another for the kinds that have one for each value they show:
 * a reply's title and output, a table's text, piece, size and whether it is a file's,
 * a file's channel, thread, bot, source and subject. A digest, since the main process keeps no
 * reply's or table's text (design 3.1). In JSON, which says where a string ends and keeps apart the
 * halves of a character that UTF-8 would read alike.
 */
const digestOf = (content?: Content): string | undefined => {
  let value: unknown[];
  if (content?.kind === "reply") value = [content.title, content.output];
  else if (content?.kind === "table")
    value = [content.text, content.piece, content.size, content.file === true];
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
export interface Watch extends ThreadWatch {
  /** The window of a composer's place opened or ended: the pages that show the place are told its state again. */
  composer(place: PlaceRef): void;
  /** A set-up's window `id` ended, by any means. */
  setupClosed(id: number): void;
  /** The Settings window `id` ended, by any means: a destroyed one runs no `beforeunload`. */
  settingsClosed?(id: number): void;
  /** A message window `id` ended, by any means. */
  startClosed(id: number): void;
  /** Whether Settings opens, told at each phase: what the menu's items for it follow. */
  paired?(on: boolean): void;
  /** A pairing is held, told at each `paired` phase, or the one held in this run has ended: the saved thread windows follow it. */
  pairing?(held: boolean): void;
  /** A main window was made and its page has loaded: at the start, and after each close of it. */
  main?(): void;
}

/** Where the main window stands, which the next person's takes (persons design, P4). */
export interface MainPlace {
  bounds: Rectangle;
  minimized: boolean;
  fullScreen: boolean;
}

/** A person's main window made for a switch to them, its page loaded and not on screen. */
export interface ArrivingMain {
  /**
   * Puts it at `place`: on screen and in front, in full screen or in the Dock where the one it follows was there; at its own
   * place with none.
   */
  show(place: MainPlace | undefined): void;
  /** The switch is not made: it goes. */
  drop(): void;
}

/**
 * The windows of the app (design 3.1), by kind: one window of a kind in `ONE`, one form window
 * whatever its form and beside it one message window (the form `start`), one New issue window, one of a reply, a table or a file
 * for each value it shows (`digestOf`), one of a composer for each place (centred over the window it is placed by).
 * The others open on that window's screen (`placeOnScreen`): the main one, or the thread's window that asked (`anchorOf`); a thread's window follows the thread window used last instead. Each is made by `createWindow`, so
 * each has the same page process, lock-down and router registration. `showMain` also answers the
 * window it raised, the main one (which the app's start needs) unless its target is a detached thread. Leaving the paired screen shows the main window when it
 * is closed or minimised.
 *
 * The threads' own windows are `thread-windows.ts`'s: it is asked for them here, and it shows a thread in the main window through `show`.
 * These are one person's windows (persons design, P4): while that person is not in use, nothing here opens one by itself, and no page
 * of theirs opens one. A switch hands the screen from one person's windows to another's (`mainPlace`, `arrive`, `depart`, `takeOver`).
 */
export function createWindows(options: {
  hidden: boolean;
  router: Router;
  watch?: Watch;
  /** Turns the Mac's secure keyboard entry on or off. */
  secureInput(on: boolean): void;
  /** Whether the person of these windows is the one on screen; always, where not given. */
  inUse?(): boolean;
  /** The name of the person's main window, under which its place is kept. */
  mainName?: string;
  /** Told of the menu bar's panel as it is made. */
  panelMade?(panel: BrowserWindow): void;
}): Omit<Windows, "showMain"> &
  Pick<
    ThreadWindows,
    "detached" | "snapshot" | "closed" | "forget" | "restore" | "arrange" | "tabs" | "shownContents"
  > & {
    showMain(target?: MainTarget): Promise<BrowserWindow>;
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
    /** Where the main window stands; none while it is closed. */
    mainPlace(): MainPlace | undefined;
    /** Makes the main window for a switch to this person, opened with `target`; it rejects when its page does not load. */
    arrive(target?: MainTarget): Promise<ArrivingMain>;
    /**
     * The person was left: every window but the panel goes. No thread goes back to the main window, and the list of thread windows
     * a close of the main window kept is dropped.
     */
    depart(): void;
    /**
     * What a press asked for comes in front of the thread windows opened over it: a thread in its own window where it has one,
     * else the window of its kind as it stands. Nothing is navigated and no window made.
     */
    front(asked: MainTarget | Extract<Content, { kind: "settings" }>): void;
    /** The person is being removed (persons design, P8): every window of theirs goes, the panel included. */
    end(): void;
    /** The person is in use: what the app has one of is told from their windows. */
    takeOver(): void;
    /**
     * The link's phase changed: the end of a pairing closes Settings and the windows of `OF_PAIRING`, and none opens until the next; a
     * phase that shows or takes the recovery key protects the main window.
     */
    phase(phase: Phase): void;
    /** The app was asked to quit: the main window may be closed, whatever the phase holds, and `reveal` shows it no more. */
    quitting(): void;
  } {
  const { hidden, router, watch, secureInput, inUse = () => true, mainName, panelMade } = options;
  const one = new Map<WindowKind, BrowserWindow>();
  const values = new Map<string, BrowserWindow>();
  const composers = new Map<string, BrowserWindow>();
  // The windows of a value and their kinds, the newest last: the next of a kind opens beside it.
  const cascades = new Map<BrowserWindow, WindowKind>();
  /** Where each main window stood when it was last out of full screen and of the Dock. */
  const placed = new WeakMap<BrowserWindow, LastPlace>();
  // Undefined until a pairing is held in this run: false once that one has ended.
  let paired: boolean | undefined;
  // Whether no Settings opens: until a pairing is read in this run, since the main process may be what
  // asks for it, and from a phase that ends it until the next pairing.
  let settingsOver = true;
  // Whether the paired screen shows: a `starting` says nothing of it.
  let onPaired = false;
  let quit = false;
  /** What the main page last said it draws, by the page that said it. */
  let shows: { id: number; thread: DetachedThread | undefined } | undefined;
  let holding: ReturnType<typeof holds>;
  let formWindow: { window: BrowserWindow; form: Form } | undefined;
  // The message window has a place of its own: a set-up or a channel's settings left open never holds a message back.
  let messageWindow: { window: BrowserWindow; channel: string; bot: string } | undefined;
  let issueWindow: { window: BrowserWindow; place: string } | undefined;
  const pages = createOpenPages((id) => watch?.ended(id));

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

  /** The secure keyboard entry is on while the phase shows or takes a recovery key and the main window has the keys. */
  const guardKeys = (main: BrowserWindow | undefined) =>
    secureInput(
      holding !== undefined && main !== undefined && !main.isDestroyed() && main.isFocused(),
    );

  /** The main window as the phase wants it; one made while the phase holds is given the same. */
  const protect = (window: BrowserWindow) => {
    window.setContentProtection(holding !== undefined);
    // No close takes the sheet away. `quitting` lets a quit through.
    window.setClosable(holding !== "sheet");
    guardKeys(window);
  };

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

  /** A window opens on the screen its `anchor` is on (`threads.anchorOf`), beside the newest one of its kind (`placeWindow`). */
  const placeOnScreen = (
    window: BrowserWindow,
    kind: WindowKind,
    anchor: BrowserWindow | undefined,
  ) => {
    const prior = [...cascades].findLast(([, of]) => of === kind)?.[0];
    placeWindow(window, kind, displayOf(anchor), prior);
  };

  const threads = createThreadWindows({
    hidden,
    router,
    pages,
    watch,
    main: () => one.get("main"),
    ofPairing: OF_PAIRING.has("thread"),
    size: () => sizeOf("thread"),
    toMain: ({ channel, thread }) => {
      // Closed just before a switch: its person has no window to show it in.
      if (!inUse()) return;
      show("main", { kind: "main", channel, thread }).catch(logNotLoaded("the main window"));
    },
    // A main window made again has said nothing yet: the old page's word is not its own.
    mainShows: () => (one.get("main")?.webContents.id === shows?.id ? shows?.thread : undefined),
    quitting: () => quit,
  });

  /**
   * A detached thread has no column: an ask of the main window for it raises its own window, given back, but for its
   * conversation (`inChannel`).
   */
  const raiseOwn = (asked: Content): BrowserWindow | undefined =>
    asked.kind === "main" &&
    asked.channel !== undefined &&
    asked.thread !== undefined &&
    !asked.inChannel
      ? threads.raise({ channel: asked.channel, thread: asked.thread })
      : undefined;

  async function show(
    kind: WindowKind,
    content?: Content,
    held?: Held,
    from?: number,
    unshown?: boolean,
  ): Promise<BrowserWindow> {
    const own = content && raiseOwn(content);
    if (own !== undefined) return own;
    if (content?.kind === "thread") return threads.open(content, held, from);
    const value = digestOf(content);
    const issue = content?.kind === "issue" ? placeOfIssue(content) : undefined;
    const place: PlaceRef | undefined =
      content?.kind === "composer"
        ? {
            channel: content.channel,
            ...(content.thread !== undefined && { thread: content.thread }),
            panel: content.panel,
            ...(content.bot !== undefined && { bot: content.bot }),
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
      pages.keep(again, single ? content : undefined, held);
      if (single || held !== undefined)
        router.deliverTo(again, "window:content-changed", undefined);
      raise(have, hidden);
      return have;
    }
    const { window, loaded } = createWindow({
      kind,
      size: sizeOf(kind, content),
      hidden,
      router,
      content,
      ...(mainName !== undefined && { name: mainName }),
      ...(unshown && { unshown }),
    });
    // Kept before the load, so that a second ask while this loads raises this window, and the page may pull at once.
    const id = window.webContents.id;
    pages.add(id, window, OF_PAIRING.has(kind));
    if (ONE.has(kind)) one.set(kind, window);
    // Before it is kept as the newest of its kind. The composer's and the main window have places of their own, the panel the item's.
    if (kind !== "main" && kind !== "menu-panel" && kind !== "composer")
      placeOnScreen(window, kind, threads.anchorOf(from));
    if (value !== undefined) {
      values.set(value, window);
      cascades.set(window, kind);
    }
    if (issue !== undefined) issueWindow = { window, place: issue };
    if (content?.kind === "form") {
      const { form } = content;
      if (form.is === "start") messageWindow = { window, channel: form.channel, bot: form.bot };
      else formWindow = { window, form };
    }
    pages.keep(id, content, held);
    if (place !== undefined && placeId !== undefined) {
      composers.set(placeId, window);
      centreOn(window, threads.anchorOf(from));
      // The stub of the small composer starts with the window, not when its page has loaded.
      watch?.composer(place);
    }
    if (kind === "main") {
      // Out of full screen and of the Dock, a zoomed one included. The frames of an animation are heard too: the last one stays.
      placed.set(
        window,
        lastPlace(
          window,
          ["move", "resize"],
          () => !window.isFullScreen() && !window.isMinimized(),
        ),
      );
      // The owner's close, the red button or Command-W, takes the thread windows with it; a quit closes each window itself. A `destroy`
      // sends no `close`.
      window.on("close", () => {
        if (!quit) threads.mainClosing();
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
      cascades.delete(window);
      pages.over(id);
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
      if (kind === "settings") watch?.settingsClosed?.(id);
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
      raise(open.window, hidden);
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
      raise(open.window, hidden);
      if (asked.is !== "setup") return undefined;
      // A set-up opened from the channel's settings is being set up as well: it holds no message, and a mention is told so.
      return { is: settingUp(open.form, asked.channel, asked.bot) ? "setting-up" : "busy" };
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

  const mainOnScreen = () => onScreen(one.get("main"));
  const reveal = () => {
    if (quit || !inUse()) return;
    show("main").catch(logNotLoaded("the main window"));
  };

  return {
    mainOnScreen,
    reveal,
    detached: threads.detached,
    snapshot: threads.snapshot,
    closed: threads.closed,
    forget: threads.forget,
    restore: threads.restore,
    showsThread(id, thread) {
      shows = { id, thread };
    },
    arrange: threads.arrange,
    tabs: threads.tabs,
    attach: threads.attach,
    report: threads.report,
    selectTab: threads.selectTab,
    closeTab: threads.closeTab,
    reorderTab: threads.reorderTab,
    tearTab: threads.tearTab,
    joinTab: threads.joinTab,
    shownContents: threads.shownContents,
    panel() {
      const made = one.get("menu-panel");
      if (made !== undefined) return made;
      // `show` makes the window and keeps it before its first await.
      show("menu-panel").catch(logNotLoaded("the menu bar panel"));
      const panel = one.get("menu-panel") as BrowserWindow;
      panelMade?.(panel);
      return panel;
    },
    mainPlace() {
      const main = one.get("main");
      if (main === undefined || main.isDestroyed()) return undefined;
      const minimized = main.isMinimized();
      const fullScreen = main.isFullScreen();
      // A zoomed window's own bounds are what the owner sees; of a minimised or full screen one, those it goes back to. A window with
      // no place seen has never moved, and its normal bounds are right.
      const bounds = fullScreen
        ? (placed.get(main)?.get() ?? main.getNormalBounds())
        : minimized
          ? main.getNormalBounds()
          : main.getBounds();
      return { bounds, minimized, fullScreen };
    },
    async arrive(target) {
      const window = await show("main", target, undefined, undefined, true);
      return {
        show(place) {
          if (window.isDestroyed()) return;
          if (place !== undefined) window.setBounds(place.bounds);
          // Asked while it is off screen, it comes on screen in full screen, also with the window it follows destroyed in the same
          // turn (measured, Electron 45.8.2 on macOS 27.3).
          if (place?.fullScreen) window.setFullScreen(true);
          if (place?.minimized) window.minimize();
          else raise(window, hidden);
        },
        drop() {
          if (!window.isDestroyed()) window.destroy();
        },
      };
    },
    depart() {
      const main = one.get("main")?.webContents.id;
      const panel = one.get("menu-panel")?.webContents.id;
      const ids = pages.ids().filter((id) => id !== panel);
      // The main window last: it hears the others end. A `destroy` sends no `close`, which would keep the thread windows' list.
      pages.end([...ids.filter((id) => id !== main), ...ids.filter((id) => id === main)]);
      threads.dropClosed();
    },
    end() {
      pages.end(pages.ids());
      threads.dropClosed();
    },
    front(asked) {
      if (raiseOwn(asked) !== undefined) return;
      const window = one.get(asked.kind);
      if (window !== undefined && !window.isDestroyed()) raise(window, hidden);
    },
    takeOver() {
      guardKeys(one.get("main"));
      watch?.paired?.(!settingsOver);
      watch?.threads?.(threads.count());
    },
    open: async (content, held, from) => {
      if (!inUse()) return undefined;
      // An ask that a page sent before it heard of the end: nothing of it is shown or kept.
      if (paired === false && OF_PAIRING.has(content.kind)) return undefined;
      if (settingsOver && content.kind === "settings") return undefined;
      if (content.kind === "form") return showForm(content, from);
      if (content.kind === "issue") await showIssue(content);
      else await show(content.kind, content, held, from);
      return undefined;
    },
    take: pages.take,
    takeHeld: pages.takeHeld,
    fit(id, height) {
      const window = pages.windowOf(id);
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
      // What the page closes never attaches. A thread's page ends its tab alone.
      if (!threads.closePage(id)) pages.windowOf(id)?.close();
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
        form !== undefined &&
        holdsAMessage(form, channel, bot)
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
        threads.dropClosed();
        watch?.pairing?.(false);
        pages.endPairing();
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
