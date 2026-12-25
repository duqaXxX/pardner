/**
 * The pure UTF-8 of shared code that has no `TextEncoder` (`app/utf8.ts`), checked against Node's
 * own on the same inputs.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { utf8Decode, utf8Encode } from "../../app/utf8.ts";
import { utf8Length } from "../../src/protocol/bytes.ts";

const TEXTS = [
  "",
  "a",
  "~ %41 %",
  "\u007f\u0080\u07ff\u0800\uffff",
  "\u{10000}\u{1F600}\u{10ffff}",
  "\ud800",
  "\udfff",
  "a\ud800b\udc00",
  "\udc00\ud800",
  "\ud800\ud800\udc00",
  "\ufeffbom",
  "\u0000\n",
  "é€".repeat(10_000),
];

const node = (text: string) => new TextEncoder().encode(text);

test("the length and the bytes are TextEncoder's, a lone surrogate as U+FFFD", () => {
  for (const text of TEXTS) {
    const expected = node(text);
    const what = JSON.stringify(text.slice(0, 20));
    assert.equal(utf8Length(text), expected.length, what);
    assert.deepStrictEqual(utf8Encode(text), expected, what);
  }
});

test("decoding reads what was encoded and keeps a byte order mark", () => {
  for (const text of TEXTS)
    assert.equal(
      utf8Decode(node(text)),
      new TextDecoder("utf-8", { ignoreBOM: true }).decode(node(text)),
    );
});

test("bytes that are not UTF-8 are undefined: overlong, surrogate, cut short, stray", () => {
  for (const bytes of [
    [0xc0, 0x80],
    [0xe0, 0x80, 0x80],
    [0xed, 0xa0, 0x80],
    [0xf4, 0x90, 0x80, 0x80],
    [0xe2, 0x82],
    [0x80],
    [0xff],
  ])
    assert.equal(utf8Decode(new Uint8Array(bytes)), undefined, bytes.join(" "));
});

test("a view into a longer buffer is read at its own bytes", () => {
  assert.equal(utf8Decode(new Uint8Array([0xff, 0x61, 0xff]).subarray(1, 2)), "a");
});
