/**
 * A thread detached and attached again (#115), end to end: the app's own pages and main process. What was typed in the thread's window
 * is what the column shows afterwards, so the next keystroke overwrites nothing. And the window's `Go to #channel` (#620).
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { type Outcome, runScenario } from "./run.ts";

let result: Outcome;
let live: Record<string, unknown>;

before(async () => {
  result = await runScenario({ name: "windows-attach" });
  live = result.result as typeof live;
});

test("the scenario ran to its end", () => {
  assert.equal(result.exit.code, 0, JSON.stringify(result.result));
  assert.equal(live.error, undefined, JSON.stringify(live));
  assert.doesNotMatch(result.exit.stderr, /Uncaught|Object has been destroyed/);
});

test("`Detach` closes the column, and the thread's window holds the draft", () => {
  assert.equal(live.before, "hello");
  assert.equal(live.closed, false);
  assert.equal(live.inWindow, "hello");
});

test("after `Attach` the column shows what was typed in the window, and typing goes on from it", () => {
  assert.equal(live.byButton, "hello world");
  assert.equal(live.after, "hello world!");
});

test("after a close of the window the column shows what was typed in it", () => {
  assert.equal(live.byClose, "hello world! again");
});

test("with the sessions board up the column opens on it", () => {
  assert.equal(live.onBoard, "hello world! again there");
  assert.equal(live.board, true);
});

test("`Go to` the channel in the thread's window shows the main window on the thread's message, though its channel hid it", () => {
  assert.deepEqual(live.goTo, { hidden: true, inSight: true, beside: false, kept: true });
});
