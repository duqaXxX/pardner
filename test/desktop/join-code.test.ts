/**
 * The text of the QR code the Mac shows for a new iPhone (`app/join-code.ts`, iPhone app design M8):
 * what it writes reads back, and a code that is not exactly that, a hostile one included, reads as
 * nothing. The reader of the values is the link's own (`app/link/relay-address.ts`), which the test
 * gives it over Node's cryptography.
 */
import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import { test } from "node:test";
import { MAX_JOIN_CODE, REQUESTS } from "../../app/host-interface.ts";
import { type ReadValues, readJoinCode, writeJoinCode } from "../../app/join-code.ts";
import { readJoinValues } from "../../app/link/relay-address.ts";
import { nodePrimitives } from "../../src/platform-node/primitives.ts";
import { relayAddress } from "../../src/relay-address.ts";

const values: ReadValues = (read) => readJoinValues(nodePrimitives, read);
const point = createECDH("prime256v1").generateKeys("hex", "uncompressed");
const VALUES = { address: "relay.example.net:7443", relayKey: point, person: "9f".repeat(32) };

const read = (text: string) => readJoinCode(text, values);
/** A code with `change` made to the written one's parsed value. */
const changed = (change: Record<string, unknown>) =>
  JSON.stringify({ ...JSON.parse(writeJoinCode(VALUES)), ...change });

test("what is written reads back, and holds a version and the three values alone", () => {
  const code = writeJoinCode(VALUES);
  assert.deepEqual(JSON.parse(code), { v: 1, ...VALUES });
  assert.deepEqual(read(code), VALUES);
});

test("a field of the values beside the three is not written", () => {
  const code = writeJoinCode({ ...VALUES, name: "Desk" } as typeof VALUES);
  assert.deepEqual(Object.keys(JSON.parse(code)), ["v", "address", "relayKey", "person"]);
});

test("the values the link gives for another device read back, an IPv6 relay included", () => {
  // As `devices:handoff` writes them: `relayAddress` for the address, lowercase hex for the two ids.
  for (const host of ["relay.example.net", "192.0.2.7", "fd7a:115c::1", "fe80::1%en0"]) {
    const values = { ...VALUES, address: relayAddress({ host, port: 8443 }) };
    assert.deepEqual(read(writeJoinCode(values)), values, host);
  }
});

test("a text that is not the code reads as nothing", () => {
  for (const text of [
    "",
    " ",
    "relay.example.net:7443",
    "https://example.com/",
    "{",
    "null",
    "1",
    '"text"',
    "[]",
    "{}",
    JSON.stringify([1, VALUES.address, VALUES.relayKey, VALUES.person]),
    `${writeJoinCode(VALUES)}x`,
  ])
    assert.equal(read(text), undefined, text);
});

test("another version, or none, is refused", () => {
  for (const v of [0, 2, -1, 1.5, "1", null, true, [1], undefined])
    assert.equal(read(changed({ v })), undefined, String(v));
});

test("a field too many, one missing and one that is no string are refused", () => {
  assert.equal(read(changed({ name: "Desk" })), undefined);
  assert.equal(read(changed({ extra: null })), undefined);
  // An own `__proto__` key is one more field, not the object's prototype.
  assert.equal(read(`{"__proto__":{},${writeJoinCode(VALUES).slice(1)}`), undefined);
  for (const field of ["address", "relayKey", "person"]) {
    assert.equal(read(changed({ [field]: undefined })), undefined, `no ${field}`);
    for (const value of [1, null, ["a"], { a: 1 }, ""])
      assert.equal(read(changed({ [field]: value })), undefined, `${field}: ${String(value)}`);
  }
});

test("each value is judged by the rules of the typed fields", () => {
  for (const [field, value] of [
    ["address", "relay.example.net"],
    ["address", "https://relay.example.net:7443"],
    ["address", "relay.example.net:7443/path"],
    ["address", "relay.example.net:0"],
    ["address", "relay.example.net:65536"],
    ["address", "[not-ipv6]:7443"],
    ["address", "-relay:7443"],
    ["relayKey", point.slice(2)],
    ["relayKey", `${point}00`],
    ["relayKey", `05${point.slice(2)}`],
    // 65 bytes with the right first one, and no point of the curve.
    ["relayKey", `04${"ab".repeat(64)}`],
    ["person", "9f".repeat(31)],
    ["person", "9f".repeat(33)],
    ["person", "zz".repeat(32)],
  ] as const)
    assert.equal(read(changed({ [field]: value })), undefined, `${field}: ${value}`);
});

test("a control character, a blank and a character outside ASCII are refused in every value", () => {
  // The typed fields drop the blanks around a value, which would let a line break through them.
  const marks = [
    "\n",
    "\r",
    "\t",
    "\0",
    "\u001b",
    "\u007f",
    "\u0085",
    "\u00a0",
    "\u202e",
    "\ufeff",
    "\u2028",
    " ",
    "é",
  ];
  for (const field of ["address", "relayKey", "person"] as const)
    for (const mark of marks)
      for (const value of [`${mark}${VALUES[field]}`, `${VALUES[field]}${mark}`]) {
        const point = (mark.codePointAt(0) as number).toString(16);
        assert.equal(read(changed({ [field]: value })), undefined, `${field} with U+${point}`);
      }
});

test("a value the join form could not send is refused", () => {
  // A host of labels has no length rule of its own: the contract's bound of the field is the limit.
  const host = (length: number) => `${"a".repeat(length - 5)}:7443`;
  assert.ok(read(changed({ address: host(255) })));
  assert.equal(read(changed({ address: host(256) })), undefined);
});

test("a text past the bound is refused before it is read", () => {
  const code = writeJoinCode(VALUES);
  const padded = (length: number) => code + " ".repeat(length - code.length);
  assert.ok(read(padded(MAX_JOIN_CODE)), "blanks after the object are JSON's");
  assert.equal(read(padded(MAX_JOIN_CODE + 1)), undefined);
  assert.equal(read(`[${"[".repeat(1_000_000)}`), undefined);
});

test("the request that draws the code takes the longest text and no longer one", () => {
  const takes = (text: unknown) => REQUESTS["devices:qr"].arg.is({ text });
  assert.ok(takes(writeJoinCode(VALUES)));
  assert.ok(takes("x".repeat(MAX_JOIN_CODE)));
  assert.ok(!takes("x".repeat(MAX_JOIN_CODE + 1)));
  assert.ok(!takes(""));
  assert.ok(!takes(1));
  assert.ok(!REQUESTS["devices:qr"].arg.is({ text: "x", more: 1 }));
});

test("the longest values the contract lets the link hand over fit the code", () => {
  const address = `${"a".repeat(250)}:7443`;
  assert.ok(writeJoinCode({ ...VALUES, address }).length <= MAX_JOIN_CODE);
});
