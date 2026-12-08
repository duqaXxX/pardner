/** What the sidebar's page tests have in common: the page, its data and the readings they make. */

import type { Fixtures } from "../fake-host.ts";
import { channel, section as sectionId } from "../sidebar/given.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import type { Data, Shell } from "./pages/sidebar-data.ts";
import { testPages } from "./pages.ts";
import { waitFor } from "./wait.ts";

export { channel, sectionId };

export const openSidebar = (): Promise<Page> => openPage({ pages: testPages() });

const FIXTURES: Fixtures = {
  popMenu: null,
  openWindow: undefined,
  arrange: { is: "queued", name: "0".repeat(32) },
};

/** A fresh page with these data and props. */
export async function show(
  page: Page,
  data: Data = {},
  props: Shell = {},
  theme: "light" | "dark" = "light",
): Promise<void> {
  await page.load("sidebar.html", FIXTURES);
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.eval(`document.documentElement.dataset.theme = ${literal(theme)}`);
  await give(page, data);
  await change(page, props);
}

export const give = (page: Page, data: Data): Promise<void> =>
  page.eval(`side.data(${literal(data)})`);

export const change = (page: Page, props: Shell): Promise<void> =>
  page.eval(`side.props(${literal(props)})`);

/** The `textContent` of every element `selector` names, in order. */
export const texts = (page: Page, selector: string): Promise<string[]> =>
  page.eval(`[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`);

export const count = (page: Page, selector: string): Promise<number> =>
  page.eval(`document.querySelectorAll(${literal(selector)}).length`);

export const log = (page: Page): Promise<string[]> => page.eval("side.log");

/** The list's blocks and rows as one line each, in the order drawn: what a person reads from top to bottom. */
export const outline = (page: Page): Promise<string[]> =>
  page.eval(`[...document.querySelectorAll(
    ".pd-side-list :is(.pd-side-line, .pd-side-fold, .pd-side-title-channels, .pd-side-creating, .pd-side-empty, .pd-row-name, #board, input)",
  )].map((e) => e.matches("input") ? "[field]" : e.textContent)`);

export const rowOf = (id: string): string => `[data-channel="${id}"]`;
export const headerOf = (id: string): string => `[data-section="${id}"]`;

/** The centre of the first element `selector` names, scrolled into view. */
export const centre = (page: Page, selector: string): Promise<{ x: number; y: number }> =>
  page.eval(`(() => { const el = document.querySelector(${literal(selector)});
    el.scrollIntoView({ block: "nearest" }); const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);

/** A real press and release of the right button on `selector`. */
export async function rightClick(page: Page, selector: string): Promise<void> {
  const { x, y } = await centre(page, selector);
  await page.mouse("move", x, y, { button: "none" });
  await page.mouse("down", x, y, { button: "right" });
  await page.mouse("up", x, y, { button: "right" });
}

/** The arguments of the calls of `method` the page made, in order. */
export const calls = async (page: Page, method: string): Promise<unknown[]> =>
  (await page.calls()).filter((call) => call.method === method).map((call) => call.argument);

/** Waits until the page made `n` calls of `method`, and answers their arguments. */
export async function called(page: Page, method: string, n = 1): Promise<unknown[]> {
  await waitFor(`${n} call of ${method}`, async () => (await calls(page, method)).length >= n);
  return calls(page, method);
}

/** The acts the sidebar sent. */
export const acts = async (page: Page): Promise<unknown[]> =>
  (await calls(page, "arrange")).map((argument) => (argument as { act: unknown }).act);
