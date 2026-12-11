/**
 * When the tables' columns are measured (`table-passes.ts`): the passes that are scheduled for what asks. The
 * measuring itself needs a page (`table/preview.window.ts`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { passes } from "../../../desktop/pages/shared/markdown/table-passes.ts";

test("a pass waiting for a frame does not hold back one asked as a microtask", () => {
  const microtasks: (() => void)[] = [];
  const frames: (() => void)[] = [];
  const microtask = (run: () => void) => void microtasks.push(run);
  const frame = (run: () => void) => void frames.push(run);
  const ran: string[][] = [];
  const { ask, drop } = passes<string>((all) => ran.push(all));

  ask("resized", frame);
  ask("resized too", frame);
  assert.equal(frames.length, 1, "one pass for the frame");
  // A table drawn before that frame is measured before its first paint, not on the frame.
  ask("new", microtask);
  ask("new too", microtask);
  assert.equal(microtasks.length, 1, "one pass as a microtask");
  microtasks[0]?.();
  assert.deepEqual(ran, [["resized", "resized too", "new", "new too"]]);
  // The frame's pass has nothing left.
  frames[0]?.();
  assert.equal(ran.length, 1);

  // A table gone before its pass is not measured, and the next one is scheduled again.
  ask("gone", frame);
  drop("gone");
  ask("kept", frame);
  assert.equal(frames.length, 2);
  frames[1]?.();
  assert.deepEqual(ran.at(-1), ["kept"]);
});
