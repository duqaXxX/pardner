/**
 * What the shared components' page tests have in common: the gallery page, a `load` that waits for it,
 * and the readings of a page they all make. A component's file opens a page in `before`, as the sample's does.
 */
import { openPage, type Page } from "./page-driver.ts";
import { testPages } from "./pages.ts";

export const openGallery = (): Promise<Page> => openPage({ pages: testPages() });

/** Loads a clean gallery in a theme (the page's own switch, `data-theme` on the root, as the app sets it). */
export async function showGallery(page: Page, theme: "light" | "dark" = "light"): Promise<void> {
  await page.load("gallery.html");
  await page.until("document.documentElement.dataset.ready === 'true'");
  if (theme === "dark") await page.eval("document.documentElement.dataset.theme = 'dark'");
}

const json = JSON.stringify;
const first = (selector: string) => `document.querySelector(${json(selector)})`;

/** The value a CSS property takes from a declaration, as the engine computes it: a token's `var(--color-brand)` as `rgb(...)`. */
export const computed = (page: Page, property: string, value: string): Promise<string> =>
  page.eval(
    `(() => { const el = document.createElement("i"); el.style.setProperty(${json(property)}, ${json(value)});
      document.body.append(el); const out = getComputedStyle(el).getPropertyValue(${json(property)}); el.remove(); return out; })()`,
  );

/** Whether the first element of `selector` matches a pseudo-class (`:hover`, `:focus-visible`, `:active`). */
export const matches = (page: Page, selector: string, pseudo: string): Promise<boolean> =>
  page.eval(`${first(selector)}.matches(${json(pseudo)})`);

/** The `id` of the element that holds the focus, or its tag when it has none. */
export const focused = (page: Page): Promise<string> =>
  page.eval("document.activeElement?.id || document.activeElement?.tagName");

/** The gallery's log: what its components reported, in order, joined by `,`. */
export const logged = (page: Page): Promise<string> => page.text("#log");

/** What the page recorded as a console error, an uncaught error or a blocked resource (`pages/problems.ts`). */
export const problems = (page: Page): Promise<string[]> => page.eval("globalThis.__problems");

export const attribute = (page: Page, selector: string, name: string): Promise<string | null> =>
  page.eval(`${first(selector)}.getAttribute(${json(name)})`);

/** A real mouse move onto the element (the driver's click puts the pointer there and leaves it), and the wait for the engine to see it. */
export async function hover(page: Page, selector: string): Promise<void> {
  await page.click(selector);
  await page.until(`${first(selector)}.matches(":hover")`);
}

/** Moves the mouse onto a neutral element, so that nothing else is under it. */
export async function pointAway(page: Page): Promise<void> {
  await page.click("#title");
  await page.until("document.getElementById('title').matches(':hover')");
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
  await page.until(`globalThis.__moves > ${was}`);
}

/** Presses Tab until the focus is on the element `selector` names; throws when `limit` presses did not reach it. */
export async function tabTo(page: Page, selector: string, limit = 40): Promise<void> {
  for (let n = 0; n < limit; n++) {
    await tab(page);
    if (await page.eval(`document.activeElement?.matches(${json(selector)}) ?? false`)) return;
  }
  throw new Error(`Tab did not reach ${selector} in ${limit} presses`);
}

// The driver's `press` takes Electron's key codes: "Down" and "Up" are the arrows (`key` is "ArrowDown" and "ArrowUp"
// in the page), "Home", "End", "Escape", "Tab" and " " are as they are written.
