/**
 * The primitives Node gives the composition (`src/platform-js/`), and what the composition asks of
 * them: a phone gives the same interface from CryptoKit, so what it relies on is pinned here.
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createHpke } from "../../src/platform-js/hpke.ts";
import { type KeyFiles, RenamedOnly, type StoredKey } from "../../src/platform-js/key-files.ts";
import { createPlatform } from "../../src/platform-js/platform.ts";
import type { Primitives } from "../../src/platform-js/primitives.ts";
import { nodePrimitives } from "../../src/platform-node/primitives.ts";
import { toHex } from "../../src/protocol/bytes.ts";
import { head } from "../../src/protocol/items.ts";
import { sealMessage } from "../../src/protocol/messages.ts";

const hex = (s: string) => new Uint8Array(Buffer.from(s, "hex"));
const utf8 = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "protocol", "vectors", "utf8.json"), "utf8"),
) as { cases: { name: string; op: "decode" | "encode"; bytes: string; units?: number[] }[] };

for (const c of utf8.cases) {
  test(`utf8.json: ${c.name}`, () => {
    const text = c.units && String.fromCharCode(...c.units);
    if (c.op === "encode") {
      assert.equal(toHex(nodePrimitives.utf8Encode(text as string)), c.bytes);
      return;
    }
    assert.equal(nodePrimitives.utf8Decode(hex(c.bytes)), text);
    assert.deepEqual(
      createPlatform(nodePrimitives).utf8Decode(hex(c.bytes)),
      text === undefined ? { ok: false, error: "bad-input" } : { ok: true, value: text },
    );
  });
}

const ORDER = "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551";
const plus = (delta: number) =>
  (BigInt(`0x${ORDER}`) + BigInt(delta)).toString(16).padStart(64, "0");

test("a public point is derived from a scalar of 32 bytes from 1 to n-1 and from no other", () => {
  for (const scalar of [`${"00".repeat(31)}01`, plus(-1)]) {
    const point = nodePrimitives.p256PublicPoint(hex(scalar));
    assert.equal(point?.length, 65, scalar);
    assert.equal(point?.[0], 4, scalar);
  }
  for (const scalar of ["00".repeat(32), plus(0), plus(1), "ff".repeat(32)]) {
    assert.equal(nodePrimitives.p256PublicPoint(hex(scalar)), undefined, scalar);
  }
  // Node reads a shorter or a longer number too; a phone's key is 32 bytes.
  for (const length of [0, 1, 31, 33]) {
    assert.equal(nodePrimitives.p256PublicPoint(new Uint8Array(length).fill(1)), undefined);
  }
});

test("every byte array a primitive gives is a plain Uint8Array", () => {
  const pair = nodePrimitives.p256Make();
  const other = nodePrimitives.p256Make();
  const key = nodePrimitives.random(32);
  const nonce = nodePrimitives.random(12);
  const sealed = nodePrimitives.aesGcmSeal(key, nonce, key, nonce);
  const given = {
    sha256: nodePrimitives.sha256(key),
    hmacSha256: nodePrimitives.hmacSha256(key, nonce),
    hkdfSha256: nodePrimitives.hkdfSha256(key, nonce, 8),
    random: key,
    sk: pair.sk,
    pk: pair.pk,
    point: nodePrimitives.p256PublicPoint(pair.sk) as Uint8Array,
    agreed: nodePrimitives.p256Agree(pair.sk, other.pk),
    signature: nodePrimitives.p256Sign(pair, nonce),
    sealed,
    opened: nodePrimitives.aesGcmOpen(key, nonce, key, sealed),
    encoded: nodePrimitives.utf8Encode("a"),
  };
  for (const [name, bytes] of Object.entries(given)) {
    assert.equal(Object.getPrototypeOf(bytes), Uint8Array.prototype, name);
  }
  assert.equal(pair.sk.length, 32);
  assert.deepEqual(given.point, pair.pk);
  assert.deepEqual(given.agreed, nodePrimitives.p256Agree(other.sk, pair.pk));
  assert.equal(nodePrimitives.p256Verify(pair.pk, nonce, given.signature), true);
  assert.equal(nodePrimitives.p256OnCurve(pair.pk), true);
});

/** Gives primitives their arguments inside longer arrays, and keeps each to see what was written. */
function views() {
  const given: { view: Uint8Array; whole: Uint8Array }[] = [];
  const view = (bytes: Uint8Array) => {
    const whole = new Uint8Array(bytes.length + 14).fill(0xa5);
    whole.set(bytes, 7);
    const out = whole.subarray(7, 7 + bytes.length);
    given.push({ view: out, whole: whole.slice() });
    return out;
  };
  return { view, given };
}

test("a primitive reads a view at its offset, writes to no argument and returns memory of its own", () => {
  const p = nodePrimitives;
  const { view, given } = views();
  const [key, nonce, aad, data] = [p.random(32), p.random(12), p.random(5), p.random(40)];
  const pair = p.p256Make();
  const other = p.p256Make();
  const text = p.utf8Encode("a \u00e9 \u20ac");

  const out = [
    p.sha256(view(data)),
    p.hmacSha256(view(key), view(data)),
    p.hkdfSha256(view(key), view(data), 42),
    p.p256PublicPoint(view(pair.sk)) as Uint8Array,
    p.p256Agree(view(pair.sk), view(other.pk)),
    p.aesGcmSeal(view(key), view(nonce), view(aad), view(data)),
  ];
  assert.deepEqual(out, [
    p.sha256(data),
    p.hmacSha256(key, data),
    p.hkdfSha256(key, data, 42),
    pair.pk,
    p.p256Agree(pair.sk, other.pk),
    p.aesGcmSeal(key, nonce, aad, data),
  ]);
  const sealed = out[5] as Uint8Array;
  const opened = p.aesGcmOpen(view(key), view(nonce), view(aad), view(sealed));
  assert.deepEqual(opened, data);
  assert.equal(p.p256OnCurve(view(pair.pk)), true);
  const signature = p.p256Sign({ sk: view(pair.sk), pk: view(pair.pk) }, view(data));
  assert.equal(p.p256Verify(view(pair.pk), view(data), view(signature)), true);
  assert.equal(p.utf8Decode(view(text)), "a \u00e9 \u20ac");

  for (const { view: argument, whole } of given) {
    assert.deepEqual(new Uint8Array(argument.buffer), whole, "an argument was written to");
    for (const bytes of [...out, opened, signature]) {
      assert.notEqual(bytes.buffer, argument.buffer);
    }
  }
});

test("a primitive takes an empty array wherever bytes of any length go", () => {
  const p = nodePrimitives;
  const none = () => views().view(new Uint8Array(0));
  const key = p.random(32);
  const nonce = p.random(12);
  const pair = p.p256Make();

  assert.equal(
    toHex(p.sha256(none())),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  );
  assert.deepEqual(toHex(p.hmacSha256(key, none())), createHmac("sha256", key).digest("hex"));
  // RFC 5869, test case 3: no salt and no info.
  assert.equal(
    toHex(p.hkdfSha256(new Uint8Array(22).fill(0x0b), none(), 42)),
    "8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d9d201395faa4b61a96c8",
  );
  assert.equal(p.hkdfSha256(none(), none(), 32).length, 32);
  assert.equal(p.random(0).length, 0);
  assert.equal(p.random(33).length, 33);

  assert.equal(p.p256PublicPoint(none()), undefined);
  assert.throws(() => p.p256Agree(pair.sk, none()));
  assert.equal(p.p256OnCurve(none()), false);
  const signature = p.p256Sign(pair, none());
  assert.equal(p.p256Verify(pair.pk, none(), signature), true);

  const sealed = p.aesGcmSeal(key, nonce, none(), none());
  assert.equal(sealed.length, 16);
  assert.deepEqual(p.aesGcmOpen(key, nonce, none(), sealed), new Uint8Array(0));
  assert.throws(() => p.aesGcmOpen(key, nonce, none(), none()));

  assert.deepEqual(p.utf8Encode(""), new Uint8Array(0));
  assert.equal(p.utf8Decode(none()), "");
});

test("a post-quantum primitive reads views, writes to no argument and returns memory of its own", () => {
  const p = nodePrimitives;
  const { view, given } = views();
  const [seed, signingSeed, message] = [p.random(64), p.random(32), p.random(40)];
  const publicKey = p.mlkemPublic(view(seed));
  const verifying = p.mldsaPublic(view(signingSeed));
  const { shared, ciphertext } = p.mlkemEncapsulate(view(publicKey));
  const opened = p.mlkemDecapsulate(view(seed), view(ciphertext));
  const signature = p.mldsaSign(view(signingSeed), view(message));
  assert.equal(p.mldsaVerify(view(verifying), view(message), view(signature)), true);
  assert.deepEqual(opened, shared);
  assert.deepEqual(publicKey, p.mlkemPublic(seed));
  assert.deepEqual(verifying, p.mldsaPublic(signingSeed));

  const out = { publicKey, verifying, shared, ciphertext, opened, signature };
  const sizes = {
    publicKey: 1184,
    verifying: 1952,
    shared: 32,
    ciphertext: 1088,
    opened: 32,
    signature: 3309,
  };
  for (const [name, bytes] of Object.entries(out)) {
    assert.equal(Object.getPrototypeOf(bytes), Uint8Array.prototype, name);
    assert.equal(bytes.length, sizes[name as keyof typeof sizes], name);
    assert.equal(bytes.buffer.byteLength, bytes.length, `${name} shares its memory`);
  }
  for (const { view: argument, whole } of given)
    assert.deepEqual(new Uint8Array(argument.buffer), whole, "an argument was written to");
});

test("SHA3-256 reads a view and takes an empty array", {}, () => {
  const p = nodePrimitives;
  const { view } = views();
  const data = p.random(40);
  const out = p.sha3_256(view(data));
  assert.deepEqual(out, p.sha3_256(data));
  assert.equal(out.buffer.byteLength, 32);
  assert.equal(
    toHex(p.sha3_256(view(new Uint8Array(0)))),
    "a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a",
  );
});

test("a post-quantum primitive refuses an input of another size", () => {
  const p = nodePrimitives;
  const seed = p.random(64);
  const signingSeed = p.random(32);
  for (const length of [0, 63, 65]) {
    assert.throws(() => p.mlkemPublic(new Uint8Array(length)));
    assert.throws(() => p.mlkemDecapsulate(new Uint8Array(length), new Uint8Array(1088)));
  }
  for (const length of [0, 31, 33]) {
    assert.throws(() => p.mldsaPublic(new Uint8Array(length)));
    assert.throws(() => p.mldsaSign(new Uint8Array(length), seed));
  }
  for (const length of [0, 1183, 1185])
    assert.throws(() => p.mlkemEncapsulate(new Uint8Array(length)));
  for (const length of [0, 1087, 1089])
    assert.throws(() => p.mlkemDecapsulate(seed, new Uint8Array(length)));
  // an empty message is signed as any other; a signature of another length never verifies
  const verifying = p.mldsaPublic(signingSeed);
  const signature = p.mldsaSign(signingSeed, new Uint8Array(0));
  assert.equal(p.mldsaVerify(verifying, new Uint8Array(0), signature), true);
  assert.equal(p.mldsaVerify(verifying, new Uint8Array(0), signature.subarray(0, 3308)), false);
});

/** The Node primitives with the first `refused` candidate scalars refused, and the ones asked. */
function refusing(refused: number) {
  const asked: Uint8Array[] = [];
  const primitives: Primitives = {
    ...nodePrimitives,
    p256PublicPoint(scalar) {
      asked.push(scalar);
      return asked.length > refused ? nodePrimitives.p256PublicPoint(scalar) : undefined;
    },
  };
  return { primitives, asked };
}

test("DeriveKeyPair takes the next candidate when the scalar is refused, and erases the refused", () => {
  const ikm = new Uint8Array(32).fill(3);
  const first = createHpke(nodePrimitives).deriveKeyPair(ikm);
  const { primitives, asked } = refusing(1);
  const second = createHpke(primitives).deriveKeyPair(ikm);
  assert.equal(asked.length, 2);
  assert.notDeepEqual(second.sk, first.sk);
  assert.ok(asked[0]?.every((b) => b === 0));
  assert.equal(asked[1], second.sk);
});

test("DeriveKeyPair gives up after 256 refused candidates", () => {
  const { primitives, asked } = refusing(256);
  assert.throws(
    () => createHpke(primitives).deriveKeyPair(new Uint8Array(32)),
    /DeriveKeyPairError/,
  );
  assert.equal(asked.length, 256);
  assert.ok(asked.every((scalar) => scalar.every((b) => b === 0)));
});

test("a fault of the derive primitive is thrown, not read as a refused scalar, and the candidate erased", () => {
  const fault = new Error("the machine failed");
  let candidate: Uint8Array | undefined;
  const hpke = createHpke({
    ...nodePrimitives,
    p256PublicPoint(scalar) {
      candidate = scalar;
      throw fault;
    },
  });
  assert.throws(
    () => hpke.deriveKeyPair(new Uint8Array(32)),
    (error) => error === fault,
  );
  assert.ok(candidate?.every((b) => b === 0));
});

/** A key file kept in memory; `after` runs once a write is in place. */
function memoryFile(after: () => void = () => {}) {
  let kept: Record<string, StoredKey> = {};
  const files: KeyFiles = {
    read: () => kept,
    write(keys) {
      kept = keys;
      after();
    },
  };
  return { files, names: () => Object.keys(kept) };
}

test("the composition keeps its keys in the key files it is given", () => {
  const { files, names } = memoryFile();
  const made = createPlatform(nodePrimitives, undefined, files).makeKeyPair("bot.s", "sign");
  assert.ok(made.ok);
  assert.deepEqual(names(), ["bot.s"]);
  assert.match(files.read()["bot.s"]?.sk as string, /^[0-9a-f]{64}$/);
  assert.deepEqual(createPlatform(nodePrimitives, undefined, files).publicKey("bot.s"), made);
});

test("a write that is in place and not flushed keeps the key, and the caller is told", () => {
  const { files, names } = memoryFile(() => {
    throw new RenamedOnly();
  });
  const platform = createPlatform(nodePrimitives, undefined, files);
  assert.deepEqual(platform.makeKeyPair("bot.s", "sign"), { ok: false, error: "io-failed" });
  assert.ok(platform.publicKey("bot.s").ok);
  assert.deepEqual(names(), ["bot.s"]);
});

test("the composition takes its clock and its randomness from the primitives", () => {
  const platform = createPlatform({
    ...nodePrimitives,
    now: () => 42,
    random: (length) => new Uint8Array(length).fill(9),
  });
  assert.equal(platform.now(), 42);
  assert.deepEqual(platform.random(4), new Uint8Array(4).fill(9));
});

test("a clock with a fraction of a millisecond gives the package a whole one", () => {
  const platform = createPlatform({ ...nodePrimitives, now: () => 1_797_902_840_008.457 });
  assert.equal(platform.now(), 1_797_902_840_008);
  const id = new Uint8Array(32).fill(1);
  const short = new Uint8Array(16).fill(1);
  const header = { channel: id, counter: 1, epoch: id, sender: id, run: short, incarnation: short };
  assert.doesNotThrow(() =>
    sealMessage(
      platform,
      id,
      { ...header, time: platform.now(), ...head("text"), name: short },
      { files: [], content: "hello" },
    ),
  );
});
