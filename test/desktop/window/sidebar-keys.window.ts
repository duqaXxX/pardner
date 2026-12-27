/**
 * The sidebar by the keyboard (plan 6, "Keys"): the list is one tab stop, the arrows, Home and End move among its items, Return and Space
 * choose or fold, Right and Left unfold and fold, the context menu key and Shift+F10 pop the item's menu, and the `…` is a tab stop only
 * inside the focused item.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { REQUESTS } from "../../../app/host-interface.ts";
import { attribute, becomes, styleIs, tab, tabTo } from "./components.ts";
import { literal, type Page } from "./page-driver.ts";
import {
  acts,
  called,
  calls,
  change,
  channel,
  give,
  headerOf,
  log,
  openSidebar,
  rowOf,
  sectionId,
  show,
} from "./sidebar.ts";

let page: Page;
before(async () => {
  page = await openSidebar();
});
after(() => page.close());

const ONE = channel(0x01);
const TWO = channel(0x02);
const W = sectionId(0xa1);
const Z = sectionId(0xa2);

const FILLED = {
  channels: [
    [ONE, 0],
    [TWO, 0],
  ] as [string, number][],
  names: [
    [ONE, "alpha"],
    [TWO, "beta"],
  ] as [string, string][],
  sections: [
    { id: W, name: "Work", channels: [ONE] },
    { id: Z, name: "Zoo", channels: [] },
  ],
};

/** What holds the focus, in the words of the list: a name, `No channels`, or a button's label. */
const where = () =>
  page.eval<string>(`(() => { const el = document.activeElement;
    if (el.matches(".pd-row-main")) return el.querySelector(".pd-row-name").textContent;
    return el.getAttribute("aria-label") ?? el.textContent; })()`);
const at = (what: string) =>
  page.until(`(() => { const el = document.activeElement;
    const said = el.matches(".pd-row-main") ? el.querySelector(".pd-row-name").textContent : el.getAttribute("aria-label") ?? el.textContent;
    return said === ${JSON.stringify(what)}; })()`);
/** How many items of the list, and how many of their `…` buttons, Tab stops on. */
const stops = () =>
  page.eval<[number, number]>(
    `["[data-nav]", "[aria-haspopup]"].map((what) =>
      [...document.querySelectorAll(".pd-side-list [data-row] " + what)].filter((e) => e.tabIndex === 0).length)`,
  );

async function press(key: string, then: string, modifiers: "shift"[] = []) {
  await page.press(key, modifiers);
  await at(then);
}

/** Tab to the list from the top of the page. */
async function enterList(first: string) {
  await tab(page);
  await at(first);
}

/** Tab to a stop in "Channels", whose `+` comes before its rows. */
async function enterChannels(first: string) {
  await enterList("New channel or section");
  await enterList(first);
}

test("the list is one tab stop: the arrows, Home and End move among the board, headers, rows and No channels", async () => {
  await show(page, FILLED, { board: true });
  assert.deepEqual(await stops(), [1, 0]);
  await enterList("Sessions");
  await press("Down", "Fold Work");
  await press("Down", "alpha");
  await press("Down", "Fold Zoo");
  await press("Down", "No channels");
  await press("Down", "beta");
  await press("Down", "beta");
  await press("Home", "Sessions");
  await press("Up", "Sessions");
  await press("End", "beta");
  await press("Up", "No channels");
  assert.deepEqual(await stops(), [1, 0], "only the focused one");
});

test("Tab enters at the chosen row, and leaves the list after the item's own …", async () => {
  await show(page, FILLED, { chosen: TWO });
  await enterChannels("beta");
  await tab(page);
  assert.equal(await where(), "Channel actions");
  await styleIs(page, `${rowOf(TWO)} .pd-row-action`, "opacity", "1");
  await tab(page);
  assert.equal(await where(), "Persons and profile");
  await page.press("Tab", ["shift"]);
  await at("Channel actions");
});

test("a section header's … shows and is reached from the header by Tab, and Tab comes back to the last item", async () => {
  await show(page, FILLED);
  await enterList("Fold Work");
  await tab(page);
  assert.equal(await where(), "Section actions");
  await styleIs(page, `${headerOf(W)} .pd-side-more`, "opacity", "1");
  await tab(page);
  assert.equal(await where(), "New channel or section", "the other items are no stops");
  await page.press("Tab", ["shift"]);
  await at("Section actions");
});

test("Return chooses a row and folds a header, Space too", async () => {
  await show(page, FILLED, { chosen: TWO });
  await enterChannels("beta");
  await press("Up", "No channels");
  await press("Home", "Fold Work");
  await page.type("\r");
  await page.until("side.log.length === 1");
  await at("Unfold Work");
  await page.type(" ");
  await page.until("side.log.length === 2");
  await press("Down", "alpha");
  await page.type("\r");
  await page.until("side.log.length === 3");
  assert.deepEqual(await log(page), [`fold:${W}`, "fold:", `choose:${ONE}`]);
});

test("Right unfolds and Left folds a header, and neither does the other's work", async () => {
  await show(page, FILLED);
  await enterList("Fold Work");
  await press("Right", "Fold Work");
  assert.deepEqual(await log(page), []);
  await press("Left", "Unfold Work");
  await press("Left", "Unfold Work");
  await press("Right", "Fold Work");
  assert.deepEqual(await log(page), [`fold:${W}`, "fold:"]);
});

test("the context menu key and Shift+F10 pop the menu of the item with the focus", async () => {
  await show(page, FILLED);
  await enterList("Fold Work");
  await page.press("F10", ["shift"]);
  const [section] = (await called(page, "popMenu")) as { items: { label?: string }[] }[];
  assert.deepEqual(
    section?.items.map((item) => item.label),
    ["Rename…", "Remove"],
  );
  await press("Down", "alpha");
  await page.eval(
    "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true }))",
  );
  const [, row] = (await called(page, "popMenu", 2)) as { items: { label?: string }[] }[];
  assert.equal(row?.items[0]?.label, "Rename…");
  assert.equal(row?.items[1]?.label, "Channel Settings…");
  assert.equal((await calls(page, "popMenu")).length, 2, "one menu for each key");
});

/** Where a menu popped from the keyboard must open: the bottom left corner of the row of `selector`, in whole points. */
const cornerOf = (selector: string) =>
  page.eval<{ x: number; y: number }>(
    `(() => { const r = document.querySelector(${literal(selector)}).closest("[data-row]").getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.bottom) }; })()`,
  );
const contextKey = () =>
  page.eval(
    "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ContextMenu', bubbles: true, cancelable: true }))",
  );

test("a menu popped from the keyboard opens beside the row that has the focus, the pointer's stays where it is", async () => {
  await show(page, FILLED);
  await enterList("Fold Work");
  await press("Down", "alpha");
  await press("Down", "Fold Zoo");
  await page.press("F10", ["shift"]);
  const [section] = (await called(page, "popMenu")) as { at?: unknown }[];
  assert.deepEqual(
    section?.at,
    await cornerOf(`${headerOf(Z)} .pd-side-fold`),
    "a section's header",
  );
  await press("Down", "No channels");
  await press("Down", "beta");
  await contextKey();
  const [, row] = (await called(page, "popMenu", 2)) as { at?: unknown }[];
  assert.deepEqual(row?.at, await cornerOf(`${rowOf(TWO)} .pd-row-main`), "a channel's row");
  // The … reached by Tab and pressed with Return: the focus is on the button, the menu is the row's.
  await tab(page);
  await at("Channel actions");
  await page.type("\r");
  const [, , more] = (await called(page, "popMenu", 3)) as { at?: unknown }[];
  assert.deepEqual(more?.at, await cornerOf(`${rowOf(TWO)} .pd-row-main`), "the … by the keyboard");
  // The pointer: the menu is the system's, at the pointer.
  await page.click(`${rowOf(TWO)} [aria-label="Channel actions"]`);
  const [, , , pointed] = (await called(page, "popMenu", 4)) as object[];
  assert.equal("at" in (pointed ?? {}), false, "the … by the pointer");
  assert.equal(
    (await calls(page, "popMenu")).every((asked) => REQUESTS["menu:pop"].arg.is(asked)),
    true,
    "the router takes each",
  );
});

test("the + popped from the keyboard opens beside the button, popped by the pointer it does not", async () => {
  await show(page, FILLED);
  await tabTo(page, '[aria-label="New channel or section"]');
  await page.type("\r");
  const [key] = (await called(page, "popMenu")) as { at?: unknown }[];
  const corner = await page.eval(
    `(() => { const r = document.querySelector('[aria-label="New channel or section"]').getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.bottom) }; })()`,
  );
  assert.deepEqual(key?.at, corner);
  await page.click('[aria-label="New channel or section"]');
  const [, pointed] = (await called(page, "popMenu", 2)) as object[];
  assert.equal("at" in (pointed ?? {}), false);
});

const IN_ZOO = [
  { id: W, name: "Work", channels: [ONE] },
  { id: Z, name: "Zoo", channels: [TWO] },
];
const focusIsOn = (id: string) =>
  page.until(`document.activeElement?.matches('${rowOf(id)} .pd-row-main') === true`);

test("Move to Section chosen from the keyboard keeps the focus on the moved row", async () => {
  await show(page, FILLED);
  await enterList("Fold Work");
  await press("Down", "alpha");
  await press("Down", "Fold Zoo");
  await press("Down", "No channels");
  await press("Down", "beta");
  await page.set({ popMenu: Z });
  await contextKey();
  await called(page, "arrange");
  // The relay's echo moves the row under another section: the row is drawn again there.
  await give(page, { sections: IN_ZOO });
  await focusIsOn(TWO);
  // The tab stop went with it, and the keys go on from there.
  await press("Up", "Fold Zoo");
});

test("Move to Section chosen from the row's … by the keyboard keeps the focus on the moved row after a render before the echo", async () => {
  await show(page, FILLED);
  await enterList("Fold Work");
  await press("Down", "alpha");
  // The … is a Tab stop inside the focused row: the focus is on the button, which the row's own refocus must count as the row.
  await tab(page);
  await at("Channel actions");
  await page.set({ popMenu: Z });
  await page.type("\r");
  await called(page, "arrange");
  // Something else is drawn before the relay's echo.
  await give(page, {
    names: [
      [ONE, "alpha"],
      [TWO, "gamma"],
    ],
  });
  await page.until(`document.querySelector('${rowOf(TWO)} .pd-row-name').textContent === "gamma"`);
  // The echo moves the row into Zoo, which draws it again there.
  await give(page, {
    sections: [
      { id: W, name: "Work", channels: [] },
      { id: Z, name: "Zoo", channels: [ONE] },
    ],
  });
  await focusIsOn(ONE);
});

/** Marks the row of `id` as it is drawn now, so that `redrawn` tells when another element has taken its place. */
const mark = (id: string) =>
  page.eval(`window.drawnRow = document.querySelector('${rowOf(id)}'); undefined`);
/** Waits for the row of `id` to be drawn again, and answers whether the focus is on the page's body: nothing took it back. */
const redrawn = async (id: string) => {
  await page.until(
    `document.querySelector('${rowOf(id)}') !== null && document.querySelector('${rowOf(id)}') !== window.drawnRow`,
  );
  return page.eval<boolean>("document.activeElement === document.body");
};
/** The focus on the row of `beta`, as a person who pressed the context menu key there has it. */
async function onBeta() {
  await show(page, FILLED);
  await enterList("Fold Work");
  await press("Down", "alpha");
  await press("Down", "Fold Zoo");
  await press("Down", "No channels");
  await press("Down", "beta");
}

test("a menu popped from the keyboard that chooses nothing takes no focus back later", async () => {
  await onBeta();
  await page.set({ popMenu: null });
  await contextKey();
  await called(page, "popMenu");
  // The focus stays on the row; the echo of another device moves it, which draws it again.
  await mark(TWO);
  await give(page, { sections: IN_ZOO });
  assert.equal(await redrawn(TWO), true, "the focus was not given back");
  assert.deepEqual(await acts(page), [], "nothing was chosen, so nothing was asked");
});

test("a move chosen from the keyboard that is refused takes no focus back later", async () => {
  await onBeta();
  await page.set({ popMenu: Z, arrange: { is: "not-saved" } });
  await contextKey();
  await page.until("document.querySelector('.pd-side-problem') !== null");
  await mark(TWO);
  await give(page, { sections: IN_ZOO });
  assert.equal(await redrawn(TWO), true, "the focus was not given back");
});

test("a choice that is not a move, chosen from the keyboard, takes no focus back later", async () => {
  await onBeta();
  await page.set({ popMenu: "rename" });
  await contextKey();
  await called(page, "openWindow");
  await mark(TWO);
  await give(page, { sections: IN_ZOO });
  assert.equal(await redrawn(TWO), true, "the focus was not given back");
});

test("a press after a move chosen from the keyboard drops the focus it would give back", async () => {
  await onBeta();
  await page.set({ popMenu: Z });
  await contextKey();
  await called(page, "arrange");
  // A press on text, which nothing can focus, takes the focus from the row before the echo moves it.
  await page.click(".pd-side-title-channels");
  await page.until("document.activeElement === document.body");
  await mark(TWO);
  await give(page, { sections: IN_ZOO });
  assert.equal(await redrawn(TWO), true, "the focus was not given back");
});

test("a row moved from the keyboard to a section that is closed opens it, and keeps the focus on the moved row", async () => {
  await show(page, FILLED, { folded: [Z] });
  await enterList("Fold Work");
  await press("Down", "alpha");
  await press("Down", "Unfold Zoo");
  await press("Down", "beta");
  await page.set({ popMenu: Z });
  await contextKey();
  await called(page, "arrange");
  await give(page, { sections: IN_ZOO });
  await focusIsOn(TWO);
  assert.equal((await log(page)).at(-1), "fold:", "no section is closed");
});

for (const width of [200, 248]) {
  test(`depth 20, width ${width}: the keyboard's focus never scrolls the list sideways`, async () => {
    const sections = Array.from({ length: 20 }, (_, i) => ({
      id: sectionId(i + 1),
      name: `level ${i}`,
      channels: i === 19 ? [ONE] : [],
      ...(i > 0 && { parent: sectionId(i) }),
    }));
    await show(page, { channels: [[ONE, 3]], names: [[ONE, "alpha"]], sections }, { width });
    const left = () => page.eval<number>("document.querySelector('.pd-side-list').scrollLeft");
    await enterList("Fold level 0");
    for (let level = 1; level < 20; level++) {
      await press("Down", `Fold level ${level}`);
      assert.equal(await left(), 0, `level ${level}`);
      await tab(page);
      assert.equal(await left(), 0, `the … of level ${level}`);
      await page.press("Tab", ["shift"]);
      await at(`Fold level ${level}`);
    }
    await press("Down", "alpha");
    await tab(page);
    await at("Channel actions");
    assert.equal(await left(), 0, "the deepest row and its …");
  });
}

test("the tab stop stays on an item when the data changes, and moves to one that is left when it goes", async () => {
  await show(page, FILLED, { chosen: TWO });
  await enterChannels("beta");
  await press("Home", "Fold Work");
  await give(page, { names: [[ONE, "renamed"]] });
  assert.deepEqual(await stops(), [1, 1]);
  assert.equal(await attribute(page, `${headerOf(W)} .pd-side-fold`, "tabindex"), "0");
  await give(page, { sections: [] });
  assert.deepEqual(await stops(), [1, 1]);
  assert.equal(
    await attribute(page, `${rowOf(TWO)} .pd-row-main`, "tabindex"),
    "0",
    "the chosen row",
  );
  await change(page, { chosen: undefined });
  assert.deepEqual(await stops(), [1, 1]);
});

test("a click puts the tab stop on what was clicked", async () => {
  await show(page, FILLED, { chosen: TWO });
  await page.click(`${rowOf(ONE)} .pd-row-main`);
  await page.until("side.log.length === 1");
  assert.equal(await attribute(page, `${rowOf(ONE)} .pd-row-main`, "tabindex"), "0");
  assert.deepEqual(await stops(), [1, 1]);
  await press("Down", "Fold Zoo");
  await becomes(page, `${headerOf(Z)} .pd-side-fold`, ":focus-visible");
});

test("an arrow in the name field moves in its text, not in the list", async () => {
  await show(page, FILLED);
  await page.set({ popMenu: "new-section" });
  await tabTo(page, '[aria-label="New channel or section"]');
  await page.type("\r");
  await page.until("document.activeElement.matches('input')");
  await page.type("ab");
  await page.press("Home");
  await page.until("document.activeElement.selectionStart === 0");
  assert.equal(await page.eval("document.activeElement.matches('input')"), true);
});
