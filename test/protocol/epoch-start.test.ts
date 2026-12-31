/**
 * What a device does to start an epoch (security design 5.4 and 5.7): the entry it builds at the
 * logs it holds, and when it builds one. The same rules are driven against the relay's own process
 * in `test/relay/epoch-start.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkDeviceEntry,
  generationOf,
  idKey,
  type LoggedEntry,
} from "../../src/protocol/device-log.ts";
import { buildEpoch, checkEpochEntry, openEpochSeal, whyStart } from "../../src/protocol/epochs.ts";
import { secretsOf } from "../../src/protocol/generations.ts";
import { checkMemberEntry, type LoggedMember } from "../../src/protocol/member-log.ts";
import type { Bytes } from "../../src/protocol/platform.ts";
import { Reading } from "../../src/protocol/reading.ts";
import { platform } from "../relay/support.ts";
import { fill, memberEntry, person } from "../relay/world.ts";
import { play, receivingOf, scene } from "./reading-world.ts";

/** The bot's reading of a scene, and what it needs to build. */
function built(s = scene()) {
  const r = new Reading(s.who);
  play(r, [s.wire.served(), ...s.wire.read()]);
  const view = r.channel(s.channel);
  assert.ok(view);
  const signer = { person: s.alice.id, device: s.bot.id, sign: s.bot.sign, secret: r.secret };
  return {
    r,
    view,
    build: () => buildEpoch(platform, view.members, view.epochs, [r.devices], signer),
  };
}

test("buildEpoch: the first epoch of a channel passes the checker at the logs the device holds, and every recipient opens one key that matches its commitment", () => {
  const s = scene();
  const { r, view, build } = built(s);
  assert.equal(view.epochs.length, 0);
  const made = build();
  assert.ok(made.ok);
  const checked = checkEpochEntry(
    platform,
    view.epochs,
    view.members,
    [r.devices],
    made.value.signed,
    made.value.sig,
  );
  assert.ok(checked.ok, "the checker of the package accepts it");
  assert.equal(made.value.entry.seq, 0);
  assert.equal(made.value.entry.prev, undefined);
  assert.deepEqual(made.value.entry.signerDevice, s.bot.id);
  // One seal, to alice's generation: her first device, the bot and her recovery key each open it with its secret.
  assert.equal(made.value.entry.seals.length, 1);
  const holders = [
    [s.alice.first.id, receivingOf(s.alice.first)],
    [s.bot.id, receivingOf(s.bot)],
    [s.alice.recovery.recoveryId, receivingOf(s.alice.recovery)],
  ] as const;
  const keys = holders.map(([id, receiving]) => {
    const held = secretsOf(platform, r.devices, [{ id, receiving }]);
    const key = openEpochSeal(platform, (g) => held.get(idKey(g)), checked.value, s.alice.id);
    assert.ok(key.ok, "its seal opens and matches the commitment");
    return key.value;
  });
  assert.deepEqual(keys[0], keys[1]);
  assert.deepEqual(keys[1], keys[2]);
  assert.equal(Object.keys(made.value).includes("key"), false, "the key leaves only in the seals");
});

test("buildEpoch: each epoch has a key of its own, and the next one names the one before and the generation again", () => {
  const s = scene();
  const first = s.epoch();
  const { r, view, build } = built(s);
  const a = build();
  const b = build();
  assert.ok(a.ok && b.ok);
  assert.notDeepEqual(a.value.entry.commitment, b.value.entry.commitment, "a fresh key each time");
  assert.equal(a.value.entry.seq, 1);
  assert.deepEqual(a.value.entry.prev, first.id);
  assert.deepEqual(a.value.entry.memberHead, { length: 1, last: view.members[0]?.id });
  assert.deepEqual(
    a.value.entry.seals.map((x) => [x.person, x.generation]),
    [[s.alice.id, generationOf(r.devices)?.id]],
  );
  assert.ok(
    checkEpochEntry(platform, view.epochs, view.members, [r.devices], a.value.signed, a.value.sig)
      .ok,
  );
  // alice's log holds her genesis and the bot's add, which makes no generation: the entry names the genesis's.
  assert.deepEqual(a.value.entry.seals[0]?.generation, s.alice.id);
});

test("buildEpoch fails, as a value, for no member, a member's log twice, or a log missing; it signs nothing", () => {
  const s = scene();
  const { view } = built(s);
  const lost = buildEpoch(platform, view.members, view.epochs, [], {
    person: s.alice.id,
    device: s.bot.id,
    sign: s.bot.sign,
    secret: built(s).r.secret,
  });
  assert.deepEqual(lost, { ok: false, error: "bad-input" });
  const { r } = built(s);
  const signer = { person: s.alice.id, device: s.bot.id, sign: s.bot.sign, secret: r.secret };
  assert.deepEqual(buildEpoch(platform, [], [], [r.devices], signer), {
    ok: false,
    error: "bad-input",
  });
  assert.deepEqual(
    buildEpoch(platform, view.members, view.epochs, [r.devices, r.devices], signer),
    { ok: false, error: "bad-input" },
  );
  const noKey = buildEpoch(platform, view.members, view.epochs, [built(s).r.devices], {
    person: s.alice.id,
    device: s.bot.id,
    sign: "a name no key holds",
    secret: r.secret,
  });
  assert.equal(noKey.ok, false);
});

const e1 = { id: fill(21), entry: {} } as never;
const view = (over = {}) => ({ open: true, epochs: [e1], key: fill(1), ...over });

test("whyStart: no epoch, a closed channel, no key and a rollover are the reasons; an open epoch with its key is none (5.4, 5.7)", () => {
  assert.equal(whyStart(view({ epochs: [], key: undefined }), false), "no-epoch");
  assert.equal(whyStart(view({ open: false }), false), "closed");
  assert.equal(whyStart(view({ key: undefined }), false), "no-key");
  assert.equal(whyStart(view(), true), "rollover");
  assert.equal(whyStart(view(), false), undefined);
  assert.equal(whyStart(view({ open: false, key: undefined }), true), "closed");
});

test("buildEpoch fails for a two-person channel when one person's log is given twice and the other's is missing", () => {
  const s = scene();
  const { r, view } = built(s);
  const bob = person();
  const bobLog: LoggedEntry[] = [];
  const g = checkDeviceEntry(platform, [], bob.genesis.signed, bob.genesis.sig);
  assert.ok(g.ok);
  bobLog.push(g.value);
  const members: LoggedMember[] = [...view.members];
  const push = (e: { signed: Uint8Array; sig: Uint8Array }, devices: LoggedEntry[]) => {
    const v = checkMemberEntry(platform, members, e.signed, e.sig, devices);
    assert.ok(v.ok);
    members.push(v.value);
  };
  push(memberEntry(s.alice, members, { kind: "add", person: bob.id, role: "member" }), [
    ...r.devices,
  ]);
  push(memberEntry(bob, members, { kind: "accept" }), bobLog);
  const signer = { person: s.alice.id, device: s.bot.id, sign: s.bot.sign, secret: r.secret };
  assert.deepEqual(buildEpoch(platform, members, view.epochs, [r.devices, r.devices], signer), {
    ok: false,
    error: "bad-input",
  });
  assert.equal(buildEpoch(platform, members, view.epochs, [r.devices, bobLog], signer).ok, true);
});

test("keys design 3: an epoch a bot signs with its message key is refused, since that key writes messages alone", () => {
  const s = scene();
  const { r, view } = built(s);
  const verdict = (sign: string) => {
    const made = buildEpoch(platform, view.members, view.epochs, [r.devices], {
      person: s.alice.id,
      device: s.bot.id,
      sign,
      secret: r.secret,
    });
    assert.ok(made.ok);
    const { signed, sig } = made.value;
    const checked = checkEpochEntry(platform, view.epochs, view.members, [r.devices], signed, sig);
    return checked.ok ? null : checked.rule;
  };
  assert.equal(verdict(s.bot.sign), null);
  assert.equal(verdict(s.bot.messageSign), "signature");
});

test("keys design 5: without its person's current secret a device builds no epoch", () => {
  const s = scene();
  const earlier = built(s).r.secret;
  s.entry(s.alice.entry(s.log, { kind: "renew" }));
  const { r, view } = built(s);
  const build = (secret: Bytes | undefined) =>
    buildEpoch(platform, view.members, view.epochs, [r.devices], {
      person: s.alice.id,
      device: s.bot.id,
      sign: s.bot.sign,
      secret,
    });
  assert.equal(build(r.secret).ok, true);
  for (const secret of [undefined, earlier])
    assert.deepEqual(build(secret), { ok: false, error: "bad-input" });
});
