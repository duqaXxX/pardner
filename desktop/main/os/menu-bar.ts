/**
 * The menu bar item and its panel (P10 design 4.1, 4.7). A panel's window is made hidden at the
 * app's start, or as its person is added, and kept until the app quits, with the item or without it:
 * its page holds the model of the icon's count and of the notifications. So its close only hides it,
 * and a page whose process is gone is loaded again. Each person of the app has a panel, and the item
 * opens the one in use's (persons design, P5). While a session works the item's arc turns, on a timer
 * this file alone owns.
 */
import { join } from "node:path";
import {
  type BrowserWindow,
  type NativeImage,
  nativeImage,
  powerMonitor,
  type Rectangle,
  screen,
  systemPreferences,
  Tray,
} from "electron";
import { WINDOWS } from "../../../app/host-interface.ts";
import { logNotLoaded } from "../window.ts";
import type { createLock } from "./gate.ts";
import {
  imageName,
  type PanelState,
  panelPlace,
  titleOf,
  UNHEARD,
  WORKING_FRAMES,
} from "./menu-bar-look.ts";

/** The committed images, at the same place from here in a development run and in the pack. */
const IMAGES = join(import.meta.dirname, "..", "..", "build", "menu-bar");
/** One turn of the arc a second, as the panel's (`pd-board-turn`). */
const FRAME_MS = 1000 / WORKING_FRAMES;

/** What the item needs of Electron's `Tray`: a test run gives one that puts nothing in the Mac's menu bar. */
export interface TrayItem {
  setImage(image: NativeImage): void;
  setTitle(title: string): void;
  setIgnoreDoubleClickEvents(ignore: boolean): void;
  getBounds(): Rectangle;
  on(event: "click", listener: () => void): unknown;
  destroy(): void;
}

/** The Mac's own appearance, which the images with a dot or an arc follow: a test run gives one it can turn. */
export interface MacAppearance {
  dark(): boolean;
  /** Reduce Motion, under which the arc stands still. */
  reducedMotion(): boolean;
  /** Calls `changed` when macOS says it has changed. */
  watch(changed: () => void): void;
}

// Not `nativeTheme`, which follows the app's own Light or Dark once that is forced: the system's
// default stays the Mac's (read on Electron 45.6.1, 2026-12-11).
export const MAC_APPEARANCE: MacAppearance = {
  dark: () => systemPreferences.getUserDefault("AppleInterfaceStyle", "string") === "Dark",
  reducedMotion: () => systemPreferences.getAnimationSettings().prefersReducedMotion,
  watch: (changed) => {
    systemPreferences.subscribeNotification("AppleInterfaceThemeChangedNotification", () =>
      changed(),
    );
  },
};

/** The Mac's sleep, through which the arc stands still: a test run gives one it can say. */
export interface MacPower {
  watch(suspended: () => void, resumed: () => void): void;
}

export const MAC_POWER: MacPower = {
  watch: (suspended, resumed) => {
    powerMonitor.on("suspend", suspended);
    powerMonitor.on("resume", resumed);
  },
};

export interface MenuBar {
  /** Takes a panel's window as it is made: what keeps it alive is set on it. */
  keep(panel: BrowserWindow): void;
  /** The panel the item opens from here on; one open is hidden. */
  attach(panel: BrowserWindow): void;
  /** The panel's `panel:state`: the face and the count the item shows. */
  state(next: PanelState): void;
  /** The `menuBarItem` setting: off destroys the item, and the panel's window stays. */
  shown(on: boolean): void;
  hidePanel(): void;
  /** The app was asked to quit: the panel may close. */
  quitting(): void;
}

export function createMenuBar(
  lock: Pick<ReturnType<typeof createLock>, "get" | "watch">,
  tray: (image: NativeImage) => TrayItem = (image) => new Tray(image),
  mac: MacAppearance = MAC_APPEARANCE,
  power: MacPower = MAC_POWER,
): MenuBar {
  // Until the first `panel:state` nothing is known of the link.
  let state: PanelState = UNHEARD;
  let item: TrayItem | undefined;
  let panel: BrowserWindow | undefined;
  let quit = false;
  let asleep = false;
  let turning: NodeJS.Timeout | undefined;
  let frame = 0;
  // The frames of one appearance, read once: the arc asks for one an eighth of a second.
  let arc: { dark: boolean; frames: NativeImage[] } | undefined;

  const load = (name: string) => nativeImage.createFromPath(join(IMAGES, `${name}.png`));
  // Read at every draw: macOS may hold its notification of a change while the app is not active.
  const image = () => {
    const dark = mac.dark();
    if (state.face !== "working") return load(imageName(state.face, dark));
    if (arc?.dark !== dark) {
      const frames = Array.from({ length: WORKING_FRAMES }, (_, at) =>
        load(imageName("working", dark, at)),
      );
      arc = { dark, frames };
    }
    return arc.frames[frame] as NativeImage;
  };
  // The one place the arc's turn starts and stops: it runs only while it can be seen to turn.
  const draw = () => {
    const turns =
      item !== undefined &&
      state.face === "working" &&
      lock.get() !== "locked" &&
      !asleep &&
      !quit &&
      !mac.reducedMotion();
    if (turns) {
      turning ??= setInterval(() => {
        frame = (frame + 1) % WORKING_FRAMES;
        draw();
      }, FRAME_MS);
    } else {
      clearInterval(turning);
      turning = undefined;
      frame = 0;
    }
    item?.setImage(image());
  };
  // The mascot beside a dot or an arc is black or white by the Mac's appearance, which may change under it.
  mac.watch(draw);
  lock.watch(draw);
  power.watch(
    () => {
      asleep = true;
      draw();
    },
    () => {
      asleep = false;
      draw();
    },
  );

  const hidePanel = () => {
    if (panel !== undefined && !panel.isDestroyed()) panel.hide();
  };
  const toggle = () => {
    // A quit destroys the panel's window while the item is still there to be clicked.
    if (panel === undefined || panel.isDestroyed() || item === undefined) return;
    if (panel.isVisible()) return panel.hide();
    const icon = item.getBounds();
    const [width = 0] = panel.getSize();
    const { x, y } = panelPlace(icon, width, screen.getDisplayMatching(icon).workArea);
    panel.setPosition(x, y);
    panel.show();
  };

  return {
    attach(window) {
      if (panel !== window) hidePanel();
      panel = window;
    },
    keep(window) {
      window.on("close", (event) => {
        if (quit) return;
        event.preventDefault();
        window.hide();
      });
      window.on("blur", () => window.hide());
      const url = `${WINDOWS["menu-panel"].origin}/`;
      window.webContents.on("render-process-gone", () => {
        // On a turn of its own, past the end of the process that is being told of.
        setImmediate(() => {
          if (!quit && !window.isDestroyed())
            window.loadURL(url).catch(logNotLoaded("the menu bar panel"));
        });
      });
    },
    state(next) {
      state = next;
      draw();
      item?.setTitle(titleOf(state));
    },
    shown(on) {
      if (on === (item !== undefined)) return;
      if (!on) {
        item?.destroy();
        item = undefined;
        draw();
        hidePanel();
        return;
      }
      item = tray(image());
      // Each click of two in a row is one: the second closes what the first opened.
      item.setIgnoreDoubleClickEvents(true);
      item.on("click", toggle);
      item.setTitle(titleOf(state));
      draw();
    },
    hidePanel,
    quitting() {
      quit = true;
      draw();
    },
  };
}
