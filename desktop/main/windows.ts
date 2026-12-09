import { createHash } from "node:crypto";
import type { BrowserWindow } from "electron";
import { placeKey } from "../composer-rules.ts";
import { type Content, type PlaceRef, WINDOWS, type WindowKind } from "../host-interface.ts";
import { createContentStore } from "./content-store.ts";
import type { MainTarget, Windows } from "./handlers.ts";
import type { Router } from "./router.ts";
import { createWindow } from "./window.ts";

type Form = Extract<Content, { kind: "form" }>["form"];

/**
 * The kinds that have one window, which takes what it is opened again with: it is raised and told its
 * new content (the menu bar's panel is P10's). The one form window takes none (`showForm`).
 */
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

/** What the main process follows of the windows it makes, told when a window ends too: the composer's stub and a set-up's held message. */
export interface Watch {
  /** The window of a composer's place opened or ended: the pages that show the place are told its state again. */
  composer(place: PlaceRef): void;
  /** A set-up's window `id` ended, by any means. */
  setupClosed(id: number): void;
}

/**
 * The windows of the app (design 3.1), by kind: one window of a kind in `ONE`, one form window
 * whatever its form (as Swift's), one of a reply for its title and output, one of a composer for each
 * place (centred over the main window), any number of the others.
 * Each is made by `createWindow`, so each has the same page process, lock-down and router
 * registration. `showMain` also answers the main window, which the app's start needs.
 */
export function createWindows(options: { hidden: boolean; router: Router; watch?: Watch }): Omit<
  Windows,
  "showMain"
> & {
  showMain(target?: MainTarget): Promise<BrowserWindow>;
  /** Whether a composer's window of the place is open. */
  composerOpen(place: PlaceRef): boolean;
  /** Closes the place's window, if it has one. */
  closeComposer(place: PlaceRef): void;
} {
  const { hidden, router, watch } = options;
  const byId = new Map<number, BrowserWindow>();
  const one = new Map<WindowKind, BrowserWindow>();
  const replies = new Map<string, BrowserWindow>();
  const composers = new Map<string, BrowserWindow>();
  let formWindow: { window: BrowserWindow; form: Form } | undefined;
  const contents = createContentStore();

  const raise = (window: BrowserWindow) => {
    if (window.isMinimized()) window.restore();
    if (!hidden) window.show();
    window.focus();
  };
  const sizeOf = (kind: WindowKind, content?: Content) => {
    const size = WINDOWS[kind].size;
    if (!("share" in size)) {
      // The forms Swift draws at another width than its `ChannelSheet`: its `NameSheet` and its set-up.
      const form = content?.kind === "form" ? content.form.is : undefined;
      const width = form === "rename" ? 420 : form === "setup" ? 600 : undefined;
      return width === undefined ? size : { ...size, width };
    }
    // A share of the main window's, as the Swift composer window was drawn.
    const main = WINDOWS.main.size as { width: number; height: number }; // a fixed size
    const open = one.get("main")?.getContentSize();
    const width = open?.[0] ?? main.width;
    const height = open?.[1] ?? main.height;
    return { width: Math.round(width * size.share), height: Math.round(height * size.share) };
  };

  /** The window is placed over the centre of the main window, as Swift's composer window is; with none open, the system places it. */
  const centreOnMain = (window: BrowserWindow) => {
    const main = one.get("main");
    if (main === undefined || main.isDestroyed()) return;
    const over = main.getBounds();
    const [width = 0, height = 0] = window.getSize();
    window.setPosition(
      Math.round(over.x + (over.width - width) / 2),
      Math.round(over.y + (over.height - height) / 2),
    );
  };

  async function show(kind: WindowKind, content?: Content): Promise<BrowserWindow> {
    const reply = replyOf(content);
    const place: PlaceRef | undefined =
      content?.kind === "composer"
        ? {
            channel: content.channel,
            ...(content.thread !== undefined && { thread: content.thread }),
            panel: content.panel,
          }
        : undefined;
    const placeId = place === undefined ? undefined : placeKey(place);
    const have =
      reply !== undefined
        ? replies.get(reply)
        : placeId !== undefined
          ? composers.get(placeId)
          : one.get(kind);
    if (have !== undefined) {
      // Opened again with other content: the page holds the old, so it is told to pull the new. A reply's window has its own, and a
      // composer's place is its content: a second open keeps nothing.
      if (content !== undefined && reply === undefined && placeId === undefined) {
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
    if (content?.kind === "form") formWindow = { window, form: content.form };
    if (content !== undefined) contents.keep(id, content);
    if (place !== undefined && placeId !== undefined) {
      composers.set(placeId, window);
      centreOnMain(window);
      // The stub of the small composer starts with the window, not when its page has loaded.
      watch?.composer(place);
    }
    window.once("closed", () => {
      byId.delete(id);
      contents.drop(id);
      if (one.get(kind) === window) one.delete(kind);
      if (reply !== undefined) replies.delete(reply);
      if (formWindow?.window === window) formWindow = undefined;
      if (place !== undefined && placeId !== undefined && composers.get(placeId) === window) {
        composers.delete(placeId);
        watch?.composer(place);
      }
      if (content?.kind === "form" && content.form.is === "setup") watch?.setupClosed(id);
    });
    try {
      await loaded;
    } catch (error) {
      if (!window.isDestroyed()) window.destroy();
      throw error;
    }
    return window;
  }

  /**
   * A form asked while one is open raises it and is dropped. The one exception is Swift's: the
   * set-up of the channel whose settings are open takes their place. The new window is made before
   * the old one is closed, or the app would end with its last window.
   */
  async function showForm(
    content: Extract<Content, { kind: "form" }>,
  ): ReturnType<Windows["open"]> {
    const asked = content.form;
    const open = formWindow;
    const replaces =
      asked.is === "setup" && open?.form.is === "settings" && open.form.channel === asked.channel;
    if (open !== undefined && !replaces) {
      raise(open.window);
      if (asked.is !== "setup") return undefined;
      const same =
        open.form.is === "setup" &&
        open.form.mode === "first" &&
        open.form.channel === asked.channel &&
        open.form.bot === asked.bot;
      return { is: same ? "setting-up" : "busy" };
    }
    const shown = show("form", content);
    open?.window.close();
    await shown;
    return asked.is === "setup" ? { is: "opened" } : undefined;
  }

  return {
    open: async (content) => {
      if (content.kind === "form") return showForm(content);
      await show(content.kind, content);
      return undefined;
    },
    take: (id) => contents.take(id),
    fit(id, height) {
      const window = byId.get(id);
      if (window !== undefined) window.setContentSize(window.getContentSize()[0] ?? 0, height);
    },
    close: (id) => byId.get(id)?.close(),
    setupWindow: (channel, bot) => {
      const { window, form } = formWindow ?? {};
      return window !== undefined &&
        !window.isDestroyed() &&
        form?.is === "setup" &&
        form.mode === "first" &&
        form.channel === channel &&
        form.bot === bot
        ? window.webContents.id
        : undefined;
    },
    showMain: (target) => show("main", target),
    composerOpen: (place) => composers.has(placeKey(place)),
    closeComposer: (place) => composers.get(placeKey(place))?.close(),
  };
}
