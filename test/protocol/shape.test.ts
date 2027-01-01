/**
 * The shapes of `src/protocol/shape.ts`: what each accepts at its edges and refuses beside them. The
 * router trusts them with every argument a page sends, so each edge is tried, and so are the
 * values a page could make that a lax check lets through (a hole in an array, an own `__proto__`).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";
import {
  BAD,
  bytes,
  checked,
  codePoints,
  type Form,
  fields,
  flag,
  fromReader,
  hex,
  int,
  list,
  maybe,
  needed,
  num,
  type Of,
  object,
  only,
  record,
  type Shape,
  searchable,
  skipped,
  text,
  union,
  visibleCodePoints,
  word,
} from "../../src/protocol/shape.ts";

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
  // Nor is what it inherits a value of one: an absent field is absent, and a needed one is missed.
  checks(object({ constructor: maybe(text(3)) }), [{}], []);
  checks(point, [], [Object.create(Object.assign(Object.create(null), { x: 1 }))]);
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

/** What `shape.read` gives for `value`, with whether it met a word it lacks. */
function readOf(shape: Form<unknown>, value: unknown) {
  const met = { word: false };
  return { got: shape.read(value, met), word: met.word };
}

test("a message's record skips a key it does not know, at any depth, where an object refuses it", () => {
  const spec = { a: text(3), inner: maybe(fields({ b: int(0, 9) })) };
  const value = { a: "x", extra: 1, inner: { b: 1, more: [1] } };
  assert.equal(object(spec).is(value), false);
  assert.equal(fields(spec).is(value), true);
  assert.deepEqual(readOf(fields(spec), value).got, { a: "x", inner: { b: 1 } });
  // A known field that does not read, and one that is missing, fail the whole record.
  assert.equal(readOf(fields(spec), { a: "long" }).got, BAD);
  assert.equal(readOf(fields(spec), {}).got, BAD);
  for (const not of [null, [], "x", 1, undefined, new Map()])
    assert.equal(readOf(fields(spec), not).got, BAD, inspect(not));
  // Only a key of the value's own counts.
  assert.deepEqual(readOf(fields({ toString: maybe(flag) }), {}).got, {});
});

test("a word a reading does not know is left out and said; anything that is no text does not read", () => {
  const spec = fields({ mode: maybe(word("a", "b")), all: maybe(list(word("a"), 4)) });
  assert.deepEqual(readOf(spec, { mode: "a" }), { got: { mode: "a" }, word: false });
  assert.deepEqual(readOf(spec, { mode: "c" }), { got: {}, word: true });
  assert.deepEqual(readOf(spec, { all: ["a", "c"] }), { got: { all: ["a"] }, word: true });
  for (const mode of [1, null, true, {}]) assert.equal(readOf(spec, { mode }).got, BAD);
  assert.equal(spec.is({ mode: "c" }), false, "no such value is of its type");
  assert.equal(word("a").is("c"), false);
});

test("a union reads the first of its shapes, and a shape that failed says no word", () => {
  const either = union(
    fields({ is: only("a"), mode: maybe(word("x")) }),
    fields({ is: only("b"), n: flag }),
  );
  assert.deepEqual(readOf(either, { is: "b", n: true, mode: "y" }), {
    got: { is: "b", n: true },
    word: false,
  });
  assert.deepEqual(readOf(either, { is: "a", mode: "y" }), { got: { is: "a" }, word: true });
  assert.equal(readOf(either, { is: "c" }).got, BAD);
});

test("a list and a map read what they hold, with the same limits", () => {
  const items = list(fields({ a: flag }), 2);
  assert.deepEqual(readOf(items, [{ a: true, b: 1 }]).got, [{ a: true }]);
  assert.equal(readOf(items, [{ a: 1 }]).got, BAD);
  assert.equal(readOf(items, [{ a: true }, { a: true }, { a: true }]).got, BAD);
  const map = record(fields({ a: flag }), 1);
  assert.deepEqual(readOf(map, { k: { a: true, b: 1 } }).got, { k: { a: true } });
  assert.equal(readOf(map, { k: { a: true }, l: { a: true } }).got, BAD);
  assert.equal(readOf(map, JSON.parse('{"__proto__":{"a":true}}')).got, BAD);
});

test("a number is finite and within its limits; a checked value and a reader's are what they say", () => {
  checks(num(0, 0.5), [0, 0.25, 0.5], [-0.1, 0.6, Number.NaN, Number.POSITIVE_INFINITY, "0"]);
  const even = checked((v): v is number => typeof v === "number" && v % 2 === 0, 2);
  checks(even, [0, 2], [1, "2"]);
  const trimmed = fromReader((v) => (typeof v === "string" ? v.trim() : undefined), "a");
  assert.equal(readOf(trimmed, " a ").got, "a");
  assert.equal(readOf(trimmed, 1).got, BAD);
  assert.equal(trimmed.is(1), false);
  // `null` is a reading of its own: only `undefined` says that it does not read.
  const none = fromReader((v) => (v === undefined ? null : undefined), null);
  assert.equal(readOf(none, undefined).got, null);
  assert.equal(readOf(none, 1).got, BAD);
});

test("a skipped field that does not read leaves its record, unless the list of needed paths reaches it", () => {
  const spec = fields({ a: flag, b: skipped(fields({ c: skipped(flag), d: flag })) });
  const readWith = (value: unknown, needed?: string[]) => spec.read(value, { word: false, needed });
  assert.deepEqual(readWith({ a: true, b: { c: 1, d: true } }), { a: true, b: { d: true } });
  assert.deepEqual(readWith({ a: true, b: { d: 1 } }), { a: true });
  assert.equal(readWith({ a: 1, b: { d: true } }), BAD);
  assert.equal(readWith({ a: true, b: { d: 1 } }, ["b"]), BAD);
  assert.equal(readWith({ a: true, b: { d: 1 } }, ["b.d"]), BAD);
  assert.equal(readWith({ a: true, b: { c: 1, d: true } }, ["b"]), BAD);
  assert.equal(readWith({ a: true, b: { c: 1, d: true } }, ["b.c"]), BAD);
  // A path that is beside it, or that only starts with its name, names another field.
  assert.deepEqual(readWith({ a: true, b: { d: 1 } }, ["a", "bb"]), { a: true });
  // A skipped field stays one the type may lack, and a check still refuses a bad one.
  assert.equal(spec.is({ a: true }), true);
  assert.equal(spec.is({ a: true, b: 1 }), false);
});

test("every shape gives a sample it accepts and reads", () => {
  const shapes: Form<unknown>[] = [
    flag,
    text(3),
    text(5, 3),
    text(0),
    codePoints(3, 1),
    visibleCodePoints(3, 1),
    int(-5, 5),
    int(7, 9),
    num(0, 0.5),
    hex(4),
    bytes(2),
    word("a", "b"),
    only(null),
    maybe(flag),
    list(flag, 3),
    list(flag, 3, 2),
    list(flag, 0),
    record(int(0, 1), 1),
    union(only(null), text(1)),
    object({ a: flag }),
    fields({ a: flag, b: maybe(text(1)) }),
    checked((v): v is "x" => v === "x", "x"),
  ];
  for (const shape of shapes) {
    const sample = shape.sample();
    assert.equal(shape.is(sample), true, inspect(sample));
    assert.deepEqual(readOf(shape, sample).got, sample, inspect(sample));
  }
});

test("a shape that holds one with no sample has none, and `tsc` refuses the call", () => {
  const page: Shape<string> = { is: (v): v is string => typeof v === "string" };
  for (const made of [
    maybe(page),
    searchable(maybe(page)),
    list(page, 1),
    record(page, 1),
    record(flag, 1, page),
    union(page, text(1)),
    union(text(1), page),
    object({ page }),
    fields({ a: flag, page }),
  ])
    assert.equal(made.sample, undefined);
  // @ts-expect-error: a page's own shape promises no sample, so neither does one made of it.
  assert.throws(() => maybe(page).sample(), TypeError);
});

test("a mark stays on the shape, `maybe` over it too, and changes what it accepts in nothing", () => {
  const plain = text(3);
  for (const marked of [searchable(plain), needed(plain), maybe(searchable(plain))]) {
    assert.equal(marked.is("abc"), true);
    assert.equal(marked.is("abcd"), false);
  }
  assert.equal(searchable(plain).searchable, true);
  assert.equal(maybe(searchable(plain)).searchable, true);
  assert.equal(searchable(maybe(plain)).is(undefined), true);
  assert.equal(needed(plain).needed, true);
  assert.equal(plain.searchable, undefined);
  assert.equal(plain.needed, undefined);
});
