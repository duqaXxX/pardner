/**
 * The menu bar item, its panel and the app's life with no window (P10 design 4.1, 4.7), in real
 * windows with the item replaced by `tray.ts`'s. The panel is shown transparent and without the
 * keys, so that the run takes nothing from the Mac's owner.
 */
import { app, BrowserWindow, nativeTheme, powerMonitor, screen, systemPreferences } from "electron";
import { WINDOWS } from "../../../../app/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { MAC_APPEARANCE, MAC_POWER } from "../../../../desktop/main/os/menu-bar.ts";
import { createWindow } from "../../../../desktop/main/window.ts";
import { createWindows } from "../../../../desktop/main/windows.ts";
import { pairWindows, watchStub } from "../app-windows.ts";
import { load, NAMES, nameOf } from "../menu-images.ts";
import { mac, power, trays } from "../tray.ts";
import { waitFor } from "../wait.ts";

/** What Electron loads of an image: its size in points, its scales, whether it is a template, its colours. */
const read = (name: string) => {
  const image = load(name);
  const { width, height } = image.getSize();
  const pixels = image.toBitmap({ scaleFactor: 2 });
  const colours = new Set<string>();
  // BGRA: the opaque pixels alone, since an edge's colour is rounded with its alpha.
  for (let at = 0; at < pixels.length; at += 4)
    if (pixels[at + 3] === 255)
      colours.add(
        [pixels[at + 2], pixels[at + 1], pixels[at]]
          .map((part) => (part ?? 0).toString(16).padStart(2, "0"))
          .join(""),
      );
  return {
    size: [width, height],
    scales: image.getScaleFactors(),
    template: image.isTemplateImage(),
    colours: [...colours].sort(),
  };
};

export default async function (running: Running) {
  const { windows, router } = running;
  const panel = windows.panel();
  await waitFor("the panel's load", () => !panel.webContents.isLoading());
  const panels = BrowserWindow.getAllWindows().filter(
    (w) => w.webContents.getURL() === "app://menu-panel/",
  );
  // Wherever the scenario reads them, the windows beside the panel are main windows.
  const mains = () => BrowserWindow.getAllWindows().filter((w) => w !== panel);
  const page = (window: BrowserWindow, script: string) =>
    window.webContents.executeJavaScript(script);
  const item = () => trays.at(-1) as (typeof trays)[number];
  const looks = () => ({ image: nameOf(item().image), title: item().title });
  const start = {
    made: panels.length,
    same: panels[0] === panel && windows.panel() === panel,
    visible: panel.isVisible(),
    size: panel.getContentSize(),
    resizable: panel.isResizable(),
    movable: panel.isMovable(),
    items: trays.length,
    oneByOne: item().oneByOne,
    // The stored setting is the app's theme from the start.
    theme: nativeTheme.themeSource,
    ...looks(),
  };
  const images = Object.fromEntries(NAMES.map((name) => [name, read(name)]));

  // The product's own run: not hidden, so only the panel's own rules keep it unshown and awake.
  const shown = createWindow({
    kind: "menu-panel",
    size: WINDOWS["menu-panel"].size as { width: number; height: number },
    hidden: false,
    router,
  });
  await new Promise<void>((resolve) => shown.window.once("ready-to-show", () => resolve()));
  await shown.loaded;
  const unhidden = {
    visible: shown.window.isVisible(),
    throttling: shown.window.webContents.getBackgroundThrottling(),
  };
  shown.window.destroy();

  const tell = async (face: string, waiting: number) => {
    await page(
      panel,
      `host.panelState({ face: "${face}", waiting: ${waiting}, canCreate: true }).then(() => true)`,
    );
    return looks();
  };
  const faces = [await tell("waiting", 3), await tell("running", 0), await tell("idle", 0)];
  await tell("waiting", 3);
  // The Mac turns dark and says so: the item is drawn again with no new state.
  mac.dark = true;
  mac.changed();
  const dark = looks();
  // And back with nothing said, as a notification held while the app is not active: the next draw reads it.
  mac.dark = false;
  const unsaid = { before: looks().image, after: (await tell("waiting", 3)).image };

  // The app's own item turns on the real clock, and stops for the lock and the sleep the app hears.
  const turned = () => waitFor("the arc's fourth frame", () => looks().image === "working-light-3");
  const stoppedBy = async (stop: () => void, end: () => void) => {
    await turned();
    stop();
    const still = looks().image;
    end();
    return still;
  };
  await tell("working", 0);
  const turns = {
    locked: await stoppedBy(
      () => powerMonitor.emit("lock-screen"),
      () => powerMonitor.emit("unlock-screen"),
    ),
    asleep: await stoppedBy(
      () => power.suspend(),
      () => power.resume(),
    ),
    reducedMotion: await stoppedBy(
      () => {
        mac.reducedMotion = true;
        mac.changed();
      },
      () => {
        mac.reducedMotion = false;
        mac.changed();
      },
    ),
  };
  // A key of the owner in a page of the app ends a lock whose end macOS did not announce; one a script makes does not.
  await turned();
  powerMonitor.emit("lock-screen");
  // The keys the main process hears of the page, which alone reach the lock: a script's DOM event is none of them.
  const typed: string[] = [];
  const released = new Promise<void>((resolve) => {
    running.window.webContents.on("input-event", (_event, { type }) => {
      if (/key|char/i.test(type)) typed.push(type);
      if (type === "keyUp") resolve();
    });
  });
  await page(
    running.window,
    "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); 0",
  );
  for (const type of ["keyDown", "keyUp"] as const)
    running.window.webContents.sendInputEvent({ type, keyCode: "Shift" });
  await released;
  const keys = [...typed];
  await turned();
  await tell("waiting", 3);

  // What the product reads is the Mac's own, whatever theme the app is under.
  const underTheme = (theme: "light" | "dark") => {
    nativeTheme.themeSource = theme;
    return MAC_APPEARANCE.dark();
  };
  const [underLight, underDark] = [underTheme("light"), underTheme("dark")];
  nativeTheme.themeSource = "light";
  // And what it listens to, in place of the system's own subscription.
  const heard: string[] = [];
  const subscribe = systemPreferences.subscribeNotification;
  systemPreferences.subscribeNotification = (event, callback) => {
    heard.push(String(event));
    callback(String(event), {}, "");
    return 0;
  };
  MAC_APPEARANCE.watch(() => heard.push("changed"));
  systemPreferences.subscribeNotification = subscribe;
  const slept: string[] = [];
  MAC_POWER.watch(
    () => slept.push("suspended"),
    () => slept.push("resumed"),
  );
  powerMonitor.emit("suspend");
  powerMonitor.emit("resume");
  const system = { same: underLight === underDark, heard, slept };

  // From here the panel can be shown: transparent, and without the keys.
  panel.setOpacity(0);
  panel.show = () => panel.showInactive();
  const area = screen.getPrimaryDisplay().workArea;
  const icon = { x: area.x + Math.round(area.width / 2), y: area.y - 24, width: 30, height: 24 };
  item().bounds = icon;
  const click = () => {
    item().emit("click");
    return panel.isVisible();
  };
  const opened = click();
  const place = { at: panel.getPosition(), expected: [icon.x + 15 - 145, area.y] };
  const clickedAgain = click();
  click();
  panel.emit("blur");
  const blurred = panel.isVisible();
  click();
  panel.close();
  const closed = { destroyed: panel.isDestroyed(), visible: panel.isVisible() };
  click();
  await page(panel, "host.closeWindow().then(() => true)");
  const pageClosed = { destroyed: panel.isDestroyed(), visible: panel.isVisible() };

  click();
  await page(panel, "host.fitWindow({ height: 300 }).then(() => true)");
  const fitted = { size: panel.getContentSize(), top: panel.getPosition()[1] === area.y };
  const toggles = { opened, place, clickedAgain, blurred, closed, pageClosed, fitted };

  // No Settings opens before a pairing is read in the run.
  await page(panel, 'host.openWindow({ content: { kind: "settings" } }).then(() => true)');
  const beforePairing = mains().length;
  // Nor before the link says its first phase: windows of their own that heard none.
  const unheard = createWindows({
    hidden: true,
    router,
    secureInput: () => {},
    watch: watchStub(),
  });
  await unheard.open({ kind: "settings", pane: "General" });
  const beforeAnyPhase = mains().length;

  // A press in the panel that opens a window closes it.
  await pairWindows(running);
  await page(panel, "host.showMain({}).then(() => true)");
  const byShowMain = panel.isVisible();
  click();
  await page(panel, 'host.openWindow({ content: { kind: "settings" } }).then(() => true)');
  const bySettings = panel.isVisible();
  for (const window of BrowserWindow.getAllWindows())
    if (window.webContents.getURL() === "app://settings/") window.destroy();

  // The setting: off destroys the item and keeps the panel's window; on makes one with the state of then.
  const set = (change: string) => page(running.window, `host.setPrefs(${change}).then(() => true)`);
  click();
  await set("{ menuBarItem: false }");
  const off = {
    destroyed: item().destroyed,
    panel: { destroyed: panel.isDestroyed(), visible: panel.isVisible() },
  };
  await page(
    panel,
    'host.panelState({ face: "waiting", waiting: 2, canCreate: true }).then(() => true)',
  );
  await set("{ menuBarItem: true }");
  // The app's Dark is the native menus' too, and the item keeps the Mac's light.
  await set('{ appearance: "Dark" }');
  const on = { items: trays.length, theme: nativeTheme.themeSource, ...looks() };
  await set('{ appearance: "Light" }');
  const lightAgain = nativeTheme.themeSource;

  // The page's process gone: the page is loaded again, and its messages are heard as before.
  const reloaded = new Promise<void>((resolve) =>
    panel.webContents.once("did-finish-load", () => resolve()),
  );
  panel.webContents.forcefullyCrashRenderer();
  await reloaded;
  const afterCrash = await tell("running", 0);

  // Closing the main window leaves the app, which the Dock and a second launch show again.
  let quitAsked = false;
  app.on("before-quit", () => {
    quitAsked = true;
  });
  const closeMain = () =>
    new Promise<void>((resolve) => {
      const [main] = mains();
      // A turn more: the closed window holds the main window's name until then, and no person's click comes sooner.
      main?.once("closed", () => setImmediate(resolve));
      main?.close();
    });
  const reopened = async (event: () => void) => {
    await closeMain();
    const closed = mains().length === 0;
    event();
    await waitFor("the main window", () => mains().length === 1);
    await waitFor("its load", () => mains()[0]?.webContents.isLoading() === false);
    return closed;
  };
  const activate = await reopened(() => app.emit("activate", {}, false));
  const second = await reopened(() => app.emit("second-instance", {}, [], "", null));

  // On the one main window: what each event does to it, recorded in place of the system.
  const [main] = mains() as [BrowserWindow];
  const done: string[] = [];
  main.focus = () => void done.push("focus");
  main.restore = () => void done.push("restore");
  app.emit("activate", {}, true);
  const onScreen = [...done];
  main.isMinimized = () => true;
  app.emit("activate", {}, false);
  const minimised = [...done];

  // Leaving the paired screen with the main window closed shows it.
  const says = windows.phase.bind(windows);
  const after = (phase: Parameters<typeof says>[0]) => {
    says(phase);
    return mains().length;
  };
  says({ is: "paired" });
  await closeMain();
  const starting = after({ is: "starting" });
  const paired = after({ is: "paired" });
  const left = after({ is: "removed" });
  await waitFor("its load", () => mains()[0]?.webContents.isLoading() === false);
  await closeMain();
  const notFromPaired = after({ is: "unpaired" });
  says({ is: "paired" });
  const faulted = after({ is: "fault", kind: "failed", advice: "Retry." });
  await waitFor("its load", () => mains()[0]?.webContents.isLoading() === false);
  // A main window that the leaving made while the key is shown has its protection (P9 design 4.4).
  says({ is: "paired" });
  await closeMain();
  says({ is: "sheet", context: "c" });
  const sheet = (mains()[0] as BrowserWindow).isContentProtected();
  await waitFor("its load", () => mains()[0]?.webContents.isLoading() === false);
  says({ is: "paired" });
  const [open] = mains() as [BrowserWindow];
  done.length = 0;
  open.focus = () => void done.push("focus");
  says({ is: "unpaired" });
  const kept = { windows: mains().length, done: [...done] };

  // A paired screen again, for the quit below to leave.
  says({ is: "paired" });

  // The last window of all gone does not end the app either: Electron would ask to quit as it goes.
  await closeMain();
  await new Promise<void>((resolve) => {
    panel.once("closed", () => setImmediate(resolve));
    panel.destroy();
  });
  const noWindow = { windows: BrowserWindow.getAllWindows().length, quitAsked };
  // A click on the icon while a quit has taken the panel's window and not yet the item.
  let clickAfterPanel = "returned";
  try {
    item().emit("click");
  } catch (error) {
    clickAfterPanel = String(error);
  }
  // Once a quit is asked nothing shows the main window again: not the Dock, a second launch or a phase.
  windows.quitting();
  app.emit("activate", {}, false);
  app.emit("second-instance", {}, [], "", null);
  says({ is: "unpaired" });
  const quitting = BrowserWindow.getAllWindows().length;
  return {
    quitting,
    start,
    images,
    unhidden,
    faces,
    dark,
    unsaid,
    turns,
    keys,
    system,
    lightAgain,
    toggles,
    beforePairing,
    beforeAnyPhase,
    presses: { byShowMain, bySettings },
    off,
    on,
    afterCrash,
    life: { activate, second, onScreen, minimised },
    noWindow,
    clickAfterPanel,
    leaving: { starting, paired, left, notFromPaired, faulted, sheet, kept },
  };
}
