/**
 * The platform of the protocol, composed from a host's primitives (`primitives.ts`): HPKE, the
 * routing of each key name to the key store or to the keys held in memory, and the recovery path.
 * The bot, the relay and the desktop app run it over Node's (`src/platform-node/`); it uses no API
 * of Node or of a browser, so that a phone runs it over CryptoKit.
 */
import {
  fromHex,
  isPublicKey,
  MLDSA_SIGNATURE,
  noBytes,
  P256_SIGNATURE,
  SIGNING_KEY,
  toHex,
} from "../protocol/bytes.ts";
import type { Bytes, Platform } from "../protocol/platform.ts";
import { fail, ok, type Result } from "../protocol/result.ts";
import {
  createHpke,
  eraseHybrid,
  type Hpke,
  type HybridKeyPair,
  isHybridEnc,
  isHybridPublic,
  pointOf,
} from "./hpke.ts";
import { type KeyFiles, RenamedOnly, type StoredKey } from "./key-files.ts";
import { type KeyStore, KeyStoreFault, type KeyUse } from "./key-store.ts";
import type { KeyPair, Primitives } from "./primitives.ts";

/** A key held in memory: `sk` is the file's 32 bytes, empty for a key never filed (a recovery's receiving pair). */
interface Held extends KeyPair {
  readonly use: KeyUse;
  readonly pair?: HybridKeyPair;
}
const USES: readonly unknown[] = ["sign", "receive", "p256-sign", "p256-receive"];
const wipe = (key: Held) => {
  key.sk.fill(0);
  if (key.pair) eraseHybrid(key.pair);
};

/**
 * The person's side of the recovery secret: a terminal prompt for the bot. `show` gets a copy the
 * platform erases when it returns, with the public text the sheet carries (`context`), and answers
 * `true` only when the person confirmed; `enter` hands over bytes the platform erases after use.
 */
export interface RecoveryPerson {
  show(secret: Bytes, context: string): boolean;
  enter(): Bytes;
}

/** The composed platform, and what its tests use: the constructor that puts a known key under a name, from the 32 bytes the key file holds. */
export interface ComposedPlatform extends Platform {
  importKey(name: string, use: KeyUse, privateKey: Bytes): Result<Bytes>;
  /** Zeroes every key held and forgets them, leaving the key file as it is. */
  erase(): void;
}

const plain = (data: Uint8Array) => new Uint8Array(data);
const INFO_MAX = 1024;
// The positions of each function's byte arguments: any other value there is a fault of the
// package, as on the other engine. the class tag reads a Uint8Array of any realm.
const BYTES: Record<string, number[]> = {
  sha256: [0],
  hkdf: [0, 1],
  aesGcmSeal: [0, 1, 2, 3],
  aesGcmOpen: [0, 1, 2, 3],
  verify: [0, 1, 2],
  hpkeSeal: [0, 1, 2, 3],
  sign: [1],
  hpkeOpen: [1, 2, 3, 4],
  secretPublicKey: [0],
  secretOpen: [0, 1, 2, 3, 4],
  utf8Decode: [0],
  importKey: [2],
};
function guarded(platform: ComposedPlatform): ComposedPlatform {
  const table = platform as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const [name, positions] of Object.entries(BYTES)) {
    const inner = table[name] as (...args: unknown[]) => unknown;
    table[name] = (...args) => {
      for (const at of positions) {
        const value = args[at];
        if (Object.prototype.toString.call(value) !== "[object Uint8Array]") {
          throw new TypeError(`${name}: argument ${at} is not a Uint8Array`);
        }
      }
      return inner(...args);
    };
  }
  return platform;
}
/** The refusals of `hpkeOpen` on a key the store holds, in the order of the key file's: no key, a malformed `enc`, a point off the curve, then the open, with the key read for it alone. */
function openInStore(
  primitives: Primitives,
  hpke: Hpke,
  store: KeyStore,
  name: string,
  enc: Bytes,
  info: Bytes,
  aad: Bytes,
  sealed: Bytes,
): Result<Bytes> {
  const hybrid = store.has(name, "receive");
  if (!hybrid && !store.has(name, "p256-receive")) return fail("no-such-key");
  if (!(hybrid ? isHybridEnc(enc) : isPublicKey(enc))) return fail("bad-input");
  if (!primitives.p256OnCurve(pointOf(enc))) return fail("open-failed"); // read from the point alone: a damaged blob is not asked
  const recipient = store.publicKey(name);
  if (!recipient.ok) return recipient;
  try {
    const asked = (made: Result<Bytes>) => {
      if (!made.ok) throw new Error(made.error);
      return made.value;
    };
    const agree = (peer: Bytes) => asked(store.agree(name, peer));
    const decapsulate = (ciphertext: Bytes) => asked(store.decapsulate(name, ciphertext));
    return ok(
      hybrid
        ? hpke.hybridOpenWith(recipient.value, agree, decapsulate, enc, info, aad, sealed)
        : hpke.openWith(recipient.value, agree, enc, info, aad, sealed),
    );
  } catch (error) {
    if (error instanceof KeyStoreFault) throw error; // the machine failed: not a seal that did not open
    return fail("open-failed"); // no more is said of which check failed
  }
}

/**
 * The platform over `primitives`. Keys live in memory under their names, as long as the returned platform does. With key files, the
 * keys made or imported through `makeKeyPair` and `importKey` are also in the file before the call
 * returns, and the file's keys are held again at the start.
 * With a `keyStore` (the app's: keys the machine never shows), `makeKeyPair` makes the key there,
 * and `publicKey`, `sign`, `hpkeOpen` and `deleteKey` go to it for a name that no recovery key or
 * imported key holds; a key file and a key store are not given together.
 */
export function createPlatform(
  primitives: Primitives,
  keyStore?: KeyStore,
  keyFiles?: KeyFiles,
  person?: RecoveryPerson,
): ComposedPlatform {
  if (keyStore !== undefined && keyFiles !== undefined) {
    throw new TypeError("a key file and a key store are not given together");
  }
  const hpke = createHpke(primitives);
  /** The key of `use` whose 32 bytes are `sk`, which it keeps; throws on a scalar the curve refuses. */
  function keyOf(use: KeyUse, sk: Bytes): Held {
    if (use === "sign") return { use, sk, pk: primitives.mldsaPublic(sk) };
    if (use === "receive") {
      const pair = hpke.deriveHybridKeyPair(sk);
      return { use, sk, pk: pair.pk, pair };
    }
    return { ...hpke.keyPairOf(sk), use };
  }
  /** A new key of `use` from the platform's generator. */
  const newKey = (use: KeyUse): Held =>
    use === "sign" || use === "receive"
      ? keyOf(use, primitives.random(32))
      : { ...hpke.generateKeyPair(), use };
  const keys = new Map<string, Held>();
  // Recovery secrets made and not yet shown, by name: erased when shown, deleted or at the end.
  const secrets = new Map<string, Uint8Array>();
  // The names the file holds: a key held another way (a recovery key) never reaches the file.
  const filed = new Set<string>();
  let erased = false;
  const persist = (without?: string) => {
    if (keyFiles === undefined) return;
    const stored: Record<string, StoredKey> = {};
    for (const [name, key] of keys) {
      if (filed.has(name) && name !== without) {
        stored[name] = { use: key.use, sk: toHex(key.sk) };
      }
    }
    keyFiles.write(stored);
  };
  if (keyFiles !== undefined) {
    const stored = keyFiles.read();
    // The last scalar read: one the curve refuses never reaches `keys`, and is erased too.
    let scalar: Uint8Array | undefined;
    try {
      for (const [name, key] of Object.entries(stored)) {
        if (!USES.includes(key?.use) || !/^[0-9a-f]{64}$/.test(key.sk)) {
          throw new Error("shape");
        }
        scalar = fromHex(key.sk);
        keys.set(name, keyOf(key.use, scalar));
        filed.add(name);
      }
    } catch {
      scalar?.fill(0);
      for (const key of keys.values()) wipe(key);
      throw new Error("the key file holds a key that cannot be read; its content is not shown");
    }
  }

  // A name is held by a key in memory, a secret not yet shown or, with a store, a key of its own.
  const has = (name: string) => keys.has(name) || secrets.has(name) || keyStore?.has(name) === true;
  const hold = (name: string, key: Held): Result<Bytes> => {
    if (erased || has(name)) {
      wipe(key); // nothing holds a key that is refused
      return fail(erased ? "bad-input" : "key-exists");
    }
    keys.set(name, key);
    if (keyFiles !== undefined) {
      filed.add(name);
      try {
        persist();
      } catch (error) {
        // A file that was renamed holds the key: memory keeps it, and the caller is told.
        if (!(error instanceof RenamedOnly)) {
          keys.delete(name);
          filed.delete(name);
          wipe(key);
        }
        return fail("io-failed");
      }
    }
    return ok(plain(key.pk));
  };
  // The names a recovery holds its two keys under: the store's keys count.
  const taken = (name: string) => has(`${name}.sign`) || has(`${name}.receive`);
  const platform: ComposedPlatform = {
    sha256: (data) => primitives.sha256(data),
    hkdf(ikm, info, length) {
      if (info.length > INFO_MAX || !Number.isInteger(length) || length < 1 || length > 8160) {
        throw new RangeError("hkdf: info over 1,024 bytes, or a length outside 1 to 8,160");
      }
      return primitives.hkdfSha256(ikm, info, length);
    },
    aesGcmSeal(key, nonce, aad, plaintext) {
      if (key.length !== 32 || nonce.length !== 12)
        throw new RangeError("aes-256-gcm: key or nonce");
      return primitives.aesGcmSeal(key, nonce, aad, plaintext);
    },
    aesGcmOpen(key, nonce, aad, sealed) {
      if (key.length !== 32 || nonce.length !== 12) return fail("bad-input");
      try {
        return ok(primitives.aesGcmOpen(key, nonce, aad, sealed));
      } catch {
        return fail("open-failed");
      }
    },
    verify(publicKey, message, signature) {
      try {
        if (publicKey.length === 65)
          return (
            isPublicKey(publicKey) &&
            signature.length === P256_SIGNATURE &&
            primitives.p256Verify(publicKey, message, signature)
          );
        return (
          publicKey.length === SIGNING_KEY &&
          signature.length === MLDSA_SIGNATURE &&
          primitives.mldsaVerify(publicKey, message, signature)
        );
      } catch {
        return false;
      }
    },
    hpkeSeal(recipient, info, aad, plaintext) {
      const hybrid = isHybridPublic(recipient);
      if (!hybrid && !isPublicKey(recipient)) return fail("bad-input");
      try {
        const { enc, sealed } = (hybrid ? hpke.hybridSeal : hpke.seal)(
          recipient,
          info,
          aad,
          plaintext,
        );
        return ok({ enc: plain(enc), sealed: plain(sealed) });
      } catch {
        return fail("bad-input");
      }
    },

    makeKeyPair(name, use) {
      if (!USES.includes(use)) return fail("bad-input"); // before the name
      if (keyStore === undefined) return hold(name, newKey(use));
      if (erased) return fail("bad-input");
      if (has(name)) return fail("key-exists");
      return keyStore.make(name, use);
    },
    importKey(name, use, privateKey) {
      if (privateKey.length !== 32 || !USES.includes(use)) return fail("bad-input");
      const sk = plain(privateKey);
      try {
        return hold(name, keyOf(use, sk));
      } catch {
        sk.fill(0);
        return fail("bad-input");
      }
    },
    publicKey(name) {
      const key = keys.get(name);
      if (!key && keyStore && !erased) return keyStore.publicKey(name);
      return key ? ok(plain(key.pk)) : fail("no-such-key");
    },
    sign(name, message) {
      if (keyStore && !erased && !keys.has(name)) return keyStore.sign(name, message);
      const key = keys.get(name);
      if (key?.use === "sign") return ok(primitives.mldsaSign(key.sk, message));
      return key?.use === "p256-sign" ? ok(primitives.p256Sign(key, message)) : fail("no-such-key");
    },
    hpkeOpen(name, enc, info, aad, sealed) {
      if (keyStore && !erased && !keys.has(name))
        return openInStore(primitives, hpke, keyStore, name, enc, info, aad, sealed);
      const key = keys.get(name);
      if (key?.use !== "receive" && key?.use !== "p256-receive") return fail("no-such-key");
      if (!(key.pair ? isHybridEnc(enc) : isPublicKey(enc))) return fail("bad-input");
      try {
        return ok(
          key.pair
            ? hpke.hybridOpen(key.pair, enc, info, aad, sealed)
            : hpke.open(key, enc, info, aad, sealed),
        );
      } catch {
        return fail("open-failed"); // no more is said of which check failed
      }
    },
    secretPublicKey(secret) {
      const pair = hpke.deriveHybridKeyPair(secret);
      eraseHybrid(pair);
      return pair.pk;
    },
    secretOpen(secret, enc, info, aad, sealed) {
      if (secret.length !== 32 || !isHybridEnc(enc)) return fail("bad-input");
      const pair = hpke.deriveHybridKeyPair(secret);
      try {
        return ok(hpke.hybridOpen(pair, enc, info, aad, sealed));
      } catch {
        return fail("open-failed");
      } finally {
        eraseHybrid(pair);
      }
    },
    deleteKey(name) {
      const wiped = secrets.get(name);
      wiped?.fill(0); // a secret made and never shown
      secrets.delete(name);
      const key = keys.get(name);
      if (key === undefined) {
        if (wiped !== undefined || keyStore === undefined || erased) return ok(undefined);
        const removed = keyStore.delete(name);
        return !removed.ok && removed.error === "no-such-key" ? ok(undefined) : removed;
      }
      // The file first. A write that failed leaves the key on disk and in memory; one that was
      // renamed has dropped it from the file, so memory drops it too.
      let failed = false;
      if (filed.has(name)) {
        try {
          persist(name);
        } catch (error) {
          if (!(error instanceof RenamedOnly)) return fail("io-failed");
          failed = true;
        }
      }
      filed.delete(name);
      wipe(key);
      keys.delete(name);
      return failed ? fail("io-failed") : ok(undefined);
    },
    erase() {
      erased = true;
      for (const secret of secrets.values()) secret.fill(0);
      secrets.clear();
      for (const key of keys.values()) wipe(key);
      keys.clear();
      filed.clear();
    },

    createRecovery(name) {
      if (!person || erased) return fail("bad-input");
      // The held secret lives under the bare name, which deleteKey shares with the keys.
      if (taken(name) || has(name)) return fail("key-exists");
      const secret = platform.random(32);
      try {
        const [signing, receiving] = derive(secret);
        const keys = { signing: plain(signing.pk), receiving: plain(receiving.pk) };
        wipe(signing);
        wipe(receiving);
        secrets.set(name, secret); // kept until showRecovery, deleteKey or erase wipes it
        return ok(keys);
      } catch (error) {
        secret.fill(0);
        throw error;
      }
    },
    showRecovery(name, context) {
      if (typeof context !== "string") return fail("bad-input"); // before anything is shown or wiped
      const secret = secrets.get(name);
      if (!person || erased || !secret) return fail("bad-input");
      secrets.delete(name); // wiped whatever the person answers
      const shown = plain(secret);
      try {
        return person.show(shown, context) !== true ? fail("bad-input") : ok(undefined);
      } finally {
        shown.fill(0);
        secret.fill(0);
      }
    },
    enterRecovery(name) {
      if (erased) return fail("bad-input");
      if (has(name) || taken(name)) return fail("key-exists"); // before the person types a secret
      const secret = person ? person.enter() : noBytes();
      try {
        if (secret.length !== 32) return fail("bad-input");
        const [signing, receiving] = derive(secret);
        let held = false;
        try {
          // a name taken while the person typed: neither key is held
          if (taken(name)) return fail("key-exists");
          keys.set(`${name}.sign`, signing);
          keys.set(`${name}.receive`, receiving);
          held = true;
          return ok({ signing: plain(signing.pk), receiving: plain(receiving.pk) });
        } finally {
          // also when the check throws (a store closed while the person typed)
          if (!held) {
            wipe(signing);
            wipe(receiving);
          }
        }
      } finally {
        secret.fill(0);
      }
    },

    random: (length) => primitives.random(length),
    now: () => Math.floor(primitives.now()), // the protocol's times are whole milliseconds
    utf8Encode: (text) => primitives.utf8Encode(text),
    utf8Decode(bytes) {
      const text = primitives.utf8Decode(bytes);
      return typeof text === "string" ? ok(text) : fail("bad-input");
    },
  };

  /** Both keys of a recovery secret, or none: the first is erased when the second cannot be made. Neither keeps the secret. */
  function derive(secret: Bytes): [Held, Held] {
    const signing = keyOf("sign", hpke.deriveSigningSeed(secret));
    try {
      const pair = hpke.deriveHybridKeyPair(secret);
      return [signing, { use: "receive", sk: noBytes(), pk: pair.pk, pair }];
    } catch (error) {
      wipe(signing);
      throw error;
    }
  }
  return guarded(platform);
}
