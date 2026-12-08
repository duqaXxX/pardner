/**
 * The real app (P3, unit S5 and S6): the main window has no title bar, with the traffic lights over its page, and a page loaded after the
 * link's states were told shows them. The other windows keep the system's title bar.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { runScenario } from "./run.ts";

test("the main window has no title bar, and a late page shows the states told before it", async () => {
  const outcome = await runScenario({ name: "shell-late" });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const live = outcome.result as {
    first: string | null;
    bar: { position: { x: number; y: number } | null; frame: number };
    late: { dot: string } | null;
    form?: { position: unknown; frame: number };
  };
  assert.equal(live.first, "unpaired");
  assert.deepEqual(live.bar, { position: { x: 9, y: 9 }, frame: 0 });
  assert.deepEqual(live.late, { dot: "Other relay key" });
  assert.ok(live.form, "the form window opened");
  assert.equal(live.form.position, null);
  assert.ok(live.form.frame > 0, "the form keeps its title bar");
});
