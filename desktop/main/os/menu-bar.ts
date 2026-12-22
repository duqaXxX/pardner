/**
 * The menu bar item and its panel (P10 design 4.1, 4.7). The panel's window is made hidden at the
 * app's start and kept until it quits, with the item or without it: its page holds the model of the
 * icon's count and of the notifications. So its close only hides it, and a page whose process is
 * gone is loaded again.
 */
import { join } from "node:path";
import {
  type BrowserWindow,
  type NativeImage,
  nativeImage,
  type Rectangle,
  screen,
  systemPreferences,
  Tray,
} from "electron";
import { WINDOWS } from "../../../app/host-interface.ts";
import { logNotLoaded } from "../window.ts";
import { imageName, type PanelState, panelPlace, titleOf } from "./menu-bar-look.ts";

/** The committed images, at the same place from here in a development run and in the pack. */
const IMAGES = join(import.meta.dirname, "..", "..", "build", "menu-bar");

/** What the item needs of Electron's `Tray`: a test run gives one that puts nothing in the Mac's menu bar. */
export interface TrayItem {
  setImage(image: NativeImage): void;
  setTitle(title: string): void;
  setIgnoreDoubleClickEvents(ignore: boolean): void;
  getBounds(): Rectangle;
  on(event: "click", listener: () => void): unknown;
  destroy(): void;
}

/** The Mac's own appearance, which the images with a dot follow: a test run gives one it can turn. */
export interface MacAppearance {
  dark(): boolean;
  /** Calls `changed` when macOS says it has changed. */
  watch(changed: () => void): void;
}

// Not `nativeTheme`, which follows the app's own Light or Dark once that is forced: the system's
// default stays the Mac's (read on Electron 45.6.1, 2026-12-11).
export const MAC_APPEARANCE: MacAppearance = {
  dark: () => systemPreferences.getUserDefault("AppleInterfaceStyle", "string") === "Dark",
  watch: (changed) => {
    systemPreferences.subscribeNotification("AppleInterfaceThemeChangedNotification", () =>
      changed(),
    );
  },
};

export interface MenuBar {
  /** Takes the panel's window, once it is made. */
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
  tray: (image: NativeImage) => TrayItem = (image) => new Tray(image),
  mac: MacAppearance = MAC_APPEARANCE,
): MenuBar {
  // Until the first `panel:state` nothing is known of the link.
  let state: PanelState = { face: "offline", waiting: 0, canCreate: false };
  let item: TrayItem | undefined;
  let panel: BrowserWindow | undefined;
  let quit = false;

  // Read at every draw: macOS may hold its notification of a change while the app is not active.
  const image = () =>
    nativeImage.createFromPath(join(IMAGES, `${imageName(state.face, mac.dark())}.png`));
  const draw = () => {
    item?.setImage(image());
    item?.setTitle(titleOf(state));
  };
  // The mascot beside a dot is black or white by the Mac's appearance, which may change under it.
  mac.watch(draw);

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
      panel = window;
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
    },
    shown(on) {
      if (on === (item !== undefined)) return;
      if (!on) {
        item?.destroy();
        item = undefined;
        hidePanel();
        return;
      }
      item = tray(image());
      // Each click of two in a row is one: the second closes what the first opened.
      item.setIgnoreDoubleClickEvents(true);
      item.on("click", toggle);
      item.setTitle(titleOf(state));
    },
    hidePanel,
    quitting() {
      quit = true;
    },
  };
}
