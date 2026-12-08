/** The door's ids: bytes to lowercase hex and back, a reference and its key, and the guards that read a value of any shape. */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  fromHex,
  isRecord,
  jsonInteger,
  jsonNumber,
  readBytesId,
  readHex,
  readRef,
  refKey,
  refOfKey,
  toHex,
} from "../../../desktop/pages/shared/reading/ids.ts";
import { filled, hexOf } from "./fixtures.ts";

test("bytes become lowercase hex, and hex becomes the same bytes", () => {
  const all = Uint8Array.from({ length: 256 }, (_, i) => i);
  const hex = toHex(all);
  assert.equal(hex.length, 512);
  assert.match(hex, /^[0-9a-f]+$/);
  assert.equal(hex.slice(0, 6), "000102");
  assert.equal(hex.slice(-4), "feff");
  assert.deepEqual(fromHex(hex), all);
  assert.equal(toHex(new Uint8Array()), "");
  assert.deepEqual(fromHex(""), new Uint8Array());
});

test("hex text reads in either case, as an even number of digits, and is written in lowercase", () => {
  assert.equal(readHex("0AfF"), "0aff");
  assert.equal(readHex(""), "");
  assert.equal(readHex("abc"), undefined, "a half byte");
  assert.equal(readHex("zz"), undefined);
  assert.equal(readHex("0x00"), undefined);
  assert.equal(readHex(12), undefined);
  assert.equal(readHex(undefined), undefined);
  assert.equal(readHex("aabb", 2), "aabb");
  assert.equal(readHex("aabb", 3), undefined, "a length that is not the one asked");
  assert.equal(readHex("０１"), undefined, "a full width digit is no digit");
});

test("an id is bytes of exactly its length, and nothing else", () => {
  assert.equal(readBytesId(filled(0xab, 32), 32), hexOf(0xab, 32));
  assert.equal(readBytesId(filled(1, 31), 32), undefined);
  assert.equal(readBytesId(filled(1, 33), 32), undefined);
  assert.equal(readBytesId(hexOf(1, 32), 32), undefined, "hex text is not bytes");
  assert.equal(readBytesId([1, 2], 2), undefined);
  assert.equal(readBytesId(null, 2), undefined);
  assert.equal(readBytesId(new Uint16Array(16), 32), undefined);
});

test("a reference is a device of 32 bytes and a name of 16, keyed as one hex text", () => {
  const ref = readRef({ device: filled(5, 32), name: filled(6, 16) });
  assert.deepEqual(ref, { device: hexOf(5, 32), name: hexOf(6, 16) });
  assert.equal(refKey(ref as NonNullable<typeof ref>), hexOf(5, 32) + hexOf(6, 16));
  assert.equal(readRef({ device: filled(5, 32) }), undefined, "no name");
  assert.equal(readRef({ device: filled(5, 32), name: filled(6, 15) }), undefined);
  assert.equal(readRef({ device: filled(5, 31), name: filled(6, 16) }), undefined);
  assert.equal(readRef("text"), undefined);
  assert.equal(readRef(null), undefined);
  assert.equal(readRef([]), undefined);
});

test("a key splits back at 64 digits, and only a key of 96 digits written as `refKey` writes it does", () => {
  const key = hexOf(0xab, 32) + hexOf(0xcd, 16);
  assert.deepEqual(refOfKey(key), { device: hexOf(0xab, 32), name: hexOf(0xcd, 16) });
  assert.equal(refOfKey(`${hexOf(5, 32)}ab`), undefined, "one byte is no name");
  assert.equal(refOfKey(hexOf(5, 32) + hexOf(6, 15)), undefined, "a name of 15 bytes");
  assert.equal(refOfKey(hexOf(5, 32) + hexOf(6, 17)), undefined, "a name of 17 bytes");
  assert.equal(refOfKey(hexOf(5, 33) + hexOf(6, 16)), undefined, "a device of 33 bytes");
  assert.equal(refOfKey(hexOf(5, 31) + hexOf(6, 16)), undefined, "a device of 31 bytes");
  assert.equal(refOfKey(hexOf(5, 32) + hexOf(6, 4096)), undefined, "a very long name");
  assert.equal(refOfKey(hexOf(5, 32)), undefined, "no name");
  assert.equal(refOfKey(key.toUpperCase()), undefined, "upper case is not the key's own form");
  assert.equal(refOfKey(`${key}0`), undefined, "a half byte");
  assert.equal(refOfKey(`${key.slice(0, -2)}zz`), undefined);
  assert.equal(refOfKey(""), undefined);
});

test("a JSON number is finite, and a whole one is below 1e15 and no boolean", () => {
  assert.equal(jsonNumber(1.5), 1.5);
  assert.equal(jsonNumber(Number.NaN), undefined);
  assert.equal(jsonNumber(Number.POSITIVE_INFINITY), undefined);
  assert.equal(jsonNumber(true), undefined);
  assert.equal(jsonNumber("1"), undefined);
  assert.equal(jsonNumber(null), undefined);
  assert.equal(jsonInteger(5), 5);
  assert.equal(jsonInteger(5.5), undefined);
  assert.equal(jsonInteger(1e15), undefined);
  assert.equal(jsonInteger(-1e15), undefined);
  assert.equal(jsonInteger(999_999_999_999_999), 999_999_999_999_999);
  assert.equal(jsonInteger(true), undefined);
});

test("a record is an object that is no list, no byte string and no null", () => {
  assert.equal(isRecord({}), true);
  assert.equal(isRecord([]), false);
  assert.equal(isRecord(null), false);
  assert.equal(isRecord(new Uint8Array()), false);
  assert.equal(isRecord("x"), false);
  assert.equal(isRecord(undefined), false);
});
