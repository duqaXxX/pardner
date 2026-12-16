/**
 * The application menu (P10 design 4.9): its items with their roles and keys, what turns one on or
 * off, and what a press does. `app-menu.window.ts` has the same menu set on a real app.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { MenuItemConstructorOptions } from "electron";
import { createAppMenu, type MenuActions } from "../../desktop/main/os/app-menu.ts";

function harness(fail = false) {
  const drawn: MenuItemConstructorOptions[][] = [];
  const done: unknown[][] = [];
  const actions: MenuActions = {
    open: (content) => void done.push(["open", content]),
    appearance: async (value) => {
      done.push(["appearance", value]);
      if (fail) throw new Error("not saved");
    },
    edit: (edit, window) => void done.push(["edit", edit, window]),
    find: () => void done.push(["find"]),
  };
  const menu = createAppMenu({ set: (template) => void drawn.push(template), actions });
  const items = (of: MenuItemConstructorOptions): MenuItemConstructorOptions[] =>
    (of.submenu ?? []) as MenuItemConstructorOptions[];
  /** The item of this label or role, in the menu drawn last. */
  const item = (name: string): MenuItemConstructorOptions => {
    const find = (list: MenuItemConstructorOptions[]): MenuItemConstructorOptions | undefined => {
      for (const one of list) {
        if (one.label === name || one.role === name) return one;
        const inner = find(items(one));
        if (inner) return inner;
      }
      return undefined;
    };
    const found = find(drawn.at(-1) ?? []);
    assert.ok(found, name);
    return found;
  };
  /** A press, as Electron makes it. */
  const press = (name: string, window?: unknown) =>
    (item(name).click as (...of: unknown[]) => void)({}, window, {});
  return { menu, drawn, done, items, item, press };
}

/** The menus by their names, each item by its role or label, with its key. */
const outline = (template: MenuItemConstructorOptions[]) =>
  template.map((menu) => [
    menu.label,
    (menu.submenu as MenuItemConstructorOptions[]).map((one) => {
      if (one.type === "separator") return "-";
      const name = one.role ?? one.label;
      return one.accelerator === undefined ? name : `${name} ${one.accelerator}`;
    }),
  ]);

test("the menu is Swift's, with no Reload, zoom of the page or developer tools", () => {
  const { drawn, item, items } = harness();
  assert.deepEqual(outline(drawn.at(-1) ?? []), [
    [
      "Pardner",
      [
        "about",
        "-",
        "Settings… Command+,",
        "-",
        "services",
        "-",
        "hide",
        "hideOthers",
        "unhide",
        "-",
        "quit",
      ],
    ],
    ["File", ["New Channel… Command+N", "Devices… Shift+Command+D", "-", "close"]],
    [
      "Edit",
      [
        ...["Undo Command+Z", "Redo Shift+Command+Z", "-", "cut", "copy", "paste", "selectAll"],
        ...["-", "Find… Command+F"],
      ],
    ],
    ["View", ["Appearance", "-", "togglefullscreen"]],
    ["Window", ["minimize", "zoom", "-", "front"]],
  ]);
  assert.equal(item("close").label, "Close");
  // The role by which macOS lists the app's windows in the menu.
  assert.equal(item("Window").role, "windowMenu");
  assert.deepEqual(
    items(item("Appearance")).map((one) => [one.label, one.type, one.checked]),
    [
      ["System", "radio", true],
      ["Light", "radio", false],
      ["Dark", "radio", false],
    ],
  );
});

test("Settings and Devices are on while paired, New Channel while paired and the panel says so", () => {
  const { menu, item } = harness();
  const on = () => ["Settings…", "Devices…", "New Channel…"].map((name) => item(name).enabled);
  assert.deepEqual(on(), [false, false, false]);
  menu.canCreate(true);
  assert.deepEqual(on(), [false, false, false], "not paired");
  menu.paired(true);
  assert.deepEqual(on(), [true, true, true]);
  menu.canCreate(false);
  assert.deepEqual(on(), [true, true, false]);
  menu.canCreate(true);
  menu.paired(false);
  assert.deepEqual(on(), [false, false, false]);
});

test("the menu is built again for a change alone", () => {
  const { menu, drawn } = harness();
  assert.equal(drawn.length, 1);
  menu.paired(false);
  menu.canCreate(false);
  menu.appearance("System");
  assert.equal(drawn.length, 1, "the panel tells its state at every count: nothing changed here");
  menu.paired(true);
  menu.paired(true);
  menu.canCreate(true);
  menu.appearance("Dark");
  assert.equal(drawn.length, 4);
});

test("a press opens its window, and one that is off does nothing, also by its key", () => {
  const { menu, done, press } = harness();
  // macOS can send the key of an item that is off while the menu is closed.
  press("Settings…");
  press("Devices…");
  press("New Channel…");
  assert.deepEqual(done, []);
  menu.paired(true);
  press("New Channel…");
  assert.deepEqual(done, [], "no device list yet");
  menu.canCreate(true);
  press("Settings…");
  press("Devices…");
  press("New Channel…");
  assert.deepEqual(done, [
    ["open", { kind: "settings", pane: "General" }],
    ["open", { kind: "settings", pane: "Devices" }],
    ["open", { kind: "form", form: { is: "create" } }],
  ]);
});

test("Undo and Redo go to the window the press names", () => {
  const { done, press } = harness();
  const window = { id: 3 };
  press("Undo", window);
  press("Redo", window);
  press("Undo");
  assert.deepEqual(done, [
    ["edit", "undo", window],
    ["edit", "redo", window],
    ["edit", "undo", undefined],
  ]);
});

test("an appearance chosen is written, and one that is not written is drawn back", async () => {
  const { menu, done, drawn, press, item, items } = harness();
  press("Dark");
  await new Promise(setImmediate);
  assert.deepEqual(done, [["appearance", "Dark"]]);
  // The write tells the menu what is stored, as every other writer of the setting does.
  assert.equal(drawn.length, 1);
  menu.appearance("Dark");
  assert.deepEqual(
    items(item("Appearance")).map((one) => one.checked),
    [false, false, true],
  );

  const failing = harness(true);
  failing.press("Dark");
  await new Promise(setImmediate);
  assert.equal(failing.drawn.length, 2, "macOS has moved the mark: it goes back");
  assert.deepEqual(
    failing.items(failing.item("Appearance")).map((one) => one.checked),
    [true, false, false],
  );
});

test("About opens Settings on its About pane while paired, and is the system's panel before", () => {
  const { menu, done, item, press } = harness();
  assert.equal(item("about").role, "about", "no Settings yet: the system's own panel");
  menu.paired(true);
  assert.equal(item("About Pardner").role, undefined);
  press("About Pardner");
  assert.deepEqual(done, [["open", { kind: "settings", pane: "About" }]]);
  menu.paired(false);
  assert.equal(item("about").role, "about");
});

test("Find… is on whatever the pairing, and a press tells the app to find", () => {
  const { menu, done, item, press } = harness();
  assert.equal(item("Find…").enabled, undefined, "no `enabled`: it is never turned off");
  press("Find…");
  menu.paired(true);
  press("Find…");
  assert.deepEqual(done, [["find"], ["find"]]);
});
