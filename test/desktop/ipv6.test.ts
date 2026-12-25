/**
 * The IPv6 literal test of the relay's address (`src/relay-address.ts`), which has no `node:net`: the
 * same answers as Node's `isIPv6`, the form a dial takes, zone ids included.
 */
import assert from "node:assert/strict";
import { isIPv6 as nodeSays } from "node:net";
import { test } from "node:test";
import { isIPv6 } from "../../src/relay-address.ts";

const VECTORS = [
  "",
  ":",
  "::",
  ":::",
  "::1",
  "1::",
  "1:::2",
  "1::2::3",
  "2001:db8::8a2e:370:7334",
  "2001:DB8:0:0:8:800:200C:417A",
  "1:2:3:4:5:6:7:8",
  "1:2:3:4:5:6:7",
  "1:2:3:4:5:6:7:8:9",
  "1:2:3:4:5:6:7::",
  "::2:3:4:5:6:7:8",
  "1:2:3:4:5:6:7:8::",
  "1::2:3:4:5:6:7:8",
  "12345::",
  "g::",
  "::g",
  "1:",
  ":1",
  "1:2:3:4:5:6:1.2.3.4",
  "1:2:3:4:5:1.2.3.4",
  "1:2:3:4:5:6:7:1.2.3.4",
  "::1.2.3.4",
  "::ffff:192.168.0.1",
  "1::2:1.2.3.4",
  "::1.2.3.256",
  "::1.2.3",
  "::01.2.3.4",
  "1.2.3.4",
  "1.2.3.4::",
  "::1.2.3.4:5",
  "fe80::1%en0",
  "fe80::1%12",
  "fe80::1%en0.1",
  "fe80::1%a-b:c",
  "fe80::1%",
  "fe80::1%%",
  "fe80::1%en0%en1",
  "fe80::1%en 0",
  "fe80::1%é",
  "%en0",
  " ::1",
  "::1 ",
  "::1\n",
  "[::1]",
];

test("the vectors read as Node's isIPv6 reads them", () => {
  for (const vector of VECTORS)
    assert.equal(isIPv6(vector), nodeSays(vector), JSON.stringify(vector));
  assert.ok(VECTORS.some(isIPv6));
});

test("texts built from the pieces of an address read as Node reads them", () => {
  // A generator with a fixed seed, so a failure repeats.
  let seed = 7;
  const next = (n: number) => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % n;
  };
  const PIECES = ["", "0", "1", "ab", "FFFF", "12345", "g", "1.2.3.4", "255.0.0.1", "%en0", "%"];
  let yes = 0;
  for (let i = 0; i < 200_000; i++) {
    let text = PIECES[next(PIECES.length)] as string;
    for (let parts = next(11); parts > 0; parts--)
      text += `${next(5) === 0 ? "::" : ":"}${PIECES[next(next(4) === 0 ? PIECES.length : 5)]}`;
    const expected = nodeSays(text);
    if (expected) yes++;
    assert.equal(isIPv6(text), expected, JSON.stringify(text));
  }
  assert.ok(yes > 1000, `only ${yes} addresses`);
});
