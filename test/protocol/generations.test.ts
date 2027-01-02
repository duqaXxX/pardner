/**
 * A person's reading secrets (keys design 4), on real logs and real seals: which claims of a block count, what the seals give
 * where a block is empty or false, and when an app owes a `renew`. Each of section 11's rules that lives in `generations.ts`
 * has its test here.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { generated } from "../../src/protocol/device-builders.ts";
import {
  checkDeviceEntry,
  encodeDeviceEntry,
  generationOf,
  idKey,
  type LoggedEntry,
} from "../../src/protocol/device-log.ts";
import { opensItsOwn, owesRenew, type Secrets, secretsOf } from "../../src/protocol/generations.ts";
import { labelBytes } from "../../src/protocol/labels.ts";
import type { Platform } from "../../src/protocol/platform.ts";
import { platform } from "../relay/support.ts";
import {
  genesisLog,
  type Keyed,
  keyed,
  person,
  secretOfLog,
  secretsOfLog,
  signedBy,
} from "../relay/world.ts";

function append(log: LoggedEntry[], made: { signed: Uint8Array; sig: Uint8Array }) {
  const verdict = checkDeviceEntry(platform, log, made.signed, made.sig);
  assert.ok(verdict.ok, verdict.ok ? "" : verdict.rule);
  log.push(verdict.value);
  return verdict.value;
}

/** A `renew` by the person's first device whose block holds `block`, true or not. */
function renew(p: ReturnType<typeof person>, log: LoggedEntry[], block: Secrets) {
  const at = { person: p.id, seq: log.length, prev: log.at(-1)?.id, signer: p.first.id };
  const made = generated(platform, log, at, { kind: "renew" }, block);
  return append(log, signedBy(p.first, encodeDeviceEntry(made)));
}

const opener = (k: Keyed) => ({ id: k.id, receiving: k.sign.replace(/\.s$/, ".r") });
const idOf = (log: readonly LoggedEntry[]) => idKey((generationOf(log) as { id: Uint8Array }).id);

test("a block's claim is a secret only when its generation's key answers to it, and the seal behind it gives the true one", () => {
  const p = person();
  const log = genesisLog(p);
  const [first, secret] = [idOf(log), secretOfLog(log)];
  renew(p, log, new Map([[first, platform.random(32)]]));
  const held = secretsOf(platform, log, [opener(p.first)]);
  assert.deepEqual(held.get(first), secret);
  assert.equal(owesRenew(platform, log, held), true, "the block gives it wrongly");
});

test("with an empty block the earlier secrets come from the seals, an add's included, and the next renew's block holds them all", () => {
  const p = person();
  const log = genesisLog(p);
  const [first, one] = [idOf(log), secretOfLog(log)];
  const other = keyed();
  append(log, p.add(log, other));
  renew(p, log, new Map());
  const second = idOf(log);
  // The added device has no seal in the genesis: the first secret reaches it through its add alone.
  const held = secretsOf(platform, log, [opener(other)]);
  assert.deepEqual([...held.keys()].sort(), [first, second].sort());
  assert.deepEqual(held.get(first), one);
  assert.equal(
    owesRenew(platform, log, held),
    true,
    "the last block lacks a secret this app holds",
  );
  renew(p, log, held);
  const after = secretsOf(platform, log, [opener(other)]);
  assert.equal(owesRenew(platform, log, after), false);
  // A device added now holds its add's seal alone, and the one block gives it every earlier secret.
  const late = keyed();
  append(log, p.add(log, late));
  assert.equal(secretsOf(platform, log, [opener(late)]).size, 3);
});

test("an app owes a renew where it holds no secret of the current generation, and none where the block holds all it has", () => {
  const p = person();
  const log = genesisLog(p);
  assert.equal(owesRenew(platform, log, secretsOfLog(log)), false, "a genesis");
  renew(p, log, secretsOfLog(log));
  assert.equal(owesRenew(platform, log, secretsOfLog(log)), false, "a whole block");
  assert.equal(owesRenew(platform, log, new Map()), true, "its own seal did not open");
});

test("each entry built draws a new secret, also where the one before was refused and it is built again", () => {
  const p = person();
  const log = genesisLog(p);
  const held = secretsOfLog(log);
  const at = { person: p.id, seq: 1, prev: log[0]?.id, signer: p.first.id };
  const [one, two] = [0, 1].map(
    () =>
      (generated(platform, log, at, { kind: "renew" }, held) as { reading: { key: Uint8Array } })
        .reading.key,
  );
  const current = (generationOf(log) as { key: Uint8Array }).key;
  assert.notDeepEqual(one, two);
  assert.notDeepEqual(one, current);
  assert.notDeepEqual(two, current);
});

test("keys design 4: the seal an app makes to its own key is under a label of its own, never a reading secret's", () => {
  const k = keyed();
  const infos: Uint8Array[] = [];
  const seen: Platform = Object.assign(Object.create(platform), {
    hpkeSeal: (...a: Parameters<Platform["hpkeSeal"]>) => {
      infos.push(a[1]);
      return platform.hpkeSeal(...a);
    },
  });
  assert.equal(opensItsOwn(seen, k.keys, opener(k).receiving), true);
  assert.deepEqual(infos, [labelBytes("reading-probe")]);
});

test("keys design 3: a key store that fails for the device leaves a typed recovery key to open the secrets", () => {
  const p = person();
  const log = genesisLog(p);
  const device = opener(p.first);
  const flaky: Platform = Object.assign(Object.create(platform), {
    hpkeOpen: (...a: Parameters<Platform["hpkeOpen"]>) => {
      if (a[0] === device.receiving) throw new Error("the key store failed");
      return platform.hpkeOpen(...a);
    },
  });
  const held: Secrets = new Map();
  const recovery = { ...opener(p.recovery), id: p.recovery.recoveryId };
  assert.throws(() => secretsOf(flaky, log, [device, recovery], held), /key store/);
  assert.deepEqual(
    held.get(idOf(log)),
    secretOfLog(log),
    "the failure is told, and nothing is lost",
  );
});
