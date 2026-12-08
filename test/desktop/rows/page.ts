/**
 * What the rows' window tests have in common: the rows page (`window/pages/rows.tsx`), a `draw` that gives it the rows'
 * data, and the readings of what it drew.
 */
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";

export const openRows = (): Promise<Page> => openPage({ pages: testPages() });

const replace = (_: string, value: unknown) => {
  if (value instanceof Map) return { $map: [...value] };
  if (value instanceof Set) return { $set: [...value] };
  if (value instanceof Uint8Array) return { $bytes: [...value] };
  return value;
};

/**
 * Draws `specs` in the page as it stands: what was open or chosen in it stays. Resolves once the fonts the drawing asked
 * for have loaded, so that no measurement is of the fallback's.
 */
export async function redraw(page: Page, specs: readonly object[]): Promise<void> {
  await page.eval(`showRows(${literal(JSON.stringify(specs, replace))})`);
  await page.eval(`(document.body.offsetWidth, document.fonts.ready.then(() => true))`);
}

/** Loads a clean page, `width` wide when given, in a theme, and draws `specs`. */
export async function draw(
  page: Page,
  specs: readonly object[],
  options: { width?: number; theme?: "light" | "dark" } = {},
): Promise<void> {
  await page.load("rows.html", { writeClipboard: undefined, openLink: undefined });
  await page.until("document.documentElement.dataset.ready === 'true'");
  if (options.theme === "dark") await page.eval("document.documentElement.dataset.theme = 'dark'");
  if (options.width !== undefined)
    await page.eval(`void (document.getElementById("root").style.width = "${options.width}px")`);
  await redraw(page, specs);
}

/** The result of `read` (an expression of `el`) for every element `selector` names, in order. */
export const all = <T>(page: Page, selector: string, read: string): Promise<T[]> =>
  page.eval<T[]>(`[...document.querySelectorAll(${literal(selector)})].map((el) => ${read})`);

export const count = async (page: Page, selector: string): Promise<number> =>
  (await all(page, selector, "1")).length;

export const texts = (page: Page, selector: string): Promise<string[]> =>
  all(page, selector, "el.textContent");

export const rect = (page: Page, selector: string) =>
  page.eval<{
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
  }>(
    `(() => { const r = document.querySelector(${literal(selector)}).getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })()`,
  );

/** The tags of every element in the column that is not in `allowed`: a text that made an element shows here. */
export const strangers = (page: Page, allowed: readonly string[]): Promise<string[]> =>
  page.eval<string[]>(
    `[...document.querySelectorAll("#root *")].map((el) => el.tagName.toUpperCase())
      .filter((tag) => !${literal(allowed)}.includes(tag))`,
  );

export const handlers = (page: Page): Promise<number> =>
  page.eval(
    `[...document.querySelectorAll("*")].filter((el) => el.getAttributeNames().some((n) => n.startsWith("on"))).length`,
  );
