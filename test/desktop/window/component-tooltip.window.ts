/**
 * The tooltip (B4a): shown after its delay under the pointer and on the keyboard's focus, hidden when
 * either leaves and on Escape, described by `aria-describedby`, drawn in both themes.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import {
  attribute,
  becomes,
  computed,
  focusOn,
  hover,
  matches,
  openGallery,
  pointAway,
  showGallery,
  tabTo,
} from "./components.ts";
import type { Page } from "./page-driver.ts";

let page: Page;
before(async () => {
  page = await openGallery();
});
after(() => page.close());

const hidden = (button: string) =>
  page.eval<boolean>(`document.querySelector("${button} + [role=tooltip]").hidden`);
const shown = (button: string) =>
  page.until(`!document.querySelector("${button} + [role=tooltip]").hidden`);

test("a tooltip is described by its text, and hidden until something calls it", async () => {
  await showGallery(page);
  const id = await attribute(page, "#tip-target + [role=tooltip]", "id");
  assert.ok(id);
  assert.equal(await attribute(page, "#tip-target", "aria-describedby"), id);
  assert.equal(
    await page.eval("document.querySelector('#tip-target + [role=tooltip]').textContent"),
    "Opens the thread",
  );
  assert.ok(await hidden("#tip-target"));
  assert.equal(await page.style("#tip-target + [role=tooltip]", "display"), "none");
});

test("under the pointer it shows after the delay and not before, and goes when the pointer leaves", async () => {
  await showGallery(page);
  await page.eval(
    `(() => { const anchor = document.querySelector("#tip-target").parentElement;
      const tip = anchor.querySelector("[role=tooltip]");
      anchor.addEventListener("mouseenter", () => { globalThis.__enter = performance.now(); });
      new MutationObserver(() => { if (!tip.hidden) globalThis.__shown ??= performance.now(); }).observe(tip, { attributes: true });
    })()`,
  );
  await hover(page, "#tip-target");
  await shown("#tip-target");
  const waited = await page.eval<number>("globalThis.__shown - globalThis.__enter");
  assert.ok(waited >= 350 && waited < 1500, `shown after ${waited} ms`);
  assert.equal(await page.style("#tip-target + [role=tooltip]", "display"), "block");
  await pointAway(page);
  await page.until("document.querySelector('#tip-target + [role=tooltip]').hidden");
});

test("a pointer that leaves before the delay shows nothing", async () => {
  await showGallery(page);
  await hover(page, "#tip-target");
  await pointAway(page);
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.ok(await hidden("#tip-target"), "it did not show after the pointer had gone");
});

test("the keyboard's focus shows it, moving on hides it, and Escape hides it", async () => {
  await showGallery(page);
  await tabTo(page, "#tip-target");
  await shown("#tip-target");
  await becomes(page, "#tip-target", ":focus-visible");
  await page.press("Escape");
  await page.until("document.querySelector('#tip-target + [role=tooltip]').hidden");
  assert.ok(
    await matches(page, "#tip-target", ":focus"),
    "Escape closes the tooltip and leaves the focus",
  );
  await tabTo(page, "#tip-slow");
  assert.ok(await hidden("#tip-target"), "a blur hides it");
});

test("a focus the mouse gave does not call it, and the keyboard's, on the same control, does", async () => {
  await showGallery(page);
  await page.click("#b-plain");
  await focusOn(page, "b-plain");
  await page.eval("document.getElementById('tip-fast').focus()");
  assert.ok(!(await matches(page, "#tip-fast", ":focus-visible")));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.ok(await hidden("#tip-fast"));
  await showGallery(page);
  await tabTo(page, "#tip-fast");
  await shown("#tip-fast");
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: it is drawn in the inverse of the page, above what follows it`, async () => {
    await showGallery(page, theme);
    await tabTo(page, "#tip-fast");
    await shown("#tip-fast");
    const tip = "#tip-fast + [role=tooltip]";
    assert.equal(
      await page.style(tip, "background-color"),
      await computed(page, "background-color", "var(--color-text)"),
    );
    assert.equal(await page.style(tip, "color"), await computed(page, "color", "var(--color-bg)"));
    assert.equal(await page.style(tip, "pointer-events"), "none");
    assert.equal(await page.style(tip, "z-index"), "10");
  });
}
