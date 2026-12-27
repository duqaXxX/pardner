/**
 * A stand-in for the Secure Enclave, over `node:crypto`: the addon's calls (`FakeAddon`) with a blob that
 * holds its key in the clear, and a `KeyStore` that keeps its keys in memory (`FakeKeyStore`). They run
 * where no enclave is, which is every CI runner, so that what is not the enclave's (the folder, the
 * names, the seam in the platform, the vectors) is tried everywhere. The enclave's own answers are
 * tried only against the real addon, where `available()` is true.
 */
import { createECDH, createPrivateKey, sign as ecdsaSign, randomBytes } from "node:crypto";
import type { Addon } from "../../desktop/link-node/enclave.ts";
import type { KeyStore, KeyUse } from "../../src/platform-js/key-store.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { fail, ok, type Result } from "../../src/protocol/result.ts";

const TAG = { sign: 1, receive: 2 } as const;

function scalarOf(blob: Uint8Array, use: KeyUse): Buffer {
  if (blob.length !== 33 || blob[0] !== TAG[use]) {
    throw Object.assign(new Error("the Secure Enclave key store failed (fake blob)"), {
      code: "fault",
    });
  }
  return Buffer.from(blob.subarray(1));
}

/** The blob of a key whose private scalar the caller has, as a vector's. */
export const fakeBlob = (use: KeyUse, scalar: Uint8Array): Buffer =>
  Buffer.concat([Buffer.from([TAG[use]]), scalar]);

function made(use: KeyUse): Buffer {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const sk = Buffer.concat([Buffer.alloc(32 - ecdh.getPrivateKey().length), ecdh.getPrivateKey()]);
  return fakeBlob(use, sk);
}

function publicOf(scalar: Buffer): Buffer {
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(scalar);
  return ecdh.getPublicKey();
}

/** The addon's seven calls on `node:crypto`; `excluded` records each path it was asked to exclude. */
export function fakeAddon(options: { excluded?: string[]; excludeFails?: boolean } = {}): Addon {
  return {
    available: () => true,
    makeSigning: () => made("sign"),
    makeAgreement: () => made("receive"),
    publicKey: (blob, use) => publicOf(scalarOf(blob, use)),
    sign(blob, message) {
      const sk = scalarOf(blob, "sign");
      const pk = publicOf(sk);
      const key = createPrivateKey({
        format: "jwk",
        key: {
          kty: "EC",
          crv: "P-256",
          x: pk.subarray(1, 33).toString("base64url"),
          y: pk.subarray(33, 65).toString("base64url"),
          d: sk.toString("base64url"),
        },
      });
      return ecdsaSign("sha256", message, { key, dsaEncoding: "ieee-p1363" });
    },
    agree(blob, peer) {
      const sk = scalarOf(blob, "receive");
      const ecdh = createECDH("prime256v1");
      ecdh.setPrivateKey(sk);
      try {
        return ecdh.computeSecret(peer);
      } catch {
        throw Object.assign(new Error("the point is not on the curve"), { code: "bad-peer" });
      }
    },
    excludeFromBackup(path) {
      if (options.excludeFails) throw Object.assign(new Error("fake"), { code: "fault" });
      options.excluded?.push(path.toString());
    },
  };
}

/** A `KeyStore` in memory over the fake addon; `calls` lists each call as `method name`. */
export class FakeKeyStore implements KeyStore {
  readonly calls: string[] = [];
  readonly #blobs = new Map<string, { use: KeyUse; blob: Buffer }>();
  readonly #addon = fakeAddon();

  make(name: string, use: KeyUse): Result<Bytes> {
    this.calls.push(`make ${name}`);
    if (this.#blobs.has(name)) return fail("key-exists");
    const blob = use === "sign" ? this.#addon.makeSigning() : this.#addon.makeAgreement();
    this.#blobs.set(name, { use, blob });
    return ok(new Uint8Array(this.#addon.publicKey(blob, use)));
  }

  #held(name: string, use?: KeyUse) {
    const key = this.#blobs.get(name);
    return key && (use === undefined || key.use === use) ? key : undefined;
  }

  publicKey(name: string): Result<Bytes> {
    this.calls.push(`publicKey ${name}`);
    const key = this.#held(name);
    return key ? ok(new Uint8Array(this.#addon.publicKey(key.blob, key.use))) : fail("no-such-key");
  }

  sign(name: string, message: Bytes): Result<Bytes> {
    this.calls.push(`sign ${name}`);
    const key = this.#held(name, "sign");
    return key ? ok(new Uint8Array(this.#addon.sign(key.blob, message))) : fail("no-such-key");
  }

  agree(name: string, peer: Bytes): Result<Bytes> {
    this.calls.push(`agree ${name}`);
    const key = this.#held(name, "receive");
    if (!key) return fail("no-such-key");
    try {
      return ok(new Uint8Array(this.#addon.agree(key.blob, peer)));
    } catch {
      return fail("open-failed");
    }
  }

  delete(name: string): Result<void> {
    this.calls.push(`delete ${name}`);
    return this.#blobs.delete(name) ? ok(undefined) : fail("no-such-key");
  }

  has(name: string, use?: KeyUse): boolean {
    return this.#held(name, use) !== undefined;
  }
}

/** A fresh random name that the store accepts. */
export const freshName = () => `k-${randomBytes(4).toString("hex")}`;
