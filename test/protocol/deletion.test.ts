/**
 * The deletion and the tombstone (deletion design 3.1 to 3.5, 4) on real bytes and real
 * signatures: the structure, the check of 3.4 against real logs, the closure of 3.2, and the
 * answer's name. The executable model holds the rules; these tests hold the package's bytes.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { createNodePlatform } from "../../src/platform-node/platform.ts";
import { toHex } from "../../src/protocol/bytes.ts";
import {
  buildDeletion,
  Covered,
  checkDeletion,
  type Deletion,
  type DeletionRule,
  type DeletionWorld,
  decodeDeletion,
  decodeTombstone,
  encodeDeletion,
  encodeTombstone,
  ownDevices,
  type Tombstone,
} from "../../src/protocol/deletion.ts";
import {
  checkDeviceEntry,
  type DeviceEntry,
  type DeviceKeys,
  encodeDeviceEntry,
  type LoggedEntry,
} from "../../src/protocol/device-log.ts";
import { deviceId, signedId } from "../../src/protocol/ids.ts";
import {
  checkMemberEntry,
  encodeMemberEntry,
  type LoggedMember,
  type MemberEntry,
  spaceNonce,
} from "../../src/protocol/member-log.ts";
import { answerName, cutName } from "../../src/protocol/messages.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { headerDigest } from "../../src/protocol/reading.ts";
import { runVectors } from "../../src/protocol/vectors.ts";
import { makeProof } from "./proof.ts";

const platform = createNodePlatform();
const fill = (n: number, length = 32): Bytes => new Uint8Array(length).fill(n);
let counter = 0;

/** A key pair the platform holds, and its id as a device. */
function device() {
  const n = counter++;
  const signing = platform.makeKeyPair(`deletion.${n}.s`, "sign");
  const receiving = platform.makeKeyPair(`deletion.${n}.r`, "receive");
  assert.ok(signing.ok && receiving.ok);
  const keys = { signing: signing.value, receiving: receiving.value };
  return { name: `deletion.${n}.s`, keys, id: deviceId(platform, keys.signing, keys.receiving) };
}

function extend(devices: LoggedEntry[], by: { name: string }, entry: DeviceEntry) {
  const bytes = encodeDeviceEntry(entry);
  const signature = platform.sign(by.name, bytes);
  assert.ok(signature.ok);
  const verdict = checkDeviceEntry(platform, devices, bytes, signature.value);
  assert.ok(verdict.ok);
  devices.push(verdict.value);
}

/** A person with one device and its log; `add` and `remove` change the log as the person would. */
function person() {
  const first = device();
  const recovery = device();
  const devices: LoggedEntry[] = [];
  extend(devices, first, {
    seq: 0,
    kind: "genesis",
    device: { kind: "app", ...first.keys },
    recovery: recovery.keys,
    signer: first.id,
  });
  const who = { ...first, devices, person: (devices[0] as LoggedEntry).id };
  const head = () => ({ person: who.person, seq: devices.length, prev: devices.at(-1)?.id });
  return {
    ...who,
    add(kind: "app" | "bot" = "app") {
      const other = device();
      const named: DeviceKeys = { kind, ...other.keys };
      extend(devices, first, {
        ...head(),
        kind: "add",
        device: named,
        proof: makeProof(platform, other.name, who.person, named),
        signer: first.id,
      });
      return other;
    },
    remove(id: Bytes) {
      extend(devices, first, { ...head(), kind: "remove", device: id, signer: first.id });
    },
  };
}
type Person = ReturnType<typeof person>;

/** A channel's member log: `creator` creates it, and `invite` adds a person who accepts. */
function channelOf(creator: Person, nonce: Bytes = fill(7, 16)) {
  const log: LoggedMember[] = [];
  const push = (by: Person, entry: Record<string, unknown>) => {
    const full = { ...entry, signerPerson: by.person, signerDevice: by.id } as MemberEntry;
    const bytes = encodeMemberEntry(full);
    const signature = platform.sign(by.name, bytes);
    assert.ok(signature.ok);
    const verdict = checkMemberEntry(platform, log, bytes, signature.value, by.devices);
    assert.ok(verdict.ok);
    log.push(verdict.value);
  };
  push(creator, { seq: 0, kind: "create", nonce });
  const next = () => ({ channel: log[0]?.id, seq: log.length, prev: log.at(-1)?.id });
  return {
    log,
    id: (log[0] as LoggedMember).id,
    invite(who: Person) {
      push(creator, { ...next(), kind: "add", person: who.person, role: "member" });
      push(who, { ...next(), kind: "accept" });
    },
  };
}

/** The set's order: the whole 48 bytes of a target. */
const cmp = (a: Deletion["targets"][number], b: Deletion["targets"][number]) =>
  (toHex(a.device) + toHex(a.name)).localeCompare(toHex(b.device) + toHex(b.name));

/** What a sequence holds under a sender and a name: the channel, and whether it is a deletion. */
type Held = { channel: Bytes; deletion: boolean };
const heldBy =
  (items: { device: Bytes; name: Bytes; held: Held }[]): DeletionWorld["held"] =>
  (d, n) =>
    items.find((i) => toHex(i.device) === toHex(d) && toHex(i.name) === toHex(n))?.held;

/** A world with one person who created a channel, and a second device that person holds. */
function world() {
  const alice = person();
  const second = alice.add("bot");
  const chan = channelOf(alice);
  const sent = (target: Bytes, name: number): Deletion["targets"][number] => ({
    device: target,
    name: fill(name, 16),
  });
  const deletion = (over: Partial<Deletion> = {}): Deletion => ({
    channel: chan.id,
    signerPerson: alice.person,
    signer: alice.id,
    name: fill(9, 16),
    scope: "messages",
    targets: [sent(alice.id, 1), sent(second.id, 2)].sort((a, b) => cmp(a, b)),
    ...over,
  });
  const w = (held: DeletionWorld["held"] = () => undefined): DeletionWorld => ({
    devices: alice.devices,
    members: chan.log,
    held,
  });
  return { alice, second, chan, sent, deletion, w };
}

function sign(by: { name: string }, d: Deletion): { signed: Bytes; sig: Bytes } {
  const signed = encodeDeletion(d);
  const sig = platform.sign(by.name, signed);
  assert.ok(sig.ok);
  return { signed, sig: sig.value };
}
const rule = (w: DeletionWorld, by: { name: string }, d: Deletion): DeletionRule | null => {
  const { signed, sig } = sign(by, d);
  const v = checkDeletion(platform, w, signed, sig);
  return v.ok ? null : v.rule;
};

test("3.1: a deletion is its label, channel, signer person, signer, name, scope and the set of targets", () => {
  const { deletion } = world();
  const d = deletion();
  const bytes = encodeDeletion(d);
  const label = Buffer.from("blind-relay/1 deletion");
  assert.deepEqual(
    [...bytes],
    [
      ...[label.length, ...label],
      ...d.channel,
      ...d.signerPerson,
      ...d.signer,
      ...d.name,
      1,
      ...[0, 0, 0, 2],
      ...d.targets.flatMap((t) => [...t.device, ...t.name]),
    ],
  );
  assert.deepEqual(decodeDeletion(bytes), { ok: true, value: d });
});

test("3.1: the targets are a set keyed on all 48 bytes: two messages of one device are fine, and sorted on write", () => {
  const { deletion, alice } = world();
  const targets = [
    { device: alice.id, name: fill(5, 16) },
    { device: alice.id, name: fill(3, 16) },
  ];
  const bytes = encodeDeletion(deletion({ targets }));
  const read = decodeDeletion(bytes);
  assert.ok(read.ok);
  assert.deepEqual(
    read.value.targets.map((t) => t.name[0]),
    [3, 5],
  );
  assert.deepEqual(encodeDeletion(read.value), bytes);
  assert.throws(
    () =>
      encodeDeletion(
        deletion({
          targets: [targets[0] as Deletion["targets"][0], targets[0] as Deletion["targets"][0]],
        }),
      ),
    RangeError,
    "a target twice",
  );
});

test("3.1: a decoder refuses what the structure does not allow", () => {
  const { deletion, alice } = world();
  const bytes = encodeDeletion(deletion());
  const at = (n: number) => bytes.length - n;
  const refused = (b: Bytes) => assert.equal(decodeDeletion(b).ok, false);
  refused(Uint8Array.of(...bytes, 0)); // a byte left over
  refused(bytes.slice(0, at(1))); // truncated
  const unsorted = encodeDeletion(
    deletion({
      targets: [
        { device: alice.id, name: fill(3, 16) },
        { device: alice.id, name: fill(5, 16) },
      ],
    }),
  );
  const rows = unsorted.length - 96; // the two targets, 48 bytes each
  const swapped = Uint8Array.from(unsorted);
  swapped.set(unsorted.slice(rows + 48), rows);
  swapped.set(unsorted.slice(rows, rows + 48), rows + 48);
  refused(swapped);
  const twice = Uint8Array.from(unsorted);
  twice.set(unsorted.slice(rows, rows + 48), rows + 48);
  refused(twice);
  const scope = (value: number) => {
    const copy = Uint8Array.from(encodeDeletion(deletion({ scope: "channel", targets: [] })));
    copy[copy.length - 5] = value;
    return copy;
  };
  assert.equal(decodeDeletion(scope(2)).ok, true);
  refused(scope(0));
  refused(scope(3));
  const withTargets = encodeDeletion(deletion());
  const asChannel = Uint8Array.from(withTargets);
  asChannel[withTargets.length - 4 - 96 - 1] = 2;
  refused(asChannel); // a channel's deletion names no target
  const noTargets = Uint8Array.from(encodeDeletion(deletion({ scope: "channel", targets: [] })));
  noTargets[noTargets.length - 5] = 1;
  refused(noTargets); // a deletion of messages that names none
  assert.throws(() => encodeDeletion(deletion({ scope: "channel" })), RangeError);
  assert.throws(() => encodeDeletion(deletion({ scope: "messages", targets: [] })), RangeError);
  assert.throws(() => encodeDeletion(deletion({ name: fill(1, 15) })), RangeError);
});

test("3.1: a deletion is signed under its own label, and its id is the hash of the signed bytes", () => {
  const { deletion, alice, w, chan } = world();
  const { signed, sig } = sign(alice, deletion());
  const v = checkDeletion(platform, w(), signed, sig);
  assert.ok(v.ok);
  assert.deepEqual(v.value.id, signedId(platform, signed));
  assert.deepEqual(v.value.deletion, deletion());
  assert.equal(chan.log.length, 1);
  const other = Uint8Array.from(signed);
  other[2] = (other[2] as number) ^ 1; // another label, the same fields
  assert.equal(checkDeletion(platform, w(), other, sig).ok, false);
});

test("3.4: a built deletion is signed once and checked before it is returned", () => {
  const { deletion, alice, w } = world();
  const built = buildDeletion(platform, alice.name, w(), deletion());
  assert.ok(built.ok);
  assert.deepEqual(built.value.id, signedId(platform, built.value.signed));
  assert.equal(checkDeletion(platform, w(), built.value.signed, built.value.sig).ok, true);
  const stranger = person();
  assert.equal(buildDeletion(platform, stranger.name, w(), deletion()).ok, false, "not its signer");
  assert.equal(
    buildDeletion(platform, alice.name, w(), deletion({ targets: [] })).ok,
    false,
    "a value outside its field is a failure, not a throw",
  );
});

test("3.4: a person's own devices, removed and bot ones included, are what a deletion of messages may name", () => {
  const { deletion, alice, second, w, sent } = world();
  assert.equal(rule(w(), alice, deletion()), null);
  alice.remove(second.id);
  assert.equal(
    rule(w(), alice, deletion()),
    null,
    "a device removed since still wrote that message",
  );
  const stranger = person();
  const foreign = deletion({ targets: [sent(alice.id, 1), sent(stranger.id, 2)] });
  assert.equal(rule(w(), alice, foreign), "authority");
});

test("3.4: the signer is an active device of the person the deletion names", () => {
  const { deletion, alice, second, w } = world();
  const removed = alice.devices.length;
  alice.remove(second.id);
  assert.ok(alice.devices.length > removed);
  assert.equal(rule(w(), second, deletion({ signer: second.id })), "device", "a removed device");
  const other = person();
  assert.equal(rule(w(), alice, deletion({ signerPerson: other.person })), "device");
  assert.equal(rule(w(), alice, deletion({ signer: fill(4) })), "device", "no such device");
});

test("3.4: a signature that does not verify is refused before any field is acted on", () => {
  const { deletion, alice, w } = world();
  const { signed, sig } = sign(alice, deletion());
  const bad = Uint8Array.from(sig);
  bad[0] = (bad[0] as number) ^ 1;
  const v = checkDeletion(platform, w(), signed, bad);
  assert.deepEqual(v, { ok: false, rule: "signature" });
  assert.deepEqual(checkDeletion(platform, w(), signed, sig.slice(1)), {
    ok: false,
    rule: "signature",
  });
  assert.deepEqual(checkDeletion(platform, w(), fill(1, 10), sig), { ok: false, rule: "decode" });
});

test("3.4: a deletion of a channel is an admin's, and the creator is the admin today", () => {
  const { deletion, alice, chan, w } = world();
  const wipe = deletion({ scope: "channel", targets: [] });
  assert.equal(rule(w(), alice, wipe), null);
  const bob = person();
  chan.invite(bob);
  const byBob = deletion({
    scope: "channel",
    targets: [],
    signerPerson: bob.person,
    signer: bob.id,
  });
  assert.equal(
    rule({ ...w(), devices: bob.devices }, bob, byBob),
    "authority",
    "a member, no admin",
  );
});

test("3.4: the deletion names the channel whose member log the check reads", () => {
  const { deletion, alice, w } = world();
  assert.equal(rule(w(), alice, deletion({ channel: fill(8) })), "channel");
  assert.equal(rule({ ...w(), members: [] }, alice, deletion()), "channel");
});

test("3.4: the person's space channel takes no deletion", () => {
  const { alice, deletion } = world();
  const space = channelOf(alice, spaceNonce(platform, alice.person));
  const world2: DeletionWorld = {
    devices: alice.devices,
    members: space.log,
    held: () => undefined,
  };
  assert.equal(space.log[0]?.space, true);
  assert.equal(rule(world2, alice, deletion({ channel: space.id })), "space");
  assert.equal(
    rule(world2, alice, deletion({ channel: space.id, scope: "channel", targets: [] })),
    "space",
  );
});

test("3.4: a target in another channel, or a deletion, is refused; one already erased is not", () => {
  const { deletion, alice, w, chan, sent } = world();
  const t = sent(alice.id, 1);
  const held = (h: Held) => heldBy([{ device: t.device, name: t.name, held: h }]);
  const one = deletion({ targets: [t] });
  assert.equal(rule(w(held({ channel: chan.id, deletion: false })), alice, one), null);
  assert.equal(rule(w(held({ channel: fill(8), deletion: false })), alice, one), "target");
  assert.equal(rule(w(held({ channel: chan.id, deletion: true })), alice, one), "target");
  assert.equal(rule(w(), alice, one), null, "a message the sequence does not hold is no refusal");
});

test("6.4: the answer's name is the first 16 bytes of the hash of its label, the prompt's sender and name", () => {
  const prompt = { device: fill(3), name: fill(9, 16) };
  const label = Buffer.from("blind-relay/1 answer-name");
  const bytes = Buffer.concat([Uint8Array.of(label.length), label, prompt.device, prompt.name]);
  assert.deepEqual(answerName(platform, prompt), platform.sha256(bytes).slice(0, 16));
  assert.notDeepEqual(answerName(platform, prompt), cutName(platform, prompt), "its own label");
  assert.notDeepEqual(
    answerName(platform, prompt),
    answerName(platform, { ...prompt, name: fill(8, 16) }),
  );
});

/** A message header as the closure reads it: sender, name and what it answers. */
const msg = (
  sender: number,
  name: number,
  re?: [number, number | Bytes],
  thread?: [number, number],
) => ({
  sender: fill(sender),
  name: fill(name, 16),
  re: re && { device: fill(re[0]), name: typeof re[1] === "number" ? fill(re[1], 16) : re[1] },
  thread: thread && { device: fill(thread[0]), name: fill(thread[1], 16) },
});
const all = () => true;

test("3.2: the closure takes a message whose re names a deleted one, and so on", () => {
  const prompt = msg(1, 1);
  const start = msg(2, 2, [1, 1]);
  const request = msg(2, 3, [1, 1]);
  const reply = msg(1, 4, [2, 3]);
  const elsewhere = msg(1, 5);
  const held = [prompt, start, request, reply, elsewhere];
  const c = new Covered(platform, held, [{ device: fill(1), name: fill(1, 16) }], all);
  assert.deepEqual(
    held.map((h) => c.covers(h)),
    [true, true, true, true, false],
  );
});

test("3.2: the parts of an answer not yet placed are covered through the answer's derived name", () => {
  const prompt = msg(1, 1);
  const answer = answerName(platform, { device: fill(1), name: fill(1, 16) });
  const part = msg(2, 6, [2, answer]);
  const c = new Covered(platform, [prompt], [{ device: fill(1), name: fill(1, 16) }], all);
  assert.equal(c.covers(part), true, "placed after the deletion");
  assert.equal(new Covered(platform, [prompt, part], [], all).covers(part), false, "no target");
  const placed = new Covered(
    platform,
    [prompt, part],
    [{ device: fill(1), name: fill(1, 16) }],
    all,
  );
  assert.equal(placed.covers(part), true, "placed before it");
  const next = msg(2, 7, [2, 6]);
  assert.equal(placed.covers(next), true, "a message that names the part");
});

test("3.2: a covered arrival joins the closure, so a later one that names it is covered too", () => {
  const prompt = msg(1, 1);
  const answer = answerName(platform, { device: fill(1), name: fill(1, 16) });
  const c = new Covered(platform, [prompt], [{ device: fill(1), name: fill(1, 16) }], all);
  const edit = msg(2, 9, [2, 8]);
  assert.equal(c.covers(edit), false, "the part it names has not arrived");
  const part = msg(2, 8, [2, answer]);
  assert.equal(c.covers(part), true, "a part placed after the deletion");
  assert.equal(c.covers(edit), true, "an edit of that part");
  assert.equal(c.covers(msg(2, 10, [2, 9])), true, "and so on");
  assert.equal(c.covers(msg(2, 11, [2, 7])), false, "a message that names none of them");
});

test("3.2: an arrival that is not the person's own does not join the closure", () => {
  const mine = (sender: Bytes) => sender[0] === 1;
  const c = new Covered(platform, [msg(1, 1)], [{ device: fill(1), name: fill(1, 16) }], mine);
  assert.equal(c.covers(msg(9, 2, [1, 1])), false);
  assert.equal(c.covers(msg(1, 3, [9, 2])), false);
});

test("3.2: a copy sent again under a deleted name is covered; one of another sender with that name is not", () => {
  const c = new Covered(platform, [], [{ device: fill(1), name: fill(1, 16) }], all);
  assert.equal(c.covers(msg(1, 1)), true);
  assert.equal(c.covers(msg(2, 1)), false);
});

test("3.2: the closure keeps only what the authority rule allows", () => {
  const prompt = msg(1, 1);
  const theirs = msg(9, 2, [1, 1]);
  const replyToTheirs = msg(1, 3, [9, 2]);
  const mine = (sender: Bytes) => sender[0] === 1;
  const held = [prompt, theirs, replyToTheirs];
  const c = new Covered(platform, held, [{ device: fill(1), name: fill(1, 16) }], mine);
  assert.deepEqual(
    held.map((h) => c.covers(h)),
    [true, false, false],
  );
  assert.equal(c.covers(msg(9, 8, [1, 1])), false, "also for a message that arrives later");
  assert.equal(c.covers(msg(1, 8, [1, 1])), true);
});

test("12.2: a member of a covered thread is covered with no `re`, and what names it after, whoever of the person's sends it", () => {
  const root = msg(1, 1);
  const member = msg(2, 2, undefined, [1, 1]);
  const reply = msg(1, 3, [2, 2]);
  const elsewhere = msg(1, 4, undefined, [1, 9]);
  const held = [root, member, reply, elsewhere];
  const c = new Covered(platform, held, [{ device: fill(1), name: fill(1, 16) }], all);
  assert.deepEqual(
    held.map((h) => c.covers(h)),
    [true, true, true, false],
  );
  const late = new Covered(platform, [root], [{ device: fill(1), name: fill(1, 16) }], all);
  assert.equal(late.covers(msg(2, 5, undefined, [1, 1])), true, "a member that arrives later");
  assert.equal(late.covers(msg(1, 6, [2, 5])), true, "and what names it");
});

test("12.4: another person's message in a covered thread is not covered, held or arriving, and what names it stays", () => {
  const mine = (sender: Bytes) => sender[0] === 1;
  const theirs = msg(9, 2, undefined, [1, 1]);
  const mineIn = msg(1, 3, undefined, [1, 1]);
  const held = [msg(1, 1), theirs, mineIn, msg(1, 4, [9, 2])];
  const c = new Covered(platform, held, [{ device: fill(1), name: fill(1, 16) }], mine);
  assert.deepEqual(
    held.map((h) => c.covers(h)),
    [true, false, true, false],
  );
  assert.equal(c.covers(msg(9, 5, undefined, [1, 1])), false, "also when it arrives later");
});

test("12.3: a tombstone keeps the thread beside re, each optional, in that order", () => {
  const ref = (n: number) => ({ device: fill(n), name: fill(n + 1, 16) });
  const base = { sender: fill(3), name: fill(4, 16) };
  const both = tomb({ header: { ...base, re: ref(5), thread: ref(7) } });
  assert.deepEqual(
    [...encodeTombstone(both)],
    [
      ...fill(1),
      4,
      ...fill(2),
      1,
      ...fill(3),
      ...fill(4, 16),
      1,
      ...fill(5),
      ...fill(6, 16),
      1,
      ...fill(7),
      ...fill(8, 16),
    ],
  );
  assert.deepEqual(decodeTombstone(encodeTombstone(both)), { ok: true, value: both });
  const threadOnly = tomb({ header: { ...base, re: undefined, thread: ref(7) } });
  const bytes = encodeTombstone(threadOnly);
  assert.equal(bytes.length, 32 + 1 + 32 + 1 + 32 + 16 + 1 + 1 + 48);
  assert.deepEqual(decodeTombstone(bytes), { ok: true, value: threadOnly });
  const none = encodeTombstone(tomb({ header: { ...base, re: undefined, thread: undefined } }));
  assert.equal(none.length, bytes.length - 48, "no re and no thread: two flags");
  assert.equal(decodeTombstone(Uint8Array.of(...bytes, 0)).ok, false, "a byte left over");
  assert.equal(decodeTombstone(bytes.slice(0, -1)).ok, false, "a thread cut short");
  const flag = Uint8Array.from(bytes);
  flag[bytes.length - 49] = 2;
  assert.equal(decodeTombstone(flag).ok, false, "a thread flag of 2");
  const old = Uint8Array.from(encodeTombstone(tomb({ header: { ...base, re: ref(5) } })));
  assert.equal(
    decodeTombstone(old.slice(0, -1)).ok,
    false,
    "the old shape, with no thread flag, is not read",
  );
});

test("3.4: ownDevices tells a device a person's log ever named, removed ones too", () => {
  const { alice, second } = world();
  alice.remove(second.id);
  const own = ownDevices(platform, alice.devices);
  assert.equal(own(alice.id), true);
  assert.equal(own(second.id), true);
  assert.equal(own(fill(4)), false);
});

const tomb = (over: Partial<Tombstone> = {}): Tombstone => ({
  id: fill(1),
  kind: 4,
  channel: fill(2),
  header: {
    sender: fill(3),
    name: fill(4, 16),
    re: { device: fill(5), name: fill(6, 16) },
    thread: undefined,
  },
  ...over,
});

test("the digest of a message's kept header is fixed, with and without re and thread", () => {
  const base = { sender: fill(1), name: fill(2, 16) };
  assert.equal(
    toHex(headerDigest(platform, base)),
    "9fcb8878cb023cd1c7ec3d6afaa65130c0f7708a11097009141d123cc9f0e1b5",
  );
  const both = {
    ...base,
    re: { device: fill(3), name: fill(4, 16) },
    thread: { device: fill(5), name: fill(6, 16) },
  };
  assert.equal(
    toHex(headerDigest(platform, both)),
    "dc5b4f844e4a9b24438cdb7c4402eb62b71b559efc43e3b98b65caa78e9eab94",
  );
});

test("3.5: a tombstone is the id, the item-kind, the channel, and a message's sender, name and re", () => {
  const t = tomb();
  const bytes = encodeTombstone(t);
  assert.deepEqual(
    [...bytes],
    [...fill(1), 4, ...fill(2), 1, ...fill(3), ...fill(4, 16), 1, ...fill(5), ...fill(6, 16), 0],
  );
  assert.deepEqual(decodeTombstone(bytes), { ok: true, value: t });
  const noRe = tomb({
    header: { sender: fill(3), name: fill(4, 16), re: undefined, thread: undefined },
  });
  assert.deepEqual(decodeTombstone(encodeTombstone(noRe)), { ok: true, value: noRe });
  assert.deepEqual([...encodeTombstone(noRe)].slice(-2), [0, 0], "no re and no thread");
});

test("3.5: an erased epoch entry keeps its id, kind and channel and no header", () => {
  const t = tomb({ kind: 3, header: undefined });
  const bytes = encodeTombstone(t);
  assert.equal(bytes.length, 32 + 1 + 32 + 1);
  assert.deepEqual(decodeTombstone(bytes), { ok: true, value: t });
});

test("3.5: a tombstone of a kind the relay never erases, or a header on the wrong kind, is refused", () => {
  for (const kind of [1, 2, 5, 6, 0, 7]) {
    assert.throws(() => encodeTombstone(tomb({ kind })), RangeError, `kind ${kind}`);
  }
  assert.throws(
    () => encodeTombstone(tomb({ header: undefined })),
    RangeError,
    "a message with no header",
  );
  assert.throws(() => encodeTombstone(tomb({ kind: 3 })), RangeError, "an epoch entry with one");
  const good = encodeTombstone(tomb());
  const kindAt = (n: number) => {
    const copy = Uint8Array.from(good);
    copy[32] = n;
    return copy;
  };
  for (const kind of [1, 2, 5, 6, 0, 7, 3])
    assert.equal(decodeTombstone(kindAt(kind)).ok, false, `kind ${kind}`);
  assert.equal(decodeTombstone(Uint8Array.of(...good, 0)).ok, false);
  assert.equal(decodeTombstone(good.slice(0, -1)).ok, false);
  const flag = Uint8Array.from(good);
  flag[32 + 1 + 32] = 2;
  assert.equal(decodeTombstone(flag).ok, false, "an opt byte of 2");
});

for (const name of ["deletion", "deletion-space"]) {
  test(`every case of ${name}.json passes on the sources, and a changed expectation is named`, () => {
    const file = JSON.parse(
      readFileSync(join(import.meta.dirname, "vectors", `${name}.json`), "utf8"),
    );
    assert.ok(file.cases.length > 0);
    assert.deepEqual(runVectors(platform, file), []);
    const changed = structuredClone(file);
    const first = changed.cases[0];
    if (first.output) first.output = "00";
    else first.rule = "nothing";
    assert.deepEqual(runVectors(platform, changed), [first.name]);
  });
}
