/**
 * The deep equality of shared code (`app/same-value.ts`) in the place of `node:util`'s
 * `isDeepStrictEqual`, checked against it on the values the link compares.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { sameValue } from "../../app/same-value.ts";

const PAIRS: [unknown, unknown][] = [
  [1, 1],
  [0, -0],
  [Number.NaN, Number.NaN],
  [1, "1"],
  [null, undefined],
  [null, {}],
  [{}, []],
  [[], []],
  [
    [1, 2],
    [1, 2],
  ],
  [
    [1, 2],
    [2, 1],
  ],
  [[1], [1, undefined]],
  [
    { a: 1, b: 2 },
    { b: 2, a: 1 },
  ],
  [{ a: undefined }, {}],
  [{}, { a: undefined }],
  [{ a: undefined }, { a: undefined }],
  [{ a: undefined }, { b: undefined }],
  [undefined, undefined],
  [{ a: { b: [1] } }, { a: { b: [1] } }],
  [{ a: { b: [1] } }, { a: { b: [2] } }],
  [new Uint8Array([1, 2]), new Uint8Array([1, 2])],
  [new Uint8Array([1, 2]), new Uint8Array([1, 3])],
  [new Uint8Array([1]), new Uint8Array([1, 0])],
  [new Uint8Array([]), []],
  [new Uint8Array([1]), { 0: 1 }],
  [{ 0: 1 }, new Uint8Array([1])],
  [{ x: new Uint8Array([9]) }, { x: new Uint8Array([9]) }],
];

test("it answers as isDeepStrictEqual does, in both directions", () => {
  for (const [a, b] of PAIRS) {
    assert.equal(
      sameValue(a, b),
      isDeepStrictEqual(a, b),
      `${String(a)} ${JSON.stringify([a, b])}`,
    );
    assert.equal(sameValue(b, a), isDeepStrictEqual(b, a), JSON.stringify([b, a]));
  }
});
