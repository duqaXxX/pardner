/**
 * The entry of a device or a bot (entry design 3 to 5): the text, what is derived from it, the box, the code and the four frames.
 * The rules are those of the model of step 2, `entry ...` in its `model.test.mjs`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { concat, decode, Writer } from "../../src/protocol/bytes.ts";
import { type EntryRequest, openEntryBox, sealEntryBox } from "../../src/protocol/entry-box.ts";
import {
  decodeEntryText,
  type EntryText,
  encodeEntryText,
  entrySealingKey,
  entryTextHash,
  entryToken,
  entryTokenHash,
} from "../../src/protocol/entry-text.ts";
import { decodeFrame, type EntryFrame, encodeFrame } from "../../src/protocol/frames.ts";
import { labelBytes } from "../../src/protocol/labels.ts";
import { entryCodeText, readEntryCode } from "../../src/protocol/symbols.ts";
import { runVectors } from "../../src/protocol/vectors.ts";

const platform = createNodePlatform();
const fill = (byte: number, length = 32) => new Uint8Array(length).fill(byte);
const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const text: EntryText = {
  address: "mac-mini.tail1234.ts.net:4433",
  relay: fill(1),
  person: fill(2),
  secret: fill(3),
};
const first: EntryText = { ...text, person: undefined }; // the first device's names no person (design 9)

test("a text reads back as it was written, the first device's with no person, in base64url of about 170 characters", () => {
  for (const value of [text, first]) {
    const written = encodeEntryText(platform, value);
    assert.match(written, /^[A-Za-z0-9_-]+$/);
    assert.deepEqual(decodeEntryText(platform, written), {
      ok: true,
      value,
    });
    assert.deepEqual(decodeEntryText(platform, ` ${written}\n`).ok, true, "a paste's blanks");
  }
  const length = encodeEntryText(platform, text).length;
  assert.ok(length > 150 && length < 190, `${length}`);
});

test("a text's bytes: version, address, relay key's id, person, secret, and four bytes of the labelled SHA-256", () => {
  const body = concat([
    Uint8Array.of(1, text.address.length),
    ascii(text.address),
    fill(1),
    Uint8Array.of(1),
    fill(2),
    fill(3),
  ]);
  const hash = platform.sha256(concat([labelBytes("entry-text"), body]));
  const bytes = concat([body, hash.subarray(0, 4)]);
  assert.equal(encodeEntryText(platform, text), Buffer.from(bytes).toString("base64url"));
  assert.deepEqual(entryTextHash(platform, text), hash);
});

test("a cut or changed text is refused as damaged, and what is no text as no text", () => {
  for (const value of [text, first]) {
    const written = encodeEntryText(platform, value);
    for (let length = 2; length < written.length; length++)
      assert.deepEqual(
        decodeEntryText(platform, written.slice(0, length)),
        { ok: false, error: "damaged" },
        `cut at ${length}`,
      );
    for (let at = 0; at < written.length; at++) {
      const other = written[at] === "B" ? "C" : "B";
      const changed = written.slice(0, at) + other + written.slice(at + 1);
      assert.equal(decodeEntryText(platform, changed).ok, false, `changed at ${at}`);
    }
    assert.equal(decodeEntryText(platform, `${written}AA`).ok, false, "longer");
  }
  for (const no of [
    "",
    " ",
    "A",
    "hello",
    "https://example.com/x",
    "a b",
    "é".repeat(170),
    "A".repeat(1e6),
  ])
    assert.deepEqual(
      decodeEntryText(platform, no),
      { ok: false, error: "not-a-text" },
      no.slice(0, 20),
    );
});

test("a text of another version, or with a field outside its values, is no text", () => {
  const sealed = (version: number, address: string, flag: number) => {
    const body = concat([
      Uint8Array.of(version, address.length),
      ascii(address),
      fill(1),
      Uint8Array.of(flag),
      fill(3),
    ]);
    const hash = platform.sha256(concat([labelBytes("entry-text"), body]));
    return decodeEntryText(
      platform,
      concat([body, hash.subarray(0, 4)])
        .toBase64({ alphabet: "base64url" })
        .replace(/=+$/, ""),
    );
  };
  assert.equal(sealed(1, "a:1", 0).ok, true);
  for (const [what, read] of [
    ["version", sealed(2, "a:1", 0)],
    ["person's flag", sealed(1, "a:1", 2)],
    ["empty address", sealed(1, "", 0)],
    ["a blank in the address", sealed(1, "a b:1", 0)],
  ] as const)
    assert.deepEqual(read, { ok: false, error: "not-a-text" }, what);
});

test("an address of 1 to 255 printable characters travels; any other is a fault of the caller", () => {
  for (const address of ["a:1", `${"a".repeat(250)}:4433`, "[fe80::1%en0]:4433"]) {
    const written = encodeEntryText(platform, { ...text, address });
    const read = decodeEntryText(platform, written);
    assert.equal(read.ok && read.value.address, address);
  }
  for (const address of ["", "a".repeat(256), "a b:1", "é:1", "a:1\n"])
    assert.throws(() => encodeEntryText(platform, { ...text, address }), RangeError, address);
  assert.throws(() => encodeEntryText(platform, { ...text, secret: fill(3, 31) }), RangeError);
});

test("the token and the sealing key are derived from the secret, apart from it and from each other", () => {
  const token = entryToken(platform, text.secret);
  const key = entrySealingKey(platform, text.secret);
  assert.deepEqual(token, platform.hkdf(text.secret, labelBytes("entry-token"), 32));
  assert.deepEqual(key, platform.hkdf(text.secret, labelBytes("entry-seal"), 32));
  assert.notDeepEqual(token, text.secret);
  assert.notDeepEqual(key, text.secret);
  assert.notDeepEqual(token, key);
  assert.deepEqual(
    entryTokenHash(platform, token),
    platform.sha256(concat([labelBytes("entry-record"), token])),
  );
});

const keys = { kind: "app" as const, signing: fill(4, 1952), receiving: fill(5, 1249) };
const request: EntryRequest = {
  device: keys,
  proof: fill(5, 3309),
  name: "iPhone",
};
const publicPoint = platform.makeKeyPair("test.message", "p256-sign");
assert.ok(publicPoint.ok);
const key = entrySealingKey(platform, text.secret);
const hash = entryTextHash(platform, text);

test("the box opens under the text's key and hash alone, and both sides read one code from it", () => {
  const { box, code } = sealEntryBox(platform, key, hash, request);
  assert.deepEqual(openEntryBox(platform, key, hash, box), { ok: true, value: { request, code } });
  assert.equal(code.length, 13);
  assert.ok(code.every((value) => value < 32));
  assert.ok(box.length > 6_500 && box.length < 6_700, `${box.length}: design 4's 6,650`);
  const changed = box.slice();
  changed[100] = (changed[100] as number) ^ 1;
  for (const [what, opened] of [
    ["another key", openEntryBox(platform, fill(9), hash, box)],
    ["another text", openEntryBox(platform, key, fill(9), box)],
    ["a changed byte", openEntryBox(platform, key, hash, changed)],
    ["cut", openEntryBox(platform, key, hash, box.subarray(0, 27))],
    ["empty", openEntryBox(platform, key, hash, new Uint8Array(0))],
  ] as const)
    assert.equal(opened.ok, false, what);
});

test("each box has its own nonce, and the same content the same code", () => {
  const a = sealEntryBox(platform, key, hash, request);
  const b = sealEntryBox(platform, key, hash, request);
  assert.notDeepEqual(a.box, b.box);
  assert.deepEqual(a.code, b.code);
});

test("the code covers the text, the keys, the kind, the name and the proof", () => {
  const code = (change: Partial<EntryRequest>, textHash = hash) =>
    sealEntryBox(platform, key, textHash, { ...request, ...change }).code;
  const base = code({});
  for (const [what, other] of [
    ["text", code({}, fill(9))],
    ["keys", code({ device: { ...keys, signing: fill(6, 1952) } })],
    ["kind", code({ device: { ...keys, kind: "bot", message: publicPoint.value } })],
    ["name", code({ name: "iPad" })],
    ["proof", code({ proof: fill(6, 3309) })],
  ] as const)
    assert.notDeepEqual(other, base, `the code covers the ${what}`);
});

test("the code is the first 65 bits of SHA-256 over its label, the text's hash and the content's", () => {
  // The device as `writeDevice` writes it: its kind byte, then its keys.
  const content = new Writer()
    .label("entry-box")
    .u8(1)
    .raw(keys.signing)
    .raw(keys.receiving)
    .raw(request.proof)
    .var(ascii(request.name))
    .bytes();
  const digest = platform.sha256(
    concat([labelBytes("entry-code"), hash, platform.sha256(content)]),
  );
  const bits = [...digest].map((byte) => byte.toString(2).padStart(8, "0")).join("");
  const values = Array.from({ length: 13 }, (_, i) =>
    Number.parseInt(bits.slice(5 * i, 5 * i + 5), 2),
  );
  assert.deepEqual([...sealEntryBox(platform, key, hash, request).code], values);
});

test("a name that may not travel is neither sealed nor read", () => {
  const seal = (name: string) => sealEntryBox(platform, key, hash, { ...request, name });
  assert.equal(seal("é".repeat(32)).code.length, 13, "64 bytes");
  for (const name of ["", "é".repeat(33), "a\nb", " a", "a ", "a\u200bb", "\ud800"])
    assert.throws(() => seal(name), RangeError, JSON.stringify(name));
  // A box made by hand by who holds the key.
  const forged = (kind: number, name: Uint8Array, more = 0) => {
    const content = new Writer()
      .label("entry-box")
      .u8(kind)
      .raw(keys.signing)
      .raw(keys.receiving)
      .raw(request.proof)
      .var(name)
      .raw(new Uint8Array(more))
      .bytes();
    const nonce = fill(7, 12);
    return openEntryBox(
      platform,
      key,
      hash,
      concat([nonce, platform.aesGcmSeal(key, nonce, hash, content)]),
    );
  };
  assert.equal(forged(1, ascii("x")).ok, true);
  assert.equal(forged(3, ascii("x")).ok, false, "a kind that is none");
  assert.equal(forged(1, ascii("a\nb")).ok, false, "a control");
  assert.equal(forged(1, Uint8Array.of(0xff)).ok, false, "not UTF-8");
  assert.equal(forged(1, ascii("x"), 1).ok, false, "a byte left over");
});

const crosses = (frame: EntryFrame) => !frame.type.startsWith("invite");
const readBy = (frame: EntryFrame) =>
  frame.type === "invite-is" || frame.type === "knock-is" ? "device" : "relay";
const frames: readonly EntryFrame[] = [
  { type: "invite", hashed: fill(1) },
  { type: "invite-is", hashed: fill(1), box: fill(2, 3) },
  { type: "invite-is", hashed: fill(1), box: undefined },
  { type: "knock", token: fill(1), device: fill(2), box: fill(3, 2) },
  { type: "knock-is", state: "waiting" },
  { type: "knock-is", state: "added" },
  { type: "knock-is", state: "closed" },
];

test("the four frames are read back by their reader, the knock's before a proof alone and the invite's after it", () => {
  for (const frame of frames) {
    const before = crosses(frame);
    const bytes = encodeFrame(frame, !before);
    assert.deepEqual(decodeFrame(bytes, !before, readBy(frame)), { ok: true, value: frame });
    assert.equal(decodeFrame(bytes, before, readBy(frame)).ok, false, `${frame.type}, other time`);
    assert.throws(() => encodeFrame(frame, before), RangeError, frame.type);
  }
  assert.throws(
    () => encodeFrame({ type: "knock-is", state: "no" as "added" }, false),
    RangeError,
    "an answer that is none",
  );
});

test("the code is shown in groups of 4, 4 and 5, and read back as typed", () => {
  const code = Uint8Array.of(7, 20, 2, 22, 25, 28, 4, 29, 9, 27, 28, 13, 14);
  assert.equal(entryCodeText(code), "7M2P-SW4X-9VWDE");
  for (const typed of ["7M2P-SW4X-9VWDE", "7m2psw4x9vwde", " 7M2P SW4X 9VWDE "])
    assert.deepEqual(readEntryCode(typed), code, JSON.stringify(typed));
  assert.deepEqual(
    readEntryCode("oOiIlL0000000"),
    Uint8Array.of(0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0),
  );
  for (const no of [
    "",
    "7M2P-SW4X-9VWD",
    "7M2P-SW4X-9VWDEE",
    // What stands between symbols is what a recovery key takes: a hyphen or a space.
    "7M2P\tSW4X 9VWDE",
    "7M2P-SW4X-9VWDE\n",
    "U".repeat(13),
    "*".repeat(13),
    "7".repeat(1e5),
  ])
    assert.equal(readEntryCode(no), undefined, no.slice(0, 20));
});

test("the vectors of an entry, made apart from the package", () => {
  const file = JSON.parse(readFileSync(join(import.meta.dirname, "vectors", "entry.json"), "utf8"));
  assert.deepEqual(runVectors(platform, file), []);
});
