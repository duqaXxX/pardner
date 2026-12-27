/**
 * HPKE (RFC 9180) base mode, DHKEM(P-256, HKDF-SHA256) 0x0010, HKDF-SHA256 0x0001, AES-256-GCM
 * 0x0002, composed from a host's primitives. Not Node's `crypto.encapsulate`: Node 22, the floor
 * when this was written, had none, and a phone's context has no Node. Moving to it is a change of
 * its own, held to the RFC's vector. A context seals or opens once, at sequence number 0, so the
 * number never advances and cannot overflow.
 */
import { ascii, concat, isPublicKey, noBytes, uint } from "../protocol/bytes.ts";
import type { Bytes } from "../protocol/platform.ts";
import type { KeyPair, Primitives } from "./primitives.ts";

const kemSuite = concat([ascii("KEM"), uint(0x0010, 2)]);
const hpkeSuite = concat([ascii("HPKE"), uint(0x0010, 2), uint(0x0001, 2), uint(0x0002, 2)]);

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
  function keySchedule(sharedSecret: Bytes, info: Bytes) {
    const pskIdHash = labeledExtract(hpkeSuite, noBytes(), "psk_id_hash", noBytes());
    const infoHash = labeledExtract(hpkeSuite, noBytes(), "info_hash", info);
    const context = concat([Uint8Array.of(0), pskIdHash, infoHash]); // mode 0, base
    const secret = labeledExtract(hpkeSuite, sharedSecret, "secret", noBytes());
    return {
      context,
      secret,
      key: labeledExpand(hpkeSuite, secret, "key", context, 32),
      baseNonce: labeledExpand(hpkeSuite, secret, "base_nonce", context, 12),
    };
  }

  /** Runs `use` under the key schedule of `sharedSecret`, then erases it and what came from it. */
  function underSchedule<T>(
    sharedSecret: Bytes,
    info: Bytes,
    use: (key: Bytes, baseNonce: Bytes) => T,
  ): T {
    const { secret, key, baseNonce } = keySchedule(sharedSecret, info);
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
  };
}
