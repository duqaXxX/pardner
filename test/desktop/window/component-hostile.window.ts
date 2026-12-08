/**
 * Hostile text through every shared component (design 4.1, layer 1, for B4a): a label, a name, a
 * tooltip, a menu entry, a dialog's title and message that read `<img src=x onerror=...>`, `javascript:`
 * and the rest of the design's suite are drawn as text, make no element, run no script, and cause no
 * request or console error.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { attribute, openGallery, problems, showGallery } from "./components.ts";
import type { Page } from "./page-driver.ts";
import { literal } from "./page-driver.ts";
import { GALLERY_HOSTILE } from "./pages/gallery-texts.ts";

let page: Page;
before(async () => {
  page = await openGallery();
});
after(() => page.close());

/** What the components draw, whatever they are given: no text can add a tag to this list. */
const ALLOWED = ["BUTTON", "DIV", "SECTION", "SPAN", "P", "H2", "BDI"];

const stranger = (root: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(`${root} *`)})]
      .filter((el) => !${literal(ALLOWED)}.includes(el.tagName)).map((el) => el.tagName)`,
  );
const handlers = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll("*")].filter((el) => el.getAttributeNames().some((n) => n.startsWith("on"))).map((el) => el.tagName)`,
  );

test("the gallery has the design's hostile texts to draw, the attacks that become elements among them", () => {
  assert.ok(GALLERY_HOSTILE.length >= 30);
  assert.ok(GALLERY_HOSTILE.some((text) => text.includes("<img src=x onerror")));
  assert.ok(GALLERY_HOSTILE.some((text) => text.includes("javascript:")));
});

test("buttons, pills, rows and the tooltip's text show every text as written, and make no element", async () => {
  await showGallery(page);
  const drawn = await page.eval<{
    button: string[];
    pill: string[];
    row: string[];
    tip: string[];
    spoken: (string | null)[];
    label: (string | null)[];
  }>(
    `(() => { const q = (s) => [...document.querySelectorAll("#hostile " + s)];
      return { button: q("> .pd-button-plain").map((e) => e.textContent), pill: q("> .pd-pill").map((e) => e.textContent),
        row: q(".pd-row-name").map((e) => e.textContent), tip: q("[role=tooltip]").map((e) => e.textContent),
        spoken: q("> .pd-pill").map((e) => e.getAttribute("aria-label")), label: q(".pd-button-icon").map((e) => e.getAttribute("aria-label")) }; })()`,
  );
  const texts = [...GALLERY_HOSTILE];
  assert.deepEqual(drawn.button, texts);
  assert.deepEqual(drawn.pill, texts);
  assert.deepEqual(drawn.row, texts);
  assert.deepEqual(drawn.tip, texts);
  assert.deepEqual(drawn.spoken, texts);
  assert.deepEqual(drawn.label.slice(0, texts.length), texts);
  assert.deepEqual(await stranger("#hostile"), []);
  assert.deepEqual(await handlers(), []);
  assert.deepEqual(await page.eval("globalThis.__hits"), [], "no script ran");
  assert.deepEqual(await problems(page), [], "no request, no console error");
});

test("a menu's entries and a tooltip shown are the texts, and nothing else", async () => {
  await showGallery(page);
  await page.click("#hostile-menu");
  await page.until("document.querySelector('#hostile-menu + [role=menu]') !== null");
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('#hostile-menu + [role=menu] [role=menuitem]')].map((e) => e.textContent)",
    ),
    [...GALLERY_HOSTILE],
  );
  assert.deepEqual(await stranger("#hostile"), []);
  await page.press("Escape");
  await page.until("document.querySelector('#hostile-menu + [role=menu]') === null");
  const target = "#hostile .pd-tooltip-anchor";
  await page.click(`${target} button`);
  await page.until(`!document.querySelector("${target} [role=tooltip]").hidden`);
  assert.equal(
    await page.eval(`document.querySelector("${target} [role=tooltip]").children.length`),
    0,
  );
  assert.deepEqual(await handlers(), []);
  assert.deepEqual(await page.eval("globalThis.__hits"), []);
  assert.deepEqual(await problems(page), []);
});

test("a dialog's title, message and buttons are the texts, its buttons stay in the window, the default action has the focus", async () => {
  await showGallery(page);
  await page.click("#hostile-open");
  await page.until("document.querySelector('dialog.pd-dialog[open]') !== null");
  assert.equal(await page.text("dialog[open] h2"), GALLERY_HOSTILE[1]);
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('dialog[open] .pd-dialog-body > *')].map((e) => e.textContent)",
    ),
    [...GALLERY_HOSTILE],
  );
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('dialog[open] .pd-dialog-actions button')].map((e) => e.textContent)",
    ),
    [GALLERY_HOSTILE[3], GALLERY_HOSTILE[2]],
  );
  assert.equal(
    await page.eval("document.activeElement.textContent"),
    GALLERY_HOSTILE[2],
    "a body with no control starts on the default action",
  );
  assert.ok(
    await page.eval(
      "(() => { const r = document.querySelector('dialog[open] .pd-dialog-actions').getBoundingClientRect(); return r.bottom <= innerHeight && r.top >= 0; })()",
    ),
    "the buttons are in view although the message is longer than the window",
  );
  assert.equal(await attribute(page, "dialog[open]", "aria-modal"), "true");
  assert.deepEqual(await stranger("dialog[open]"), []);
  assert.deepEqual(await handlers(), []);
  assert.deepEqual(await page.eval("globalThis.__hits"), []);
  assert.deepEqual(await problems(page), []);
});
