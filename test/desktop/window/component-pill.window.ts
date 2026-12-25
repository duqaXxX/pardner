/** The state pill in its tones and the count badge (B4a), in both themes. */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { attribute, computed, openGallery, showGallery } from "./components.ts";
import type { Page } from "./page-driver.ts";

let page: Page;
before(async () => {
  page = await openGallery();
});
after(() => page.close());

/** Each tone's text and ground: the pill's, by token. */
const TONES = [
  ["good", "--color-brand-text", "--color-brand-soft"],
  ["bad", "--color-del-text", "--color-del-bg"],
  ["pending", "--color-agent-text", "--color-agent-soft"],
  ["running", "--color-mention-text", "--color-mention-bg"],
  ["wait", "--color-wait-text", "--color-wait-soft"],
  ["neutral", "--color-muted", "--color-raised"],
] as const;

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: each tone draws its own text and ground, 20 points high with a round end`, async () => {
    await showGallery(page, theme);
    const seen = new Set<string>();
    for (const [tone, text, ground] of TONES) {
      const sel = `.pd-pill-${tone}`;
      assert.equal(
        await page.style(sel, "color"),
        await computed(page, "color", `var(${text})`),
        tone,
      );
      assert.equal(
        await page.style(sel, "background-color"),
        await computed(page, "background-color", `var(${ground})`),
        tone,
      );
      assert.equal(await page.style(sel, "height"), "20px");
      assert.equal(await page.style(sel, "font-weight"), "600");
      assert.equal(await page.style(sel, "border-radius"), "999px");
      seen.add(await page.style(sel, "background-color"));
    }
    // The waiting red is the failing one's; the light theme's mention is the agent's amber, the dark one's a stronger one.
    assert.equal(seen.size, theme === "light" ? 4 : 5, "a ground of its own for each colour");
  });

  test(`${theme}: the count badge is the waiting red, at least 18 points square, and says what it counts`, async () => {
    await showGallery(page, theme);
    assert.equal(
      await page.style(".pd-badge", "background-color"),
      await computed(page, "background-color", "var(--color-wait-soft)"),
    );
    assert.equal(
      await page.style(".pd-badge", "color"),
      await computed(page, "color", "var(--color-wait-text)"),
    );
    assert.equal(await page.style(".pd-badge", "min-width"), "18px");
    assert.equal(await page.style(".pd-badge", "height"), "18px");
    assert.equal(await page.text(".pd-badge"), "3");
    assert.equal(await attribute(page, ".pd-badge", "aria-label"), "3 waiting for you");
    assert.equal(await attribute(page, ".pd-badge", "role"), "img");
  });
}

test("a pill reads as its text, or as the words given for it", async () => {
  await showGallery(page);
  assert.equal(await page.text(".pd-pill-good"), "Merged");
  assert.equal(await attribute(page, ".pd-pill-good", "role"), null);
  assert.equal(
    await attribute(page, ".pd-pill-good:nth-of-type(5)", "aria-label"),
    "Checks passed",
  );
});

test("the dark theme changes every tone's ground", async () => {
  await showGallery(page);
  for (const [tone] of TONES) {
    const light = await page.style(`.pd-pill-${tone}`, "background-color");
    await page.eval("document.documentElement.dataset.theme = 'dark'");
    assert.notEqual(await page.style(`.pd-pill-${tone}`, "background-color"), light, tone);
    await page.eval("document.documentElement.dataset.theme = 'light'");
  }
});
