/**
 * The main window's least size (design 3.1; the Swift window's was the columns' least widths): the
 * window manager applies `WINDOWS.main.least`, so no way of resizing leaves a column below its least.
 * The other kinds have none.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { WINDOWS } from "../../../desktop/host-interface.ts";
import { runScenario } from "./run.ts";

test("the main window cannot be made smaller than its least size, by any call", async () => {
  const outcome = await runScenario({ name: "window-least" });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const live = outcome.result as Record<
    "first" | "byContentSize" | "bySize" | "byBounds",
    number[]
  > & {
    stillResizable: boolean;
  };
  const { width, height } = WINDOWS.main.least;
  assert.deepEqual(live.first, [1280, 800], "it opens at its own size, above the least");
  assert.deepEqual(live.byContentSize, [width, height], "setContentSize");
  assert.deepEqual(live.bySize, [width, height], "setSize");
  assert.deepEqual(live.byBounds, [width, height], "setBounds");
  assert.ok(live.stillResizable, "a larger window is allowed");
});
