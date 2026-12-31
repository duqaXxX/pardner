/**
 * What the composition (`platform.ts`, `hpke.ts`) asks of the machine, each from its own
 * cryptography: `node:crypto` on Node (`src/platform-node/`), CryptoKit on a phone. Synchronous,
 * over `Uint8Array` and plain values.
 *
 * A byte array given may be a view into a longer one, so a bridge to another language reads it at its
 * byte offset for its byte length, and it may be empty. A primitive writes to no argument and keeps
 * none. A byte array returned is a plain `Uint8Array` in fresh memory nothing else holds, which the
 * composition erases when it is key material; a primitive erases any other copy it made. The
 * composition checks the lengths and the forms first, so a primitive may throw on an input it was
 * not promised.
 *
 * The composition and the shared code never call `subarray` or read `.buffer` on a script-made array
 * that holds a secret: JavaScriptCore moves a small array's bytes when asked for its buffer, so a
 * later `fill(0)` leaves a copy. An array the host made is safe.
 */
import type { Bytes } from "../protocol/platform.ts";

export interface KeyPair {
  /** The private scalar, 32 bytes. */
  readonly sk: Bytes;
  /** The uncompressed point, 65 bytes. */
  readonly pk: Bytes;
}

export interface Primitives {
  /** SHA-256: 32 bytes. */
  sha256(data: Bytes): Bytes;
  /** HMAC-SHA256: 32 bytes; the key is never empty. */
  hmacSha256(key: Bytes, data: Bytes): Bytes;
  /** HKDF-SHA256 (RFC 5869) with an empty salt; `length` 1 to 8,160. */
  hkdfSha256(ikm: Bytes, info: Bytes, length: number): Bytes;
  /** Exactly `length` bytes from the platform's secure generator; throws when the generator fails. */
  random(length: number): Bytes;

  /** A fresh P-256 key pair from the platform's generator. */
  p256Make(): KeyPair;
  /**
   * The public point of a private scalar, and `undefined` for one that is not 32 bytes from 1 to
   * n-1: the refusal is the primitive's, so that the composition compares no secret. Any other
   * failure throws. A host checks the length first, then reads a refusal of the scalar by its
   * platform's private key initializer as `undefined`.
   */
  p256PublicPoint(scalar: Bytes): Bytes | undefined;
  /** ECDH: the 32-byte x coordinate of `scalar` times `peer`; throws on a point off the curve. */
  p256Agree(scalar: Bytes, peer: Bytes): Bytes;
  /** Whether a 65-byte uncompressed point lies on the curve: `false` when it does not, never a throw. */
  p256OnCurve(point: Bytes): boolean;
  /** ECDSA P-256 with SHA-256: 64 bytes, r then s. */
  p256Sign(pair: KeyPair, message: Bytes): Bytes;
  /** Whether a 64-byte signature, r then s, verifies; may throw on a point off the curve. */
  p256Verify(publicKey: Bytes, message: Bytes, signature: Bytes): boolean;

  /** SHA3-256: 32 bytes. Electron's Node has none: it throws when called there, and the desktop app supplies its own. */
  sha3_256(data: Bytes): Bytes;
  /** ML-KEM-768 (FIPS 203): the 1,184-byte encapsulation key of a 64-byte seed, d then z. */
  mlkemPublic(seed: Bytes): Bytes;
  /** A 32-byte shared secret and its 1,088-byte ciphertext; throws on a key FIPS 203 refuses. */
  mlkemEncapsulate(publicKey: Bytes): { shared: Bytes; ciphertext: Bytes };
  /** The 32-byte shared secret; a ciphertext not made for the seed's key gives another secret, not a throw. */
  mlkemDecapsulate(seed: Bytes, ciphertext: Bytes): Bytes;
  /** ML-DSA-65 (FIPS 204): the 1,952-byte public key of a 32-byte seed. */
  mldsaPublic(seed: Bytes): Bytes;
  /** 3,309 bytes, under an empty context. */
  mldsaSign(seed: Bytes, message: Bytes): Bytes;
  /** Whether a signature verifies under an empty context, `false` for one of another length; may throw on a key it cannot read. */
  mldsaVerify(publicKey: Bytes, message: Bytes, signature: Bytes): boolean;

  /** AES-256-GCM: a 32-byte key, a 12-byte nonce; the ciphertext with its 16-byte tag after it. */
  aesGcmSeal(key: Bytes, nonce: Bytes, aad: Bytes, plaintext: Bytes): Bytes;
  /** Throws when the tag does not verify; bytes shorter than a tag hold none. */
  aesGcmOpen(key: Bytes, nonce: Bytes, aad: Bytes, sealed: Bytes): Bytes;

  /** A lone surrogate is written as U+FFFD. */
  utf8Encode(text: string): Bytes;
  /** `undefined` on bytes that are not UTF-8; a byte order mark stays in the text. */
  utf8Decode(bytes: Bytes): string | undefined;
  /** Whole milliseconds since 1970-01-01 UTC, on this machine's clock. */
  now(): number;
}
