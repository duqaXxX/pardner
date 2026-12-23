/** Where a test reaches a thread's own window: its page is a view over the host window, which `BrowserWindow` lists. */
import { type BrowserWindow, type WebContents, WebContentsView } from "electron";

/** The page of the thread a host window holds; the window's own page for a window that holds no view. */
export function pageOf(window: BrowserWindow): WebContents {
  const view = window.contentView.children.find(
    (child): child is WebContentsView => child instanceof WebContentsView,
  );
  return view?.webContents ?? window.webContents;
}
