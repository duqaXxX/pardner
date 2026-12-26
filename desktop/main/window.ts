import { join } from "node:path";
import {
  BrowserWindow,
  type Display,
  nativeTheme,
  type Rectangle,
  screen,
  WebContentsView,
} from "electron";
import { type Content, WINDOWS, type WindowKind } from "../../app/host-interface.ts";
import type { Router } from "../../app/main/router.ts";
import { GROUND } from "./ground.ts";
import { cascadeFrom, heightIn, placeIn } from "./os/window-place.ts";
import { STRIP } from "./tab-groups.ts";

/** The page's process (design 4.1, layer 4). `webSecurity` and `nodeIntegration` keep their safe defaults. */
export const WEB_PREFERENCES = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  preload: join(import.meta.dirname, "..", "out", "preload", "index.cjs"),
} as const;

/** What a load with no one to tell of its failure does with it. */
export const logNotLoaded = (what: string) => (error: unknown) => {
  console.error(`pardner: ${what} did not load: ${error instanceof Error ? error.message : error}`);
};

/**
 * A window of `kind` on the page its origin serves, registered with the router before the page
 * loads (its first message may come while it loads). It is the one place a window is made, so the
 * page's process settings are the same for every kind; the contents' refusals come from
 * `lockContents`, which the app applies to every `WebContents` as it is created. A test run keeps
 * the window hidden and awake. `loaded` ends when the page has loaded. The main, Settings and thread's windows
 * have no title bar: their page draws from the top edge, with the traffic lights over it.
 * The menu bar's panel is never shown here, and never throttled (P10
 * design 4.1): its page runs while no window shows. The main window comes back where it was left
 * (P10 design 4.10), and it and a thread's window alone are listed in the Window menu (P10 design 4.9, #115).
 */
export function createWindow(options: {
  kind: WindowKind;
  size: { width: number; height: number };
  hidden: boolean;
  router: Router;
  content?: Content;
  /** The name of a main window, under which Electron keeps its place: one for each person, `main` where none is given. */
  name?: string;
  /** The window is not shown when it is ready: the caller shows it. */
  unshown?: boolean;
}): { window: BrowserWindow; loaded: Promise<void> } {
  const { kind, size, hidden, router, content, name = "main", unshown = false } = options;
  const spec = WINDOWS[kind];
  const window = new BrowserWindow({
    ...size,
    // With `useContentSize`, Electron reads the least size as the page's too.
    ...("least" in spec ? { minWidth: spec.least.width, minHeight: spec.least.height } : {}),
    // The table's sizes are the page's own, and `window:fit` sets the same measure.
    useContentSize: true,
    // A reply's, a table's, a file's, a composer's and the Settings window is closed, never put in the Dock.
    ...(["reply", "table", "file", "composer", "settings"].includes(kind)
      ? { minimizable: false }
      : {}),
    // (9, 9) centres a 14 point button in a 32 point strip, the height of the title bar it stands for.
    ...(kind === "main"
      ? {
          titleBarStyle: "hidden" as const,
          trafficLightPosition: { x: 9, y: 9 },
          // The place and the size alone, kept by Electron under this name (P10 design 4.10). Two live windows
          // cannot share it, and a closed one holds it for one more turn of the event loop (Electron 45.6.1).
          name,
          windowStatePersistence: { displayMode: false },
        }
      : {}),
    // A thread's window draws its head's row in the title bar's strip, as high as the host's strip over several tabs (`STRIP`), so that the
    // traffic lights stand at one place, centred (a button is 14 points high), with one tab or with several. Its host (`thread-frame`) is that
    // window: the view of the thread covers it.
    ...(kind === "thread" || kind === "thread-frame"
      ? { titleBarStyle: "hidden" as const, trafficLightPosition: { x: 9, y: (STRIP - 14) / 2 } }
      : {}),
    // The Settings page draws from the top edge too, with its list of panes under the traffic lights. It is resized down to its least size
    // and is not zoomed: its one width is the one it was drawn for.
    ...(kind === "settings"
      ? { titleBarStyle: "hidden" as const, maximizable: false, fullscreenable: false }
      : {}),
    // A frameless window of the `panel` type takes the keys without bringing the app forward. The menu
    // bar item places it, so it is neither moved nor sized by hand.
    ...(kind === "menu-panel"
      ? {
          type: "panel" as const,
          frame: false,
          resizable: false,
          movable: false,
          minimizable: false,
          maximizable: false,
          fullscreenable: false,
        }
      : {}),
    // Electron's own white shows until the page's first paint: the window has the page's ground. The panel is left as it is.
    ...(kind === "menu-panel"
      ? {}
      : { backgroundColor: GROUND[nativeTheme.shouldUseDarkColors ? "dark" : "light"] }),
    show: false,
    webPreferences: {
      ...WEB_PREFERENCES,
      backgroundThrottling: !hidden && kind !== "menu-panel",
    },
  });
  if (kind !== "main" && kind !== "thread" && kind !== "thread-frame")
    window.excludedFromShownWindowsMenu = true;
  router.add(window.webContents, kind, content);
  if (!hidden && !unshown && kind !== "menu-panel")
    window.once("ready-to-show", () => window.show());
  const url = `${WINDOWS[kind].origin}/`;
  return { window, loaded: window.loadURL(url) };
}

/** Shows `window` to the owner: out of the Dock, in front, with the keys. A test run keeps it hidden. */
export function raise(window: BrowserWindow, hidden: boolean): void {
  if (window.isMinimized()) window.restore();
  if (!hidden) window.show();
  window.focus();
}

/**
 * Where `window` stood when one of `events` was last heard while `counts` held, or when `keep` was last called. Electron's
 * `getNormalBounds` answers an older place after a move followed by macOS's own zoom or full screen button: it refreshes it on its
 * own calls only (45.8.2).
 */
export function lastPlace(
  window: BrowserWindow,
  events: ("move" | "moved" | "resize" | "resized")[],
  counts: () => boolean,
) {
  let place: Rectangle | undefined;
  const keep = () => {
    place = window.getBounds();
  };
  for (const event of events)
    window.on(event as "move", () => {
      if (counts()) keep();
    });
  return { keep, get: () => place };
}

export type LastPlace = ReturnType<typeof lastPlace>;

/** Whether `window` is there and on screen: neither gone nor minimised. */
export const onScreen = (window: BrowserWindow | undefined): window is BrowserWindow =>
  window !== undefined && !window.isDestroyed() && !window.isMinimized();

/** The screen of the window a new one is placed by: none with no such window, or with one that is gone or minimised. */
export const displayOf = (anchor: BrowserWindow | undefined): Display | undefined =>
  onScreen(anchor) ? screen.getDisplayMatching(anchor.getBounds()) : undefined;

/**
 * Places a new window of `kind` on the screen `on` (P10 design 4.10): centred, New issue under the top, cut to a screen it is taller
 * than, and beside `prior`, the newest one of its kind, when that stands on the same screen. With no screen the system places it,
 * unless there is one to stand beside.
 */
export function placeWindow(
  window: BrowserWindow,
  kind: WindowKind,
  on: Display | undefined,
  prior: BrowserWindow | undefined,
): void {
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
}

/**
 * The view of a thread over its host window (#571): the page of `app://thread/` with the content it is held to, registered with the router
 * before it loads. It has the page process settings of every window (a test run keeps it awake) and the ground colour until its first
 * paint. It is not added to a window: `tab-groups.ts` does that, and ends it.
 */
export function createThreadView(options: { hidden: boolean; router: Router; content: Content }): {
  view: WebContentsView;
  loaded: Promise<void>;
} {
  const { hidden, router, content } = options;
  const view = new WebContentsView({
    webPreferences: { ...WEB_PREFERENCES, backgroundThrottling: !hidden },
  });
  view.setBackgroundColor(GROUND[nativeTheme.shouldUseDarkColors ? "dark" : "light"]);
  router.add(view.webContents, "thread", content);
  const url = `${WINDOWS.thread.origin}/`;
  return { view, loaded: view.webContents.loadURL(url) };
}
