/** The sidebar's menus, the name field's open edit and what the field does when it loses the focus. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { type MenuItem, REQUESTS } from "../../../desktop/host-interface.ts";
import {
  addMenu,
  afterDone,
  channelMenu,
  cutLabel,
  fieldLoss,
  fieldReaction,
  headerMenu,
  keptEdit,
  liveEdit,
  type SectionEdit,
  sectionMenu,
} from "../../../desktop/pages/sidebar/model/menus.ts";
import { treeOf, visibleSections } from "../../../desktop/pages/sidebar/model/tree.ts";
import { channel, held, layout, section } from "./given.ts";

/** The menu, which the router takes. */
function pops(items: MenuItem[]): MenuItem[] {
  assert.equal(REQUESTS["menu:pop"].arg.is({ items }), true);
  return items;
}

const entry = (id: string, label: string, enabled?: boolean): MenuItem => ({
  is: "item",
  id,
  label,
  ...(enabled !== undefined && { enabled }),
});
const SEPARATOR: MenuItem = { is: "separator" };

/** W (a1) holds channels 1, 2, 3; C (a2) is inside it and empty; channel 4 is under "Channels". */
const tree = treeOf(held(1, 2, 3, 4), layout([0xa1, "W", [1, 2, 3]], [0xa2, "C", [], 0xa1]));
const on = { tree, ready: true, current: true, faulted: [] as string[] };

test("a channel's menu in a section: its entries in order, and its home off", () => {
  assert.deepEqual(pops(channelMenu({ ...on, channel: channel(2) })), [
    entry("rename", "Rename…", true),
    entry("settings", "Channel Settings…"),
    SEPARATOR,
    entry("delete", "Delete Channel…", true),
    SEPARATOR,
    {
      is: "submenu",
      label: "Move to Section",
      enabled: true,
      items: [
        entry(section(0xa1), "W", false),
        entry(section(0xa2), "\u{2003}C", true),
        entry("channels", "Channels", true),
        SEPARATOR,
        entry("new-section", "New Section…"),
      ],
    },
    entry("move-up", "Move Up", true),
    entry("move-down", "Move Down", true),
  ]);
});

test("Move Up and Move Down show only beside a neighbour", () => {
  const steps = (byte: number) =>
    channelMenu({ ...on, channel: channel(byte) })
      .slice(6)
      .map((item) => item.is === "item" && item.id);
  assert.deepEqual(steps(1), ["move-down"]);
  assert.deepEqual(steps(3), ["move-up"]);
  assert.deepEqual(steps(4), []);
});

test("a channel under Channels has that entry off and every section on", () => {
  const submenu = channelMenu({ ...on, channel: channel(4) })[5];
  assert.equal(submenu?.is, "submenu");
  assert.deepEqual(
    submenu?.is === "submenu" && submenu.items.map((i) => i.is === "item" && i.enabled),
    [true, true, false, false, undefined],
  );
});

test("a window with no section still offers Channels and New Section", () => {
  const items = pops(channelMenu({ ...on, tree: treeOf(held(4), undefined), channel: channel(4) }));
  assert.deepEqual(items[5], {
    is: "submenu",
    label: "Move to Section",
    enabled: true,
    items: [entry("channels", "Channels", false), SEPARATOR, entry("new-section", "New Section…")],
  });
});

test("the channel's entries are off until ready, and Rename also for a faulted channel", () => {
  const states = (change: Partial<typeof on>) =>
    channelMenu({ ...on, ...change, channel: channel(2) }).flatMap((item) =>
      item.is === "separator" ? [] : [item.enabled !== false],
    );
  // Rename, Settings, Delete, Move to Section, Move Up, Move Down
  assert.deepEqual(states({ ready: false }), [false, true, false, true, true, true]);
  assert.deepEqual(states({ faulted: [channel(2)] }), [false, true, true, true, true, true]);
  assert.deepEqual(states({ faulted: [channel(1)] }), [true, true, true, true, true, true]);
  assert.deepEqual(states({ current: false }), [true, true, true, false, false, false]);
});

test("the header's menu: Channel Settings always, Delete until ready, Rename also for a faulted channel", () => {
  const menu = (rename: boolean, remove: boolean) => [
    entry("rename", "Rename…", rename),
    { is: "item", id: "settings", label: "Channel Settings…" },
    SEPARATOR,
    entry("delete", "Delete Channel…", remove),
  ];
  assert.deepEqual(pops(headerMenu({ ready: true, faulted: false })), menu(true, true));
  assert.deepEqual(pops(headerMenu({ ready: true, faulted: true })), menu(false, true));
  assert.deepEqual(pops(headerMenu({ ready: false, faulted: false })), menu(false, false));
});

test("64 sections fit the submenu the router takes, indented one em space a level", () => {
  const sections = layout(
    ...Array.from({ length: 64 }, (_, i): [number, string, number[], number?] => [
      i + 1,
      "\u{1F600}".repeat(64),
      [],
      i === 0 ? undefined : i,
    ]),
  );
  const items = pops(channelMenu({ ...on, tree: treeOf(held(4), sections), channel: channel(4) }));
  const submenu = items[5];
  assert.equal(submenu?.is === "submenu" && submenu.items.length, 67);
  for (const item of submenu?.is === "submenu" ? submenu.items : [])
    if (item.is === "item") assert.ok([...item.label].length <= 80);
  const first = submenu?.is === "submenu" ? submenu.items[1] : undefined;
  assert.equal(
    first?.is === "item" && first.label,
    `\u{2003}${"\u{1F600}".repeat(64)}`,
    "a whole name of the protocol's 64 code points and its indent",
  );
  const deepest = submenu?.is === "submenu" ? submenu.items[63] : undefined;
  assert.equal(
    deepest?.is === "item" && deepest.label,
    `${"\u{2003}".repeat(63)}${"\u{1F600}".repeat(16)}…`,
    "63 levels deep, the indent leaves 16 of the name",
  );
});

test("a label over 80 code points is cut with …, the limit the router takes", () => {
  const takes = (label: string) =>
    REQUESTS["menu:pop"].arg.is({ items: [{ is: "item", id: "a", label }] });
  assert.equal(cutLabel(""), "");
  assert.equal(cutLabel("a".repeat(80)), "a".repeat(80), "the limit");
  assert.equal(cutLabel("a".repeat(81)), `${"a".repeat(79)}…`, "one past it");
  assert.equal(
    cutLabel("\u{1F600}".repeat(80)),
    "\u{1F600}".repeat(80),
    "80 code points, 160 units",
  );
  assert.equal(cutLabel("\u{1F600}".repeat(81)), `${"\u{1F600}".repeat(79)}…`, "no half pair");
  assert.equal(cutLabel("a".repeat(100_000)), `${"a".repeat(79)}…`);
  for (const length of [80, 81, 161, 100_000])
    assert.ok(takes(cutLabel("\u{1F600}".repeat(length))), `${length} emoji`);
});

test("a section's menu is off while not current", () => {
  assert.deepEqual(pops(sectionMenu(true)), [
    entry("rename", "Rename…", true),
    entry("remove", "Remove", true),
  ]);
  assert.deepEqual(sectionMenu(false), [
    entry("rename", "Rename…", false),
    entry("remove", "Remove", false),
  ]);
});

test("the + menu: New Channel waits for ready, New Section for current", () => {
  assert.deepEqual(pops(addMenu({ ready: false, current: true })), [
    entry("new-channel", "New Channel…", false),
    entry("new-section", "New Section…", true),
  ]);
  assert.deepEqual(addMenu({ ready: true, current: false }), [
    entry("new-channel", "New Channel…", true),
    entry("new-section", "New Section…", false),
  ]);
});

/** The sections drawn with every one open but `folded`. */
const shown = (folded: string[], ...rows: Parameters<typeof layout>) => {
  const tree = treeOf([], layout(...rows));
  const open = tree.sections.map((group) => group.id).filter((id) => !folded.includes(id));
  return visibleSections(tree, open);
};
const rename = (byte: number): SectionEdit => ({ is: "rename", section: section(byte) });
const fresh = (opening: number, byte?: number): SectionEdit => ({
  is: "new",
  opening,
  ...(byte !== undefined && { channel: channel(byte) }),
});

test("a rename of a section that is gone closes", () => {
  const visible = shown([], [0xa1, "a", []]);
  assert.deepEqual(keptEdit(rename(0xa1), visible), rename(0xa1));
  assert.equal(keptEdit(rename(0xa2), visible), undefined);
  assert.deepEqual(keptEdit(fresh(1), visible), fresh(1));
  assert.equal(keptEdit(undefined, visible), undefined);
});

test("a rename of a section folded under its ancestor closes", () => {
  const rows: Parameters<typeof layout> = [
    [0xa1, "a", []],
    [0xa2, "b", [], 0xa1],
    [0xa3, "c", []],
  ];
  const folded = shown([section(0xa1)], ...rows);
  assert.equal(keptEdit(rename(0xa2), folded), undefined);
  assert.deepEqual(keptEdit(rename(0xa1), folded), rename(0xa1), "the folded one itself shows");
  assert.deepEqual(keptEdit(rename(0xa3), folded), rename(0xa3));
  assert.deepEqual(keptEdit(rename(0xa2), shown([], ...rows)), rename(0xa2));
});

test("a field is live only while it is the open edit and still shown", () => {
  const visible = shown([], [0xa1, "a", []], [0xa2, "b", [], 0xa1]);
  assert.equal(liveEdit(rename(0xa1), rename(0xa1), visible), true);
  assert.equal(liveEdit(rename(0xa1), undefined, visible), false);
  assert.equal(liveEdit(rename(0xa1), fresh(1), visible), false);
  assert.equal(liveEdit(rename(0xa1), rename(0xa2), visible), false);
  assert.equal(liveEdit(fresh(1, 1), fresh(1, 2), visible), false);
  assert.equal(liveEdit(fresh(1), fresh(1), visible), true);
  assert.equal(liveEdit(fresh(1), fresh(2), visible), false, "a second New Section… replaced it");
  const folded = shown([section(0xa1)], [0xa1, "a", []], [0xa2, "b", [], 0xa1]);
  assert.equal(liveEdit(rename(0xa2), rename(0xa2), folded), false);
  assert.equal(liveEdit(rename(0xa3), rename(0xa3), visible), false, "removed");
});

test("a field done closes its own edit and leaves one that replaced it", () => {
  assert.equal(afterDone(fresh(1), fresh(1)), undefined);
  assert.deepEqual(afterDone(fresh(1), fresh(2)), fresh(2));
  assert.deepEqual(afterDone(fresh(1, 1), fresh(2, 1)), fresh(2, 1));
  assert.equal(afterDone(fresh(1), undefined), undefined);
  assert.deepEqual(afterDone(rename(1), fresh(2)), fresh(2));
  assert.equal(afterDone(rename(1), rename(1)), undefined);
});

type Field = Parameters<typeof fieldLoss>[0];
const loss = (text: string, change: Partial<Field> = {}) =>
  fieldLoss({
    text,
    start: "",
    typed: true,
    sent: false,
    cancelled: false,
    current: true,
    live: true,
    ...change,
  });

test("a lost focus sends a name once and closes an empty one", () => {
  assert.equal(loss("Work"), "send");
  assert.equal(loss(" Work "), "send");
  assert.equal(loss("Work", { sent: true }), "none");
  assert.equal(loss("Work", { cancelled: true }), "none");
  assert.equal(loss("", { cancelled: true }), "none");
  assert.equal(loss(""), "close");
  assert.equal(loss("  \t\n"), "close", "a blank name is empty");
  assert.equal(loss("", { sent: true }), "none");
  assert.equal(loss("Work", { current: false }), "none");
  assert.equal(loss("", { current: false }), "close");
});

test("a lost focus on a field nothing was typed in closes with no act, whatever the text", () => {
  // The text can differ from `start` when the section was renamed elsewhere meanwhile: the old name is never sent back.
  assert.equal(loss("Old", { start: "New", typed: false }), "close");
  assert.equal(loss("Old", { start: "New", typed: false, current: false }), "close");
  assert.equal(loss("Old", { start: "New", typed: false, sent: true }), "none");
  assert.equal(loss("Old", { start: "New", typed: false, live: false }), "none");
  assert.equal(loss("Mine", { start: "New", typed: true }), "send", "what was typed wins");
});

test("a lost focus with the name unchanged closes with no act", () => {
  assert.equal(loss("Work", { start: "Work" }), "close");
  assert.equal(loss("  Work\n", { start: "Work" }), "close");
  assert.equal(loss("Work", { start: " Work " }), "close");
  assert.equal(loss("Works", { start: "Work" }), "send");
  assert.equal(loss("work", { start: "Work" }), "send", "a change of case is a change");
  assert.equal(loss("Work", { start: "Work", current: false }), "close");
  assert.equal(loss("Work", { start: "Work", sent: true }), "none");
});

test("a field that is no longer the live edit neither sends nor closes", () => {
  assert.equal(loss("Work", { live: false }), "none");
  assert.equal(loss("", { live: false }), "none");
  assert.equal(loss("Work", { start: "Work", live: false }), "none");
});

test("a field reacts to the end of its own act", () => {
  const rule = "Use up to 64 characters, with no hidden characters.";
  const made = { is: "made" } as const;
  const not = { is: "not-made", sentence: rule } as const;
  const silent = { is: "not-made" } as const;
  const react = (end: Parameters<typeof fieldReaction>[0], live = true, cancelled = false) =>
    fieldReaction(end, { live, cancelled });
  assert.deepEqual(react(made), { is: "close" });
  assert.deepEqual(react(made, false), { is: "close" });
  assert.deepEqual(react(made, true, true), { is: "none" }, "Esc closed it already");
  assert.deepEqual(react(not), { is: "stay", sentence: rule });
  assert.deepEqual(react(silent), { is: "stay" });
  assert.deepEqual(react(not, false), { is: "sidebar", sentence: rule });
  assert.deepEqual(react(not, true, true), { is: "sidebar", sentence: rule });
  assert.deepEqual(react(silent, false), { is: "none" });
});
