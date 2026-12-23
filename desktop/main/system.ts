import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  Menu,
  type MenuItemConstructorOptions,
  nativeTheme,
  shell,
  type WebContents,
  WebContentsView,
  webContents,
} from "electron";
import type { LoginItem, MenuEntry, MenuLeaf, System } from "./handlers.ts";

/** The window that holds the page `id` (its contents' id), or undefined when it is gone. */
function windowOf(id: number): BrowserWindow | undefined {
  const contents = webContents.fromId(id);
  return contents === undefined
    ? undefined
    : (BrowserWindow.fromWebContents(contents) ?? undefined);
}

/** The platform's three words for the login item: `not-found` is what a login item that was never made reports. */
const loginItem = (): LoginItem => {
  const { status } = app.getLoginItemSettings();
  return status === "enabled" || status === "requires-approval" ? status : "not-registered";
};

/**
 * The template of a menu: a separator for `null`, a submenu for an entry with `items`, an entry
 * that is off shown off, one that says whether it is chosen with the system's check or without it, and `choose` told the index of each entry that is clicked, counted as
 * `System.popMenu` counts (in order, a submenu's own in place of the submenu).
 */
export function menuTemplate(
  entries: MenuEntry[],
  choose: (index: number) => void,
): MenuItemConstructorOptions[] {
  let index = 0;
  const build = (entry: MenuLeaf | null): MenuItemConstructorOptions => {
    const at = index++;
    return entry === null
      ? { type: "separator" }
      : {
          label: entry.label,
          enabled: entry.enabled,
          ...(entry.checked !== undefined && { type: "checkbox", checked: entry.checked }),
          click: () => choose(at),
        };
  };
  return entries.map((entry) =>
    entry !== null && "items" in entry
      ? { label: entry.label, enabled: entry.enabled, submenu: entry.items.map(build) }
      : build(entry),
  );
}

/** Electron's word for each appearance. */
const THEMES = { System: "system", Light: "light", Dark: "dark" } as const;

// HEIC and TIFF are the ones `picture:convert` turns into a PNG for the page.
const IMAGES = {
  name: "Images",
  extensions: ["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "heic", "heif", "tif", "tiff"],
};

/** A point a page asked for, brought inside a window whose content is `size` wide and high: a menu never opens beyond the window. */
export function withinWindow(
  at: { x: number; y: number },
  [width, height]: [number, number],
): { x: number; y: number } {
  return { x: Math.min(at.x, width), y: Math.min(at.y, height) };
}

/**
 * A point of the page `contents`, as `window` has it: the page's view sits where the host window lays it, 46 points lower under a strip
 * (#571), and a menu is placed from the window's own corner. A page that is the window's own, or a window with no view, is not moved.
 */
export function inWindow(
  window: BrowserWindow,
  contents: WebContents,
  at: { x: number; y: number },
): { x: number; y: number } {
  const view = window.contentView.children.find(
    (child): child is WebContentsView =>
      child instanceof WebContentsView && child.webContents === contents,
  );
  const { x, y } = view?.getBounds() ?? { x: 0, y: 0 };
  return { x: at.x + x, y: at.y + y };
}

/** Where a menu a page asked for opens: its point `at` in the window's own corner, never beyond the window's content. */
export function menuPoint(
  window: BrowserWindow,
  contents: WebContents,
  at: { x: number; y: number },
): { x: number; y: number } {
  return withinWindow(inWindow(window, contents, at), window.getContentSize() as [number, number]);
}

/**
 * What Electron does for a page, as the handlers' `System`: the dialogs sheet on the asking window
 * (design 3.5), the menu pops at the page's `at` when it sends one, else where the pointer is, and `openExternal` is given an address the
 * main process has already checked (`checkedLink`), never a page's string.
 */
export function electronSystem(): System {
  return {
    openInBrowser: (url) => shell.openExternal(url),
    writeText: (text) => clipboard.writeText(text),
    showEmoji: () => app.showEmojiPanel(),
    async pickFiles(id, purpose) {
      const window = windowOf(id);
      if (window === undefined) return [];
      const { filePaths } = await dialog.showOpenDialog(window, {
        properties: purpose === "picture" ? ["openFile"] : ["openFile", "multiSelections"],
        ...(purpose === "picture" ? { filters: [IMAGES] } : {}),
      });
      return filePaths;
    },
    async pickSavePath(id, name) {
      const window = windowOf(id);
      if (window === undefined) return undefined;
      const { filePath } = await dialog.showSaveDialog(window, { defaultPath: name });
      return filePath === "" ? undefined : filePath;
    },
    previewFile: (id, path, name) => windowOf(id)?.previewFile(path, name),
    closePreview(id) {
      // A preview is also closed as its window ends, when the window may be past any call.
      const window = windowOf(id);
      if (window !== undefined && !window.isDestroyed()) window.closeFilePreview();
    },
    print: (id) =>
      new Promise((resolve) => {
        const window = windowOf(id);
        if (window === undefined) return resolve();
        // The callback runs when the job has ended, was cancelled or failed.
        window.webContents.print({}, () => resolve());
      }),
    secureInput: (on) => app.setSecureKeyboardEntryEnabled(on),
    popMenu: (id, entries, at) =>
      new Promise((resolve) => {
        const contents = webContents.fromId(id);
        const window = windowOf(id);
        if (contents === undefined || window === undefined) return resolve(null);
        const menu = Menu.buildFromTemplate(menuTemplate(entries, resolve));
        // The callback runs when the menu closes, after a choice too: the first answer stands.
        menu.popup({
          window,
          ...(at && menuPoint(window, contents, at)),
          callback: () => setImmediate(() => resolve(null)),
        });
      }),
    loginItem,
    setLoginItem(on) {
      app.setLoginItemSettings({ openAtLogin: on });
      return loginItem();
    },
    appearance(value) {
      nativeTheme.themeSource = THEMES[value];
    },
    async askReopen(threads) {
      // A box of its own, not a sheet: the question is the app's, at its start or as its main window comes back, not a window's.
      const { response } = await dialog.showMessageBox({
        type: "question",
        message: `Reopen ${threads} thread ${threads === 1 ? "window" : "windows"}?`,
        buttons: ["Reopen", "Start without them"],
        defaultId: 0,
        cancelId: 1,
      });
      return response === 0;
    },
  };
}
