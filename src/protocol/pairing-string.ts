/**
 * A device's proof of possession, made by the device that joins and checked by the one that adds it,
 * and the short form of its id that a person reads (device pairing design 3.2, 3.4, 3.7).
 */
import { MLDSA_SIGNATURE, toHex } from "./bytes.ts";
import { type DeviceKeys, encodeDevicePossession, type PublicKeys } from "./device-log.ts";
import { deviceId } from "./ids.ts";
import type { Bytes, Platform } from "./platform.ts";
import { fail, type Result } from "./result.ts";

/** The proof of possession a joining device makes once, with its own signing key, for the person it joins (design 3.7). */
export function makePairingProof(
  platform: Platform,
  signName: string,
  person: Bytes,
  device: DeviceKeys,
): Result<Bytes> {
  let possession: Bytes;
  try {
    possession = encodeDevicePossession(person, device);
  } catch {
    // A person or a key of the wrong length: a refusal, never a throw out of a JSContext (a future iPhone shell).
    // No `instanceof` here.
    return fail("bad-input");
  }
  return platform.sign(signName, possession);
}

/** The first 8 bytes of the device's id in four groups of four hex digits; its first 8 digits are the window's short id. */
export function shortForm(
  platform: Platform,
  device: PublicKeys & Pick<DeviceKeys, "message">,
): string {
  const id = toHex(deviceId(platform, device)).slice(0, 16);
  return id.match(/.{4}/g)?.join("-") as string;
}

/** Whether `proof` is `device`'s own signature over its possession bytes for `person`. */
export function checkPairingProof(
  platform: Platform,
  person: Bytes,
  device: DeviceKeys,
  proof: Bytes,
): boolean {
  return (
    proof.length === MLDSA_SIGNATURE &&
    platform.verify(device.signing, encodeDevicePossession(person, device), proof)
  );
}
