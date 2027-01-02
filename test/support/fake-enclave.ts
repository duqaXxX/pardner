/**
 * A stand-in for the Secure Enclave, over `node:crypto`: the addon's calls (`FakeAddon`) with a blob that
 * holds its key in the clear, and a `KeyStore` that keeps its keys in memory (`FakeKeyStore`). They run
 * where no enclave is, which is every CI runner, so that what is not the enclave's (the folder, the
 * names, the seam in the platform, the vectors) is tried everywhere. The enclave's own answers are
 * tried only against the real addon, where `available()` is true.
 */
import {
  createECDH,
  createPrivateKey,
  createPublicKey,
  decapsulate,
  sign as mldsaSign,
  randomBytes,
} from "node:crypto";
import type { Addon } from "../../desktop/link-node/enclave.ts";
import type { KeyStore, KeyUse } from "../../src/platform-js/key-store.ts";
import { nodePrimitives } from "../../src/platform-node/primitives.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { fail, ok, type Result } from "../../src/protocol/result.ts";

/** The tag of a P-256 agreement blob. */
const AGREEMENT = 2;

/** A blob of an ML key holds its seed. */
const ML = {
  "ml-dsa-65": { tag: 3, seed: 32 },
  "ml-kem-768": { tag: 4, seed: 64 },
} as const;

/** What follows the tag in a blob of one kind; a fault for any other blob. */
function held(blob: Uint8Array, tag: number, length: number): Buffer {
  if (blob.length !== 1 + length || blob[0] !== tag) {
    throw Object.assign(new Error("the Secure Enclave key store failed (fake blob)"), {
      code: "fault",
    });
  }
  return Buffer.from(blob.subarray(1));
}

const scalarOf = (blob: Uint8Array) => held(blob, AGREEMENT, 32);

const mlKey = (blob: Uint8Array, type: keyof typeof ML) =>
  createPrivateKey({
    format: "raw-seed",
    key: held(blob, ML[type].tag, ML[type].seed),
    asymmetricKeyType: type,
  });

const mlMade = (type: keyof typeof ML) =>
  Buffer.concat([Buffer.from([ML[type].tag]), randomBytes(ML[type].seed)]);

const mlPublic = (blob: Uint8Array, type: keyof typeof ML) =>
  createPublicKey(mlKey(blob, type)).export({ format: "raw-public" });

/** The blob of an agreement key whose private scalar the caller has, as a vector's. */
export const fakeBlob = (scalar: Uint8Array): Buffer =>
  Buffer.concat([Buffer.from([AGREEMENT]), scalar]);

function madeAgreement(): Buffer {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const sk = Buffer.concat([Buffer.alloc(32 - ecdh.getPrivateKey().length), ecdh.getPrivateKey()]);
  return fakeBlob(sk);
}

function publicOf(scalar: Buffer): Buffer {
  const ecdh = createECDH("prime256v1");
  ecdh.setPrivateKey(scalar);
  return ecdh.getPublicKey();
}

/** The addon's calls on `node:crypto`; `excluded` records each path it was asked to exclude. */
export function fakeAddon(options: { excluded?: string[]; excludeFails?: boolean } = {}): Addon {
  return {
    available: () => true,
    makeAgreement: () => madeAgreement(),
    makeMldsa: () => mlMade("ml-dsa-65"),
    makeMlkem: () => mlMade("ml-kem-768"),
    mldsaPublic: (blob) => mlPublic(blob, "ml-dsa-65"),
    mlkemPublic: (blob) => mlPublic(blob, "ml-kem-768"),
    mldsaSign: (blob, message) => mldsaSign(null, message, mlKey(blob, "ml-dsa-65")),
    mlkemDecapsulate(blob, ciphertext) {
      const key = mlKey(blob, "ml-kem-768");
      try {
        return decapsulate(key, ciphertext);
      } catch {
        throw Object.assign(new Error("the Secure Enclave key store failed (fake ciphertext)"), {
          code: "fault",
        });
      }
    },
    sha3_256: (data) => Buffer.from(nodePrimitives.sha3_256(data)),
    publicKey: (blob) => publicOf(scalarOf(blob)),
    agree(blob, peer) {
      const sk = scalarOf(blob);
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

type StoreUse = Exclude<KeyUse, "p256-sign">;

/** A `KeyStore` in memory over the fake addon; `calls` lists each call as `method name`. */
export class FakeKeyStore implements KeyStore {
  readonly calls: string[] = [];
  readonly #keys = new Map<string, { use: StoreUse; blob: Buffer; kem?: Buffer }>();
  readonly #addon = fakeAddon();

  #publicOf({ use, blob, kem }: { use: StoreUse; blob: Buffer; kem?: Buffer }): Bytes {
    if (use === "sign") return new Uint8Array(this.#addon.mldsaPublic(blob));
    const point = this.#addon.publicKey(blob);
    return new Uint8Array(kem ? Buffer.concat([this.#addon.mlkemPublic(kem), point]) : point);
  }

  make(name: string, use: KeyUse): Result<Bytes> {
    this.calls.push(`make ${name}`);
    if (use === "p256-sign") return fail("bad-input");
    if (this.#keys.has(name)) return fail("key-exists");
    const key = {
      use,
      blob: use === "sign" ? this.#addon.makeMldsa() : this.#addon.makeAgreement(),
      ...(use === "receive" && { kem: this.#addon.makeMlkem() }),
    };
    this.#keys.set(name, key);
    return ok(this.#publicOf(key));
  }

  #held(name: string, use?: KeyUse) {
    const key = this.#keys.get(name);
    return key && (use === undefined || key.use === use) ? key : undefined;
  }

  publicKey(name: string): Result<Bytes> {
    this.calls.push(`publicKey ${name}`);
    const key = this.#held(name);
    return key ? ok(this.#publicOf(key)) : fail("no-such-key");
  }

  sign(name: string, message: Bytes): Result<Bytes> {
    this.calls.push(`sign ${name}`);
    const key = this.#held(name, "sign");
    return key ? ok(new Uint8Array(this.#addon.mldsaSign(key.blob, message))) : fail("no-such-key");
  }

  agree(name: string, peer: Bytes): Result<Bytes> {
    this.calls.push(`agree ${name}`);
    const key = this.#held(name, "receive") ?? this.#held(name, "p256-receive");
    if (!key) return fail("no-such-key");
    try {
      return ok(new Uint8Array(this.#addon.agree(key.blob, peer)));
    } catch {
      return fail("open-failed");
    }
  }

  decapsulate(name: string, ciphertext: Bytes): Result<Bytes> {
    this.calls.push(`decapsulate ${name}`);
    const kem = this.#held(name, "receive")?.kem;
    if (!kem) return fail("no-such-key");
    return ok(new Uint8Array(this.#addon.mlkemDecapsulate(kem, ciphertext)));
  }

  delete(name: string): Result<void> {
    this.calls.push(`delete ${name}`);
    return this.#keys.delete(name) ? ok(undefined) : fail("no-such-key");
  }

  has(name: string, use?: KeyUse): boolean {
    return this.#held(name, use) !== undefined;
  }
}

/** A fresh random name that the store accepts. */
export const freshName = () => `k-${randomBytes(4).toString("hex")}`;
