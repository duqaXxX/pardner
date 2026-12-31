/**
 * Device-log entries a device signs (device pairing design 3.6, 4.2): each is signed once with
 * the platform and checked against the log before it is returned, so a builder never returns an
 * entry the log would refuse. The caller keeps the bytes and the signature, and sends them as they are.
 * Every entry but an `add` makes a generation of the reading key (keys design 4), with a new secret at
 * each build, so an entry built again after a refusal never encrypts a second block under one key.
 */
import { HYBRID_ENC, noBytes } from "./bytes.ts";
import {
  activeDevices,
  checkDeviceEntry,
  type DeviceBody,
  type DeviceEntry,
  type DeviceKeys,
  decodeDeviceEntry,
  encodeDeviceEntry,
  type Generation,
  idKey,
  isCurrentSecret,
  type LoggedEntry,
  type PublicKeys,
  recipientsOf,
  SEALED_SECRET,
} from "./device-log.ts";
import { readingSealInfo, type Secrets, sealSecret, writeBlock } from "./generations.ts";
import { deviceId, signedId } from "./ids.ts";
import type { Bytes, Platform } from "./platform.ts";
import { fail, ok, type Result } from "./result.ts";

/** An entry as a device sends it: the bytes it signed, its signature and its id. */
export interface SignedEntry {
  signed: Bytes;
  sig: Bytes;
  id: Bytes;
}

function seal(
  platform: Platform,
  signName: string,
  log: readonly LoggedEntry[],
  entry: () => DeviceEntry,
): Result<SignedEntry> {
  let signed: Bytes;
  try {
    signed = encodeDeviceEntry(entry());
  } catch {
    // Only the encoding of the caller's values runs here, and it throws only on a value outside its
    // field (a key, an id or a proof of the wrong length, an unknown kind) or a key that takes no
    // seal (a new device's, or a recovery key's): a refusal the caller handles, never an
    // exception thrown across a JSContext's boundary (a future iPhone shell). The package has no
    // `instanceof`.
    return fail("bad-input");
  }
  const sig = platform.sign(signName, signed);
  if (!sig.ok) return sig;
  if (!checkDeviceEntry(platform, log, signed, sig.value).ok) return fail("bad-input");
  return ok({ signed, sig: sig.value, id: signedId(platform, signed) });
}

/** A body that makes a generation, without it. */
type Draft = DeviceBody extends infer B
  ? B extends { reading: Generation }
    ? Omit<B, "reading">
    : never
  : never;

/**
 * `body` at `at` with a new generation: a fresh secret, sealed to the devices active after the entry and
 * to the recovery key, and the block of the `earlier` secrets under it. A device of the log whose receiving key takes
 * no seal gets random bytes of a seal's length; the recovery key, or the device `body` brings in, throws.
 * It checks nothing: a builder checks the entry it signs, and a test builds with it one a log refuses.
 */
export function generated(
  platform: Platform,
  log: readonly LoggedEntry[],
  at: { person?: Bytes; seq: number; prev?: Bytes; signer: Bytes },
  body: Draft,
  earlier: Secrets,
): DeviceEntry {
  const secret = platform.random(32);
  try {
    const reading: Generation = {
      key: platform.secretPublicKey(secret),
      seals: [],
      earlier: writeBlock(platform, secret, earlier),
    };
    const entry = { ...at, ...body, reading } as DeviceEntry;
    const after = [...log, { entry, id: noBytes() }];
    const devices = activeDevices(platform, log);
    reading.seals = recipientsOf(platform, after).map((to) => {
      const sealed = sealSecret(platform, to, readingSealInfo(at, to.id), secret);
      if (sealed.ok) return { to: to.id, ...sealed.value };
      // A stolen app can add such a device, and the log takes it: refusing here would end every later generation, its
      // removal included. No check reads what a seal holds, only whom it is for (keys design 4). The device this entry
      // brings in is refused: it was not in the log before.
      if (!devices.has(idKey(to.id))) throw new RangeError("a receiving key takes no seal");
      return {
        to: to.id,
        enc: platform.random(HYBRID_ENC),
        sealed: platform.random(SEALED_SECRET),
      };
    });
    return entry;
  } finally {
    secret.fill(0);
  }
}

/** The first entry of a log: `device` names itself and the recovery keys, with generation 1 sealed to both. */
export function buildGenesis(
  platform: Platform,
  signName: string,
  device: DeviceKeys,
  recovery: PublicKeys,
): Result<SignedEntry> {
  return seal(platform, signName, [], () =>
    generated(
      platform,
      [],
      { seq: 0, signer: deviceId(platform, device) },
      { kind: "genesis", device, recovery },
      new Map(),
    ),
  );
}

/** The position every later entry takes: the person, the next sequence number and the last id. */
function next(log: readonly LoggedEntry[]) {
  const first = log[0];
  const last = log.at(-1);
  return first && last ? { person: first.id, seq: log.length, prev: last.id } : undefined;
}

/** `signer` adds `device`, which made `proof` once for this log's person, and seals `secret`, the current generation's, to it. */
export function buildAdd(
  platform: Platform,
  signName: string,
  log: readonly LoggedEntry[],
  signer: Bytes,
  device: DeviceKeys,
  proof: Bytes,
  secret: Bytes,
): Result<SignedEntry> {
  const at = next(log);
  if (!at || !isCurrentSecret(platform, log, secret)) return fail("bad-input");
  return seal(platform, signName, log, () => {
    const id = deviceId(platform, device);
    const sealed = sealSecret(platform, device, readingSealInfo(at, id), secret);
    if (!sealed.ok) throw new RangeError("a receiving key takes no seal");
    return { ...at, kind: "add", device, proof, seal: sealed.value, signer };
  });
}

/** `signer` removes `target`, under a new generation. A device never removes itself (keys design 4). */
export function buildRemove(
  platform: Platform,
  signName: string,
  log: readonly LoggedEntry[],
  signer: Bytes,
  target: Bytes,
  earlier: Secrets,
): Result<SignedEntry> {
  const at = next(log);
  if (!at) return fail("bad-input");
  return seal(platform, signName, log, () =>
    generated(platform, log, { ...at, signer }, { kind: "remove", device: target }, earlier),
  );
}

/** `signer`, an app, makes a new generation and changes no device (keys design 4). */
export function buildRenew(
  platform: Platform,
  signName: string,
  log: readonly LoggedEntry[],
  signer: Bytes,
  earlier: Secrets,
): Result<SignedEntry> {
  const at = next(log);
  if (!at) return fail("bad-input");
  return seal(platform, signName, log, () =>
    generated(platform, log, { ...at, signer }, { kind: "renew" }, earlier),
  );
}

/**
 * A reset (security design 5.3), signed with the current recovery key `recovery` whose signing key the
 * platform holds under `signName`: `set` is every device that stays, `newDevice` the one that made `proof`
 * once for this log's person and `replacement` the new recovery key's public keys, when the person chose one.
 * `earlier` is what the recovery key opened.
 */
export function buildReset(
  platform: Platform,
  signName: string,
  log: readonly LoggedEntry[],
  recovery: Bytes,
  set: readonly Bytes[],
  earlier: Secrets,
  newDevice?: { device: DeviceKeys; proof: Bytes },
  replacement?: PublicKeys,
): Result<SignedEntry> {
  const at = next(log);
  if (!at) return fail("bad-input");
  return seal(platform, signName, log, () =>
    generated(
      platform,
      log,
      { ...at, signer: recovery },
      { kind: "reset", set: [...set], newDevice, recovery: replacement },
      earlier,
    ),
  );
}

/**
 * What an add or a remove the app kept does (design 3.6): the app reads its pending entry back to see whether the log holds its
 * effect, and rebuilds an add from its keys and proof. `device` is the id of the device named or removed.
 */
export function readDeviceEntry(
  platform: Platform,
  signed: Bytes,
): Result<{
  kind: "add" | "remove";
  seq: number;
  prev: Bytes;
  signer: Bytes;
  device: Bytes;
  keys?: DeviceKeys;
  proof?: Bytes;
}> {
  const read = decodeDeviceEntry(signed);
  if (!read.ok) return read;
  const e = read.value;
  if (!e.prev || (e.kind !== "add" && e.kind !== "remove")) return fail("bad-input");
  const at = { seq: e.seq, prev: e.prev, signer: e.signer };
  return e.kind === "add"
    ? ok({
        kind: "add",
        ...at,
        device: deviceId(platform, e.device),
        keys: e.device,
        proof: e.proof,
      })
    : ok({ kind: "remove", ...at, device: e.device });
}
