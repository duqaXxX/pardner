/**
 * The primitives of the composition (`src/platform-js/primitives.ts`) on Node: `node:crypto`,
 * `TextEncoder`, `TextDecoder` and `Date`. Node's shared buffer pool keeps a small `Buffer` until
 * it is overwritten, so key material that may sit in it is copied out and erased there; what Node
 * allocates for itself is handed over as it is, and the composition erases it. An ML-KEM or ML-DSA
 * seed goes to the key object as it is, with no copy in the script's memory.
 */
import {
  createECDH,
  createHash,
  createHmac,
  createPrivateKey,
  createPublicKey,
  decapsulate,
  sign as ecdsaSign,
  verify as ecdsaVerify,
  encapsulate,
  hkdfSync,
  randomBytes,
  sign,
  verify,
} from "node:crypto";
import type { Primitives } from "../platform-js/primitives.ts";
import { noBytes } from "../protocol/bytes.ts";
import { gcmOpen, gcmSeal } from "./aead.ts";

const copy = (data: Uint8Array) => new Uint8Array(data);
/** The same memory as a plain `Uint8Array`: no second copy of a secret. */
const view = (data: Buffer) => new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
/** A copy of key material, whose original is erased. */
export const moved = (data: Uint8Array) => {
  const out = copy(data);
  data.fill(0);
  return out;
};
// The private scalar passes through a copy that is erased: Node's buffer pool would keep it. The
// base64url text is a JavaScript string, which no code can erase.
const base64url = (bytes: Uint8Array) => {
  const pooled = Buffer.from(bytes);
  try {
    return pooled.toString("base64url");
  } finally {
    pooled.fill(0);
  }
};
const jwk = (pk: Uint8Array, sk?: Uint8Array) => ({
  kty: "EC",
  crv: "P-256",
  x: base64url(pk.subarray(1, 33)),
  y: base64url(pk.subarray(33, 65)),
  ...(sk ? { d: base64url(sk) } : {}),
});

type PostQuantumKey = "ml-kem-768" | "ml-dsa-65";
const seeded = (asymmetricKeyType: PostQuantumKey, seed: Uint8Array) =>
  createPrivateKey({ key: seed, format: "raw-seed", asymmetricKeyType });
const seededPublic = (type: PostQuantumKey, seed: Uint8Array) =>
  copy(createPublicKey(seeded(type, seed)).export({ format: "raw-public" }));
const given = (asymmetricKeyType: PostQuantumKey, key: Uint8Array) =>
  ({ key, format: "raw-public", asymmetricKeyType }) as const;

export const nodePrimitives: Primitives = {
  sha256: (data) => copy(createHash("sha256").update(data).digest()),
  hmacSha256: (key, data) => view(createHmac("sha256", key).update(data).digest()),
  hkdfSha256: (ikm, info, length) =>
    moved(new Uint8Array(hkdfSync("sha256", ikm, noBytes(), info, length))),
  random: (length) => moved(randomBytes(length)),

  p256Make() {
    const ecdh = createECDH("prime256v1");
    ecdh.generateKeys();
    const raw = ecdh.getPrivateKey();
    const sk = new Uint8Array(32);
    sk.set(raw, 32 - raw.length); // Node leaves out the leading zeros
    raw.fill(0);
    return { sk, pk: copy(ecdh.getPublicKey()) };
  },
  p256PublicPoint(scalar) {
    // Node reads a number of any length; a key is 32 bytes, as CryptoKit takes it.
    if (scalar.length !== 32) return undefined;
    const ecdh = createECDH("prime256v1");
    try {
      ecdh.setPrivateKey(scalar);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ERR_CRYPTO_INVALID_KEYTYPE") return undefined;
      throw error;
    }
    return copy(ecdh.getPublicKey());
  },
  p256Agree(scalar, peer) {
    const ecdh = createECDH("prime256v1");
    ecdh.setPrivateKey(scalar);
    return view(ecdh.computeSecret(peer));
  },
  // The import of a public key checks the point (OpenSSL's affine-coordinates call).
  p256OnCurve(point) {
    try {
      createPublicKey({ key: jwk(point), format: "jwk" });
      return true;
    } catch {
      return false;
    }
  },
  p256Sign(pair, message) {
    const key = createPrivateKey({ key: jwk(pair.pk, pair.sk), format: "jwk" });
    return copy(ecdsaSign("sha256", message, { key, dsaEncoding: "ieee-p1363" }));
  },
  p256Verify(publicKey, message, signature) {
    const key = createPublicKey({ key: jwk(publicKey), format: "jwk" });
    return ecdsaVerify("sha256", message, { key, dsaEncoding: "ieee-p1363" }, signature);
  },

  // What it hashes and gives here is key material (the hybrid KEM's combiner): no second copy.
  sha3_256: (data) => view(createHash("sha3-256").update(data).digest()),
  mlkemPublic: (seed) => seededPublic("ml-kem-768", seed),
  mlkemEncapsulate(publicKey) {
    const { sharedKey, ciphertext } = encapsulate(given("ml-kem-768", publicKey));
    return { shared: view(sharedKey), ciphertext: copy(ciphertext) };
  },
  mlkemDecapsulate: (seed, ciphertext) => view(decapsulate(seeded("ml-kem-768", seed), ciphertext)),
  mldsaPublic: (seed) => seededPublic("ml-dsa-65", seed),
  mldsaSign: (seed, message) => copy(sign(null, message, seeded("ml-dsa-65", seed))),
  mldsaVerify: (publicKey, message, signature) =>
    verify(null, message, createPublicKey(given("ml-dsa-65", publicKey)), signature),

  aesGcmSeal: (key, nonce, aad, plaintext) => copy(gcmSeal(key, nonce, aad, plaintext)),
  aesGcmOpen: (key, nonce, aad, sealed) => moved(gcmOpen(key, nonce, aad, sealed)),

  utf8Encode: (text) => new TextEncoder().encode(text),
  utf8Decode(bytes) {
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      return undefined;
    }
  },
  now: () => Date.now(),
};
