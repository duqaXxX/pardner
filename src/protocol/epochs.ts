import {
  bytesEqual,
  decode,
  HYBRID_ENC,
  isSignature,
  noBytes,
  type Reader,
  refuse,
  sized,
  Writer,
} from "./bytes.ts";
import {
  activeDevices,
  generationAt,
  generationOf,
  idKey,
  isCurrentSecret,
  type LoggedEntry,
  logOf,
} from "./device-log.ts";
import { signedId } from "./ids.ts";
import { type LoggedMember, membersOf } from "./member-log.ts";
import type { Bytes, Platform } from "./platform.ts";
import { fail, ok, type Result } from "./result.ts";

/** How much of a log an entry saw: its length, and the id of the last entry it counted. */
export interface Head {
  length: number;
  last: Bytes;
}

/** The epoch key sealed to one member (keys design 5): to the public key of the generation the entry `generation` of their device log made; HPKE's `enc` and the 48 bytes sealed. */
export interface EpochSeal {
  person: Bytes;
  generation: Bytes;
  enc: Bytes;
  sealed: Bytes;
}

/** An epoch-log entry (design 6.3); `prev` is absent exactly at `seq` 0. */
export interface EpochEntry {
  channel: Bytes;
  seq: number;
  prev?: Bytes | undefined;
  memberHead: Head;
  /** One for each member. */
  seals: EpochSeal[];
  commitment: Bytes;
  signerPerson: Bytes;
  signerDevice: Bytes;
}

/** An entry the log holds: its id is SHA-256 of its signed bytes. */
export interface LoggedEpoch {
  entry: EpochEntry;
  id: Bytes;
}

/** Why an entry may not follow the epochs: `decode` is the structure, the rest are security design 4's rules. */
export type EpochRule =
  "decode" | "heads" | "device" | "signature" | "position" | "prev" | "channel" | "recipients";

export type EpochVerdict = { ok: true; value: LoggedEpoch } | { ok: false; rule: EpochRule };

const SEALED = 48; // a 32-byte key and the 16-byte tag

const writeHead = (w: Writer, h: Head): Writer => {
  if (h.length < 1) throw new RangeError("a head counts one entry at least");
  return w.u64(h.length).b32(h.last);
};
const readHead = (r: Reader): Head => {
  const length = r.u64();
  if (length < 1) refuse();
  return { length, last: r.b32() };
};
function writeSeal(w: Writer, s: EpochSeal): Writer {
  if (!sized(s.enc, HYBRID_ENC) || !sized(s.sealed, SEALED))
    throw new RangeError("not a seal of an epoch key");
  return w.b32(s.person).b32(s.generation).raw(s.enc).raw(s.sealed);
}
const readSeal = (r: Reader): EpochSeal => ({
  person: r.b32(),
  generation: r.b32(),
  enc: r.raw(HYBRID_ENC),
  sealed: r.raw(SEALED),
});

/** The signed bytes of an entry, label first, signature excluded; a value outside its field throws. */
export function encodeEpochEntry(e: EpochEntry): Bytes {
  if ((e.seq === 0) !== (e.prev === undefined))
    throw new RangeError("seq 0 has no prev; any other epoch has one");
  if (e.seals.length === 0) throw new RangeError("an epoch has members");
  const w = new Writer().label("epoch-entry").b32(e.channel).u64(e.seq);
  writeHead(
    w.opt(e.prev, (x, v) => x.b32(v)),
    e.memberHead,
  );
  w.set(e.seals, (s) => s.person, writeSeal);
  return w.b32(e.commitment).b32(e.signerPerson).b32(e.signerDevice).bytes();
}

/** Reads an entry; a head of no entries and no member are refused. */
export function decodeEpochEntry(bytes: Bytes): Result<EpochEntry> {
  return decode(bytes, (r) => {
    r.label("epoch-entry");
    const channel = r.b32();
    const seq = r.u64();
    const prev = r.opt((x) => x.b32());
    if ((seq === 0) !== (prev === undefined)) refuse();
    const memberHead = readHead(r);
    const seals = r.set(readSeal, (s) => s.person);
    if (seals.length === 0) refuse();
    const [commitment, signerPerson, signerDevice] = [r.b32(), r.b32(), r.b32()];
    return {
      channel,
      seq,
      prev,
      memberHead,
      seals,
      commitment,
      signerPerson,
      signerDevice,
    };
  });
}

/** The HPKE `info` of a seal: its label, the channel, the epoch before and the recipient, the entry that made the generation. */
export const epochSealInfo = (channel: Bytes, prev: Bytes | undefined, recipient: Bytes): Bytes =>
  new Writer()
    .label("epoch-seal")
    .b32(channel)
    .opt(prev, (x, v) => x.b32(v))
    .b32(recipient)
    .bytes();

/** HKDF of the 32-byte epoch key under the commitment label, the channel and the epoch before. */
export function epochCommitment(
  platform: Platform,
  channel: Bytes,
  prev: Bytes | undefined,
  key: Bytes,
): Bytes {
  if (!sized(key, 32)) throw new RangeError("an epoch key is 32 bytes");
  const info = new Writer()
    .label("commit")
    .b32(channel)
    .opt(prev, (x, v) => x.b32(v));
  return platform.hkdf(key, info.bytes(), 32);
}

/** Seals the epoch key to one member's generation, whose public key is `receiving`; both ids are in the seal, the generation in its `info`. */
export function sealEpochKey(
  platform: Platform,
  channel: Bytes,
  prev: Bytes | undefined,
  to: { person: Bytes; generation: Bytes },
  receiving: Bytes,
  key: Bytes,
): Result<EpochSeal> {
  if (!sized(key, 32)) throw new RangeError("an epoch key is 32 bytes");
  const sealed = platform.hpkeSeal(
    receiving,
    epochSealInfo(channel, prev, to.generation),
    noBytes(),
    key,
  );
  return sealed.ok ? ok({ ...to, ...sealed.value }) : sealed;
}

/** The seal of `person` in an entry: one for each member. */
export const sealOf = (e: EpochEntry, person: Bytes): EpochSeal | undefined =>
  e.seals.find((s) => bytesEqual(s.person, person));

/**
 * Opens the seal of `person` in an entry a check gave back, with the reading secret of the generation it names (`secretOf`,
 * which gives none for one not held), and returns the key only if it matches the entry's commitment (security design 5.7); a
 * mismatch is `open-failed` and says no more.
 */
export function openEpochSeal(
  platform: Platform,
  secretOf: (generation: Bytes) => Bytes | undefined,
  epoch: LoggedEpoch,
  person: Bytes,
): Result<Bytes> {
  const e = epoch.entry;
  const seal = sealOf(e, person);
  const secret = seal && secretOf(seal.generation);
  if (!seal || !secret) return fail("open-failed");
  const info = epochSealInfo(e.channel, e.prev, seal.generation);
  const opened = platform.secretOpen(secret, seal.enc, info, noBytes(), seal.sealed);
  if (!opened.ok) return fail("open-failed"); // whatever the platform said: no more is told of which check failed
  const match = bytesEqual(
    epochCommitment(platform, e.channel, e.prev, opened.value),
    e.commitment,
  );
  return match ? opened : fail("open-failed");
}

/** `log` cut to the first `head.length` entries, if the entry `head` names is the one it holds there. */
export function cut<T extends { id: Bytes }>(log: readonly T[], head: Head): T[] | undefined {
  const there = Array.isArray(log) ? log[head.length - 1] : undefined;
  return there && bytesEqual(there.id, head.last) ? log.slice(0, head.length) : undefined;
}

/** Whether an entry names each member's current generation, as `devices` stand (keys design 5): what the relay asks of a new epoch, and a reader of one at its place. */
export function atGenerations(
  e: EpochEntry,
  devices: readonly (readonly LoggedEntry[])[],
): boolean {
  return e.seals.every((s) => {
    const current = generationOf(logOf(devices, s.person) ?? []);
    return current !== undefined && bytesEqual(current.id, s.generation);
  });
}

/**
 * Whether `signed` with `signature` may follow `epochs` (security design 4): the structure, its
 * position and `prev`, the head of the member log and each member's generation, the signer's device,
 * the signature, then the channel. `members` and `devices` (each person's device log) are checked entries; `members` may
 * be longer than the entry's head, which cuts it, and the device logs are those at the entry's place:
 * its signer is active in them. An entry holds one seal for each member at that head, to a
 * generation their log holds (`atGenerations` says whether it is the current one). Each failure names
 * its rule; nothing throws on another party's bytes.
 */
export function checkEpochEntry(
  platform: Platform,
  epochs: readonly LoggedEpoch[],
  members: readonly LoggedMember[],
  devices: readonly (readonly LoggedEntry[])[],
  signed: Bytes,
  signature: Bytes,
): EpochVerdict {
  const decoded = decodeEpochEntry(signed);
  const refused = (rule: EpochRule): EpochVerdict => ({ ok: false, rule });
  if (!decoded.ok) return refused("decode");
  const e = decoded.value;
  // Before the heads and recipients, as the model: an entry that lost its place is told so, not refused (another device was first).
  if (e.seq !== epochs.length) return refused("position");
  const last = epochs.at(-1);
  if (last && !(e.prev && bytesEqual(e.prev, last.id))) return refused("prev");
  const atMembers = cut(members, e.memberHead);
  if (!atMembers) return refused("heads");
  const persons = membersOf(atMembers);
  if (e.seals.length !== persons.size || !e.seals.every((s) => persons.has(idKey(s.person))))
    return refused("recipients");
  const named = e.seals.every((s) => generationAt(logOf(devices, s.person) ?? [], s.generation));
  if (!named) return refused("heads");
  const signerLog = persons.has(idKey(e.signerPerson)) ? logOf(devices, e.signerPerson) : undefined;
  const signer = signerLog && activeDevices(platform, signerLog).get(idKey(e.signerDevice));
  if (!signer) return refused("device");
  if (!isSignature(signature) || !platform.verify(signer.signing, signed, signature))
    return refused("signature");
  if (!bytesEqual(e.channel, (members[0] as LoggedMember).id)) return refused("channel");
  return { ok: true, value: { entry: e, id: signedId(platform, signed) } };
}

/**
 * The next epoch of a channel at the logs a device holds (security design 5.7): the member head, a
 * fresh key from the platform sealed to the current generation of each log in `logs`, and the
 * commitment. The key is returned to `buildEpoch` alone, which drops it: no caller
 * of the package holds an epoch key it did not read back.
 */
function draftEpoch(
  platform: Platform,
  members: readonly LoggedMember[],
  epochs: readonly LoggedEpoch[],
  logs: readonly (readonly LoggedEntry[])[],
  signer: { person: Bytes; device: Bytes },
): Result<{ entry: EpochEntry; key: Bytes }> {
  const channel = (members[0] as LoggedMember).id;
  const prev = epochs.at(-1)?.id;
  const key = platform.random(32);
  const seals: EpochSeal[] = [];
  for (const log of logs) {
    const current = generationOf(log);
    if (!current) return fail("bad-input");
    const to = { person: (log[0] as LoggedEntry).id, generation: current.id };
    const sealed = sealEpochKey(platform, channel, prev, to, current.key, key);
    if (!sealed.ok) return sealed;
    seals.push(sealed.value);
  }
  const entry: EpochEntry = {
    channel,
    seq: epochs.length,
    prev,
    memberHead: { length: members.length, last: (members.at(-1) as LoggedMember).id },
    seals,
    commitment: epochCommitment(platform, channel, prev, key),
    signerPerson: signer.person,
    signerDevice: signer.device,
  };
  return ok({ entry, key });
}

/**
 * Builds and signs the next epoch entry of the channel `members` log, with `devices` the logs of
 * its members (checked entries). It fails, as a value, when a member's log is missing, when `secret` is not the current
 * reading secret of the signer's person (a device that could not open its own seal would start another epoch without end,
 * keys design 5) or a seal cannot be made; the relay refuses an entry built at heads that moved (result 2), and the caller
 * reads again and builds anew.
 */
export function buildEpoch(
  platform: Platform,
  members: readonly LoggedMember[],
  epochs: readonly LoggedEpoch[],
  devices: readonly (readonly LoggedEntry[])[],
  signer: { person: Bytes; device: Bytes; sign: string; secret: Bytes | undefined },
): Result<{ signed: Bytes; sig: Bytes; entry: EpochEntry }> {
  const persons = membersOf(members);
  const logs = devices.filter((l) => l[0] && persons.has(idKey(l[0].id)));
  const owners = new Set(logs.map((l) => idKey((l[0] as LoggedEntry).id)));
  if (persons.size === 0 || logs.length !== persons.size || owners.size !== persons.size)
    return fail("bad-input"); // every member's log once
  if (!isCurrentSecret(platform, logOf(logs, signer.person) ?? [], signer.secret))
    return fail("bad-input");
  const drafted = draftEpoch(platform, members, epochs, logs, signer);
  if (!drafted.ok) return drafted;
  const signed = encodeEpochEntry(drafted.value.entry);
  const sig = platform.sign(signer.sign, signed);
  return sig.ok ? ok({ signed, sig: sig.value, entry: drafted.value.entry }) : sig;
}

export type StartReason = "no-epoch" | "closed" | "no-key" | "rollover";

/**
 * Why a device that has read a channel to its end starts the next epoch (security design 5.4 and
 * 5.7), or `undefined` when it has nothing to do: the channel has none, it is closed, the device
 * holds no key of the current one (its own seal failed the commitment), or a sender's counter is at
 * its limit (`rollover`). No age ends an epoch.
 */
export function whyStart(
  view: { open: boolean; epochs: readonly LoggedEpoch[]; key: Bytes | undefined },
  rollover: boolean,
): StartReason | undefined {
  if (!view.epochs.length) return "no-epoch";
  if (!view.open) return "closed";
  if (!view.key) return "no-key";
  return rollover ? "rollover" : undefined;
}
