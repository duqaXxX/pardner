/**
 * What holds for every shared component alike (B4a): the pointing hand in each state and in both
 * themes, as a real window computes it, and a page that draws them all under the content policy
 * without an error or a blocked resource. A component adds its selectors to the tables.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { hover, openGallery, pointAway, problems, showGallery, tabTo } from "./components.ts";
import type { Page } from "./page-driver.ts";
import { literal } from "./page-driver.ts";

/** Everything a person clicks in the gallery, in the order Tab reaches it (it walks the list), and what the gallery shows of it disabled. */
const CLICKABLE = [
  "#b-plain",
  "#b-icon",
  "#b-prominent",
  "#row-rest .pd-row-main",
  "#row-chosen .pd-row-main",
  "#row-action .pd-row-main",
  "#tip-target",
  "#menu-main",
  "#after-menu",
];
/** What opens a dialog: a click on it covers the page, so that it is read at rest and with the focus only. */
const OPENERS = ["#dlg-open", "#alert-open"];
const DISABLED = ["#b-plain-off", "#b-icon-off", "#b-prominent-off"];

let page: Page;
before(async () => {
  page = await openGallery();
});
after(() => page.close());

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: the pointing hand over what can be clicked, in each state, and the arrow over what cannot`, async () => {
    await showGallery(page, theme);
    for (const sel of CLICKABLE)
      assert.equal(await page.style(sel, "cursor"), "pointer", `${sel} at rest`);
    for (const sel of DISABLED)
      assert.equal(await page.style(sel, "cursor"), "default", `${sel} at rest`);
    for (const sel of CLICKABLE) {
      await hover(page, sel);
      assert.equal(await page.style(sel, "cursor"), "pointer", `${sel} under the pointer`);
    }
    for (const sel of DISABLED) {
      await hover(page, sel);
      assert.equal(
        await page.style(sel, "cursor"),
        "default",
        `${sel} disabled, under the pointer`,
      );
    }
    await pointAway(page);
    await showGallery(page, theme);
    for (const sel of OPENERS)
      assert.equal(await page.style(sel, "cursor"), "pointer", `${sel} at rest`);
    for (const sel of [...CLICKABLE, ...OPENERS]) {
      await tabTo(page, sel);
      assert.equal(await page.style(sel, "cursor"), "pointer", `${sel} with the keyboard's focus`);
    }
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: the pointing hand over the entries of an open menu, the arrow over a disabled one, while the pointer is on it`, async () => {
    await showGallery(page, theme);
    await page.click("#menu-main");
    await page.until("document.querySelector('#menu-main + [role=menu]') !== null");
    const item = (n: number) => `#menu-main + [role=menu] [role=menuitem]:nth-child(${n})`;
    assert.equal(await page.style(item(1), "cursor"), "pointer");
    assert.equal(await page.style(item(3), "cursor"), "pointer");
    assert.equal(await page.style(item(2), "cursor"), "default");
    await hover(page, item(2));
    assert.equal(await page.style(item(2), "cursor"), "default");
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: in an open dialog the buttons have the hand, a disabled one the arrow, and the text field the text cursor`, async () => {
    await showGallery(page, theme);
    await page.click("#dlg-open");
    await page.until("document.querySelector('dialog[role=dialog]').open");
    const buttons = "dialog[role=dialog] .pd-dialog-actions button";
    assert.equal(await page.style("#dlg-field", "cursor"), "text");
    assert.equal(await page.style(`${buttons}:first-child`, "cursor"), "pointer");
    assert.equal(
      await page.style(`${buttons}:last-child`, "cursor"),
      "default",
      "Save waits for a name",
    );
    await page.click("#dlg-field");
    await page.type("x");
    await page.until(
      "!document.querySelector('dialog[role=dialog] .pd-button-prominent').disabled",
    );
    assert.equal(await page.style(`${buttons}:last-child`, "cursor"), "pointer");
    await tabTo(page, `${buttons}:first-child`);
    assert.equal(
      await page.style(`${buttons}:first-child`, "cursor"),
      "pointer",
      "with the keyboard's focus",
    );
  });
}

/** The other things a page may make clickable: an input of a button's kind, and an ARIA role that is clicked. */
const INPUT_TYPES = ["button", "submit", "reset", "file", "range"];
const ROLES = ["tab", "link", "switch", "checkbox", "option", "menuitemcheckbox", "menuitemradio"];

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: the hand over an input of a button's kind and over a clicked role, the arrow when it is disabled`, async () => {
    await showGallery(page, theme);
    // Built node by node: the page's policy refuses markup made from a string.
    const elements = (disabled: boolean) => [
      ...INPUT_TYPES.map((type) => ["input", { type, ...(disabled && { disabled: "" }) }]),
      ...ROLES.map((role) => [
        "span",
        { role, tabindex: "0", ...(disabled && { "aria-disabled": "true" }) },
      ]),
    ];
    const cursors = (disabled: boolean) =>
      page.eval<string[]>(
        `(() => { const host = document.createElement("div"); document.body.append(host);
          const out = ${literal(elements(disabled))}.map(([tag, attributes]) => {
            const el = document.createElement(tag);
            for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
            host.append(el);
            return getComputedStyle(el).cursor;
          });
          host.remove(); return out; })()`,
      );
    const count = INPUT_TYPES.length + ROLES.length;
    assert.deepEqual(await cursors(false), Array(count).fill("pointer"), "enabled");
    assert.deepEqual(await cursors(true), Array(count).fill("default"), "disabled");
  });

  test(`${theme}: the engine is told the theme, so that its own controls are drawn in it`, async () => {
    await showGallery(page, theme);
    assert.equal(await page.eval("getComputedStyle(document.documentElement).colorScheme"), theme);
  });
}

test("the gallery draws under the content policy without an error, a warning or a blocked resource", async () => {
  await showGallery(page);
  for (const sel of CLICKABLE) await page.click(sel);
  assert.deepEqual(await problems(page), []);
});

test("the recorder sees what the policy blocks and the console says, so that an empty list means something", async () => {
  await showGallery(page);
  await page.eval(
    "(() => { const style = document.createElement('style'); style.textContent = 'body{}'; document.head.append(style); console.error('boom'); })()",
  );
  await page.until("globalThis.__problems.length >= 2");
  const seen = (await problems(page)).join("\n");
  assert.match(seen, /blocked: style-src/);
  assert.match(seen, /console\.error: boom/);
});
