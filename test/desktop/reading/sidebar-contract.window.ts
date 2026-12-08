/**
 * The window case of the sidebar contract (plan 2.6): 1,000 channels and 64 sections behind a probe list of memoised rows in a real page.
 * 200 deliveries that change no count render no row, and one count that changes renders one. One page holds the stand-in and one R's real
 * source over a store; P3's own runs the same probe with its source (`sidebar-probe.tsx`).
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { channelId, LARGE } from "./sidebar-changes.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

for (const [label, name] of [
  ["the stand-in", "sidebar-contract.html"],
  ["the store's source", "sidebar-real.html"],
] as const) {
  const load = async (): Promise<void> => {
    await page.load(name, {});
    await page.until("document.documentElement.dataset.ready === 'true'");
  };

  const fill = async (): Promise<void> => {
    await page.eval("holdMany()");
    await page.until(`document.querySelectorAll("li").length === ${LARGE.channels}`);
  };

  const held = async (): Promise<void> => {
    await load();
    await fill();
  };

  /** Brings the `n`th channel's count to `count` and waits until its row shows it. */
  const setWaiting = async (n: number, count: number): Promise<void> => {
    await page.eval(`setWaiting(${literal(channelId(n))}, ${count})`);
    const row = literal(`li[data-id=${literal(channelId(n))}]`);
    await page.until(`document.querySelector(${row}).textContent.endsWith(" ${count}")`);
  };

  test(`${label}: 200 deliveries that change no count render no row, and one count renders one`, async () => {
    await held();
    await page.eval("forget()");
    await page.eval("deliver(200)");
    // No row to wait for here: one drawn late is counted by the check after the next count, which is not forgotten.
    assert.deepEqual(
      await page.eval("renders()"),
      { total: 0, rows: LARGE.channels },
      "no row ran",
    );
    await setWaiting(500, 7);
    assert.deepEqual(
      await page.eval("renders()"),
      { total: 1, rows: LARGE.channels },
      "the one row of the count",
    );
  });

  test(`${label}: a page that held the channels once and loads again starts clean`, async () => {
    await held();
    await load();
    // Only a fresh page has no row yet, and holds the channels once, not twice.
    assert.deepEqual(await page.eval("renders()"), { total: 0, rows: 0 }, "nothing drawn yet");
    await fill();
    await page.eval("forget()");
    await setWaiting(1, 2);
    assert.equal((await page.eval<{ total: number }>("renders()")).total, 1);
  });
}
