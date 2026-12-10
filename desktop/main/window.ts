import { join } from "node:path";
import { BrowserWindow } from "electron";
import { type Content, WINDOWS, type WindowKind } from "../host-interface.ts";
import type { Router } from "./router.ts";

/** The page's process (design 4.1, layer 4). `webSecurity` and `nodeIntegration` keep their safe defaults. */
export const WEB_PREFERENCES = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  preload: join(import.meta.dirname, "..", "out", "preload", "index.cjs"),
} as const;

/**
 * A window of `kind` on the page its origin serves, registered with the router before the page
 * loads (its first message may come while it loads). It is the one place a window is made, so the
 * page's process settings are the same for every kind; the contents' refusals come from
 * `lockContents`, which the app applies to every `WebContents` as it is created. A test run keeps
 * the window hidden and awake. `loaded` ends when the page has loaded. The main and Settings windows
 * have no title bar: their page draws from the top edge, with the traffic lights over it (the Swift
 * windows' `hiddenTitleBar`).
 */
export function createWindow(options: {
  kind: WindowKind;
  size: { width: number; height: number };
  hidden: boolean;
  router: Router;
  content?: Content;
}): { window: BrowserWindow; loaded: Promise<void> } {
  const { kind, size, hidden, router, content } = options;
  const spec = WINDOWS[kind];
  const window = new BrowserWindow({
    ...size,
    // With `useContentSize`, Electron reads the least size as the page's too.
    ...("least" in spec ? { minWidth: spec.least.width, minHeight: spec.least.height } : {}),
    // The table's sizes are the page's own, and `window:fit` sets the same measure.
    useContentSize: true,
    // A reply's, a table's, a file's, a composer's and the Settings window is closed, never put in the Dock, as Swift's (`windowMinimizeBehavior(.disabled)`).
    ...(["reply", "table", "file", "composer", "settings"].includes(kind)
      ? { minimizable: false }
      : {}),
    // (9, 9) centres a 14 point button in a 32 point strip, the height of the Swift window's hidden title bar.
    ...(kind === "main"
      ? { titleBarStyle: "hidden" as const, trafficLightPosition: { x: 9, y: 9 } }
      : {}),
    // The Settings page draws from the top edge too, with its list of panes under the traffic lights. It keeps its one size, as Swift's.
    ...(kind === "settings"
      ? { titleBarStyle: "hidden" as const, resizable: false, fullscreenable: false }
      : {}),
    show: false,
    webPreferences: { ...WEB_PREFERENCES, backgroundThrottling: !hidden },
  });
  router.add(window.webContents, kind, content);
  if (!hidden) window.once("ready-to-show", () => window.show());
  const url = `${WINDOWS[kind].origin}/`;
  return { window, loaded: window.loadURL(url) };
}
