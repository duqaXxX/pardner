import assert from "node:assert/strict";
import { test } from "node:test";
import { follows, type Positions } from "../../../desktop/pages/shared/column/follow.ts";

const at = (given: Partial<Positions>): Positions => ({
  top: 500,
  end: 1000,
  lastTop: 500,
  lastEnd: 1000,
  ...given,
});

test("the end is followed, whether or not it was before", () => {
  assert.equal(follows(false, at({ top: 999, lastTop: 400 })), true);
  assert.equal(follows(true, at({ top: 1000, lastTop: 1200 })), true);
});

test("a follower under which more arrived since its pin stays one", () => {
  assert.equal(follows(true, at({ top: 700, lastTop: 700, end: 900 })), true);
  assert.equal(follows(true, at({ top: 699.5, lastTop: 700 })), true);
});

test("a follower that went up leaves the end", () => {
  assert.equal(follows(true, at({ top: 699, lastTop: 700 })), false);
});

test("a reader back at the end last read is followed, though more arrived since", () => {
  assert.equal(follows(false, at({ top: 999, lastTop: 400, end: 1200 })), true);
  assert.equal(follows(false, at({ top: 998, lastTop: 400, end: 1200 })), false);
});

test("a list that shrank is judged by its end now", () => {
  assert.equal(follows(false, at({ top: 798, lastTop: 400, end: 800 })), false);
  assert.equal(follows(false, at({ top: 799, lastTop: 400, end: 800 })), true);
});
