import type { Result } from "./result.ts";

export type Bytes = Uint8Array;

/** What a key kept under a name does: `sign` is ML-DSA-65 and `receive` MLKEM768-P256; the two `p256` uses are a bot's message key, the relay's key and the key that seals a phone's note keys. */
export type KeyUse = "sign" | "receive" | "p256-sign" | "p256-receive";

/**
 * What the package asks of the machine, and all it asks. Synchronous, and a failure on another
 * party's input is a `Result`; a function that returns plain bytes throws on an input outside its
 * limits (the key 32 bytes, the nonce 12, the `hkdf` info at most 1,024 bytes, its length 1 to
 * 8,160), which is a fault of the package. A private key never crosses.
 */
export interface Platform {
  /** SHA-256: 32 bytes. */
  sha256(data: Bytes): Bytes;
  /** HKDF-SHA256 (RFC 5869) with an empty salt; `info` at most 1,024 bytes, `length` 1 to 8,160. */
  hkdf(ikm: Bytes, info: Bytes, length: number): Bytes;
  /** AES-256-GCM: a 32-byte key, a 12-byte nonce; the ciphertext with its 16-byte tag after it. */
  aesGcmSeal(key: Bytes, nonce: Bytes, aad: Bytes, plaintext: Bytes): Bytes;
  aesGcmOpen(key: Bytes, nonce: Bytes, aad: Bytes, sealed: Bytes): Result<Bytes>;
  /** By the public key's length: ECDSA P-256 with SHA-256 (65 bytes, uncompressed; a 64-byte signature, r then s), or ML-DSA-65 with an empty context (1,952 bytes; 3,309). */
  verify(publicKey: Bytes, message: Bytes, signature: Bytes): boolean;
  /** HPKE base mode, HKDF-SHA256, AES-256-GCM, with the KEM of the recipient's key: DHKEM(P-256) for 65 bytes (`enc` 65), MLKEM768-P256 for 1,249 (`enc` 1,153). */
  hpkeSeal(
    recipient: Bytes,
    info: Bytes,
    aad: Bytes,
    plaintext: Bytes,
  ): Result<{ enc: Bytes; sealed: Bytes }>;

  /** A key pair made and kept by the platform under `name`; the public key, 65, 1,249 or 1,952 bytes by `use`. */
  makeKeyPair(name: string, use: KeyUse): Result<Bytes>;
  publicKey(name: string): Result<Bytes>;
  /** The signature of the key under `name`: 3,309 bytes for `sign`, 64 for `p256-sign`. */
  sign(name: string, message: Bytes): Result<Bytes>;
  hpkeOpen(name: string, enc: Bytes, info: Bytes, aad: Bytes, sealed: Bytes): Result<Bytes>;
  /** Zeroes and forgets the key, ok when nothing holds `name`; `io-failed` when the platform could not record the removal, the key then kept. */
  deleteKey(name: string): Result<void>;

  /** The 1,249-byte public key of the MLKEM768-P256 pair a 32-byte secret derives (keys design 3): a person's reading key, held by the caller. */
  secretPublicKey(secret: Bytes): Bytes;
  /** `hpkeOpen` with the pair of that secret. */
  secretOpen(secret: Bytes, enc: Bytes, info: Bytes, aad: Bytes, sealed: Bytes): Result<Bytes>;

  /**
   * The recovery secret: 32 bytes, from which the ML-DSA key that signs and the MLKEM768-P256 pair
   * that opens are derived, each part under its own label (keys design 3).
   * `createRecovery` makes the secret, derives both, keeps the secret in the platform's
   * memory under `name` and returns the two public keys; it shows nothing, and no private recovery
   * key exists afterwards. `showRecovery` shows the held secret to the person together with
   * `context`, the public text the sheet carries (the person id, the relay's address and key, one
   * string), then erases it whatever the answer; a person who did not confirm, a `context` that is
   * not a string (refused before anything is shown or wiped) or a name with no held secret is
   * `bad-input`. A held secret lives under the bare `name`, which `createRecovery` refuses when a
   * key already holds it. `deleteKey(name)` erases a secret never shown, and so does the end
   * of the platform. The secret never enters the protocol.
   * `enterRecovery` takes the secret from the person, derives, and holds the two pairs under
   * `<name>.sign` and `<name>.receive` for their use; the caller removes them with `deleteKey`.
   * Neither keeps the secret beyond that: it and what was derived are erased
   * on every path, a refusal and an exception too. A name that is taken (or holds a secret) is
   * refused before the person is shown or asked anything.
   */
  createRecovery(name: string): Result<{ signing: Bytes; receiving: Bytes }>;
  showRecovery(name: string, context: string): Result<void>;
  enterRecovery(name: string): Result<{ signing: Bytes; receiving: Bytes }>;

  random(length: number): Bytes;
  /** Milliseconds since 1970-01-01 UTC, on this machine's clock. */
  now(): number;
  utf8Encode(text: string): Bytes;
  /** Fails on bytes that are not UTF-8; a byte order mark stays in the text. */
  utf8Decode(bytes: Bytes): Result<string>;
}
