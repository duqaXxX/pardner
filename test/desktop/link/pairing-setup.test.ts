/**
 * The first device's setup, the join, the retyped secret and Cancel (device pairing design 3.5,
 * 3.7), with a connection the test speaks for.
 */
import assert from "node:assert/strict";
import fs, { chmodSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { mock, test } from "node:test";
import { writeJoinCode } from "../../../app/join-code.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { decodeDeviceEntry } from "../../../src/protocol/device-log.ts";
import { recoveryKeyId } from "../../../src/protocol/ids.ts";
import { enterRecoveryKey, RECEIVE, SIGN } from "../../../src/protocol/index.ts";
import { formatRecoveryKey } from "../../support/recovery-text.ts";
import { fill } from "./driver-rig.ts";
import {
  devices,
  dialing,
  hexOf,
  launched,
  PERSON,
  present,
  RELAY_KEY,
  type Rig,
  type RigOptions,
  refused,
  rest,
  stored,
  unreached,
} from "./pairing-rig.ts";

const KEY = toHex(RELAY_KEY);
const SECRET = "ab".repeat(32);
const FORM = { address: "relay.example:8443", relayKey: KEY, secret: SECRET };
const JOIN = { address: "relay.example:8443", relayKey: KEY, person: toHex(PERSON), name: "mini" };

const setUp = (r: Rig, more: object = {}) => r.table["pairing:set-up"]({ ...FORM, ...more }, 1);
const joinWith = (r: Rig, more: object = {}) => r.table["pairing:join"]({ ...JOIN, ...more }, 1);
const answerSheet = (r: Rig, confirmed: boolean) =>
  r.table["pairing:sheet-answer"]({ confirmed }, 1);
const cancel = (r: Rig, confirmedUnreachable = false) =>
  r.table["pairing:cancel"]({ confirmedUnreachable }, 1);
const retype = (r: Rig, text: string) => r.table["pairing:retype-secret"]({ text }, 1);
const SETUP_FAILED = /^Setup could not finish: .+\. Check the relay's values and try again\.$/;
const JOIN_FAILED = /^Joining could not finish: .+\. Check the three values and try again\.$/;
/** The line of a form whose act failed, answered in place of a refused call. */
const failedAs = async (answer: unknown, words: RegExp) =>
  assert.match(((await answer) as { failed?: string }).failed ?? "", words);
const nothingKept = (r: Rig) => {
  assert.equal(r.has(SIGN) || r.has(RECEIVE), false);
  assert.equal(r.pairingFile(), false);
  assert.equal(r.links.length, 0);
};

/** A setup that reached its sheet. */
async function atSheet(o: RigOptions = {}, more: object = {}) {
  const r = await launched(o);
  const asked = setUp(r, more);
  await r.wait((p) => p.is === "sheet");
  return { r, asked };
}

/** A setup whose sheet was confirmed. */
async function enrolling() {
  const { r, asked } = await atSheet();
  await answerSheet(r, true);
  assert.deepEqual(await asked, {});
  return r;
}

// MARK: the first device

test("a setup writes keys-made, shows the sheet, and only a confirmed sheet writes entry 0 and dials", async () => {
  const { r, asked } = await atSheet({}, { name: "Ada" });
  const before = r.load();
  assert.equal(before?.stage, "keys-made");
  assert.equal(before?.intent, "enrol");
  assert.equal(before?.name, "Ada");
  assert.equal(
    before?.genesis,
    undefined,
    "nothing carrying entry 0 before the sheet is confirmed",
  );
  assert.equal(r.has(SIGN) && r.has(RECEIVE), true);
  assert.equal(r.links.length, 0);

  await answerSheet(r, true);
  assert.deepEqual(await asked, {});
  assert.deepEqual(r.phase(), { is: "enrolling", asksSecret: false });
  const state = r.load();
  assert.equal(state?.stage, "enrolling");
  assert.equal(state?.intent, undefined);
  assert.deepEqual(state?.person, state?.genesis?.id);
  const { options } = r.link();
  assert.deepEqual(options.person, state?.person);
  assert.equal(options.typedName, "Ada");
  assert.deepEqual(options.enrol, {
    secret: fill(0xab),
    signed: state?.genesis?.signed,
    sig: state?.genesis?.sig,
  });
});

test("the sheet's context names the person, the relay and its key", async () => {
  const { r, asked } = await atSheet();
  const at = r.phase();
  assert.ok(at.is === "sheet");
  assert.equal("recovering" in at, false, "a setup's sheet");
  await answerSheet(r, true);
  await asked;
  const person = toHex(r.load()?.person as Uint8Array);
  assert.equal(at.context, `Person: ${person}\nRelay: relay.example:8443\nRelay key: ${KEY}`);
});

test("entry 0 names the recovery key of the bytes the sheet's page is given", async () => {
  const { r, asked } = await atSheet();
  const bytes = await r.table["pairing:recovery-key"](null, 1);
  assert.ok(bytes);
  const copy = new Uint8Array(bytes);
  await answerSheet(r, true);
  await asked;
  const entry = decodeDeviceEntry(r.load()?.genesis?.signed as Uint8Array);
  assert.ok(entry.ok && entry.value.kind === "genesis");
  // The person types back what the page showed them.
  r.core.setPhase({ is: "recovering", step: { is: "type-key" } });
  const typed = r.core.typedKey();
  await r.table["pairing:key-answer"]({ key: formatRecoveryKey(copy) }, 1);
  assert.equal(await typed, "confirmed");
  const entered = enterRecoveryKey(r.core.platform(), "check");
  assert.ok(entered.ok);
  const { signing, receiving } = entry.value.recovery;
  assert.deepEqual(entered.value.id, recoveryKeyId(r.core.platform(), signing, receiving));
});

test("blanks and capitals in the form's values are read", async () => {
  const { r, asked } = await atSheet(
    {},
    {
      address: " relay.example:8443 ",
      relayKey: ` ${KEY.toUpperCase()}`,
      secret: ` ${SECRET.toUpperCase()}\n`,
    },
  );
  await answerSheet(r, true);
  await asked;
  assert.deepEqual(r.link().options.enrol?.secret, fill(0xab));
  assert.deepEqual(r.load()?.relay, { host: "relay.example", port: 8443, key: RELAY_KEY });
});

test("a thirty character name in another script is taken", async () => {
  const name = "\u6f22".repeat(30);
  const { r, asked } = await atSheet({}, { name });
  await answerSheet(r, true);
  assert.deepEqual(await asked, {});
  assert.equal(r.link().options.typedName, name);
});

for (const [name, more, why] of [
  ["an address with no port", { address: "relay.example" }, "address"],
  ["a relay key off the curve", { relayKey: `04${"00".repeat(64)}` }, "relayKey"],
  ["a short secret", { secret: "ab".repeat(31) }, "enrolmentSecret"],
  ["a secret that is not hex", { secret: "zz".repeat(32) }, "enrolmentSecret"],
  ["an empty name", { name: "" }, "name"],
  ["a name with a leading space", { name: " Ada" }, "name"],
  ["a name with a newline", { name: "A\nda" }, "name"],
  ["a name past the package's limit", { name: "a".repeat(300) }, "name"],
] as const) {
  test(`a setup with ${name} is refused before anything is written`, async () => {
    const r = await launched();
    assert.deepEqual(await setUp(r, more), { refused: why });
    assert.deepEqual(r.phase(), { is: "unpaired" });
    nothingKept(r);
  });
}

test("a setup or a join outside unpaired is not ready, and changes nothing", async () => {
  const { r, asked } = await atSheet();
  assert.deepEqual(await setUp(r), { refused: "notReady" });
  assert.deepEqual(await joinWith(r), { refused: "notReady" });
  assert.equal(r.phase().is, "sheet");
  await answerSheet(r, true);
  await asked;
  assert.deepEqual(await setUp(r), { refused: "notReady" });
  const paired = await launched({ keys: true, state: stored("paired") });
  assert.deepEqual(await setUp(paired), { refused: "notReady" });
  assert.deepEqual(await joinWith(paired), { refused: "notReady" });
});

test("a sheet answered no erases the attempt, and the next setup starts over", async () => {
  const { r, asked } = await atSheet();
  await answerSheet(r, false);
  assert.deepEqual(await asked, {});
  assert.deepEqual(r.phase(), { is: "unpaired" });
  nothingKept(r);
  const again = setUp(r);
  await r.wait((p) => p.is === "sheet");
  await answerSheet(r, true);
  assert.deepEqual(await again, {});
  assert.equal(r.phase().is, "enrolling");
});

test("Cancel at the sheet abandons the attempt, and the next setup is not cancelled", async () => {
  const { r, asked } = await atSheet();
  assert.deepEqual(await cancel(r), { is: "abandoning" });
  assert.deepEqual(await asked, {});
  assert.deepEqual(r.phase(), { is: "unpaired" });
  nothingKept(r);
  const again = setUp(r);
  await r.wait((p) => p.is === "sheet");
  await answerSheet(r, true);
  await again;
  assert.equal(r.phase().is, "enrolling");
});

test("a quit at the sheet writes nothing more, and the next launch says the sheet opens nothing", async () => {
  const { r, asked } = await atSheet();
  await r.stop();
  assert.deepEqual(await asked, {});
  assert.equal(r.links.length, 0);
  const again = await launched({ data: r.data });
  assert.deepEqual(again.phase(), { is: "unpaired", note: "stale-sheet" });
  nothingKept(again);
});

for (const [name, act] of [
  ["setup", setUp],
  ["join", joinWith],
] as const) {
  test(`a ${name} that arrives once the quit began writes and says nothing`, async () => {
    const r = await launched();
    const stopping = r.stop();
    assert.deepEqual(await act(r), { refused: "notReady" });
    await stopping;
    assert.deepEqual(r.phase(), { is: "unpaired" });
    assert.equal(r.pairingFile(), false);
    assert.equal(r.links.length, 0);
  });
}

test("a key that cannot be made ends the attempt with nothing kept, and the call fails", async () => {
  const r = await launched({
    addon: {
      makeAgreement: () => {
        throw new Error("fake");
      },
    },
  });
  await failedAs(setUp(r), SETUP_FAILED);
  assert.deepEqual(r.phase(), { is: "unpaired" });
  nothingKept(r);
});

test("a pairing written whose folder's flush failed counts as written", async () => {
  const r = await launched();
  // The pairing's folder alone: the key store takes a failed flush of its own as a fault.
  const pairing = fs.statSync(join(r.data, "pairing")).ino;
  const real = fs.fsyncSync;
  const failing = mock.method(fs, "fsyncSync", (fd: number) => {
    if (fs.fstatSync(fd).ino === pairing) throw Object.assign(new Error("EIO"), { code: "EIO" });
    real(fd);
  });
  syncBuiltinESMExports();
  try {
    assert.deepEqual(await joinWith(r), {});
    assert.ok(failing.mock.callCount() > 0);
  } finally {
    failing.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(r.phase().is, "joining");
  assert.equal(r.core.state()?.stage, "joining");
});

test("a connection that cannot be made at a setup leaves enrolling on disk for Retry", async () => {
  const { r, asked } = await atSheet();
  r.failing.connect = new Error("refused");
  await answerSheet(r, true);
  assert.deepEqual(await asked, {
    failed:
      "Setup could not finish: an unexpected error (Error). Check the relay's values and try again.",
  });
  assert.deepEqual(r.phase(), {
    is: "fault",
    kind: "failed",
    advice:
      "Pardner could not connect to the relay: an unexpected error (Error). Retry: the setup goes on where it stopped.",
  });
  assert.equal(r.load()?.stage, "enrolling");
  delete r.failing.connect;
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.deepEqual(r.phase(), { is: "enrolling", asksSecret: false });
});

// MARK: the refused secret

test("a refused secret is asked for once, and a retyped one is sent with the same entry 0", async () => {
  const r = await enrolling();
  r.link().emit({ do: "enrol-refused" }, refused(2));
  await r.wait((p) => p.is === "enrolling" && p.asksSecret);
  await r.handled();
  assert.equal(r.told("link:phase").filter((p) => p.is === "enrolling" && p.asksSecret).length, 1);
  assert.deepEqual(await retype(r, "cd".repeat(32)), { retyped: true });
  assert.deepEqual(r.phase(), { is: "enrolling", asksSecret: false });
  assert.deepEqual(r.link().retyped, [
    { secret: fill(0xcd), signed: r.load()?.genesis?.signed, sig: r.load()?.genesis?.sig },
  ]);
});

test("a refusal of the old secret after the retype is ignored until the next dial", async () => {
  const r = await enrolling();
  r.link().emit(refused(2));
  await r.wait((p) => p.is === "enrolling" && p.asksSecret);
  await retype(r, SECRET);
  r.link().emit(refused(2));
  await r.handled();
  assert.deepEqual(r.phase(), { is: "enrolling", asksSecret: false });
  assert.deepEqual(await cancel(r), { is: "wait-for-answer" }, "no erase at once on a stale one");
  r.link().emit(dialing, refused(2));
  await r.wait((p) => p.is === "enrolling" && p.asksSecret);
  r.link().emit(dialing, dialing);
  await r.handled();
  assert.deepEqual(r.phase(), { is: "enrolling", asksSecret: true }, "later dials keep it");
  assert.deepEqual(await cancel(r), { is: "erased" });
});

test("what the retype's own dial answers is taken as the new secret's", async () => {
  const r = await enrolling();
  r.link().emit(refused(2));
  await r.wait((p) => p.is === "enrolling" && p.asksSecret);
  r.link().atEnrol = [dialing, refused(2)];
  assert.deepEqual(await retype(r, SECRET), { retyped: true });
  await r.wait((p) => p.is === "enrolling" && p.asksSecret);
});

test("a secret that could not be checked answers why, and asks still", async () => {
  const r = await enrolling();
  r.link().emit(refused(2));
  await r.wait((p) => p.is === "enrolling" && p.asksSecret);
  r.link().enrol = () => Promise.reject(new Error("gone"));
  assert.deepEqual(await retype(r, SECRET), {
    failed: "The secret could not be checked: an unexpected error (Error). Try again.",
  });
  assert.deepEqual(r.phase(), { is: "enrolling", asksSecret: true });
});

test("a connection that cannot take the secret answers so and asks still", async () => {
  const r = await enrolling();
  r.link().emit(refused(2));
  await r.wait((p) => p.is === "enrolling" && p.asksSecret);
  r.link().takesEnrol = false;
  assert.deepEqual(await retype(r, SECRET), { retyped: false });
  assert.deepEqual(r.phase(), { is: "enrolling", asksSecret: true });
});

test("a retype whose own step throws fails that call alone: the relay's next event is handled", async () => {
  const r = await enrolling();
  r.link().emit(refused(2));
  await r.wait((p) => p.is === "enrolling" && p.asksSecret);
  // The step that takes the retyped secret says the phase: a message that cannot be posted throws there.
  const post = r.said.push.bind(r.said);
  r.said.push = (message) => {
    if (message.is === "event" && message.event === "link:phase") {
      r.said.push = post;
      throw new Error("not posted");
    }
    return post(message);
  };
  await assert.rejects(Promise.resolve(retype(r, SECRET)), /not posted/);
  r.link().emit(present(3));
  await r.handled();
  assert.deepEqual(r.last("link:present"), [hexOf(3)]);
});

test("a retype is not ready outside enrolling, and a short one is refused", async () => {
  const unpaired = await launched();
  assert.deepEqual(await retype(unpaired, SECRET), { refused: "notReady" });
  const r = await enrolling();
  assert.deepEqual(await retype(r, "abcd"), { refused: "enrolmentSecret" });
  assert.equal(r.link().retyped.length, 0);
  r.link().emit({ do: "enrolled" });
  await r.wait((p) => p.is === "paired");
  assert.deepEqual(await retype(r, SECRET), { refused: "notReady" });
});

test("after a restart a refusal asks for the secret, which dials again with the stored entry 0", async () => {
  const r = await launched({ keys: true, state: stored("enrolling") });
  r.link().emit(refused(2));
  await r.wait((p) => p.is === "enrolling" && p.asksSecret);
  assert.deepEqual(await retype(r, SECRET), { retyped: true });
  assert.deepEqual(r.link().retyped[0]?.signed, stored("enrolling").genesis?.signed);
});

// MARK: cancel

test("Cancel while enrolling waits for a relay that answers, and asks twice for one that does not", async () => {
  const r = await enrolling();
  assert.deepEqual(await cancel(r), { is: "wait-for-answer" });
  assert.deepEqual(await cancel(r, true), { is: "wait-for-answer" });
  r.link().emit(dialing, unreached());
  await r.handled();
  assert.deepEqual(await cancel(r), { is: "confirm-unreachable" });
  assert.equal(r.load()?.stage, "enrolling");
  assert.deepEqual(await cancel(r, true), { is: "erased" });
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.equal(r.link().stopped, true);
  assert.equal(r.has(SIGN) || r.pairingFile(), false);
});

test("Cancel after a refused secret erases at once", async () => {
  const r = await enrolling();
  r.link().emit(refused(2));
  await r.wait((p) => p.is === "enrolling" && p.asksSecret);
  assert.deepEqual(await cancel(r), { is: "erased" });
  assert.deepEqual(r.phase(), { is: "unpaired" });
});

test("Cancel is refused where there is nothing to cancel", async () => {
  assert.deepEqual(await cancel(await launched()), { is: "not-cancellable" });
  const paired = await launched({ keys: true, state: stored("paired") });
  assert.deepEqual(await cancel(paired), { is: "not-cancellable" });
  paired.link().emit(refused(1));
  await paired.wait((p) => p.is === "removed");
  assert.deepEqual(await cancel(paired), { is: "not-cancellable" });
  assert.equal(paired.has(SIGN), true);
});

test("a cancel whose erase fails answers why, with the fault shown", async () => {
  const r = await launched({ keys: true, state: stored("joining") });
  const keys = join(r.data, "keys");
  chmodSync(keys, 0o500);
  try {
    assert.deepEqual(await cancel(r), {
      is: "failed",
      why: "The setup could not be erased: a key could not be removed. Try again, or quit Pardner and open it again.",
    });
  } finally {
    chmodSync(keys, 0o700);
  }
  assert.deepEqual(r.phase(), {
    is: "fault",
    kind: "failed",
    advice:
      "Pardner could not erase the setup: a key could not be removed. Retry, or quit Pardner and open it again.",
  });
});

test("Cancel of a key being typed for a stored recovery refuses it and keeps everything", async () => {
  const reset = { key: fill(1), keepOthers: true, active: [], previous: [] };
  const state = stored("recovering", { proof: fill(3, 64), recovery: { made: [], reset } });
  const r = await launched({ keys: true, state });
  assert.deepEqual(await cancel(r), { is: "abandoning" });
  await r.wait((p) => p.is === "recovering" && p.step.is === "refused");
  assert.deepEqual(r.phase(), { is: "recovering", step: { is: "refused", why: "not-typed" } });
  assert.equal(r.has(SIGN), true);
  assert.equal(r.core.cancelRequested, false);
});

test("Cancel of a new key's sheet ends it as cancelled, with the request kept for its caller", async () => {
  const r = await launched({ keys: true, state: stored("paired") });
  r.core.setPhase({ is: "recovering", step: { is: "starting" } });
  const answered = r.core.sheet("c");
  assert.deepEqual(await cancel(r), { is: "abandoning" });
  assert.equal(await answered, "cancelled");
  assert.equal(r.core.cancelRequested, true);
});

test("Cancel of a recovery step is the devices' hook's, and refused with none", async () => {
  const r = await launched({ keys: true, state: stored("paired"), alone: true });
  r.core.setPhase({ is: "recovering", step: { is: "reading" } });
  assert.deepEqual(await cancel(r), { is: "not-cancellable" });
  r.core.use({ cancelRecovery: async () => ({ is: "erased" }) });
  assert.deepEqual(await cancel(r), { is: "erased" });
});

// MARK: the join

test("a join writes the proof, dials with no secret and shows this Mac's pairing string", async () => {
  const r = await launched();
  assert.deepEqual(await joinWith(r), {});
  const at = r.phase();
  assert.ok(at.is === "joining", at.is);
  assert.equal(at.name, "mini");
  assert.equal(at.waiting, false);
  assert.match(at.shortForm, /^[0-9a-f]{4}(-[0-9a-f]{4}){3}$/);
  const state = r.load();
  assert.equal(state?.stage, "joining");
  assert.equal(state?.intent, undefined);
  assert.equal(state?.proof?.length, 64);
  assert.deepEqual(state?.person, PERSON);
  assert.equal(r.link().options.enrol, undefined);
  assert.equal(r.link().options.typedName, "mini");
  r.link().emit(devices(fill(9)), rest());
  await r.wait((p) => p.is === "paired");
});

for (const [name, more, why] of [
  ["a bad address", { address: "x" }, "address"],
  ["a bad relay key", { relayKey: "04" }, "relayKey"],
  ["a short person id", { person: "07".repeat(31) }, "person"],
  ["an empty name", { name: "" }, "name"],
  ["a name ending in a space", { name: "mini " }, "name"],
] as const) {
  test(`a join with ${name} is refused before anything is written`, async () => {
    const r = await launched();
    assert.deepEqual(await joinWith(r, more), { refused: why });
    assert.deepEqual(r.phase(), { is: "unpaired" });
    nothingKept(r);
  });
}

test("Cancel while joining erases everything", async () => {
  const r = await launched();
  await joinWith(r);
  assert.deepEqual(await cancel(r), { is: "erased" });
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.equal(r.link().stopped, true);
  assert.equal(r.has(SIGN) || r.pairingFile(), false);
});

test("a connection that cannot be made at a join leaves joining on disk for Retry", async () => {
  const r = await launched();
  r.failing.connect = new Error("refused");
  assert.deepEqual(await joinWith(r), {
    failed:
      "Joining could not finish: an unexpected error (Error). Check the three values and try again.",
  });
  assert.deepEqual(r.phase(), {
    is: "fault",
    kind: "failed",
    advice:
      "Pardner could not connect to the relay: an unexpected error (Error). Retry: joining goes on where it stopped.",
  });
  assert.equal(r.load()?.stage, "joining");
  delete r.failing.connect;
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.equal(r.phase().is, "joining");
});

test("a link folder that cannot be excluded from backup stops the setup with nothing sent", async () => {
  const r = await launched({
    addon: {
      excludeFromBackup: (path) => {
        if (path.toString().endsWith("link")) throw new Error("fake");
      },
    },
  });
  await failedAs(joinWith(r), JOIN_FAILED);
  assert.equal(r.phase().is, "fault");
  assert.equal(r.links.length, 0);
});

for (const folder of ["keys", "pairing"]) {
  test(`a ${folder} folder that cannot be excluded from backup lets no setup start`, async () => {
    const r = await launched({
      addon: {
        excludeFromBackup: (path) => {
          if (path.toString().endsWith(folder)) throw new Error("fake");
        },
      },
    });
    const at = r.phase();
    assert.ok(at.is === "fault", at.is);
    assert.match(at.advice, /^Pardner could not open its stores: /);
    assert.deepEqual(await setUp(r), { refused: "notReady" });
    assert.deepEqual(await joinWith(r), { refused: "notReady" });
    assert.equal(r.pairingFile(), false);
  });
}

test("each new pairing starts with maps of its own", async () => {
  const first = await launched();
  await joinWith(first);
  const labels = first.core.state()?.labels;
  assert.ok(labels);
  labels[toHex(fill(1))] = "a label written in place";
  const second = await launched();
  await joinWith(second);
  assert.deepEqual(second.core.state()?.labels, {});
});

// MARK: a scanned code

test("a scanned code's values are read by the link's own rules, and nothing is written", async () => {
  const r = await launched();
  const read = (text: string) => r.table["pairing:read-code"]({ text }, 1);
  const values = { address: JOIN.address, relayKey: KEY, person: JOIN.person };
  assert.deepEqual(await read(writeJoinCode(values)), values);
  for (const bad of [
    { address: "no-port" },
    // 130 hexadecimal characters that are no point of the curve.
    { relayKey: `04${"11".repeat(64)}` },
    { person: "cd" },
  ])
    assert.equal(await read(writeJoinCode({ ...values, ...bad })), null, JSON.stringify(bad));
  assert.equal(await read("https://example.com/"), null);
  // A code with no text in it, and one far past the longest join code.
  assert.equal(await read(""), null);
  assert.equal(await read("x".repeat(8192)), null);
  assert.equal(r.pairingFile(), false);
  assert.equal(r.links.length, 0);
});
