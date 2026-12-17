/**
 * The name field of New Section… and Rename… in a real window (plan 3.3 and 6, "The name field"): Return sends once, Esc closes with no
 * act, a press anywhere outside commits first (a row, the conversation, an empty place, a text beside, a right
 * press; a press inside sends nothing), a composition's Return and a focus lost with the window send nothing.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { attribute, computed, problems, styleIs } from "./components.ts";
import type { Page } from "./page-driver.ts";
import {
  acts,
  called,
  change,
  channel,
  count,
  give,
  headerOf,
  log,
  openSidebar,
  outline,
  rightClick,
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
const C = sectionId(0xa2);
const RULE = "Use up to 64 characters, with no hidden characters.";

const FILLED = {
  channels: [
    [ONE, 0],
    [TWO, 0],
  ] as [string, number][],
  sections: [
    { id: W, name: "Work", channels: [ONE] },
    { id: C, name: "Clients", channels: [], parent: W },
  ],
};

const FIELD = "input[aria-label='Section name']";
const open = () => page.until(`document.activeElement?.matches(${JSON.stringify(FIELD)}) === true`);
const gone = () => page.until(`document.querySelector(${JSON.stringify(FIELD)}) === null`);
const value = () => page.eval<string>(`document.querySelector(${JSON.stringify(FIELD)}).value`);

/** The field of New Section…, from the `+`. */
async function newSection(data = FILLED) {
  await show(page, data);
  await page.set({ popMenu: "new-section" });
  await page.click('[aria-label="New channel or section"]');
  await open();
  await page.set({ popMenu: null }); // a later menu is closed with no choice
}

/** The field of a section's Rename…, from its header's menu. */
async function rename(section = W, data = FILLED) {
  await show(page, data);
  await page.set({ popMenu: "rename" });
  await rightClick(page, `${headerOf(section)} .pd-side-fold`);
  await open();
}

test("New Section… opens an empty field above the sections, and Return sends its name once", async () => {
  await newSection();
  assert.equal(await value(), "");
  assert.equal((await outline(page))[0], "[field]");
  assert.equal(await page.style(".pd-side-channels", "margin-top"), "8px");
  await page.type("Home");
  await page.type("\r");
  await page.type("\r");
  await gone();
  assert.deepEqual(await acts(page), [{ is: "new", name: "Home" }]);
  assert.deepEqual(await problems(page), []);
});

test("New Section… from a channel's menu puts that channel in it", async () => {
  await show(page, FILLED);
  await page.set({ popMenu: "new-section" });
  await rightClick(page, `${rowOf(TWO)} .pd-row-main`);
  await open();
  await page.type("Home\r");
  await gone();
  assert.deepEqual(await acts(page), [{ is: "new", name: "Home", channel: TWO }]);
});

test("Rename… stands in place of the header, indented as it, with the name selected", async () => {
  await rename(C);
  assert.equal(await value(), "Clients");
  assert.equal(await count(page, `${headerOf(C)} .pd-side-fold`), 0);
  assert.equal(
    await page.eval(
      "document.activeElement.selectionStart + ':' + document.activeElement.selectionEnd",
    ),
    "0:7",
  );
  const left = (selector: string) =>
    page.eval<number>(
      `document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().left`,
    );
  assert.equal(await left(FIELD), 12 + 12, "one level in");
  await page.type("Others\r");
  await gone();
  assert.deepEqual(await acts(page), [{ is: "rename", section: C, name: "Others" }]);
});

/** The sections of FILLED with W named `name`, as another device's rename leaves them. */
const renamedElsewhere = (name: string) => ({
  sections: [
    { id: W, name, channels: [ONE] },
    { id: C, name: "Clients", channels: [], parent: W },
  ],
});

test("a rename field nothing was typed in shows the name another device gave, and Return sends nothing", async () => {
  await rename();
  assert.equal(await value(), "Work");
  await give(page, renamedElsewhere("Office"));
  await page.until(`document.querySelector(${JSON.stringify(FIELD)}).value === "Office"`);
  assert.equal(
    await page.eval(
      "document.activeElement.selectionStart + ':' + document.activeElement.selectionEnd",
    ),
    "0:6",
    "still selected, so the next key replaces it",
  );
  await page.type("\r");
  await gone();
  assert.deepEqual(await acts(page), []);
  await page.until(`document.activeElement?.matches('${headerOf(W)} .pd-side-fold') === true`);
  assert.equal(
    (await outline(page)).includes("OFFICE"),
    true,
    "the header shows the other device's name",
  );
});

test("a rename field nothing was typed in sends nothing on a press outside either, after another device renamed", async () => {
  await rename();
  await give(page, renamedElsewhere("Office"));
  await page.until(`document.querySelector(${JSON.stringify(FIELD)}).value === "Office"`);
  await page.click("#elsewhere");
  await gone();
  assert.deepEqual(await acts(page), []);
});

test("a rename field typed in keeps what was typed when another device renames, and sends it", async () => {
  await rename();
  await page.type("Mine");
  await give(page, renamedElsewhere("Office"));
  await page.until(`document.querySelector(${JSON.stringify(FIELD)}).value === "Mine"`);
  await page.type("\r");
  await gone();
  assert.deepEqual(await acts(page), [{ is: "rename", section: W, name: "Mine" }]);
});

test("Return gives the focus back to the section it renamed, or to the list's tab stop", async () => {
  await rename();
  await page.type("Others\r");
  await gone();
  await page.until(`document.activeElement?.matches('${headerOf(W)} .pd-side-fold') === true`);
  await newSection();
  await page.type("Home\r");
  await gone();
  await page.until(
    "document.activeElement?.matches('.pd-side-list [data-nav]') === true && document.activeElement.tabIndex === 0",
  );
});

test("Return of a composition sends nothing", async () => {
  await newSection();
  await page.type("ha");
  const enter = (composing: boolean) =>
    page.eval(
      `document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: ${composing}, bubbles: true, cancelable: true }))`,
    );
  await enter(true);
  assert.deepEqual(await acts(page), []);
  assert.equal(await count(page, FIELD), 1);
  await enter(false);
  await gone();
  assert.deepEqual(await acts(page), [{ is: "new", name: "ha" }]);
});

test("Esc closes with no act, and gives the focus back to the section it renamed", async () => {
  await rename();
  await page.type("Other");
  await page.press("Escape");
  await gone();
  assert.deepEqual(await acts(page), []);
  await page.until(`document.activeElement?.matches('${headerOf(W)} .pd-side-fold') === true`);
  await newSection();
  await page.type("Other");
  await page.press("Escape");
  await gone();
  assert.deepEqual(await acts(page), []);
});

for (const [what, selector, right] of [
  ["a row", `${rowOf(TWO)} .pd-row-main`, false],
  ["the conversation", "#elsewhere", false],
  ["a text beside", ".pd-empty h2", false],
  ["a row, with the right button", `${rowOf(TWO)} .pd-row-main`, true],
] as const) {
  test(`a press on ${what} after typing sends the name`, async () => {
    await newSection();
    await page.type("Home");
    if (right) await rightClick(page, selector);
    else await page.click(selector);
    await gone();
    assert.deepEqual(await acts(page), [{ is: "new", name: "Home" }]);
  });
}

test("the press commits before the row it lands on is chosen", async () => {
  await newSection();
  await page.type("Home");
  await page.click(`${rowOf(TWO)} .pd-row-main`);
  await gone();
  await page.until("side.log.length === 2");
  assert.deepEqual(await log(page), ["arrange:new", `choose:${TWO}`]);
});

test("a press on a row below a field that only closes still chooses the row", async () => {
  await newSection();
  await page.click(`${rowOf(TWO)} .pd-row-main`);
  await gone();
  await page.until(`side.log.includes("choose:${TWO}")`);
  await rename();
  await page.click(`${rowOf(TWO)} .pd-row-main`);
  await gone();
  await page.until(`side.log.includes("choose:${TWO}")`);
  assert.deepEqual(await acts(page), []);
});

test("a right press on a row below a field that only closes still pops that row's menu", async () => {
  const rows = [3, 4, 5].map((n): [string, number] => [channel(n), 0]);
  await newSection({ ...FILLED, channels: [...FILLED.channels, ...rows] });
  await page.set({ popMenu: "delete" });
  await rightClick(page, `${rowOf(channel(4))} .pd-row-main`);
  await gone();
  await page.until("side.log.length === 1");
  assert.deepEqual(await log(page), [`delete:${channel(4)}`]);
});

test("a refusal that answers a press waits for its end: the row under the pointer is the one chosen", async () => {
  const rows = [3, 4, 5].map((n): [string, number] => [channel(n), 0]);
  await newSection({ ...FILLED, channels: [...FILLED.channels, ...rows] });
  await page.type("x".repeat(65)); // refused on the page, before the release
  await page.click(`${rowOf(channel(4))} .pd-row-main`);
  await page.until("document.querySelector('.pd-side-field p') !== null");
  await page.until(`side.log.includes("choose:${channel(4)}")`);
  assert.equal(await page.text(".pd-side-field p"), RULE);
});

const SIX = {
  ...FILLED,
  channels: [...FILLED.channels, ...[3, 4, 5, 6].map((n): [string, number] => [channel(n), 0])],
};

/** A New Section field that already shows a refusal under it: a name too long, then Return. */
async function refused() {
  await newSection(SIX);
  await page.type("x".repeat(65));
  await page.type("\r");
  await page.until("document.querySelector('.pd-side-field p') !== null");
}

test("with a refusal shown, a click on a row chooses that row", async () => {
  await refused();
  await page.click(`${rowOf(channel(4))} .pd-row-main`);
  await page.until("side.log.length > 0");
  assert.deepEqual(await log(page), [`choose:${channel(4)}`]);
});

test("with a refusal shown, a right press on a row pops that row's menu", async () => {
  await refused();
  await page.set({ popMenu: "delete" });
  await rightClick(page, `${rowOf(channel(4))} .pd-row-main`);
  await page.until("side.log.length > 0");
  assert.deepEqual(await log(page), [`delete:${channel(4)}`]);
});

test("with the sidebar's line shown over the field, a press that sends the name still lands on its row", async () => {
  await show(page, SIX);
  // A move that is refused only once the field is open: its sentence goes to the line above it.
  await page.set({ popMenu: "channels", arrange: { is: "not-saved" } });
  await page.eval("side.hold('arrange')");
  await rightClick(page, `${rowOf(ONE)} .pd-row-main`);
  await page.until("side.log.length === 1");
  await page.set({ popMenu: "new-section" });
  await page.click('[aria-label="New channel or section"]');
  await open();
  await page.eval("side.release('arrange')");
  await page.until("document.querySelector('.pd-side-problem') !== null");
  await page.set({ arrange: { is: "queued", name: "0".repeat(32) } });
  await page.type("Home");
  await page.click(`${rowOf(channel(4))} .pd-row-main`);
  await gone();
  await page.until("side.log.length === 3");
  assert.deepEqual(await log(page), [
    "arrange:move-channel",
    "arrange:new",
    `choose:${channel(4)}`,
  ]);
  assert.equal(
    await count(page, ".pd-side-problem"),
    0,
    "and the line goes once the press is over",
  );
});

test("a held Return sends nothing: the key that chose New Section… does not answer the field it opened", async () => {
  await newSection();
  await page.type("Ho");
  await page.keys(
    (["keyDown", "char", "keyUp"] as const).map((type) => ({
      type,
      keyCode: "\r",
      modifiers: type === "keyUp" ? [] : ["isAutoRepeat" as const],
    })),
  );
  await page.type("me");
  assert.deepEqual(await acts(page), []);
  await page.type("\r");
  await gone();
  assert.deepEqual(await acts(page), [{ is: "new", name: "Home" }]);
});

test("a press inside the field sends nothing and keeps it open", async () => {
  await newSection();
  await page.type("Home");
  await page.click(FIELD);
  await open();
  assert.deepEqual(await acts(page), []);
});

test("a name unchanged or blank closes with no act on a press outside", async () => {
  await rename();
  await page.click("#elsewhere");
  await gone();
  await newSection();
  await page.type("   ");
  await page.click("#elsewhere");
  await gone();
  assert.deepEqual(await acts(page), []);
});

test("a focus lost with the window commits nothing; one lost inside the window commits", async () => {
  await newSection();
  await page.type("Home");
  await page.eval("document.hasFocus = () => false, document.activeElement.blur()");
  assert.deepEqual(await acts(page), []);
  assert.equal(await count(page, FIELD), 1);
  await page.eval(
    `delete document.hasFocus, document.querySelector(${JSON.stringify(FIELD)}).focus()`,
  );
  await page.eval("document.hasFocus = () => true, document.activeElement.blur()");
  await gone();
  assert.deepEqual(await acts(page), [{ is: "new", name: "Home" }]);
});

test("a refusal keeps the field open with its text and the sentence under it, and the next Return sends again", async () => {
  await newSection();
  await page.set({ arrange: { is: "refused", why: "bad-input" } });
  await page.type("Home\r");
  await page.until("document.querySelector('.pd-side-field p') !== null");
  assert.equal(await page.text(".pd-side-field p"), RULE);
  assert.equal(
    await page.style(".pd-side-field p", "color"),
    await computed(page, "color", "var(--color-side-del-text)"),
  );
  assert.equal(await value(), "Home");
  assert.equal(await count(page, ".pd-side-problem"), 0, "not on the sidebar's line too");
  await page.set({ arrange: { is: "queued", name: "0".repeat(32) } });
  await page.type("\r");
  await gone();
  assert.equal((await acts(page)).length, 2);
});

test("Return on an empty field says the rule", async () => {
  await newSection();
  await page.type("\r");
  await page.until("document.querySelector('.pd-side-field p') !== null");
  assert.equal(await page.text(".pd-side-field p"), RULE);
  assert.deepEqual(await acts(page), [], "the router would refuse it: it is not sent");
});

/** New Section… from the `+` over an open field, chosen once the open field has `answered`, as from a menu left open until then. */
async function askAgain(answered: () => Promise<unknown>) {
  await page.set({ popMenu: "new-section" });
  await page.eval("side.hold('popMenu')");
  await page.click('[aria-label="New channel or section"]');
  await answered();
  await page.eval("side.release('popMenu')");
  await page.until(`document.activeElement?.value === ""`);
  assert.equal(await count(page, FIELD), 1);
}

test("New Section… asked again commits the open name and opens a fresh field", async () => {
  await newSection();
  await page.type("Home");
  await askAgain(gone);
  assert.deepEqual(await acts(page), [{ is: "new", name: "Home" }]);
});

test("New Section… replaces a field left open by a refusal, sentence and all", async () => {
  await newSection();
  await page.set({ arrange: { is: "refused", why: "bad-input" } });
  await page.type("Home");
  await askAgain(() => page.until("document.querySelector('.pd-side-field p') !== null"));
  assert.equal(await count(page, ".pd-side-field p"), 0);
  assert.equal((await acts(page)).length, 1);
});

test("a rename of a section that goes, or is folded under another, closes and sends nothing", async () => {
  await rename(C);
  await page.type("Others");
  await change(page, { folded: [W] });
  await gone();
  await change(page, { folded: [] });
  assert.equal(await count(page, FIELD), 0, "the unfold does not bring it back");
  await rename();
  await page.type("Others");
  await give(page, { sections: [] });
  await gone();
  assert.deepEqual(await acts(page), []);
});

const off = () =>
  page.eval<[boolean, string | null]>(
    `[document.querySelector(${JSON.stringify(FIELD)}).readOnly, document.querySelector(${JSON.stringify(FIELD)}).getAttribute("aria-disabled")]`,
  );

test("a field is off while the device is not current: it takes no text and sends nothing", async () => {
  await newSection();
  await page.type("Home");
  await page.until(`document.querySelector(${JSON.stringify(FIELD)}).value === "Home"`);
  await give(page, { current: false });
  assert.deepEqual(await off(), [true, "true"]);
  assert.equal(
    await page.style(FIELD, "color"),
    await computed(page, "color", "var(--color-side-muted)"),
  );
  assert.equal(await page.style(FIELD, "cursor"), "default");
  await page.type("x\r");
  assert.equal(await value(), "Home");
  await page.click("#elsewhere");
  assert.equal(await count(page, FIELD), 1);
  assert.deepEqual(await acts(page), []);
});

test("a field caught while the device is not current still closes with Esc", async () => {
  await rename();
  await page.type("Others");
  await give(page, { current: false });
  await page.press("Escape");
  await gone();
  await page.until(`document.activeElement?.matches('${headerOf(W)} .pd-side-fold') === true`);
  assert.deepEqual(await acts(page), []);
});

test("a field opened while the device is not current has the focus, and closes with Esc", async () => {
  await show(page, FILLED);
  // The device stops being current while the menu is open.
  await page.set({ popMenu: "rename" });
  await page.eval("side.hold('popMenu')");
  await rightClick(page, `${headerOf(W)} .pd-side-fold`);
  await called(page, "popMenu");
  await give(page, { current: false });
  await page.eval("side.release('popMenu')");
  await open();
  assert.deepEqual(await off(), [true, "true"]);
  await page.press("Escape");
  await gone();
  assert.deepEqual(await acts(page), []);
});

test("a field takes the focus back when the device is current again, unless another control has it", async () => {
  await newSection();
  await page.type("Home");
  await give(page, { current: false });
  await page.click("#elsewhere");
  await page.until("document.activeElement === document.body");
  await give(page, { current: true });
  await open();
  assert.deepEqual(await off(), [false, null]);
  await give(page, { current: false });
  await page.click(`${rowOf(TWO)} .pd-row-main`);
  await page.until(`side.log.includes("choose:${TWO}")`);
  await give(page, { current: true });
  assert.equal(
    await page.eval(`document.activeElement.matches('${rowOf(TWO)} .pd-row-main')`),
    true,
  );
  assert.deepEqual(await acts(page), []);
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: the field is 28 high on the sidebar's surface with its line, named Section name`, async () => {
    await show(page, FILLED, {}, theme);
    await page.set({ popMenu: "new-section" });
    await rightClick(page, `${rowOf(TWO)} .pd-row-main`);
    await open();
    assert.equal(await attribute(page, FIELD, "aria-label"), "Section name");
    assert.equal(await page.style(FIELD, "height"), "28px");
    await styleIs(
      page,
      FIELD,
      "background-color",
      await computed(page, "background-color", "var(--color-side-surface)"),
    );
    assert.equal(
      await page.style(FIELD, "border-top-color"),
      await computed(page, "color", "var(--color-side-line)"),
    );
    assert.equal(await page.style(FIELD, "border-top-width"), "1px");
    assert.equal(await page.style(FIELD, "cursor"), "text");
  });
}

/** New Section… from the `+` on a window whose sections are all closed, the name typed and sent. */
async function makeClosed(name: string) {
  await show(page, FILLED, { open: [] });
  await page.set({ popMenu: "new-section" });
  await page.click('[aria-label="New channel or section"]');
  await open();
  await page.set({ popMenu: null });
  await page.type(name);
  await page.type("\r");
}

const reads = (section: string, label: string) =>
  page.until(
    `document.querySelector('${headerOf(section)} .pd-side-fold')?.ariaLabel === "${label}"`,
  );

test("a section made here is open as it arrives, one from another device is closed, and so is an older one of the same name", async () => {
  const [made, theirs] = [sectionId(0xa3), sectionId(0xa4)];
  await makeClosed("Work");
  await gone();
  await reads(W, "Unfold Work");
  const office = { id: theirs, name: "Office", channels: [] };
  await give(page, { sections: [...FILLED.sections, office] });
  await reads(theirs, "Unfold Office");
  await give(page, {
    sections: [...FILLED.sections, office, { id: made, name: "Work", channels: [TWO] }],
  });
  await reads(made, "Fold Work");
  assert.equal(await count(page, rowOf(TWO)), 1, "its channel is drawn");
  await reads(W, "Unfold Work");
  await reads(theirs, "Unfold Office");
  // Closed again by the person, it stays closed: it is opened once.
  await page.click(`${headerOf(made)} .pd-side-fold`);
  await reads(made, "Unfold Work");
  await give(page, {
    sections: [...FILLED.sections, { id: made, name: "Work", channels: [TWO] }],
  });
  await reads(made, "Unfold Work");
  assert.deepEqual(await problems(page), []);
});

test("a section that was not made opens nothing: a later one of that name is closed", async () => {
  const theirs = sectionId(0xa4);
  await show(page, FILLED, { open: [] });
  await page.set({ arrange: { is: "not-saved" }, popMenu: "new-section" });
  await page.click('[aria-label="New channel or section"]');
  await open();
  await page.set({ popMenu: null });
  await page.type("Home\r");
  await page.until(`document.body.innerText.includes("Pardner could not save the change.")`);
  await give(page, {
    sections: [...FILLED.sections, { id: theirs, name: "Home", channels: [] }],
  });
  await reads(theirs, "Unfold Home");
  assert.deepEqual(await problems(page), []);
});
