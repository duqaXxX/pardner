/**
 * The hybrid seal MLKEM768-P256 in HPKE and the derivation of a key's parts from one secret
 * (keys design 3 and 6), over Node's primitives. The bytes are fixed by `hybrid.json` and
 * `post-quantum.json`; what a vector cannot say is here.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { createHpke } from "../../src/platform-js/hpke.ts";
import type { Primitives } from "../../src/platform-js/primitives.ts";
import { nodePrimitives } from "../../src/platform-node/primitives.ts";
import { concat, toHex } from "../../src/protocol/bytes.ts";
import { labelBytes } from "../../src/protocol/labels.ts";
import { ON_ELECTRON_NODE } from "../support/electron-node.ts";

const p = nodePrimitives;
const hpke = createHpke(p);
const [info, aad, plain] = ["info", "aad", "plaintext"].map((t) => p.utf8Encode(t)) as [
  Uint8Array,
  Uint8Array,
  Uint8Array,
];

test("SHA3-256 is asked of Node only when it is called", () => {
  // Electron's Node has no SHA-3: the module loads there, and the other primitives work. Its run gives
  // `nodePrimitives` the addon's (`test/support/electron-sha3.ts`), so Node itself is asked here.
  assert.equal(p.mlkemPublic(new Uint8Array(64)).length, 1184);
  if (ON_ELECTRON_NODE) assert.throws(() => createHash("sha3-256"), /not supported/);
  assert.equal(p.sha3_256(plain).length, 32);
});

test("a seal to a derived key opens with that key, under a fresh enc each time", () => {
  const pair = hpke.deriveHybridKeyPair(p.random(32));
  assert.equal(pair.seed.length, 64);
  assert.equal(pair.sk.length, 32);
  assert.equal(pair.pk.length, 1249);
  const first = hpke.hybridSeal(pair.pk, info, aad, plain);
  const second = hpke.hybridSeal(pair.pk, info, aad, plain);
  assert.equal(first.enc.length, 1153);
  assert.equal(first.sealed.length, plain.length + 16);
  assert.notDeepEqual(first.enc.subarray(0, 1088), second.enc.subarray(0, 1088));
  assert.notDeepEqual(first.enc.subarray(1088), second.enc.subarray(1088));
  assert.deepEqual(hpke.hybridOpen(pair, first.enc, info, aad, first.sealed), plain);
  assert.deepEqual(hpke.hybridOpen(pair, second.enc, info, aad, second.sealed), plain);
  assert.throws(() => hpke.hybridOpen(pair, second.enc, info, aad, first.sealed));
});

test("a seal opens where neither private half is in memory, and both answers are erased", {}, () => {
  const { seed, sk, pk } = hpke.deriveHybridKeyPair(p.random(32));
  const { enc, sealed } = hpke.hybridSeal(pk, info, aad, plain);
  const asked: Uint8Array[] = [];
  const answered: Uint8Array[] = [];
  const answer = (given: Uint8Array, out: Uint8Array) => {
    asked.push(new Uint8Array(given));
    answered.push(out);
    return out;
  };
  const opened = hpke.hybridOpenWith(
    pk,
    (point) => answer(point, p.p256Agree(sk, point)),
    (ciphertext) => answer(ciphertext, p.mlkemDecapsulate(seed, ciphertext)),
    enc,
    info,
    aad,
    sealed,
  );
  assert.deepEqual(opened, plain);
  assert.deepEqual(
    asked.map(toHex).sort(),
    [enc.subarray(0, 1088), enc.subarray(1088)].map(toHex).sort(),
  );
  assert.equal(answered.length, 2);
  assert.ok(answered.every((a) => a.length === 32 && a.every((b) => b === 0)));
});

test("a seal or a recipient of the wrong form is refused before a private half is asked", () => {
  const pair = hpke.deriveHybridKeyPair(p.random(32));
  const enc = concat([new Uint8Array(1088), p.p256Make().pk]);
  const compressed = new Uint8Array(enc);
  compressed[1088] = 2;
  const never = () => assert.fail("a private half was asked");
  for (const [recipient, seal] of [
    [pair.pk, enc.subarray(0, 1152)],
    [pair.pk, concat([enc, new Uint8Array(1)])],
    [pair.pk, new Uint8Array(0)],
    [pair.pk, compressed],
    [pair.pk.subarray(0, 1248), enc],
    [pair.pk.subarray(1184), enc],
  ] as const) {
    assert.throws(
      () => hpke.hybridOpenWith(recipient, never, never, seal, info, aad, new Uint8Array(16)),
      /hybrid/,
    );
  }
});

test("each part of a derived key comes from its own label", () => {
  const secret = new Uint8Array(32).fill(9);
  const given = new Uint8Array(secret);
  const part = (name: "mlkem-seed" | "p256-seed" | "mldsa-seed", length: number) =>
    p.hkdfSha256(secret, labelBytes(name), length);
  const pair = hpke.deriveHybridKeyPair(secret);
  const p256 = hpke.deriveKeyPair(part("p256-seed", 32));
  assert.deepEqual(pair.seed, part("mlkem-seed", 64));
  assert.deepEqual(pair.sk, p256.sk);
  assert.deepEqual(pair.pk, concat([p.mlkemPublic(pair.seed), p256.pk]));
  assert.deepEqual(hpke.deriveSigningSeed(secret), part("mldsa-seed", 32));
  assert.notDeepEqual(hpke.deriveSigningSeed(secret), part("p256-seed", 32));
  assert.deepEqual(secret, given, "the secret is the caller's");
});

test("a secret that is not 32 bytes derives nothing", () => {
  // HKDF would take any length: the composition refuses it.
  for (const length of [0, 31, 33, 64]) {
    assert.throws(() => hpke.deriveHybridKeyPair(new Uint8Array(length)), /32 bytes/);
    assert.throws(() => hpke.deriveSigningSeed(new Uint8Array(length)), /32 bytes/);
  }
});

test("a seed or a scalar of the wrong form makes no key pair", () => {
  const sk = p.p256Make().sk;
  const unused: Primitives = { ...p, mlkemPublic: () => assert.fail("the seed reached Node") };
  for (const length of [0, 32, 63, 65])
    assert.throws(() => createHpke(unused).hybridKeyPairOf(new Uint8Array(length), sk), /64 bytes/);
  for (const scalar of [sk.subarray(0, 31), new Uint8Array(32), new Uint8Array(32).fill(255)])
    assert.throws(() => hpke.hybridKeyPairOf(new Uint8Array(64), scalar), /scalar/);
});
