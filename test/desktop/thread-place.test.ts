/** Where a new thread's window opens (#571, point 2), on rectangles alone; `thread-reference.window.ts` has real windows. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  inTileOrder,
  threadBounds as placeOf,
  tileFor,
} from "../../desktop/main/os/thread-place.ts";

// A laptop screen below its menu bar, and a larger one to its right.
const LEFT = { x: 0, y: 25, width: 1440, height: 875 };
const RIGHT = { x: 1440, y: 0, width: 1920, height: 1080 };
const AREAS = [LEFT, RIGHT];
const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
/** The bounds a new window is given, when its size and place are followed. */
const boundsOf = (from: Parameters<typeof placeOf>[0]) => placeOf(from)?.bounds;

test("with a reference the window has its size and cascades from it, on its screen", () => {
  assert.deepEqual(boundsOf({ reference: rect(100, 100, 700, 500), areas: AREAS }), {
    ...rect(120, 120, 700, 500),
  });
  // The reference on the second screen: the window opens there, not on the first.
  assert.deepEqual(boundsOf({ reference: rect(2000, 200, 500, 600), areas: AREAS }), {
    ...rect(2020, 220, 500, 600),
  });
});

test("the cascade stays whole on the reference's screen", () => {
  assert.deepEqual(boundsOf({ reference: rect(700, 400, 740, 500), areas: AREAS }), {
    ...rect(700, 400, 740, 500),
  });
});

test("with a reference, the remembered rectangle is not used", () => {
  const bounds = boundsOf({
    reference: rect(100, 100, 700, 500),
    remembered: rect(2000, 200, 500, 600),
    areas: AREAS,
  });
  assert.deepEqual(bounds, rect(120, 120, 700, 500));
});

test("with none open, the window takes the size and the place of the one closed last", () => {
  assert.deepEqual(boundsOf({ remembered: rect(300, 200, 600, 700), areas: AREAS }), {
    ...rect(300, 200, 600, 700),
  });
  assert.deepEqual(boundsOf({ remembered: rect(2000, 200, 500, 600), areas: AREAS }), {
    ...rect(2000, 200, 500, 600),
  });
});

test("with nothing to follow it opens as any window does", () => {
  assert.equal(boundsOf({ areas: AREAS }), undefined);
});

test("a remembered rectangle hanging over an edge is moved into its screen", () => {
  // Most of it on the left screen, 100 points on the right: it goes in whole.
  assert.deepEqual(boundsOf({ remembered: rect(900, 100, 640, 600), areas: AREAS }), {
    ...rect(800, 100, 640, 600),
  });
  // Above the work area's top.
  assert.deepEqual(boundsOf({ remembered: rect(300, -50, 600, 700), areas: AREAS }), {
    ...rect(300, 25, 600, 700),
  });
});

test("a remembered rectangle off every screen is dropped", () => {
  assert.equal(boundsOf({ remembered: rect(5000, 100, 600, 700), areas: AREAS }), undefined);
  assert.equal(boundsOf({ remembered: rect(300, -2000, 600, 700), areas: AREAS }), undefined);
});

test("a remembered rectangle with less than 64 by 32 points inside a screen is dropped", () => {
  // 63 wide: gone; 64 wide: kept and moved in.
  assert.equal(boundsOf({ remembered: rect(-537, 100, 600, 700), areas: [LEFT] }), undefined);
  assert.deepEqual(boundsOf({ remembered: rect(-536, 100, 600, 700), areas: [LEFT] }), {
    ...rect(0, 100, 600, 700),
  });
  // 31 high: gone; 32 high: kept.
  assert.equal(boundsOf({ remembered: rect(300, 869, 600, 700), areas: [LEFT] }), undefined);
  assert.deepEqual(boundsOf({ remembered: rect(300, 868, 600, 700), areas: [LEFT] }), {
    ...rect(300, 200, 600, 700),
  });
});

test("the remembered screen is gone: the rectangle is dropped, though another screen is near", () => {
  assert.equal(boundsOf({ remembered: rect(2000, 200, 500, 600), areas: [LEFT] }), undefined);
});

test("a window larger than its screen is cut to the work area", () => {
  const small = { x: 0, y: 0, width: 1280, height: 800 };
  assert.deepEqual(boundsOf({ reference: rect(0, 0, 1300, 500), areas: [small] }), {
    ...rect(0, 20, 1280, 500),
  });
  assert.deepEqual(boundsOf({ remembered: rect(10, 10, 1300, 500), areas: [small] }), {
    ...rect(0, 10, 1280, 500),
  });
});

test("a window never opens below 320 by 400, though its screen is smaller", () => {
  assert.deepEqual(boundsOf({ reference: rect(100, 100, 200, 300), areas: AREAS }), {
    ...rect(120, 120, 320, 400),
  });
  const low = { x: 0, y: 0, width: 1000, height: 380 };
  assert.deepEqual(boundsOf({ remembered: rect(0, 0, 600, 360), areas: [low] }), {
    ...rect(0, 0, 600, 400),
  });
});

test("a zoomed reference gives the size and the place it had before", () => {
  // `getNormalBounds` of a zoomed window: the rectangle from before the zoom, not the screen's.
  assert.deepEqual(boundsOf({ reference: rect(300, 200, 600, 500), areas: AREAS }), {
    ...rect(320, 220, 600, 500),
  });
});

test("a reference that covers 90% of its work area is a zoomed window's: its size is dropped, its screen kept", () => {
  // A window zoomed then minimised: `getNormalBounds` gives the zoomed rectangle.
  assert.deepEqual(placeOf({ reference: LEFT, areas: AREAS }), { screen: LEFT });
  // Larger than the screen in both dimensions is covering all of it.
  assert.deepEqual(placeOf({ reference: rect(-50, 0, 1600, 1000), areas: AREAS }), {
    screen: LEFT,
  });
  // Exactly 90% (1296 of 1440 wide, full height): dropped. One point less: the owner placed it.
  assert.deepEqual(placeOf({ reference: rect(0, 25, 1296, 875), areas: AREAS }), { screen: LEFT });
  assert.deepEqual(placeOf({ reference: rect(0, 25, 1295, 875), areas: AREAS }), {
    screen: LEFT,
    bounds: rect(20, 25, 1295, 875),
  });
  // By area, whatever the shape: 89% and 89.9% are placed, 90.06% is not.
  assert.ok(boundsOf({ reference: rect(0, 25, 1440, 779), areas: AREAS }));
  assert.ok(boundsOf({ reference: rect(0, 25, 1440, 787), areas: AREAS }));
  assert.equal(boundsOf({ reference: rect(0, 25, 1440, 788), areas: AREAS }), undefined);
});

test("a dropped reference keeps its screen, whatever the remembered rectangle says", () => {
  // Zoomed on the second screen, with a rectangle remembered on the first.
  assert.deepEqual(
    placeOf({ reference: RIGHT, remembered: rect(300, 200, 600, 700), areas: AREAS }),
    { screen: RIGHT },
  );
  // The remembered rectangle on the same screen too.
  assert.deepEqual(
    placeOf({ reference: LEFT, remembered: rect(300, 200, 600, 700), areas: AREAS }),
    { screen: LEFT },
  );
});

test("a reference on no screen is dropped whole and the remembered rectangle applies", () => {
  assert.deepEqual(
    placeOf({
      reference: rect(9000, 9000, 600, 500),
      remembered: rect(2000, 200, 500, 600),
      areas: AREAS,
    }),
    { screen: RIGHT, bounds: rect(2000, 200, 500, 600) },
  );
  assert.equal(placeOf({ reference: rect(9000, 9000, 600, 500), areas: AREAS }), undefined);
});

test("a remembered rectangle that covers 90% of its work area is dropped", () => {
  assert.equal(boundsOf({ remembered: RIGHT, areas: AREAS }), undefined);
  assert.equal(boundsOf({ remembered: rect(0, 0, 4000, 2000), areas: AREAS }), undefined);
});

test("two windows are two halves, side by side", () => {
  assert.deepEqual(tileFor(2, LEFT), [rect(0, 25, 720, 875), rect(720, 25, 720, 875)]);
});

test("three windows are three columns", () => {
  assert.deepEqual(tileFor(3, LEFT), [
    rect(0, 25, 480, 875),
    rect(480, 25, 480, 875),
    rect(960, 25, 480, 875),
  ]);
});

test("four windows are two by two, row by row", () => {
  assert.deepEqual(tileFor(4, LEFT), [
    rect(0, 25, 720, 437),
    rect(720, 25, 720, 437),
    rect(0, 462, 720, 438),
    rect(720, 462, 720, 438),
  ]);
});

test("the tiles meet and cover the work area whole, whatever its size", () => {
  const odd = rect(-1440, 25, 1441, 877);
  for (const count of [2, 3, 4]) {
    const tiles = tileFor(count, odd) ?? [];
    assert.equal(tiles.length, count);
    const last = tiles.at(-1) ?? rect(0, 0, 0, 0);
    assert.equal(last.x + last.width, odd.x + odd.width, `${count} windows, right edge`);
    assert.equal(last.y + last.height, odd.y + odd.height, `${count} windows, bottom edge`);
    for (const [i, tile] of tiles.entries()) {
      const next = tiles[i + 1];
      if (next !== undefined && next.y === tile.y)
        assert.equal(tile.x + tile.width, next.x, `${count} windows, tile ${i} meets the next`);
    }
  }
});

test("a count other than two to four has no tiles", () => {
  for (const count of [0, 1, 5, 6, -1, 2.5])
    assert.equal(tileFor(count, RIGHT), undefined, `${count}`);
});

test("a tile below 320 by 400 gives no tiles", () => {
  // 1280 by 800 less a menu bar and a Dock: two by two is under 400 high, two halves and three columns fit.
  const small = rect(0, 25, 1280, 700);
  assert.equal(tileFor(4, small), undefined);
  assert.ok(tileFor(2, small));
  assert.ok(tileFor(3, small));
  // Three columns of 319 and 320.
  assert.equal(tileFor(3, rect(0, 0, 959, 900)), undefined);
  assert.ok(tileFor(3, rect(0, 0, 960, 900)));
  // Halves 399 high, then 400.
  assert.equal(tileFor(2, rect(0, 0, 1000, 399)), undefined);
  assert.ok(tileFor(2, rect(0, 0, 1000, 400)));
  assert.equal(tileFor(4, rect(0, 0, 1000, 799)), undefined);
  assert.ok(tileFor(4, rect(0, 0, 1000, 800)));
});

/** The windows of a test, each named by a letter and standing at `x`, `y`. */
const stand = (...at: [string, number, number][]) =>
  inTileOrder(at, ([, x, y]) => rect(x, y, 400, 500)).map(([name]) => name);

test("two or three windows take the tiles left to right, and at the same left edge top to bottom", () => {
  assert.deepEqual(stand(["a", 300, 100], ["b", 100, 100]), ["b", "a"]);
  assert.deepEqual(stand(["a", 100, 300], ["b", 100, 100]), ["b", "a"]);
  assert.deepEqual(stand(["a", 300, 0], ["b", 200, 400], ["c", 100, 200]), ["c", "b", "a"]);
});

test("four windows already tiled two by two keep their tiles", () => {
  const tiles = tileFor(4, LEFT) ?? [];
  const grid = tiles.map((tile, i) => [`t${i}`, tile.x, tile.y] as [string, number, number]);
  assert.deepEqual(stand(...grid), ["t0", "t1", "t2", "t3"]);
  assert.deepEqual(stand(...[...grid].reverse()), ["t0", "t1", "t2", "t3"]);
});

test("four windows in a mixed arrangement, three on the left and one on the right, go top row first by x", () => {
  // The two highest, `a` and `d`, are the top row by x; `c` and `b` are the bottom row, at the same x so top to bottom.
  assert.deepEqual(stand(["a", 100, 100], ["b", 100, 600], ["c", 100, 300], ["d", 900, 200]), [
    "a",
    "d",
    "c",
    "b",
  ]);
});

test("four windows with a tie on the top go by x within the rows", () => {
  // `a` and `d` tie at the top and `b` and `c` at the bottom: the rows are `a`, `d` and `b`, `c`.
  assert.deepEqual(stand(["a", 100, 100], ["b", 100, 500], ["c", 900, 500], ["d", 900, 100]), [
    "a",
    "d",
    "b",
    "c",
  ]);
  // All four at the same top are one row of four, by x.
  assert.deepEqual(stand(["a", 300, 100], ["b", 100, 100], ["c", 200, 100], ["d", 400, 100]), [
    "b",
    "c",
    "a",
    "d",
  ]);
});
