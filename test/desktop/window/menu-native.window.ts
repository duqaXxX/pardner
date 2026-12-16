/**
 * The native menu of `menu:pop` (design 3.5), built with Electron's own `Menu` from what the handler
 * hands the system: a submenu is a real submenu of its own entries, a separator is a separator, and
 * each entry that can be chosen answers its index, counted as the handler counts.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { runScenario } from "./run.ts";

let live: {
  shape: {
    type: string;
    label: string;
    enabled: boolean;
    submenu?: { type: string; label: string; enabled: boolean }[];
  }[];
  answers: number[][];
  parent: number[][];
  depth: (unknown[] | null)[];
  clamped: { x: number; y: number }[];
  checks: { type: string; checked: boolean }[];
};

before(async () => {
  const result = await runScenario({ name: "menu-native" });
  assert.equal(result.exit.code, 0, JSON.stringify(result.result));
  live = result.result as typeof live;
});

test("a submenu is a submenu of its own entries, and a separator is one at either level", () => {
  assert.deepEqual(
    live.shape.map(({ type, label }) => [type, label]),
    [
      ["normal", "Rename…"],
      ["submenu", "Move to Section"],
      ["separator", ""],
      ["normal", "Delete"],
    ],
  );
  assert.deepEqual(
    live.shape[1]?.submenu?.map(({ type, label }) => [type, label]),
    [
      ["normal", "A"],
      ["separator", ""],
      ["normal", "New Section…"],
    ],
  );
});

test("each entry that can be chosen answers its index in order, a submenu's own in place of the submenu", () => {
  // The entries in order: Rename… 0, A 1, the separator 2, New Section… 3, the separator 4, Delete 5.
  assert.deepEqual(live.answers, [[0], [1], [], [3], [], [5]]);
});

test("a submenu's parent answers nothing, and no entry of a submenu holds another", () => {
  assert.deepEqual(live.parent, [[]]);
  assert.deepEqual(live.depth, [null, [null, null, null], null, null]);
});

test("an entry that is off is shown off, at either level", () => {
  assert.deepEqual(
    live.shape.map(({ label, enabled }) => [label, enabled]),
    [
      ["Rename…", true],
      ["Move to Section", true],
      ["", true],
      ["Delete", false],
    ],
  );
  assert.deepEqual(
    live.shape[1]?.submenu?.map(({ label, enabled }) => [label, enabled]),
    [
      ["A", false],
      ["", true],
      ["New Section…", true],
    ],
  );
});

test("a point past the window's content is brought to its edge, one inside stays", () => {
  assert.deepEqual(live.clamped, [
    { x: 12, y: 340 },
    { x: 248, y: 600 },
    { x: 248, y: 10 },
  ]);
});

test("an entry that says whether it is chosen is shown with the system's check or without it", () => {
  assert.deepEqual(live.checks, [
    { type: "checkbox", checked: false },
    { type: "checkbox", checked: true },
    { type: "normal", checked: false },
  ]);
});
