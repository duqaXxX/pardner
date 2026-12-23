/**
 * The one reader of a message content's `images` (#585): the forms, the mixed list, the offsets and the digests,
 * for the bot (`imagePositions`) and for the app (`placed`), which add their own rules for a name or a file after it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readImageList } from "../../src/protocol/image-list.ts";

const A = "a".repeat(64);
const B = "b".repeat(64);

test("a list whose entries all have an at is the first form, read against the text", () => {
  const text = "a [Image 1] b";
  assert.deepEqual(
    readImageList([{ at: 11, sha256: A, name: "x.png", extra: 1 }], text),
    [{ at: 11, sha256: A, name: "x.png" }],
    "an unknown key is dropped",
  );
  assert.deepEqual(
    readImageList(
      [
        { at: 0, sha256: A },
        { at: text.length, sha256: B },
      ],
      text,
    ),
    [
      { at: 0, sha256: A },
      { at: text.length, sha256: B },
    ],
  );
  assert.deepEqual(readImageList([{ at: 9.0, sha256: A }], text), [{ at: 9, sha256: A }]);
});

test("the first form is skipped whole on an offset out of place", () => {
  const text = "a 😀 b";
  const entry = (at: unknown, sha256 = A) => ({ at, sha256 });
  const bad: [string, unknown][] = [
    ["negative", [entry(-1)]],
    ["past the text", [entry(text.length + 1)]],
    ["fractional", [entry(1.5)]],
    ["a string", [entry("2")]],
    ["null", [entry(null)]],
    ["a boolean", [entry(true)]],
    ["not finite", [entry(Number.POSITIVE_INFINITY)]],
    ["not a number", [entry(Number.NaN)]],
    ["repeated", [entry(2), entry(2, B)]],
    ["falling", [entry(5), entry(2, B)]],
    ["inside a surrogate pair", [entry(3)]],
    ["a bad entry after good ones", [entry(2), entry(5, B), entry(6, "ab")]],
  ];
  for (const [what, list] of bad) assert.equal(readImageList(list, text), undefined, what);
  // Either side of the pair is a place; only the middle is not.
  assert.deepEqual(readImageList([entry(2)], text), [{ at: 2, sha256: A }]);
  assert.deepEqual(readImageList([entry(4)], text), [{ at: 4, sha256: A }]);
  assert.deepEqual(readImageList([entry(0)], ""), [{ at: 0, sha256: A }]);
  assert.equal(readImageList([entry(1)], ""), undefined);
  // A content with no text (a text to people) has nothing for an offset to point into.
  assert.equal(readImageList([entry(0)], undefined), undefined);
});

test("a list whose entries have no at is the second form: the text is not read and a digest may repeat", () => {
  const list = [
    { sha256: A, name: "a.png" },
    { sha256: B },
    { sha256: A, name: "c.png", extra: 1 },
  ];
  const want = [{ sha256: A, name: "a.png" }, { sha256: B }, { sha256: A, name: "c.png" }];
  for (const text of [undefined, "", "look", "a 😀 b"])
    assert.deepEqual(readImageList(list, text), want, String(text));
  // A name that is no string is left out: the entry stands, the reader of a name decides.
  assert.deepEqual(readImageList([{ sha256: A, name: 7 }], ""), [{ sha256: A }]);
});

test("an empty list is a list of nothing", () => {
  assert.deepEqual(readImageList([], "x"), []);
  assert.deepEqual(readImageList([], undefined), []);
});

test("a list that mixes the forms is skipped whole", () => {
  const text = "a [Image 1] b";
  assert.equal(readImageList([{ at: 11, sha256: A }, { sha256: B }], text), undefined);
  assert.equal(readImageList([{ sha256: B }, { at: 11, sha256: A }], text), undefined);
  assert.equal(readImageList([{ sha256: A }, { sha256: B, at: null }], text), undefined);
});

test("whatever is no list of records is skipped whole, in either form", () => {
  const text = "a [Image 1] b";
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
    [{ at: 11, sha256: A }, 3],
    [{ sha256: A }, "b.png"],
    ["b.png", { sha256: A }],
  ];
  for (const list of bad) assert.equal(readImageList(list, text), undefined, JSON.stringify(list));
});

test("a digest is 64 lowercase hex digits, in either form", () => {
  const text = "a [Image 1] b";
  for (const at of [{}, { at: 11 }])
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
      assert.equal(
        readImageList([{ ...at, sha256 }], text),
        undefined,
        `${JSON.stringify(at)} ${sha256}`,
      );
});
