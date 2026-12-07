/**
 * The channel row (B4a): at rest, under the pointer, chosen, with its count and its trailing action,
 * which shows on hover and on the keyboard's focus and never on a click's leftover focus.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  attribute,
  becomes,
  computed,
  enter,
  hover,
  logged,
  matches,
  openGallery,
  pointAway,
  showGallery,
  tabTo,
} from "./components.ts";
import type { Page } from "./page-driver.ts";
import { waitFor } from "./wait.ts";

let page: Page;
before(async () => {
  page = await openGallery();
});
after(() => page.close());

const HALF = "color-mix(in srgb, var(--color-side-raised) 50%, transparent)";
const TRANSPARENT = "rgba(0, 0, 0, 0)";
const opacity = (selector: string) => page.style(selector, "opacity");

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: a row at rest is bare, under the pointer it is raised at half strength, chosen it is raised and semibold`, async () => {
    await showGallery(page, theme);
    assert.equal(await page.style("#row-rest", "background-color"), TRANSPARENT);
    assert.equal(
      await page.style("#row-rest", "color"),
      await computed(page, "color", "var(--color-side-text)"),
    );
    assert.equal(
      await page.style("#row-rest .pd-row-hash", "color"),
      await computed(page, "color", "var(--color-side-muted)"),
    );
    assert.equal(await page.style("#row-rest .pd-row-main", "font-weight"), "400");
    assert.equal(await page.style("#row-rest", "height"), "30px");
    await hover(page, "#row-rest .pd-row-main");
    assert.equal(
      await page.style("#row-rest", "background-color"),
      await computed(page, "background-color", HALF),
    );
    await pointAway(page);
    assert.equal(await page.style("#row-rest", "background-color"), TRANSPARENT);
    const raised = await computed(page, "background-color", "var(--color-side-raised)");
    assert.equal(await page.style("#row-chosen", "background-color"), raised);
    assert.equal(await page.style("#row-chosen .pd-row-main", "font-weight"), "600");
    assert.equal(
      await page.style("#row-chosen .pd-row-hash", "color"),
      await computed(page, "color", "var(--color-side-brand-text)"),
    );
    await hover(page, "#row-chosen .pd-row-main");
    assert.equal(
      await page.style("#row-chosen", "background-color"),
      raised,
      "a chosen row keeps its own ground under the pointer",
    );
  });
}

test("a row is a button that names the channel, says it is the current one, and counts what waits", async () => {
  await showGallery(page);
  assert.equal(await attribute(page, "#row-rest .pd-row-main", "aria-current"), null);
  assert.equal(await attribute(page, "#row-chosen .pd-row-main", "aria-current"), "true");
  assert.equal(await attribute(page, "#row-rest .pd-row-hash", "aria-hidden"), "true");
  assert.equal(await page.text("#row-rest .pd-row-name"), "general");
  assert.equal(await page.text("#row-count .pd-badge"), "3");
  assert.equal(await attribute(page, "#row-count .pd-badge", "aria-label"), "3 waiting for you");
  assert.equal(await page.eval("document.querySelector('#row-rest .pd-badge')"), null);
});

test("a count of none draws no badge, and the row is as one without a count", async () => {
  await showGallery(page);
  assert.equal(await page.eval("document.querySelector('#row-zero .pd-badge')"), null);
  assert.equal(await page.text("#row-zero .pd-row-name"), "quiet");
  assert.equal(
    await page.eval("document.getElementById('row-zero').textContent"),
    await page.eval("document.getElementById('row-rest').textContent.replace('general', 'quiet')"),
  );
});

test("a click and Enter choose the row", async () => {
  await showGallery(page);
  await page.click("#row-count .pd-row-main");
  await page.until("document.getElementById('log').textContent === 'row-count'");
  assert.equal(await logged(page), "row-count");
  await showGallery(page); // Tab starts again from the top of the page
  await tabTo(page, "#row-rest .pd-row-main");
  await enter(page);
  await page.until("document.getElementById('log').textContent === 'row-rest'");
  assert.equal(await logged(page), "row-rest");
});

test("the keyboard's focus draws a ring inside the row", async () => {
  await showGallery(page);
  await tabTo(page, "#row-rest .pd-row-main");
  await becomes(page, "#row-rest .pd-row-main", ":focus-visible");
  assert.equal(await page.style("#row-rest .pd-row-main", "outline-style"), "solid");
  assert.equal(
    await page.style("#row-rest .pd-row-main", "outline-color"),
    await computed(page, "color", "var(--color-side-brand)"),
  );
});

test("the trailing action is hidden at rest, shows under the pointer, and the row's text steps aside for it", async () => {
  await showGallery(page);
  assert.equal(await opacity("#row-action .pd-row-action"), "0");
  assert.equal(await page.style("#row-action .pd-row-action", "pointer-events"), "none");
  const room = "document.querySelector('#row-action .pd-row-main').getBoundingClientRect()";
  assert.equal(await page.eval(`${room}.width`), 248 - 16, "the row fills the sidebar");
  const badgeRight = () =>
    page.eval<number>(
      "document.querySelector('#row-action .pd-badge').getBoundingClientRect().right",
    );
  const before = await badgeRight();
  await hover(page, "#row-action .pd-row-main");
  assert.equal(await opacity("#row-action .pd-row-action"), "1");
  assert.equal(await page.style("#row-action .pd-row-action", "pointer-events"), "auto");
  const actionLeft = await page.eval<number>(
    "document.querySelector('#row-action .pd-row-action').getBoundingClientRect().left",
  );
  assert.ok((await badgeRight()) <= actionLeft, "the count is not covered");
  assert.ok((await badgeRight()) < before, "the count moved left, and stays a pill");
  assert.equal(await page.style("#row-action .pd-row-action button", "cursor"), "pointer");
  assert.equal(
    await page.eval(
      "document.querySelector('#row-action .pd-row-action button').getBoundingClientRect().width",
    ),
    22,
  );
  await pointAway(page);
  assert.equal(await opacity("#row-action .pd-row-action"), "0");
  assert.equal(await badgeRight(), before, "and back when the pointer leaves");
});

test("the action shows when the keyboard reaches the row or the action, and not for a click's leftover focus", async () => {
  await showGallery(page);
  await tabTo(page, "#row-action .pd-row-main");
  assert.equal(await opacity("#row-action .pd-row-action"), "1");
  await tabTo(page, "#row-action .pd-row-action button");
  assert.equal(await opacity("#row-action .pd-row-action"), "1");
  await becomes(page, "#row-action .pd-row-action button", ":focus-visible");
  await showGallery(page);
  // The focus a click gave is not shown as the keyboard's, and a script's focus() after it is not either.
  await page.click("#row-rest .pd-row-main");
  await waitFor("the click's focus", () =>
    page.eval("document.activeElement === document.querySelector('#row-rest .pd-row-main')"),
  );
  await page.eval("document.querySelector('#row-action .pd-row-main').focus()");
  assert.ok(!(await matches(page, "#row-action .pd-row-main", ":focus-visible")));
  assert.equal(
    await opacity("#row-action .pd-row-action"),
    "0",
    "focus from a click is not the keyboard's",
  );
});

test("the action is a menu: a click on it opens it, chooses nothing, and the action stays while the menu is open", async () => {
  await showGallery(page);
  await hover(page, "#row-action .pd-row-main"); // its click chooses the row: the log's first entry
  await page.click("#row-action .pd-row-action button");
  await page.until("document.querySelector('#row-action [role=menu]') !== null");
  assert.equal(await logged(page), "row-action", "the action's click chose nothing");
  await page.click("#row-rest .pd-row-main"); // the pointer leaves the row, the menu is closed by the click outside
  await page.until("document.querySelector('#row-action [role=menu]') === null");
  assert.equal(await opacity("#row-action .pd-row-action"), "0");
});

test("a menu open on the keyboard keeps the action in view when the pointer is elsewhere", async () => {
  await showGallery(page);
  await page.click("#row-rest .pd-row-main");
  await tabTo(page, "#row-action .pd-row-action button");
  await page.press("Down");
  await page.until("document.querySelector('#row-action [role=menu]') !== null");
  assert.equal(await opacity("#row-action .pd-row-action"), "1");
});

test("a name too long for the row is cut with an ellipsis and keeps the count in view", async () => {
  await showGallery(page);
  assert.equal(await page.style("#row-long .pd-row-name", "text-overflow"), "ellipsis");
  assert.ok(
    await page.eval(
      "(() => { const n = document.querySelector('#row-long .pd-row-name'); return n.scrollWidth > n.clientWidth; })()",
    ),
  );
  assert.ok(
    await page.eval(
      "document.querySelector('#row-long .pd-badge').getBoundingClientRect().right <= document.getElementById('row-long').getBoundingClientRect().right",
    ),
  );
});
