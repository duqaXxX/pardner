import type { Bytes, KeyUse } from "../protocol/platform.ts";
import type { Result } from "../protocol/result.ts";

export type { KeyUse };

/**
 * The keys a machine makes and never shows, by name: the Secure Enclave's in the app. A name that
 * holds no key of the asked use, or that the store does not take, is `no-such-key` (a `make` of such
 * a name is `bad-input`); a removal that was not recorded is `io-failed`, the key then kept or, when
 * only the record of its removal failed, liable to reappear after a crash. A failure of the machine itself (the enclave, a damaged blob, the disk under
 * the store) is a `KeyStoreFault`, never a value: the caller cannot tell it from a wrong input.
 */
export interface KeyStore {
  /** The public key of a new key under `name`; `key-exists` for a taken name, `bad-input` for a name or a use the store does not take. */
  make(name: string, use: KeyUse): Result<Bytes>;
  publicKey(name: string): Result<Bytes>;
  /** An ML-DSA-65 signature, 3,309 bytes. */
  sign(name: string, message: Bytes): Result<Bytes>;
  /** The 32-byte x coordinate of the receiving key `name` times `peer`; `open-failed` for a point off the curve, which is read before the key. */
  agree(name: string, peer: Bytes): Result<Bytes>;
  /** The 32-byte ML-KEM secret of the receiving key `name` for a 1,088-byte `ciphertext`. */
  decapsulate(name: string, ciphertext: Bytes): Result<Bytes>;
  delete(name: string): Result<void>;
  /** Whether `name` holds a key, of the given use or of either. */
  has(name: string, use?: KeyUse): boolean;
}

/** The machine's own failure; the message says which in words, never with a key or a dump of an error. */
export class KeyStoreFault extends Error {}
