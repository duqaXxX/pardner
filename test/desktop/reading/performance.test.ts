/**
 * The performance cases of the reading plan, 4, in what they leave and not in how long they take: the objects a fold keeps, the counts it ends on.
 * A bound in milliseconds does not belong to a suite that runs beside other files (a streamed part took 0.4 ms alone and 2.3 ms under load, and
 * the bound fails with no change of code); the times are `performance.bench.ts`, run alone.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Json } from "../../../desktop/host-interface.ts";
import { emptyReading, takeViews } from "../../../desktop/pages/shared/reading/reading.ts";
import { sidebarSource } from "../../../desktop/pages/shared/reading/sidebar-source.ts";
import { startReading } from "../../../desktop/pages/shared/reading/store.ts";
import type { MessageView } from "../../../src/protocol/index.ts";
import { fakeLink } from "./fake-link.ts";
import { hexOf } from "./fixtures.ts";
import { answerNamesOf } from "./parity/reading-fold.ts";
import {
  BIG,
  fold,
  hexRef,
  olderPages,
  sessionChannel,
  startSet,
  streamedPart,
  view,
} from "./performance-views.ts";

test("1,000 channels of 10 messages, the start set in batches of 256, give 1,000 channels of 10", () => {
  const state = fold(startSet());
  assert.equal(state.channels.size, 1000);
  for (const channel of state.channels.values()) assert.equal(channel.messages.length, 10);
});

/** A store and its sidebar source, told batches of the link as they are. */
function sidebar() {
  const link = fakeLink();
  const source = sidebarSource(startReading(link.host, { messages: true, pages: true }));
  const deliver = (views: MessageView[]) =>
    link.reading({ is: "delivered", views: views as unknown as Json[] });
  return { source, deliver };
}

test("the sidebar of that start set lists the 1,000 channels by id with no count", () => {
  const { source, deliver } = sidebar();
  const views = startSet();
  for (let i = 0; i < views.length; i += 256) deliver(views.slice(i, i + 256));
  const { channels } = source.get();
  assert.equal(channels.length, 1000);
  const ids = channels.map((entry) => entry.id);
  assert.deepEqual(ids, [...ids].sort());
  assert.ok(channels.every((entry) => entry.waiting === 0));
});

test("200 deliveries to one channel that change no count leave the sidebar's channels the same object", () => {
  const { source, deliver } = sidebar();
  deliver(Array.from({ length: 50 }, (_, c) => view({ channel: c + 10, position: 1 })));
  deliver([view({ channel: 1, position: 1 })]);
  const { channels } = source.get();
  for (let i = 0; i < 200; i++) {
    deliver([view({ channel: 1, position: 2 + i })]);
    assert.equal(source.get().channels, channels, `delivery ${i}`);
  }
});

test("200 deliveries to one channel leave every other channel's object as it was", () => {
  const others = Array.from({ length: 50 }, (_, c) => view({ channel: c + 10, position: 1 }));
  let state = fold(others);
  const kept = new Map(state.channels);
  for (let i = 0; i < 200; i++) state = takeViews(state, [view({ channel: 1, position: 1 + i })]);
  for (const [id, channel] of kept) assert.equal(state.channels.get(id), channel, id);
  assert.equal(state.channels.size, 51);
  assert.equal(state.channels.get(hexOf(1, 32))?.messages.length, 200);
});

test("10,000 messages in one channel, newest first in 40 older pages: each rebuild keeps the threads a page did not touch", () => {
  let current = emptyReading();
  for (const [i, page] of olderPages().entries()) {
    const before = current;
    current = takeViews(current, page, answerNamesOf(page));
    if (i === 0) continue;
    const old = before.channels.get(hexOf(1, 32));
    const now = current.channels.get(hexOf(1, 32));
    assert.ok(old && now);
    for (const [key, thread] of old.threads)
      assert.equal(now.threads.get(key), thread, `page ${i}: an untouched thread`);
    assert.equal(now.threads.size, old.threads.size + 5);
  }
  assert.equal(current.channels.get(hexOf(1, 32))?.messages.length, BIG);
});

test("1,000 streamed parts on a thread of 5,000 items join one answer and leave the lines and the other threads as they were", () => {
  const { base, root } = sessionChannel();
  const channel = base.channels.get(hexOf(1, 32));
  assert.equal(channel?.messages.length, 10_000);
  const thread = channel?.threads.get(hexRef(root));
  assert.equal(thread?.items.length, 4998);

  let state = base;
  for (let i = 0; i < 1000; i++) state = takeViews(state, [streamedPart(root, i)]);

  const now = state.channels.get(hexOf(1, 32));
  const items = now?.threads.get(hexRef(root))?.items ?? [];
  assert.equal(
    items.length,
    4999,
    "every part reached the thread: one answer under the 4,998 lines",
  );
  assert.equal((items.at(-1) as { markdown?: string }).markdown?.endsWith("part 999 "), true);
  for (const [i, item] of (thread?.items ?? []).entries())
    assert.equal(items[i], item, `line ${i} keeps its object`);
  for (const [key, other] of channel?.threads ?? [])
    if (key !== hexRef(root)) assert.equal(now?.threads.get(key), other, "another thread");
});

test("the memory of 10,000 messages of 1 KB of text is recorded, and five windows hold five times it", (t) => {
  const text = "x".repeat(1024);
  const views = Array.from({ length: BIG }, (_, i) =>
    view({ channel: 1, position: 1 + i, text: { markdown: text } }),
  );
  const heap = () => {
    (globalThis as { gc?: () => void }).gc?.();
    return process.memoryUsage().heapUsed;
  };
  const before = heap();
  const state = fold(views);
  const used = heap() - before;
  t.diagnostic(
    `10,000 messages of 1 KB: heapUsed grew by ${(used / 1_048_576).toFixed(1)} MB with the views held (${((used * 5) / 1_048_576).toFixed(1)} MB for five windows)${(globalThis as { gc?: unknown }).gc ? "" : "; no gc exposed, an upper bound"}`,
  );
  assert.equal(state.channels.get(hexOf(1, 32))?.messages.length, BIG);
  assert.ok(used < 512 * 1_048_576, "a runaway copy of the texts would show here");
});
