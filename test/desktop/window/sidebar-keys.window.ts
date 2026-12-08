/**
 * The sidebar by the keyboard (plan 6, "Keys"): the list is one tab stop, the arrows, Home and End move among its items, Return and Space
 * choose or fold, Right and Left unfold and fold, the context menu key and Shift+F10 pop the item's menu, and the `…` is a tab stop only
 * inside the focused item.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { attribute, becomes, styleIs, tab, tabTo } from "./components.ts";
import type { Page } from "./page-driver.ts";
import {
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
  assert.equal(await where(), "Your profile");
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
