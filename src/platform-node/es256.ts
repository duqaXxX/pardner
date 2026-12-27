/**
 * ES256 (ECDSA on P-256 over SHA-256) as Apple's services take it: the check of the key and the
 * token it signs, for the relay's pushes and the release scripts.
 */
import { createPrivateKey, type KeyObject } from "node:crypto";

/** Whether `key` is an ECDSA key on P-256. */
export const isP256 = (key: KeyObject) =>
  key.asymmetricKeyType === "ec" && key.asymmetricKeyDetails?.namedCurve === "prime256v1";

/** The private P-256 key `pem` holds, or undefined for any other text. */
export function p256PrivateKey(pem: string): KeyObject | undefined {
  try {
    const key = createPrivateKey(pem);
    return isP256(key) ? key : undefined;
  } catch {
    return undefined;
  }
}

/** The JWT of `header` and `claims`; `sign` gives the ES256 signature, r then s, as JWS asks. */
export function es256Jwt(
  header: object,
  claims: object,
  sign: (data: Uint8Array) => Uint8Array,
): string {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const signed = `${part(header)}.${part(claims)}`;
  return `${signed}.${Buffer.from(sign(Buffer.from(signed))).toString("base64url")}`;
}
