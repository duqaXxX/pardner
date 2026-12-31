/**
 * What the composition (`src/platform-js/`) erases of the arrays it gives to a primitive and gets
 * from one (crypto.md 8), read through primitives that keep each of them. It asks nothing of the
 * machine beyond the interface, so another `Primitives` runs it too: what a primitive erases of its
 * own copies is that primitive's test (`hpke-erase.test.ts` for Node's).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHpke } from "../../src/platform-js/hpke.ts";
import type { KeyStore } from "../../src/platform-js/key-store.ts";
import { createPlatform } from "../../src/platform-js/platform.ts";
import type { Primitives } from "../../src/platform-js/primitives.ts";
import { nodePrimitives } from "../../src/platform-node/primitives.ts";
import { concat, toHex } from "../../src/protocol/bytes.ts";

interface Kept {
  readonly what: string;
  readonly bytes: Uint8Array;
  /** Whether it held anything when it was seen: an array of zeros passes every erasure check. */
  readonly set: boolean;
}

const zeroed = (bytes: Uint8Array) => bytes.every((b) => b === 0);

/** `primitives`, keeping the arrays that go through them, by reference. */
function recording(primitives: Primitives) {
  const seen: Kept[] = [];
  const keep = (what: string, bytes: Uint8Array) => {
    seen.push({ what, bytes, set: !zeroed(bytes) });
  };
  // The two hashes of the key schedule's context are public (RFC 9180, 5.1) and stay.
  const publicOutput = (data: Uint8Array) => {
    const read = Buffer.from(data); // a copy of the input, never of the secret output
    return read.includes("psk_id_hash") || read.includes("info_hash");
  };
  const recorded: Primitives = {
    ...primitives,
    hmacSha256(key, data) {
      const open = publicOutput(data);
      keep("HMAC key", key);
      keep("HMAC data", data);
      const out = primitives.hmacSha256(key, data);
      if (!open) keep("HMAC output", out);
      return out;
    },
    aesGcmSeal(key, nonce, aad, plaintext) {
      keep("AEAD key", key);
      keep("AEAD nonce", nonce);
      return primitives.aesGcmSeal(key, nonce, aad, plaintext);
    },
    aesGcmOpen(key, nonce, aad, sealed) {
      keep("AEAD key", key);
      keep("AEAD nonce", nonce);
      return primitives.aesGcmOpen(key, nonce, aad, sealed);
    },
    p256Agree(scalar, peer) {
      const out = primitives.p256Agree(scalar, peer);
      keep("agreement", out);
      return out;
    },
    p256Make() {
      const pair = primitives.p256Make();
      keep("private scalar", pair.sk);
      return pair;
    },
    p256PublicPoint(scalar) {
      keep("private scalar", scalar);
      return primitives.p256PublicPoint(scalar);
    },
    hkdfSha256(ikm, info, length) {
      const out = primitives.hkdfSha256(ikm, info, length);
      keep("HKDF output", out);
      return out;
    },
    // The one input and output of SHA3-256 here are the hybrid combiner's: both are key material.
    sha3_256(data) {
      keep("SHA3 input", data);
      const out = primitives.sha3_256(data);
      keep("SHA3 output", out);
      return out;
    },
    mldsaPublic(seed) {
      keep("signing seed", seed);
      return primitives.mldsaPublic(seed);
    },
    mlkemEncapsulate(publicKey) {
      const out = primitives.mlkemEncapsulate(publicKey);
      keep("ML-KEM secret", out.shared);
      return out;
    },
    mlkemDecapsulate(seed, ciphertext) {
      const out = primitives.mlkemDecapsulate(seed, ciphertext);
      keep("ML-KEM secret", out);
      return out;
    },
  };
  return { primitives: recorded, seen };
}

/** Every array of `seen` is zeros, and each of `kinds` was seen holding something. */
function assertErased(seen: Kept[], kinds: readonly string[]) {
  for (const kind of kinds) {
    assert.ok(
      seen.some((s) => s.what === kind && s.set),
      `no ${kind} was seen`,
    );
  }
  const left = seen.filter((s) => !zeroed(s.bytes)).map((s) => s.what);
  assert.deepEqual(left, []);
}

const HMAC = ["HMAC key", "HMAC data", "HMAC output"];
const AGREED = [...HMAC, "agreement", "AEAD key", "AEAD nonce"];
const HYBRID = [...AGREED, "ML-KEM secret", "SHA3 input", "SHA3 output"];

/** The erasure of the composition over `primitives`, named `name` in each test. */
function erasureOver(name: string, primitives: Primitives) {
  const text = (value: string) => primitives.utf8Encode(value);
  const [info, aad, plain] = [text("info"), text("aad"), text("plaintext")];

  /** A seal to a fresh recipient, made outside the recording. */
  const sealedTo = () => {
    const recipient = primitives.p256Make();
    const { enc, sealed } = createHpke(primitives).seal(recipient.pk, info, aad, plain);
    return { recipient, enc, sealed };
  };

  test(`${name}: a seal erases what it gave to and got from the primitives`, () => {
    const recorded = recording(primitives);
    const recipient = primitives.p256Make();
    createHpke(recorded.primitives).seal(recipient.pk, info, aad, plain);
    assertErased(recorded.seen, [...AGREED, "private scalar"]);
  });

  test(`${name}: an open erases them`, () => {
    const { recipient, enc, sealed } = sealedTo();
    const recorded = recording(primitives);
    const opened = createHpke(recorded.primitives).open(recipient, enc, info, aad, sealed);
    assert.deepEqual(opened, plain);
    // the recipient's key is the caller's, and was given to `p256Agree` alone
    assertErased(recorded.seen, AGREED);
  });

  test(`${name}: an open that fails erases them too`, () => {
    const { recipient, enc, sealed } = sealedTo();
    const recorded = recording(primitives);
    const hpke = createHpke(recorded.primitives);
    assert.throws(() => hpke.open(recipient, enc, info, text("another aad"), sealed));
    assertErased(recorded.seen, AGREED);
  });

  test(`${name}: DeriveKeyPair erases what it gave to and got from the primitives, the pair aside`, () => {
    const recorded = recording(primitives);
    const pair = createHpke(recorded.primitives).deriveKeyPair(new Uint8Array(32).fill(7));
    assert.ok(!zeroed(pair.sk), "the scalar is the caller's");
    assertErased(
      recorded.seen.filter((s) => s.bytes !== pair.sk),
      HMAC,
    );
  });

  /** A hybrid seal to a fresh recipient, made outside the recording. */
  const hybridSealedTo = () => {
    const hpke = createHpke(primitives);
    const recipient = hpke.deriveHybridKeyPair(primitives.random(32));
    return { recipient, ...hpke.hybridSeal(recipient.pk, info, aad, plain) };
  };

  test(`${name}: a hybrid seal erases what it gave to and got from the primitives`, {}, () => {
    const { recipient } = hybridSealedTo();
    const recorded = recording(primitives);
    createHpke(recorded.primitives).hybridSeal(recipient.pk, info, aad, plain);
    assertErased(recorded.seen, [...HYBRID, "private scalar"]);
  });

  test(`${name}: a hybrid open erases them, and one that fails too`, () => {
    const { recipient, enc, sealed } = hybridSealedTo();
    for (const associated of [aad, text("another aad")]) {
      const recorded = recording(primitives);
      const open = () =>
        createHpke(recorded.primitives).hybridOpen(recipient, enc, info, associated, sealed);
      if (associated === aad) assert.deepEqual(open(), plain);
      else assert.throws(open);
      assertErased(recorded.seen, HYBRID);
    }
  });

  test(`${name}: a hybrid open whose agreement fails erases the decapsulated secret`, () => {
    const hpke = createHpke(primitives);
    const recipient = hpke.deriveHybridKeyPair(primitives.random(32));
    const enc = concat([new Uint8Array(1088), primitives.p256Make().pk]);
    const decapsulated = primitives.random(32);
    const refused = () => {
      throw new Error("the person cancelled");
    };
    assert.throws(
      () => hpke.hybridOpenWith(recipient.pk, refused, () => decapsulated, enc, info, aad, plain),
      /cancelled/,
    );
    assert.ok(zeroed(decapsulated));
  });

  test(`${name}: a hybrid seal whose encapsulation fails erases the agreement and the one-time scalar`, () => {
    const recipient = createHpke(primitives).deriveHybridKeyPair(primitives.random(32));
    const recorded = recording(primitives);
    const failing: Primitives = {
      ...recorded.primitives,
      mlkemEncapsulate: () => {
        throw new Error("the key is refused");
      },
    };
    assert.throws(() => createHpke(failing).hybridSeal(recipient.pk, info, aad, plain), /refused/);
    assertErased(recorded.seen, ["agreement", "private scalar"]);
  });

  test(`${name}: a derivation erases what it gave to and got from the primitives, the keys aside`, () => {
    const recorded = recording(primitives);
    const hpke = createHpke(recorded.primitives);
    const pair = hpke.deriveHybridKeyPair(new Uint8Array(32).fill(7));
    const signing = hpke.deriveSigningSeed(new Uint8Array(32).fill(7));
    const kept: Uint8Array[] = [pair.seed, pair.sk, signing];
    assert.ok(!kept.some(zeroed), "the keys are the caller's");
    assertErased(
      recorded.seen.filter((s) => !kept.includes(s.bytes)),
      [...HMAC, "HKDF output"],
    );
  });

  test(`${name}: a derivation that fails leaves no part of the key`, () => {
    const recorded = recording(primitives);
    const failing: Primitives = {
      ...recorded.primitives,
      mlkemPublic: () => {
        throw new Error("no ML-KEM");
      },
    };
    assert.throws(() => createHpke(failing).deriveHybridKeyPair(new Uint8Array(32).fill(7)));
    assertErased(recorded.seen, [...HMAC, "HKDF output", "private scalar"]);
  });

  const scalars = (seen: Kept[]) => seen.filter((s) => s.what === "private scalar");

  test(`${name}: a key pair made for a name that is taken, or after erase, leaves no scalar`, () => {
    const recorded = recording(primitives);
    const platform = createPlatform(recorded.primitives);
    assert.ok(platform.makeKeyPair("a", "p256-sign").ok);
    assert.deepEqual(platform.makeKeyPair("a", "p256-sign"), { ok: false, error: "key-exists" });
    const [held, refused] = scalars(recorded.seen) as [Kept, Kept];
    assert.ok(!zeroed(held.bytes), "the key held stays");
    assert.ok(refused.set && zeroed(refused.bytes), "the key refused is erased");
    platform.erase();
    assert.deepEqual(platform.makeKeyPair("b", "p256-sign"), { ok: false, error: "bad-input" });
    assert.equal(scalars(recorded.seen).length, 3);
    assert.ok(scalars(recorded.seen).every((s) => zeroed(s.bytes)));
  });

  // The two post-quantum uses hold a 32-byte seed in place of a scalar.
  test(`${name}: a signing key made for a name that is taken leaves no seed`, () => {
    const recorded = recording(primitives);
    const platform = createPlatform(recorded.primitives);
    assert.ok(platform.makeKeyPair("a", "sign").ok);
    assert.deepEqual(platform.makeKeyPair("a", "sign"), { ok: false, error: "key-exists" });
    const [held, refused] = recorded.seen.filter((s) => s.what === "signing seed") as [Kept, Kept];
    assert.ok(!zeroed(held.bytes), "the seed held stays");
    assert.ok(refused.set && zeroed(refused.bytes), "the seed refused is erased");
    platform.erase();
    assert.ok(zeroed(held.bytes), "erase() zeroes the seed held");
  });

  test(`${name}: an imported key that is refused leaves no copy of its scalar`, () => {
    const scalar = primitives.p256Make().sk;
    const given = new Uint8Array(scalar);
    /** Imports `privateKey` into `platform`, expects `error`, and returns the copies made of it. */
    const refused = (
      recorded: ReturnType<typeof recording>,
      platform: ReturnType<typeof createPlatform>,
      privateKey: Uint8Array,
      error: string,
    ) => {
      const before = scalars(recorded.seen).length;
      assert.deepEqual(platform.importKey("a", "p256-receive", privateKey), { ok: false, error });
      const made = scalars(recorded.seen).slice(before);
      assert.equal(made.length, 1, error);
      assert.ok(made[0]?.set && zeroed(made[0].bytes), `${error}: the copy is erased`);
    };

    const recorded = recording(primitives);
    const platform = createPlatform(recorded.primitives);
    assert.ok(platform.importKey("a", "p256-receive", scalar).ok);
    refused(recorded, platform, scalar, "key-exists");
    platform.erase();
    refused(recorded, platform, scalar, "bad-input");

    // a scalar the curve refuses, and a name a key store holds
    const other = recording(primitives);
    refused(other, createPlatform(other.primitives), new Uint8Array(32).fill(0xff), "bad-input");
    const keyStore = { has: () => true } as unknown as KeyStore;
    refused(other, createPlatform(other.primitives, keyStore), scalar, "key-exists");

    assert.deepEqual(scalar, given, "the caller's array is its own");
  });

  test(`${name}: a key file with a scalar the curve refuses leaves no scalar of it`, () => {
    const recorded = recording(primitives);
    const good = toHex(primitives.p256Make().sk);
    const keyFiles = {
      read: () => ({
        a: { use: "p256-sign" as const, sk: good },
        b: { use: "p256-sign" as const, sk: "ff".repeat(32) },
      }),
      write: () => assert.fail("nothing is written"),
    };
    assert.throws(() => createPlatform(recorded.primitives, undefined, keyFiles), /cannot be read/);
    const made = scalars(recorded.seen);
    assert.equal(made.length, 2);
    assert.ok(made.every((s) => s.set && zeroed(s.bytes)));
  });
}

erasureOver("node", nodePrimitives);
