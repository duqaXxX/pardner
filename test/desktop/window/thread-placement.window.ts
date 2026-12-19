/**
 * Where a window asked from a thread's own window opens (`desktop/main/windows.ts`, #115): on that window's screen, not the main
 * window's.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { pagesOfEveryKind } from "./pages.ts";
import { type Outcome, runScenario } from "./run.ts";

let result: Outcome;
let at: {
  split: number;
  end: number;
  reply: number;
  composer: number;
  thread: number;
  ofMain: number;
  wide: { from: number; to: number };
};

before(async () => {
  result = await runScenario({ name: "windows-asking", options: { pages: pagesOfEveryKind() } });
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

test("a reply asked from a thread window opens on that window's screen", () => {
  assert.ok(at.reply >= at.split, JSON.stringify(at));
});

test("a composer window asked from a thread window is centred over it", () => {
  assert.ok(Math.abs(at.composer - at.thread) <= 1, JSON.stringify(at));
});

test("a composer window wider than the thread window stays on that window's screen", () => {
  assert.ok(at.wide.from >= at.split && at.wide.to <= at.end, JSON.stringify(at));
});

test("a window asked from the main window stays on the main window's screen", () => {
  assert.ok(at.ofMain < at.split, JSON.stringify(at));
});
