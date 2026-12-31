/**
 * No secret HPKE derives stays in memory it has no use for (crypto.md 8, issue #418): not in Node's
 * shared buffer pool, which keeps a small `Buffer` until it is overwritten, and not in the buffers
 * that keyed an HMAC, the AEAD or came out of ECDH, which are erased after use. What an AEAD opens
 * is key material too (a file's key travels in a body), so the same holds for `aesGcmOpen`.
 */
import assert from "node:assert/strict";
import crypto, { createECDH } from "node:crypto";
import { readFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { createHpke } from "../../src/platform-js/hpke.ts";
import type { KeyStore } from "../../src/platform-js/key-store.ts";
import { gcmOpen, gcmSeal } from "../../src/platform-node/aead.ts";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { nodePrimitives } from "../../src/platform-node/primitives.ts";
import { toHex } from "../../src/protocol/bytes.ts";
import { ok } from "../../src/protocol/result.ts";

const { vector: v } = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "protocol", "vectors", "hpke-rfc9180.json"), "utf8"),
) as {
  vector: Record<"info" | "ikmE" | "skEm" | "skRm" | "pkRm" | "enc" | "ss" | "ks_s", string> &
    Record<"aead_k" | "base_nonce", string> & {
      encryptions: { aad: string; ct: string; pt: string }[];
    };
};
const first = v.encryptions[0] as (typeof v.encryptions)[number];
const { deriveKeyPair, keyPairOf, open, seal, sealWith } = createHpke(nodePrimitives);

/** The bytes of a hex string in memory of their own: `Buffer.from` would leave them in the pool. */
function own(hex: string): Buffer {
  const out = Buffer.alloc(hex.length / 2);
  out.write(hex, "hex");
  return out;
}

const derived = { ss: v.ss, secret: v.ks_s, key: v.aead_k, nonce: v.base_nonce };

/** The part of Node's pool that `work` wrote: every pooled allocation of it lands in one fresh slab. */
function pooledBy(work: () => void): Buffer {
  const size = Buffer.poolSize;
  Buffer.poolSize = 1 << 20;
  try {
    const start = Buffer.allocUnsafe((1 << 19) - 1); // longer than the pool left: a new slab
    work();
    const end = Buffer.allocUnsafe(1);
    assert.equal(end.buffer, start.buffer, "the work outgrew the slab");
    const from = start.byteOffset + start.length;
    return Buffer.from(start.buffer, from, end.byteOffset - from);
  } finally {
    Buffer.poolSize = size;
  }
}

function assertNotPooled(pool: Buffer, secrets: Record<string, string>) {
  for (const [name, hex] of Object.entries(secrets)) {
    assert.equal(pool.indexOf(own(hex)), -1, `${name} is in Node's buffer pool`);
  }
}

/** Runs `work` and returns every key and nonce it gave to an HMAC or the AEAD, and every ECDH output. */
function buffersOf(work: () => void): { what: string; bytes: Uint8Array }[] {
  const seen: { what: string; bytes: Uint8Array }[] = [];
  const kept = {
    createHmac: crypto.createHmac,
    createCipheriv: crypto.createCipheriv,
    createDecipheriv: crypto.createDecipheriv,
  };
  const ecdh = Object.getPrototypeOf(createECDH("prime256v1")) as {
    computeSecret: (peer: Uint8Array) => Buffer;
  };
  const computeSecret = ecdh.computeSecret;
  const spy = (name: keyof typeof kept) => {
    const inner = kept[name] as (...args: unknown[]) => unknown;
    (crypto as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
      seen.push({ what: `${name} key`, bytes: args[1] as Uint8Array });
      if (name !== "createHmac") seen.push({ what: `${name} nonce`, bytes: args[2] as Uint8Array });
      return inner(...args);
    };
  };
  try {
    for (const name of Object.keys(kept) as (keyof typeof kept)[]) spy(name);
    syncBuiltinESMExports(); // the named imports of the code under test follow
    ecdh.computeSecret = function (this: unknown, peer) {
      const bytes = computeSecret.call(this, peer);
      seen.push({ what: "ECDH output", bytes });
      return bytes;
    };
    work();
  } finally {
    Object.assign(crypto, kept);
    syncBuiltinESMExports();
    ecdh.computeSecret = computeSecret;
  }
  return seen;
}

function assertErased(seen: { what: string; bytes: Uint8Array }[]) {
  // the control: a spy that saw nothing would pass the loop below
  for (const what of ["createHmac key", "ECDH output"]) {
    assert.ok(
      seen.some((s) => s.what === what),
      `no ${what} was seen`,
    );
  }
  assert.ok(
    seen.some((s) => s.what.endsWith("iv key")),
    "no AEAD key was seen",
  );
  for (const { what, bytes } of seen) {
    assert.ok(
      bytes.every((b) => b === 0),
      `an ${what} is still in memory`,
    );
  }
}

const sender = () => keyPairOf(own(v.skEm));
const recipient = () => keyPairOf(own(v.skRm));
const [info, aad, pkR, enc, ct] = [v.info, first.aad, v.pkRm, v.enc, first.ct].map(own) as [
  Buffer,
  Buffer,
  Buffer,
  Buffer,
  Buffer,
];

test("the pool check sees a copy that Buffer.concat takes from the pool", () => {
  const pool = pooledBy(() => Buffer.concat([own(v.ss)]));
  assert.notEqual(pool.indexOf(own(v.ss)), -1);
});

test("DeriveKeyPair leaves no candidate scalar in Node's pool", () => {
  const ikm = own(v.ikmE);
  const pool = pooledBy(() => deriveKeyPair(ikm));
  assertNotPooled(pool, { "the candidate scalar": v.skEm });
});

test("a seal leaves no secret it derived in Node's pool", () => {
  const oneTime = sender();
  const plain = own(first.pt);
  assertNotPooled(
    pooledBy(() => sealWith(oneTime, pkR, info, aad, plain)),
    derived,
  );
});

test("a seal erases the shared secret, the key schedule and the agreement", () => {
  const oneTime = sender();
  const plain = own(first.pt);
  assertErased(buffersOf(() => sealWith(oneTime, pkR, info, aad, plain)));
});

test("an open leaves no secret it derived in Node's pool", () => {
  const key = recipient();
  assertNotPooled(
    pooledBy(() => open(key, enc, info, aad, ct)),
    derived,
  );
});

test("an open erases the shared secret, the key schedule and the agreement", () => {
  const key = recipient();
  assertErased(buffersOf(() => open(key, enc, info, aad, ct)));
});

test("an open whose tag does not verify erases them too", () => {
  const key = recipient();
  const wrong = own("00");
  const failing = () => assert.throws(() => open(key, enc, info, wrong, ct));
  assertNotPooled(pooledBy(failing), derived);
  assertErased(buffersOf(failing));
});

test("a seal under a fresh one-time key leaves its private scalar nowhere in Node's pool", () => {
  let sent: Uint8Array | undefined;
  const plain = own(first.pt);
  const pool = pooledBy(() => {
    sent = seal(pkR, info, aad, plain).enc;
  });
  const ecdh = createECDH("prime256v1");
  for (let at = 0; at + 32 <= pool.length; at += 1) {
    try {
      ecdh.setPrivateKey(pool.subarray(at, at + 32));
    } catch {
      continue; // not a scalar of the curve
    }
    assert.ok(!ecdh.getPublicKey().equals(sent as Uint8Array), `the one-time scalar is at ${at}`);
  }
});

test("the platform's hpkeOpen leaves no copy of what it opened in Node's pool", () => {
  const platform = createNodePlatform();
  assert.ok(platform.importKey("r", "p256-receive", own(v.skRm)).ok);
  let opened: Uint8Array | undefined;
  const pool = pooledBy(() => {
    const answer = platform.hpkeOpen("r", enc, info, aad, ct);
    opened = answer.ok ? answer.value : undefined;
  });
  assert.deepEqual(opened, new Uint8Array(own(first.pt)));
  assertNotPooled(pool, { ...derived, "the opened plaintext": first.pt });
});

test("an hpkeOpen through a key store leaves no copy of what it opened in Node's pool", () => {
  const key = createECDH("prime256v1");
  key.setPrivateKey(own(v.skRm));
  const keyStore = {
    has: (_name: string, use?: string) => use === "p256-receive",
    publicKey: () => ok(new Uint8Array(pkR)),
    agree: (_name: string, peer: Uint8Array) => ok(key.computeSecret(peer)),
  } as unknown as KeyStore;
  const platform = createNodePlatform(undefined, { keyStore });
  let opened: Uint8Array | undefined;
  const pool = pooledBy(() => {
    const answer = platform.hpkeOpen("r", enc, info, aad, ct);
    opened = answer.ok ? answer.value : undefined;
  });
  assert.deepEqual(opened, new Uint8Array(own(first.pt)));
  assertNotPooled(pool, { ...derived, "the opened plaintext": first.pt });
});

// A key, a nonce and a plaintext of the AEAD alone, made for these tests.
const aeadKey = own("11".repeat(32));
const aeadNonce = own("22".repeat(12));
const opening = "5a17c3e90b44d8216ef0a3b79c0d2e48".repeat(2);

/** Runs `work` and returns what every `update` of a decipher gave out: the opened bytes. */
function decipheredBy(work: () => void): Buffer[] {
  const out: Buffer[] = [];
  const kept = crypto.createDecipheriv;
  const inner = kept as unknown as (...args: unknown[]) => crypto.DecipherGCM;
  try {
    (crypto as unknown as Record<string, unknown>).createDecipheriv = (...args: unknown[]) => {
      const decipher = inner(...args);
      const update = decipher.update.bind(decipher) as (data: Uint8Array) => Buffer;
      decipher.update = ((data: Uint8Array) => {
        const bytes = update(data);
        out.push(bytes);
        return bytes;
      }) as typeof decipher.update;
      return decipher;
    };
    syncBuiltinESMExports();
    work();
  } finally {
    crypto.createDecipheriv = kept;
    syncBuiltinESMExports();
  }
  return out;
}

test("an AEAD open erases the bytes the decipher gave out", () => {
  const sealed = gcmSeal(aeadKey, aeadNonce, aad, own(opening));
  let opened: Buffer | undefined;
  const given = decipheredBy(() => {
    opened = gcmOpen(aeadKey, aeadNonce, aad, sealed);
  });
  assert.deepEqual(opened, own(opening));
  assert.deepEqual(given, [Buffer.alloc(opening.length / 2)]);
});

test("an AEAD open whose tag does not verify erases them too", () => {
  const sealed = gcmSeal(aeadKey, aeadNonce, aad, own(opening));
  const given = decipheredBy(() =>
    assert.throws(() => gcmOpen(aeadKey, aeadNonce, own("00"), sealed)),
  );
  assert.deepEqual(given, [Buffer.alloc(opening.length / 2)]);
});

test("the platform's aesGcmOpen leaves no copy of what it opened in Node's pool", () => {
  const platform = createNodePlatform();
  const sealed = platform.aesGcmSeal(aeadKey, aeadNonce, aad, own(opening));
  let opened: Uint8Array | undefined;
  const pool = pooledBy(() => {
    const answer = platform.aesGcmOpen(aeadKey, aeadNonce, aad, sealed);
    opened = answer.ok ? answer.value : undefined;
  });
  assert.deepEqual(opened, new Uint8Array(own(opening)));
  assertNotPooled(pool, { "the opened plaintext": opening });
});

// The hybrid seal and the derivation from one secret (keys design 3 and 6).
const a4 = (
  JSON.parse(
    readFileSync(join(import.meta.dirname, "..", "protocol", "vectors", "hybrid.json"), "utf8"),
  ) as { cases: { op: string; s: string; sk: string; bytes: string; output: string }[] }
).cases.find((c) => c.op === "hybrid-secret") as {
  s: string;
  sk: string;
  bytes: string;
  output: string;
};

test("a hybrid open leaves neither shared secret nor their mix in Node's pool", {}, () => {
  const [seed, sk, enc4] = [own(a4.s), own(a4.sk), own(a4.bytes)];
  const hpke = createHpke(nodePrimitives);
  const pair = hpke.hybridKeyPairOf(seed, sk);
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(sk);
  const secrets = {
    "ML-KEM's secret": toHex(nodePrimitives.mlkemDecapsulate(seed, enc4.subarray(0, 1088))),
    "P-256's secret": ecdh.computeSecret(enc4.subarray(1088)).toString("hex"),
    "the shared secret": a4.output,
  };
  let mixed: Uint8Array | undefined;
  const pool = pooledBy(() => {
    mixed = hpke.hybridSecretWith(
      pair.pk,
      (point) => nodePrimitives.p256Agree(sk, point),
      (ciphertext) => nodePrimitives.mlkemDecapsulate(seed, ciphertext),
      enc4,
    );
  });
  assert.equal(toHex(mixed as Uint8Array), a4.output);
  assertNotPooled(pool, secrets);
});

test("a derivation leaves no seed in Node's pool", () => {
  const hpke = createHpke(nodePrimitives);
  const secret = own("07".repeat(32));
  const expected = hpke.deriveHybridKeyPair(secret);
  const parts = {
    "ML-KEM's seed": toHex(expected.seed),
    "P-256's scalar": toHex(expected.sk),
    "ML-DSA's seed": toHex(hpke.deriveSigningSeed(secret)),
  };
  assertNotPooled(
    pooledBy(() => {
      hpke.deriveHybridKeyPair(secret);
      hpke.deriveSigningSeed(secret);
    }),
    parts,
  );
});
