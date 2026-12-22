/**
 * What the strip of a thread window's host (#571, point 6, unit 3) works out apart from the page: where a dragged tab lands, what a drop
 * carries, and the list the strip holds from the moment its module loads. The page's own drawing is `window/thread-strip.window.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TabList } from "../../app/host-interface.ts";
import { carriesTab, type Dragged, TAB_TYPE, tabIdOf } from "../../app/pages/shared/tab-drag.ts";
import { indexAfter, slotAt } from "../../app/pages/thread-frame/slots.ts";
import { startStrip } from "../../app/pages/thread-frame/state.ts";

const BOXES = [0, 100, 200].map((left) => ({ left, width: 100 }));

test("a tab dragged over the strip takes the place before the first tab whose middle lies right of the pointer", () => {
  assert.deepEqual(
    [-50, 0, 49, 50, 51, 149, 150, 151, 249, 250, 251, 900].map((x) => slotAt(BOXES, x)),
    [0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3],
  );
  assert.equal(slotAt([], 40), 0, "an empty strip has one place");
});

test("a tab put in a place ends at the index of its place, less one when it came from before it", () => {
  // The tab at 1 of four: the places 1 and 2 are its own.
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((slot) => indexAfter(1, slot)),
    [0, 1, 1, 2, 3],
  );
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((slot) => indexAfter(0, slot)),
    [0, 0, 1, 2, 3],
  );
  assert.deepEqual(
    [0, 1, 2, 3, 4].map((slot) => indexAfter(3, slot)),
    [0, 1, 2, 3, 3],
  );
});

/** A drag's data as the page reads it: the types and one payload. */
const carried = (type: string, text: string): Dragged => ({
  types: [type],
  getData: (asked) => (asked === type ? text : ""),
});

test("a drag carries a tab only with the strips' type, and its payload is a whole positive number", () => {
  assert.equal(carriesTab(carried(TAB_TYPE, "5")), true);
  assert.equal(carriesTab(carried("text/plain", "5")), false);
  assert.equal(carriesTab(null), false);
  assert.equal(tabIdOf(carried(TAB_TYPE, "12")), 12);
  assert.equal(tabIdOf(carried(TAB_TYPE, "2147483647")), 2147483647);
  for (const text of [
    "",
    "0",
    "-3",
    "1.5",
    "12 ",
    " 12",
    "0x10",
    "1e3",
    "abc",
    "12345678901",
    "007",
  ])
    assert.equal(tabIdOf(carried(TAB_TYPE, text)), undefined, JSON.stringify(text));
  assert.equal(tabIdOf(carried("text/plain", "12")), undefined, "another type has no id");
  assert.equal(tabIdOf(null), undefined);
});

test("the strip holds the list the main process told before anything was drawn, and tells whoever listens of the next", () => {
  let tell: (list: TabList) => void = () => assert.fail("the strip listens to no list");
  const store = startStrip({
    onTabs(listener) {
      tell = listener;
      return () => {};
    },
  });
  assert.deepEqual(store.get(), { tabs: [], shown: null });
  const first: TabList = { tabs: [{ id: 3, title: "One" }], shown: 3 };
  // Told at its own load, with no component yet to hear it.
  tell(first);
  assert.equal(store.get(), first);
  const heard: TabList[] = [];
  const off = store.subscribe(() => heard.push(store.get()));
  const second: TabList = { tabs: [], shown: null };
  tell(second);
  off();
  tell(first);
  assert.deepEqual(heard, [second], "and no longer once it has let go");
  assert.equal(store.get(), first);
});
