import assert from "node:assert/strict";
import { test } from "node:test";
import { linear, within } from "./linear-time.ts";

/** Reads every pair of positions: the cost of a search to the end from each position. */
function quadratic(text: string): number {
  let sum = 0;
  for (let i = 0; i < text.length; i++) {
    for (let j = i; j < text.length; j++) sum += text.charCodeAt(j) & 1;
  }
  return sum;
}

function linearly(text: string): number {
  let sum = 0;
  for (let i = 0; i < text.length; i++) sum += text.charCodeAt(i) & 1;
  return sum;
}

test("a path whose cost grows with the square of the input fails the growth check", () => {
  assert.throws(() => linear((size) => "ab".repeat(size / 2), quadratic, 10_000), /not linear/);
});

test("a linear path passes, and its result is the 1x run's", () => {
  assert.equal(
    linear((size) => "ab".repeat(size / 2), linearly, 1_000_000),
    500_000,
  );
});

test("within returns the result of a run under the limit", () => {
  assert.equal(
    within("abc", (text) => text.length),
    3,
  );
});
