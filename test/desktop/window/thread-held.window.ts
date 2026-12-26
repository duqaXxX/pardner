/**
 * Saved thread windows and a main window in full screen (#665): a window shown then goes full screen itself, so they wait for the leave,
 * and the thread the main window draws stays in front. On the real app with hidden windows; synthetic content.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { keyOf } from "./contents.ts";
import { runScenario } from "./run.ts";

const hosts = (...of: string[][]) => of.map((keys) => keys.map(keyOf));

type Result = {
  held: { made: number; kept: string[][] };
  byHand: { opened: string[][]; closed: string[][] };
  first: { count: number; front: string; kept: string[][] };
  another: string;
  stale: string;
  idle: string;
  waiting: { asked: number[]; made: number; kept: string[][] };
  reopened: { count: number; front: string };
  ended: string[];
  departed: string[][];
};
let ran: Result;

before(async () => {
  const outcome = await runScenario({ name: "windows-held" });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.equal(
    (outcome.result as { error?: string }).error,
    undefined,
    JSON.stringify(outcome.result),
  );
  ran = outcome.result as Result;
});

test("in full screen a restore makes no window, and a quit would keep what waits", () => {
  assert.deepEqual(ran.held, { made: 0, kept: hosts(["1"], ["2", "3"]) });
});

test("a waiting thread opened by hand waits no more: closing its window does not leave it to open again", () => {
  assert.deepEqual(ran.byHand, {
    opened: hosts(["2"], ["1"], ["3"]),
    closed: hosts(["1"], ["3"]),
  });
});

test("at the leave the windows open, and the window of the thread the main window draws is in front", () => {
  assert.deepEqual(ran.first, { count: 2, front: "3", kept: hosts(["1"], ["3"]) });
});

test("with another thread drawn, or only another page's word, the main window is in front; with nothing waiting none is raised", () => {
  assert.deepEqual([ran.another, ran.stale, ran.idle], ["main", "main", ""]);
});

test("a main window closed while one waits keeps it in the list asked about, and the next one opens them at its own leave", () => {
  assert.deepEqual(ran.waiting, {
    asked: [5],
    made: 0,
    kept: hosts(["1"], ["3"], ["4"], ["5"], ["6"]),
  });
  assert.deepEqual(ran.reopened, { count: 5, front: "main" });
});

test("a pairing that ends, or the main window closed, while the windows load raises nothing", () => {
  assert.deepEqual(ran.ended, ["", ""]);
});

test("a person left while windows wait keeps none of them in memory", () => {
  assert.deepEqual(ran.departed, []);
});
