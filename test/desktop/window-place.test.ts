/** Where a window that is not the main one opens (P10 design 4.10), on rectangles alone; `window-places.window.ts` has real windows. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { cascadeFrom, heightIn, placeIn } from "../../desktop/main/os/window-place.ts";

// A screen to the left of the primary one and below its menu bar.
const AREA = { x: -1440, y: 25, width: 1440, height: 875 };

test("a window opens centred on the visible area, on whole points", () => {
  assert.deepEqual(placeIn(AREA, [760, 560]), { x: -1100, y: 183 });
  assert.deepEqual(placeIn(AREA, [521, 300]), { x: -980, y: 313 });
});

test("one placed at the top opens 40 points under it", () => {
  assert.deepEqual(placeIn(AREA, [520, 300], "top"), { x: -980, y: 65 });
});

test("one larger than the area keeps its top left in it", () => {
  assert.deepEqual(placeIn(AREA, [1600, 900]), { x: -1440, y: 25 });
  assert.deepEqual(placeIn(AREA, [1600, 900], "top"), { x: -1440, y: 65 });
});

test("a window opens no taller than the area, and never below its least height", () => {
  assert.equal(heightIn(AREA, 720, 560), 720, "it fits");
  assert.equal(heightIn({ height: 640 }, 720, 560), 640, "cut to the area");
  assert.equal(heightIn({ height: 500 }, 720, 560), 560, "its least is kept, the area too small");
});

test("the next of a kind opens 20 points down and right of the one before it", () => {
  assert.deepEqual(cascadeFrom({ x: -1100, y: 183 }, [640, 520], AREA), { x: -1080, y: 203 });
});

test("it stays on the area when the one before it is at its edge", () => {
  assert.deepEqual(cascadeFrom({ x: -650, y: 370 }, [640, 520], AREA), { x: -640, y: 380 });
  // Larger than the area: at its top left, never beyond it.
  assert.deepEqual(cascadeFrom({ x: -1440, y: 25 }, [1600, 900], AREA), { x: -1440, y: 25 });
});
