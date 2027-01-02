import { isBytes, Writer } from "./bytes.ts";
import type { DeviceKeys, PublicKeys } from "./device-log.ts";
import type { Bytes, Platform } from "./platform.ts";

/** An id: SHA-256 of the signed bytes, label included, signature excluded. */
export function signedId(platform: Platform, signed: Bytes): Bytes {
  if (!isBytes(signed)) throw new TypeError("not bytes");
  return platform.sha256(signed);
}

/** A device's id: SHA-256 of its label and all of its public keys, a bot's message key included. */
export const deviceId = (
  platform: Platform,
  keys: PublicKeys & Pick<DeviceKeys, "message">,
): Bytes => {
  const w = new Writer().label("device-id").signingKey(keys.signing).receivingKey(keys.receiving);
  return platform.sha256(w.opt(keys.message, (x, key) => x.pk(key)).bytes());
};

/** A recovery key's id: SHA-256 of its label, its signing key and its receiving key. */
export const recoveryKeyId = (platform: Platform, keys: PublicKeys): Bytes =>
  platform.sha256(
    new Writer().label("recovery-id").signingKey(keys.signing).receivingKey(keys.receiving).bytes(),
  );

/** The relay key's id: SHA-256 of its label and its one public key. */
export const relayKeyId = (platform: Platform, relay: Bytes): Bytes =>
  platform.sha256(new Writer().label("relay-id").signingKey(relay).bytes());
