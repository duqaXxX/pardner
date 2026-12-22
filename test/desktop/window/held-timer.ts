/** A pause held by the test: its timer alone (half a second, the list's answers, or the `ms` given) waits for `release`, so that no test races it. */
import type { Page } from "./page-driver.ts";

/** From now on a timer of `ms` does not run by itself. */
export const freeze = (page: Page, ms = 500): Promise<void> =>
  page.eval(`void (
    globalThis.__held = new Map(),
    globalThis.__id ??= 0,
    globalThis.__timeout ??= window.setTimeout.bind(window),
    globalThis.__clear ??= window.clearTimeout.bind(window),
    window.setTimeout = (run, ms, ...rest) =>
      ms === ${ms} ? (globalThis.__held.set(--globalThis.__id, run), globalThis.__id) : globalThis.__timeout(run, ms, ...rest),
    window.clearTimeout = (id) => { globalThis.__held.delete(id) || globalThis.__clear(id) })`);

/** Runs the timers `freeze` held back. */
export const release = (page: Page): Promise<void> =>
  page.eval(
    "void ((runs) => { globalThis.__held.clear(); runs.forEach((run) => run()) })([...globalThis.__held.values()])",
  );

/** A press at the centre of `selector`, the second one of a double click when `clicks` is 2. */
export async function pressAt(page: Page, selector: string, clicks = 1): Promise<void> {
  const [x, y] = await page.eval<[number, number]>(
    `((e) => { e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect();
      return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)]; })(document.querySelector(${JSON.stringify(selector)}))`,
  );
  await page.mouse("down", x, y, { clicks });
  await page.mouse("up", x, y, { clicks });
}
