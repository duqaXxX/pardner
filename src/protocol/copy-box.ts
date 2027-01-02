/**
 * The key of a person's copy and the box of each of its files (local copy design 5). The key is 32 random bytes sealed with
 * HPKE to the device's own receiving key; each file is encrypted once, under a key of its own derived from it, so its nonce
 * is zero. The seal authenticates no writer: whoever can write the folder can seal a key of their own (design 10).
 */
import { RECEIVE } from "./app-link-types.ts";
import { concat, HYBRID_ENC, noBytes, sized, Writer, zeroNonce } from "./bytes.ts";
import type { Bytes, Platform } from "./platform.ts";
import { fail, type Result } from "./result.ts";

/** The name of the file that holds the sealed key: what an erasure removes first. */
export const COPY_KEY = "key";
/** The file that names every other and holds the saved point. */
export const STATE = "state";

const keyInfo = (device: Bytes, relay: Bytes): Bytes =>
  new Writer().label("copy-key").b32(device).b32(relay).bytes();

const fileKey = (platform: Platform, key: Bytes, salt: Bytes): Bytes =>
  platform.hkdf(key, new Writer().label("copy-file").b32(salt).bytes(), 32);

/** A new key of the copy of `device` at `relay`, and the bytes of its file, sealed to `receiving`, the device's own. */
export function newCopyKey(
  platform: Platform,
  receiving: Bytes,
  device: Bytes,
  relay: Bytes,
): { key: Bytes; file: Bytes } {
  const key = platform.random(32);
  const sealed = platform.hpkeSeal(receiving, keyInfo(device, relay), noBytes(), key);
  if (!sealed.ok) throw new RangeError("the copy's key cannot be sealed to the device's own key");
  return { key, file: concat([sealed.value.enc, sealed.value.sealed]) };
}

/**
 * The copy's key in `file`. A failure is a file that does not open; a key store that cannot answer throws, which says nothing
 * about the file.
 */
export function openCopyKey(
  platform: Platform,
  file: Bytes,
  device: Bytes,
  relay: Bytes,
): Result<Bytes> {
  const [enc, sealed] = [file.subarray(0, HYBRID_ENC), file.subarray(HYBRID_ENC)];
  const opened = platform.hpkeOpen(RECEIVE, enc, keyInfo(device, relay), noBytes(), sealed);
  // A store whose disk does not answer holds no key, so `no-such-key` is not the file's failure.
  if (!opened.ok && opened.error === "no-such-key")
    throw new Error("the device's receiving key cannot be used now");
  return !opened.ok || opened.value.length === 32 ? opened : fail("open-failed");
}

/** `plain` under `key`: `salt` is 32 new random bytes, which the key of this one box is derived from. */
export function sealCopy(
  platform: Platform,
  key: Bytes,
  plain: Bytes,
): { salt: Bytes; box: Bytes } {
  const salt = platform.random(32);
  const box = platform.aesGcmSeal(fileKey(platform, key, salt), zeroNonce(), noBytes(), plain);
  return { salt, box };
}

/** `plain` under `key` as one file, its salt at its head: `state`, whose name is its own (design 5). */
export function sealState(platform: Platform, key: Bytes, plain: Bytes): Bytes {
  const { salt, box } = sealCopy(platform, key, plain);
  return concat([salt, box]);
}

/** What `sealState` sealed under `key`; `file` comes from the disk, of any length. */
export function openState(platform: Platform, key: Bytes, file: Bytes): Result<Bytes> {
  return openCopy(platform, key, file.subarray(0, 32), file.subarray(32));
}

/** What `sealCopy` sealed under `key` with `salt`; `salt` and `box` come from the disk, of any length. */
export function openCopy(platform: Platform, key: Bytes, salt: Bytes, box: Bytes): Result<Bytes> {
  if (!sized(salt, 32)) return fail("open-failed");
  return platform.aesGcmOpen(fileKey(platform, key, salt), zeroNonce(), noBytes(), box);
}
