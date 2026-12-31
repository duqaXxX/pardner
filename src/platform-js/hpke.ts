/**
 * HPKE (RFC 9180) base mode, HKDF-SHA256 0x0001, AES-256-GCM 0x0002, composed from a host's
 * primitives, with two KEMs: DHKEM(P-256, HKDF-SHA256) 0x0010 and the hybrid MLKEM768-P256 0x0050
 * of draft-ietf-hpke-pq-05, whose two shared secrets are mixed by SHA3-256. Not Node's
 * `crypto.encapsulate` for DHKEM: Node 22, the floor when this was written, had none, and a phone's
 * context has no Node. Moving to it is a change of its own, held to the RFC's vector. A context
 * seals or opens once, at sequence number 0, so the number never advances and cannot overflow.
 * Also here, the derivation of a key's parts from one 32-byte secret (keys design 3).
 */
import {
  ascii,
  concat,
  HYBRID_ENC,
  isPublicKey,
  KEM_KEY,
  need,
  noBytes,
  sized,
  uint,
} from "../protocol/bytes.ts";
import { type LabelName, labelBytes } from "../protocol/labels.ts";
import type { Bytes } from "../protocol/platform.ts";
import type { KeyPair, Primitives } from "./primitives.ts";

const kemSuite = concat([ascii("KEM"), uint(0x0010, 2)]);
const suiteOf = (kem: number) =>
  concat([ascii("HPKE"), uint(kem, 2), uint(0x0001, 2), uint(0x0002, 2)]);
const hpkeSuite = suiteOf(0x0010);
const hybridSuite = suiteOf(0x0050);

// MLKEM768-P256: a public key is ML-KEM's (`KEM_KEY`) then P-256's point (65), an `enc` ML-KEM's
// ciphertext then the ephemeral point (65).
const KEM_CIPHERTEXT = HYBRID_ENC - 65;
const isHybrid = (value: Bytes, first: number) =>
  sized(value, first + 65) && isPublicKey(value.subarray(first));
/** Whether `value` has the form of a hybrid public key, or of a hybrid seal's `enc`; the point is not read. */
export const isHybridPublic = (value: Bytes) => isHybrid(value, KEM_KEY);
export const isHybridEnc = (value: Bytes) => isHybrid(value, KEM_CIPHERTEXT);
/** The P-256 point of a hybrid key or `enc`: its last 65 bytes. */
export const pointOf = (value: Bytes) => value.subarray(value.length - 65);

/** A receiving key of MLKEM768-P256 whose private halves are in memory. */
export interface HybridKeyPair {
  /** ML-KEM's seed, 64 bytes. */
  readonly seed: Bytes;
  /** P-256's private scalar, 32 bytes. */
  readonly sk: Bytes;
  /** The public key, 1,249 bytes. */
  readonly pk: Bytes;
}

/** Erases both private halves. */
export function eraseHybrid(pair: HybridKeyPair): void {
  pair.sk.fill(0);
  pair.seed.fill(0);
}

/** Runs `use` on the concatenation of `parts`, which is erased after it. */
function withConcat<T>(parts: Bytes[], use: (joined: Bytes) => T): T {
  const joined = concat(parts);
  try {
    return use(joined);
  } finally {
    joined.fill(0);
  }
}

export type Hpke = ReturnType<typeof createHpke>;

/** HPKE over `primitives`; the parts of it that the RFC's vector checks come with `seal` and `open`. */
export function createHpke(primitives: Primitives) {
  const hmac = (key: Bytes, data: Bytes) => primitives.hmacSha256(key, data);

  /** HKDF-Expand. The result is key material in memory of its own. */
  function expand(prk: Bytes, info: Bytes, length: number): Bytes {
    const blocks: Bytes[] = [];
    let last: Bytes = noBytes();
    for (let i = 1; blocks.length * 32 < length; i++) {
      const previous = last;
      last = withConcat([previous, info, Uint8Array.of(i)], (joined) => hmac(prk, joined));
      blocks.push(last);
    }
    const out = new Uint8Array(length);
    let at = 0;
    for (const block of blocks) {
      const cut = block.subarray(0, length - at); // cut at the length
      out.set(cut, at);
      at += cut.length;
      block.fill(0); // the chain's blocks are key material too
    }
    return out;
  }

  const labeledExtract = (suite: Bytes, salt: Bytes, label: string, ikm: Bytes) =>
    withConcat([ascii("HPKE-v1"), suite, ascii(label), ikm], (joined) =>
      hmac(salt.length > 0 ? salt : new Uint8Array(32), joined),
    );
  const labeledExpand = (suite: Bytes, prk: Bytes, label: string, info: Bytes, length: number) =>
    expand(prk, concat([uint(length, 2), ascii("HPKE-v1"), suite, ascii(label), info]), length);

  /** The key pair of a private scalar of 32 bytes; throws on a scalar the curve refuses. */
  function keyPairOf(sk: Bytes): KeyPair {
    const pk = primitives.p256PublicPoint(sk);
    if (!pk) throw new Error("not a private scalar of the curve");
    return { sk, pk };
  }

  /**
   * RFC 9180, 7.1.3: a key pair from input keying material that serves no other purpose. The
   * pseudorandom key and each rejected candidate are erased, on every path.
   */
  function deriveKeyPair(ikm: Bytes): KeyPair {
    const prk = labeledExtract(kemSuite, noBytes(), "dkp_prk", ikm);
    try {
      for (let counter = 0; counter < 256; counter++) {
        const sk = labeledExpand(kemSuite, prk, "candidate", uint(counter, 1), 32);
        let pk: Bytes | undefined;
        try {
          pk = primitives.p256PublicPoint(sk); // refuses a candidate outside the curve's range
        } catch (error) {
          sk.fill(0);
          throw error;
        }
        if (pk) return { sk, pk };
        sk.fill(0);
      }
    } finally {
      prk.fill(0);
    }
    throw new Error("DeriveKeyPairError");
  }

  /** A fresh key pair from the platform generator. */
  const generateKeyPair = (): KeyPair => primitives.p256Make();

  function sharedSecretOf(dh: Bytes, kemContext: Bytes): Bytes {
    const prk = labeledExtract(kemSuite, noBytes(), "eae_prk", dh);
    try {
      return labeledExpand(kemSuite, prk, "shared_secret", kemContext, 32);
    } finally {
      prk.fill(0);
    }
  }

  /** DH on P-256; a public key is the 65-byte point starting with 4 and nothing else (RFC 9180, 7.1.1). */
  const diffieHellman = (sk: Bytes, pk: Bytes) => {
    if (!isPublicKey(pk)) throw new Error("not an uncompressed point");
    return primitives.p256Agree(sk, pk); // throws on a point that is not on the curve
  };

  /** Encap (RFC 9180, 4.1): the encapsulated key and the shared secret under a one-time key. */
  function encap(oneTime: KeyPair, recipient: Bytes) {
    const kemContext = concat([oneTime.pk, recipient]);
    const dh = diffieHellman(oneTime.sk, recipient);
    try {
      return { enc: oneTime.pk, sharedSecret: sharedSecretOf(dh, kemContext) };
    } finally {
      dh.fill(0);
    }
  }

  /** KeySchedule (RFC 9180, 5.1), base mode: the context, the secret, the AEAD key and base nonce. */
  function keySchedule(sharedSecret: Bytes, info: Bytes, suite = hpkeSuite) {
    const pskIdHash = labeledExtract(suite, noBytes(), "psk_id_hash", noBytes());
    const infoHash = labeledExtract(suite, noBytes(), "info_hash", info);
    const context = concat([Uint8Array.of(0), pskIdHash, infoHash]); // mode 0, base
    const secret = labeledExtract(suite, sharedSecret, "secret", noBytes());
    return {
      context,
      secret,
      key: labeledExpand(suite, secret, "key", context, 32),
      baseNonce: labeledExpand(suite, secret, "base_nonce", context, 12),
    };
  }

  /** Runs `use` under the key schedule of `sharedSecret`, then erases it and what came from it. */
  function underSchedule<T>(
    sharedSecret: Bytes,
    info: Bytes,
    use: (key: Bytes, baseNonce: Bytes) => T,
    suite = hpkeSuite,
  ): T {
    const { secret, key, baseNonce } = keySchedule(sharedSecret, info, suite);
    try {
      return use(key, baseNonce);
    } finally {
      for (const held of [sharedSecret, secret, key, baseNonce]) held.fill(0);
    }
  }

  /** The oneTime key is a parameter for the RFC's vector alone; `seal` makes a fresh one. */
  function sealWith(oneTime: KeyPair, recipient: Bytes, info: Bytes, aad: Bytes, plain: Bytes) {
    const { enc, sharedSecret } = encap(oneTime, recipient);
    const sealed = underSchedule(sharedSecret, info, (key, baseNonce) =>
      primitives.aesGcmSeal(key, baseNonce, aad, plain),
    );
    return { enc, sealed };
  }

  /** HPKE seal to `recipient` under a fresh one-time key, whose private half is erased after it. */
  function seal(recipient: Bytes, info: Bytes, aad: Bytes, plain: Bytes) {
    const oneTime = generateKeyPair();
    try {
      return sealWith(oneTime, recipient, info, aad, plain);
    } finally {
      oneTime.sk.fill(0);
    }
  }

  /**
   * Decap and open (RFC 9180, 4.1 and 5.2) with the agreement given as a function: `agree(enc)` is
   * the 32-byte x coordinate of the recipient's private key times `enc`, which a key that never
   * leaves the Secure Enclave makes where the scalar is not here; the array it returns is erased
   * after use. Throws when `agree` does and on a tag that does not verify.
   */
  function openWith(
    recipientPublic: Bytes,
    agree: (enc: Bytes) => Bytes,
    enc: Bytes,
    info: Bytes,
    aad: Bytes,
    sealed: Bytes,
  ) {
    const kemContext = concat([enc, recipientPublic]);
    const dh = agree(enc);
    try {
      return underSchedule(sharedSecretOf(dh, kemContext), info, (key, baseNonce) =>
        primitives.aesGcmOpen(key, baseNonce, aad, sealed),
      );
    } finally {
      dh.fill(0); // the agreement is key material: the caller's array is erased whatever the outcome
    }
  }

  /** Throws on a point that is not on the curve and on a tag that does not verify. */
  function open(recipient: KeyPair, enc: Bytes, info: Bytes, aad: Bytes, sealed: Bytes) {
    return openWith(
      recipient.pk,
      (peer) => diffieHellman(recipient.sk, peer),
      enc,
      info,
      aad,
      sealed,
    );
  }

  const hybridPair = (seed: Bytes, { sk, pk }: KeyPair): HybridKeyPair => ({
    seed,
    sk,
    pk: concat([primitives.mlkemPublic(seed), pk]),
  });

  /** The hybrid key pair of an ML-KEM seed and a P-256 scalar; throws on either of the wrong form. */
  function hybridKeyPairOf(seed: Bytes, sk: Bytes): HybridKeyPair {
    need(seed, 64);
    return hybridPair(seed, keyPairOf(sk));
  }

  /** One part of the key a 32-byte secret is the source of (keys design 3), under its own label. */
  function partOf(secret: Bytes, label: LabelName, length: number): Bytes {
    // HKDF takes any length: a short secret would derive a key without a word.
    need(secret, 32);
    return primitives.hkdfSha256(secret, labelBytes(label), length);
  }

  /** The receiving keys of a 32-byte secret, which stays the caller's. */
  function deriveHybridKeyPair(secret: Bytes): HybridKeyPair {
    const ikm = partOf(secret, "p256-seed", 32);
    let p256: KeyPair;
    try {
      p256 = deriveKeyPair(ikm);
    } finally {
      ikm.fill(0);
    }
    let seed: Bytes | undefined;
    try {
      seed = partOf(secret, "mlkem-seed", 64);
      return hybridPair(seed, p256);
    } catch (error) {
      seed?.fill(0);
      p256.sk.fill(0);
      throw error;
    }
  }

  /** The ML-DSA seed of a 32-byte secret, for a key that signs. */
  const deriveSigningSeed = (secret: Bytes): Bytes => partOf(secret, "mldsa-seed", 32);

  /** The combiner of MLKEM768-P256: who opens needs both shared secrets. */
  const combine = (kemSecret: Bytes, dh: Bytes, oneTime: Bytes, recipient: Bytes) =>
    withConcat([kemSecret, dh, oneTime, recipient, ascii("MLKEM768-P256")], (joined) =>
      primitives.sha3_256(joined),
    );

  /** HPKE seal to a 1,249-byte hybrid key; throws on a key of the wrong form. */
  function hybridSeal(recipient: Bytes, info: Bytes, aad: Bytes, plain: Bytes) {
    if (!isHybrid(recipient, KEM_KEY)) throw new Error("not a hybrid public key");
    const point = recipient.subarray(KEM_KEY);
    const oneTime = generateKeyPair();
    let dh: Bytes | undefined;
    try {
      dh = diffieHellman(oneTime.sk, point);
      const kem = primitives.mlkemEncapsulate(recipient.subarray(0, KEM_KEY));
      let sharedSecret: Bytes;
      try {
        sharedSecret = combine(kem.shared, dh, oneTime.pk, point);
      } finally {
        kem.shared.fill(0);
      }
      const sealed = underSchedule(
        sharedSecret,
        info,
        (key, baseNonce) => primitives.aesGcmSeal(key, baseNonce, aad, plain),
        hybridSuite,
      );
      return { enc: concat([kem.ciphertext, oneTime.pk]), sealed };
    } finally {
      dh?.fill(0);
      oneTime.sk.fill(0);
    }
  }

  /**
   * The shared secret of `enc` under the recipient's public key, each private half given as a
   * function, so that both can stay in a Secure Enclave: `decapsulate` takes ML-KEM's ciphertext,
   * `agree` the ephemeral point. The arrays they return are erased after use. Throws on a key or an
   * `enc` of the wrong form, before either is asked, and when one of them does.
   */
  function hybridSecretWith(
    recipientPublic: Bytes,
    agree: (point: Bytes) => Bytes,
    decapsulate: (ciphertext: Bytes) => Bytes,
    enc: Bytes,
  ): Bytes {
    if (!isHybrid(recipientPublic, KEM_KEY) || !isHybrid(enc, KEM_CIPHERTEXT))
      throw new Error("not a hybrid seal");
    const point = enc.subarray(KEM_CIPHERTEXT);
    const kemSecret = decapsulate(enc.subarray(0, KEM_CIPHERTEXT));
    try {
      const dh = agree(point);
      try {
        return combine(kemSecret, dh, point, recipientPublic.subarray(KEM_KEY));
      } finally {
        dh.fill(0);
      }
    } finally {
      kemSecret.fill(0);
    }
  }

  /** Decap and open a hybrid seal, the private halves given as `hybridSecretWith` takes them. */
  function hybridOpenWith(
    recipientPublic: Bytes,
    agree: (point: Bytes) => Bytes,
    decapsulate: (ciphertext: Bytes) => Bytes,
    enc: Bytes,
    info: Bytes,
    aad: Bytes,
    sealed: Bytes,
  ) {
    return underSchedule(
      hybridSecretWith(recipientPublic, agree, decapsulate, enc),
      info,
      (key, baseNonce) => primitives.aesGcmOpen(key, baseNonce, aad, sealed),
      hybridSuite,
    );
  }

  /** Throws on a seal of the wrong form, on a point off the curve and on a tag that does not verify. */
  function hybridOpen(pair: HybridKeyPair, enc: Bytes, info: Bytes, aad: Bytes, sealed: Bytes) {
    return hybridOpenWith(
      pair.pk,
      (point) => diffieHellman(pair.sk, point),
      (ciphertext) => primitives.mlkemDecapsulate(pair.seed, ciphertext),
      enc,
      info,
      aad,
      sealed,
    );
  }

  return {
    keyPairOf,
    deriveKeyPair,
    generateKeyPair,
    encap,
    keySchedule,
    sealWith,
    seal,
    openWith,
    open,
    hybridKeyPairOf,
    deriveHybridKeyPair,
    deriveSigningSeed,
    partOf,
    hybridSeal,
    hybridSecretWith,
    hybridOpenWith,
    hybridOpen,
  };
}
