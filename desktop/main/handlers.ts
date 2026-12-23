import { randomBytes } from "node:crypto";
import { chmod, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  type Attention,
  type Content,
  type Events,
  type Held,
  type MenuItem,
  type Prefs,
  type Results,
  setupOf,
} from "../../app/host-interface.ts";
import type { Drafts } from "../../app/main/composer-drafts.ts";
import { composerHandlers } from "../../app/main/composer-handlers.ts";
import type { Setups } from "../../app/main/composer-setup.ts";
import type { Starts } from "../../app/main/composer-start.ts";
import type { ComposerWindows } from "../../app/main/composer-windows.ts";
import { type PrefsStore, storingPrefs } from "../../app/main/prefs-store.ts";
import { type MainHandlers, Refusal, type Router } from "../../app/main/router.ts";
import { checkedLink, safeName } from "./checks.ts";
import { offerChosen, readChosenAll } from "./files.ts";
import type { AppMenu } from "./os/app-menu.ts";
import type { MenuBar } from "./os/menu-bar.ts";
import type { Notifications } from "./os/notifications.ts";
import type { createPictures } from "./pictures.ts";
import type { Previews } from "./previews.ts";
import type { VersionsStore } from "./versions.ts";

/** What the main window is opened with: the thread it shows. */
export type MainTarget = Extract<Content, { kind: "main" }>;

export type LoginItem = Results["login-item:get"];

/** The windows the main process keeps: the handlers say which, the manager (`windows.ts`) makes them. */
export interface Windows extends ComposerWindows {
  /**
   * Opens the window of the content's kind, or raises the one that exists for it (a kind that has
   * only one, a value already shown). A file's content comes with what its window pulls once for each open: a new window, or the raised one.
   * A new window is placed by `from`'s window when that is a thread's own (#115), else by the main one.
   * The answer is `window:open`'s.
   */
  open(content: Content, held?: Held, from?: number): Promise<Results["window:open"]>;
  /** The content the window `id` was opened with, once. */
  take(id: number): Content | null;
  /** What the window `id` was opened with beside its content, once. */
  takeHeld(id: number): Held | null;
  fit(id: number, height: number): void;
  /** A thread's window's Attach (#115): the thread goes back to the main window and its tab ends, the window with it when it was the last. */
  attach(id: number): void;
  /** The title and the mark the thread's page `id` reports for its tab, which the window shows. */
  report(id: number, title: string, mark: Attention | undefined): void;
  /**
   * What a strip or a thread's page asks of the tabs of its window (#571): `from` is the page that sent it, `id` a tab it names. Each is
   * checked here against the window's own list and does nothing for an id that is no live tab of the right window.
   */
  selectTab(from: number, id: number): void;
  /** The tab `id` ends and its thread goes back to the main window, as the red button does. */
  closeTab(from: number, id: number): void;
  reorderTab(from: number, id: number, index: number): void;
  /** The tab `id` leaves its window for a new one at the screen point (`x`, `y`). */
  tearTab(from: number, id: number, x: number, y: number): void;
  /** The tab `id` of another window joins the window of `from`, at its end. */
  joinTab(from: number, id: number): void;
  /**
   * Raises the main window, opening it when it is closed (resolves when it has loaded), and gives it the thread to show. A target whose
   * thread is detached, with no `inChannel`, raises the thread's window instead.
   */
  showMain(target?: MainTarget): Promise<unknown>;
}

/** An entry of the menu the system shows that can be chosen: its label, whether it is on and, for one of a set of choices, whether it is the chosen one. */
export interface MenuLeaf {
  label: string;
  enabled: boolean;
  checked?: boolean;
}
/** An entry of the menu the system shows: `null` for a separator, a leaf, or a submenu of leaves and separators. */
export type MenuEntry = null | MenuLeaf | (MenuLeaf & { items: (MenuLeaf | null)[] });

/** What Electron does for a page, behind one seam: a test replaces it, and no handler names Electron. */
export interface System {
  openInBrowser(url: string): Promise<void>;
  writeText(text: string): Promise<void>;
  showEmoji(): void;
  /** The paths chosen in the open panel of the window `id`; none when it was cancelled. */
  pickFiles(id: number, purpose: "picture" | "attachments"): Promise<string[]>;
  /** The path chosen in the save panel, or undefined when it was cancelled. */
  pickSavePath(id: number, name: string): Promise<string | undefined>;
  /** Shows the file at `path`, titled `name`, in the Quick Look panel from the window `id`. */
  previewFile(id: number, path: string, name: string): void;
  /** Closes the Quick Look panel the window `id` opened. */
  closePreview(id: number): void;
  /** Prints the document of the window `id`; ends when the job has ended or was cancelled. */
  print(id: number): Promise<void>;
  /** Turns the Mac's secure keyboard entry on or off for this app. */
  secureInput(on: boolean): void;
  /**
   * Pops a menu of these entries, at `at` (a point of the window's page from its top left) or, with none, at the pointer; the index
   * chosen, or null. An index counts the entries in order, a separator included and a submenu's own in place of the submenu, which
   * cannot be chosen.
   */
  popMenu(id: number, entries: MenuEntry[], at?: { x: number; y: number }): Promise<number | null>;
  loginItem(): LoginItem;
  setLoginItem(on: boolean): LoginItem;
  /** The app's appearance, which the pages' `prefers-color-scheme`, the menus and the panels macOS draws for it follow. */
  appearance(value: Prefs["appearance"]): void;
  /**
   * Asks whether the `threads` of the thread windows saved at the last quit, or closed with the main window, open again: true for
   * `Reopen`.
   */
  askReopen(threads: number): Promise<boolean>;
}

/**
 * Writes this Mac's settings and tells what shows them: the pages, what macOS draws for the app,
 * the menu bar item and the application menu, whose Appearance items write through it too.
 */
export function prefsWriter(deps: {
  prefs: PrefsStore;
  router: Pick<Router, "deliver">;
  menuBar: Pick<MenuBar, "shown">;
  appMenu: Pick<AppMenu, "appearance">;
  system: Pick<System, "appearance">;
}): (change: Parameters<PrefsStore["set"]>[0]) => Promise<undefined> {
  const { prefs, router, menuBar, appMenu, system } = deps;
  const store = storingPrefs(prefs, router);
  return async (change) => {
    const next = await store(change);
    system.appearance(next.appearance);
    menuBar.shown(next.menuBarItem);
    appMenu.appearance(next.appearance);
  };
}

/**
 * The handlers of every request the main process answers but `app:info` (design 3.5). A page's
 * argument has passed the router's shape check; what a handler checks here is what a shape cannot:
 * a link's scheme, a path's form, a file's size.
 */
export function createMainHandlers(deps: {
  windows: Windows;
  system: System;
  prefs: PrefsStore;
  router: Pick<Router, "deliver">;
  /** The files of Quick Look. */
  previews: Pick<Previews, "show" | "close">;
  /** The pictures a page cannot decode. */
  pictures: Pick<ReturnType<typeof createPictures>, "convert">;
  /** The composer's drafts: its requests are the store's own. */
  drafts: Drafts;
  /** The first mention of a bot not set up: the flow that holds the composer's message while its set-up works. */
  setups: Setups;
  /** The message window: the flow that follows it and sends the held message with its choice. */
  starts: Starts;
  /** The menu bar item and its panel's window. */
  menuBar: Pick<MenuBar, "state" | "shown" | "hidePanel">;
  /** The application menu, whose `New Channel…` follows the panel's state. */
  appMenu: Pick<AppMenu, "canCreate" | "appearance">;
  /** The notifications the menu panel's page asks for. */
  notifications: Pick<Notifications, "show" | "remove" | "delivered" | "access">;
  /** The versions the main window read, told to Settings, and the notice of a bot's first message. */
  versions: Pick<VersionsStore, "tell" | "act" | "banner">;
  /** The name of a save's stage; tests pin it to make two saves meet. */
  stageName?: () => string;
}): Omit<MainHandlers, "appInfo"> {
  const { windows, system, previews, pictures, prefs, router, drafts, setups, starts } = deps;
  const { menuBar, appMenu, notifications, versions } = deps;
  const storePrefs = prefsWriter(deps);
  const stageName = deps.stageName ?? (() => `.${randomBytes(4).toString("hex")}.tmp`);
  // This start of the app, and whether what an earlier one left of its agent views is deleted: asked for until it is.
  const started = Date.now();
  let swept = false;
  const deliver = <E extends Parameters<Router["deliver"]>[0]>(event: E, payload: Events[E]) =>
    router.deliver(event, payload);
  /** A press in the panel that opens a window closes it. */
  const leavePanel = (from: { kind: string }) => {
    if (from.kind === "menu-panel") menuBar.hidePanel();
  };
  return {
    agentSweep: () => (swept ? null : { before: started }),
    agentSwept: () => {
      swept = true;
      return undefined;
    },
    openWindow: async (from, asked) => {
      leavePanel(from);
      const { content } = asked;
      // The main process reads no file of a file's content: its bytes come in `held`, from the page that shows it.
      const held = "held" in asked ? asked.held : undefined;
      const answer = await windows.open(content, held, from.id);
      // A first set-up another window opened holds the channel's own composer's message; a change and a set-up of the channel's settings (`settings`) hold none.
      if (
        content.kind === "form" &&
        content.form.is === "setup" &&
        content.form.mode === "first" &&
        answer?.is === "opened"
      )
        setups.opened(from, content.form.channel, content.form.bot);
      return answer;
    },
    setupStep: (from, { step }) => {
      // The router lets only a set-up's window send this, so its binding names both.
      const setup = setupOf(from.kind, from.binding);
      if (!setup) return;
      deliver("setup:changed", { ...setup, step });
      setups.step(from.id, step);
    },
    windowContent: (from) => windows.take(from.id),
    windowHeld: (from) => windows.takeHeld(from.id),
    fitWindow: (from, { height }) => {
      windows.fit(from.id, height);
    },
    closeWindow: (from) => {
      windows.close(from.id);
    },
    attachThread: (from) => {
      windows.attach(from.id);
    },
    reportTab: (from, { title, mark }) => {
      windows.report(from.id, title, mark);
    },
    selectTab: (from, { id }) => {
      windows.selectTab(from.id, id);
    },
    closeTab: (from, { id }) => {
      windows.closeTab(from.id, id);
    },
    reorderTab: (from, { id, index }) => {
      windows.reorderTab(from.id, id, index);
    },
    tearTab: (from, { id, x, y }) => {
      windows.tearTab(from.id, id, x, y);
    },
    joinTab: (from, { id }) => {
      windows.joinTab(from.id, id);
    },
    showMain: async (from, { channel, thread, inChannel }) => {
      leavePanel(from);
      await windows.showMain(
        channel === undefined
          ? undefined
          : {
              kind: "main",
              channel,
              ...(thread === undefined ? {} : { thread }),
              ...(inChannel === undefined ? {} : { inChannel }),
            },
      );
    },
    printWindow: async (from) => {
      await system.print(from.id);
    },
    convertPicture: (_from, { bytes }) => pictures.convert(bytes),
    popMenu: async (from, { items, at }) => {
      if (items.length === 0) return null;
      // A separator has nothing to be off.
      const on = (item: MenuItem) => item.is === "separator" || item.enabled !== false;
      const leaf = (item: Exclude<MenuItem, { is: "submenu" }>) =>
        item.is === "item"
          ? {
              label: item.label,
              enabled: on(item),
              ...(item.checked !== undefined && { checked: item.checked }),
            }
          : null;
      const chosen = await system.popMenu(
        from.id,
        items.map((item) =>
          item.is === "submenu"
            ? { label: item.label, enabled: on(item), items: item.items.map(leaf) }
            : leaf(item),
        ),
        at,
      );
      // The entries in the order the system counts them, a submenu's own in place of the submenu, each with whether it and what holds it are on.
      const entries = items.flatMap((item) =>
        item.is === "submenu"
          ? item.items.map((inner) => ({ item: inner, on: on(item) && on(inner) }))
          : [{ item, on: on(item) }],
      );
      const entry = chosen === null ? undefined : entries[chosen];
      return entry?.item.is === "item" && entry.on ? entry.item.id : null;
    },
    writeClipboard: async (_from, { text }) => {
      await system.writeText(text);
    },
    openPanel: async (from, { purpose, place }) => {
      const paths = await system.pickFiles(from.id, purpose);
      if (paths.length === 0) return null;
      // With a place the files go to that draft, each read or refused by its own name; the router let only the composing windows ask.
      // The pick reads them one at a time, after judging each by its size.
      if (place === undefined) return readChosenAll(paths);
      return { picked: await drafts.pick(from, { place, files: await offerChosen(paths) }) };
    },
    savePanel: async (from, { name, bytes }) => {
      const path = await system.pickSavePath(from.id, safeName(name));
      if (path === undefined) return false;
      // Staged beside the target under a short name of its own (the target's name may be at the
      // file system's limit), then renamed over it: a failure midway leaves the person's file as it
      // was. The stage is created with the target's mode, so that a private file is never readable by
      // others while it is written, and without its exec bits: the bytes are a bot's, and a saved
      // file is never one that runs. Where the target is a symlink the rename replaces the link, as
      // the rename of `prefs.json` would. The error of the disk names the place they chose: the page
      // hears only that it failed.
      const staged = join(dirname(path), stageName());
      let made = false;
      try {
        const mode = await stat(path).then(
          (info) => info.mode & 0o666,
          () => undefined,
        );
        // `wx` fails on a name that exists: only a file this save made is ever removed below.
        await writeFile(staged, bytes, { flag: "wx", mode: mode ?? 0o666 });
        made = true;
        if (mode !== undefined) await chmod(staged, mode);
        await rename(staged, path);
      } catch {
        if (made) await rm(staged, { force: true }).catch(() => {});
        throw new Refusal("dialog:save", "not saved");
      }
      return true;
    },
    previewFile: async (from, { name, bytes }) => {
      await previews.show(from.id, name, bytes);
    },
    closePreview: (from) => {
      previews.close(from.id);
    },
    showEmoji: () => {
      system.showEmoji();
    },
    openLink: async (_from, { url }) => {
      const href = checkedLink(url);
      if (href === undefined) throw new Refusal("link:open", "not allowed");
      await system.openInBrowser(href);
    },
    prefs: () => prefs.get(),
    setPrefs: (_from, change) => storePrefs(change),
    loginItem: () => system.loginItem(),
    setLoginItem: (_from, { on }) => system.setLoginItem(on),
    notificationAccess: () => notifications.access(),
    panelState: (_from, state) => {
      menuBar.state(state);
      appMenu.canCreate(state.canCreate);
    },
    showNotification: (_from, note) => {
      notifications.show(note);
    },
    removeNotifications: (_from, { ids }) => {
      notifications.remove(ids);
    },
    deliveredNotifications: () => notifications.delivered(),
    tellVersions: (_from, state) => {
      versions.tell(state);
    },
    actVersions: (_from, asked) => {
      versions.act(asked);
    },
    versionsBanner: (_from, { bot }) => versions.banner(bot),
    ...composerHandlers(drafts, setups, starts),
  };
}
