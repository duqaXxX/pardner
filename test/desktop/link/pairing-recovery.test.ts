/**
 * The recovery key's two ways through the link (the sheet that shows one, the entry that takes one;
 * P1 design 2.2, O2, O3) and the resume of a stored recovery (recovery design 2.7).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Answered } from "../../../app/link/sheet.ts";
import type { LoggedEntry } from "../../../src/protocol/device-log.ts";
import { encodeDevicePossession } from "../../../src/protocol/device-log.ts";
import type { Frame } from "../../../src/protocol/frames.ts";
import {
  createRecoveryKey,
  enterRecoveryKey,
  RECEIVE,
  SIGN,
  showRecoveryKey,
} from "../../../src/protocol/index.ts";
import { type RecoverOptions, Recovery } from "../../../src/protocol/recover.ts";
import { receivingOf, scene } from "../../protocol/reading-world.ts";
import { platform } from "../../relay/support.ts";
import { keyed } from "../../relay/world.ts";
import { formatRecoveryKey } from "../../support/recovery-text.ts";
import { fill } from "./driver-rig.ts";
import {
  launched,
  PERSON,
  type Rig,
  type RigOptions,
  refused,
  rig,
  stored,
} from "./pairing-rig.ts";
import { recoveryKey } from "./recovery-key.ts";

const START = recoveryKey();
const NEXT = recoveryKey();
const reset = (more: object = {}) => ({
  key: START.id,
  keepOthers: true,
  active: [fill(1), fill(2)],
  previous: [],
  ...more,
});
const recovering = (more: object = {}) =>
  stored("recovering", { proof: fill(3, 3309), recovery: { made: [], reset: reset(more) } });
const atEntry = (r: Rig) => {
  const at = r.phase();
  return at.is === "recovering" && at.step.is === "type-key";
};
const answerKey = (r: Rig, key?: string) =>
  r.table["pairing:key-answer"](key === undefined ? {} : { key }, 1);
const shownKey = async (r: Rig) => await r.table["pairing:recovery-key"](null, 1);
const step = (is: string, more: object = {}) => ({ is: "recovering", step: { is, ...more } });

// MARK: a restart

for (const [name, made, earlier, note, kept] of [
  ["that made nothing", false, false, undefined, false],
  ["that made a new key", true, false, "stale-recovery-key", true],
  ["of a Mac with an earlier device", false, true, undefined, true],
] as const) {
  test(`a recovery stopped at keys-made ${name} starts over`, async () => {
    const state = stored("keys-made", {
      intent: "recover",
      person: PERSON,
      recovery: { made: made ? [fill(4)] : [] },
      ...(earlier && { earlier: fill(5) }),
    });
    const r = await launched({ keys: true, state });
    assert.deepEqual(r.phase(), { is: "unpaired", ...(note && { note }) });
    assert.equal(r.has(SIGN) || r.has(RECEIVE), false);
    assert.equal(r.pairingFile(), kept, "the ids made and the earlier device's are in the file");
    await r.stop();
    const again = await launched({ data: r.data });
    assert.deepEqual(again.phase(), r.phase());
  });
}

for (const stage of ["recovering", "recovered"] as const) {
  test(`a recovery at ${stage} whose keys are gone is keys-missing and nothing is erased`, async () => {
    const state =
      stage === "recovering"
        ? recovering()
        : stored("recovered", { recovery: { made: [], reset: reset() } });
    const r = await launched({ state });
    assert.deepEqual(r.phase(), { is: "keys-missing" });
    assert.equal(r.core.state(), undefined);
    assert.equal(r.load()?.stage, stage);
    assert.equal(r.links.length, 0);
  });
}

test("a recovery already placed runs an ordinary connection", async () => {
  const state = stored("recovered", { recovery: { made: [], reset: reset() } });
  const r = await launched({ keys: true, state });
  assert.deepEqual(r.phase(), step("placed"));
  assert.equal(r.links.length, 1);
  assert.equal(r.link().options.recover, undefined);
});

for (const keepOthers of [true, false]) {
  test(`a stored recovery asks for the key and sends the reset with ${keepOthers ? "the other devices" : "this device alone"}`, async () => {
    const replacement = { signing: NEXT.signing, receiving: NEXT.receiving };
    const r = await launched({ keys: true, state: recovering({ keepOthers, replacement }) });
    assert.equal(atEntry(r), true, "launch does not wait for the person");
    assert.equal(r.links.length, 0);
    await answerKey(r, ` ${START.text.toLowerCase()} `);
    await r.wait((p) => p.is === "recovering" && p.step.is === "sending");
    assert.deepEqual(r.link().options.recover, {
      key: { id: START.id, sign: "recovery.entered.sign", receiving: "recovery.entered.receive" },
      reset: {
        proof: fill(3, 3309),
        trusted: keepOthers ? [fill(1), fill(2)] : [],
        replacement,
      },
    });
    const signed = r.core.platform().sign("recovery.entered.sign", fill(1));
    assert.ok(signed.ok, "the typed key is held for the connection");
  });
}

for (const [name, text, replaced, why] of [
  ["another key", recoveryKey().text, false, "not-the-start-key"],
  ["the new key", NEXT.text, true, "your-new-key"],
  ["a new key none was made for", NEXT.text, false, "not-the-start-key"],
  ["a text that does not read", "not a key", false, "not-typed"],
  ["nothing", undefined, false, "not-typed"],
] as const) {
  test(`a stored recovery answered with ${name} is refused and keeps everything`, async () => {
    const replacement = replaced && { signing: NEXT.signing, receiving: NEXT.receiving };
    const state = recovering(replacement ? { replacement } : {});
    const r = await launched({ keys: true, state });
    await answerKey(r, text);
    await r.wait((p) => p.is === "recovering" && p.step.is === "refused");
    assert.deepEqual(r.phase(), step("refused", { why }));
    assert.equal(r.links.length, 0);
    assert.equal(r.load()?.stage, "recovering");
    assert.equal(r.has(SIGN) && r.has(RECEIVE), true);
    assert.equal(r.core.platform().sign("recovery.entered.sign", fill(1)).ok, false);
  });
}

/**
 * How a reset connection given `floor` ends on `served`, the entries of alice's log in the protocol's own
 * scene: the floor is what the app stored, the rest is the scene's.
 */
function resetOn(
  served: { signed: Uint8Array; sig: Uint8Array }[],
  floor: RecoverOptions["floor"],
  s: ReturnType<typeof scene>,
) {
  const fresh = keyed();
  const proof = platform.sign(fresh.sign, encodeDevicePossession(s.alice.id, fresh.device));
  assert.ok(proof.ok);
  const r = new Recovery(
    {
      who: { ...s.who, self: fresh.id, receiving: receivingOf(fresh) },
      keys: fresh.device,
      sign: fresh.sign,
      patience: 10 ** 9,
      key: {
        id: s.alice.recovery.recoveryId,
        sign: s.alice.recovery.sign,
        receiving: receivingOf(s.alice.recovery),
      },
      reset: { proof: proof.value, trusted: [s.bot.id] },
      ...(floor && { floor }),
    },
    0,
  );
  r.opened(fill(9));
  r.frame({ type: "hello", relayNonce: fill(4) } as Frame, 0);
  r.frame({ type: "log", request: 1, entries: served } as Frame, 0);
  return r.frame({ type: "result", request: 1, code: 0 } as Frame, 0);
}

test("a stored recovery's reset connection checks the log the person saw: one longer than an older floor and shorter than that is refused", async () => {
  const s = scene(); // genesis and the bot's add
  const older = { length: 1, last: (s.log[0] as LoggedEntry).id };
  s.entry(s.alice.remove(s.log, s.bot));
  const seen = { length: s.log.length, last: (s.log.at(-1) as LoggedEntry).id };
  const r = await launched({ keys: true, state: { ...recovering(), log: seen } });
  await answerKey(r, START.text);
  await r.wait((p) => p.is === "recovering" && p.step.is === "sending");
  const floor = r.link().options.recover?.floor;
  assert.deepEqual(floor, seen);
  const cut = s.wire.items.filter((i) => i.kind === 1).slice(0, 2); // the bot's removal is not served
  assert.deepEqual(resetOn(cut, floor, s), { done: { slow: false, recovery: { behind: true } } });
  const sent = resetOn(cut, older, s) as { send?: { type: string }[] };
  assert.equal(
    sent?.send?.[0]?.type,
    "submit",
    "the older floor would have let the cut log through",
  );
});

test("a quit while the key is asked is no decline: nothing is erased and nothing is said", async () => {
  const r = await launched({ keys: true, state: recovering() });
  const at = r.phase();
  await r.stop();
  await r.handled();
  assert.deepEqual(r.phase(), at);
  const again = await launched({ data: r.data });
  assert.equal(atEntry(again), true);
  assert.equal(again.load()?.stage, "recovering");
  assert.equal(again.has(SIGN), true);
});

test("a stored recovery whose connection cannot be made is a fault whose Retry asks again", async () => {
  const r = await launched({ keys: true, state: recovering() });
  r.failing.connect = new Error("refused");
  await answerKey(r, START.text);
  await r.wait((p) => p.is === "fault");
  assert.deepEqual(r.phase(), {
    is: "fault",
    kind: "failed",
    advice:
      "Pardner could not start the recovery: an unexpected error (Error). Retry, or quit Pardner and open it again.",
  });
  delete r.failing.connect;
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.equal(atEntry(r), true);
});

test("a cancel asked of an earlier act does not answer the key a Retry asks for", async () => {
  const r = await launched({ keys: true, state: recovering() });
  r.core.cancelRequested = true;
  r.core.setPhase({ is: "fault", kind: "failed", advice: "x" });
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  await r.handled();
  assert.equal(atEntry(r), true);
});

// MARK: the sheet and the entry (what `devices.ts` is given)

/** A paired rig whose recovery step may show a sheet, with a new recovery key handed over. */
async function showing(o: RigOptions = { keys: true, state: stored("paired") }) {
  const r = await launched(o);
  r.core.setPhase({ is: "recovering", step: { is: "starting" } });
  const platform = r.core.platform();
  const made = createRecoveryKey(platform, "recovery.next");
  assert.ok(made.ok);
  assert.ok(showRecoveryKey(platform, "recovery.next", "context").ok);
  return { r, made: made.value };
}

test("the sheet's key is given only while the sheet is shown, as the bytes the person writes down", async () => {
  const { r, made } = await showing();
  assert.equal(await shownKey(r), null, "not shown yet");
  const answer = r.core.sheet("Person: x");
  assert.deepEqual(r.phase(), { is: "sheet", context: "Person: x", recovering: true });
  const bytes = await shownKey(r);
  assert.ok(bytes);
  const copy = new Uint8Array(bytes);
  assert.equal(copy.length, 32);
  await r.table["pairing:sheet-answer"]({ confirmed: true }, 1);
  await r.table["pairing:sheet-answer"]({ confirmed: false }, 1);
  assert.equal(await answer, "confirmed", "the first answer stands");
  assert.equal(await shownKey(r), null);
  assert.deepEqual(bytes, new Uint8Array(32), "the link's copy is wiped");
  // The bytes shown are the key made: typed back they give its id.
  r.core.setPhase({ is: "recovering", step: { is: "type-key" } });
  const typed = r.core.typedKey();
  await answerKey(r, formatRecoveryKey(copy));
  assert.equal(await typed, "confirmed");
  const entered = enterRecoveryKey(r.core.platform(), "check");
  assert.ok(entered.ok);
  assert.deepEqual(entered.value.id, made.id);
});

test("a sheet answered no is declined", async () => {
  const { r } = await showing();
  const answer = r.core.sheet("c");
  await r.table["pairing:sheet-answer"]({ confirmed: false }, 1);
  assert.equal(await answer, "declined");
  assert.equal(await shownKey(r), null);
});

for (const [name, act] of [
  ["the app quits", (r: Rig) => r.stop()],
  ["this device is removed", async (r: Rig) => r.link().emit(refused(1))],
  [
    "the connection faults",
    async (r: Rig) => r.link().emit({ do: "faulted", sentence: "x" } as const),
  ],
] as const) {
  for (const ask of ["sheet", "entry"] as const) {
    test(`a pending ${ask} ends as stopped when ${name}`, async () => {
      const { r } = await showing();
      let answer: Promise<Answered>;
      if (ask === "sheet") answer = r.core.sheet("c");
      else {
        r.core.setPhase({ is: "recovering", step: { is: "type-key" } });
        answer = r.core.typedKey();
      }
      await act(r);
      assert.equal(await answer, "stopped");
      if (ask === "sheet") assert.equal(await shownKey(r), null);
    });
  }
}

test("a sheet or an entry of an attempt that is over is not shown", async () => {
  const { r } = await showing();
  r.core.setPhase({ is: "paired" });
  assert.equal(await r.core.sheet("c"), "stopped");
  assert.equal(await r.core.typedKey(), "stopped");
  assert.deepEqual(r.phase(), { is: "paired" });
  assert.equal(await shownKey(r), null);
});

test("a cancel asked before the sheet or the entry answers cancelled", async () => {
  const { r } = await showing();
  r.core.cancelRequested = true;
  assert.equal(await r.core.sheet("c"), "cancelled");
  r.core.setPhase({ is: "recovering", step: { is: "type-key" } });
  assert.equal(await r.core.typedKey(), "cancelled");
  await r.stop();
  assert.equal(await r.core.sheet("c"), "stopped", "the quit comes before the cancel");
});

for (const [name, text] of [
  ["declined", undefined],
  ["a key that does not read", "AAAA-BBBB"],
  ["empty", ""],
] as const) {
  test(`an entry answered with ${name} is declined and holds no key`, async () => {
    const r = rig({ keys: true, state: stored("paired") });
    await r.pairing.launch();
    r.core.setPhase({ is: "recovering", step: { is: "type-key" } });
    const answer = r.core.typedKey();
    await answerKey(r, text);
    assert.equal(await answer, "declined");
    assert.equal(enterRecoveryKey(r.core.platform(), "check").ok, false);
  });
}

test("an answer with nothing waiting does nothing", async () => {
  const r = await launched();
  await answerKey(r, START.text);
  await r.table["pairing:sheet-answer"]({ confirmed: true }, 1);
  assert.equal(await shownKey(r), null);
  assert.deepEqual(r.phase(), { is: "unpaired" });
  const entered = enterRecoveryKey(r.core.platform(), "check");
  assert.equal(entered.ok, false, "a key answered unasked is not kept");
});
