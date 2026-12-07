/**
 * The shared button (B4a): plain, icon and prominent, each at rest, under the pointer, pressed, with
 * the keyboard's focus and disabled, driven with real mouse and key events in a real window.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  attribute,
  becomes,
  computed,
  enter,
  focusOn,
  hover,
  logged,
  matches,
  openGallery,
  pointAway,
  showGallery,
  styleIs,
} from "./components.ts";
import type { Page } from "./page-driver.ts";

let page: Page;
before(async () => {
  page = await openGallery();
});
after(() => page.close());

test("each kind rests on its tokens, and the icon button is a 30 point square", async () => {
  await showGallery(page);
  assert.equal(
    await page.style("#b-plain", "background-color"),
    await computed(page, "background-color", "var(--color-raised)"),
  );
  assert.equal(
    await page.style("#b-plain", "color"),
    await computed(page, "color", "var(--color-text)"),
  );
  assert.equal(
    await page.style("#b-prominent", "background-color"),
    await computed(page, "background-color", "var(--color-brand)"),
  );
  assert.equal(
    await page.style("#b-prominent", "color"),
    await computed(page, "color", "var(--color-brand-ink)"),
  );
  assert.equal(
    await page.style("#b-icon", "color"),
    await computed(page, "color", "var(--color-muted)"),
  );
  assert.equal(await page.style("#b-icon", "background-color"), "rgba(0, 0, 0, 0)");
  assert.deepEqual(
    await page.eval(
      "(() => { const r = document.getElementById('b-icon').getBoundingClientRect(); return [r.width, r.height]; })()",
    ),
    [30, 30],
  );
  assert.equal(
    await page.style("#b-plain", "border-radius"),
    await computed(page, "border-radius", "var(--radius-control)"),
  );
});

test("the same kinds in the dark theme take the dark tokens", async () => {
  await showGallery(page);
  const light = await page.style("#b-prominent", "background-color");
  await showGallery(page, "dark");
  assert.notEqual(await page.style("#b-prominent", "background-color"), light);
  assert.equal(
    await page.style("#b-prominent", "background-color"),
    await computed(page, "background-color", "var(--color-brand)"),
  );
  assert.equal(
    await page.style("#b-icon", "color"),
    await computed(page, "color", "var(--color-muted)"),
  );
});

test("a button is a button with a name: its text, or the label of an icon button", async () => {
  await showGallery(page);
  assert.equal(await page.eval("document.getElementById('b-plain').tagName"), "BUTTON");
  assert.equal(await attribute(page, "#b-plain", "type"), "button");
  assert.equal(await page.text("#b-plain"), "Plain");
  assert.equal(await attribute(page, "#b-icon", "aria-label"), "Close the panel");
});

test("under the pointer an icon button shows the hover ground, a plain one keeps its own, and moving away undoes it", async () => {
  await showGallery(page);
  await page.click("#b-icon");
  await becomes(page, "#b-icon", ":hover");
  await styleIs(
    page,
    "#b-icon",
    "background-color",
    await computed(page, "background-color", "var(--color-hover)"),
  );
  await pointAway(page);
  await becomes(page, "#b-icon", ":hover", false);
  await styleIs(page, "#b-icon", "background-color", "rgba(0, 0, 0, 0)");
  await page.click("#b-plain");
  await becomes(page, "#b-plain", ":hover");
  await styleIs(
    page,
    "#b-plain",
    "background-color",
    await computed(page, "background-color", "var(--color-raised)"),
  );
});

test("pressed, a button is dimmed to 0.8, read while the mouse button is down", async () => {
  await showGallery(page);
  await page.eval(
    `document.addEventListener("mousedown", (event) => { const el = event.target.closest("button");
      el.dataset.down = String(el.matches(":active")) + " " + getComputedStyle(el).opacity; }, true)`,
  );
  await page.click("#b-plain");
  await page.until("document.getElementById('b-plain').dataset.down !== undefined");
  assert.equal(await page.eval("document.getElementById('b-plain').dataset.down"), "true 0.8");
  await page.click("#b-icon");
  await page.until("document.getElementById('b-icon').dataset.down !== undefined");
  assert.equal(await page.eval("document.getElementById('b-icon').dataset.down"), "true 0.8");
  await styleIs(page, "#b-plain", "opacity", "1");
});

test("the real Tab key focuses a button and draws a ring, and a mouse click does not", async () => {
  await showGallery(page);
  assert.equal(await page.style("#b-plain", "outline-style"), "none");
  await page.press("Tab");
  await focusOn(page, "b-plain");
  await becomes(page, "#b-plain", ":focus-visible");
  await styleIs(page, "#b-plain", "outline-style", "solid");
  await styleIs(page, "#b-plain", "outline-width", "2px");
  await styleIs(
    page,
    "#b-plain",
    "outline-color",
    await computed(page, "color", "var(--color-brand)"),
  );
  await showGallery(page);
  await page.click("#b-prominent");
  await focusOn(page, "b-prominent");
  assert.ok(!(await matches(page, "#b-prominent", ":focus-visible")));
});

test("Enter and Space activate a focused button, once each", async () => {
  await showGallery(page);
  await page.press("Tab");
  await enter(page);
  await page.until("document.getElementById('log').textContent === 'b-plain'");
  await page.press(" ");
  await page.until("document.getElementById('log').textContent === 'b-plain,b-plain'");
  assert.equal(await logged(page), "b-plain,b-plain");
});

test("a disabled button is dimmed to 0.4, skipped by Tab, and a click on it does nothing", async () => {
  await showGallery(page);
  assert.equal(await page.style("#b-plain-off", "opacity"), "0.4");
  assert.equal(await page.style("#b-icon-off", "opacity"), "0.4");
  await page.press("Tab");
  await page.press("Tab");
  await focusOn(page, "b-icon", "b-plain-off, between them, is passed over");
  await page.click("#b-plain-off");
  await hover(page, "#b-icon-off");
  await styleIs(
    page,
    "#b-icon-off",
    "background-color",
    "rgba(0, 0, 0, 0)",
    "no hover ground while disabled",
  );
  await page.click("#b-prominent-off");
  assert.equal(await logged(page), "");
  assert.ok(await matches(page, "#b-prominent-off", ":disabled"));
});
