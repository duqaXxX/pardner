/**
 * The seam of `createNodePlatform` for a key store (design 2.2) and `openWith`, over the fake store of
 * `test/support/fake-enclave.ts`: the Secure Enclave is not needed, so these run on every machine. The
 * 56 tests of `platform.test.ts`, `hpke.test.ts` and `key-file.test.ts` run as they were with no store given.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createECDH } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { runInNewContext } from "node:vm";
import { createHpke } from "../../src/platform-js/hpke.ts";
import { type KeyStore, KeyStoreFault } from "../../src/platform-js/key-store.ts";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { nodePrimitives } from "../../src/platform-node/primitives.ts";
import type { Result } from "../../src/protocol/result.ts";
import { fail } from "../../src/protocol/result.ts";
import { FakeKeyStore } from "../support/fake-enclave.ts";
import { tempDirSync } from "../support/temp.ts";

const { deriveKeyPair, generateKeyPair, open, openWith, seal, sealWith } =
  createHpke(nodePrimitives);
const text = (s: string) => new TextEncoder().encode(s);
const none = new Uint8Array(0);
const offCurve = Buffer.concat([
  Buffer.from([4]),
  Buffer.alloc(31, 0),
  Buffer.from([1]),
  Buffer.alloc(31, 0),
  Buffer.from([1]),
]);

function value<T>(result: Result<T>): T {
  assert.ok(result.ok, result.ok ? "" : result.error);
  return result.value;
}
const refused = (result: Result<unknown>, error: string, what = "") =>
  assert.deepEqual(result, { ok: false, error }, what);
/** A seal to a receiving key, which is hybrid: the one-curve `seal` of this file is the P-256 HPKE alone. */
const sealTo = (recipient: Uint8Array, info: Uint8Array, aad: Uint8Array, plaintext: Uint8Array) =>
  value(createNodePlatform().hpkeSeal(recipient, info, aad, plaintext));
/** A hybrid `enc` whose P-256 point, its last 65 bytes, is off the curve. */
const offCurveOf = (enc: Uint8Array) => Buffer.concat([enc.subarray(0, -65), offCurve]);
const ecdhOf = (sk: Uint8Array) => (peer: Uint8Array) => {
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(sk);
  return ecdh.computeSecret(peer);
};

test("openWith opens what open opens, on the RFC's own key and on fresh ones, and refuses what open refuses", () => {
  for (let i = 0; i < 5; i++) {
    const recipient = generateKeyPair();
    const { enc, sealed } = seal(recipient.pk, text("info"), text("aad"), text(`plain ${i}`));
    const direct = open(recipient, enc, text("info"), text("aad"), sealed);
    const through = openWith(
      recipient.pk,
      ecdhOf(recipient.sk),
      enc,
      text("info"),
      text("aad"),
      sealed,
    );
    assert.deepEqual(Buffer.from(through), Buffer.from(direct));
    assert.deepEqual(Buffer.from(through), Buffer.from(`plain ${i}`));
    for (const [info, aad] of [
      [text("other"), text("aad")],
      [text("info"), text("other")],
    ]) {
      assert.throws(() => open(recipient, enc, info as Uint8Array, aad as Uint8Array, sealed));
      assert.throws(() =>
        openWith(
          recipient.pk,
          ecdhOf(recipient.sk),
          enc,
          info as Uint8Array,
          aad as Uint8Array,
          sealed,
        ),
      );
    }
  }
});

test("openWith asks the agreement for the enc it was given, and a throw of the agreement is its own", () => {
  const recipient = generateKeyPair();
  const { enc, sealed } = seal(recipient.pk, none, none, text("x"));
  const asked: Uint8Array[] = [];
  openWith(
    recipient.pk,
    (peer) => {
      asked.push(peer);
      return ecdhOf(recipient.sk)(peer);
    },
    enc,
    none,
    none,
    sealed,
  );
  assert.deepEqual(asked, [enc]);
  const boom = new KeyStoreFault("boom");
  assert.throws(
    () =>
      openWith(
        recipient.pk,
        () => {
          throw boom;
        },
        enc,
        none,
        none,
        sealed,
      ),
    (error) => error === boom,
  );
  // An agreement of another key gives a seal that does not open.
  assert.throws(() =>
    openWith(recipient.pk, ecdhOf(generateKeyPair().sk), enc, none, none, sealed),
  );
});

test("openWith binds the recipient's public key into the key schedule, as open does", () => {
  const recipient = generateKeyPair();
  const other = generateKeyPair();
  const { enc, sealed } = seal(recipient.pk, none, none, text("x"));
  assert.throws(() => openWith(other.pk, ecdhOf(recipient.sk), enc, none, none, sealed));
});

test("a key made through the platform is made in the store, and signs, agrees and goes there", () => {
  const store = new FakeKeyStore();
  const platform = createNodePlatform(undefined, { keyStore: store });
  const signing = value(platform.makeKeyPair("a", "sign"));
  const receiving = value(platform.makeKeyPair("b", "receive"));
  assert.deepEqual(value(platform.publicKey("a")), signing);
  assert.equal(platform.verify(signing, text("m"), value(platform.sign("a", text("m")))), true);
  const { enc, sealed } = sealTo(receiving, text("i"), text("a"), text("secret"));
  assert.deepEqual(
    value(platform.hpkeOpen("b", enc, text("i"), text("a"), sealed)),
    text("secret"),
  );
  value(platform.deleteKey("a"));
  assert.equal(store.has("a"), false);
  assert.ok(
    store.calls.includes("make a") &&
      store.calls.includes("sign a") &&
      store.calls.includes("agree b") &&
      store.calls.includes("decapsulate b") &&
      store.calls.includes("delete a"),
  );
});

test("the use is read before the name, a name the store holds is key-exists, and an ended platform makes no key", () => {
  const store = new FakeKeyStore();
  const platform = createNodePlatform(undefined, { keyStore: store });
  refused(platform.makeKeyPair("a", "other" as "sign"), "bad-input");
  assert.deepEqual(store.calls, [], "the store was not asked");
  value(platform.makeKeyPair("a", "sign"));
  refused(platform.makeKeyPair("a", "receive"), "key-exists");
  assert.deepEqual(
    (store.calls as string[]).filter((call) => call.startsWith("make")),
    ["make a"],
    "a taken name is refused before the store",
  );
  platform.erase();
  refused(platform.makeKeyPair("c", "sign"), "bad-input");
  assert.equal(store.has("c"), false);
});

test("a key of the store and a key held in memory never share a name", () => {
  const store = new FakeKeyStore();
  const platform = createNodePlatform(undefined, { keyStore: store });
  value(platform.importKey("held", "sign", generateKeyPair().sk));
  refused(platform.makeKeyPair("held", "sign"), "key-exists");
  value(platform.makeKeyPair("stored", "sign"));
  refused(platform.importKey("stored", "sign", generateKeyPair().sk), "key-exists");
});

test("a key held in memory is served in memory, with its own refusals, and the store is not asked", () => {
  const store = new FakeKeyStore();
  const secret = Buffer.alloc(32, 7);
  const platform = createNodePlatform(
    { show: () => true, enter: () => new Uint8Array(secret) },
    { keyStore: store },
  );
  const signing = value(platform.importKey("m.sign", "sign", generateKeyPair().sk));
  const receiving = value(platform.importKey("m.receive", "receive", generateKeyPair().sk));
  assert.equal(
    platform.verify(signing, text("x"), value(platform.sign("m.sign", text("x")))),
    true,
  );
  refused(platform.sign("m.receive", text("x")), "no-such-key"); // the other use: not the store's to answer
  const { enc, sealed } = sealTo(receiving, none, none, text("x"));
  assert.deepEqual(value(platform.hpkeOpen("m.receive", enc, none, none, sealed)), text("x"));
  refused(platform.hpkeOpen("m.sign", enc, none, none, sealed), "no-such-key");
  // A recovery key entered, held in memory under `<name>.sign` and `<name>.receive`.
  value(platform.enterRecovery("e"));
  value(platform.sign("e.sign", text("x")));
  value(platform.deleteKey("e.sign"));
  value(platform.deleteKey("e.receive"));
  assert.deepEqual(store.calls, [], "nothing of this reached the store");
});

test("an unknown name is no-such-key from the store, and a delete of it is ok", () => {
  const store = new FakeKeyStore();
  const platform = createNodePlatform(undefined, { keyStore: store });
  refused(platform.publicKey("absent"), "no-such-key");
  refused(platform.sign("absent", text("m")), "no-such-key");
  refused(platform.hpkeOpen("absent", offCurve, none, none, new Uint8Array(32)), "no-such-key");
  value(platform.deleteKey("absent"));
});

test("a secret made and not yet shown is deleted without asking the store", () => {
  const store = new FakeKeyStore();
  const platform = createNodePlatform({ show: () => true, enter: () => none }, { keyStore: store });
  value(platform.createRecovery("r"));
  refused(platform.makeKeyPair("r", "sign"), "key-exists");
  value(platform.deleteKey("r"));
  assert.deepEqual(store.calls, []);
  value(platform.makeKeyPair("r", "sign")); // the name is free again
});

test("hpkeOpen on a store key answers as the key file does: no key, then the enc's shape, then the open", () => {
  const store = new FakeKeyStore();
  const platform = createNodePlatform(undefined, { keyStore: store });
  const receiving = value(platform.makeKeyPair("r", "receive"));
  value(platform.makeKeyPair("s", "sign"));
  store.calls.length = 0;
  for (const name of ["missing", "s"]) {
    refused(
      platform.hpkeOpen(name, new Uint8Array(64), none, none, new Uint8Array(32)),
      "no-such-key",
      name,
    );
    refused(platform.hpkeOpen(name, offCurve, none, none, new Uint8Array(32)), "no-such-key", name);
  }
  refused(platform.hpkeOpen("r", new Uint8Array(64), none, none, new Uint8Array(32)), "bad-input");
  refused(
    platform.hpkeOpen(
      "r",
      Uint8Array.from([2, ...new Uint8Array(64)]),
      none,
      none,
      new Uint8Array(32),
    ),
    "bad-input",
  );
  refused(platform.hpkeOpen("r", offCurve, none, none, new Uint8Array(32)), "bad-input"); // a point alone is no hybrid enc
  assert.deepEqual(store.calls, [], "no key was read for what the platform refuses first");
  // A point off the curve is answered from the point alone: no blob is read.
  const { enc } = sealTo(receiving, none, none, text("x"));
  refused(platform.hpkeOpen("r", offCurveOf(enc), none, none, new Uint8Array(32)), "open-failed");
  assert.deepEqual(store.calls, [], "no key was read for a point off the curve");
  for (const count of [0, 15])
    refused(platform.hpkeOpen("r", enc, none, none, new Uint8Array(count)), "open-failed");
  const other = sealTo(receiving, text("a"), none, text("x"));
  refused(platform.hpkeOpen("r", other.enc, text("b"), none, other.sealed), "open-failed");
});

test("a recovery name is taken by a key of the store, and a recovery key does not shadow one", () => {
  const store = new FakeKeyStore();
  const secret = Buffer.alloc(32, 9);
  const platform = createNodePlatform(
    { show: () => true, enter: () => new Uint8Array(secret) },
    { keyStore: store },
  );
  const kept = value(platform.makeKeyPair("e.sign", "sign"));
  refused(platform.enterRecovery("e"), "key-exists");
  refused(platform.createRecovery("e"), "key-exists");
  assert.deepEqual(
    value(platform.publicKey("e.sign")),
    kept,
    "the store's key is still the one served",
  );
  value(platform.makeKeyPair("f.receive", "receive"));
  refused(platform.enterRecovery("f"), "key-exists");
  // The bare name a secret is held under is the store key's too.
  value(platform.makeKeyPair("x", "sign"));
  refused(platform.createRecovery("x"), "key-exists");
  // A name that holds nothing still takes a recovery.
  value(platform.enterRecovery("free"));
});

test("a platform that was erased does not reach the store, from any call", () => {
  const store = new FakeKeyStore();
  const platform = createNodePlatform(undefined, { keyStore: store });
  const receiving = value(platform.makeKeyPair("r", "receive"));
  value(platform.makeKeyPair("s", "sign"));
  const { enc, sealed } = sealTo(receiving, none, none, text("x"));
  store.calls.length = 0;
  platform.erase();
  refused(platform.publicKey("s"), "no-such-key");
  refused(platform.sign("s", text("m")), "no-such-key");
  refused(platform.hpkeOpen("r", enc, none, none, sealed), "no-such-key");
  value(platform.deleteKey("s")); // as a key file's platform answers: nothing held, nothing to delete
  assert.deepEqual(store.calls, [], "nothing reached the store");
  assert.equal(store.has("s"), true, "the key was not deleted by an ended platform");
});

test("openWith erases the agreement it was given and leaves no copy in Node's buffer pool", () => {
  const recipient = generateKeyPair();
  const { enc, sealed } = seal(recipient.pk, none, none, text("x"));
  const real = ecdhOf(recipient.sk)(enc);
  // The marker is built in the heap, so that it does not count itself when the pool is searched.
  const shared = Uint8Array.from({ length: 32 }, (_, i) => real[i] as number);
  const inPool = (marker: Uint8Array) =>
    Buffer.from(Buffer.allocUnsafe(1).buffer).indexOf(marker) !== -1;
  const marker = Uint8Array.from(shared);
  const opened = openWith(recipient.pk, () => shared, enc, none, none, sealed);
  assert.deepEqual(Buffer.from(opened), Buffer.from("x"));
  assert.ok(
    shared.every((byte) => byte === 0),
    "the agreement is erased after use",
  );
  assert.equal(inPool(marker), false, "no copy of the agreement is in the pool");
  // The same on the path that does not open.
  const again = Uint8Array.from({ length: 32 }, (_, i) => real[i] as number);
  assert.throws(() => openWith(recipient.pk, () => again, enc, text("other"), none, sealed));
  assert.ok(
    again.every((byte) => byte === 0),
    "erased when the seal does not open too",
  );
});

/** A store whose calls are written by the test. */
function storeWith(parts: Partial<KeyStore>): KeyStore {
  return {
    make: () => fail("io-failed"),
    publicKey: () => fail("no-such-key"),
    sign: () => fail("no-such-key"),
    agree: () => fail("no-such-key"),
    decapsulate: () => fail("no-such-key"),
    delete: () => fail("no-such-key"),
    has: () => false,
    ...parts,
  };
}

test("a fault of the machine is thrown through, from every call, and is never an open-failed", () => {
  const fault = new KeyStoreFault("the machine failed");
  const throwing = () => {
    throw fault;
  };
  const real = new FakeKeyStore();
  const recipient = value(real.make("r", "receive"));
  const { enc, sealed } = sealTo(recipient, none, none, text("x"));
  const platform = createNodePlatform(undefined, {
    keyStore: storeWith({
      has: (name) => name === "r",
      publicKey: (name) => real.publicKey(name),
      agree: throwing,
      decapsulate: throwing,
      make: throwing,
      sign: throwing,
    }),
  });
  assert.throws(
    () => platform.hpkeOpen("r", enc, none, none, sealed),
    (error) => error === fault,
  );
  assert.throws(
    () => platform.makeKeyPair("x", "sign"),
    (error) => error === fault,
  );
  assert.throws(
    () => platform.sign("r", none),
    (error) => error === fault,
  );
  // A store whose public key fails answers with its own refusal, not an open-failed.
  const gone = createNodePlatform(undefined, {
    keyStore: storeWith({ has: () => true, publicKey: () => fail("io-failed") }),
  });
  refused(gone.hpkeOpen("r", enc, none, none, sealed), "io-failed");
});

test("a delete the store could not record is io-failed and a store's refusal of a point is open-failed", () => {
  const real = new FakeKeyStore();
  const recipient = value(real.make("k", "receive"));
  const platform = createNodePlatform(undefined, {
    keyStore: storeWith({
      delete: () => fail("io-failed"),
      has: () => true,
      publicKey: (name) => real.publicKey(name),
      agree: () => fail("open-failed"),
      decapsulate: (name, ciphertext) => real.decapsulate(name, ciphertext),
    }),
  });
  refused(platform.deleteKey("k"), "io-failed");
  const { enc, sealed } = sealTo(recipient, none, none, text("x"));
  refused(platform.hpkeOpen("k", enc, none, none, sealed), "open-failed");
});

test("a key file and a key store are not given together", () => {
  assert.throws(
    () =>
      createNodePlatform(undefined, { keyFile: "/nonexistent/x", keyStore: new FakeKeyStore() }),
    TypeError,
  );
});

test("a seal made by sealWith, the RFC vector's entry point, opens through openWith", () => {
  const recipient = deriveKeyPair(new Uint8Array(32).fill(5));
  const oneTime = deriveKeyPair(new Uint8Array(32).fill(6));
  const { enc, sealed } = sealWith(oneTime, recipient.pk, text("i"), text("a"), text("p"));
  assert.deepEqual(
    Buffer.from(openWith(recipient.pk, ecdhOf(recipient.sk), enc, text("i"), text("a"), sealed)),
    Buffer.from("p"),
  );
});

// The vectors of `platform.json` on the joined script, the platform given a store.
const ROOT = join(import.meta.dirname, "..", "..");
const folder = tempDirSync("pardner-test-seam-");
const script = join(folder, "protocol.js");
type Runner = {
  runVectors(platform: unknown, file: unknown, importKey?: unknown, withSecret?: unknown): string[];
};
let runner: Runner;
before(() => {
  execFileSync(
    process.execPath,
    [join(ROOT, ".github/scripts/join-protocol.mjs"), script, "vectors.js"],
    {
      cwd: ROOT,
      timeout: 120_000,
      stdio: "pipe",
    },
  );
  const context: { protocol?: Runner } = {};
  runInNewContext(readFileSync(script, "utf8"), context);
  runner = context.protocol as Runner;
});
after(() => rmSync(folder, { recursive: true, force: true }));

test("every case of platform.json passes with the platform over a key store", () => {
  const vectors = JSON.parse(
    readFileSync(join(ROOT, "test", "protocol", "vectors", "platform.json"), "utf8"),
  );
  const store = new FakeKeyStore();
  assert.deepEqual(
    [...runner.runVectors(createNodePlatform(undefined, { keyStore: store }), vectors)],
    [],
  );
  assert.ok(
    store.calls.some((call) => call.startsWith("make")),
    "the vectors made their keys in the store",
  );
  assert.ok(store.calls.some((call) => call.startsWith("agree")));
  assert.ok(store.calls.some((call) => call.startsWith("sign")));
});

test("every case of recovery.json passes with the platform over a key store", () => {
  const vectors = JSON.parse(
    readFileSync(join(ROOT, "test", "protocol", "vectors", "recovery.json"), "utf8"),
  );
  // Each case gets a store of its own, so that a key it makes in the store ends with it.
  const stores: FakeKeyStore[] = [];
  const over = (secret: Uint8Array) => {
    const store = new FakeKeyStore();
    stores.push(store);
    return createNodePlatform({ show: () => true, enter: () => secret }, { keyStore: store });
  };
  const platform = createNodePlatform(undefined, { keyStore: new FakeKeyStore() });
  assert.deepEqual([...runner.runVectors(platform, vectors, platform.importKey, over)], []);
  assert.ok(
    stores.some((store) => store.calls.some((call) => call.startsWith("make"))),
    "the vectors made keys in the store",
  );
});
