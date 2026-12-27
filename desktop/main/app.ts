import { dirname, join } from "node:path";
import {
  app,
  type BrowserWindow,
  dialog,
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
import {
  type AppUpdate,
  type ArgOf,
  type Content,
  NOT_ADDED,
  NOT_REMOVED,
  WINDOWS,
} from "../../app/host-interface.ts";
import { PREFS_FILE, WINDOWS_FILE } from "../../app/link/path.ts";
import type { PolicyName } from "../../app/main/content-policy.ts";
import { createMainHalf } from "../../app/main/main-half.ts";
import { createPersons, FIRST } from "../../app/main/persons.ts";
import { createPersonsMenu, removeAsked } from "../../app/main/persons-menu.ts";
import { personsPrefs } from "../../app/main/prefs-store.ts";
import { installRouters, type Router } from "../../app/main/router.ts";
import { readNoteId } from "../../app/note-id.ts";
import { nodeDisk } from "../link-node/disk.ts";
import { nodeTime } from "../link-node/time.ts";
import manifest from "../package.json" with { type: "json" };
import { spawnSwap, startAppUpdate } from "./app-swap.ts";
import { computerNameOnce, userNameOnce } from "./computer-name.ts";
import { keepingDetached } from "./detached.ts";
import { createMainHandlers, type MainTarget, prefsWriter, type System } from "./handlers.ts";
import { lockContents, lockSession } from "./lockdown.ts";
import { type AppMenu, createAppMenu } from "./os/app-menu.ts";
import { createLock, mayAnswer } from "./os/gate.ts";
import { createMenuBar, type MacAppearance, type MacPower, type TrayItem } from "./os/menu-bar.ts";
import { UNHEARD } from "./os/menu-bar-look.ts";
import { createNotifications, type NotificationMaker } from "./os/notifications.ts";
import { restartForScrollBar } from "./os/scroll-bar.ts";
import { createPictures } from "./pictures.ts";
import { createPrefs } from "./prefs.ts";
import { createPreviews } from "./previews.ts";
import { createQrCode } from "./qr-code.ts";
import { pagesHandler } from "./scheme.ts";
import { electronSystem } from "./system.ts";
import { UPDATE_KEYS } from "./update-keys.ts";
import { appBuild, createVersions, UPDATES_NOTICE } from "./versions.ts";
import { logNotLoaded } from "./window.ts";
import { createWindows } from "./windows.ts";
import { createWindowsFile, keepThreadWindows } from "./windows-file.ts";

// The link's entry: the TypeScript file in a development run, the compiled one in the pack, which
// keeps the layout `tsc` gives it (`app/` and `desktop/` beside `src/`).
const LINK_ENTRY = import.meta.filename.endsWith(".ts")
  ? join(import.meta.dirname, "..", "link-node", "main.ts")
  : join(import.meta.dirname, "..", "link", "desktop", "link-node", "main.js");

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
  /** The Mac's sleep, in place of the system's: a test says it and the Mac stays awake. */
  macPower?: MacPower;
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

/** `window`, `router`, `linkProcess` and `windows` are the person's who is in use at the start. */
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
  /** The persons, each with their link's process and windows, for tests, which switch between them as a press does. */
  persons: {
    current(): PersonRunning;
    all(): Iterable<PersonRunning>;
    switchTo(name: string): Promise<void>;
    add(): Promise<boolean>;
  };
}

/** What a test reads of one person, and drives of the switch. */
interface PersonRunning {
  name: string;
  phased: Promise<void>;
  linkProcess(): UtilityProcess | undefined;
  router: Router;
  windows: ReturnType<typeof createWindows>;
  drafts: ReturnType<typeof createMainHalf>["drafts"];
}

/**
 * Starts the app: every setting that must come before `ready`, then the session, the message
 * handlers, each person's link process and the window. Returns undefined in the second instance, which quits at once, and in a
 * first launch that restarts for the scroll bar. Call it from the entry's first turn, since the scheme is registered before
 * `ready`.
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
  // reads it as the process starts (measured 2026-12-07, `scroll-bar.window.ts`), so a launch that finds another value
  // restarts once, when packaged and in an Applications folder; run otherwise it keeps that bar until it quits.
  // Chromium's `OverlayScrollbar` is no way round it: it works only from the command line.
  if (
    restartForScrollBar({
      platform: process.platform,
      packaged: app.isPackaged,
      inApplications: () => app.isInApplicationsFolder(),
      read: (key) => systemPreferences.getUserDefault(key, "string"),
      write: (key, value) => systemPreferences.setUserDefault(key, "string", value),
      relaunch: (args) => app.relaunch({ args }),
      exit: () => app.exit(0),
    })
  )
    return undefined;
  protocol.registerSchemesAsPrivileged([
    { scheme: "app", privileges: { standard: true, secure: true } },
  ]);
  // The lock as the app has heard it, which gates a notification's buttons (P10 design 4.6) and stills the menu bar item's arc.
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
  // Each link's `init` takes it, a person's added later included. No `await` follows until the persons are made, which the
  // menu and the notifications ask for.
  const computerName = await ownName();
  const userData = app.getPath("userData");
  const menuBar = createMenuBar(lock, options.tray, options.macAppearance, options.macPower);
  // The first person's settings file, which holds what is common to every person (persons design, P6).
  const common = createPrefs(join(userData, PREFS_FILE));
  const settingsOf = personsPrefs(common);
  // In place of Electron's default menu, whose Reload drops typed text (P10 design 4.9). What it asks of windows and
  // settings, it asks of the person in use.
  const appMenu: AppMenu = createAppMenu({
    set: (template) => Menu.setApplicationMenu(Menu.buildFromTemplate(template)),
    actions: {
      open: (content) => {
        persons
          .current()
          .windows.open(content)
          .catch(logNotLoaded(`the ${content.kind} window`));
      },
      appearance: (appearance) => persons.current().storePrefs({ appearance }),
      edit: (edit, window) => {
        const { windows, router } = persons.current();
        // A thread's window is a host whose own page is the strip: the keys of Undo and Redo are for the tab shown.
        const front = window as BrowserWindow | undefined;
        const contents =
          front === undefined ? undefined : (windows.shownContents(front) ?? front.webContents);
        // With a panel of the system in front (a save panel's name field) no window of ours is.
        if (contents === undefined) {
          Menu.sendActionToFirstResponder(`${edit}:`);
          return;
        }
        // The native fields' history, and the composer's field's own, which its page runs.
        contents[edit]();
        router.deliverTo(contents.id, "window:edit", edit);
      },
      arrange: (front) => persons.current().windows.arrange(front),
      tabs: (action, front) => persons.current().windows.tabs(action, front),
      person: (name) => {
        persons.switchTo(name).catch(logNotLoaded("the main window"));
      },
      addPerson: () => {
        persons
          .add()
          .then((made) => {
            if (!made) dialog.showErrorBox("Pardner", NOT_ADDED);
          })
          .catch(logNotLoaded("the main window"));
      },
      find: () => {
        const { windows, router } = persons.current();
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
  void common.get().then(({ appearance }) => {
    system.appearance(appearance);
    appMenu.appearance(appearance);
  });
  powerMonitor.on("lock-screen", lock.locked);
  powerMonitor.on("unlock-screen", lock.unlocked);
  /**
   * The app comes forward on a window of `name`'s, who is switched to first (persons design, P4 and P5). While a recovery key is on
   * screen to be written down no switch is made, and the app comes forward on the key.
   */
  const openFor = async (
    name: string,
    target?: MainTarget | Extract<Content, { kind: "settings" }>,
  ): Promise<void> => {
    const half = persons.get(name);
    if (half === undefined) return;
    app.focus({ steal: true });
    // The new main window of a switch is made with it, so that its page pulls it as it starts.
    const opened = target?.kind === "main" ? target : undefined;
    if (opened) half.target = opened;
    half.latest = target;
    // Asked for the person in use too: the last ask wins over a switch on its way (persons design, P2).
    await persons.switchTo(name).finally(() => {
      // Nothing of a press whose switch was not made stays for a later one. A later press may have put its own.
      if (persons.current() === half) return;
      if (half.target === opened) half.target = undefined;
      if (half.latest === target) half.latest = undefined;
    });
    // Still waiting: no switch made a window with it. A later press may have put its own.
    const waiting = half.target === opened;
    if (waiting) half.target = undefined;
    if (persons.current() !== half) {
      if (persons.held()) persons.current().windows.reveal();
      return;
    }
    if (target?.kind === "settings") await half.windows.open(target);
    // With nothing to open it raises the window, out of the Dock too.
    else await half.windows.showMain(waiting ? opened : undefined);
  };
  /** What a press on a notification opens: the thread its id names, or Settings, About for an update's. */
  const openNote = (name: string, id: string) => {
    if (id === UPDATES_NOTICE) {
      openFor(name, { kind: "settings", pane: "About" }).catch(logNotLoaded("the settings window"));
      return;
    }
    const place = readNoteId(id)?.place;
    if (place) openFor(name, { kind: "main", ...place }).catch(logNotLoaded("the main window"));
  };
  const notifications = createNotifications({
    maker: options.notifications ?? ELECTRON_NOTIFICATIONS,
    // Asked on a later turn: the persons are made below, with these notifications.
    enabled: Promise.resolve()
      .then(() => Promise.all([...persons.all()].map((half) => half.prefs.get())))
      .then((all) => all.some((stored) => stored.notifications)),
    listed: (name) => persons.get(name) !== undefined,
    open: openNote,
    // A button answers from the notification only where `mayAnswer` says so, through its person's link and with no switch; else it
    // does what a press on the body does.
    press: (name, id, button) => {
      const router = persons.get(name)?.router;
      if (router && mayAnswer(lock.get(), router.latest("link:light")))
        router.deliver("notify:press", { id, button });
      else openNote(name, id);
    },
  });
  // The app's own update: the release app alone has one, and it is told to Settings through the versions.
  let appUpdate: Awaited<ReturnType<typeof startAppUpdate>>;

  // The persons' menu, in every person's pages and in the app's menu.
  const personsMenu = createPersonsMenu({
    disk: nodeDisk(),
    persons: () => persons,
    waiting: (name) => persons.get(name)?.waiting(),
    drawn: (rows) => appMenu.persons(rows),
  });

  /** One person's main half over their `folder`, with no link yet: `fork` starts it. */
  const personHalf = (name: string, folder: string, inUse: () => boolean) => {
    // The tables are filled once the router exists: the handlers deliver through it and the windows register with it.
    const half = createMainHalf((router) =>
      // The windows tell the drafts when a composer's window starts or ends or a thread's ends, and the held message when a set-up's does.
      createWindows({
        hidden: options.hidden ?? false,
        router,
        inUse,
        mainName: name === FIRST ? "main" : `main-${name}`,
        panelMade: (panel) => menuBar.keep(panel),
        // The secure keyboard entry is the whole app's: the person in use alone drives it.
        secureInput: (on) => {
          if (inUse()) system.secureInput(on);
        },
        watch: {
          composer: (place) => drafts.refresh(place),
          threadEnded: (place) => drafts.rewritten(place),
          setupClosed: (id) => setups.step(id, "closed"),
          startClosed: (id) => starts.closed(id),
          ended: (id) => previews.close(id),
          // The app has one menu, which follows the person in use alone.
          paired: (on) => {
            if (inUse()) appMenu.paired(on);
          },
          threads: (count) => {
            if (inUse()) appMenu.threadWindows(count);
          },
          pairing: (held) => kept.pairing(held),
          main: () => kept.shown(),
        },
      }),
    );
    const { main, router, windows, drafts, setups, starts, forkLink, phased } = half;
    const { end } = half;
    const prefs = settingsOf(router, name, () => createPrefs(join(folder, PREFS_FILE)));
    // The thread windows a quit saves and the next start offers to open again, as does a main window made again after the owner closed
    // it. The question is read off `system` when it is asked, so that a test replaces it.
    const kept = keepThreadWindows({
      file: createWindowsFile(join(folder, WINDOWS_FILE)),
      windows,
      ask: (threads) => system.askReopen(threads),
      start: inUse(),
    });
    // The menu bar item and the app menu follow the person in use. A panel tells its state only when it changes, so the last one is
    // kept for a switch to its person.
    let panelState: ArgOf<"panel:state"> | undefined;
    const itsMenuBar = {
      state: (state: ArgOf<"panel:state">) => {
        panelState = state;
        if (inUse()) menuBar.state(state);
        personsMenu.changed();
      },
      shown: menuBar.shown,
      hidePanel: menuBar.hidePanel,
    };
    const itsAppMenu = {
      canCreate: (on: boolean) => {
        if (inUse()) appMenu.canCreate(on);
      },
      appearance: appMenu.appearance,
    };
    // With two persons or more a notification says whose it is.
    const itsNotifications = notifications.view(name, () =>
      persons.size() > 1 ? personsMenu.label(name) : undefined,
    );
    const storePrefs = prefsWriter({ prefs, router, menuBar, appMenu, system });
    const versions = createVersions({
      router,
      prefs,
      storePrefs,
      notify: (note) => itsNotifications.show(note),
      pressApp: () => void appUpdate?.press(),
    });
    Object.assign(
      main,
      createMainHandlers({
        windows,
        switchFirst: (target) => (inUse() ? undefined : openFor(name, target)),
        system,
        previews,
        pictures,
        qrCode: createQrCode(),
        prefs,
        router,
        drafts,
        setups,
        starts,
        menuBar: itsMenuBar,
        appMenu: itsAppMenu,
        notifications: itsNotifications,
        versions,
        persons: {
          switchTo: (other) => persons.switchTo(other),
          add: () => persons.add(),
          // The page of the person in use is gone once another is on screen: a failure after that is said here.
          remove: (other) =>
            removeAsked(persons, other, personsMenu.label(other), (label) =>
              dialog.showErrorBox("Pardner", `${NOT_REMOVED} ${label}.`),
            ),
          tell: (who) => personsMenu.tell(name, who),
        },
      }),
      {
        appInfo: async () => ({
          version: app.getVersion(),
          ...(build !== undefined && { build }),
          computerName: await ownName(),
          userName: await fullName(),
        }),
      },
    );
    let linkProcess: UtilityProcess | undefined;
    return {
      name,
      /** What the new main window of a switch to this person is opened with. */
      target: undefined as MainTarget | undefined,
      /** What the latest press for this person asked for, since they were last left. */
      latest: undefined as Parameters<ReturnType<typeof createWindows>["front"]>[0] | undefined,
      /** Tells the menu bar item and the app menu what this person's panel last said. */
      showPanelState: () => {
        itsMenuBar.state(panelState ?? UNHEARD);
        itsAppMenu.canCreate(panelState?.canCreate ?? false);
      },
      router,
      windows,
      kept,
      prefs,
      storePrefs,
      phased,
      drafts,
      /** What waits for this person, as their panel last said. */
      waiting: () => panelState?.waiting,
      /** For a removal (persons design, P8, step 2). */
      end: () =>
        end({
          writers: () => [kept.end(), prefs.end()],
          dropped: () => windows.end(),
          exited: (link) => link?.exited(),
        }),
      linkProcess: () => linkProcess,
      appUpdate: (state: AppUpdate) => versions.setAppUpdate(state),
      fork: () =>
        forkLink({
          ...nodeTime,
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
            data: folder,
            set: manifest.identifier.endsWith(".dev") ? "dev" : "release",
            ownName: computerName,
          },
          versions,
          told: (phase) => personsMenu.phase(name, phase),
          // A drop of the older history spares the threads that have their own window.
          wrapped: (link) => keepingDetached(link, () => windows.detached()),
        }),
    };
  };
  // Every link has a process of its own here: none waits for another (persons design, P2).
  const persons = createPersons({
    disk: nodeDisk(),
    data: userData,
    half: personHalf,
    together: true,
    // Its panel reads, counts and notifies, as those made at the start.
    late: (half) => void half.windows.panel(),
    forgetFirst: () => common.forgetOwn(),
    unnotify: (name) => notifications.removeAll(name),
    changed: () => personsMenu.changed(),
    swap,
  });
  /** A switch on screen (persons design, P4): `from`'s windows give way to `to`'s. */
  async function swap(
    from: ReturnType<typeof personHalf>,
    to: ReturnType<typeof personHalf>,
    take: () => boolean,
  ): Promise<void> {
    from.latest = undefined;
    // Made here for a person added now.
    to.windows.panel();
    const { target } = to;
    to.target = undefined;
    const arriving = await to.windows.arrive(target);
    if (!take()) return arriving.drop();
    from.kept.away();
    const place = from.windows.mainPlace();
    // A switch that asks for a thread ends on screen, wherever the window it follows was.
    arriving.show(place && { ...place, minimized: place.minimized && target === undefined });
    from.windows.depart();
    // What the app has one of is told from the new person, once the old windows are gone.
    menuBar.attach(to.windows.panel());
    to.showPanelState();
    to.windows.takeOver();
    // The saved thread windows open over what was asked for, which comes in front again: the latest press's, where another has
    // followed the one that switched. In full screen they wait for the leave, and `thread-windows.ts` says what is in front then.
    to.kept.back(() => {
      if (to.latest) to.windows.front(to.latest);
    });
  }
  installRouters(ipcMain, () => [...persons.all()].map((half) => half.router));
  const updateKeys = options.updateKeys ?? UPDATE_KEYS;
  appUpdate = await startAppUpdate({
    identifier: manifest.identifier,
    // `Pardner.app/Contents/MacOS/Pardner`: the bundle is three folders up.
    bundle: dirname(dirname(dirname(app.getPath("exe")))),
    userData,
    keys: updateKeys,
    fetch,
    arch: process.arch,
    // The app quits only once the helper has started: a helper that could not start leaves the old version running.
    swap: async (paths) => {
      await spawnSwap(paths, process.pid);
      app.quit();
    },
    publish: (state) => persons.appUpdate(state),
  });
  // With no key carried there is nothing to verify a release with, so no request is made (a test run carries none).
  if (updateKeys.length > 0) void appUpdate?.check();
  persons.start();
  personsMenu.changed();
  powerMonitor.on("resume", () => persons.networkUp());
  // The quit waits for every link to give its stores back: the client kills one that does not in 5 s.
  let stopped = false;
  app.on("will-quit", (event) => {
    if (stopped) return;
    event.preventDefault();
    // And for the save of the thread windows: with no link process the stop is over at once, and the app would end before the write.
    void Promise.all([
      persons.stop(),
      ...[...persons.all()].map(({ kept }) => kept.leaving()),
    ]).then(() => {
      stopped = true;
      // On a turn of its own: with no link process the stop is over at once, still inside the quit
      // that was just prevented, where Electron ignores a second one.
      setImmediate(() => app.quit());
    });
  });

  // A window that cannot be closed refuses the quit too, so Command-Q, a logout and a restart make it
  // closable first. On every `before-quit`: the quit that `will-quit` puts off asks again.
  app.on("before-quit", () => {
    persons.quitting();
    // Of the person in use alone: no other has a window open, and a save of none would delete their `windows.json`.
    persons.current().kept.quitting();
    for (const { windows } of persons.all()) windows.quitting();
    menuBar.quitting();
  });

  const { windows, router, linkProcess } = persons.current();
  const window = await windows.showMain();
  secondLaunch = () => persons.current().windows.reveal();
  // A click on the Dock's icon with the main window closed or minimised.
  app.on("activate", () => {
    const current = persons.current().windows;
    if (!current.mainOnScreen()) current.reveal();
  });
  // The panels are made at start, also with the item off and on a Mac not paired (P10 design 4.1): each person's reads, counts and
  // notifies.
  for (const half of persons.all()) half.windows.panel();
  menuBar.attach(persons.current().windows.panel());
  menuBar.shown((await common.get()).menuBarItem);
  return { window, router, windows, system, linkProcess, persons };
}
