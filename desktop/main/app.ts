import { join } from "node:path";
import { app, BrowserWindow, ipcMain, protocol, session, systemPreferences } from "electron";
import { WINDOWS } from "../host-interface.ts";
import manifest from "../package.json" with { type: "json" };
import { computerNameOnce } from "./computer-name.ts";
import { createMainHandlers, type System } from "./handlers.ts";
import { lockContents, lockSession } from "./lockdown.ts";
import { createPrefs } from "./prefs.ts";
import { createRouter, type Router, unbuilt } from "./router.ts";
import { type PolicyName, pagesHandler } from "./scheme.ts";
import { electronSystem } from "./system.ts";
import { createWindows } from "./windows.ts";

/** What a test run changes. The product starts with none, so nothing in a release build can. */
export interface Options {
  /** The data folder, in place of the one the app's identifier names. */
  userData?: string;
  /** The folder the scheme serves, in place of the built pages. */
  pages?: string;
  /** The layers of the content policy the scheme sends. */
  policy?: PolicyName;
  /** The window stays hidden and is not throttled in the background. */
  hidden?: boolean;
}

export interface Running {
  window: BrowserWindow;
  /** Delivers the events of the contract (the link's producers are P1's). */
  router: Router;
  /** The windows, for the menu bar item's panel (P10) and for tests. */
  windows: ReturnType<typeof createWindows>;
  /** What Electron does for a page; the handlers call its methods when they run, so a test replaces them. */
  system: System;
}

/**
 * Starts the app: every setting that must come before `ready`, then the session, the message
 * handlers and the window. Returns undefined in the second instance, which quits at once. Call it
 * from the entry's first turn, since the scheme is registered before `ready`.
 */
export async function start(options: Options = {}): Promise<Running | undefined> {
  // The folder is named by the identifier, as design D7 says: Electron names it by the app's name.
  app.setPath("userData", options.userData ?? join(app.getPath("appData"), manifest.identifier));
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return undefined;
  }
  // From the lock on, a second launch is heard, also while the window is still loading: with no
  // window yet there is nothing to raise, and a window that is loading shows itself when ready.
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows();
    if (window === undefined) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });
  // Chromium's resolver answers nothing: a script's name lookups (WebRTC, dns-prefetch) end here.
  app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND");
  // The system bar of "Show scroll bars: always" takes 15 px and shows at rest; "when scrolling" is the overlay bar
  // of #397 (design 4.1). The key goes into the app's own preferences, so the Mac's setting is never touched. AppKit
  // reads it as the process starts: a first launch that finds another value keeps that bar until it quits, and every
  // later launch has the overlay (measured 2026-12-07, `scroll-bar.window.ts`). Chromium's `OverlayScrollbar` is no
  // way round it: it works only from the command line.
  if (process.platform === "darwin")
    systemPreferences.setUserDefault("AppleShowScrollBars", "string", "WhenScrolling");
  protocol.registerSchemesAsPrivileged([
    { scheme: "app", privileges: { standard: true, secure: true } },
  ]);
  app.on("web-contents-created", (_event, contents) => lockContents(contents));
  await app.whenReady();

  const pages = options.pages ?? join(import.meta.dirname, "..", "out", "pages");
  session.defaultSession.protocol.handle(
    "app",
    pagesHandler(
      pages,
      options.policy ?? "full",
      new Map(Object.values(WINDOWS).map((kind) => [kind.origin, kind.entry])),
    ),
  );
  await lockSession(session.defaultSession);
  // The table is filled once the router exists: the handlers deliver through it and the windows register with it.
  const main = unbuilt("main");
  const ownName = computerNameOnce(); // read on first use, then the one value `app:info` answers
  const router = createRouter({ main, link: unbuilt("link") });
  router.install(ipcMain);
  const windows = createWindows({ hidden: options.hidden ?? false, router });
  const system = electronSystem();
  Object.assign(
    main,
    createMainHandlers({
      windows,
      system,
      prefs: createPrefs(join(app.getPath("userData"), "prefs.json")),
      router,
    }),
    {
      appInfo: async () => ({
        name: app.getName(),
        version: app.getVersion(),
        computerName: await ownName(),
      }),
    },
  );

  const window = await windows.showMain();
  return { window, router, windows, system };
}
