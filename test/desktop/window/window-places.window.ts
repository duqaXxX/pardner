/**
 * The windows' places in real windows (P10 design 4.10, section 5), on the screen the test run's main
 * window is on; the rules on other rectangles are `window-place.test.ts`'s.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import type { Rectangle } from "electron";
import { tempDirSync } from "../../support/temp.ts";
import { pagesOfEveryKind } from "./pages.ts";
import { type Outcome, runScenario } from "./run.ts";

// A place that is no default of the window's, inside any screen the suite runs on.
const MOVE: Rectangle = { x: 37, y: 61, width: 987, height: 603 };

let outcome: Outcome;
let restarted: Outcome;
let live: {
  /** What the scenario saw of each window and of the area, for a failure's message. */
  detail: { windows: Record<string, unknown> };
  area: Rectangle;
  main: Rectangle;
  again: Rectangle;
  form: Rectangle;
  issue: Rectangle;
  replies: Rectangle[];
  tables: Rectangle[];
  file: Rectangle;
};

before(async () => {
  const pages = pagesOfEveryKind();
  const userData = join(tempDirSync("pardner-places-"), "data");
  mkdirSync(userData);
  outcome = await runScenario({
    name: "window-places",
    userData,
    options: { pages },
    params: { move: MOVE },
  });
  live = outcome.result as typeof live;
  restarted = await runScenario({ name: "window-places", userData, options: { pages } });
});

const centred = (area: Rectangle, { width, height }: Rectangle) => ({
  x: Math.max(area.x, Math.round(area.x + (area.width - width) / 2)),
  y: Math.max(area.y, Math.round(area.y + (area.height - height) / 2)),
});
const at = ({ x, y }: Rectangle) => ({ x, y });
const beside = ({ x, y }: Rectangle) => ({ x: x + 20, y: y + 20 });

test("the scenario ran to its end", () => {
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.equal(
    (outcome.result as { error?: string }).error,
    undefined,
    JSON.stringify(outcome.result),
  );
});

test("a window opens centred on the main window's screen", () => {
  for (const [name, bounds] of Object.entries({
    form: live.form,
    reply: live.replies[0] as Rectangle,
    table: live.tables[0] as Rectangle,
    file: live.file,
  }))
    assert.deepEqual(
      at(bounds),
      centred(live.area, bounds),
      `${name} ${JSON.stringify({ ...live.detail, windows: undefined, window: live.detail.windows[name] })}`,
    );
});

test("New issue opens 40 points under the top, centred across", () => {
  assert.deepEqual(at(live.issue), { x: centred(live.area, live.issue).x, y: live.area.y + 40 });
});

test("the next reply or table opens 20 points from the one before it", () => {
  const [first, second, third, afterClose, alone] = live.replies as Rectangle[];
  assert.deepEqual(at(second as Rectangle), beside(first as Rectangle));
  assert.deepEqual(at(third as Rectangle), beside(second as Rectangle));
  assert.deepEqual(at(afterClose as Rectangle), beside(second as Rectangle), "the third is closed");
  assert.deepEqual(at(alone as Rectangle), beside(afterClose as Rectangle), "no main window");
  assert.deepEqual(at(live.tables[1] as Rectangle), beside(live.tables[0] as Rectangle));
});

test("the main window comes back where it was left, closed and after a restart", () => {
  assert.deepEqual(live.again, live.main);
  assert.equal(restarted.exit.code, 0, JSON.stringify(restarted.result));
  assert.deepEqual(restarted.result, { main: MOVE });
});
