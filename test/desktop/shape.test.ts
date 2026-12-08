/**
 * The shapes of `desktop/shape.ts`: what each accepts at its edges and refuses beside them. The
 * router trusts them with every argument a page sends, so each edge is tried, and so are the
 * values a page could make that a lax check lets through (a hole in an array, an own `__proto__`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import {
  bytes,
  codePoints,
  flag,
  hex,
  int,
  list,
  maybe,
  type Of,
  object,
  record,
  text,
  union,
  word,
} from "../../desktop/shape.ts";

function checks(shape: { is: (value: unknown) => boolean }, good: unknown[], bad: unknown[]) {
  for (const value of good) assert.equal(shape.is(value), true, `accepts ${inspect(value)}`);
  for (const value of bad) assert.equal(shape.is(value), false, `refuses ${inspect(value)}`);
}

test("flag, text, int, hex, bytes and word take their own kind of value and its limits", () => {
  checks(flag, [true, false], [0, 1, "true", null, undefined]);
  checks(text(3), ["", "abc", "añ€"], [undefined, null, 0, [], {}, new Uint8Array(1), "abcd"]);
  checks(text(3, 1), ["a"], [""]);
  checks(int(-2, 5), [-2, 0, 5], [-3, 6, 1.5, Number.NaN, Infinity, 2 ** 53, "1", null, undefined]);
  checks(hex(2), ["00ff", "abcd"], ["", "00f", "00FF", "00fg", "00ff00", " 00ff", 255, null]);
  checks(
    bytes(2),
    [new Uint8Array(0), new Uint8Array(2), Buffer.alloc(1)],
    [new Uint8Array(3), [1], "ab", new ArrayBuffer(1), null],
  );
  checks(word("a", "b"), ["a", "b"], ["", "c", "ab", "A", 1, null, "toString"]);
});

test("maybe, list and union combine shapes", () => {
  checks(maybe(int(0, 1)), [undefined, 0, 1], [null, 2, "0"]);
  checks(
    list(int(0, 9), 2),
    [[], [1], [1, 9]],
    [[1, 2, 3], [10], ["1"], "12", null, {}, { length: 0 }],
  );
  // A hole is a value too: `every` alone would skip it.
  // biome-ignore lint/suspicious/noSparseArray: the sparse array is the case under test
  checks(list(int(0, 9), 3), [], [[1, , 2]]);
  checks(union(int(0, 1), word("x")), [0, "x"], [2, "y", null]);
});

test("an object has exactly its fields: none missing, none beside, none of another kind", () => {
  const point = object({ x: int(0, 9), label: maybe(text(3)) });
  class Made {
    x = 1;
  }
  checks(
    point,
    [
      { x: 1 },
      { x: 1, label: "ab" },
      { x: 1, label: undefined },
      Object.assign(Object.create(null), { x: 2 }),
    ],
    [
      {},
      { label: "a" },
      { x: "1" },
      { x: 1, label: "abcd" },
      { x: 1, extra: 1 },
      null,
      undefined,
      [1],
      "x",
      new Map([["x", 1]]),
      new Made(),
    ],
  );
  // A name the object's own prototype has is no field of it.
  checks(object({}), [{}], [{ constructor: 1 }, { toString: 1 }]);
  assert.equal(point.is(JSON.parse('{"x":1,"__proto__":{"x":2}}')), false, "an own __proto__ key");
});

test("the type a shape accepts is the type it gives", () => {
  const message = object({ id: hex(1), note: maybe(text(5)), tags: list(word("a", "b"), 2) });
  const value: Of<typeof message> = { id: "00", tags: ["a"] };
  assert.equal(message.is(value), true);
});

test("a record takes plain objects of short keys and refuses an own __proto__ or a long key", () => {
  const notes = record(text(3), 2);
  checks(
    notes,
    [{}, { a: "x" }, { a: "x", b: "y" }, Object.assign(Object.create(null), { a: "x" })],
    [
      { a: "x", b: "y", c: "z" },
      { a: "toolong" },
      [],
      null,
      new Map(),
      // JSON.parse and the IPC's clone make an own `__proto__`; a copy of it could pollute.
      JSON.parse('{"__proto__":"x"}'),
      JSON.parse('{"a":"x","__proto__":"y"}'),
      { [`k${"k".repeat(4096)}`]: "x" },
    ],
  );
  assert.equal(notes.is({ [`k${"k".repeat(4095)}`]: "x" }), true, "a key at the limit");
  assert.equal(record(text(3), 2, text(2)).is({ abc: "x" }), false, "a key shape of its own");
});

test("codePoints counts code points as the protocol does, and a lone surrogate is one", () => {
  const emoji = "\u{1F600}"; // two UTF-16 units, one code point
  checks(
    codePoints(3),
    ["", "abc", emoji.repeat(3), `a${emoji}b`, "\ud800ab", "a\udc00\ud800"],
    [undefined, null, 0, [], {}, new Uint8Array(1), "abcd", emoji.repeat(4), "\ud800\ud800\ud800a"],
  );
  checks(codePoints(3, 1), ["a", emoji], [""]);
  // The limit of the protocol's names: 64 emoji are 128 units and pass, 65 do not.
  checks(codePoints(64, 1), [emoji.repeat(64), "x".repeat(64)], [emoji.repeat(65), "x".repeat(65)]);
  // A string of more than twice the limit in units is refused before it is split.
  assert.equal(codePoints(64).is("x".repeat(129)), false);
  assert.equal(codePoints(64).is("x".repeat(1_000_000)), false);
});

test("a list may have a least length too", () => {
  checks(list(int(0, 9), 2, 1), [[1], [1, 2]], [[], [1, 2, 3]]);
  checks(list(int(0, 9), 2), [[]], []);
});
