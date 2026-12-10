import { join } from "node:path";
import {
  app,
  BrowserWindow,
  ipcMain,
  powerMonitor,
  protocol,
  session,
  systemPreferences,
  type UtilityProcess,
  utilityProcess,
} from "electron";
import { WINDOWS } from "../host-interface.ts";
import manifest from "../package.json" with { type: "json" };
import { createDrafts, followingPhases, forgettingRemovals } from "./composer-drafts.ts";
import { createSetups } from "./composer-setup.ts";
import { computerNameOnce, userNameOnce } from "./computer-name.ts";
import { createMainHandlers, type System } from "./handlers.ts";
import { createLinkClient } from "./link-client.ts";
import { lockContents, lockSession } from "./lockdown.ts";
import { createPictures } from "./pictures.ts";
import { createPrefs } from "./prefs.ts";
import { createPreviews } from "./previews.ts";
import { createRouter, type Router, unbuilt } from "./router.ts";
import { type PolicyName, pagesHandler } from "./scheme.ts";
import { electronSystem } from "./system.ts";
import { createWindows } from "./windows.ts";

// The link's entry: the TypeScript file in a development run, the compiled one in the pack, which
// keeps the layout `tsc` gives it (`desktop/` beside `src/`).
const LINK_ENTRY = import.meta.filename.endsWith(".ts")
  ? join(import.meta.dirname, "..", "link", "main.ts")
  : join(import.meta.dirname, "..", "link", "desktop", "link", "main.js");

/** What a test run changes. The product starts with none, so nothing in a release build can. */
export interface Options {
  /** The data folder, in place of the one the app's identifier names. */
  userData?: string;
  /** The folder the previews' own is made in, in place of the system's temporary one. */
  temp?: string;
  /** The folder the scheme serves, in place of the built pages. */
  pages?: string;
  /** The layers of the content policy the scheme sends. */
  policy?: PolicyName;
  /** The window stays hidden and is not throttled in the background. */
  hidden?: boolean;
  /** The link's output is piped, for the run to read; the product discards it. */
  linkPiped?: boolean;
}

export interface Running {
  window: BrowserWindow;
  /** Delivers the events of the contract: the main process's own, and the link's. */
  router: Router;
  /** The link's process, the last one forked; for tests. */
  linkProcess(): UtilityProcess | undefined;
  /** The windows, for the menu bar item's panel (P10) and for tests. */
  windows: ReturnType<typeof createWindows>;
  /** What Electron does for a page; the handlers call its methods when they run, so a test replaces them. */
  system: System;
}

/**
 * Starts the app: every setting that must come before `ready`, then the session, the message
 * handlers, the link's process and the window. Returns undefined in the second instance, which quits at once. Call it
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
  // The files of Quick Look, under a folder the identifier names: what an earlier run left goes now, as the Swift app's.
  const system = electronSystem();
  const temp = options.temp ?? app.getPath("temp");
  const previews = createPreviews(join(temp, `${manifest.identifier}-viewer`), system);
  previews.sweep();
  app.on("will-quit", () => previews.sweep());
  // The conversions of pictures keep theirs beside it, swept alike.
  const pictures = createPictures(join(temp, `${manifest.identifier}-convert`));
  pictures.sweep();
  app.on("will-quit", () => pictures.sweep());
  app.on("will-quit", () => system.secureInput(false));
  // The Mac's name, one value for `app:info` and the link's `init`. The window waits for the link's
  // client, which needs it, so the lookup starts here, beside `ready`.
  const ownName = computerNameOnce();
  void ownName();
  const fullName = userNameOnce();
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
  // Filled by the link's client, which delivers through the router.
  const link = unbuilt("link");
  const router = createRouter({ main, link });
  router.install(ipcMain);
  // The windows tell the drafts when a composer's window starts or ends, and the held message when a set-up's does: both are made below.
  const windows = createWindows({
    hidden: options.hidden ?? false,
    router,
    secureInput: (on) => system.secureInput(on),
    watch: {
      composer: (place) => drafts.refresh(place),
      setupClosed: (id) => setups.step(id, "closed"),
      ended: (id) => previews.close(id),
    },
  });
  // The composer's drafts live here, in memory (P7 plan 5.5). Their send goes to the link as the page's own `channels:send` would.
  const drafts = createDrafts({
    router,
    send: async (from, message) => link.send(from, { message }),
    windowOpen: (place) => windows.composerOpen(place),
    closeWindow: (place) => windows.closeComposer(place),
  });
  const setups = createSetups({ windows, drafts });
  Object.assign(
    main,
    createMainHandlers({
      windows,
      system,
      previews,
      pictures,
      prefs: createPrefs(join(app.getPath("userData"), "prefs.json")),
      router,
      drafts,
      setups,
    }),
    {
      appInfo: async () => ({
        name: app.getName(),
        version: app.getVersion(),
        computerName: await ownName(),
        userName: await fullName(),
      }),
    },
  );

  let linkProcess: UtilityProcess | undefined;
  const client = createLinkClient({
    // The link gets no variable of this process: its data folder arrives in `init`. Electron takes an
    // empty `env` for none given and hands the child the whole of this one (measured 2026-12-08,
    // Electron 45.6.1), so it holds one variable, which nothing reads.
    fork: () => {
      linkProcess = utilityProcess.fork(LINK_ENTRY, [], {
        serviceName: "pardner-link",
        env: { PARDNER_LINK: "1" },
        stdio: options.linkPiped ? "pipe" : "ignore",
      });
      return linkProcess;
    },
    init: {
      data: app.getPath("userData"),
      set: manifest.identifier.endsWith(".dev") ? "dev" : "release",
      ownName: await ownName(),
    },
    // The drafts and the windows follow the phase, as the frozen app's composers follow the pairing's; a link process coming back is
    // no pairing ending.
    router: {
      deliver: router.deliver,
      deliverTo: router.deliverTo,
      publishPhase: followingPhases(router, drafts, windows),
    },
  });
  // A channel or a thread the link queued the removal of takes its drafts with it.
  Object.assign(link, client.link, forgettingRemovals(client.link, drafts));
  powerMonitor.on("resume", () => client.networkUp());
  // The quit waits for the link to give its stores back: the client kills one that does not in 5 s.
  let stopped = false;
  app.on("will-quit", (event) => {
    if (stopped) return;
    event.preventDefault();
    void client.stop().then(() => {
      stopped = true;
      // On a turn of its own: with no link process the stop is over at once, still inside the quit
      // that was just prevented, where Electron ignores a second one.
      setImmediate(() => app.quit());
    });
  });

  // A window that cannot be closed refuses the quit too, so Command-Q, a logout and a restart make it
  // closable first. On every `before-quit`: the quit that `will-quit` puts off asks again.
  app.on("before-quit", () => windows.quitting());

  const window = await windows.showMain();
  return { window, router, windows, system, linkProcess: () => linkProcess };
}
