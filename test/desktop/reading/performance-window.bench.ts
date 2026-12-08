/**
 * The window case of the reading performance (plan 4): the 10,000 messages of one channel in 40 older pages, timed in a real page of the app and
 * in Node on the same corpus, in the same run. The page's figure holds within twice Node's.
 *
 * A timing bound, so run alone and by hand, never beside other work: this file is in no `*.test.ts` or `*.window.ts` glob. It needs the Electron
 * binary (`npm run electron:fetch`) and the built preload (`npm run build:desktop`).
 *
 *   timeout -k 10 300 node --test --test-isolation=none test/desktop/reading/performance-window.bench.ts
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { emptyReading, takeViews } from "../../../desktop/pages/shared/reading/reading.ts";
import { openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { BIG, olderPages } from "./performance-corpus.ts";

const RUNS = 3;

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.load("reading-performance.html", {});
  await page.until("document.documentElement.dataset.ready === 'true'");
});
after(() => page.close());

const median = (xs: number[]): number =>
  [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;

/** The slowest rebuild of the best run, as `performance.bench.ts` takes it, and the figures in words. */
function figures(times: number[][]): { worst: number; words: string } {
  const worsts = times.map((run) => Math.max(...run));
  return {
    worst: Math.min(...worsts),
    words: `median ${median(times.flat()).toFixed(1)} ms, worst of each of ${times.length} runs ${worsts.map((w) => w.toFixed(1)).join(", ")} ms`,
  };
}

function inNode(): number[][] {
  const pages = olderPages();
  return Array.from({ length: RUNS }, () => {
    let state = emptyReading();
    const taken = pages.map((views) => {
      const start = performance.now();
      state = takeViews(state, views);
      return performance.now() - start;
    });
    return taken.slice(1);
  });
}

test("10,000 messages in one channel: a rebuild in a real page takes at most twice Node's", async (t) => {
  const node = figures(inNode());
  const made = await page.eval<{ times: number[][]; messages: number }>(`rebuilds(${RUNS})`);
  assert.equal(made.messages, BIG);
  const window = figures(made.times);
  t.diagnostic(`Node: ${node.words}`);
  t.diagnostic(`page: ${window.words}`);
  assert.ok(
    window.worst <= 2 * node.worst,
    `the page's ${window.worst.toFixed(1)} ms against Node's ${node.worst.toFixed(1)} ms`,
  );
});
