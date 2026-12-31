/**
 * Epochs and seals (design 6.3) on real bytes and real signatures. A test named after one of the
 * model's ends with ` [model]` and asserts the same outcome; a rule the model cannot hold is
 * named after the sentence of security design 4 or 5.7 it holds.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Writer } from "../../src/protocol/bytes.ts";
import {
  checkDeviceEntry,
  generationOf,
  idKey,
  type LoggedEntry,
  recipientsOf,
} from "../../src/protocol/device-log.ts";
import {
  atGenerations,
  checkEpochEntry,
  decodeEpochEntry,
  type EpochEntry,
  type EpochRule,
  encodeEpochEntry,
  epochCommitment,
  epochSealInfo,
  type LoggedEpoch,
  openEpochSeal,
  sealEpochKey,
} from "../../src/protocol/epochs.ts";
import { secretsOf } from "../../src/protocol/generations.ts";
import {
  checkMemberEntry,
  encodeMemberEntry,
  type LoggedMember,
} from "../../src/protocol/member-log.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { runVectors, type VectorFile } from "../../src/protocol/vectors.ts";
import { platform } from "../relay/support.ts";
import * as world from "../relay/world.ts";
import { genesisLog, keyed, secretsOfLog } from "../relay/world.ts";

type Keyed = ReturnType<typeof keyed>;
/** The name the platform holds `who`'s receiving key under. */
const receiveName = (who: Keyed) => who.sign.replace(/\.s$/, ".r");

/** A person with a first device and a recovery key; `add`, `remove` and `renew` extend the device log. */
function person() {
  const p = world.person();
  const devices = genesisLog(p);
  const extend = (e: { signed: Bytes; sig: Bytes }) => {
    const done = checkDeviceEntry(platform, devices, e.signed, e.sig);
    assert.ok(done.ok);
    devices.push(done.value);
  };
  return {
    first: p.first,
    recovery: p.recovery,
    id: p.id,
    devices,
    add(): Keyed {
      const other = keyed();
      extend(p.add(devices, other));
      return other;
    },
    remove(who: Keyed) {
      extend(p.remove(devices, who));
    },
    renew() {
      extend(p.entry(devices, { kind: "renew" }));
    },
  };
}
type Person = ReturnType<typeof person>;

/** The generation `p`'s log is in: what an epoch is sealed to. */
function sealTo(p: Person) {
  const current = generationOf(p.devices);
  assert.ok(current);
  return { person: p.id, generation: current.id, receiving: current.key };
}
type To = ReturnType<typeof sealTo>;

/** The reading secrets `who` learns from `p`'s log, as `openEpochSeal` asks for them. */
function holding(p: Person, who: { id: Bytes; sign: string }) {
  const held = secretsOf(platform, p.devices, [
    { id: who.id, receiving: who.sign.replace(/\.s$/, ".r") },
  ]);
  return (generation: Bytes) => held.get(idKey(generation));
}
/** What a device of `p` that holds every secret of the log reads with. */
const secretOf = (p: Person) => (generation: Bytes) =>
  secretsOfLog(p.devices).get(idKey(generation));

/** A member log of `admin` and the persons it adds and who accept, each step checked. */
function channel(admin: Person, others: Person[]) {
  const log: LoggedMember[] = [];
  const push = (by: Person, body: Record<string, unknown>) => {
    const entry = {
      ...(log.length ? { channel: log[0]?.id, prev: log.at(-1)?.id } : {}),
      seq: log.length,
      ...body,
      signerPerson: by.id,
      signerDevice: by.first.id,
    };
    const bytes = encodeMemberEntry(entry as Parameters<typeof encodeMemberEntry>[0]);
    const signature = platform.sign(by.first.sign, bytes);
    assert.ok(signature.ok);
    const verdict = checkMemberEntry(platform, log, bytes, signature.value, by.devices);
    assert.ok(verdict.ok);
    log.push(verdict.value);
  };
  push(admin, { kind: "create", nonce: new Uint8Array(16).fill(3) });
  for (const who of others) {
    push(admin, { kind: "add", person: who.id, role: "member" });
    push(who, { kind: "accept" });
  }
  return log;
}

interface Built {
  logged: LoggedEpoch;
  bytes: Bytes;
  signature: Bytes;
  key: Bytes;
}

/** An epoch entry for the persons at the heads of their logs, the key sealed to each one's generation. */
function build(
  members: LoggedMember[],
  persons: Person[],
  epochs: LoggedEpoch[],
  by: { person: Person; device: Keyed },
  over: Partial<EpochEntry> = {},
  extra: To[] = [],
  memberCount = members.length,
): Built {
  const key = platform.random(32);
  const channelId = (members[0] as LoggedMember).id;
  const prev = epochs.at(-1)?.id;
  const seals = [...persons.map(sealTo), ...extra].map((to) => {
    const sealed = sealEpochKey(platform, channelId, prev, to, to.receiving, key);
    assert.ok(sealed.ok);
    return sealed.value;
  });
  const entry: EpochEntry = {
    channel: channelId,
    seq: epochs.length,
    prev,
    memberHead: { length: memberCount, last: (members[memberCount - 1] as LoggedMember).id },
    seals,
    commitment: epochCommitment(platform, channelId, prev, key),
    signerPerson: by.person.id,
    signerDevice: by.device.id,
    ...over,
  };
  const bytes = encodeEpochEntry(entry);
  const signature = platform.sign(by.device.sign, bytes);
  assert.ok(signature.ok);
  return { logged: { entry, id: platform.sha256(bytes) }, bytes, signature: signature.value, key };
}

const verdict = (
  members: LoggedMember[],
  persons: Person[],
  epochs: LoggedEpoch[],
  b: { bytes: Bytes; signature: Bytes },
) =>
  checkEpochEntry(
    platform,
    epochs,
    members,
    persons.map((p) => p.devices),
    b.bytes,
    b.signature,
  );
const rule = (
  members: LoggedMember[],
  persons: Person[],
  epochs: LoggedEpoch[],
  b: { bytes: Bytes; signature: Bytes },
): EpochRule | null => {
  const v = verdict(members, persons, epochs, b);
  return v.ok ? null : v.rule;
};

/** Alice with two devices and Bob in one channel, and its first epoch. */
function scene() {
  const alice = person();
  const bob = person();
  const second = alice.add();
  const members = channel(alice, [bob]);
  const persons = [alice, bob];
  const first = build(members, persons, [], { person: alice, device: alice.first });
  return { alice, bob, second, members, persons, first };
}

test("a built epoch entry checks, and decodes and encodes back to the same bytes [model]", () => {
  const w = scene();
  assert.equal(rule(w.members, w.persons, [], w.first), null);
  const decoded = decodeEpochEntry(w.first.bytes);
  assert.ok(decoded.ok);
  assert.equal(decoded.value.seals.length, w.first.logged.entry.seals.length);
  assert.deepEqual(decoded.value.commitment, w.first.logged.entry.commitment);
  assert.deepEqual(encodeEpochEntry(decoded.value), w.first.bytes);
  assert.equal(w.first.logged.entry.seals.length, 2); // one for each member, whatever their devices
});

test("an epoch with one recipient too many is refused by the relay and by a device [model]", () => {
  const w = scene();
  const thief = person();
  const by = { person: w.alice, device: w.alice.first };
  const entry = build(w.members, w.persons, [], by, {}, [sealTo(thief)]);
  assert.equal(rule(w.members, w.persons, [], entry), "recipients");
});

test("R6: the epoch after a removal is sealed to the generation the removal made, which the removed device cannot open [model]", () => {
  const w = scene();
  const by = { person: w.alice, device: w.alice.first };
  const before = sealTo(w.alice);
  w.alice.remove(w.second);
  const second = build(w.members, w.persons, [w.first.logged], by);
  assert.equal(rule(w.members, w.persons, [w.first.logged], second), null);
  const logs = w.persons.map((p) => p.devices);
  assert.equal(atGenerations(second.logged.entry, logs), true);
  assert.deepEqual(openEpochSeal(platform, holding(w.alice, w.second), second.logged, w.alice.id), {
    ok: false,
    error: "open-failed",
  });
  assert.equal(
    openEpochSeal(platform, holding(w.alice, w.second), w.first.logged, w.alice.id).ok,
    true,
  );
  // Sealed to the generation before the removal: the logs hold it, and the relay, which asks the current one, refuses it.
  const stale = build(w.members, [w.bob], [w.first.logged], by, {}, [before]);
  assert.equal(rule(w.members, w.persons, [w.first.logged], stale), null);
  assert.equal(atGenerations(stale.logged.entry, logs), false);
});

test("section 4, 5.3: the recovery key opens the reading secret, and with it the epoch, with no history given [model]", () => {
  const w = scene();
  const held = secretsOf(platform, w.alice.devices, [
    { id: w.alice.recovery.recoveryId, receiving: receiveName(w.alice.recovery) },
  ]);
  const opened = openEpochSeal(
    platform,
    (generation) => held.get(idKey(generation)),
    w.first.logged,
    w.alice.id,
  );
  assert.ok(opened.ok);
  assert.deepEqual(opened.value, w.first.key);
});

test("5.7: a seal that fails its commitment gives no key and stops nobody [model]", () => {
  const w = scene();
  const to = sealTo(w.bob);
  const wrong = platform.random(32);
  const channelId = w.first.logged.entry.channel;
  const bad = sealEpochKey(platform, channelId, undefined, to, to.receiving, wrong);
  assert.ok(bad.ok);
  const seals = w.first.logged.entry.seals.map((s) =>
    idKey(s.person) === idKey(w.bob.id) ? bad.value : s,
  );
  const entry = build(
    w.members,
    w.persons,
    [],
    { person: w.alice, device: w.alice.first },
    { seals, commitment: w.first.logged.entry.commitment },
  );
  assert.equal(rule(w.members, w.persons, [], entry), null); // the entry stands: the relay cannot tell
  assert.deepEqual(openEpochSeal(platform, secretOf(w.bob), entry.logged, w.bob.id), {
    ok: false,
    error: "open-failed",
  });
  const mine = openEpochSeal(platform, secretOf(w.alice), entry.logged, w.alice.id);
  assert.ok(mine.ok); // the others' seals open
});

test("section 4, 5.3 step 4, 5.7: a device given an entry that fails a check stops on a fault and does not take it [model]", () => {
  const w = scene();
  const thief = person();
  const by = { person: w.alice, device: w.second };
  const entry = build(w.members, w.persons, [], by, {}, [sealTo(thief)]);
  const checked = verdict(w.members, w.persons, [], entry);
  assert.equal(checked.ok, false);
  assert.equal(checked.ok ? undefined : checked.rule, "recipients");
  // nothing is taken: a failed verdict carries no LoggedEpoch, the only thing a seal opens from
  assert.equal("value" in checked, false);
});

test("the recipients of a log are its active devices and its current recovery key, by their ids", () => {
  const w = scene();
  const ids = recipientsOf(platform, w.alice.devices).map((r) => idKey(r.id));
  const want = [w.alice.first.id, w.second.id, w.alice.recovery.recoveryId].map(idKey);
  assert.deepEqual([...ids].sort(), want.sort());
});

test("section 4: the commitment is HKDF of the key under its label, the channel and the epoch before", () => {
  const w = scene();
  const key = new Uint8Array(32).fill(9);
  const channelId = w.first.logged.entry.channel;
  const prev = new Uint8Array(32).fill(5);
  const label = new Writer().label("commit").b32(channelId).u8(1).b32(prev).bytes();
  assert.deepEqual(epochCommitment(platform, channelId, prev, key), platform.hkdf(key, label, 32));
  const first = new Writer().label("commit").b32(channelId).u8(0).bytes();
  assert.deepEqual(
    epochCommitment(platform, channelId, undefined, key),
    platform.hkdf(key, first, 32),
  );
  assert.notDeepEqual(
    epochCommitment(platform, channelId, undefined, key),
    epochCommitment(platform, channelId, prev, key),
  );
  assert.notDeepEqual(
    epochCommitment(platform, channelId, prev, key),
    epochCommitment(platform, new Uint8Array(32), prev, key),
  );
  assert.throws(() => epochCommitment(platform, channelId, prev, new Uint8Array(31)), RangeError);
});

test("design 6.3: a seal's info is the label, the channel, the epoch before and the generation", () => {
  const info = epochSealInfo(new Uint8Array(32).fill(1), undefined, new Uint8Array(32).fill(2));
  assert.deepEqual(
    info,
    new Writer()
      .label("epoch-seal")
      .b32(new Uint8Array(32).fill(1))
      .u8(0)
      .b32(new Uint8Array(32).fill(2))
      .bytes(),
  );
});

test("a seal opens only in its own context: the channel, the epoch before and the generation are bound", () => {
  const w = scene();
  const epoch = w.first.logged;
  const mine = secretOf(w.alice);
  const failed = { ok: false as const, error: "open-failed" as const };
  assert.ok(openEpochSeal(platform, mine, epoch, w.alice.id).ok);
  const otherPrev = {
    ...epoch,
    entry: { ...epoch.entry, prev: new Uint8Array(32).fill(1), seq: 1 },
  };
  assert.deepEqual(openEpochSeal(platform, mine, otherPrev, w.alice.id), failed);
  const otherChannel = { ...epoch, entry: { ...epoch.entry, channel: new Uint8Array(32).fill(1) } };
  assert.deepEqual(openEpochSeal(platform, mine, otherChannel, w.alice.id), failed);
  // Bob's seal moved under Alice's id: the generation is in the info, so it opens for neither name
  const bobSeal = epoch.entry.seals.find((s) => idKey(s.person) === idKey(w.bob.id));
  assert.ok(bobSeal);
  const moved = (seal: typeof bobSeal) => ({
    ...epoch,
    entry: {
      ...epoch.entry,
      seals: epoch.entry.seals.map((s) => (idKey(s.person) === idKey(w.alice.id) ? seal : s)),
    },
  });
  const asHers = moved({ ...bobSeal, person: w.alice.id });
  assert.deepEqual(openEpochSeal(platform, mine, asHers, w.alice.id), failed, "no secret of his");
  const renamed = moved({ ...bobSeal, person: w.alice.id, generation: sealTo(w.alice).generation });
  assert.deepEqual(openEpochSeal(platform, secretOf(w.bob), renamed, w.alice.id), failed);
  assert.deepEqual(openEpochSeal(platform, mine, renamed, w.alice.id), failed);
  assert.deepEqual(openEpochSeal(platform, mine, epoch, new Uint8Array(32)), failed);
  assert.deepEqual(
    openEpochSeal(platform, () => undefined, epoch, w.alice.id),
    failed,
  );
});

test("crypto 9: every refusal of an opening is open-failed, whatever the platform said", () => {
  const w = scene();
  const epoch = w.first.logged;
  const mine = secretOf(w.alice);
  const seal = epoch.entry.seals.find((s) => idKey(s.person) === idKey(w.alice.id));
  assert.ok(seal);
  const offCurve = Uint8Array.from(seal.enc);
  offCurve.fill(1, offCurve.length - 64); // the P-256 half: still a leading 4, but no point of the curve
  const bad = { ...epoch, entry: { ...epoch.entry, seals: [{ ...seal, enc: offCurve }] } };
  assert.deepEqual(openEpochSeal(platform, mine, bad, w.alice.id), {
    ok: false,
    error: "open-failed",
  });
  for (const error of ["bad-input", "no-such-key", "key-exists"] as const) {
    const says = { ...platform, secretOpen: () => ({ ok: false as const, error }) };
    assert.deepEqual(openEpochSeal(says, mine, epoch, w.alice.id), {
      ok: false,
      error: "open-failed",
    });
  }
});

test("a commitment that does not match the key opened gives no key", () => {
  const w = scene();
  const epoch = w.first.logged;
  const other = { ...epoch, entry: { ...epoch.entry, commitment: new Uint8Array(32) } };
  assert.deepEqual(openEpochSeal(platform, secretOf(w.alice), other, w.alice.id), {
    ok: false,
    error: "open-failed",
  });
});

test("section 4: the signer is an active device of a member at the heads, and the signature verifies first", () => {
  const w = scene();
  const by = (p: Person, d: Keyed) => build(w.members, w.persons, [], { person: p, device: d });
  assert.equal(rule(w.members, w.persons, [], by(w.alice, w.second)), null);
  assert.equal(rule(w.members, w.persons, [], by(w.bob, w.bob.first)), null);
  assert.equal(rule(w.members, w.persons, [], by(w.alice, w.bob.first)), "device"); // another person's device
  const stranger = person();
  assert.equal(rule(w.members, w.persons, [], by(stranger, stranger.first)), "device"); // not a member
  const forged = { ...w.first, signature: new Uint8Array(3309) };
  assert.equal(rule(w.members, w.persons, [], forged), "signature");
  const short = { ...w.first, signature: new Uint8Array(3308) };
  assert.equal(rule(w.members, w.persons, [], short), "signature");
});

test("section 4: a device removed at the heads does not sign an epoch", () => {
  const w = scene();
  w.alice.remove(w.second);
  const e = build(w.members, w.persons, [], { person: w.alice, device: w.second });
  assert.equal(rule(w.members, w.persons, [], e), "device");
});

test("section 4: the heads must be the ones the member log and each member's device log hold", () => {
  const w = scene();
  const by = { person: w.alice, device: w.alice.first };
  const [a, b] = [sealTo(w.alice), sealTo(w.bob)];
  const to = (...seals: To[]) => build(w.members, [], [], by, {}, seals);
  assert.equal(rule(w.members, w.persons, [], to(a, b)), null);
  assert.equal(rule(w.members, w.persons, [], to(a)), "recipients"); // a member left out
  const stranger = person();
  assert.equal(rule(w.members, w.persons, [], to(a, b, sealTo(stranger))), "recipients"); // one too many
  const instead = build(w.members, [stranger], [], by, {}, [], 1); // a stranger's seal in place of the one member
  assert.equal(rule(w.members, [...w.persons, stranger], [], instead), "recipients");
  // A generation the person's log does not hold: none, another person's, and an `add`, which makes none.
  const added = w.alice.devices.at(-1) as LoggedEntry;
  for (const generation of [new Uint8Array(32).fill(9), b.generation, added.id])
    assert.equal(rule(w.members, w.persons, [], to({ ...a, generation }, b)), "heads");
  for (const memberHead of [
    { length: 99, last: w.members[0]?.id as Bytes },
    { length: 1, last: w.members[2]?.id as Bytes },
  ])
    assert.equal(
      rule(w.members, w.persons, [], build(w.members, w.persons, [], by, { memberHead })),
      "heads",
    );
});

test("section 4: the recipients are those of the members at the heads, and a device added since closes nothing", () => {
  const w = scene();
  const by = { person: w.alice, device: w.alice.first };
  const early = build(w.members, [w.alice], [], by, {}, [], 1); // Alice alone: the member log's first entry
  assert.equal(rule(w.members, w.persons, [], early), null);
  assert.equal(early.logged.entry.seals.length, 1);
  w.alice.add(); // an add makes no generation: the entry still names her current one
  assert.equal(rule(w.members, w.persons, [], early), null);
  assert.equal(atGenerations(early.logged.entry, [w.alice.devices]), true);
  w.alice.renew();
  assert.equal(rule(w.members, w.persons, [], early), null);
  assert.equal(atGenerations(early.logged.entry, [w.alice.devices]), false);
});

test("section 4: an entry follows the epoch before it, in the channel it names, at its position", () => {
  const w = scene();
  const by = { person: w.alice, device: w.alice.first };
  const second = build(w.members, w.persons, [w.first.logged], by);
  assert.equal(rule(w.members, w.persons, [w.first.logged], second), null);
  assert.equal(rule(w.members, w.persons, [], second), "position");
  assert.equal(rule(w.members, w.persons, [w.first.logged, w.first.logged], second), "position");
  const wrongPrev = build(w.members, w.persons, [w.first.logged], by, {
    prev: new Uint8Array(32).fill(1),
  });
  assert.equal(rule(w.members, w.persons, [w.first.logged], wrongPrev), "prev");
  const other = build(w.members, w.persons, [w.first.logged], by, {
    channel: new Uint8Array(32).fill(1),
  });
  assert.equal(rule(w.members, w.persons, [w.first.logged], other), "channel");
  const again = build(w.members, w.persons, [], by, { seq: 0 });
  assert.equal(rule(w.members, w.persons, [w.first.logged], again), "position"); // a second first epoch
});

test("an entry that lost its place is told position or prev, whatever its recipients or generations are [model]", () => {
  const w = scene();
  const by = { person: w.alice, device: w.alice.first };
  const thief = person();
  const unheld = { ...sealTo(w.alice), generation: new Uint8Array(32).fill(1) };
  const taken = (over: Partial<EpochEntry>, persons: Person[], extra: To[]) =>
    rule(w.members, w.persons, [w.first.logged], build(w.members, persons, [], by, over, extra));
  assert.equal(taken({}, w.persons, [sealTo(thief)]), "position");
  assert.equal(taken({}, [w.bob], [unheld]), "position");
  const behind = { seq: 1, prev: new Uint8Array(32).fill(1) };
  assert.equal(taken(behind, w.persons, [sealTo(thief)]), "prev");
  assert.equal(taken(behind, [w.bob], [unheld]), "prev");
});

test("a check given anything but bytes, or a log that is not a log, returns a failure", () => {
  const w = scene();
  const call = (...args: unknown[]) =>
    (checkEpochEntry as (...a: unknown[]) => { ok: boolean; rule?: string })(
      platform,
      [],
      w.members,
      w.persons.map((p) => p.devices),
      ...args,
    );
  assert.deepEqual(call(5, w.first.signature), { ok: false, rule: "decode" });
  assert.deepEqual(call(w.first.bytes, 5), { ok: false, rule: "signature" });
  const noLogs = checkEpochEntry(platform, [], w.members, [], w.first.bytes, w.first.signature);
  assert.deepEqual(noLogs, { ok: false, rule: "heads" });
  assert.equal(decodeEpochEntry(5 as unknown as Bytes).ok, false);
});

test("the decoder refuses what the encoder never writes", () => {
  const w = scene();
  const bytes = w.first.bytes;
  const refuses = (b: Bytes) => assert.equal(decodeEpochEntry(b).ok, false);
  refuses(new Uint8Array([...bytes, 0]));
  refuses(bytes.slice(0, bytes.length - 1));
  const at = (offset: number) => {
    const b = Uint8Array.from(bytes);
    return (value: number) => {
      b[offset] = value;
      return b;
    };
  };
  const label = 1 + "blind-relay/1 epoch-entry".length;
  refuses(at(label + 32 + 8)(2)); // the opt byte of prev
  // seq 0 with a prev, and a later seq without one
  const second = build(w.members, w.persons, [w.first.logged], {
    person: w.alice,
    device: w.alice.first,
  });
  const raw = (e: EpochEntry, patch: (b: Bytes) => void) => {
    const b = Uint8Array.from(encodeEpochEntry(e));
    patch(b);
    return b;
  };
  refuses(
    raw(second.logged.entry, (b) => {
      b[label + 32 + 7] = 0;
    }),
  ); // seq 1 -> 0, prev still there
  const seq0 = w.first.logged.entry;
  refuses(
    raw(seq0, (b) => {
      b[label + 32 + 7] = 1;
    }),
  ); // seq 0 -> 1, no prev
  // a head of length 0
  const lengthAt = label + 32 + 8 + 1; // member head length, first byte after the opt byte (seq 0: no prev bytes)
  refuses(
    raw(seq0, (b) => {
      b.fill(0, lengthAt, lengthAt + 8);
    }),
  );
});

test("the decoder refuses seals out of order, a person twice, and an empty set", () => {
  const w = scene();
  const decoded = decodeEpochEntry(w.first.bytes);
  assert.ok(decoded.ok);
  const e = decoded.value;
  const written = (seals: EpochEntry["seals"]) => {
    const wr = new Writer().label("epoch-entry").b32(e.channel).u64(0).u8(0);
    wr.u64(e.memberHead.length).b32(e.memberHead.last);
    wr.list(seals, (x, s) => x.b32(s.person).b32(s.generation).raw(s.enc).raw(s.sealed));
    return wr.b32(e.commitment).b32(e.signerPerson).b32(e.signerDevice).bytes();
  };
  assert.deepEqual(written(e.seals), w.first.bytes);
  assert.equal(decodeEpochEntry(written([...e.seals].reverse())).ok, false);
  const twice = [e.seals[0], e.seals[0]] as EpochEntry["seals"];
  assert.equal(decodeEpochEntry(written(twice)).ok, false);
  assert.equal(decodeEpochEntry(written([])).ok, false);
});

test("the encoder throws on anything the decoder refuses", () => {
  const w = scene();
  const e = w.first.logged.entry;
  const seal0 = e.seals[0] as EpochEntry["seals"][number];
  const bad: Partial<EpochEntry>[] = [
    { prev: new Uint8Array(32) }, // seq 0 with a prev
    { seq: 1 }, // a later epoch with none
    { seq: -1 },
    { memberHead: { length: 0, last: e.memberHead.last } },
    { seals: [] },
    { seals: [{ ...seal0, sealed: new Uint8Array(47) }] },
    { seals: [{ ...seal0, enc: new Uint8Array(65) }] },
    { seals: [seal0, seal0] },
    { commitment: new Uint8Array(31) },
    { signerPerson: "x" as unknown as Bytes },
  ];
  for (const over of bad) assert.throws(() => encodeEpochEntry({ ...e, ...over }), RangeError);
});

test("encoding sorts the seals by person, whatever order they are given in", () => {
  const w = scene();
  const e = w.first.logged.entry;
  const shuffled = { ...e, seals: [...e.seals].reverse() };
  assert.deepEqual(encodeEpochEntry(shuffled), w.first.bytes);
});

test("every case of epoch-entry.json passes", () => {
  const file = JSON.parse(
    readFileSync(join(import.meta.dirname, "vectors", "epoch-entry.json"), "utf8"),
  );
  assert.deepEqual(runVectors(platform, file, platform.importKey), []);
});

/** A case of a vector file, for a test to change. */
type Found = { name: string; opens: { sk?: string }[]; output?: string; [field: string]: unknown };

/** The first case of `name` that `pick` accepts, as a copy to change. */
const vector = (name: string, pick: (c: Record<string, unknown>) => boolean) => {
  const file = JSON.parse(
    readFileSync(join(import.meta.dirname, "vectors", `${name}.json`), "utf8"),
  );
  const found = file.cases.find(pick);
  assert.ok(found, `a case of ${name}`);
  return { file, found: structuredClone(found) as Found };
};
const fault = (file: VectorFile, c: object): VectorFile => ({
  ...file,
  cases: [{ ...c, fails: "throws", error: "TypeError" } as VectorFile["cases"][number]],
});

test("a case of epoch-entry.json naming a device log, a member log or a key the file lacks is a fault of the file", () => {
  const { file, found } = vector(
    "epoch-entry",
    (c) => Array.isArray(c.opens) && c.opens.length > 1,
  );
  assert.deepEqual(
    runVectors(platform, fault(file, { ...found, persons: ["Typo"] }), platform.importKey),
    [],
  );
  assert.deepEqual(
    runVectors(platform, fault({ ...file, memberLog: undefined }, found), platform.importKey),
    [],
  );
  const noKey = structuredClone(found);
  (noKey.opens[0] as { sk?: string }).sk = undefined;
  assert.deepEqual(runVectors(platform, fault(file, noKey), platform.importKey), []);
});

test("a wrong expected key in a case is reported by name", () => {
  const { file, found } = vector(
    "epoch-entry",
    (c) => Array.isArray(c.opens) && c.opens.length > 1,
  );
  assert.deepEqual(
    runVectors(
      platform,
      { ...file, cases: [{ ...found, output: "00".repeat(32) }] },
      platform.importKey,
    ),
    [found.name],
  );
});

test("the epoch-commitment case of epoch-entry.json is fixed whole", () => {
  const { file, found } = vector("epoch-entry", (c) => c.op === "epoch-commitment");
  assert.deepEqual(runVectors(platform, file, platform.importKey), []);
  assert.notEqual(found.output, "");
});

test("one parsed file run on two platforms replays its logs on each", () => {
  const file = JSON.parse(
    readFileSync(join(import.meta.dirname, "vectors", "epoch-entry.json"), "utf8"),
  ) as VectorFile;
  const first = file.cases.find((c) => c.op === "epoch-entry" && c.output !== undefined);
  assert.ok(first);
  // on a platform that verifies nothing the file's own logs fail, which is a fault of the file
  const throws = { ...file, cases: [{ ...first, fails: "throws", error: "TypeError" }] };
  assert.deepEqual(runVectors(platform, throws, platform.importKey), [first.name]); // no fault on a sound platform
  const refusing = { ...platform, verify: () => false };
  assert.deepEqual(runVectors(refusing, throws, platform.importKey), []);
});
