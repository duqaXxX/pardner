/**
 * What the shared components' page tests have in common: the gallery page, a `load` that waits for it,
 * and the readings of a page they all make. A component's file opens a page in `before`, as the sample's does.
 */
import assert from "node:assert/strict";
import { literal, openPage, type Page } from "./page-driver.ts";
import { testPages } from "./pages.ts";
import { waitFor } from "./wait.ts";

export const openGallery = (): Promise<Page> => openPage({ pages: testPages() });

/** Loads a clean gallery in a theme (the page's own switch, `data-theme` on the root, as the app sets it). */
export async function showGallery(page: Page, theme: "light" | "dark" = "light"): Promise<void> {
  await page.load("gallery.html");
  await page.until("document.documentElement.dataset.ready === 'true'");
  if (theme === "dark") await page.eval("document.documentElement.dataset.theme = 'dark'");
}

const first = (selector: string) => `document.querySelector(${literal(selector)})`;

/** The value a CSS property takes from a declaration, as the engine computes it: a token's `var(--color-brand)` as `rgb(...)`. */
export const computed = (page: Page, property: string, value: string): Promise<string> =>
  page.eval(
    `(() => { const el = document.createElement("i"); el.style.setProperty(${literal(property)}, ${literal(value)});
      document.body.append(el); const out = getComputedStyle(el).getPropertyValue(${literal(property)}); el.remove(); return out; })()`,
  );

/** Whether the first element of `selector` matches a pseudo-class (`:hover`, `:focus-visible`, `:active`). */
export const matches = (page: Page, selector: string, pseudo: string): Promise<boolean> =>
  page.eval(`${first(selector)}.matches(${literal(pseudo)})`);

/**
 * Waits until the first element of `selector` matches a pseudo-class, or stops matching it (`expected` false), and
 * fails with what it waited for after 10 s. A pointer or key event the driver sends reaches the page on a later turn
 * of its loop, and the engine updates `:hover` and `:focus-visible` after it: a read right after the action sees the
 * old state on a slow runner (`:hover` was false on the hosted macOS runner, 2026-12-07).
 */
export const becomes = (
  page: Page,
  selector: string,
  pseudo: string,
  expected = true,
): Promise<void> =>
  waitFor(
    `${selector} ${expected ? "to match" : "to stop matching"} ${pseudo}`,
    async () => (await matches(page, selector, pseudo)) === expected,
  );

/** The `id` of the element that holds the focus, or its tag when it has none. */
export const focused = (page: Page): Promise<string> =>
  page.eval("document.activeElement?.id || document.activeElement?.tagName");

/** Waits until `focused` is `expected` (a key or a click moves the focus on a later turn), then fails with what held it instead. */
export async function focusOn(page: Page, expected: string, message?: string): Promise<void> {
  try {
    await waitFor(`the focus on ${expected}`, async () => (await focused(page)) === expected);
  } catch (error) {
    assert.equal(await focused(page), expected, message ?? (error as Error).message);
  }
}

/**
 * Waits until a computed style of the first element of `selector` is `expected`, and fails with the value it held
 * instead after 10 s: the style that follows a pointer or key action is read once the engine has applied the action.
 */
export async function styleIs(
  page: Page,
  selector: string,
  property: string,
  expected: string,
  message?: string,
): Promise<void> {
  try {
    await waitFor(
      `${selector} ${property} to be ${expected}`,
      async () => (await page.style(selector, property)) === expected,
    );
  } catch {
    assert.equal(
      await page.style(selector, property),
      expected,
      message ?? `${selector} ${property}`,
    );
  }
}

/** The gallery's log: what its components reported, in order, joined by `,`. */
export const logged = (page: Page): Promise<string> => page.text("#log");

/** What the page recorded as a console error, an uncaught error or a blocked resource (`pages/problems.ts`). */
export const problems = (page: Page): Promise<string[]> => page.eval("globalThis.__problems");

export const attribute = (page: Page, selector: string, name: string): Promise<string | null> =>
  page.eval(`${first(selector)}.getAttribute(${literal(name)})`);

/** A real mouse move onto the element (the driver's click puts the pointer there and leaves it), and the wait for the engine to see it. */
export async function hover(page: Page, selector: string): Promise<void> {
  await page.click(selector);
  await becomes(page, selector, ":hover");
}

/** Moves the mouse onto a neutral element, so that nothing else is under it. */
export async function pointAway(page: Page): Promise<void> {
  await page.click("#title");
  await becomes(page, "#title", ":hover");
}

/**
 * The Enter key as a person's: the driver's `press` sends the key's own events only, which a handler on
 * `keydown` sees but a button's own activation does not (it comes with the character event), and `type`
 * sends all three (measured on 2026-12-07: `type("\r")` activates a focused button, `press("Enter")` does not).
 */
export const enter = (page: Page): Promise<void> => page.type("\r");

/** Presses Tab once and waits until the focus has moved: a key is asynchronous, and the focus is read after it landed. */
export async function tab(page: Page): Promise<void> {
  const moves = () =>
    page.eval<number>(
      `globalThis.__moves ?? (globalThis.__moves = 0, document.addEventListener("focusin", () => globalThis.__moves++, true), 0)`,
    );
  const was = await moves();
  await page.press("Tab");
  await waitFor("the focus to move after Tab", async () => (await moves()) > was);
}

/** Presses Tab until the focus is on the element `selector` names; throws when `limit` presses did not reach it. */
export async function tabTo(page: Page, selector: string, limit = 40): Promise<void> {
  for (let n = 0; n < limit; n++) {
    await tab(page);
    if (await page.eval(`document.activeElement?.matches(${literal(selector)}) ?? false`)) return;
  }
  throw new Error(`Tab did not reach ${selector} in ${limit} presses`);
}

// The driver's `press` takes Electron's key codes: "Down" and "Up" are the arrows (`key` is "ArrowDown" and "ArrowUp"
// in the page), "Home", "End", "Escape", "Tab" and " " are as they are written.
