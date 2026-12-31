/**
 * The recovery with the recovery key on the link's controller (recovery design 2.1 to 2.7): the key
 * typed, the reading connection, the two questions, the reset stored and sent, the past opened and
 * done, the refusals, a cancel and each way it stops.
 * The resume and the sheet and entry are `pairing-recovery`'s. The
 * connection is a stand-in; the real relay is `recovery-relay`'s.
 */
import assert from "node:assert/strict";
import { chmodSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Phase, RecoveryStep } from "../../../app/host-interface.ts";
import type { RecoveryReading, RelayEvent } from "../../../app/link/connection.ts";
import type { PairingState } from "../../../app/link/pairing-store.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { enterRecoveryKey, RECEIVE, SIGN } from "../../../src/protocol/index.ts";
import { formatRecoveryKey } from "../../support/recovery-text.ts";
import { fill, until } from "./driver-rig.ts";
import {
  addingRelay,
  delivered,
  devices,
  launched,
  PERSON,
  RELAY_KEY,
  type Rig,
  type RigOptions,
  refused,
  rest,
  rig,
  stored,
} from "./pairing-rig.ts";
import { recoveryKey } from "./recovery-key.ts";

const START = recoveryKey();
const OLD = recoveryKey();
const OLDER = recoveryKey();
/** A new key's id: the current one on the path that made it. */
const NEW = fill(0x77);
const KEPT = fill(0xa1);
const GONE = fill(0xb2);
const SELF = fill(0xc3);
const ENTERED = ["recovery.entered.sign", "recovery.entered.receive"];

const form = (more: object = {}) => ({
  person: toHex(PERSON),
  address: "relay.example:8443",
  relayKey: toHex(RELAY_KEY),
  ...more,
});
const stepOf = (r: Rig): RecoveryStep => {
  const now = r.phase();
  assert.ok(now.is === "recovering", JSON.stringify(now));
  return now.step;
};
const atStep = (is: RecoveryStep["is"]) => (now: Phase) =>
  now.is === "recovering" && now.step.is === is;
const enteredHeld = (r: Rig) => ENTERED.map((name) => r.core.platform().publicKey(name).ok);
const none = [false, false];
/** Whether a typed key is still there to be entered. Ask it when nobody typed since. */
const secretHeld = (r: Rig) => enterRecoveryKey(r.core.platform(), "probe").ok;
const type = async (r: Rig, key: { text: string } | undefined) => {
  await r.wait(atStep("type-key"));
  await r.table["pairing:key-answer"](key ? { key: key.text } : {}, 1);
};
const cancel = async (r: Rig) =>
  await r.table["pairing:cancel"]({ confirmedUnreachable: false }, 1);
const emit = async (r: Rig, ...events: RelayEvent[]) => {
  r.link().emit(...events);
  await r.handled();
};

const row = (id: Uint8Array, active: boolean) => ({
  id,
  kind: "app" as const,
  active,
  addedBy: null,
  position: 0,
  short: `short-${id[0]}`,
});
const logRead = (r: Rig, recoveries = [START.id]) =>
  emit(r, {
    do: "recovery-log",
    person: PERSON,
    length: 3,
    last: fill(8),
    devices: [row(KEPT, true), row(GONE, false), row(SELF, true)],
    recovery: recoveries.at(-1) as Uint8Array,
    recoveries,
  });
const outcome = (
  r: Rig,
  answered: { refused: number } | { fault: string } | { code: number } | { behind: true },
) => emit(r, { do: "recovery", outcome: answered });

/** A recovery of an unpaired Mac up to the reading connection. */
async function reading(o: RigOptions = {}, key = START) {
  const r = await launched(o);
  const asked = r.table["pairing:recover"](form(), 1);
  await type(r, key);
  assert.deepEqual(await asked, {});
  return r;
}
/** Up to the first question. */
async function asked(o: RigOptions = {}, recoveries = [START.id]) {
  const r = await reading(o);
  await logRead(r, recoveries);
  assert.equal(stepOf(r).is, "ask-devices");
  return r;
}
/** `Yes`, or `Continue` on the list with `kept` ticked (every active device of `logRead` by default). */
/** A new pairing of this Mac by a scanned text, until it reads itself in the log. */
async function enterAgain(r: Rig, knocked: ReturnType<typeof addingRelay>) {
  const made = r.links.length;
  assert.deepEqual(await r.table["pairing:enter"]({ text: knocked.text, pasted: false }, 1), {});
  knocked.added();
  await until(
    () => r.links.length > made,
    5,
    () => "the log is not read",
  );
  await emit(r, devices(SELF));
}
const answerDevices = async (r: Rig, someoneElse = false, kept = [KEPT, SELF]) =>
  await r.table["pairing:answer-devices"]({ kept: someoneElse ? [] : kept.map(toHex) }, 1);
const UNSTARTED = /^The recovery could not start: .+\. Check the three values and try again\.$/;
const STOPPED = /^The recovery could not go on: .+\. Start the recovery again\.$/;
/** The line of a form whose act failed, answered in place of a refused call. */
const failedAs = async (answer: unknown, words: RegExp) =>
  assert.match(((await answer) as { failed?: string }).failed ?? "", words);
const answerNewKey = (r: Rig, make: boolean) =>
  Promise.resolve(r.table["pairing:answer-new-key"]({ make }, 1));
/** Up to the reset being sent, with the old key kept. */
async function sent(o: RigOptions = {}, recoveries = [START.id], someoneElse = false) {
  const r = await asked(o, recoveries);
  assert.equal(await answerDevices(r, someoneElse), true);
  assert.deepEqual(await answerNewKey(r, false), {});
  assert.equal(stepOf(r).is, "sending");
  return r;
}
/** The sheet of a new key: its text as the person copies it, and the call that waits for them. */
async function newKeySheet(r: Rig) {
  const answered = answerNewKey(r, true);
  await r.wait((now) => now.is === "sheet");
  const shown = await r.table["pairing:recovery-key"](null, 1);
  assert.ok(shown);
  return { answered, text: formatRecoveryKey(shown) };
}
const sheet = async (r: Rig, confirmed: boolean) =>
  await r.table["pairing:sheet-answer"]({ confirmed }, 1);
/** Up to the reset placed. */
async function placed(recoveries = [START.id], o: RigOptions = {}) {
  const r = await sent(o, recoveries);
  await emit(r, { do: "recovered" });
  return r;
}

const epoch = (
  n: number,
  sealedTo: Uint8Array[],
  more: Partial<RecoveryReading["epochs"][number]> = {},
): RecoveryReading["epochs"][number] => ({
  channel: fill(0x11),
  epoch: fill(n),
  open: false,
  sealedTo,
  space: false,
  ...more,
});
/** What the link has read, then the rest that makes it be looked at. */
async function atRest(
  r: Rig,
  epochs: RecoveryReading["epochs"],
  recoveries = [START.id],
  renewOwed = false,
) {
  r.link().reading = { epochs, recoveries, current: recoveries.at(-1), renewOwed };
  await emit(r, rest());
}
const open = (n: number, to = [START.id]) => epoch(n, to, { open: true });
const waitingFor = (r: Rig) => {
  const step = stepOf(r);
  assert.ok(step.is === "opening", JSON.stringify(step));
  return step;
};
const keysWaited = (r: Rig) => waitingFor(r).waiting.map((missing) => missing.key);
const typeEarlier = async (r: Rig, key: { text: string } | undefined) => {
  const done = r.table["pairing:earlier-key"](null, 1);
  await type(r, key);
  await done;
};
const giveUp = async (r: Rig, key: Uint8Array) =>
  await r.table["pairing:give-up"]({ key: toHex(key) }, 1);

// MARK: the start (2.1 to 2.3)

for (const [name, wrong, refusedField] of [
  ["a wrong address", { address: "nowhere" }, "address"],
  ["a wrong relay key", { relayKey: "04ab" }, "relayKey"],
  ["a wrong person id", { person: "07" }, "person"],
] as const) {
  test(`a recovery with ${name} is refused before anything is written`, async () => {
    const r = await launched();
    assert.deepEqual(await r.table["pairing:recover"](form(wrong), 1), { refused: refusedField });
    assert.equal(r.pairingFile(), false);
    assert.equal(r.has(SIGN), false);
    assert.deepEqual(r.phase(), { is: "unpaired" });
  });
}

test("a recovery is not ready before the launch, while paired, or once the app quits", async () => {
  const notReady = { refused: "notReady" };
  assert.deepEqual(await rig().table["pairing:recover"](form(), 1), notReady);
  const paired = await launched({ keys: true, state: stored("paired") });
  assert.deepEqual(await paired.table["pairing:recover"](form(), 1), notReady);
  const quit = await launched();
  await quit.stop();
  assert.deepEqual(await quit.table["pairing:recover"](form(), 1), notReady);
});

test("the keys are made and the key typed; the reading connection proves with it and sends nothing", async () => {
  const r = await reading();
  assert.deepEqual(r.link().options.recover, {
    key: { id: START.id, sign: "recovery.entered.sign", receiving: "recovery.entered.receive" },
  });
  assert.equal(r.link().started, true);
  assert.equal(stepOf(r).is, "reading");
  const state = r.load();
  assert.deepEqual([state?.stage, state?.intent], ["keys-made", "recover"]);
  assert.equal(r.has(SIGN) && r.has(RECEIVE), true);
});

test("a second recovery from a dead end is refused while the first one starts", async () => {
  const r = await launched({ keys: true, state: stored("paired") });
  await emit(r, refused(1));
  const first = r.table["pairing:recover"](form(), 1);
  assert.deepEqual(await r.table["pairing:recover"](form(), 1), { refused: "notReady" });
  await type(r, START);
  assert.deepEqual(await first, {});
});

test("a dead end starts a recovery after erasing the old keys and pairing", async () => {
  const r = await launched({ keys: true, state: stored("paired", { device: fill(5) }) });
  const before = r.core.platform().publicKey(SIGN);
  await emit(r, refused(1));
  assert.deepEqual(r.phase(), { is: "removed" });
  const started = r.table["pairing:recover"](form(), 1);
  await type(r, START);
  await started;
  assert.notDeepEqual(r.core.platform().publicKey(SIGN), before);
  assert.deepEqual(r.load()?.earlier, fill(5), "the earlier device's id is carried");
  assert.equal(r.load()?.device, undefined);
});

test("a dead end whose erase fails stays one, and the recovery is not started", async (t) => {
  const r = await launched({ keys: true, state: stored("paired") });
  await emit(r, refused(1));
  const folder = join(r.data, "pairing");
  chmodSync(folder, 0o500);
  t.after(() => chmodSync(folder, 0o700));
  await failedAs(r.table["pairing:recover"](form(), 1), UNSTARTED);
  assert.deepEqual(r.phase(), { is: "removed" });
});

test("a key that cannot be made ends the attempt with nothing kept, and the call fails", async () => {
  const r = await launched({
    addon: {
      makeMldsa: () => {
        throw new Error("no enclave");
      },
    },
  });
  await failedAs(r.table["pairing:recover"](form(), 1), UNSTARTED);
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.equal(r.pairingFile(), false);
});

for (const [name, key] of [
  ["declined", undefined],
  ["that does not read", { text: "not a key" }],
] as const) {
  test(`a key ${name} ends the attempt and erases it`, async () => {
    const r = await launched();
    const started = r.table["pairing:recover"](form(), 1);
    await type(r, key);
    assert.deepEqual(await started, {});
    assert.deepEqual(r.phase(), { is: "unpaired" });
    assert.equal(r.pairingFile(), false);
    assert.equal(r.has(SIGN), false);
    assert.equal(r.links.length, 0);
  });
}

test("Cancel while the key is asked erases the attempt", async () => {
  const r = await launched();
  const started = r.table["pairing:recover"](form(), 1);
  await r.wait(atStep("type-key"));
  assert.deepEqual(await cancel(r), { is: "abandoning" });
  assert.deepEqual(await started, {});
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.equal(r.pairingFile(), false);
  assert.equal(r.links.length, 0);
});

test("a Cancel that overtakes the typed key still ends the attempt", async () => {
  const r = await launched();
  const started = r.table["pairing:recover"](form(), 1);
  await r.wait(atStep("type-key"));
  r.table["pairing:key-answer"]({ key: START.text }, 1);
  assert.deepEqual(await cancel(r), { is: "abandoning" });
  await started;
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.equal(r.links.length, 0);
  assert.equal(secretHeld(r), false);
});

test("a Cancel that overtakes a confirmed earlier key changes nothing and holds no secret", async () => {
  const recoveries = [OLD.id, START.id];
  const r = await placed(recoveries);
  await atRest(r, [epoch(2, [OLD.id])], recoveries);
  const asked = r.table["pairing:earlier-key"](null, 1);
  await r.wait(atStep("type-key"));
  r.table["pairing:key-answer"]({ key: OLD.text }, 1);
  assert.deepEqual(await cancel(r), { is: "abandoning" });
  await asked;
  assert.equal(stepOf(r).is, "opening");
  assert.equal(secretHeld(r), false);
  assert.equal(r.core.cancelRequested, false);
});

// MARK: a recovery and `Pair again`, which a removed Mac offers together

async function removed() {
  const r = await launched({ keys: true, state: stored("paired") });
  await emit(r, refused(1));
  assert.deepEqual(r.phase(), { is: "removed" });
  return r;
}

test("a recovery asked while Pair again erases starts after it, and nothing is said over it", async () => {
  const r = await removed();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  r.core.use({ erasing: () => held }); // the erase has begun, and waits inside its turn
  const again = r.table["pairing:pair-again"](null, 1);
  await r.handled();
  const told = r.told("link:phase").length;
  const started = r.table["pairing:recover"](form(), 1);
  await r.handled();
  release();
  assert.equal(await again, true);
  await type(r, START);
  assert.deepEqual(await started, {});
  assert.deepEqual(
    r
      .told("link:phase")
      .slice(told)
      .map((now) => (now.is === "recovering" ? now.step.is : now.is)),
    ["unpaired", "starting", "type-key", "reading"],
  );
});

test("a quit during a recovery's erase writes nothing more", async () => {
  const r = await removed();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  r.core.use({ erasing: () => held });
  const started = r.table["pairing:recover"](form(), 1);
  await r.handled();
  const stopped = r.stop();
  release();
  assert.deepEqual(await started, {});
  await stopped;
  assert.equal(r.pairingFile(), false);
});

test("Pair again asked while a recovery starts answers before the key is typed, and does nothing", async () => {
  const r = await removed();
  const started = r.table["pairing:recover"](form(), 1);
  const again = r.table["pairing:pair-again"](null, 1);
  assert.equal(await again, false);
  await type(r, START);
  assert.deepEqual(await started, {});
  assert.equal(stepOf(r).is, "reading");
});

for (const [name, start] of [
  [
    "the key that starts a recovery",
    async () => {
      const r = await launched();
      return { r, asked: Promise.resolve(r.table["pairing:recover"](form(), 1)) };
    },
  ],
  [
    "the key of a stored reset",
    async () => {
      const state = stored("recovering", {
        proof: fill(3, 3309),
        recovery: {
          made: [],
          reset: { key: START.id, keepOthers: true, active: [], previous: [] },
        },
      });
      const r = await launched({ keys: true, state });
      return { r, asked: Promise.resolve() };
    },
  ],
  [
    "an earlier key",
    async () => {
      const r = await placed([OLD.id, START.id]);
      await atRest(r, [epoch(2, [OLD.id])], [OLD.id, START.id]);
      return { r, asked: Promise.resolve(r.table["pairing:earlier-key"](null, 1)) };
    },
  ],
] as const) {
  test(`a quit that overtakes ${name} says, writes and holds nothing more`, async () => {
    const { r, asked } = await start();
    await r.wait(atStep("type-key"));
    r.table["pairing:key-answer"]({ key: OLD.text }, 1);
    const file = join(r.data, "pairing", "pairing.json");
    const [before, told] = [readFileSync(file, "utf8"), r.said.length];
    const connections = r.links.length;
    const stopped = r.stop();
    await asked;
    await stopped;
    assert.equal(readFileSync(file, "utf8"), before);
    assert.equal(r.links.length, connections);
    const phases = r.said.slice(told).filter((m) => m.is === "event" && m.event === "link:phase");
    assert.deepEqual(phases, []);
  });
}

test("the reading step can be cancelled while the relay answers nothing", async () => {
  const r = await reading();
  assert.deepEqual(await cancel(r), { is: "erased" });
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.equal(r.link().stopped, true);
});

test("Cancel at a question erases the keys, the link and the pairing", async () => {
  const r = await asked();
  assert.deepEqual(await cancel(r), { is: "erased" });
  assert.equal(r.pairingFile(), false);
  assert.equal(r.has(RECEIVE), false);
  assert.deepEqual(enteredHeld(r), none);
});

test("a Cancel whose erase fails answers why", async (t) => {
  const r = await asked();
  const folder = join(r.data, "pairing");
  chmodSync(folder, 0o500);
  t.after(() => chmodSync(folder, 0o700));
  const answered = await cancel(r);
  const at = r.phase();
  assert.ok(at.is === "fault" && answered.is === "failed");
  // The whole sentence, the one the fault shows.
  assert.equal(answered.why, at.advice);
  assert.match(answered.why, /^Pardner could not erase the recovery: .+\. Retry, /);
});

// MARK: the two questions (2.3 steps 4 to 6, 2.4)

const listed = (id: Uint8Array, earlier = false) => ({
  id: toHex(id),
  kind: "app",
  shortForm: `short-${id[0]}`,
  position: 0,
  earlier,
});

test("the log closes the connection and asks the first question with the active devices, in log order", async () => {
  const r = await asked();
  assert.equal(r.link().stopped, true);
  assert.deepEqual(stepOf(r), {
    is: "ask-devices",
    length: 3,
    devices: [listed(KEPT), listed(SELF)],
    earlier: { is: "not-active" },
  });
});

test("the questions answer only in their turn", async () => {
  const r = await reading();
  assert.equal(await answerDevices(r), false);
  assert.deepEqual(await answerNewKey(r, false), { refused: "notReady" });
  await logRead(r);
  assert.deepEqual(await answerNewKey(r, false), { refused: "notReady" });
  assert.equal(await answerDevices(r), true);
  assert.equal(await answerDevices(r), false);
});

test("the devices kept on the list are trusted, and keeping the key makes no new one", async () => {
  const r = await sent();
  const reset = r.link().options.recover?.reset;
  assert.ok(reset);
  assert.deepEqual(reset.trusted, [KEPT, SELF]);
  assert.equal(reset.proof.length, 3309);
  assert.equal(reset.replacement, undefined);
  const state = r.load();
  assert.equal(state?.stage, "recovering");
  assert.equal(state?.intent, undefined);
  assert.deepEqual(state?.proof, reset.proof);
  assert.deepEqual(state?.recovery, {
    made: [],
    reset: { key: START.id, keepOthers: true, active: [KEPT, SELF], previous: [START.id] },
  });
  assert.equal(r.link().started, true);
});

test("Yes keeps this device alone, and stores no device kept", async () => {
  const r = await sent({}, [START.id], true);
  assert.deepEqual(r.link().options.recover?.reset?.trusted, []);
  assert.equal(r.load()?.recovery?.reset?.keepOthers, false);
  assert.deepEqual(r.load()?.recovery?.reset?.active, []);
});

test("a device left unticked is not trusted, and an id the list did not show is never trusted", async () => {
  const r = await asked();
  assert.equal(await answerDevices(r, false, [SELF, GONE, NEW]), true);
  assert.deepEqual(await answerNewKey(r, false), {});
  assert.deepEqual(r.link().options.recover?.reset?.trusted, [SELF]);
  assert.deepEqual(r.load()?.recovery?.reset, {
    key: START.id,
    keepOthers: true,
    active: [SELF],
    previous: [START.id],
  });
});

test("Continue with no row ticked is the reset of Yes", async () => {
  const r = await asked();
  assert.equal(await answerDevices(r, false, []), true);
  assert.deepEqual(await answerNewKey(r, false), {});
  assert.deepEqual(r.link().options.recover?.reset?.trusted, []);
  assert.equal(r.load()?.recovery?.reset?.keepOthers, false);
});

test("a new key's id is stored before it is shown, and its public keys go into the reset", async () => {
  const r = await asked();
  await answerDevices(r);
  const { answered, text } = await newKeySheet(r);
  const made = r.load()?.recovery?.made ?? [];
  assert.equal(made.length, 1);
  const at = r.phase();
  assert.ok(at.is === "sheet" && at.context.includes(`Person: ${toHex(PERSON)}`));
  assert.equal(at.recovering, true, "the sheet says it is a recovery's");
  await sheet(r, true);
  assert.deepEqual(await answered, {});
  assert.equal(stepOf(r).is, "sending");
  const replacement = r.link().options.recover?.reset?.replacement;
  assert.equal(replacement?.signing.length, 1952);
  assert.deepEqual(r.load()?.recovery?.reset?.replacement, replacement);
  assert.deepEqual(r.load()?.recovery?.made, made);
  assert.ok(text.length > 40, "the sheet's key reads as one");
});

test("a declined sheet asks the question again, and a second key can be made", async () => {
  const r = await asked();
  await answerDevices(r);
  const first = await newKeySheet(r);
  await sheet(r, false);
  assert.deepEqual(await first.answered, {});
  assert.equal(stepOf(r).is, "ask-new-key");
  assert.equal(r.load()?.recovery?.made.length, 1);
  assert.equal(r.load()?.stage, "keys-made");
  const second = await newKeySheet(r);
  await sheet(r, true);
  await second.answered;
  assert.equal(r.load()?.recovery?.made.length, 2);
  assert.equal(stepOf(r).is, "sending");
});

for (const [name, act] of [
  [
    "Cancel at the sheet",
    async (r: Rig) => assert.deepEqual(await cancel(r), { is: "abandoning" }),
  ],
  [
    "a Cancel that overtakes the sheet's yes",
    async (r: Rig) => {
      r.table["pairing:sheet-answer"]({ confirmed: true }, 1);
      assert.deepEqual(await cancel(r), { is: "abandoning" });
    },
  ],
] as const) {
  test(`${name} ends the recovery and sends no reset`, async () => {
    const r = await asked();
    await answerDevices(r);
    const connections = r.links.length;
    const { answered } = await newKeySheet(r);
    await act(r);
    assert.deepEqual(await answered, {});
    assert.deepEqual(r.phase(), { is: "unpaired" });
    assert.equal(r.pairingFile(), false);
    assert.equal(r.links.length, connections);
  });
}

test("a quit at the new key's sheet writes and erases nothing more", async () => {
  const r = await asked();
  await answerDevices(r);
  const { answered } = await newKeySheet(r);
  const file = join(r.data, "pairing", "pairing.json");
  const before = readFileSync(file, "utf8");
  await r.stop();
  assert.deepEqual(await answered, {});
  assert.equal(readFileSync(file, "utf8"), before);
});

test("a new key that cannot be stored ends the attempt, and the call fails", async (t) => {
  const r = await asked();
  await answerDevices(r);
  const folder = join(r.data, "pairing");
  chmodSync(folder, 0o500);
  t.after(() => chmodSync(folder, 0o700));
  await failedAs(answerNewKey(r, true), STOPPED);
  assert.equal(r.phase().is, "fault");
});

test("a connection that cannot be made for the reset keeps it stored and offers Retry", async () => {
  const r = await asked();
  await answerDevices(r);
  r.failing.connect = new Error("no socket");
  await failedAs(answerNewKey(r, false), STOPPED);
  const at = r.phase();
  assert.ok(at.is === "fault" && at.kind === "failed", JSON.stringify(at));
  assert.match(
    at.advice,
    /^Pardner could not connect to the relay: .*\. Retry: the recovery goes on where it stopped\.$/,
  );
  assert.equal(r.load()?.stage, "recovering");
  assert.deepEqual(enteredHeld(r), none);
});

// MARK: the relay's answers (2.3 steps 7 and 8, 2.5)

test("the placed reset moves the store to recovered and gives the typed key to the link", async () => {
  const r = await placed();
  const state = r.load();
  assert.equal(state?.stage, "recovered");
  assert.equal(state?.proof, undefined);
  assert.ok(state?.recovery?.reset, "the ids stay for the opening of the past");
  assert.equal(stepOf(r).is, "placed");
  assert.deepEqual(r.link().held, [{ id: START.id, receiving: "recovery.entered.receive" }]);
});

test("a reset's result code changes nothing", async () => {
  const r = await sent();
  await outcome(r, { code: 0 });
  assert.equal(stepOf(r).is, "sending");
});

test("a key that is not current is put away, and another can be typed", async () => {
  const r = await reading();
  await outcome(r, { refused: 3 });
  assert.deepEqual(stepOf(r), { is: "refused", why: "not-current" });
  assert.equal(r.link().stopped, true);
  assert.deepEqual(enteredHeld(r), none);
  const again = r.table["pairing:another-key"](null, 1);
  await type(r, OLD);
  await again;
  assert.equal(stepOf(r).is, "reading");
  assert.equal(r.links.length, 2);
  assert.deepEqual(r.link().options.recover?.key.id, OLD.id);
});

test("a refusal of the person asks for nothing more", async () => {
  const r = await reading();
  await outcome(r, { refused: 2 });
  assert.deepEqual(stepOf(r), { is: "refused", why: "unknown-person" });
  await r.table["pairing:another-key"](null, 1);
  assert.deepEqual(stepOf(r), { is: "refused", why: "unknown-person" });
  assert.equal(await r.table["pairing:quit-recovery"](null, 1), false);
});

for (const [code, why] of [
  [2, "person-gone"],
  [3, "no-longer-current"],
] as const) {
  test(`a stored reset answered ${why} keeps everything, and Quit pauses it until Retry`, async () => {
    const r = await sent();
    await outcome(r, { refused: code });
    assert.deepEqual(stepOf(r), { is: "refused", why });
    assert.deepEqual(await cancel(r), { is: "not-cancellable" });
    assert.equal(await r.table["pairing:quit-recovery"](null, 1), true);
    assert.deepEqual(r.phase(), {
      is: "fault",
      kind: "failed",
      advice:
        "The recovery is paused. Your recovery key and this Mac's keys are kept. Pardner asks for your recovery key again when you press Retry or open it again. Quit Pardner to leave it for now.",
    });
    assert.equal(r.load()?.stage, "recovering");
    assert.equal(r.has(SIGN), true);
    const retried = r.table["pairing:retry"](null, 1);
    await r.wait(atStep("type-key"));
    await retried;
    await type(r, START);
    await r.wait(atStep("sending"));
  });
}

test("Quit is refused where another way exists", async () => {
  const r = await reading();
  assert.equal(await r.table["pairing:quit-recovery"](null, 1), false);
  await outcome(r, { refused: 3 });
  assert.equal(await r.table["pairing:quit-recovery"](null, 1), false);
  assert.deepEqual(stepOf(r), { is: "refused", why: "not-current" });
});

test("nothing cancels a recovery whose reset is stored", async () => {
  const r = await sent();
  assert.deepEqual(await cancel(r), { is: "not-cancellable" });
  await emit(r, { do: "recovered" });
  assert.deepEqual(await cancel(r), { is: "not-cancellable" });
  assert.equal(r.load()?.stage, "recovered");
});

test("a fault of the log stops the recovery and offers only Pair again", async () => {
  const r = await reading();
  await outcome(r, { fault: "a log entry that does not hold" });
  assert.equal(r.phase().is, "link-faulted");
  assert.equal(r.link().stopped, true);
  assert.deepEqual(enteredHeld(r), none);
});

for (const [name, event] of [
  ["a removal", refused(1)],
  ["a put-back relay", delivered({ do: "put-back" })],
  ["a link fault", delivered({ do: "fault" } as never)],
] as const) {
  test(`${name} at recovering puts the typed key away`, async () => {
    const r = await sent();
    assert.deepEqual(enteredHeld(r), [true, true]);
    await emit(r, event);
    assert.notEqual(r.phase().is, "recovering");
    assert.deepEqual(enteredHeld(r), none);
  });
}

// MARK: opening the past and done (2.6)

test("done on the keep path drops the keys and says to keep the key typed to start", async () => {
  const r = await placed();
  await atRest(r, [open(1)]);
  assert.deepEqual(stepOf(r), { is: "done", destroyable: [], keep: toHex(START.id) });
  const state = r.load();
  assert.equal(state?.stage, "paired");
  assert.equal(state?.recovery, undefined);
  assert.deepEqual(enteredHeld(r), none);
  assert.deepEqual(await cancel(r), { is: "not-cancellable" });
  await r.table["pairing:recovery-done"](null, 1);
  assert.deepEqual(r.phase(), { is: "paired" });
  await r.table["pairing:recovery-done"](null, 1);
  assert.deepEqual(r.phase(), { is: "paired" });
});

test("done stores this Mac's new id, from the log it read, and keeps the earlier one", async () => {
  const state = stored("paired", { device: fill(5) });
  const r = await launched({ state });
  assert.deepEqual(r.phase(), { is: "keys-missing" });
  const started = r.table["pairing:recover"](form(), 1);
  await type(r, START);
  await started;
  await logRead(r);
  await answerDevices(r);
  await answerNewKey(r, false);
  await emit(r, { do: "recovered" }, devices(SELF));
  await atRest(r, [open(1)]);
  assert.equal(stepOf(r).is, "done");
  assert.deepEqual(r.load()?.device, SELF);
  assert.deepEqual(r.load()?.earlier, fill(5));
});

test("done with no log read stores this Mac's id at the next one", async () => {
  const r = await placed();
  await atRest(r, [open(1)]);
  assert.equal(r.load()?.device, undefined);
  await emit(r, devices(SELF));
  assert.deepEqual(r.load()?.device, SELF);
});

test("an epoch sealed to an earlier key waits; typing the key lets done name what to destroy", async () => {
  const recoveries = [OLD.id, START.id, NEW];
  const r = await placed(recoveries);
  await atRest(r, [open(1, [NEW]), epoch(2, [OLD.id, NEW])], recoveries);
  assert.deepEqual(keysWaited(r), [toHex(OLD.id), toHex(NEW)], "any key it is sealed to opens it");
  assert.deepEqual(waitingFor(r).waiting[0], {
    key: toHex(OLD.id),
    isCurrent: false,
    epochs: [
      {
        channel: toHex(fill(0x11)),
        epoch: toHex(fill(2)),
        place: 1,
        space: false,
        unopened: { count: 0 },
      },
    ],
  });
  await typeEarlier(r, OLD);
  assert.deepEqual(
    r.link().held.map((key) => key.receiving),
    ["recovery.entered.receive", "recovery.earlier.1.receive"],
  );
  // On the new key's path the key typed to start can go as well.
  assert.deepEqual(stepOf(r), { is: "done", destroyable: [toHex(START.id), toHex(OLD.id)] });
  assert.equal(r.core.platform().publicKey("recovery.earlier.1.receive").ok, false);
});

for (const [name, key] of [
  ["that is none of the log's recovery keys", OLDER],
  ["already held", START],
] as const) {
  test(`a typed key ${name} is put away and said so`, async () => {
    const recoveries = [OLD.id, START.id];
    const r = await placed(recoveries);
    await atRest(r, [epoch(2, [OLD.id])], recoveries);
    await typeEarlier(r, key);
    assert.equal(waitingFor(r).refusedKey, true);
    assert.equal(r.link().held.length, 1);
    assert.equal(r.core.platform().publicKey("recovery.earlier.1.receive").ok, false);
  });
}

test("an earlier key the link refuses is put away and said so", async () => {
  const recoveries = [OLD.id, START.id];
  const r = await placed(recoveries);
  await atRest(r, [epoch(2, [OLD.id])], recoveries);
  r.link().takesRecovery = false;
  await typeEarlier(r, OLD);
  assert.equal(waitingFor(r).refusedKey, true);
  assert.deepEqual(keysWaited(r), [toHex(OLD.id)]);
  assert.equal(r.core.platform().publicKey("recovery.earlier.1.receive").ok, false);
});

for (const [name, key] of [
  ["declined", undefined],
  ["that does not read", { text: "not a key" }],
] as const) {
  test(`an earlier key ${name} changes nothing, and it can be asked again`, async () => {
    const recoveries = [OLD.id, START.id];
    const r = await placed(recoveries);
    await atRest(r, [epoch(2, [OLD.id])], recoveries);
    await typeEarlier(r, key);
    assert.equal(waitingFor(r).refusedKey, false);
    assert.deepEqual(keysWaited(r), [toHex(OLD.id)]);
    await typeEarlier(r, OLD);
    assert.equal(stepOf(r).is, "done");
    assert.equal(r.link().held.at(-1)?.receiving, "recovery.earlier.2.receive");
  });
}

test("an earlier key and a given up one answer only while the past is being opened", async () => {
  const r = await sent();
  await r.table["pairing:earlier-key"](null, 1);
  await giveUp(r, OLD.id);
  assert.equal(stepOf(r).is, "sending");
});

test("a removal while an earlier key is typed is not overwritten", async () => {
  const recoveries = [OLD.id, START.id];
  const r = await placed(recoveries);
  await atRest(r, [epoch(2, [OLD.id])], recoveries);
  const done = r.table["pairing:earlier-key"](null, 1);
  await r.wait(atStep("type-key"));
  await emit(r, refused(1));
  await done;
  assert.deepEqual(r.phase(), { is: "removed" });
});

test("giving up a key lets done stop waiting on its epochs", async () => {
  const recoveries = [OLD.id, START.id];
  const r = await placed(recoveries);
  await atRest(r, [open(1), epoch(2, [OLD.id])], recoveries);
  await giveUp(r, OLDER.id);
  assert.equal(stepOf(r).is, "opening", "a key that is not waited on is not given up");
  await giveUp(r, OLD.id);
  assert.deepEqual(stepOf(r), { is: "done", destroyable: [], keep: toHex(START.id) });
});

test("an epoch sealed to a held key that did not open does not block done", async () => {
  const recoveries = [OLD.id, START.id];
  const r = await placed(recoveries);
  await atRest(r, [open(1), epoch(2, [START.id])], recoveries);
  assert.equal(stepOf(r).is, "done");
});

test("done, and an old key called destroyable, wait for the renew that holds every earlier secret", async () => {
  const recoveries = [OLD.id, START.id];
  const r = await placed(recoveries);
  await atRest(r, [open(1), epoch(2, [OLD.id])], recoveries);
  // What the link reads once it holds the key: every epoch open, and the last block still without what that key opened.
  const read = { epochs: [open(1), open(2, [OLD.id])], recoveries, current: START.id };
  r.link().reading = { ...read, renewOwed: true };
  await typeEarlier(r, OLD);
  assert.deepEqual(waitingFor(r).waiting, [], "no key is asked: the renew is on its way");
  await atRest(r, [open(1), open(2, [OLD.id])], recoveries);
  assert.deepEqual(stepOf(r), { is: "done", destroyable: [toHex(OLD.id)], keep: toHex(START.id) });
});

test("done does not wait for an open epoch to be sealed to the current key", async () => {
  const r = await placed();
  await atRest(r, [open(1), open(2, [OLD.id])]);
  assert.deepEqual(stepOf(r), { is: "done", destroyable: [], keep: toHex(START.id) });
});

test("the list gives each epoch its place in its channel, its dates and its class", async () => {
  const recoveries = [OLD.id, OLDER.id, START.id];
  const r = await placed(recoveries);
  const other = fill(0x22);
  await atRest(
    r,
    [
      open(1),
      epoch(2, [OLD.id, OLD.id, fill(9)], { unopened: { count: 3, first: 10, last: 20 } }),
      epoch(3, [OLDER.id, OLD.id], { channel: other, space: true }),
      epoch(4, [fill(9)]),
    ],
    recoveries,
  );
  const [old, older] = waitingFor(r).waiting;
  assert.deepEqual(
    waitingFor(r).waiting.map((missing) => missing.key),
    [toHex(OLD.id), toHex(OLDER.id)],
  );
  assert.deepEqual(
    old?.epochs.map((e) => [e.channel, e.place, e.space, e.unopened]),
    [
      [toHex(fill(0x11)), 1, false, { count: 3, first: 10, last: 20 }],
      [toHex(other), 0, true, { count: 0 }],
    ],
  );
  assert.equal(older?.epochs.length, 1);
});

test("a restart at recovered asks for the key typed to start, marked current and never given up", async () => {
  const state = stored("recovered", {
    recovery: { made: [], reset: { key: START.id, keepOthers: true, active: [], previous: [] } },
  });
  const r = await launched({ keys: true, state });
  assert.equal(stepOf(r).is, "placed");
  await atRest(r, [epoch(1, [START.id])]);
  assert.equal(waitingFor(r).waiting[0]?.isCurrent, true);
  await giveUp(r, START.id);
  assert.equal(waitingFor(r).waiting.length, 1);
  await typeEarlier(r, START);
  // Held under an earlier name: it is not said to be the one typed to start.
  assert.deepEqual(stepOf(r), { is: "done", destroyable: [] });
});

test("a key the link did not take at placed is asked for, and put away", async () => {
  const r = await sent();
  r.link().takesRecovery = false;
  await emit(r, { do: "recovered" });
  assert.deepEqual(enteredHeld(r), none);
  await atRest(r, [epoch(1, [START.id])]);
  assert.deepEqual(keysWaited(r), [toHex(START.id)]);
});

test("nothing is declared between a new dial and the next rest", async () => {
  const recoveries = [OLD.id, START.id];
  const r = await placed(recoveries);
  await atRest(r, [open(1), epoch(2, [OLD.id])], recoveries);
  await emit(r, { do: "dialing", purpose: "active" });
  await giveUp(r, OLD.id);
  assert.equal(stepOf(r).is, "placed");
  await atRest(r, [open(1), epoch(2, [OLD.id])], recoveries);
  assert.equal(stepOf(r).is, "done", "the key stays given up");
});

test("a new connection holds no key the last one did", async () => {
  const recoveries = [OLD.id, OLDER.id, START.id];
  const waiting = [epoch(2, [OLD.id]), epoch(3, [OLDER.id])];
  const r = await placed(recoveries);
  await atRest(r, waiting, recoveries);
  await typeEarlier(r, OLD);
  assert.deepEqual(keysWaited(r), [toHex(OLDER.id)]);
  await emit(r, { do: "store-failed" });
  assert.equal(r.phase().is, "fault");
  assert.equal(r.core.platform().publicKey("recovery.earlier.1.receive").ok, false);
  await r.table["pairing:retry"](null, 1);
  await atRest(r, waiting, recoveries);
  assert.deepEqual(keysWaited(r), [toHex(OLD.id), toHex(OLDER.id)]);
  await typeEarlier(r, OLD);
  assert.deepEqual(
    r.link().held.map((key) => key.receiving),
    ["recovery.earlier.1.receive"],
  );
});

test("done is declared once when two looks meet", async () => {
  const recoveries = [OLD.id, START.id];
  const r = await placed(recoveries);
  await atRest(r, [open(1), epoch(2, [OLD.id])], recoveries);
  let release!: () => void;
  r.link().readingGate = new Promise((resolve) => {
    release = resolve;
  });
  r.link().emit(rest());
  const given = giveUp(r, OLD.id);
  await new Promise((resolve) => setImmediate(resolve));
  release();
  await given;
  await r.handled();
  const done = r.told("link:phase").filter((p) => p.is === "recovering" && p.step.is === "done");
  assert.equal(done.length, 1);
});

test("done that cannot be saved is a fault, and nothing is said to be destroyed", async (t) => {
  const r = await placed();
  const folder = join(r.data, "pairing");
  chmodSync(folder, 0o500);
  t.after(() => chmodSync(folder, 0o700));
  await atRest(r, [open(1)]);
  assert.equal(r.phase().is, "fault");
});

// MARK: this Mac's earlier keys (2.4)

async function firstQuestion(r: Rig) {
  const started = r.table["pairing:recover"](form(), 1);
  await type(r, START);
  await started;
  await logRead(r);
  const step = stepOf(r);
  assert.ok(step.is === "ask-devices");
  // The row of this Mac's earlier keys says so, and only when the step names them.
  const marked = step.devices.filter((d) => d.earlier).map((d) => d.id);
  assert.deepEqual(marked, step.earlier.is === "named" ? [toHex(SELF)] : []);
  return step.earlier;
}
const pairedAs = (device?: Uint8Array): PairingState =>
  stored("paired", { ...(device && { device }) });

test("the earlier device is named when this Mac's keys are not here, and its row is marked", async () => {
  const r = await launched({ state: pairedAs(SELF) });
  assert.deepEqual(await firstQuestion(r), { is: "named" });
});

test("a Mac paired before with no stored id gets the line that names nothing, also after a cancel", async () => {
  const r = await launched({ state: pairedAs() });
  assert.deepEqual(await firstQuestion(r), { is: "unnamed" });
  await cancel(r);
  assert.deepEqual(await firstQuestion(r), { is: "unnamed" });
});

test("a pairing made since says nothing of the earlier keys of a recovery before it", async () => {
  const knocked = addingRelay();
  const r = await launched({ state: pairedAs(), host: knocked.host });
  assert.deepEqual(await firstQuestion(r), { is: "unnamed" });
  await cancel(r);
  await enterAgain(r, knocked);
  assert.deepEqual(r.phase(), { is: "paired" });
  // Another relay key answers: Pair again is offered, and ends at `unpaired`.
  await emit(r, { do: "unreached", otherKey: true });
  assert.equal(await r.table["pairing:pair-again"](null, 1), true);
  assert.deepEqual(await firstQuestion(r), { is: "not-active" });
});

test("an earlier device that is not active in the log is not mentioned", async () => {
  const r = await launched({ state: pairedAs(GONE) });
  assert.deepEqual(await firstQuestion(r), { is: "not-active" });
});

test("after removed with no stored id nothing is said of earlier keys", async () => {
  const r = await launched({ keys: true, state: pairedAs() });
  await emit(r, refused(1));
  assert.deepEqual(await firstQuestion(r), { is: "not-active" });
});

test("a cancel keeps the earlier device for the next attempt, and across a restart", async () => {
  const r = await launched({ state: pairedAs(SELF) });
  await firstQuestion(r);
  await cancel(r);
  assert.equal(r.pairingFile(), true);
  await r.stop();
  const again = await launched({ data: r.data });
  assert.deepEqual(again.phase(), { is: "unpaired" });
  assert.deepEqual(await firstQuestion(again), { is: "named" });
});

test("a store at recovering never names the device before that recovery", async () => {
  const state = stored("recovering", {
    proof: fill(3, 3309),
    earlier: SELF,
    recovery: {
      made: [],
      reset: { key: START.id, keepOthers: true, active: [], previous: [] },
    },
  });
  const r = await launched({ state });
  assert.deepEqual(r.phase(), { is: "keys-missing" });
  assert.deepEqual(await firstQuestion(r), { is: "unnamed" });
});

// MARK: the ids of keys made (2.5 row 1)

test("the key made in a recovery that stopped is named, and nothing is sent", async () => {
  const state = stored("keys-made", {
    intent: "recover",
    person: PERSON,
    recovery: { made: [START.id] },
  });
  const r = await launched({ keys: true, state });
  const started = r.table["pairing:recover"](form(), 1);
  await type(r, START);
  await started;
  assert.deepEqual(stepOf(r), { is: "refused", why: "made-earlier" });
  assert.equal(r.links.length, 0);
  assert.deepEqual(r.load()?.recovery?.made, [START.id], "carried to the next attempt");
});

test("the current key of a placed recovery is not called one that opens nothing", async () => {
  const keys = { signing: fill(1, 1952), receiving: fill(2, 1249) };
  const state = stored("recovered", {
    recovery: {
      made: [OLD.id, START.id],
      reset: { key: OLDER.id, keepOthers: true, active: [], replacement: keys, previous: [] },
    },
  });
  const r = await launched({ state });
  const started = r.table["pairing:recover"](form(), 1);
  await type(r, START);
  await started;
  assert.equal(stepOf(r).is, "reading");
  assert.deepEqual(r.load()?.recovery?.made, [OLD.id]);
});

// MARK: the floor: the device log this Mac read before

const FLOOR = { length: 2, last: fill(0x4c) };
const SEEN = { length: 3, last: fill(8) }; // what `logRead` serves

test("a paired Mac stores the length and last id of each log it reads, and so does one at recovered", async () => {
  const r = await launched({ keys: true, state: stored("paired") });
  await emit(r, devices(SELF));
  assert.deepEqual(r.load()?.log, { length: 1, last: PERSON });
  const grown = [PERSON, fill(0x4b), fill(0x4c), fill(0x4d)];
  await emit(r, { ...devices(SELF), length: 4, last: fill(0x4d), entries: grown } as RelayEvent);
  assert.deepEqual(r.load()?.log, { length: 4, last: fill(0x4d) });
  const reset = { key: START.id, keepOthers: true, active: [], previous: [] };
  const state = stored("recovered", { recovery: { made: [], reset } });
  const after = await launched({ keys: true, state });
  await emit(after, devices(SELF));
  assert.equal(after.load()?.stage, "recovered");
  assert.deepEqual(after.load()?.log, { length: 1, last: PERSON });
});

test("the stored floor only rises: a shorter log and a forked one leave it, a grown one raises it", async () => {
  const [a, b, c, d] = [fill(0x41), fill(0x42), fill(0x43), fill(0x44)];
  const read = (...entries: Uint8Array[]) =>
    ({
      ...devices(SELF),
      length: entries.length,
      last: entries.at(-1),
      entries,
    }) as RelayEvent;
  const r = await launched({ keys: true, state: stored("paired") });
  await emit(r, read(PERSON, a, b));
  const floor = { length: 3, last: b };
  assert.deepEqual(r.load()?.log, floor);
  await emit(r, read(PERSON, a));
  assert.deepEqual(r.load()?.log, floor, "a shorter log");
  await emit(r, read(PERSON, a, c, d));
  assert.deepEqual(r.load()?.log, floor, "a log that holds another entry at the floor");
  await emit(r, read(PERSON, a, c));
  assert.deepEqual(r.load()?.log, floor, "a fork as long as the floor");
  await emit(r, read(PERSON, a, b, d));
  assert.deepEqual(r.load()?.log, { length: 4, last: d }, "a grown log");
});

test("a log is not stored once the pairing ended while the join was completed", async () => {
  const r = await launched({ keys: true, state: stored("paired") });
  r.link().emit(devices(SELF));
  // Queued behind the handler's own start, so it runs while the handler waits for `completeJoin`.
  queueMicrotask(() => void r.stop());
  await r.handled();
  assert.equal(
    JSON.parse(readFileSync(join(r.data, "pairing", "pairing.json"), "utf8")).log,
    undefined,
  );
});

test("an entry stores the log it ends on", async () => {
  const knocked = addingRelay();
  const r = await launched({ host: knocked.host });
  await enterAgain(r, knocked);
  assert.deepEqual(r.phase(), { is: "paired" });
  assert.deepEqual(r.load()?.log, { length: 1, last: PERSON });
});

test("a recovery carries the floor of the same person and gives it to the reading connection", async () => {
  const r = await reading({ state: stored("paired", { log: FLOOR }) });
  assert.deepEqual(r.link().options.recover?.floor, FLOOR);
  assert.deepEqual(r.load()?.log, FLOOR);
  const other = await reading({ state: stored("paired", { person: fill(9), log: FLOOR }) });
  assert.equal(other.link().options.recover?.floor, undefined, "another person's log");
  assert.equal(other.load()?.log, undefined);
});

test("the floor is raised to the log the person saw: stored with the reset and given to the reset connection", async () => {
  const r = await sent({ state: stored("paired", { log: FLOOR }) });
  assert.deepEqual(r.load()?.log, SEEN);
  assert.deepEqual(r.link().options.recover?.floor, SEEN);
  const first = await sent();
  assert.deepEqual(first.link().options.recover?.floor, SEEN, "a first recovery too");
});

test("a log behind the floor before a reset is stored is refused: nothing to type, Cancel erases the attempt and keeps the floor", async () => {
  const r = await reading({ state: stored("paired", { log: FLOOR }) });
  await outcome(r, { behind: true });
  assert.deepEqual(stepOf(r), { is: "refused", why: "older-log" });
  assert.equal(r.link().stopped, true);
  assert.deepEqual(enteredHeld(r), none);
  await r.table["pairing:another-key"](null, 1);
  assert.deepEqual(stepOf(r), { is: "refused", why: "older-log" });
  assert.equal(await r.table["pairing:quit-recovery"](null, 1), false);
  assert.deepEqual(await cancel(r), { is: "erased" });
  assert.deepEqual(r.load()?.log, FLOOR, "the pairing file stays, with the floor");
  assert.equal(r.has(SIGN), false);
});

test("a log behind the floor after a reset is stored keeps everything, and Quit pauses it", async () => {
  const r = await sent({ state: stored("paired", { log: FLOOR }) });
  await outcome(r, { behind: true });
  assert.deepEqual(stepOf(r), { is: "refused", why: "older-log", stored: true });
  assert.equal(r.link().stopped, true);
  assert.deepEqual(await cancel(r), { is: "not-cancellable" });
  await r.table["pairing:another-key"](null, 1);
  assert.equal(stepOf(r).is, "refused");
  assert.equal(await r.table["pairing:quit-recovery"](null, 1), true);
  assert.equal(r.phase().is, "fault");
  assert.equal(r.load()?.stage, "recovering");
  assert.deepEqual(r.load()?.log, SEEN);
});

test("a restart at keys-made keeps the file that holds the floor", async () => {
  const state = stored("keys-made", {
    intent: "recover",
    person: PERSON,
    recovery: { made: [] },
    log: FLOOR,
  });
  const r = await launched({ keys: true, state });
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.equal(r.has(SIGN), false);
  assert.deepEqual(r.load()?.log, FLOOR);
});
