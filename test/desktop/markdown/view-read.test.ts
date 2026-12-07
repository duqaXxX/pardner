/**
 * `read`, the entry the view calls (`MarkdownBlocks.read`, design 2.6): the parse of a text costs a few milliseconds
 * and a row is drawn again each time it scrolls in, so a decision is kept by its text, in a bounded cache.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "../../../desktop/pages/shared/markdown/parse.ts";
import {
  MOST_CACHED,
  MOST_KEPT_CHARACTERS,
  read,
} from "../../../desktop/pages/shared/markdown/read.ts";

test("a text read twice is parsed once, and the decision is the parse's", () => {
  const text = "# one\n\n- [a](https://example.com/a)";
  const first = read(text);
  assert.equal(read(text), first, "the same decision, not a copy");
  assert.deepEqual(first, parse(text));
});

test("the cache holds the most recent 500 texts and drops the one unused longest", () => {
  assert.equal(MOST_CACHED, 500);
  const first = read("text 0");
  const second = read("text 1");
  for (let n = 2; n < MOST_CACHED; n++) read(`text ${n}`);
  assert.equal(read("text 0"), first, "still held, and now the most recent");
  read("one more");
  assert.equal(read("text 0"), first, "the use kept it");
  assert.notEqual(read("text 1"), second, "the one unused longest was dropped");
  assert.deepEqual(read("text 1"), second, "and is read again to the same decision");
});

test("a text too long to be worth keeping is read each time and held by no one", () => {
  const huge = `${"word ".repeat(30_000)}`;
  assert.deepEqual(read(huge), { type: "refused" });
  assert.notEqual(read(huge), read(huge));
});

test("the cache also holds at most 2,000,000 characters of keys, the one unused longest going first", () => {
  assert.equal(MOST_KEPT_CHARACTERS, 2_000_000);
  // Each text is 60,000 characters (under the longest a key may be): 33 of them are 1,980,000, the 34th passes the cap.
  const text = (n: number) => `${n} `.padEnd(60_000, "a");
  const decisions = [read(text(0)), read(text(1))];
  for (let n = 2; n < 33; n++) read(text(n));
  assert.equal(read(text(0)), decisions[0], "33 texts fit, and the use makes 0 the most recent");
  read(text(33));
  assert.equal(read(text(0)), decisions[0], "kept: the use of 0 made 1 the one unused longest");
  assert.notEqual(
    read(text(1)),
    decisions[1],
    "1 was dropped to bring the keys back under the cap",
  );
});
