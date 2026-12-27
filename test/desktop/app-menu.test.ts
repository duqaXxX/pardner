/**
 * The application menu (P10 design 4.9): its items with their roles and keys, what turns one on or
 * off, and what a press does. `app-menu.window.ts` has the same menu set on a real app.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { MenuItemConstructorOptions } from "electron";
import type { PersonRow } from "../../app/host-interface.ts";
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
    arrange: (window) => void done.push(["arrange", window]),
    tabs: (action, window) => void done.push(["tabs", action, window]),
    person: (name) => void done.push(["person", name]),
    addPerson: () => void done.push(["addPerson"]),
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
        "Settings… Command+,",
        "Person",
        "services",
        "hide",
        "hideOthers",
        "unhide",
        "quit",
      ],
    ],
    ["File", ["New Channel… Command+N", "Devices… Shift+Command+D", "close"]],
    [
      "Edit",
      [
        ...["Undo Command+Z", "Redo Shift+Command+Z", "cut", "copy", "paste", "selectAll"],
        ...["Find… Command+F"],
      ],
    ],
    ["View", ["Appearance", "togglefullscreen"]],
    [
      "Window",
      [
        ...["minimize", "zoom", "Arrange Thread Windows"],
        ...["Select Next Tab Command+Shift+]", "Select Previous Tab Command+Shift+["],
        ...["Move Tab to New Window", "Merge All Thread Windows"],
        ...["Select Next Tab Control+Tab", "Select Previous Tab Control+Shift+Tab"],
        ...Array.from({ length: 9 }, (_, i) => `Select Tab ${i + 1} Command+${i + 1}`),
        ...["front"],
      ],
    ],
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

test("Arrange Thread Windows is on for two to four thread windows, whatever their screens or states", () => {
  const { menu, item } = harness();
  const on = (count: number) => {
    menu.threadWindows(count);
    return item("Arrange Thread Windows").enabled;
  };
  assert.equal(item("Arrange Thread Windows").enabled, false, "none at the start");
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(on), [false, false, true, true, true, false, false]);
});

test("Arrange Thread Windows asks the windows at the press, with the window in front", () => {
  const { menu, press, done } = harness();
  menu.threadWindows(3);
  const front = { is: "the window in front" };
  press("Arrange Thread Windows", front);
  press("Arrange Thread Windows");
  assert.deepEqual(done, [
    ["arrange", front],
    ["arrange", undefined],
  ]);
});

test("the menu is drawn again when the count of thread windows changes, and not when it does not", () => {
  const { menu, drawn } = harness();
  const had = drawn.length;
  menu.threadWindows(0);
  assert.equal(drawn.length, had, "none to none");
  menu.threadWindows(2);
  assert.equal(drawn.length, had + 1);
  menu.threadWindows(2);
  assert.equal(drawn.length, had + 1, "the same count");
  menu.threadWindows(3);
  assert.equal(drawn.length, had + 2);
});

test("the tab items press an act for the window in front: next, previous, the nth, out to a window, all in one", () => {
  const { menu, drawn, done } = harness();
  menu.threadWindows(2);
  const window = drawn.at(-1)?.find((one) => one.label === "Window");
  const items = (window?.submenu ?? []) as MenuItemConstructorOptions[];
  const front = { is: "the window in front" };
  const click = (item: MenuItemConstructorOptions | undefined) => {
    assert.ok(item?.click);
    (item.click as (...of: unknown[]) => void)({}, front, {});
  };
  const named = (label: string, accelerator?: string) =>
    items.find(
      (one) =>
        one.label === label && (accelerator === undefined || one.accelerator === accelerator),
    );
  click(named("Select Next Tab", "Command+Shift+]"));
  click(named("Select Next Tab", "Control+Tab"));
  click(named("Select Previous Tab", "Command+Shift+["));
  click(named("Select Previous Tab", "Control+Shift+Tab"));
  click(named("Select Tab 1"));
  click(named("Select Tab 9"));
  click(named("Move Tab to New Window"));
  click(named("Merge All Thread Windows"));
  assert.deepEqual(done, [
    ...[
      "next",
      "next",
      "previous",
      "previous",
      { nth: 1 },
      { nth: 9 },
      "move-out",
      "merge-all",
    ].map((action) => ["tabs", action, front]),
  ]);
});

test("the keys that the menu does not list are hidden items, and the listed ones are shown", () => {
  const { drawn } = harness();
  const window = drawn.at(-1)?.find((one) => one.label === "Window");
  const items = (window?.submenu ?? []) as MenuItemConstructorOptions[];
  const hidden = items.filter((one) => one.visible === false).map((one) => one.accelerator);
  assert.deepEqual(hidden, [
    ...["Control+Tab", "Control+Shift+Tab"],
    ...Array.from({ length: 9 }, (_, i) => `Command+${i + 1}`),
  ]);
  for (const label of ["Select Next Tab", "Select Previous Tab", "Move Tab to New Window"])
    assert.notEqual(items.find((one) => one.label === label)?.visible, false, label);
});

test("Merge All Thread Windows is on for two thread windows or more", () => {
  const { menu, item } = harness();
  const on = (count: number) => {
    menu.threadWindows(count);
    return item("Merge All Thread Windows").enabled;
  };
  assert.equal(item("Merge All Thread Windows").enabled, false, "none at the start");
  assert.deepEqual([0, 1, 2, 3, 5, 9].map(on), [false, false, true, true, true, true]);
});

const ROWS: PersonRow[] = [
  { person: "1", name: "Sam", current: true },
  { person: "2", name: "Test", waiting: 2 },
  { person: "3", mark: "not-set-up" },
  { person: "4", name: "Gone", mark: "not-removed" },
];

test("an ampersand in a person's name is doubled, or the menu drops it", () => {
  const { menu, item, items } = harness();
  menu.persons([{ person: "1", name: "R&D && co", waiting: 1 }]);
  assert.equal(items(item("Person"))[0]?.label, "R&&D &&&& co (1)");
});

test("the Person submenu lists every person with a check on the one in use and what waits, then Add Person…", () => {
  const { menu, item, items } = harness();
  const listed = () =>
    items(item("Person")).map((one) => [one.label, one.type, one.checked, one.enabled]);
  assert.deepEqual(listed(), [["Add Person…", undefined, undefined, undefined]], "none told yet");
  menu.persons(ROWS);
  assert.deepEqual(listed(), [
    ["Sam", "radio", true, true],
    ["Test (2)", "radio", false, true],
    ["Person 3", "radio", false, true],
    // A person whose removal is not finished is never switched to.
    ["Gone", "radio", false, false],
    ["Add Person…", undefined, undefined, undefined],
  ]);
  assert.equal(
    items(item("Person")).some((one) => one.type === "separator"),
    false,
  );
});

test("a press on a person asks for the switch and draws the check back, which moves with the rows alone", () => {
  const { menu, done, drawn, press, item, items } = harness();
  menu.persons(ROWS);
  const before = drawn.length;
  press("Test (2)");
  press("Add Person…");
  assert.deepEqual(done, [["person", "2"], ["addPerson"]]);
  // macOS has moved the mark already, and a switch can be refused: the menu shows who is in use.
  assert.equal(drawn.length, before + 1);
  assert.deepEqual(
    items(item("Person")).map((one) => one.checked),
    [true, false, false, false, undefined],
  );
  menu.persons([
    { person: "1", name: "Sam", waiting: 1 },
    { person: "2", name: "Test", current: true },
  ]);
  assert.deepEqual(
    items(item("Person")).map((one) => [one.label, one.checked]),
    [
      ["Sam (1)", false],
      ["Test", true],
      ["Add Person…", undefined],
    ],
  );
});

test("the menu is built again for what the persons' submenu shows alone", () => {
  const { menu, drawn } = harness();
  menu.persons(ROWS);
  assert.equal(drawn.length, 2);
  menu.persons(ROWS.map((row) => ({ ...row })));
  // A new picture and another mark change no item of the menu.
  menu.persons(
    ROWS.map((row) =>
      row.person === "3" ? { ...row, mark: "removed" } : { ...row, picture: new Uint8Array([1]) },
    ),
  );
  assert.equal(drawn.length, 2);
  menu.persons(ROWS.map((row) => (row.person === "3" ? { ...row, name: "Ada" } : row)));
  assert.equal(drawn.length, 3);
});
