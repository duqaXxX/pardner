import { dirname, join } from "node:path";
import {
  app,
  type BrowserWindow,
  ipcMain,
  Menu,
  type NativeImage,
  Notification,
  powerMonitor,
  protocol,
  session,
  systemPreferences,
  type UtilityProcess,
  utilityProcess,
} from "electron";
import { WINDOWS } from "../../app/host-interface.ts";
import {
  createDrafts,
  followingPhases,
  forgettingRemovals,
} from "../../app/main/composer-drafts.ts";
import { createSetups } from "../../app/main/composer-setup.ts";
import { createStarts } from "../../app/main/composer-start.ts";
import type { PolicyName } from "../../app/main/content-policy.ts";
import { createLinkClient } from "../../app/main/link-client.ts";
import { createRouter, type Router, unbuilt } from "../../app/main/router.ts";
import { readNoteId } from "../../app/note-id.ts";
import manifest from "../package.json" with { type: "json" };
import { spawnSwap, startAppUpdate } from "./app-swap.ts";
import { markingBeside } from "./beside.ts";
import { computerNameOnce, userNameOnce } from "./computer-name.ts";
import { keepingDetached } from "./detached.ts";
import { createMainHandlers, prefsWriter, type System } from "./handlers.ts";
import { lockContents, lockSession } from "./lockdown.ts";
import { type AppMenu, createAppMenu } from "./os/app-menu.ts";
import { createLock, mayAnswer } from "./os/gate.ts";
import { createMenuBar, type MacAppearance, type TrayItem } from "./os/menu-bar.ts";
import { createNotifications, type NotificationMaker } from "./os/notifications.ts";
import { createPictures } from "./pictures.ts";
import { createPrefs } from "./prefs.ts";
import { createPreviews } from "./previews.ts";
import { pagesHandler } from "./scheme.ts";
import { electronSystem } from "./system.ts";
import { UPDATE_KEYS } from "./update-keys.ts";
import { appBuild, createVersions, UPDATES_NOTICE } from "./versions.ts";
import { logNotLoaded } from "./window.ts";
import { createWindows } from "./windows.ts";

// The link's entry: the TypeScript file in a development run, the compiled one in the pack, which
// keeps the layout `tsc` gives it (`app/` beside `src/`).
const LINK_ENTRY = import.meta.filename.endsWith(".ts")
  ? join(import.meta.dirname, "..", "..", "app", "link", "main.ts")
  : join(import.meta.dirname, "..", "link", "app", "link", "main.js");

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
  /** The menu bar item, in place of Electron's: a test puts nothing in the Mac's menu bar. */
  tray?: (image: NativeImage) => TrayItem;
  /** The Mac's appearance, in place of the system's: a test turns it and changes no setting. */
  macAppearance?: MacAppearance;
  /** The notifications, in place of Electron's: a test shows none and asks macOS for nothing. */
  notifications?: NotificationMaker;
  /** The keys an update's manifest may be signed by, in place of the carried ones: a test carries none, so it asks GitHub for nothing. */
  updateKeys?: readonly string[];
}

/** Electron's notifications. The first use of any of the three asks macOS for the permission to show them. */
const ELECTRON_NOTIFICATIONS: NotificationMaker = {
  make: (options) => new Notification(options),
  history: () => Notification.getHistory(),
  remove: (ids) => Notification.remove(ids),
};

export interface Running {
  window: BrowserWindow;
  /** Delivers the events of the contract: the main process's own, and the link's. */
  router: Router;
  /** The link's process, the last one forked; for tests. */
  linkProcess(): UtilityProcess | undefined;
  /** The windows, for tests. */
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
  // The commit a development app was packed from; a release's manifest has none.
  const build = appBuild(manifest);
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return undefined;
  }
  // From the lock on, a second launch is heard, also while the window is still loading: with no
  // window yet there is nothing to raise, and a window that is loading shows itself when ready.
  let secondLaunch = () => {};
  app.on("second-instance", () => secondLaunch());
  // Closing every window leaves the app running: the menu bar item and the notifications are the
  // app too (P10 design 4.7). Without a listener Electron quits.
  app.on("window-all-closed", () => {});
  // Chromium's resolver answers nothing: a script's name lookups (WebRTC, dns-prefetch) end here. `^NOTFOUND` is the
  // value that fails a name before any resolver (net/base/host_mapping_rules.h, Chromium 156); the older `~NOTFOUND` is
  // an ordinary name now, which a remote `.local` ICE candidate sent over mDNS to the local network.
  app.commandLine.appendSwitch("host-resolver-rules", "MAP * ^NOTFOUND");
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
  // The lock as the app has heard it, which gates a notification's buttons (P10 design 4.6).
  const lock = createLock();
  app.on("web-contents-created", (_event, contents) => {
    lockContents(contents);
    contents.on("input-event", (_input, { type }) => lock.input(type));
  });
  // The files of Quick Look, under a folder the identifier names: what an earlier run left goes now.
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
  // The windows tell the drafts when a composer's window starts or ends or a thread's ends, and the held message when a set-up's does:
  // both are made below.
  const windows = createWindows({
    hidden: options.hidden ?? false,
    router,
    secureInput: (on) => system.secureInput(on),
    watch: {
      composer: (place) => drafts.refresh(place),
      threadEnded: (place) => drafts.rewritten(place),
      setupClosed: (id) => setups.step(id, "closed"),
      startClosed: (id) => starts.closed(id),
      ended: (id) => previews.close(id),
      paired: (on) => appMenu.paired(on),
      threads: (count) => appMenu.threadWindows(count),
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
  const starts = createStarts({ windows, drafts });
  const menuBar = createMenuBar(options.tray, options.macAppearance);
  const prefs = createPrefs(join(app.getPath("userData"), "prefs.json"));
  // In place of Electron's default menu, whose Reload drops typed text (P10 design 4.9).
  const appMenu: AppMenu = createAppMenu({
    set: (template) => Menu.setApplicationMenu(Menu.buildFromTemplate(template)),
    actions: {
      open: (content) => {
        windows.open(content).catch(logNotLoaded(`the ${content.kind} window`));
      },
      appearance: (appearance) => storePrefs({ appearance }),
      edit: (edit, window) => {
        const contents = (window as BrowserWindow | undefined)?.webContents;
        // With a panel of the system in front (a save panel's name field) no window of ours is.
        if (contents === undefined) {
          Menu.sendActionToFirstResponder(`${edit}:`);
          return;
        }
        // The native fields' history, and the composer's field's own, which its page runs.
        contents[edit]();
        router.deliverTo(contents.id, "window:edit", edit);
      },
      arrange: (front) => windows.arrange(front),
      find: () => {
        // A window that is still loading, or made by this press, loses an event sent to it, and its page is `inert` until its start cover goes.
        const open = router.has("main");
        windows
          .showMain()
          .then(({ webContents }) => {
            if (open && !webContents.isLoading())
              router.deliverTo(webContents.id, "window:find", undefined);
          })
          .catch(logNotLoaded("the main window"));
      },
    },
  });
  const storePrefs = prefsWriter({ prefs, router, menuBar, appMenu, system });
  void prefs.get().then(({ appearance }) => {
    system.appearance(appearance);
    appMenu.appearance(appearance);
  });
  powerMonitor.on("lock-screen", lock.locked);
  powerMonitor.on("unlock-screen", lock.unlocked);
  /** What a press on a notification opens: the app comes forward on the thread its id names, or on Settings, About for an update's. */
  const openThread = (id: string) => {
    if (id === UPDATES_NOTICE) {
      app.focus({ steal: true });
      windows.open({ kind: "settings", pane: "About" }).catch(logNotLoaded("the settings window"));
      return;
    }
    const place = readNoteId(id)?.place;
    if (!place) return;
    app.focus({ steal: true });
    windows.showMain({ kind: "main", ...place }).catch(logNotLoaded("the main window"));
  };
  const notifications = createNotifications({
    maker: options.notifications ?? ELECTRON_NOTIFICATIONS,
    enabled: prefs.get().then((stored) => stored.notifications),
    open: openThread,
    // A button answers from the notification only where `mayAnswer` says so; else it opens the app.
    press: (id, button) => {
      if (mayAnswer(lock.get(), router.latest("link:light")))
        router.deliver("notify:press", { id, button });
      else openThread(id);
    },
  });
  // The app's own update: the release app alone has one, and it is told to Settings through the versions.
  let appUpdate: Awaited<ReturnType<typeof startAppUpdate>>;
  const versions = createVersions({
    router,
    prefs,
    storePrefs,
    notify: (note) => notifications.show(note),
    pressApp: () => void appUpdate?.press(),
  });
  const updateKeys = options.updateKeys ?? UPDATE_KEYS;
  appUpdate = await startAppUpdate({
    identifier: manifest.identifier,
    // `Pardner.app/Contents/MacOS/Pardner`: the bundle is three folders up.
    bundle: dirname(dirname(dirname(app.getPath("exe")))),
    userData: app.getPath("userData"),
    keys: updateKeys,
    fetch,
    arch: process.arch,
    // The app quits only once the helper has started: a helper that could not start leaves the old version running.
    swap: async (paths) => {
      await spawnSwap(paths, process.pid);
      app.quit();
    },
    publish: (state) => versions.setAppUpdate(state),
  });
  // With no key carried there is nothing to verify a release with, so no request is made (a test run carries none).
  if (updateKeys.length > 0) void appUpdate?.check();
  Object.assign(
    main,
    createMainHandlers({
      windows,
      system,
      previews,
      pictures,
      prefs,
      router,
      drafts,
      setups,
      starts,
      menuBar,
      appMenu,
      notifications,
      versions,
    }),
    {
      appInfo: async () => ({
        name: app.getName(),
        version: app.getVersion(),
        ...(build !== undefined && { build }),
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
    // The drafts and the windows follow the phase; a link process coming back is
    // no pairing ending.
    router: {
      deliver: router.deliver,
      deliverTo: router.deliverTo,
      publishPhase: followingPhases(router, drafts, windows, versions),
    },
  });
  // A channel or a thread the link queued the removal of takes its drafts with it, a drop of the older history spares the
  // threads that have their own window, and a prompt says when the owner does not want to be asked before writing beside one.
  Object.assign(
    link,
    client.link,
    forgettingRemovals(client.link, drafts),
    keepingDetached(client.link, () => windows.detached()),
    markingBeside(client.link, prefs),
  );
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
  app.on("before-quit", () => {
    windows.quitting();
    menuBar.quitting();
  });

  const window = await windows.showMain();
  secondLaunch = () => windows.reveal();
  // A click on the Dock's icon with the main window closed or minimised.
  app.on("activate", () => {
    if (!windows.mainOnScreen()) windows.reveal();
  });
  // The panel is made at start, also with the item off and on a Mac not paired (P10 design 4.1).
  menuBar.attach(windows.panel());
  menuBar.shown((await prefs.get()).menuBarItem);
  return { window, router, windows, system, linkProcess: () => linkProcess };
}
