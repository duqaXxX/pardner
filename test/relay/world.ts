/**
 * Real keys, entries, epochs and messages for the tests of the relay's duties: every item is
 * signed by the platform and checked by the package, and only the relay's own check is under test.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Code } from "../../src/protocol/codes.ts";
import { type Deletion, encodeDeletion } from "../../src/protocol/deletion.ts";
import { buildGenesis, generated } from "../../src/protocol/device-builders.ts";
import {
  checkDeviceEntry,
  type DeviceEntry,
  type DeviceKeys,
  encodeDeviceEntry,
  idKey,
  type LoggedEntry,
  type PublicKeys,
} from "../../src/protocol/device-log.ts";
import {
  buildEpoch,
  type EpochEntry,
  encodeEpochEntry,
  openEpochSeal,
  sealEpochKey,
} from "../../src/protocol/epochs.ts";
import {
  type Opener,
  readingSealInfo,
  type Secrets,
  sealSecret,
  secretsOf,
} from "../../src/protocol/generations.ts";
import { deviceId, recoveryKeyId } from "../../src/protocol/ids.ts";
import { head } from "../../src/protocol/items.ts";
import { encodeMemberEntry, type MemberEntry } from "../../src/protocol/member-log.ts";
import { type MessageHeader, sealMessage } from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { relayKeys } from "../../src/relay/directory.ts";
import type { Journal } from "../../src/relay/journal.ts";
import { type Conn, type Fetched, type Read, Sequence } from "../../src/relay/sequence.ts";
import { makeProof } from "../protocol/proof.ts";
import { tempDirSync } from "../support/temp.ts";
import { fakeSeam, makeRelayDir, openAppending, platform } from "./support.ts";

let counter = 0;
export const fill = (n: number, length = 32): Bytes => new Uint8Array(length).fill(n);
/** A message's name told by a number of any size, where `fill` has 256. */
export const numbered = (n: number): Bytes => {
  const name = new Uint8Array(16);
  new DataView(name.buffer).setUint32(0, n);
  return name;
};

/** Every key `keyed` made, under each id a seal may name it by: what reads a log's generations. */
const openers: Opener[] = [];
/** The reading secrets of a person's `log`, opened with the keys the tests made (keys design 4). */
export const secretsOfLog = (log: readonly LoggedEntry[]): Secrets =>
  secretsOf(platform, log, openers);
/** The secret of the generation `log` is in. */
export function secretOfLog(log: readonly LoggedEntry[]): Bytes {
  const made = log.findLast((e) => e.entry.kind !== "add") as LoggedEntry;
  const secret = secretsOfLog(log).get(idKey(made.id));
  assert.ok(secret, "no key of the tests opens the log's generation");
  return secret;
}

/**
 * A device or a recovery key: a signing and a receiving key the platform holds, by name (`name` when a script names it); a
 * bot holds a third, which signs its messages.
 */
export function keyed(kind: "app" | "bot" = "app", name = `relay.${counter++}`) {
  const signing = platform.makeKeyPair(`${name}.s`, "sign");
  const receiving = platform.makeKeyPair(`${name}.r`, "receive");
  assert.ok(signing.ok && receiving.ok, `the key ${name} is already held`);
  const keys = { signing: signing.value, receiving: receiving.value };
  let message: Bytes | undefined;
  if (kind === "bot") {
    const made = platform.makeKeyPair(`${name}.m`, "p256-sign");
    assert.ok(made.ok, `the key ${name} is already held`);
    message = made.value;
  }
  const device: DeviceKeys = { kind, ...keys, ...(message && { message }) };
  const id = deviceId(platform, device);
  const recoveryId = recoveryKeyId(platform, keys);
  openers.push({ id, receiving: `${name}.r` }, { id: recoveryId, receiving: `${name}.r` });
  return {
    sign: `${name}.s`,
    /** The name its messages are signed under: its device's key, or a bot's message key. */
    messageSign: message ? `${name}.m` : `${name}.s`,
    keys,
    device,
    id,
    recoveryId,
  };
}
export type Keyed = ReturnType<typeof keyed>;

/** `bytes` signed by `by`: what a `submit` frame carries. */
export function signedBy(by: Keyed, bytes: Bytes, name = by.sign) {
  const sig = platform.sign(name, bytes);
  assert.ok(sig.ok);
  return { signed: bytes, sig: sig.value };
}

/** A message `by` sends, signed: with its device's key, or a bot's message key. */
export const sentBy = (by: Keyed, bytes: Bytes) => signedBy(by, bytes, by.messageSign);

/**
 * A deletion signed by `by`, as a `submit` frame carries it: of its targets, or of the channel when there are none.
 * `signer` and `scope` follow from `by` and the targets unless `d` says otherwise.
 */
export function signedDeletion(
  by: Keyed,
  d: Pick<Deletion, "channel" | "signerPerson" | "name" | "targets"> & Partial<Deletion>,
) {
  const scope = d.targets.length > 0 ? "messages" : "channel";
  return signedBy(by, encodeDeletion({ signer: by.id, scope, ...d }));
}

/** A person: a first device, a recovery key, and the entries that extend its log as the relay holds it. */
export function person(first = keyed(), recovery = keyed()) {
  const genesis = built(buildGenesis(platform, first.sign, first.device, recovery.keys));
  const id = platform.sha256(genesis.signed);
  return {
    first,
    recovery,
    id,
    genesis,
    conn: (device = first): Conn => ({ person: id, device: device.id }),
    /**
     * The entry at `log`'s end that `body` asks for, signed by `by` (the first device, or the recovery key for a reset), with
     * its generation or its seal; unlike a builder of the package, it signs an entry a log refuses too.
     */
    entry(log: readonly LoggedEntry[], body: Record<string, unknown>, by = first) {
      const b = body as EntryBody;
      const signer = by === recovery ? by.recoveryId : by.id;
      const at = { person: id, seq: log.length, prev: log.at(-1)?.id as Bytes, signer };
      let entry: DeviceEntry;
      if (b.kind === "add") {
        const info = readingSealInfo(at, deviceId(platform, b.device));
        const seal = sealSecret(platform, b.device, info, secretOfLog(log));
        assert.ok(seal.ok);
        entry = { ...at, ...b, seal: seal.value };
      } else entry = generated(platform, log, at, b, secretsOfLog(log));
      return signedBy(by, encodeDeviceEntry(entry));
    },
    add(log: readonly LoggedEntry[], other: Keyed) {
      return this.entry(log, {
        kind: "add",
        device: other.device,
        proof: makeProof(platform, other.sign, id, other.device),
      });
    },
    remove(log: readonly LoggedEntry[], other: Keyed) {
      return this.entry(log, { kind: "remove", device: other.id });
    },
  };
}
export type Person = ReturnType<typeof person>;

/** What an entry after the first asks for. */
type EntryBody =
  | { kind: "add"; device: DeviceKeys; proof: Bytes }
  | { kind: "remove"; device: Bytes }
  | { kind: "renew" }
  | {
      kind: "reset";
      set: Bytes[];
      newDevice?: { device: DeviceKeys; proof: Bytes };
      recovery?: PublicKeys;
    };

/** What a genesis builder gave, as a `submit` frame carries it. */
function built(made: ReturnType<typeof buildGenesis>): Signed {
  assert.ok(made.ok, "the builder refuses the entry");
  return { signed: made.value.signed, sig: made.value.sig };
}

/** The log of `p` as it starts, checked: what an entry of its own is built on. */
export function genesisLog(p: Person): LoggedEntry[] {
  const done = checkDeviceEntry(platform, [], p.genesis.signed, p.genesis.sig);
  assert.ok(done.ok);
  return [done.value];
}

/** A member entry signed by `by`'s first device. */
export function memberEntry(by: Person, log: { id: Bytes }[], body: Record<string, unknown>) {
  const head = log.length ? { channel: (log[0] as { id: Bytes }).id, prev: log.at(-1)?.id } : {};
  return signedBy(
    by.first,
    encodeMemberEntry({
      ...head,
      seq: log.length,
      ...body,
      signerPerson: by.id,
      signerDevice: by.first.id,
    } as unknown as MemberEntry),
  );
}

/**
 * A second person, her log written into the journal as a relay holding two persons would have it: a relay enrols one, so
 * only a start after this knows her.
 */
export function secondPerson(journal: Journal, other = person()): Person {
  const { signed, sig } = other.genesis;
  journal.append({ kind: DEVICE, signed, sig });
  return other;
}

/** `other`, whose log `seq` holds, made a member of `channel`: `owner` invites her and she accepts. */
export function admit(seq: Sequence, channel: Bytes, owner: Person, other: Person) {
  const place = (by: Person, body: Record<string, unknown>) => {
    const members = seq.channels.get(idKey(channel))?.members ?? [];
    const e = memberEntry(by, members, body);
    assert.equal(seq.submit(by.conn(), MEMBER, e.signed, e.sig).code, Code.accepted);
  };
  place(owner, { kind: "add", person: other.id, role: "member" });
  place(other, { kind: "accept" });
}

/**
 * An epoch entry for the channel of `seq` at the heads the relay holds now, sealed to its recipients
 * by the package's builder; `over` changes the entry before it is signed and `extra` seals to more.
 */
export function epochEntry(
  seq: Sequence,
  channel: Bytes,
  by: { person: Person; device: Keyed },
  persons: Person[],
  over: Partial<EpochEntry> = {},
  extra: { person: Bytes; generation: Bytes; receiving: Bytes }[] = [],
) {
  const held = seq.channels.get(idKey(channel));
  assert.ok(held);
  const logs = persons.map((p) => seq.devices.get(idKey(p.id)) as LoggedEntry[]);
  const made = buildEpoch(platform, held.members, held.epochs, logs, {
    person: by.person.id,
    device: by.device.id,
    sign: by.device.sign,
    secret: secretOfLog(seq.devices.get(idKey(by.person.id)) as LoggedEntry[]),
  });
  assert.ok(made.ok);
  // The package keeps the key to itself: the test reads it back from the seal of the signing device.
  const mine = secretsOfLog(seq.devices.get(idKey(by.person.id)) as LoggedEntry[]);
  const opened = openEpochSeal(
    platform,
    (generation) => mine.get(idKey(generation)),
    { entry: made.value.entry, id: platform.sha256(made.value.signed) },
    by.person.id,
  );
  assert.ok(opened.ok);
  const key = opened.value;
  const prev = held.epochs.at(-1)?.id;
  const seals = extra.map((r) => {
    const sealed = sealEpochKey(platform, channel, prev, r, r.receiving, key);
    assert.ok(sealed.ok);
    return sealed.value;
  });
  const entry: EpochEntry = {
    ...made.value.entry,
    seals: [...made.value.entry.seals, ...seals],
    ...over,
  };
  return { ...signedBy(by.device, encodeEpochEntry(entry)), key, entry };
}

/** A message of `sender` in `epoch`, signed; `over` changes the header, `files` the blobs it names. */
export function message(
  sender: Keyed,
  channel: Bytes,
  epoch: { id: Bytes; key: Bytes },
  over: Partial<MessageHeader> = {},
  files: Bytes[] = [],
  content = "{}",
) {
  const header = {
    channel,
    counter: 1,
    epoch: epoch.id,
    sender: sender.id,
    run: fill(4, 16),
    incarnation: fill(5, 16),
    time: 1_700_000_000_000,
    ...head("text"),
    name: fill(6, 16),
    ...over,
  };
  const body = {
    files: files.map((blob) => ({ blob, fileKey: fill(9), size: 1, type: "x", name: "f" })),
    content,
  };
  return signedBy(sender, sealMessage(platform, epoch.key, header, body), sender.messageSign);
}

/** A relay directory with a journal and a `Sequence` over it, as `serve` would build them. */
export async function rig(held: (blob: Bytes) => boolean = () => true) {
  const dir = tempDirSync("pardner-test-relay-");
  const relay = makeRelayDir(dir);
  const keys = relayKeys(readFileSync(join(dir, "key")));
  // `release` lets go the last sync held and every one held before it: a round's and a rewrite's can wait at once.
  const pending: { hold: boolean; release?: () => void } = { hold: false };
  const s = fakeSeam({
    sync: async (fd) => {
      s.syncs.push(fd);
      if (!pending.hold) return;
      const earlier = pending.release;
      await new Promise<void>((resolve) => {
        pending.release = () => {
          earlier?.();
          resolve();
        };
      });
    },
  });
  const restart = async () => {
    const { journal, seq } = await Sequence.open(
      platform,
      s.rounds,
      openAppending(join(dir, "journal")),
      { relay, mark: keys.mark, held },
    );
    return { journal, seq };
  };
  const first = await restart();
  return {
    ...first,
    s,
    relay,
    dir,
    keys,
    pending,
    restart,
    flush: () => s.rounds.wait(s.rounds.written),
  };
}

export const DEVICE = 1;
type Signed = { signed: Bytes; sig: Bytes };

/** The body of an add of `device` to `p`'s log, with the proof of possession the device makes. */
export const addBody = (p: Person, device: Keyed) => ({
  kind: "add",
  device: device.device,
  proof: makeProof(platform, device.sign, p.id, device.device),
});

/** A relay with alice enrolled; `extend` and `join` add entries her first device signs, which the relay must accept. */
export async function enrolled(held?: (blob: Bytes) => boolean) {
  const r = await rig(held);
  const alice = person();
  assert.equal(typeof r.seq.enrol(alice.genesis.signed, alice.genesis.sig, () => true), "number");
  const log = () => r.seq.devices.get(idKey(alice.id)) as LoggedEntry[];
  const send = (conn: Conn, kind: number, e: Signed) => r.seq.submit(conn, kind, e.signed, e.sig);
  const a = alice.conn();
  const extend = (body: Record<string, unknown>) => {
    const out = send(a, DEVICE, alice.entry(log(), body));
    assert.equal(out.code, Code.accepted);
    return out;
  };
  const join = (device: Keyed) => extend(addBody(alice, device));
  return { ...r, alice, a, log, send, extend, join };
}

/** The read a device is served: the test fails when the relay answered "removed". */
export function served(answer: Fetched): Read {
  assert.equal(answer.removed, false);
  return answer as Read;
}

const MEMBER = 2;
const EPOCH = 3;

/** A relay with alice enrolled, her channel created and its first epoch placed. */
export async function channelled(held: (blob: Bytes) => boolean = () => true) {
  const r = await enrolled(held);
  const { alice, a, send } = r;
  const create = memberEntry(alice, [], { kind: "create", nonce: fill(3, 16) });
  assert.equal(send(a, MEMBER, create).code, Code.accepted);
  const channel = platform.sha256(create.signed);
  const epoch = (
    by: Keyed = alice.first,
    over = {},
    extra: Parameters<typeof epochEntry>[5] = [],
  ) => {
    const e = epochEntry(r.seq, channel, { person: alice, device: by }, [alice], over, extra);
    return { ...e, id: platform.sha256(e.signed) };
  };
  const open = (by: Keyed = alice.first) => {
    const e = epoch(by);
    assert.equal(send(alice.conn(by), EPOCH, e).code, Code.accepted);
    return { id: e.id, key: e.key, entry: e };
  };
  return { ...r, channel, epoch, open, create };
}
