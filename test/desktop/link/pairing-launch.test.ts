/**
 * The pairing controller's launch table, its faults, Pair again, Retry, this device removed and the
 * join's wait (P1 design 2.5), ported from the frozen app's `PairingControllerTests`, with a
 * connection the test speaks for. The device keys are the fake enclave's.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  JOIN_MISMATCH,
  KEYS_WITHOUT_STORE,
  LINK_FAULT,
  MALFORMED_STORE,
  NEWER_STORE,
  NO_ENCLAVE,
  PUT_BACK,
  STORE_FAILED,
} from "../../../desktop/link/advice.ts";
import { encodePairing } from "../../../desktop/link/pairing-store.ts";
import { openStores } from "../../../desktop/link/stores.ts";
import { toHex } from "../../../src/protocol/bytes.ts";
import { RECEIVE, SIGN } from "../../../src/protocol/index.ts";
import { fakeAddon } from "../../support/fake-enclave.ts";
import { fill } from "./driver-rig.ts";
import {
  delivered,
  devices,
  dialing,
  launched,
  PERSON,
  reached,
  refused,
  rest,
  rig,
  stored,
  unreached,
} from "./pairing-rig.ts";

const noKeys = (has: (name: string) => boolean) => !has(SIGN) && !has(RECEIVE);

// MARK: launch

test("no store and no keys is unpaired, and no connection is made", async () => {
  const r = await launched();
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.equal(r.links.length, 0);
});

test("keys with no store are a named fault, and Pair again is its one action", async () => {
  const r = await launched({ keys: true });
  assert.deepEqual(r.phase(), {
    is: "fault",
    kind: "keys-without-store",
    advice: KEYS_WITHOUT_STORE,
  });
  assert.equal(r.has(SIGN), true, "nothing is erased at launch");
  assert.equal(await r.table["pairing:retry"](null, 1), false);
  assert.equal(await r.table["pairing:pair-again"](null, 1), true);
  assert.ok(noKeys(r.has));
  assert.deepEqual(r.phase(), { is: "unpaired" });
});

test("a pairing file that does not read: Pair again erases the keys, the link's files and the pairing", async () => {
  const r = rig({ keys: true, raw: "{not json" });
  const link = join(r.data, "link");
  mkdirSync(link, { mode: 0o700 });
  writeFileSync(join(link, "link.json"), "{}", { mode: 0o600 });
  await r.pairing.launch();
  assert.deepEqual(r.phase(), { is: "fault", kind: "malformed-store", advice: MALFORMED_STORE });
  assert.equal(r.links.length, 0);
  assert.equal(r.has(SIGN), true, "nothing is erased at launch");
  assert.equal(await r.table["pairing:pair-again"](null, 1), true);
  assert.ok(noKeys(r.has));
  assert.equal(existsSync(join(link, "link.json")), false);
  assert.equal(r.pairingFile(), false);
  assert.deepEqual(r.phase(), { is: "unpaired" });
});

test("a pairing file of a newer app erases nothing and offers no action", async () => {
  const r = await launched({ keys: true, raw: '{"version": 6}' });
  const at = { is: "fault", kind: "newer-store", advice: NEWER_STORE };
  assert.deepEqual(r.phase(), at);
  assert.equal(await r.table["pairing:pair-again"](null, 1), false);
  assert.equal(await r.table["pairing:retry"](null, 1), false);
  assert.equal(r.has(SIGN) && r.has(RECEIVE), true);
  assert.equal(r.pairingFile(), true);
  assert.deepEqual(r.phase(), at);
});

for (const keys of [true, false]) {
  test(`a stop at keys-made ${keys ? "after" : "before"} the keys starts over and says the sheet opens nothing`, async () => {
    const r = await launched({ keys, state: stored("keys-made") });
    assert.deepEqual(r.phase(), { is: "unpaired", note: "stale-sheet" });
    assert.ok(noKeys(r.has));
    assert.equal(r.load(), undefined);
  });
}

test("a join that stopped at keys-made starts over with nothing to say", async () => {
  const r = await launched({
    keys: true,
    state: stored("keys-made", { intent: "join", person: PERSON }),
  });
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.equal(r.load(), undefined);
});

test("a stop while enrolling resumes with the proof alone", async () => {
  const r = await launched({ keys: true, state: stored("enrolling") });
  assert.deepEqual(r.phase(), { is: "enrolling", asksSecret: false });
  assert.equal(r.links.length, 1);
  assert.equal(r.link().options.enrol, undefined, "no secret is held after a restart");
  assert.equal(r.link().started, true);
  assert.equal(r.link().options.ownName, "mini");
  assert.deepEqual(r.link().options.endpoint, {
    host: "relay.example",
    port: 8443,
    pin: stored("enrolling").relay.key,
  });
});

for (const [name, event] of [
  ["rest", rest()],
  ["devices effect", devices()],
  ["enrolled effect", { do: "enrolled" } as const],
] as const) {
  test(`served after a restart moves to paired on the first ${name}, and entry 0 is dropped`, async () => {
    const r = await launched({ keys: true, state: stored("enrolling") });
    r.link().emit(delivered({ do: "incarnation" }), event);
    await r.wait((p) => p.is === "paired");
    assert.equal(r.load()?.stage, "paired");
    assert.equal(r.load()?.genesis, undefined);
  });
}

test("a pairing that cannot be saved when entry 0 is placed is a fault, and Retry goes on", async () => {
  const r = await launched({ keys: true, state: stored("enrolling") });
  const folder = join(r.data, "pairing");
  chmodSync(folder, 0o500);
  try {
    r.link().emit({ do: "enrolled" });
    const at = await r.wait((p) => p.is === "fault");
    assert.match((at as { advice: string }).advice, /^Pardner could not save the pairing: /);
  } finally {
    chmodSync(folder, 0o700);
  }
  assert.equal(r.load()?.stage, "enrolling");
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.deepEqual(r.phase(), { is: "enrolling", asksSecret: false });
  r.link().emit({ do: "enrolled" });
  await r.wait((p) => p.is === "paired");
});

test("paired runs the connection with the stored name and stays paired across a restart", async () => {
  const r = await launched({ keys: true, state: stored("paired", { name: "Ada" }) });
  assert.deepEqual(r.phase(), { is: "paired" });
  assert.equal(r.link().started, true);
  assert.equal(r.link().options.typedName, "Ada");
  await r.stop();
  const again = await launched({ data: r.data });
  assert.deepEqual(again.phase(), { is: "paired" });
});

for (const stage of ["paired", "enrolling", "joining"] as const) {
  test(`a pairing at ${stage} whose keys are gone is keys-missing and nothing is erased`, async () => {
    const r = await launched({ state: stored(stage) });
    assert.deepEqual(r.phase(), { is: "keys-missing" });
    // No pairing is held: the hooks and the relay's state must not read one with no keys.
    assert.equal(r.core.state(), undefined);
    assert.deepEqual(r.told("link:relay"), [{ reachable: true }]);
    assert.notEqual(r.load(), undefined);
    assert.equal(r.links.length, 0);
    assert.equal(await r.table["pairing:pair-again"](null, 1), true);
    assert.equal(r.load(), undefined);
  });
}

test("a Retry that finds the keys gone says there is no relay any more", async () => {
  const r = await launched({ keys: true, state: stored("paired") });
  r.link().emit({ do: "store-failed" });
  await r.wait((p) => p.is === "fault");
  assert.ok(r.last("link:relay")?.relay);
  for (const name of [SIGN, RECEIVE]) assert.equal(r.core.platform().deleteKey(name).ok, true);
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.deepEqual(r.phase(), { is: "keys-missing" });
  assert.deepEqual(r.last("link:relay"), { reachable: true });
});

test("a connecting hook that throws is a fault that gives the link store back, so Retry goes on", async () => {
  const r = rig({ keys: true, state: stored("paired") });
  let fail = true;
  r.core.use({
    connecting() {
      if (fail) throw new Error("hook");
    },
  });
  await r.pairing.launch();
  assert.equal(r.phase().is, "fault");
  fail = false;
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.deepEqual(r.phase(), { is: "paired" });
  assert.equal(r.link().started, true);
});

test("two launches at once make one connection, and a launch after one does nothing", async () => {
  const r = rig({ keys: true, state: stored("paired") });
  await Promise.all([r.pairing.launch(), r.pairing.launch()]);
  await r.pairing.launch();
  assert.equal(r.links.length, 1);
});

test("a launch after the stop starts no connection", async () => {
  const r = rig({ keys: true, state: stored("paired") });
  await r.stop();
  await r.pairing.launch();
  assert.equal(r.links.length, 0);
});

test("a connection that cannot be made at launch is a fault whose Retry tries again", async () => {
  const r = rig({ keys: true, state: stored("paired") });
  r.failing.connect = Object.assign(new Error("no"), { code: "ECONNREFUSED", errno: -61 });
  await r.pairing.launch();
  assert.deepEqual(r.phase(), {
    is: "fault",
    kind: "failed",
    advice:
      "Pardner could not read its pairing: the connection failed (connection refused). Retry, or quit Pardner and open it again.",
  });
  delete r.failing.connect;
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.deepEqual(r.phase(), { is: "paired" });
});

test("a link folder that cannot be excluded from backup starts no connection", async () => {
  const r = await launched({
    keys: true,
    state: stored("paired"),
    addon: {
      excludeFromBackup: (path) => {
        if (path.toString().endsWith("link")) throw new Error("fake");
      },
    },
  });
  assert.equal(r.phase().is, "fault");
  assert.equal(r.links.length, 0);
});

test("a store another process holds is said at once; Retry opens it and decides the launch", async () => {
  const r = rig({ keys: true, state: stored("paired") });
  const other = openStores(r.data, fakeAddon());
  await r.pairing.launch();
  const at = r.phase();
  assert.equal(at.is === "fault" && at.kind, "failed");
  assert.equal(r.links.length, 0);
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.equal(r.phase().is, "fault", "still held");
  other.close();
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.deepEqual(r.phase(), { is: "paired" });
  assert.equal(r.links.length, 1);
});

test("a Mac with no Secure Enclave is told so at launch and at each Retry", async () => {
  const r = await launched({
    keys: true,
    state: stored("paired"),
    addon: { available: () => false },
  });
  const at = { is: "fault", kind: "failed", advice: NO_ENCLAVE };
  assert.deepEqual(r.phase(), at);
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.deepEqual(r.phase(), at);
  assert.equal(r.links.length, 0);
});

// MARK: removed, the link's ends and Pair again

test("a refusal 1 removes this device, and nothing is erased until Pair again", async () => {
  const r = await launched({ keys: true, state: stored("paired") });
  r.link().emit(refused(1));
  await r.wait((p) => p.is === "removed");
  assert.equal(r.link().stopped, true);
  assert.notEqual(r.load(), undefined);
  assert.equal(r.has(SIGN), true);
  await r.stop();
  // The next launch asks the relay again.
  const again = await launched({ data: r.data });
  again.link().emit(refused(1));
  await again.wait((p) => p.is === "removed");
  assert.notEqual(again.load(), undefined, "asked again, still nothing erased");
  assert.equal(await again.table["pairing:pair-again"](null, 1), true);
  assert.ok(noKeys(again.has));
  assert.equal(again.load(), undefined);
  assert.deepEqual(again.phase(), { is: "unpaired" });
});

test("a device removed while joining is removed", async () => {
  const r = await launched({ keys: true, state: stored("joining") });
  r.link().emit(refused(1));
  await r.wait((p) => p.is === "removed");
});

test("a submit answered removed (5) is this device removed; one of an ended connection is not", async () => {
  const r = await launched({ keys: true, state: stored("paired") });
  r.link().submitAnswer = 5;
  assert.equal(await r.core.submit(1, fill(1), fill(2, 64)), 5);
  assert.deepEqual(r.phase(), { is: "removed" });
  assert.equal(await r.core.submit(1, fill(1), fill(2, 64)), "ended", "no connection runs");

  const late = await launched({ keys: true, state: stored("paired") });
  late.link().submitAnswer = 5;
  const asked = late.core.submit(1, fill(1), fill(2, 64));
  const stopped = late.core.stopConnection();
  assert.equal(await asked, 5);
  await stopped;
  assert.deepEqual(late.phase(), { is: "paired" });
});

test("Pair again is refused while nothing is removed or broken", async () => {
  const r = await launched({ keys: true, state: stored("paired") });
  assert.equal(await r.table["pairing:pair-again"](null, 1), false);
  assert.equal(r.has(SIGN), true);
  assert.deepEqual(r.phase(), { is: "paired" });
});

test("Pair again is offered while another key answers and no dial reached the relay since", async () => {
  const r = await launched({ keys: true, state: stored("paired") });
  r.link().emit(unreached(true), dialing);
  await r.handled();
  assert.equal(await r.table["pairing:pair-again"](null, 1), true);
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.ok(noKeys(r.has));
});

for (const [name, events] of [
  ["a dial reached the relay", [unreached(true), dialing, reached]],
  ["the relay is unreachable", [unreached()]],
] as const) {
  test(`Pair again is refused while paired once ${name}`, async () => {
    const r = await launched({ keys: true, state: stored("paired") });
    r.link().emit(...events);
    await r.handled();
    assert.equal(await r.table["pairing:pair-again"](null, 1), false);
    assert.equal(r.has(SIGN), true);
  });
}

test("Pair again for another key looks again once it has its turn", async () => {
  const r = await launched({ keys: true, state: stored("paired") });
  r.link().emit(unreached(true));
  await r.handled();
  let release!: () => void;
  const held = r.core.serially(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const asked = r.table["pairing:pair-again"](null, 1);
  r.link().emit(rest());
  await r.handled();
  release();
  await held;
  assert.equal(await asked, false);
  assert.deepEqual(r.phase(), { is: "paired" });
  assert.equal(r.has(SIGN), true);
});

test("a failed write of what is sent ends the connection with its own words, and Retry builds another", async () => {
  const r = await launched({ keys: true, state: stored("paired") });
  r.link().emit({ do: "channel-fault", channel: fill(4) }, { do: "store-failed" });
  await r.wait((p) => p.is === "fault");
  assert.deepEqual(r.phase(), { is: "fault", kind: "failed", advice: STORE_FAILED });
  assert.equal(
    STORE_FAILED,
    "Pardner could not save what it is sending (the disk may be full). Nothing was lost on the relay.",
  );
  assert.equal(r.link().stopped, true);
  assert.deepEqual(r.last("link:channels")?.faulted, [], "what the ended connection told goes");
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.equal(r.links.length, 2);
  assert.deepEqual(r.phase(), { is: "paired" });
});

test("a connection that faulted offers Retry and never Pair again, and the retry resumes the stage", async () => {
  const r = await launched({ keys: true, state: stored("enrolling") });
  r.link().emit({ do: "faulted", sentence: "Pardner stopped its connection." });
  await r.wait((p) => p.is === "fault");
  assert.deepEqual(r.phase(), {
    is: "fault",
    kind: "failed",
    advice: "Pardner stopped its connection.",
  });
  assert.equal(r.link().stopped, true);
  assert.equal(await r.table["pairing:pair-again"](null, 1), false);
  assert.equal(r.load()?.stage, "enrolling");
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.deepEqual(r.phase(), { is: "enrolling", asksSecret: false });
  assert.equal(r.links.length, 2);
});

for (const [view, is, advice] of [
  ["put-back", "put-back", PUT_BACK],
  ["fault", "link-faulted", LINK_FAULT],
] as const) {
  for (const stage of ["enrolling", "paired"] as const) {
    test(`a ${view} while ${stage} ends the connection, refuses Retry and offers Pair again`, async () => {
      const r = await launched({ keys: true, state: stored(stage) });
      r.link().emit(
        delivered({ do: "message", position: 0, channel: fill(1) }, { do: view }, { do: "rest" }),
      );
      await r.wait((p) => p.is === is);
      assert.deepEqual(r.phase(), { is, advice });
      assert.equal(r.link().stopped, true);
      assert.equal(r.load()?.stage, stage, "the rest after it in the batch is not read");
      assert.equal(await r.table["pairing:retry"](null, 1), false);
      assert.equal(r.links.length, 1);
      const file = join(r.data, "link", "link.json");
      writeFileSync(file, "x", { mode: 0o600 });
      assert.equal(await r.table["pairing:pair-again"](null, 1), true);
      assert.ok(noKeys(r.has));
      assert.equal(existsSync(file), false);
      assert.equal(r.load(), undefined);
      assert.deepEqual(r.phase(), { is: "unpaired" });
    });
  }
}

test("a put-back the link tells at its start ends on put-back, never a loop of Retry", async () => {
  const r = rig({ keys: true, state: stored("paired") });
  r.atStart.push(delivered({ do: "put-back" }));
  await r.pairing.launch();
  await r.wait((p) => p.is === "put-back");
  assert.equal(await r.table["pairing:retry"](null, 1), false);
});

test("two retries at once from a fault make one launch", async () => {
  const r = await launched({ keys: true, state: stored("enrolling") });
  r.link().emit({ do: "faulted", sentence: "x" });
  await r.wait((p) => p.is === "fault");
  const both = [r.table["pairing:retry"](null, 1), r.table["pairing:retry"](null, 1)];
  assert.deepEqual((await Promise.all(both)).toSorted(), [false, true]);
  assert.equal(r.links.length, 2);
});

test("an erase that fails is a fault with its words, and the action answers false", async () => {
  const r = await launched({ keys: true, state: stored("paired") });
  r.link().emit(refused(1));
  await r.wait((p) => p.is === "removed");
  const keys = join(r.data, "keys");
  chmodSync(keys, 0o500);
  try {
    assert.equal(await r.table["pairing:pair-again"](null, 1), false);
  } finally {
    chmodSync(keys, 0o700);
  }
  assert.deepEqual(r.phase(), {
    is: "fault",
    kind: "failed",
    advice:
      "Pardner could not erase the pairing: a key could not be removed. Retry, or quit Pardner and open it again.",
  });
  assert.notEqual(r.load(), undefined, "the pairing goes last");
});

// MARK: the join

test("a pairing at joining resumes the join with the proof alone, and the same string at each launch", async () => {
  const r = await launched({ keys: true, state: stored("joining") });
  const at = r.phase();
  assert.ok(at.is === "joining", at.is);
  assert.equal(at.waiting, false);
  assert.equal(at.name, "this Mac");
  assert.match(at.shortForm, /^[0-9a-f]{4}(-[0-9a-f]{4}){3}$/);
  assert.notEqual(at.pairingString, "");
  assert.equal(r.link().options.enrol, undefined);
  assert.equal(r.link().options.typedName, "this Mac");
  await r.stop();
  const again = await launched({ data: r.data });
  const resumed = again.phase();
  assert.equal(resumed.is === "joining" && resumed.shortForm, at.shortForm);
});

test("a join's pairing string that cannot be made is a fault: Retry resumes, Pair again starts over", async () => {
  const r = await launched({ keys: true, state: stored("joining", { name: " no " }) });
  const at = r.phase();
  assert.equal(at.is === "fault" && at.kind, "join-unmade");
  assert.equal(r.links.length, 0);
  assert.equal(await r.table["pairing:retry"](null, 1), true);
  assert.equal(r.phase().is, "fault");
  assert.equal(await r.table["pairing:pair-again"](null, 1), true);
  assert.equal(r.load(), undefined);
});

test("a join waits on a refusal 2, and is paired when the log holds this device", async () => {
  const r = await launched({ keys: true, state: stored("joining") });
  r.link().emit(refused(2));
  await r.wait((p) => p.is === "joining" && p.waiting);
  r.link().emit(refused(2));
  await r.handled();
  assert.equal(r.told("link:phase").filter((p) => p.is === "joining" && p.waiting).length, 1);
  r.link().emit(devices(fill(9)));
  await r.wait((p) => p.is === "paired");
  assert.equal(r.load()?.stage, "paired");
  assert.equal(toHex(r.load()?.device as Uint8Array), toHex(fill(9)));
  assert.equal(r.load()?.proof, undefined);
  assert.equal(r.load()?.name, "this Mac", "the name stays");
});

for (const [name, event] of [
  ["does not hold this device", devices(fill(9), false)],
  ["is another person's", devices(fill(9), true, fill(5))],
] as const) {
  test(`a join served a log that ${name} stops: join-mismatch`, async () => {
    const r = await launched({ keys: true, state: stored("joining") });
    r.link().emit(event);
    await r.wait((p) => p.is === "fault");
    assert.deepEqual(r.phase(), { is: "fault", kind: "join-mismatch", advice: JOIN_MISMATCH });
    assert.equal(r.link().stopped, true);
    assert.equal(r.load()?.stage, "joining");
    assert.equal(await r.table["pairing:pair-again"](null, 1), true);
    assert.equal(r.load(), undefined);
  });
}

// MARK: Pair again and Retry together, on the one screen that offers both

/** A join whose pairing string cannot be made, and then can. */
async function unmade() {
  const r = await launched({ keys: true, state: stored("joining", { name: " no " }) });
  const at = r.phase();
  assert.equal(at.is === "fault" && at.kind, "join-unmade");
  const mend = () =>
    writeFileSync(join(r.data, "pairing", "pairing.json"), encodePairing(stored("joining")));
  return { r, mend };
}

test("Pair again then Retry at once: the pairing is erased and the Retry does nothing", async () => {
  const { r, mend } = await unmade();
  mend();
  const again = r.table["pairing:pair-again"](null, 1);
  const retried = r.table["pairing:retry"](null, 1);
  assert.deepEqual(await Promise.all([again, retried]), [true, false]);
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.equal(r.links.length, 0);
  assert.ok(noKeys(r.has));
  assert.equal(r.pairingFile(), false);
});

test("Retry then Pair again at once: the join goes on and nothing is erased", async () => {
  const { r, mend } = await unmade();
  mend();
  const retried = r.table["pairing:retry"](null, 1);
  const again = r.table["pairing:pair-again"](null, 1);
  assert.deepEqual(await Promise.all([retried, again]), [true, false]);
  assert.equal(r.phase().is, "joining");
  assert.equal(r.link().stopped, false);
  assert.equal(r.has(SIGN) && r.has(RECEIVE), true);
  assert.equal(r.load()?.stage, "joining");
});

test("Retry then Pair again at once, with the cause still there: Pair again erases after it", async () => {
  const { r } = await unmade();
  const retried = r.table["pairing:retry"](null, 1);
  const again = r.table["pairing:pair-again"](null, 1);
  assert.deepEqual(await Promise.all([retried, again]), [true, true]);
  assert.deepEqual(r.phase(), { is: "unpaired" });
  assert.equal(r.pairingFile(), false);
});

test("two Pair again at once erase once", async () => {
  const r = await launched({ keys: true });
  let erased = 0;
  r.core.use({
    erasing: () => {
      erased++;
    },
  });
  const first = r.table["pairing:pair-again"](null, 1);
  const second = r.table["pairing:pair-again"](null, 1);
  assert.deepEqual(await Promise.all([first, second]), [true, false]);
  assert.equal(erased, 1);
});

// MARK: the stop

for (const when of ["before", "after"] as const) {
  test(`a quit that begins ${when} Pair again is pressed erases nothing`, async (t) => {
    const r = await launched({ keys: true, state: stored("joining", { name: " no " }) });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    void r.core.serially(() => held);
    const early = when === "before" ? r.stop() : undefined;
    const asked = r.table["pairing:pair-again"](null, 1);
    // Pressed before the quit, the erase is queued by now; pressed after it, nothing offers one.
    await r.handled();
    const stopping = early ?? r.stop();
    release();
    assert.equal(await asked, false);
    await stopping;
    const stores = openStores(r.data, fakeAddon());
    t.after(() => stores.close());
    assert.equal(stores.keys.has(SIGN), true);
    assert.equal(stores.pairing.load()?.stage, "joining");
  });
}

test("the stop ends the connection, erases nothing and gives the stores back; a second one does nothing", async () => {
  const r = await launched({ keys: true, state: stored("paired") });
  await r.stop();
  await r.stop();
  assert.equal(r.link().stopped, true);
  const stores = openStores(r.data, fakeAddon());
  assert.equal(stores.keys.has(SIGN), true);
  assert.equal(stores.pairing.load()?.stage, "paired");
  stores.close();
});

test("a wake tells the running connection, and nothing while none runs", async () => {
  const r = await launched({ keys: true, state: stored("paired") });
  r.pairing.networkUp();
  assert.equal(r.link().networkUps, 1);
  await r.core.stopConnection();
  r.pairing.networkUp();
  assert.equal(r.link().networkUps, 1);
});
