/**
 * The application menu (P10 design 4.9, reference 4.1): no Reload, page zoom or
 * developer tools. It is built again when what turns an item on or off changes. Only types of
 * Electron's are imported: what draws the menu and what a press does are the caller's.
 */
import type { BaseWindow, MenuItemConstructorOptions } from "electron";
import type { Content, Events, Prefs } from "../../../app/host-interface.ts";

type Appearance = Prefs["appearance"];

interface MenuState {
  /** This Mac is paired, so Settings opens. */
  paired: boolean;
  /** The panel's `canCreate`. */
  canCreate: boolean;
  appearance: Appearance;
  /** How many thread windows are open: `Arrange Thread Windows` is on for two to four of them. */
  threadWindows: number;
}

/** What the Window menu's tab items ask of the window in front (#571, D6): the next or the previous tab, the nth (from 1), the shown one in a window of its own, every thread window in one. */
export type TabAction = "next" | "previous" | "move-out" | "merge-all" | { nth: number };

export interface MenuActions {
  open(content: Content): void;
  /** Writes the setting; whoever writes it tells the menu what is stored (`appearance`). */
  appearance(value: Appearance): Promise<void>;
  /** Undo or Redo in the window in front; none of ours is when a panel of the system is. */
  edit(edit: Events["window:edit"], window: BaseWindow | undefined): void;
  /** Find…: the main window comes forward and its search field takes the keyboard. */
  find(): void;
  /** Tiles the thread windows on the screen of `window`, the one in front; nothing when they do not fit it. */
  arrange(window: BaseWindow | undefined): void;
  /** A tab item of the Window menu, with the window in front. */
  tabs(action: TabAction, window: BaseWindow | undefined): void;
}

export interface AppMenu {
  paired(on: boolean): void;
  canCreate(on: boolean): void;
  appearance(value: Appearance): void;
  threadWindows(count: number): void;
}

const line: MenuItemConstructorOptions = { type: "separator" };

/** Sets the application menu at once, and again at each change of what turns one of its items on, off or checked. */
export function createAppMenu(options: {
  set(template: MenuItemConstructorOptions[]): void;
  actions: MenuActions;
}): AppMenu {
  const { set, actions } = options;
  const state: MenuState = {
    paired: false,
    canCreate: false,
    appearance: "System",
    threadWindows: 0,
  };
  const creating = () => state.paired && state.canCreate;

  /**
   * An item that opens a window while `on`. It asks again at the press: macOS can send the key of an
   * item that is off while the menu is closed.
   */
  const opens = (
    label: string,
    accelerator: string,
    on: () => boolean,
    content: Content,
  ): MenuItemConstructorOptions => ({
    label,
    accelerator,
    enabled: on(),
    click: () => {
      if (on()) actions.open(content);
    },
  });
  const edit = (
    label: string,
    accelerator: string,
    to: Events["window:edit"],
  ): MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: (_item, window) => actions.edit(to, window),
  });

  /**
   * An item for the tabs of the window in front. It is on whatever the windows: the press decides, as the Window menu's other thread items
   * do. `hidden` is a second key for the same act, which the menu does not list (`acceleratorWorksWhenHidden` is on by default on macOS).
   */
  const tab = (
    label: string,
    action: TabAction,
    accelerator?: string,
    hidden = false,
  ): MenuItemConstructorOptions => ({
    label,
    ...(accelerator === undefined ? {} : { accelerator }),
    ...(hidden ? { visible: false } : {}),
    click: (_item, window) => actions.tabs(action, window),
  });

  const draw = () =>
    set([
      {
        label: "Pardner",
        submenu: [
          // Settings, About while Settings opens; the system's panel before this Mac is paired.
          state.paired
            ? {
                label: "About Pardner",
                click: () => actions.open({ kind: "settings", pane: "About" }),
              }
            : { role: "about" },
          line,
          opens("Settings…", "Command+,", () => state.paired, {
            kind: "settings",
            pane: "General",
          }),
          line,
          { role: "services" },
          line,
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          line,
          { role: "quit" },
        ],
      },
      {
        label: "File",
        submenu: [
          opens("New Channel…", "Command+N", creating, { kind: "form", form: { is: "create" } }),
          opens("Devices…", "Shift+Command+D", () => state.paired, {
            kind: "settings",
            pane: "Devices",
          }),
          line,
          { role: "close", label: "Close" },
        ],
      },
      {
        label: "Edit",
        submenu: [
          // Not the roles: a composer's field keeps its own history (design 4.9).
          edit("Undo", "Command+Z", "undo"),
          edit("Redo", "Shift+Command+Z", "redo"),
          line,
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
          line,
          { label: "Find…", accelerator: "Command+F", click: () => actions.find() },
        ],
      },
      {
        label: "View",
        submenu: [
          {
            label: "Appearance",
            submenu: (["System", "Light", "Dark"] as const).map((value) => ({
              label: value,
              type: "radio" as const,
              checked: state.appearance === value,
              // macOS has moved the mark already: a write that fails draws the stored one again.
              click: () => void actions.appearance(value).catch(draw),
            })),
          },
          line,
          { role: "togglefullscreen" },
        ],
      },
      {
        label: "Window",
        role: "windowMenu",
        submenu: [
          { role: "minimize" },
          { role: "zoom" },
          // On by the count of windows alone, which changes only as one opens or closes: the press decides what fits (`windows.ts`).
          {
            label: "Arrange Thread Windows",
            enabled: state.threadWindows >= 2 && state.threadWindows <= 4,
            click: (_item, window) => actions.arrange(window),
          },
          line,
          tab("Select Next Tab", "next", "Command+Shift+]"),
          tab("Select Previous Tab", "previous", "Command+Shift+["),
          tab("Move Tab to New Window", "move-out"),
          {
            label: "Merge All Thread Windows",
            enabled: state.threadWindows >= 2,
            click: (_item, window) => actions.tabs("merge-all", window),
          },
          // The same acts by the keys of the system's own tabs, which the menu does not list.
          tab("Select Next Tab", "next", "Control+Tab", true),
          tab("Select Previous Tab", "previous", "Control+Shift+Tab", true),
          ...Array.from({ length: 9 }, (_, i) =>
            tab(`Select Tab ${i + 1}`, { nth: i + 1 }, `Command+${i + 1}`, true),
          ),
          line,
          { role: "front" },
        ],
      },
    ]);

  const change = (next: Partial<MenuState>) => {
    const names = Object.keys(next) as (keyof MenuState)[];
    if (names.every((name) => state[name] === next[name])) return;
    Object.assign(state, next);
    draw();
  };
  draw();
  return {
    paired: (on) => change({ paired: on }),
    canCreate: (on) => change({ canCreate: on }),
    appearance: (value) => change({ appearance: value }),
    threadWindows: (count) => change({ threadWindows: count }),
  };
}
