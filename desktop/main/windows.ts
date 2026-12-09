import { createHash } from "node:crypto";
import type { BrowserWindow } from "electron";
import { type Content, WINDOWS, type WindowKind } from "../host-interface.ts";
import { createContentStore } from "./content-store.ts";
import type { MainTarget, Windows } from "./handlers.ts";
import type { Router } from "./router.ts";
import { createWindow } from "./window.ts";

/** The kinds that have one window: opening one again raises it and tells it its new content (the menu bar's panel is P10's). */
const ONE: ReadonlySet<WindowKind> = new Set(["main", "settings", "menu-panel"]);

/**
 * What tells one reply's window from another: its title and output, as Swift's `ReplyContent` is
 * `Hashable`. A digest, since the main process keeps no reply's text (design 3.1). In JSON, which
 * says where the title ends and keeps apart the halves of a character that UTF-8 would read alike.
 */
const replyOf = (content?: Content): string | undefined =>
  content?.kind === "reply"
    ? createHash("sha256")
        .update(JSON.stringify([content.title, content.output]))
        .digest("hex")
    : undefined;

/**
 * The windows of the app (design 3.1), by kind: one window of a kind in `ONE`, one of a reply for
 * its title and output, any number of the others. Each is made by `createWindow`, so each has the
 * same page process, lock-down and router registration. `showMain` also answers the main window,
 * which the app's start needs.
 */
export function createWindows(options: {
  hidden: boolean;
  router: Router;
}): Omit<Windows, "showMain"> & { showMain(target?: MainTarget): Promise<BrowserWindow> } {
  const { hidden, router } = options;
  const byId = new Map<number, BrowserWindow>();
  const one = new Map<WindowKind, BrowserWindow>();
  const replies = new Map<string, BrowserWindow>();
  const contents = createContentStore();

  const raise = (window: BrowserWindow) => {
    if (window.isMinimized()) window.restore();
    if (!hidden) window.show();
    window.focus();
  };
  const sizeOf = (kind: WindowKind, content?: Content) => {
    const size = WINDOWS[kind].size;
    if (!("share" in size)) {
      // A rename is narrower than the table's forms, as Swift's `NameSheet` is than its `ChannelSheet`.
      const rename = content?.kind === "form" && content.form.is === "rename";
      return rename ? { ...size, width: 420 } : size;
    }
    // A share of the main window's, as the Swift composer window was drawn.
    const main = WINDOWS.main.size as { width: number; height: number }; // a fixed size
    const open = one.get("main")?.getContentSize();
    const width = open?.[0] ?? main.width;
    const height = open?.[1] ?? main.height;
    return { width: Math.round(width * size.share), height: Math.round(height * size.share) };
  };

  async function show(kind: WindowKind, content?: Content): Promise<BrowserWindow> {
    const reply = replyOf(content);
    const have = reply === undefined ? one.get(kind) : replies.get(reply);
    if (have !== undefined) {
      // Opened again with other content: the page holds the old, so it is told to pull the new. A reply's window has its own.
      if (content !== undefined && reply === undefined) {
        contents.keep(have.webContents.id, content);
        router.deliverTo(have.webContents.id, "window:content-changed", undefined);
      }
      raise(have);
      return have;
    }
    const { window, loaded } = createWindow({
      kind,
      size: sizeOf(kind, content),
      hidden,
      router,
      content,
    });
    // Kept before the load, so that a second ask while this loads raises this window, and the page may pull at once.
    const id = window.webContents.id;
    byId.set(id, window);
    if (ONE.has(kind)) one.set(kind, window);
    if (reply !== undefined) replies.set(reply, window);
    if (content !== undefined) contents.keep(id, content);
    window.once("closed", () => {
      byId.delete(id);
      contents.drop(id);
      if (one.get(kind) === window) one.delete(kind);
      if (reply !== undefined) replies.delete(reply);
    });
    try {
      await loaded;
    } catch (error) {
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
    return window;
  }

  return {
    open: async (content) => void (await show(content.kind, content)),
    take: (id) => contents.take(id),
    fit(id, height) {
      const window = byId.get(id);
      if (window !== undefined) window.setContentSize(window.getContentSize()[0] ?? 0, height);
    },
    close: (id) => byId.get(id)?.close(),
    showMain: (target) => show("main", target),
  };
}
