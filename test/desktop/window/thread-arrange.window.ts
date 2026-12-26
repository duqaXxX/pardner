/**
 * `Arrange Thread Windows` on a real app (`desktop/main/thread-windows.ts`, `desktop/main/os/app-menu.ts`, #571 point 4): the item follows the
 * count of thread windows, and its press tiles the windows that fit. The tiles themselves are `test/desktop/thread-place.test.ts`'s.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { pagesOfEveryKind } from "./pages.ts";
import { type Outcome, runScenario } from "./run.ts";

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
const rect = (x: number, y: number, width: number, height: number): Rect => ({
  x,
  y,
  width,
  height,
});
let result: Outcome;
let at: {
  counts: Record<string, boolean>;
  columns: Rect[];
  rightToLeft: Rect[];
  twoSwapped: Rect[];
  sameX: Rect[];
  minimised: { tiled: Rect[]; left: Rect };
  fullScreen: { tiled: Rect[]; left: Rect };
  zoomed: { tiled: Rect[]; left: Rect };
  otherScreen: { tiled: Rect[]; left: Rect };
  alone: { was: Rect[]; now: Rect[] };
  tooSmall: { was: Rect[]; now: Rect[] };
  fits: Rect[];
  tiled: Rect[];
  retiled: Rect[];
  mixed: Rect[];
  tied: Rect[];
  nobody: { was: Rect[]; now: Rect[] };
  saved: Record<
    "moved" | "resized" | "afterFullScreen" | "arranged" | "tile" | "untouched" | "opened",
    Rect
  >;
};

// The first fake screen's work area is 1500 by 875 under a 25 point bar; a window is set at 400 by 500 where the tests put it.
const HALVES = [rect(0, 25, 750, 875), rect(750, 25, 750, 875)];

before(async () => {
  result = await runScenario({ name: "windows-arrange", options: { pages: pagesOfEveryKind() } });
  at = result.result as typeof at;
});

test("the scenario ran to its end", () => {
  assert.equal(result.exit.code, 0, JSON.stringify(result.result));
  assert.equal(
    (result.result as { error?: string }).error,
    undefined,
    JSON.stringify(result.result),
  );
});

test("the item is on for two to four thread windows, whatever their screens or states", () => {
  assert.deepEqual(at.counts, { 0: false, 1: false, 2: true, 3: true, 4: true, 5: false });
});

test("three windows are three columns of the front window's screen, in the order they stand", () => {
  assert.deepEqual(at.columns, [
    rect(0, 25, 500, 875),
    rect(500, 25, 500, 875),
    rect(1000, 25, 500, 875),
  ]);
});

test("the tiles go by where the windows are, left to right, not by when they were opened", () => {
  // `a` was opened first and stood on the right: it takes the right column.
  assert.deepEqual(at.rightToLeft, [
    rect(1000, 25, 500, 875),
    rect(500, 25, 500, 875),
    rect(0, 25, 500, 875),
  ]);
  assert.deepEqual(at.twoSwapped, [HALVES[1], HALVES[0]]);
});

test("two windows at the same x go top to bottom", () => {
  // `a` is the lower one: it takes the right half.
  assert.deepEqual(at.sameX, [HALVES[1], HALVES[0]]);
});

test("the press reads the set again: a minimised window is left out and the others are halves", () => {
  assert.deepEqual(at.minimised.tiled, HALVES);
  assert.deepEqual(at.minimised.left, rect(110, 100, 400, 500));
});

test("a window in full screen is left out", () => {
  assert.deepEqual(at.fullScreen.tiled, HALVES);
  assert.deepEqual(at.fullScreen.left, rect(110, 100, 400, 500));
});

test("a zoomed window is left out", () => {
  assert.deepEqual(at.zoomed.tiled, HALVES);
  assert.deepEqual(at.zoomed.left, rect(120, 100, 400, 500));
});

test("a window on another screen is left where it is", () => {
  assert.deepEqual(at.otherScreen.tiled, HALVES);
  assert.deepEqual(at.otherScreen.left, rect(1600, 100, 400, 500));
});

test("with the front window on a screen that holds one thread window, nothing moves", () => {
  assert.deepEqual(at.alone.now, at.alone.was);
});

test("windows that do not fit the screen are left where they are, and fit a taller one", () => {
  assert.deepEqual(at.tooSmall.now, at.tooSmall.was);
  assert.deepEqual(at.fits, [
    rect(0, 25, 750, 437),
    rect(750, 25, 750, 437),
    rect(0, 462, 750, 438),
    rect(750, 462, 750, 438),
  ]);
});

// The four tiles, row by row.
const GRID = [
  rect(0, 25, 750, 437),
  rect(750, 25, 750, 437),
  rect(0, 462, 750, 438),
  rect(750, 462, 750, 438),
];

test("four windows already tiled two by two keep their tiles", () => {
  assert.deepEqual(at.retiled, at.tiled);
});

test("four windows go to the top row by x, then the bottom row by x", () => {
  // `a` and `f` are the two highest, `a` on the left; `c` is above `b` at one left edge: so `a`, `f`, `c`, `b` take the tiles in turn.
  const [a, b, c, f] = at.mixed as [Rect, Rect, Rect, Rect];
  assert.deepEqual([a, f, c, b], GRID);
});

test("four windows with a tie on the top go by rows", () => {
  // `a` and `f` stand at 100 and `b` and `c` at 500: `a`, `f` are the top row and `b`, `c` the bottom one.
  const [a, b, c, f] = at.tied as [Rect, Rect, Rect, Rect];
  assert.deepEqual([a, f, b, c], GRID);
});

test("with no window in front, or one that has ended, nothing moves", () => {
  assert.deepEqual(at.nobody.now, at.nobody.was);
});

test("a zoomed window is saved where it was last heard standing", () => {
  const { moved, resized, afterFullScreen } = at.saved;
  assert.deepEqual(
    { moved, resized, afterFullScreen },
    {
      moved: rect(130, 140, 400, 500),
      resized: rect(130, 140, 600, 450),
      afterFullScreen: rect(130, 140, 600, 450),
    },
  );
});

test("a zoomed window the app placed and no one moved since is saved where the app put it", () => {
  assert.deepEqual(at.saved.arranged, at.saved.tile);
  assert.deepEqual(at.saved.untouched, at.saved.opened);
});
