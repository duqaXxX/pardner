import {
  bytesEqual,
  decode,
  HYBRID_ENC,
  isPublicKey,
  isSignature,
  KEM_KEY,
  RECEIVING_KEY,
  type Reader,
  refuse,
  SIGNING_KEY,
  sized,
  Writer,
} from "./bytes.ts";
import { deviceId, recoveryKeyId, signedId } from "./ids.ts";
import type { Bytes, Platform } from "./platform.ts";
import type { Result } from "./result.ts";

/** The public keys of a device or of a recovery key (design 6.1): ML-DSA-65 to sign, MLKEM768-P256 to receive. */
export interface PublicKeys {
  signing: Bytes;
  receiving: Bytes;
}
export interface DeviceKeys extends PublicKeys {
  kind: "app" | "bot";
  /** A bot's message key, P-256; an app has none and signs everything with `signing` (keys design 3). */
  message?: Bytes | undefined;
}

/** Whether `k` holds both public keys at their length. */
export const shapedKeys = (k: Partial<PublicKeys> | undefined): boolean =>
  sized(k?.signing, SIGNING_KEY) && sized(k?.receiving, RECEIVING_KEY);
/** `shapedKeys`, with the message key that a bot has and an app has not. */
export const shapedDevice = (d: DeviceKeys): boolean =>
  shapedKeys(d) && (d.kind === "bot" ? isPublicKey(d.message) : d.message === undefined);

/** A reading secret sealed to one key: the hybrid seal's `enc` and 48 bytes. */
export interface ReadingSeal {
  enc: Bytes;
  sealed: Bytes;
}
/**
 * The generation of its person's reading key that an entry makes (keys design 4): the public key, one seal of the secret
 * for each device active after the entry and for the current recovery key, by their ids, and the block of the earlier
 * secrets, encrypted under the new one (`generations.ts`).
 */
export interface Generation {
  key: Bytes;
  seals: (ReadingSeal & { to: Bytes })[];
  earlier: Bytes;
}

/** A device-log entry (design 6.1); `person` and `prev` are absent exactly at `seq` 0. */
export type DeviceEntry = {
  person?: Bytes | undefined;
  seq: number;
  prev?: Bytes | undefined;
  signer: Bytes;
} & DeviceBody;

/** What an entry does, by its kind. Every kind but `add` makes a generation; an `add` seals the current secret to its device. */
export type DeviceBody =
  | { kind: "genesis"; device: DeviceKeys; recovery: PublicKeys; reading: Generation }
  | { kind: "add"; device: DeviceKeys; proof: Bytes; seal: ReadingSeal }
  | { kind: "remove"; device: Bytes; reading: Generation }
  | {
      kind: "reset";
      set: Bytes[];
      newDevice?: { device: DeviceKeys; proof: Bytes } | undefined; // the new device and its proof of possession
      recovery?: PublicKeys | undefined;
      reading: Generation;
    }
  | { kind: "renew"; reading: Generation };

/** An entry the log holds: its id is SHA-256 of its signed bytes (the entry's signature is not part of it, a new device's proof is). */
export interface LoggedEntry {
  entry: DeviceEntry;
  id: Bytes;
}

/** Why an entry may not follow a log: `decode` is the structure, the rest are security design 4's rules. */
export type DeviceRule =
  | "decode"
  | "signature"
  | "proof"
  | "authority"
  | "position"
  | "prev"
  | "person"
  | "genesis"
  | "set"
  | "key named"
  | "seals";

export type DeviceVerdict = { ok: true; value: LoggedEntry } | { ok: false; rule: DeviceRule };

const KINDS = ["genesis", "add", "remove", "reset", "renew"] as const;
const writeKeys = (w: Writer, k: PublicKeys) => w.signingKey(k.signing).receivingKey(k.receiving);
/** `D`: a device's kind byte, then its two public keys and, for a bot, its message key. */
export function writeDevice(w: Writer, d: DeviceKeys): Writer {
  if (d.kind !== "app" && d.kind !== "bot") throw new RangeError("a device is an app or a bot");
  if ((d.message === undefined) !== (d.kind === "app"))
    throw new RangeError("a bot has a message key, an app none");
  writeKeys(w.u8(d.kind === "app" ? 1 : 2), d);
  return d.message ? w.pk(d.message) : w;
}
const readKeys = (r: Reader): PublicKeys => ({
  signing: r.signingKey(),
  receiving: r.receivingKey(),
});
export function readDevice(r: Reader): DeviceKeys {
  const kind = r.u8();
  if (kind !== 1 && kind !== 2) refuse();
  const keys = readKeys(r);
  return kind === 1 ? { kind: "app", ...keys } : { kind: "bot", ...keys, message: r.pk() };
}

export const SEALED_SECRET = 48;
const writeSeal = (w: Writer, seal: ReadingSeal) => {
  if (!sized(seal.enc, HYBRID_ENC) || !sized(seal.sealed, SEALED_SECRET))
    throw new RangeError("not a seal of a secret");
  return w.raw(seal.enc).raw(seal.sealed);
};
const readSeal = (r: Reader): ReadingSeal => ({
  enc: r.raw(HYBRID_ENC),
  sealed: r.raw(SEALED_SECRET),
});
const writeGeneration = (w: Writer, g: Generation) =>
  w
    .receivingKey(g.key)
    .set(
      g.seals,
      (seal) => seal.to,
      (x, seal) => writeSeal(x.b32(seal.to), seal),
    )
    .var(g.earlier);
const readGeneration = (r: Reader): Generation => ({
  key: r.receivingKey(),
  seals: r.set(
    (x) => ({ to: x.b32(), ...readSeal(x) }),
    (seal) => seal.to,
  ),
  earlier: r.var(),
});

/**
 * What a new device signs with its own signing key to prove it holds it (design 6.1): the person id
 * of the log it joins and the device as an entry writes it, all its public keys. Make the proof once
 * and reuse it on every retry of the entry: a signature is randomized, so a new proof gives the
 * entry another id.
 */
export function encodeDevicePossession(person: Bytes, device: DeviceKeys): Bytes {
  return writeDevice(new Writer().label("device-possession").b32(person), device).bytes();
}

/** The signed bytes of an entry, label first, signature excluded; a value outside its field throws. */
export function encodeDeviceEntry(e: DeviceEntry): Bytes {
  const first = e.seq === 0;
  if (
    (e.kind === "genesis") !== first ||
    (e.person === undefined) !== first ||
    (e.prev === undefined) !== first
  )
    throw new RangeError(
      "seq 0 is genesis and has no person and no prev; any other entry has both",
    );
  const w = new Writer().label("device-entry");
  w.opt(e.person, (x, v) => x.b32(v)).u64(e.seq);
  w.opt(e.prev, (x, v) => x.b32(v)).u8(KINDS.indexOf(e.kind));
  if (e.kind === "genesis") writeKeys(writeDevice(w, e.device), e.recovery);
  if (e.kind === "add") writeSeal(writeDevice(w, e.device).proof(e.proof), e.seal);
  if (e.kind === "remove") w.b32(e.device);
  if (e.kind === "reset") {
    w.set(
      e.set,
      (id) => id,
      (x, id) => x.b32(id),
    );
    w.opt(e.newDevice, (x, n) => writeDevice(x, n.device).proof(n.proof)).opt(
      e.recovery,
      writeKeys,
    );
  }
  if (e.kind !== "add") writeGeneration(w, e.reading);
  return w.b32(e.signer).bytes();
}

/** Reads an entry; `seq` 0 is genesis and has no person and no prev, any other entry has both. */
export function decodeDeviceEntry(bytes: Bytes): Result<DeviceEntry> {
  return decode(bytes, (r) => {
    r.label("device-entry");
    const person = r.opt((x) => x.b32());
    const seq = r.u64();
    const prev = r.opt((x) => x.b32());
    const kind = KINDS[r.u8()];
    if (kind === undefined || (kind === "genesis") !== (seq === 0)) refuse();
    if ((person === undefined) !== (seq === 0) || (prev === undefined) !== (seq === 0)) refuse();
    const read = (): DeviceBody => {
      if (kind === "genesis")
        return { kind, device: readDevice(r), recovery: readKeys(r), reading: readGeneration(r) };
      if (kind === "add")
        return { kind, device: readDevice(r), proof: r.proof(), seal: readSeal(r) };
      if (kind === "remove") return { kind, device: r.b32(), reading: readGeneration(r) };
      if (kind === "renew") return { kind, reading: readGeneration(r) };
      const set = r.set(
        (x) => x.b32(),
        (id) => id,
      );
      const newDevice = r.opt((x) => ({ device: readDevice(x), proof: x.proof() }));
      return { kind, set, newDevice, recovery: r.opt(readKeys), reading: readGeneration(r) };
    };
    const body = read();
    return { person, seq, prev, ...body, signer: r.b32() } as DeviceEntry;
  });
}

/** The 256 one-character strings a byte becomes: a table and a loop cost about a sixth of an array and a string for each byte (paged history design, B1). */
const CHARS = Array.from({ length: 256 }, (_, b) => String.fromCharCode(b));

/** A byte string as a map key: one character a byte. */
export function idKey(id: Bytes): string {
  let key = "";
  for (let i = 0; i < id.length; i++) key += CHARS[id[i] as number];
  return key;
}

/** Whether any key of `keys` equals another of `keys`, or one in `before` (security design 4: a key is named once). */
const reused = (keys: readonly Bytes[], before: readonly Bytes[]) =>
  keys.some(
    (k, i) =>
      before.some((b) => bytesEqual(k, b)) || keys.slice(i + 1).some((o) => bytesEqual(k, o)),
  );
// Each half of a hybrid key apart: a P-256 half is never also a bot's message key (keys design 3).
const halves = (key: Bytes) => [key.subarray(0, KEM_KEY), key.subarray(KEM_KEY)];
const keysOf = (...named: ((PublicKeys & Pick<DeviceKeys, "message">) | undefined)[]) =>
  named.flatMap((k) =>
    k ? [k.signing, ...halves(k.receiving), ...(k.message ? [k.message] : [])] : [],
  );

/** Who is active, who was removed and which recovery key is current, after a log (design 6.1). */
interface State {
  devices: Map<string, DeviceKeys>; // every device the log ever named, by id
  active: Set<string>;
  removed: Set<string>;
  recoveries: Map<string, PublicKeys>; // every recovery key it ever named, by id
  recovery: string;
  readingKeys: Bytes[]; // every public reading key it ever named
}

function stateOf(platform: Platform, log: readonly LoggedEntry[]): State {
  const s: State = {
    devices: new Map(),
    active: new Set(),
    removed: new Set(),
    recoveries: new Map(),
    recovery: "",
    readingKeys: [],
  };
  const device = (d: DeviceKeys) => {
    const id = idKey(deviceId(platform, d));
    s.devices.set(id, d);
    s.active.add(id);
    return id;
  };
  const recovery = (k: PublicKeys) => {
    s.recovery = idKey(recoveryKeyId(platform, k));
    s.recoveries.set(s.recovery, k);
  };
  for (const { entry: e } of log) {
    if (e.kind !== "add") s.readingKeys.push(e.reading.key);
    if (e.kind === "genesis") {
      device(e.device);
      recovery(e.recovery);
    }
    if (e.kind === "add") device(e.device);
    if (e.kind === "remove") {
      s.active.delete(idKey(e.device));
      s.removed.add(idKey(e.device));
    }
    if (e.kind === "reset") {
      if (e.newDevice) device(e.newDevice.device);
      const keep = new Set(e.set.map(idKey));
      for (const id of [...s.active])
        if (!keep.has(id)) {
          s.active.delete(id);
          s.removed.add(id);
        }
      for (const id of keep) s.active.add(id);
      if (e.recovery) recovery(e.recovery);
    }
  }
  return s;
}

/** The devices active after a log of checked entries, by `idKey` of their ids, with their keys. */
export function activeDevices(
  platform: Platform,
  log: readonly LoggedEntry[],
): Map<string, DeviceKeys> {
  const s = stateOf(platform, log);
  return new Map([...s.active].map((id) => [id, s.devices.get(id) as DeviceKeys]));
}

// A reader judges each message of a page against its sender's log at its place: folded once for each cut. A log only
// grows, and a rewind brings a new array (the weak key).
const foldedOnce = (fold: typeof activeDevices) => {
  const folded = new WeakMap<readonly LoggedEntry[], Map<number, Map<string, DeviceKeys>>>();
  return (
    platform: Platform,
    log: readonly LoggedEntry[],
    length: number,
  ): Map<string, DeviceKeys> => {
    const cuts = folded.get(log) ?? new Map<number, Map<string, DeviceKeys>>();
    folded.set(log, cuts);
    const known = cuts.get(length);
    if (known) return known;
    const set = fold(platform, log.slice(0, length));
    cuts.set(length, set);
    return set;
  };
};
/** `activeDevices` of the first `length` entries. */
export const activeAt = foldedOnce(activeDevices);
/** `namedDevices` of the first `length` entries. */
export const namedAt = foldedOnce(namedDevices);

/** The log of `person` among `devices`, each a person's device log. */
export const logOf = (devices: readonly (readonly LoggedEntry[])[], person: Bytes) =>
  devices.find((l) => l[0] && bytesEqual(l[0].id, person));

/** The generation that the entry `id` of `log` made, and where the log holds it: every entry but an `add` makes one. */
export function generationAt(
  log: readonly LoggedEntry[],
  id: Bytes,
): { at: number; reading: Generation } | undefined {
  const at = log.findIndex((e) => bytesEqual(e.id, id));
  const entry = log[at]?.entry;
  return entry && entry.kind !== "add" ? { at, reading: entry.reading } : undefined;
}

/**
 * Who writes under the generation that the entry `generation` of `log` made (keys design 5), at a place where the log held
 * `length` entries: the devices active then, and none once the next generation was made. With no place (`length` absent),
 * everyone who wrote under it. Within a generation devices are only added. None before the generation was made; `undefined`
 * for a log that does not hold it.
 */
export function writersOf(
  platform: Platform,
  log: readonly LoggedEntry[],
  generation: Bytes,
  length?: number,
): ReadonlyMap<string, DeviceKeys> | undefined {
  const made = generationAt(log, generation)?.at;
  if (made === undefined) return undefined;
  const held = Math.min(length ?? log.length, log.length);
  if (made >= held) return new Map();
  let end = made + 1;
  while (end < held && log[end]?.entry.kind === "add") end++;
  return length !== undefined && end < held ? new Map() : activeAt(platform, log, end);
}

/** The recovery key after a log: the last one a genesis or a reset named (design 6.1). */
export function currentRecovery(
  platform: Platform,
  log: readonly LoggedEntry[],
): PublicKeys | undefined {
  const s = stateOf(platform, log);
  return s.recoveries.get(s.recovery);
}

/** The id of the recovery key after a log; `undefined` where `currentRecovery` is. */
export function currentRecoveryId(
  platform: Platform,
  log: readonly LoggedEntry[],
): Bytes | undefined {
  const key = currentRecovery(platform, log);
  return key && recoveryKeyId(platform, key);
}

/** Every device a log ever named, removed ones included, by `idKey` of their ids, with their keys. */
export function namedDevices(
  platform: Platform,
  log: readonly LoggedEntry[],
): Map<string, DeviceKeys> {
  return stateOf(platform, log).devices;
}

/** One fold of a log: its active devices, every device and recovery key it ever named (by `idKey` of their ids), and its current recovery key. */
export function foldLog(platform: Platform, log: readonly LoggedEntry[]) {
  const s = stateOf(platform, log);
  return {
    active: new Map([...s.active].map((id) => [id, s.devices.get(id) as DeviceKeys])),
    named: s.devices,
    recoveries: s.recoveries,
    recovery: s.recoveries.get(s.recovery),
  };
}

/** Who a generation is sealed to after a log (keys design 4): its active devices and its current recovery key, with their receiving keys. */
export function recipientsOf(
  platform: Platform,
  log: readonly LoggedEntry[],
): { id: Bytes; receiving: Bytes }[] {
  const s = stateOf(platform, log);
  const recovery = s.recoveries.get(s.recovery);
  const devices = [...s.active].map((k) => s.devices.get(k) as DeviceKeys);
  return [
    ...devices.map((d) => ({ id: deviceId(platform, d), receiving: d.receiving })),
    ...(recovery ? [{ id: recoveryKeyId(platform, recovery), receiving: recovery.receiving }] : []),
  ];
}

/** The current generation of a log: the entry that made it, the last one that is no `add`, with its public key. */
export function generationOf(log: readonly LoggedEntry[]): { id: Bytes; key: Bytes } | undefined {
  for (let i = log.length - 1; i >= 0; i--) {
    const { entry, id } = log[i] as LoggedEntry;
    if (entry.kind !== "add") return { id, key: entry.reading.key };
  }
  return undefined;
}

/** Whether `secret` is the one of the log's current generation, by its public key (keys design 5). */
export function isCurrentSecret(
  platform: Platform,
  log: readonly LoggedEntry[],
  secret: Bytes | undefined,
): boolean {
  const current = generationOf(log);
  return !!current && !!secret && bytesEqual(platform.secretPublicKey(secret), current.key);
}

/**
 * Whether `signed` with `signature` may follow `log` (security design 4): the structure, then the
 * signature, then the proof of possession of a new device, then the rules, in that order; no field
 * is acted on before the signature verifies.
 * Each failure names its rule; nothing throws on another party's bytes.
 */
export function checkDeviceEntry(
  platform: Platform,
  log: readonly LoggedEntry[],
  signed: Bytes,
  signature: Bytes,
): DeviceVerdict {
  const decoded = decodeDeviceEntry(signed);
  if (!decoded.ok) return { ok: false, rule: "decode" };
  const e = decoded.value;
  const s = stateOf(platform, log);
  const signerKey =
    e.kind === "genesis"
      ? e.device.signing
      : (s.devices.get(idKey(e.signer)) ?? s.recoveries.get(idKey(e.signer)))?.signing;
  if (!signerKey) return { ok: false, rule: "authority" };
  if (!isSignature(signature) || !platform.verify(signerKey, signed, signature))
    return { ok: false, rule: "signature" };
  const fail = (rule: DeviceRule): DeviceVerdict => ({ ok: false, rule });
  const proven = e.kind === "add" ? e : e.kind === "reset" ? e.newDevice : undefined;
  if (
    proven &&
    !platform.verify(
      proven.device.signing,
      encodeDevicePossession(e.person as Bytes, proven.device),
      proven.proof,
    )
  )
    return fail("proof");
  if (e.seq !== log.length) return fail("position");
  const first = log[0];
  const logged = { entry: e, id: signedId(platform, signed) };
  // Who opens the new generation: exactly the devices active after it and the recovery key, under a key not named before.
  const generation = (): DeviceVerdict => {
    if (e.kind === "add") return { ok: true, value: logged };
    const after = [...log, logged];
    const want = recipientsOf(platform, after).map((to) => idKey(to.id));
    const sealed = e.reading.seals.map((seal) => idKey(seal.to));
    if (want.length !== sealed.length || !want.every((id) => sealed.includes(id)))
      return fail("seals");
    const named = [...s.readingKeys.flatMap(halves)];
    const holders = [...s.devices.values(), ...s.recoveries.values()];
    const added =
      e.kind === "genesis"
        ? [e.device, e.recovery]
        : e.kind === "reset"
          ? [e.newDevice?.device, e.recovery]
          : [];
    return reused(halves(e.reading.key), [...named, ...keysOf(...holders, ...added)])
      ? fail("key named")
      : { ok: true, value: logged };
  };
  if (e.kind === "genesis") {
    return bytesEqual(e.signer, deviceId(platform, e.device)) &&
      !reused(keysOf(e.device, e.recovery), [])
      ? generation()
      : fail("genesis");
  }
  const last = log.at(-1) as LoggedEntry;
  if (!e.prev || !bytesEqual(e.prev, last.id)) return fail("prev");
  if (!e.person || !first || !bytesEqual(e.person, first.id)) return fail("person");
  const signer = idKey(e.signer);
  const before = [
    ...keysOf(...s.devices.values(), ...s.recoveries.values()),
    ...s.readingKeys.flatMap(halves),
  ];
  const rule = ((): DeviceRule | null => {
    // Only an active app enrols or removes a device: a bot's key sits on a machine that runs an agent.
    const app = s.active.has(signer) && s.devices.get(signer)?.kind === "app";
    if (e.kind === "add") {
      const id = idKey(deviceId(platform, e.device));
      if (!app || s.active.has(id) || s.removed.has(id)) return "authority";
      return reused(keysOf(e.device), before) ? "key named" : null;
    }
    // Nobody removes themselves: who writes the entry knows the new secret (keys design 4).
    if (e.kind === "remove") {
      const target = idKey(e.device);
      return app && s.active.has(target) && target !== signer ? null : "authority";
    }
    if (e.kind === "renew") return app ? null : "authority";
    if (signer !== s.recovery) return "authority";
    const named = e.newDevice ? idKey(deviceId(platform, e.newDevice.device)) : "";
    const set = e.set.map(idKey);
    if (set.length === 0 || (e.newDevice && !set.includes(named))) return "set";
    for (const d of set) if (s.removed.has(d) || (!s.active.has(d) && d !== named)) return "set";
    return reused(keysOf(e.newDevice?.device, e.recovery), before) ? "key named" : null;
  })();
  return rule ? fail(rule) : generation();
}
