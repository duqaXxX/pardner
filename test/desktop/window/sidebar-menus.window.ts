/**
 * The sidebar's menus in a real window (plan 3.3): the entries `menu:pop` receives in order, with each off state, what each choice does,
 * the `…` buttons and the `+` (native menus too), and the alert that Remove asks first (Cancel is the default).
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { type MenuItem, REQUESTS } from "../../../app/host-interface.ts";
import { attribute, computed, enter, hover, problems, styleIs } from "./components.ts";
import type { Page } from "./page-driver.ts";
import {
  acts,
  called,
  calls,
  centre,
  change,
  channel,
  count,
  give,
  headerOf,
  log,
  openSidebar,
  rightClick,
  rowOf,
  sectionId,
  show,
  texts,
} from "./sidebar.ts";

let page: Page;
before(async () => {
  page = await openSidebar();
});
after(() => page.close());

const ONE = channel(0x01);
const TWO = channel(0x02);
const THREE = channel(0x03);
const FOUR = channel(0x04);
const W = sectionId(0xa1);
const C = sectionId(0xa2);

/** W holds channels 1, 2, 3; C is inside it and empty; channel 4 is under "Channels". */
const FILLED = {
  channels: [ONE, TWO, THREE, FOUR].map((id): [string, number] => [id, 0]),
  names: [[TWO, "beta"]] as [string, string][],
  sections: [
    { id: W, name: "Work", channels: [ONE, TWO, THREE] },
    { id: C, name: "Clients", channels: [], parent: W },
  ],
};

const item = (id: string, label: string, enabled?: boolean): MenuItem => ({
  is: "item",
  id,
  label,
  ...(enabled !== undefined && { enabled }),
});

const ROW_MENU = [
  item("rename", "Rename…", true),
  item("settings", "Channel Settings…"),
  item("delete", "Delete Channel…", true),
  {
    is: "submenu",
    label: "Move to Section",
    enabled: true,
    items: [
      item(W, "Work", false),
      item(C, "\u{2003}Clients", true),
      item("channels", "Channels", true),
      item("new-section", "New Section…"),
    ],
  },
  item("move-up", "Move Up", true),
  item("move-down", "Move Down", true),
];

const MORE = `${rowOf(TWO)} [aria-label="Channel actions"]`;

test("a row's right click and its … pop one list, in order, with the submenu", async () => {
  await show(page, FILLED);
  await rightClick(page, `${rowOf(TWO)} .pd-row-main`);
  assert.deepEqual(await called(page, "popMenu"), [{ items: ROW_MENU }]);
  await hover(page, `${rowOf(TWO)} .pd-row-main`);
  await page.click(MORE);
  const [, second] = await called(page, "popMenu", 2);
  assert.deepEqual(second, { items: ROW_MENU });
  assert.ok(REQUESTS["menu:pop"].arg.is(second), "the router takes it");
  assert.deepEqual(
    await log(page),
    [`choose:${TWO}`],
    "the … chose nothing: the hover's click did",
  );
  assert.deepEqual(await problems(page), []);
});

test("the row's … is a button of 22, hidden until the pointer or the keyboard is on the row", async () => {
  await show(page, FILLED);
  assert.equal(await attribute(page, MORE, "aria-haspopup"), "menu");
  await styleIs(page, `${rowOf(TWO)} .pd-row-action`, "opacity", "0");
  await hover(page, `${rowOf(TWO)} .pd-row-main`);
  await styleIs(page, `${rowOf(TWO)} .pd-row-action`, "opacity", "1");
  assert.equal(
    await page.eval(`document.querySelector('${MORE}').getBoundingClientRect().width`),
    22,
  );
});

test("the entries are off while the device is not ready or not current, and Rename for a faulted channel", async () => {
  await show(page, { ...FILLED, current: false }, { ready: false });
  await rightClick(page, `${rowOf(TWO)} .pd-row-main`);
  const [asked] = (await called(page, "popMenu")) as { items: MenuItem[] }[];
  const off = asked?.items.flatMap((entry) => (entry.enabled === false ? [entry.label] : []));
  assert.deepEqual(off, ["Rename…", "Delete Channel…", "Move to Section", "Move Up", "Move Down"]);
  await show(page, FILLED, { channels: { faulted: [TWO] } });
  await rightClick(page, `${rowOf(TWO)} .pd-row-main`);
  const [faulted] = (await called(page, "popMenu")) as { items: MenuItem[] }[];
  assert.deepEqual(faulted?.items[0], item("rename", "Rename…", false));
});

/** Pops channel TWO's menu with `choice` as the person's. */
async function choose(choice: string) {
  await show(page, FILLED);
  await page.set({ popMenu: choice });
  await rightClick(page, `${rowOf(TWO)} .pd-row-main`);
  await called(page, "popMenu");
}

test("Rename… and Channel Settings… open their forms, and Delete Channel… asks the owner", async () => {
  await choose("rename");
  assert.deepEqual(await called(page, "openWindow"), [
    {
      content: {
        kind: "form",
        form: { is: "rename", what: "channel", target: TWO, current: "beta" },
      },
    },
  ]);
  await show(page, FILLED);
  await page.set({ popMenu: "rename" });
  await rightClick(page, `${rowOf(ONE)} .pd-row-main`);
  assert.deepEqual(await called(page, "openWindow"), [
    { content: { kind: "form", form: { is: "rename", what: "channel", target: ONE } } },
  ]);
  await choose("settings");
  assert.deepEqual(await called(page, "openWindow"), [
    { content: { kind: "form", form: { is: "settings", channel: TWO } } },
  ]);
  await choose("delete");
  await page.until(`side.log.includes("delete:${TWO}")`);
  assert.deepEqual(await problems(page), []);
});

test("Move to Section and Move Up and Down send the act of the shown order", async () => {
  for (const [choice, act] of [
    [C, { is: "move-channel", channel: TWO, section: C }],
    ["channels", { is: "move-channel", channel: TWO }],
    ["move-up", { is: "move-channel", channel: TWO, section: W, before: ONE }],
    ["move-down", { is: "move-channel", channel: TWO, section: W }],
  ] as const) {
    await choose(choice);
    await page.until("side.log.length === 1");
    assert.deepEqual(await acts(page), [act], choice);
  }
  assert.deepEqual(await problems(page), []);
});

/** FILLED as it reads once channel TWO is in Clients. */
const IN_CLIENTS = [
  { id: W, name: "Work", channels: [ONE, THREE] },
  { id: C, name: "Clients", channels: [TWO], parent: W },
];

test("a channel moved here into a closed section opens it and the closed sections above it, once the move is drawn", async () => {
  await show(page, FILLED, { folded: [C] });
  await page.set({ popMenu: C });
  await rightClick(page, `${rowOf(TWO)} .pd-row-main`);
  await called(page, "arrange");
  // Closed again above it before the relay's echo: nothing is on screen to open for yet.
  await change(page, { folded: [W, C] });
  assert.equal(await count(page, headerOf(C)), 0);
  await give(page, { sections: IN_CLIENTS });
  await page.until(`document.querySelector('${rowOf(TWO)}') !== null`);
  assert.equal((await log(page)).at(-1), "fold:", "no section is closed");
  // It opened for the move alone: closed by the person, it stays closed at the next delivery.
  await change(page, { folded: [C] });
  await give(page, { sections: IN_CLIENTS.map((section) => ({ ...section })) });
  assert.equal(await count(page, rowOf(TWO)), 0);
  assert.deepEqual(await problems(page), []);
});

test("a channel moved on another Mac into a closed section opens nothing, and so does a move made here that is refused", async () => {
  await show(page, FILLED, { folded: [C] });
  await give(page, { sections: IN_CLIENTS });
  assert.equal(await count(page, rowOf(TWO)), 0);
  assert.deepEqual(await log(page), []);
  await show(page, FILLED, { folded: [C] });
  await page.set({ popMenu: C, arrange: { is: "not-saved" } });
  await rightClick(page, `${rowOf(TWO)} .pd-row-main`);
  await page.until("document.querySelector('.pd-side-problem') !== null");
  await give(page, { sections: IN_CLIENTS });
  assert.equal(await count(page, rowOf(TWO)), 0);
  assert.deepEqual(await log(page), ["arrange:move-channel"]);
});

test("a menu closed with no choice does nothing", async () => {
  await choose("channels"); // the control: a choice is acted on
  await page.until("side.log.length === 1");
  await show(page, FILLED);
  await rightClick(page, `${rowOf(TWO)} .pd-row-main`);
  await called(page, "popMenu");
  assert.deepEqual(await log(page), []);
  assert.deepEqual(await calls(page, "openWindow"), []);
});

const SECTION_MENU = (on: boolean) => [item("rename", "Rename…", on), item("remove", "Remove", on)];
const SECTION_MORE = `${headerOf(W)} [aria-label="Section actions"]`;
// The one menu the sidebar draws is the persons' (`persons-menu.window.ts`); the rows' and the `+`'s are the system's.
const NO_PAGE_MENU = "[role=menu]:not(.pd-persons)";

test("a section's header and its … pop one native menu, Rename… and Remove", async () => {
  await show(page, FILLED);
  await rightClick(page, `${headerOf(W)} .pd-side-fold`);
  assert.deepEqual(await called(page, "popMenu"), [{ items: SECTION_MENU(true) }]);
  assert.equal(await attribute(page, SECTION_MORE, "aria-haspopup"), "menu");
  await page.click("#elsewhere");
  await styleIs(page, `${headerOf(W)} .pd-side-more`, "opacity", "0");
  await hover(page, `${headerOf(W)} .pd-side-name`);
  await styleIs(page, `${headerOf(W)} .pd-side-more`, "opacity", "1");
  assert.equal(
    await page.eval(`document.querySelector('${SECTION_MORE}').getBoundingClientRect().width`),
    22,
  );
  await page.click(SECTION_MORE);
  const [, second] = await called(page, "popMenu", 2);
  assert.deepEqual(second, { items: SECTION_MENU(true) });
  assert.equal(await count(page, NO_PAGE_MENU), 0, "the page draws no menu of its own");
  assert.deepEqual(await log(page), [`fold:${W}`], "the … folded nothing: the hover's click did");
  await give(page, { current: false });
  await page.click(SECTION_MORE);
  const [, , off] = await called(page, "popMenu", 3);
  assert.deepEqual(off, { items: SECTION_MENU(false) });
  assert.deepEqual(await problems(page), []);
});

test("the choice of a section's … is acted on", async () => {
  await show(page, FILLED);
  await page.set({ popMenu: "rename" });
  await hover(page, `${headerOf(W)} .pd-side-name`);
  await page.click(SECTION_MORE);
  await page.until("document.activeElement?.value === 'Work'");
});

const ADD = '[aria-label="New channel or section"]';
const ADD_MENU = (channelOn: boolean, sectionOn: boolean) => [
  item("new-channel", "New Channel…", channelOn),
  item("new-section", "New Section…", sectionOn),
];

test("the + pops New Channel… and New Section…, each off until it can be done, and is off when neither can", async () => {
  await show(page, FILLED);
  assert.equal(await attribute(page, ADD, "aria-haspopup"), "menu");
  await page.set({ popMenu: "new-channel" });
  await page.click(ADD);
  const [asked] = await called(page, "popMenu");
  assert.deepEqual(asked, { items: ADD_MENU(true, true) });
  assert.ok(REQUESTS["menu:pop"].arg.is(asked), "the router takes it");
  assert.equal(await count(page, NO_PAGE_MENU), 0, "the page draws no menu of its own");
  assert.deepEqual(await called(page, "openWindow"), [
    { content: { kind: "form", form: { is: "create" } } },
  ]);
  await page.set({ popMenu: null });
  await change(page, { ready: false });
  await page.click(ADD);
  const [, unready] = await called(page, "popMenu", 2);
  assert.deepEqual(unready, { items: ADD_MENU(false, true) });
  await change(page, { ready: true });
  await give(page, { current: false });
  await page.click(ADD);
  const [, , behind] = await called(page, "popMenu", 3);
  assert.deepEqual(behind, { items: ADD_MENU(true, false) });
  await change(page, { ready: false });
  assert.equal(await page.eval(`document.querySelector('${ADD}').disabled`), true);
  assert.equal((await calls(page, "openWindow")).length, 1, "a menu closed with no choice");
});

test("the + says what it is for under the pointer, inside the sidebar and whole with no channel under it", async () => {
  for (const data of [FILLED, {}]) {
    await show(page, data, { width: 200 });
    // A move alone: a click would pop the menu.
    const at = await centre(page, ADD);
    await page.mouse("move", at.x, at.y, { button: "none" });
    await page.until("!document.querySelector('.pd-side-channels [role=tooltip]').hidden");
    assert.equal(await page.text(".pd-side-channels [role=tooltip]"), "New channel or section");
    const tip = await page.eval<{ left: number; right: number; painted: string[] }>(
      `(() => { const t = document.querySelector('.pd-side-channels [role=tooltip]');
        t.style.pointerEvents = 'auto';
        const r = t.getBoundingClientRect();
        const painted = [r.top + 3, r.bottom - 3].map((y) => document.elementFromPoint(r.left + r.width / 2, y)?.className);
        t.style.pointerEvents = '';
        return { left: r.left, right: r.right, painted }; })()`,
    );
    assert.ok(tip.left >= 0 && tip.right <= 200, `${tip.left} to ${tip.right}`);
    assert.deepEqual(tip.painted, ["pd-tooltip", "pd-tooltip"], "nothing clips it");
  }
});

const DIALOG = "dialog[open]";

/** Opens the Remove alert of W from its header's menu. */
async function remove() {
  await page.set({ popMenu: "remove" });
  await rightClick(page, `${headerOf(W)} .pd-side-fold`);
  await page.until(`document.querySelector('${DIALOG}') !== null`);
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: Remove asks first, with Cancel as the default`, async () => {
    await show(page, FILLED, {}, theme);
    await remove();
    assert.equal(await attribute(page, DIALOG, "role"), "alertdialog");
    assert.equal(await page.text(`${DIALOG} h2`), "Remove section “Work”?");
    assert.equal(
      await page.text(`${DIALOG} .pd-dialog-body`),
      "Its channels go to Channels, and its sections move up one level.",
    );
    assert.deepEqual(await texts(page, `${DIALOG} button`), ["Cancel", "Remove"]);
    assert.equal(
      await page.style(`${DIALOG} .pd-button-prominent`, "background-color"),
      await computed(page, "background-color", "var(--color-del-text)"),
    );
    assert.equal(await page.eval("document.activeElement.textContent"), "Cancel");
    await enter(page);
    await page.until(`document.querySelector('${DIALOG}') === null`);
    assert.deepEqual(await acts(page), []);
    await remove();
    await page.press("Escape");
    await page.until(`document.querySelector('${DIALOG}') === null`);
    assert.deepEqual(await acts(page), []);
    await remove();
    await page.click(`${DIALOG} .pd-button-prominent`);
    await page.until(`document.querySelector('${DIALOG}') === null`);
    await page.until("side.log.includes('arrange:remove')");
    assert.deepEqual(await acts(page), [{ is: "remove", section: W }]);
  });
}

for (const where of [".pd-dialog-body", "h2"]) {
  test(`Remove alert: a click on ${where}, then Return, removes nothing`, async () => {
    await show(page, FILLED);
    await remove();
    await page.click(`${DIALOG} ${where}`);
    await page.eval("document.addEventListener('keydown', () => { globalThis.__entered = true; })");
    await enter(page);
    await page.until("globalThis.__entered === true");
    assert.equal(await count(page, DIALOG), 1);
    assert.deepEqual(await acts(page), []);
  });
}

test("the alert goes with its section, and does not come back with it", async () => {
  await show(page, FILLED);
  await remove();
  await give(page, { sections: [] });
  await page.until(`document.querySelector('${DIALOG}') === null`);
  await give(page, { sections: FILLED.sections });
  assert.equal(await count(page, DIALOG), 0);
  assert.deepEqual(await acts(page), []);
});

test("a refused act is said under the header, until the next act", async () => {
  await show(page, FILLED);
  await page.set({ arrange: { is: "not-saved" } });
  await page.set({ popMenu: "move-up" });
  await rightClick(page, `${rowOf(TWO)} .pd-row-main`);
  await page.until("document.querySelector('.pd-side-problem') !== null");
  assert.equal(
    await page.text(".pd-side-problem"),
    "Pardner could not save the change. Try again.",
  );
  assert.equal(
    await page.style(".pd-side-problem", "color"),
    await computed(page, "color", "var(--color-side-del-text)"),
  );
  await page.set({ arrange: { is: "queued", name: "0".repeat(32) } });
  await rightClick(page, `${rowOf(TWO)} .pd-row-main`);
  await page.until("document.querySelector('.pd-side-problem') === null");
});
