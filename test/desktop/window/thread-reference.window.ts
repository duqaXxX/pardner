/**
 * Where a new thread's window opens (`desktop/main/thread-windows.ts`, #571 point 2): the size and screen of the thread window focused last,
 * else the newest, else the one closed last. The rectangles themselves are `test/desktop/thread-place.test.ts`'s.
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
let result: Outcome;
let at: Record<
  | "before"
  | "placedA"
  | "placedC"
  | "placedD"
  | "second"
  | "third"
  | "fourth"
  | "fifth"
  | "lastSize"
  | "sixth"
  | "seventh",
  Rect
> & {
  first: { height: number; main: number; work: number };
  zoomed: { bounds: Rect; normal: Rect };
  dropped: { bounds: Rect; second: Rect; width: number };
};

before(async () => {
  result = await runScenario({ name: "windows-reference", options: { pages: pagesOfEveryKind() } });
  at = result.result as typeof at;
});

const down = (rect: Rect, width: number, height: number) => ({
  x: rect.x + 20,
  y: rect.y + 20,
  width,
  height,
});

test("the scenario ran to its end", () => {
  assert.equal(result.exit.code, 0, JSON.stringify(result.result));
  assert.equal(
    (result.result as { error?: string }).error,
    undefined,
    JSON.stringify(result.result),
  );
});

// A window is as high as the main window, cut to the screen's work area (a runner's screen is shorter than the main window) and never below its least.
const LEAST_HEIGHT = 400;
const highAs = (main: number, area: number) => Math.max(LEAST_HEIGHT, Math.min(main, area));

test("with no thread window to follow, a window is as high as the main window, cut to the screen", () => {
  assert.equal(at.first.height, highAs(at.first.main, at.first.work), JSON.stringify(at.first));
});

test("with none focused, a window takes the size of the newest and opens 20 points down and right", () => {
  assert.deepEqual(at.second, down(at.placedA, 480, 420));
});

test("the window focused last is the reference, though it is not the newest", () => {
  assert.deepEqual(at.third, down(at.placedA, 480, 420));
});

test("when the reference closes, the newest of those left is it", () => {
  assert.deepEqual(at.fourth, down(at.placedC, 560, 460));
});

test("a window that left the set is never the reference", () => {
  assert.deepEqual(at.fifth, down(at.placedD, 500, 430));
});

test("with none open, a window takes the size and the place of the one closed last", () => {
  assert.deepEqual(at.sixth, at.lastSize);
});

test("a zoomed reference gives its size from before the zoom", () => {
  assert.notDeepEqual(at.zoomed.bounds, at.zoomed.normal, "the window did not zoom");
  assert.deepEqual(at.seventh, down(at.before, 470, 410));
});

test("a reference that fills another screen gives that screen and the default size, not the remembered rectangle's screen", () => {
  const { bounds, second, width } = at.dropped;
  assert.equal(bounds.width, width, JSON.stringify(at.dropped));
  assert.equal(bounds.height, highAs(at.first.main, second.height), JSON.stringify(at.dropped));
  assert.ok(bounds.x >= second.x && bounds.x + bounds.width <= second.x + second.width);
  assert.ok(bounds.y >= second.y && bounds.y + bounds.height <= second.y + second.height);
});
