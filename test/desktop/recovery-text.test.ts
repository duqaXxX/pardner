/**
 * The recovery secret's text form (device pairing design 3.8), ported from `RecoveryTextTests`
 * (`app/Tests/VectorTests/`): the secret as a big-endian number in 52 Crockford base32 digits, then
 * the number mod 37 as the check symbol, shown in groups of four. The vectors were computed apart,
 * with Python's integers, as the Swift tests' were. `RecoveryEntry` (a key at a time into a wiped
 * `SecretBuffer`) is Swift's alone: the page's field filters what is typed, and `readRecoveryKey`
 * takes the whole text.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  formatRecoveryKey,
  RECOVERY_SYMBOLS,
  readRecoveryKey,
  readRecoverySymbols,
  recoverySymbols,
  symbolValue,
} from "../../desktop/recovery-text.ts";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const secret = (h: string) => new Uint8Array(Buffer.from(h, "hex"));

const vectors: { hex: string; text: string }[] = [
  { hex: "00".repeat(32), text: "0".repeat(53) },
  { hex: "ff".repeat(32), text: `1${"Z".repeat(51)}F` },
  {
    hex: "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
    text: "0001081G81860W40J2GB1G6GW3RG2491650N2RBHG68T3CE1T7GZ2",
  },
  {
    hex: "0123456789abcdef".repeat(4),
    text: "00938NKRKAYDXW0J6HB7H6NWVVR14D2PF2DBSQQG28T5CY4TQKFFH",
  },
  { hex: `80${"00".repeat(30)}01`, text: `1${"0".repeat(50)}19` },
];
const [, , third, fourth] = vectors;
const good = fourth?.text ?? "";

/** What reading `text` answers: the secret as hex, or the error. */
const read = (text: string) => {
  const answer = readRecoveryKey(text);
  return answer.ok ? hex(answer.secret) : answer.error;
};

test("each vector is shown in 13 groups of four and a last symbol, 66 characters", () => {
  for (const v of vectors) {
    const shown = formatRecoveryKey(secret(v.hex));
    assert.equal(shown.replaceAll("-", ""), v.text);
    assert.deepEqual(
      shown.split("-").map((group) => group.length),
      [...Array(13).fill(4), 1],
    );
    assert.equal(shown.length, 66);
  }
});

test("each vector reads back, as typed and as shown", () => {
  for (const v of vectors) {
    assert.equal(read(v.text), v.hex);
    assert.equal(read(formatRecoveryKey(secret(v.hex))), v.hex, "the shown form reads back");
  }
});

test("entry ignores case, hyphens and spaces, and reads I and L as 1 and O as 0", () => {
  const text = third?.text ?? "";
  assert.equal(read(text.toLowerCase()), third?.hex);
  assert.equal(read(` ${text.slice(0, 10)} - ${text.slice(10)}`), third?.hex);
  // The vector holds 0s and 1s at its start.
  for (const start of ["OOOIO8", "OOOLO8", "ooolo8", "oooio8"])
    assert.equal(read(start + text.slice(6)), third?.hex, start);
  assert.equal(read(text.replaceAll("-", "").split("").join("-")), third?.hex);
});

test("every wrong character at every place is caught", () => {
  const alphabet = [..."0123456789ABCDEFGHJKMNPQRSTVWXYZ"];
  let tried = 0;
  for (let i = 0; i < 52; i++)
    for (const c of alphabet) {
      if (c === good[i]) continue;
      const changed = good.slice(0, i) + c + good.slice(i + 1);
      const answer = readRecoveryKey(changed);
      assert.equal(answer.ok, false, `position ${i} as ${c}`);
      tried++;
    }
  assert.equal(tried, 52 * 31);
});

test("every adjacent swap is caught, as a wrong check or a first digit out of range", () => {
  for (const v of vectors)
    for (let i = 0; i < 51; i++) {
      if (v.text[i] === v.text[i + 1]) continue;
      const chars = [...v.text];
      [chars[i], chars[i + 1]] = [chars[i + 1] as string, chars[i] as string];
      const answer = readRecoveryKey(chars.join(""));
      assert.equal(answer.ok, false, `swap at ${i} of ${v.text}`);
      assert.ok(
        !answer.ok && ["wrong-check", "out-of-range"].includes(answer.error),
        `swap at ${i} of ${v.text}: ${JSON.stringify(answer)}`,
      );
    }
});

test("the refusals each have their own word", () => {
  assert.equal(read(good.slice(0, -1)), "wrong-length", "a short text");
  assert.equal(read(good.slice(1)), "wrong-length", "a text without its first digit");
  assert.equal(read(`${good}0`), "wrong-length", "a long text");
  assert.equal(read(""), "wrong-length", "nothing");
  assert.equal(read(" - "), "wrong-length", "only separators");
  assert.equal(read(`${good.slice(0, -1)}G`), "wrong-check", "a wrong check symbol");
  // The first digit is 0 or 1: 2 or more is a value of 2^256 or more, even with its own check.
  assert.equal(read(`2${good.slice(1, -1)}0`), "out-of-range", "a first digit past 1");
  assert.equal(read(`G${good.slice(1)}`), "out-of-range", "a first digit past 1 (G)");
  assert.equal(read(`1${"Z".repeat(51)}Z`), "wrong-check", "2^256 - 1 with a wrong check");
  // Range comes before check: the first digit is read first.
  assert.equal(read(`Z${good.slice(1, -1)}0`), "out-of-range");
});

test("a character that is no symbol is refused, and U is the check symbol alone", () => {
  for (const bad of ["!", "\t", "\n", "é", "\u{1F600}", "٠", " ", "- "]) {
    assert.equal(
      read(good.slice(0, 20) + bad + good.slice(21)),
      "bad-character",
      JSON.stringify(bad),
    );
  }
  // A U is a check symbol: refused anywhere but the last place.
  assert.equal(read(`U${good.slice(1)}`), "bad-character");
  assert.equal(read(`${good.slice(0, 51)}U${good.slice(52)}`), "bad-character");
  // The symbols * ~ $ = are check symbols too.
  for (const symbol of "*~$=")
    assert.equal(read(`${symbol}${good.slice(1)}`), "bad-character", symbol);
  // A refusal returns no part of the secret.
  assert.deepEqual(readRecoveryKey("!"), { ok: false, error: "bad-character" });
});

test("a text of any size is judged, and an enormous one is refused as long", () => {
  assert.equal(read("-".repeat(1_000_000)), "wrong-length");
  assert.equal(read(`${good}${"0".repeat(1_000_000)}`), "wrong-length");
  assert.equal(read(`${" ".repeat(1_000_000)}${good}`), hex(secret(fourth?.hex ?? "")));
});

test("the check symbol runs 0 to 36: each of 32 to 36 is shown and read back", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 256 && seen.size < 5; i++) {
    const s = secret(i.toString(16).padStart(2, "0") + "00".repeat(31));
    const text = formatRecoveryKey(s).replaceAll("-", "");
    const check = text.at(-1) as string;
    if ("*~$=U".includes(check)) {
      seen.add(check);
      assert.equal(read(text), hex(s), check);
      // The lower case of U is the same symbol.
      assert.equal(read(text.toLowerCase()), hex(s), check);
    }
  }
  assert.equal(seen.size, 5, "every symbol from 32 to 36 was met and read back");
});

test("a secret that is not 32 bytes is no secret to show", () => {
  for (const size of [0, 1, 31, 33, 64])
    assert.throws(() => formatRecoveryKey(new Uint8Array(size)), RangeError, String(size));
});

test("a secret is read into a fresh array each time, and showing one changes nothing of it", () => {
  const input = secret(fourth?.hex ?? "");
  const before = hex(input);
  formatRecoveryKey(input);
  assert.equal(hex(input), before);
  const first = readRecoveryKey(good);
  const second = readRecoveryKey(good);
  assert.ok(first.ok && second.ok);
  if (first.ok && second.ok) {
    assert.notEqual(first.secret, second.secret);
    first.secret.fill(0);
    assert.equal(hex(second.secret), before);
    assert.equal(first.secret.length, 32);
  }
});

/** The values a person's typing of `text` leaves, separators dropped. */
const values = (text: string) =>
  new Uint8Array([...text.replaceAll("-", "")].map((char) => symbolValue(char)));

test("the 53 symbol values of a secret are those its text shows, in an array of their own", () => {
  for (const v of vectors) {
    const input = secret(v.hex);
    const symbols = recoverySymbols(input);
    assert.ok(symbols instanceof Uint8Array);
    assert.equal(symbols.length, 53);
    assert.equal(Array.from(symbols, (value) => RECOVERY_SYMBOLS.charAt(value)).join(""), v.text);
    assert.equal(hex(input), v.hex, "the secret is not touched");
    assert.notEqual(recoverySymbols(input), symbols);
  }
  for (const size of [0, 31, 33])
    assert.throws(() => recoverySymbols(new Uint8Array(size)), RangeError, String(size));
});

/** What reading the values answers: the secret as hex, or the error. */
const readValues = (symbols: Uint8Array) => {
  const answer = readRecoverySymbols(symbols);
  return answer.ok ? hex(answer.secret) : answer.error;
};

test("typed symbol values read back to the secret, and are left as they were", () => {
  for (const v of vectors) {
    const typed = values(v.text);
    assert.equal(readValues(typed), v.hex);
    assert.deepEqual(typed, values(v.text));
  }
});

test("the values refuse all that a text refuses", () => {
  assert.equal(readValues(values(good.slice(0, -1))), "wrong-length", "52 values");
  assert.equal(readValues(values(`${good}0`)), "wrong-length", "54 values");
  assert.equal(readValues(new Uint8Array(0)), "wrong-length", "nothing typed");
  assert.equal(readValues(values(`${good.slice(0, -1)}G`)), "wrong-check");
  assert.equal(readValues(values(`2${good.slice(1, -1)}0`)), "out-of-range");
  for (const symbol of "*~$=U") {
    assert.equal(readValues(values(`${symbol}${good.slice(1)}`)), "bad-character", symbol);
    assert.equal(
      readValues(values(`${good.slice(0, 51)}${symbol}${good.slice(52)}`)),
      "bad-character",
      symbol,
    );
  }
});

test("values and text give the same answer for every one wrong symbol at every place", () => {
  for (let i = 0; i < 53; i++)
    for (let value = 0; value < 37; value++) {
      const changed = good.slice(0, i) + RECOVERY_SYMBOLS.charAt(value) + good.slice(i + 1);
      assert.equal(readValues(values(changed)), read(changed), `place ${i}, value ${value}`);
    }
});

test("a typed character has Crockford's value, and anything else has none", () => {
  assert.deepEqual([..."0Oo1IiLlZz*~$=Uu"].map(symbolValue), [
    ...[0, 0, 0],
    ...[1, 1, 1, 1, 1],
    ...[31, 31],
    ...[32, 33, 34, 35, 36, 36],
  ]);
  for (const bad of ["!", " ", "-", "é", "ſ", "ı", "٠"]) assert.equal(symbolValue(bad), -1, bad);
});
