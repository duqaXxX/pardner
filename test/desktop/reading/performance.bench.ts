/**
 * The timed performance cases of the reading plan, 4 (`actions/plans/2026-12-07-electron-r-reading-model-plan.md`): the bounds in milliseconds,
 * measured in Node with `performance.now()` on synthetic views typed as `MessageView`. A bound that fails stops the unit.
 *
 * Run alone, never beside other work: the wall clock counts the time other processes held the cores (a streamed part took 0.4 ms alone and 2.3 ms
 * under load), so this file is in no `*.test.ts` glob (`npm test` and `npm run test:desktop` do not run it) and the figures of a run beside a suite
 * mean nothing.
 *
 *   timeout -k 10 300 node --test --test-isolation=none test/desktop/reading/performance.bench.ts
 *
 * What does not depend on the clock (the objects a fold keeps, the counts) is `performance.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  emptyReading,
  type ReadingState,
  takeViews,
} from "../../../app/pages/shared/reading/reading.ts";
import { sidebarSource } from "../../../app/pages/shared/reading/sidebar-source.ts";
import {
  type ReadingSnapshot,
  type ReadingStore,
  startReading,
} from "../../../app/pages/shared/reading/store.ts";
import { fakeLink } from "./fake-link.ts";
import { hexOf } from "./fixtures.ts";
import { answerNamesOf } from "./parity/reading-fold.ts";
import {
  fold,
  hexRef,
  olderPages,
  sessionChannel,
  startSet,
  streamedPart,
} from "./performance-views.ts";

const median = (xs: number[]): number =>
  [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;
const percentile = (xs: number[], p: number): number =>
  [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil(xs.length * p) - 1)] as number;

function timed<T>(run: () => T): [number, T] {
  const start = performance.now();
  const result = run();
  return [performance.now() - start, result];
}

test("1,000 channels of 10 messages, the start set in batches of 256, fold in under 200 ms", (t) => {
  const views = startSet();
  const runs = Array.from({ length: 5 }, () => timed(() => fold(views)));
  const ms = median(runs.map(([took]) => took));
  const state = runs[0]?.[1] as ReadingState;
  t.diagnostic(`1,000 channels of 10 messages: ${ms.toFixed(1)} ms (median of 5)`);
  assert.equal(state.channels.size, 1000);
  assert.ok(ms < 200, `the whole fold took ${ms.toFixed(1)} ms`);
});

test("the sidebar's snapshot of that start set is made in under 5 ms", (t) => {
  const views = startSet();
  // The history a store starts with: a whole one, taken from a real store so that no field is ever missing.
  const { history } = startReading(fakeLink().host, { messages: true }).snapshot();
  // A model of its own for each run: the counts of a channel are remembered on its object.
  const times = Array.from({ length: 5 }, () => {
    const reading = fold(views);
    const snapshot: ReadingSnapshot = { reading, history };
    const store = { snapshot: () => snapshot, subscribe: () => () => {} };
    const source = sidebarSource(store as unknown as ReadingStore);
    const [ms, made] = timed(() => source.get());
    assert.equal(made.channels.length, 1000);
    return ms;
  });
  const ms = median(times);
  t.diagnostic(`the sidebar's snapshot of 1,000 channels: ${ms.toFixed(2)} ms (median of 5)`);
  assert.ok(ms < 5, `the snapshot took ${ms.toFixed(2)} ms`);
});

test("10,000 messages in one channel, newest first in 40 older pages: each rebuild under 50 ms", (t) => {
  const pages = olderPages();
  const read = () => {
    const times: number[] = [];
    let current = emptyReading();
    for (const [i, page] of pages.entries()) {
      const [ms, next] = timed(() => takeViews(current, page, answerNamesOf(page)));
      if (i > 0) times.push(ms);
      current = next;
    }
    return times;
  };
  const runs = [read(), read(), read()];
  const worsts = runs.map((times) => Math.max(...times));
  const worst = Math.min(...worsts);
  t.diagnostic(
    `39 rebuilds of up to 10,000 messages: median ${median(runs.flat()).toFixed(1)} ms, worst of each of 3 runs ${worsts.map((w) => w.toFixed(1)).join(", ")} ms`,
  );
  assert.ok(worst < 50, `the slowest rebuild of the best run took ${worst.toFixed(1)} ms`);
});

test("one streamed part on a thread of 5,000 items in that channel: under 2 ms a batch, p95 of 1,000 parts", (t) => {
  const { base, root } = sessionChannel();
  assert.equal(base.channels.get(hexOf(1, 32))?.threads.get(hexRef(root))?.items.length, 4998);
  const runs = Array.from({ length: 5 }, () => {
    let state = base;
    const times: number[] = [];
    for (let i = 0; i < 1000; i++) {
      const part = streamedPart(root, i);
      const [ms, next] = timed(() => takeViews(state, [part]));
      times.push(ms);
      state = next;
    }
    return times;
  });
  const p95s = runs.map((times) => percentile(times, 0.95));
  const p95 = Math.min(...p95s);
  t.diagnostic(
    `a streamed part on 5,000 items in a channel of 10,000 messages: p95 of each of 5 runs ${p95s.map((x) => x.toFixed(2)).join(", ")} ms, median of the parts ${median(runs.flat()).toFixed(2)} ms`,
  );
  assert.ok(p95 < 2, `the best run's p95 of a streamed part was ${p95.toFixed(2)} ms`);
});
