/**
 * The one reader of a message content's `images` (#585): the list, its entries and the digests,
 * for the bot and for the app, which add their own rules for a name or a file after it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readImageList } from "../../src/protocol/image-list.ts";

const A = "a".repeat(64);
const B = "b".repeat(64);

test("a list is read whole and in order, a key the reader does not know skipped, and a digest may repeat", () => {
  const list = [
    { sha256: A, name: "a.png" },
    { sha256: B, at: 999 },
    { sha256: A, name: "c.png", extra: 1 },
  ];
  assert.deepEqual(readImageList(list), [
    { sha256: A, name: "a.png" },
    { sha256: B },
    { sha256: A, name: "c.png" },
  ]);
  // A name that is no string is left out: the entry stands, the reader of a name decides.
  assert.deepEqual(readImageList([{ sha256: A, name: 7 }]), [{ sha256: A }]);
});

test("an empty list is a list of nothing", () => {
  assert.deepEqual(readImageList([]), []);
});

test("whatever is no list of records is skipped whole", () => {
  const bad: unknown[] = [
    undefined,
    null,
    "images",
    7,
    { sha256: A },
    [null],
    [3],
    ["x"],
    [[]],
    [{ sha256: A }, 3],
    [{ sha256: A }, "b.png"],
    ["b.png", { sha256: A }],
  ];
  for (const list of bad) assert.equal(readImageList(list), undefined, JSON.stringify(list));
});

test("a digest is 64 lowercase hex digits, and one bad entry skips the whole list", () => {
  for (const sha256 of [
    "ab",
    A.slice(1),
    `${A}0`,
    A.toUpperCase().replace(/[0-9]/g, "A"),
    "g".repeat(64),
    `${A.slice(1)}\n`,
    7,
    undefined,
  ])
    assert.equal(readImageList([{ sha256: A }, { sha256 }]), undefined, String(sha256));
});
