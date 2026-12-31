/** The device-log entry builders (device pairing design 3.6, 3.9, 4.2): each entry is one the log accepts. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { HYBRID_ENC, KEM_KEY } from "../../src/protocol/bytes.ts";
import {
  buildAdd as add,
  buildGenesis,
  buildRenew,
  readDeviceEntry,
  buildRemove as remove,
  buildReset as reset,
  type SignedEntry,
} from "../../src/protocol/device-builders.ts";
import {
  checkDeviceEntry,
  currentRecovery,
  type DeviceEntry,
  type DeviceKeys,
  decodeDeviceEntry,
  encodeDeviceEntry,
  idKey,
  type LoggedEntry,
  type PublicKeys,
} from "../../src/protocol/device-log.ts";
import { deviceId, recoveryKeyId, signedId } from "../../src/protocol/ids.ts";
import type { Bytes, Platform } from "../../src/protocol/platform.ts";
import type { Result } from "../../src/protocol/result.ts";
import { platform } from "../relay/support.ts";
import { keyed, secretOfLog, secretsOfLog } from "../relay/world.ts";
import { makeProof } from "./proof.ts";

function party(kind: "app" | "bot" = "app") {
  const k = keyed(kind);
  return { name: k.sign, keys: k.keys as PublicKeys, device: k.device, id: k.id };
}

// The builders take the reading secrets a device holds: here every one the log made.
type Log = readonly LoggedEntry[];
const buildAdd = (
  p: Platform,
  name: string,
  log: Log,
  signer: Bytes,
  device: DeviceKeys,
  proof: Bytes,
) => add(p, name, log, signer, device, proof, log.length ? secretOfLog(log) : p.random(32));
const buildRemove = (p: Platform, name: string, log: Log, signer: Bytes, target: Bytes) =>
  remove(p, name, log, signer, target, secretsOfLog(log));
const buildReset = (
  p: Platform,
  name: string,
  log: Log,
  recovery: Bytes,
  set: readonly Bytes[],
  newDevice?: { device: DeviceKeys; proof: Bytes },
  replacement?: PublicKeys,
) => reset(p, name, log, recovery, set, secretsOfLog(log), newDevice, replacement);

/** Appends a built entry to `log` as a device reading the log would. */
function append(log: LoggedEntry[], built: Result<SignedEntry>): SignedEntry {
  assert.ok(built.ok);
  const verdict = checkDeviceEntry(platform, log, built.value.signed, built.value.sig);
  assert.ok(verdict.ok);
  assert.deepEqual(verdict.value.id, built.value.id);
  log.push(verdict.value);
  return built.value;
}

function started() {
  const first = party();
  const recovery = party();
  const log: LoggedEntry[] = [];
  append(log, buildGenesis(platform, first.name, first.device, recovery.keys));
  return { first, recovery, log };
}

test("a genesis is signed by the device that names itself, and the log takes it at 0", () => {
  const { first, log } = started();
  assert.equal(log.length, 1);
  assert.equal(log[0]?.entry.seq, 0);
  assert.deepEqual(log[0]?.entry.signer, first.id);
  const entry = log[0]?.entry;
  assert.equal(entry?.person, undefined);
});

test("an add lands at the log's length, with the person and the last id, and again after an add", () => {
  const { first, log } = started();
  const second = party();
  const third = party();
  const person = log[0]?.id as Uint8Array;
  const one = append(
    log,
    buildAdd(
      platform,
      first.name,
      log,
      first.id,
      second.device,
      makeProof(platform, second.name, person, second.device),
    ),
  );
  assert.equal(log.length, 2);
  const decoded = decodeDeviceEntry(one.signed);
  assert.ok(decoded.ok);
  assert.equal(decoded.value.seq, 1);
  assert.deepEqual(decoded.value.person, person);
  assert.deepEqual(decoded.value.prev, log[0]?.id);
  assert.deepEqual(one.id, signedId(platform, one.signed));
  append(
    log,
    buildAdd(
      platform,
      second.name,
      log,
      second.id,
      third.device,
      makeProof(platform, third.name, person, third.device),
    ),
  );
  assert.equal(log.length, 3);
  assert.equal(log[2]?.entry.seq, 2);
});

test("a remove lands at the log's length, and a device does not remove itself", () => {
  const { first, log } = started();
  const second = party();
  const person = log[0]?.id as Uint8Array;
  const proof = makeProof(platform, second.name, person, second.device);
  append(log, buildAdd(platform, first.name, log, first.id, second.device, proof));
  const self = buildRemove(platform, first.name, log, first.id, first.id);
  assert.deepEqual(self, { ok: false, error: "bad-input" });
  append(log, buildRemove(platform, first.name, log, first.id, second.id));
  assert.equal(log.length, 3);
});

test("a builder returns a failure for an entry the log would refuse, and signs nothing it returns", () => {
  const { first, log } = started();
  const second = party();
  const stranger = party();
  const person = log[0]?.id as Uint8Array;
  const proof = makeProof(platform, second.name, person, second.device);
  // A proof for another person: the log refuses the add.
  const wrong = makeProof(platform, second.name, platform.random(32), second.device);
  assert.equal(buildAdd(platform, first.name, log, first.id, second.device, wrong).ok, false);
  // A signer that is not in the log, and a target that is not active.
  assert.equal(buildAdd(platform, stranger.name, log, stranger.id, second.device, proof).ok, false);
  assert.equal(buildRemove(platform, first.name, log, first.id, stranger.id).ok, false);
  // No log, no position.
  assert.equal(buildAdd(platform, first.name, [], first.id, second.device, proof).ok, false);
});

test("a builder given a value outside its field returns a failure and does not throw", () => {
  const { log, first } = started();
  const other = party();
  const results = [
    buildRemove(platform, first.name, log, first.id, new Uint8Array(31)),
    buildAdd(
      platform,
      first.name,
      log,
      first.id,
      { ...other.device, kind: "x" as "app" },
      makeProof(platform, other.name, log[0]?.id as Uint8Array, other.device),
    ),
    buildAdd(platform, first.name, log, first.id, other.device, new Uint8Array(3308)),
    buildGenesis(
      platform,
      first.name,
      { ...first.device, signing: new Uint8Array(65) },
      first.keys,
    ),
  ];
  for (const [i, r] of results.entries()) assert.ok(!r.ok, `case ${i}`);
});

test("a pending entry reads back as what it does, for the app that kept it (design 3.6)", () => {
  const { first, log } = started();
  const second = party();
  const person = log[0]?.id as Uint8Array;
  const proof = makeProof(platform, second.name, person, second.device);
  const add = buildAdd(platform, first.name, log, first.id, second.device, proof);
  assert.ok(add.ok);
  const read = readDeviceEntry(platform, add.value.signed);
  assert.ok(read.ok);
  assert.equal(read.value.kind, "add");
  assert.equal(read.value.seq, 1);
  assert.deepEqual(read.value.prev, log[0]?.id);
  assert.deepEqual(read.value.signer, first.id);
  assert.deepEqual(read.value.device, second.id);
  assert.deepEqual(read.value.keys, second.device);
  assert.deepEqual(read.value.proof, proof);
  append(log, add);
  const remove = buildRemove(platform, first.name, log, first.id, second.id);
  assert.ok(remove.ok);
  const gone = readDeviceEntry(platform, remove.value.signed);
  assert.ok(gone.ok);
  assert.equal(gone.value.kind, "remove");
  assert.equal(gone.value.seq, 2);
  assert.deepEqual(gone.value.device, second.id);
  assert.equal(gone.value.keys, undefined);
});

test("bytes that are no add or remove do not read back", () => {
  const { log } = started();
  assert.deepEqual(readDeviceEntry(platform, Uint8Array.of(1, 2, 3)), {
    ok: false,
    error: "bad-input",
  });
  const genesis = log[0];
  assert.ok(genesis);
  assert.equal(readDeviceEntry(platform, encodeDeviceEntry(genesis.entry)).ok, false);
});

test("a reset is signed by the recovery key named by the caller, at the log's end, with or without a new recovery key", () => {
  const { first, recovery, log } = started();
  const second = party();
  const fresh = party();
  const next = party();
  const person = log[0]?.id as Uint8Array;
  append(
    log,
    buildAdd(
      platform,
      first.name,
      log,
      first.id,
      second.device,
      makeProof(platform, second.name, person, second.device),
    ),
  );
  const proof = makeProof(platform, fresh.name, person, fresh.device);
  const recoveryId = recoveryKeyId(platform, recovery.keys);
  const kept = append(
    log,
    buildReset(platform, recovery.name, log, recoveryId, [fresh.id, second.id], {
      device: fresh.device,
      proof,
    }),
  );
  const read = decodeDeviceEntry(kept.signed);
  assert.ok(read.ok && read.value.kind === "reset");
  assert.equal(read.value.recovery, undefined, "no new recovery key unless asked");
  assert.deepEqual(read.value.signer, recoveryId);
  assert.equal(log.length, 3);
  assert.deepEqual(currentRecovery(platform, log), recovery.keys, "the typed key stays current");
  const replaced = append(
    log,
    buildReset(platform, recovery.name, log, recoveryId, [fresh.id], undefined, next.keys),
  );
  const again = decodeDeviceEntry(replaced.signed);
  assert.ok(again.ok && again.value.kind === "reset");
  assert.deepEqual(again.value.recovery, next.keys);
  assert.deepEqual(currentRecovery(platform, log), next.keys);
});

test("a reset the log would refuse, or built from a value outside its field, is a failure", () => {
  const { first, recovery, log } = started();
  const fresh = party();
  const person = log[0]?.id as Uint8Array;
  const proof = makeProof(platform, fresh.name, person, fresh.device);
  const recoveryId = recoveryKeyId(platform, recovery.keys);
  const cases = [
    buildReset(platform, recovery.name, log, first.id, [first.id]), // a device is not the recovery key
    buildReset(platform, recovery.name, log, recoveryId, []), // an empty set
    buildReset(platform, recovery.name, log, recoveryId, [fresh.id]), // a device never named
    buildReset(platform, recovery.name, log, recoveryId, [first.id, first.id]), // an id twice
    buildReset(platform, recovery.name, log, recoveryId, [new Uint8Array(31)]),
    buildReset(platform, recovery.name, log, recoveryId, [fresh.id], {
      device: fresh.device,
      proof: new Uint8Array(3308),
    }),
    buildReset(platform, recovery.name, [], recoveryId, [first.id]),
    buildReset(platform, first.name, log, recoveryId, [first.id]), // signed by another key
  ];
  for (const c of cases) assert.equal(c.ok, false);
  assert.equal(
    buildReset(platform, recovery.name, log, recoveryId, [fresh.id], {
      device: fresh.device,
      proof,
    }).ok,
    true,
    "the same call with a new device in the set is taken",
  );
});

test("keys design 4: an add takes the current generation's secret alone, and a renew makes a generation that holds the earlier ones", () => {
  const { first, log } = started();
  const second = party();
  const person = log[0]?.id as Uint8Array;
  const proof = makeProof(platform, second.name, person, second.device);
  const before = secretOfLog(log);
  const added = append(log, add(platform, first.name, log, first.id, second.device, proof, before));
  const renewed = append(log, buildRenew(platform, first.name, log, first.id, secretsOfLog(log)));
  const held = secretsOfLog(log);
  assert.equal(held.size, 2, "the new secret and the genesis's");
  assert.notDeepEqual(secretOfLog(log), before);
  const third = party();
  const late = makeProof(platform, third.name, person, third.device);
  assert.deepEqual(add(platform, first.name, log, first.id, third.device, late, before), {
    ok: false,
    error: "bad-input",
  });
  assert.equal(readDeviceEntry(platform, renewed.signed).ok, false, "no add and no remove");
  assert.notDeepEqual(added.id, renewed.id);
});

for (const half of ["kem", "point"] as const)
  test(`keys design 4: a device whose receiving key has a ${half} half that takes no seal does not stop a later generation, its own removal included`, () => {
    const { first, recovery, log } = started();
    const thief = party();
    const person = log[0]?.id as Uint8Array;
    const thiefs = makeProof(platform, thief.name, person, thief.device);
    append(log, buildAdd(platform, first.name, log, first.id, thief.device, thiefs));
    // The thief signs the entry itself: its own builder refuses such a key, a log does not read it.
    const made = party();
    const receiving = Uint8Array.from(made.device.receiving);
    if (half === "kem")
      receiving.fill(0xff, 0, 1100); // coefficients out of range: FIPS 203 refuses the key
    else receiving.fill(1, KEM_KEY + 1); // the point is off the curve
    const device = { ...made.device, receiving };
    const entry: DeviceEntry = {
      person,
      seq: log.length,
      prev: log.at(-1)?.id,
      kind: "add",
      device,
      proof: makeProof(platform, made.name, person, device),
      seal: { enc: platform.random(HYBRID_ENC), sealed: platform.random(48) },
      signer: thief.id,
    };
    const signed = encodeDeviceEntry(entry);
    const sig = platform.sign(thief.name, signed);
    assert.ok(sig.ok);
    const verdict = checkDeviceEntry(platform, log, signed, sig.value);
    assert.ok(verdict.ok, "the log takes it");
    log.push(verdict.value);
    const broken = deviceId(platform, device);
    assert.equal(buildRenew(platform, first.name, log, first.id, secretsOfLog(log)).ok, true);
    assert.equal(buildRemove(platform, first.name, log, first.id, broken).ok, true);
    // The thief goes first, and the entry is sealed to the broken key still.
    const removed = append(log, buildRemove(platform, first.name, log, first.id, thief.id));
    append(log, buildRemove(platform, first.name, log, first.id, broken));
    const read = decodeDeviceEntry(removed.signed);
    assert.ok(read.ok && read.value.kind === "remove");
    assert.deepEqual(
      read.value.reading.seals.map((s) => idKey(s.to)).sort(),
      [first.id, broken, recoveryKeyId(platform, recovery.keys)].map(idKey).sort(),
    );
  });

for (const half of ["kem", "point"] as const)
  test(`keys design 4: a genesis and a reset whose own new device has a ${half} half that takes no seal are refused`, () => {
    const { first, recovery, log } = started();
    const made = party();
    const receiving = Uint8Array.from(made.device.receiving);
    if (half === "kem") receiving.fill(0xff, 0, 1100);
    else receiving.fill(1, KEM_KEY + 1);
    const bad = { ...made.device, receiving };
    assert.equal(buildGenesis(platform, made.name, bad, recovery.keys).ok, false);
    const person = log[0]?.id as Uint8Array;
    const back = (device: DeviceKeys) =>
      buildReset(
        platform,
        recovery.name,
        log,
        recoveryKeyId(platform, recovery.keys),
        [first.id, deviceId(platform, device)],
        { device, proof: makeProof(platform, made.name, person, device) },
      );
    assert.equal(back(bad).ok, false);
    assert.equal(back(made.device).ok, true, "a good key builds");
  });
