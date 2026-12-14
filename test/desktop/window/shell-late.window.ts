/**
 * The real app (P3, unit S5 and S6): the main window has no title bar, with the traffic lights over its page, and a page loaded after the
 * link's states were told shows them. The Settings window has none either, keeps its size (no minimise, resize, zoom or full screen) and
 * is centred on the main window's screen; the form keeps the system's title bar.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Rectangle } from "electron";
import { runScenario } from "./run.ts";

test("the main window has no title bar, and a late page shows the states told before it", async () => {
  const outcome = await runScenario({ name: "shell-late" });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const live = outcome.result as {
    first: string | null;
    bar: { position: { x: number; y: number } | null; frame: number };
    late: { dot: string } | null;
    lateState?: unknown;
    form?: { position: unknown; frame: number };
    settings?: Record<string, unknown>;
    place: {
      area: Rectangle;
      first: Rectangle;
      again: Rectangle;
      small: { area: Rectangle; bounds: Rectangle };
      mid: number;
      unplaced: { asks: number; opened: boolean[] };
    };
  };
  assert.equal(live.first, "unpaired");
  assert.deepEqual(live.bar, { position: { x: 9, y: 9 }, frame: 0 });
  assert.deepEqual(
    live.late,
    { dot: "Other relay key" },
    `the page then: ${JSON.stringify(live.lateState)}`,
  );
  assert.ok(live.form, "the form window opened");
  assert.equal(live.form.position, null);
  assert.ok(live.form.frame > 0, "the form keeps its title bar");
  assert.deepEqual(live.settings, {
    frame: 0,
    size: [900, 720],
    least: [760, 560],
    minimizable: false,
    resizable: true,
    maximizable: false,
    fullScreenable: false,
  });
  const { area, first, again, small, mid, unplaced } = live.place;
  const centred = { x: area.x + 50, y: area.y + 20, width: 900, height: 720 };
  assert.deepEqual(first, centred, "centred on the screen the main window is on");
  assert.deepEqual([again.x, again.y], [area.x, area.y], "raised where it was, not centred again");
  assert.deepEqual([small.bounds.x, small.bounds.y], [small.area.x, small.area.y]);
  assert.equal(small.bounds.height, 560, "a screen below its least height: it opens at the least");
  assert.equal(mid, 640, "a screen between: it opens as high as the screen");
  assert.deepEqual(unplaced, { asks: 0, opened: [true, true] });
});
