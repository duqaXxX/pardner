/**
 * The codec of the wire between the two contexts and of the page bridge (`app/codec.ts`, iPhone app
 * design, M4): every value of the contract, bytes and `undefined` included, comes back as it went.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BESIDE, decode, encode } from "../../app/codec.ts";
import { GOOD, HELD } from "./good-arguments.ts";

/** What `value` reads as after a trip over the wire. */
const trip = (value: unknown): unknown => decode(encode(value));

const same = (value: unknown, expected: unknown = value) =>
  assert.deepStrictEqual(trip(value), expected);

test("every good argument of the contract, and a file's held bytes, comes back as it went", () => {
  let bytes = 0;
  for (const [channel, values] of Object.entries(GOOD)) {
    for (const value of values) {
      assert.deepStrictEqual(trip(value), value, channel);
      if (encode(value).includes('{"~":"')) bytes++;
    }
  }
  same(HELD);
  assert.ok(bytes >= 8, `only ${bytes} arguments hold bytes`);
});

test("bytes of every shape the results and the events hold come back as they went", () => {
  const some = new Uint8Array([0, 1, 254, 255]);
  // pairing:recovery-key, files:fetch, dialog:open, picture:convert, a picked file, a draft's
  // thumbnail, the avatars of the devices and a value of a reading.
  same(some);
  same(null);
  same({ is: "file", bytes: some });
  same([{ name: "a.png", type: "image/png", bytes: some }]);
  same({ is: "png", bytes: some });
  same({ is: "picture", name: "a", type: "image/png", bytes: new Uint8Array(0) });
  same({ id: "f1", name: "a", type: "image/png", size: 4, thumbnail: some });
  same({ avatars: { ["0".repeat(64)]: some }, rows: [] });
  same({ is: "delivered", views: [{ do: "message", content: [some, { nested: some }] }] });
});

test("every length of bytes and every byte value is exact", () => {
  for (const length of [0, 1, 2, 3, 4, 5, 255, 256, 65_537]) {
    const value = new Uint8Array(length).map((_, i) => (i * 7) % 256);
    same(value);
  }
});

test("a view into a longer buffer writes its own bytes only, and a Buffer reads as bytes", () => {
  const whole = new Uint8Array([9, 9, 1, 2, 3, 9]);
  same(whole.subarray(2, 5), new Uint8Array([1, 2, 3]));
  same(Buffer.from([1, 2, 3]), new Uint8Array([1, 2, 3]));
  same({ file: Buffer.from("ab") }, { file: new Uint8Array([97, 98]) });
});

test("what is decoded is new memory", () => {
  const value = new Uint8Array([1]);
  const back = trip(value) as Uint8Array;
  assert.notEqual(back.buffer, value.buffer);
  assert.equal(back.byteOffset, 0);
});

test("undefined comes back at the top level, in an array and as a field", () => {
  same(undefined);
  same([undefined, 1, undefined]);
  same({ a: undefined, b: { c: undefined } });
  assert.ok(Object.hasOwn(trip({ a: undefined }) as object, "a"), "the field is there");
  same({ is: "result", id: 1, value: undefined });
});

test("an object that holds the tag as its own key stays an object", () => {
  for (const value of [
    { "~": "AAAA" },
    { "~": 0 },
    { "~": undefined },
    { "~~": 1, "~": 2 },
    { "~a": new Uint8Array([1]), plain: "~" },
    [{ "~": { "~": "~" } }],
  ])
    same(value);
  same({ a: 1, "~": 2, b: 3 });
  assert.deepEqual(Object.keys(trip({ a: 1, "~": 2, b: 3 }) as object), ["a", "~", "b"]);
});

test("a key named __proto__ is a field like any other", () => {
  const value = JSON.parse('{"__proto__":{"a":1},"~__proto__":2}') as object;
  const back = trip(value) as Record<string, unknown>;
  assert.deepStrictEqual(Object.keys(back), ["__proto__", "~__proto__"]);
  assert.equal(Object.getPrototypeOf(back), Object.prototype);
  assert.deepStrictEqual(Object.getOwnPropertyDescriptor(back, "__proto__")?.value, { a: 1 });
});

test("text of any kind is exact, a lone surrogate and a byte order mark included", () => {
  same(["", "\u{1F600}", "\ud800", "\udfff x", "\ufeffa", '\u0000\n"\\', "~"]);
});

test("the form is text that names its bytes once", () => {
  assert.equal(encode({ a: new Uint8Array([1, 2, 3]) }), '{"a":{"~":"AQID"}}');
  assert.equal(encode(undefined), '{"~":0}');
  assert.equal(encode({ "~x": 1 }), '{"~~x":1}');
});

test("a text that is no encoding throws", () => {
  for (const text of ["", "{", '{"~":"!!"}']) assert.throws(() => decode(text), text);
});

test("a tag beside another key, or one that holds neither text, 0 nor pairs, throws", () => {
  for (const text of [
    '{"~":"AQID","x":1}',
    '{"x":1,"~":0}',
    '{"~":0,"~x":1}',
    '{"~":1}',
    '{"~":null}',
    '{"~":false}',
    '{"~":[1]}',
    '{"~":[["a"]]}',
    '{"~":{}}',
    '[{"a":{"~":5}}]',
  ])
    assert.throws(() => decode(text), SyntaxError, text);
});

// The link's `loaded` effect carries its positions as two `Map`s: the Mac's structured clone keeps them.
test("a map comes back as a map, its keys and values whole, and a set is refused", () => {
  const value = {
    heads: new Map<unknown, unknown>([
      ["aa", 5],
      ["~bb", new Uint8Array([1])],
      ["cc", new Map([["dd", undefined]])],
    ]),
    passed: new Map(),
  };
  assert.deepStrictEqual(decode(encode(value)), value);
  assert.throws(() => encode({ seen: new Set(["aa"]) }), TypeError);
});

test("with a list, an array of 64 KiB or more goes beside the text, which holds its number from 1", () => {
  assert.equal(BESIDE, 65_536);
  const under = new Uint8Array(BESIDE - 1).fill(1);
  const at = new Uint8Array(BESIDE).fill(2);
  const whole = new Uint8Array(BESIDE + 8).fill(3);
  const view = whole.subarray(3, BESIDE + 5);
  const value = { under, at, more: [new Map([["view", view]])], again: at };
  const beside: Uint8Array[] = [];
  const text = encode(value, beside);
  // Each array as it is, with no copy of its own: the carrier takes it from there.
  assert.equal(beside.length, 3);
  assert.equal(beside[0], at);
  assert.equal(beside[1], view);
  assert.equal(beside[2], at);
  const parsed = JSON.parse(text);
  assert.equal(typeof parsed.under["~"], "string");
  assert.deepEqual([parsed.at, parsed.again], [{ "~": 1 }, { "~": 3 }]);
  assert.ok(text.length < 2 * BESIDE, "the large arrays are not in the text");
  assert.deepStrictEqual(decode(text, beside), value);
  assert.equal((decode(text, beside) as { at: Uint8Array }).at, at, "the list's own array");
});

test("with no list, every array is written in the text", () => {
  const value = { at: new Uint8Array(BESIDE).fill(2) };
  assert.equal(typeof JSON.parse(encode(value)).at["~"], "string");
  assert.deepStrictEqual(decode(encode(value)), value);
});

test("a number that names no array beside the text throws", () => {
  const beside = [new Uint8Array(1)];
  for (const text of ['{"~":2}', '{"~":-1}', '{"~":1.5}', '[{"~":1},{"~":2}]'])
    assert.throws(() => decode(text, beside), SyntaxError, text);
  assert.throws(() => decode('{"~":1}'), SyntaxError);
  assert.deepStrictEqual(decode('{"~":0}', beside), undefined);
});

test("the iPhone shell's large array is the codec's", () => {
  const swift = readFileSync(new URL("../../ios/Shell/Values.swift", import.meta.url), "utf8");
  const large = swift.match(/^private let large = ([\d_]+)$/m)?.[1];
  assert.equal(Number(large?.replaceAll("_", "")), BESIDE);
});
