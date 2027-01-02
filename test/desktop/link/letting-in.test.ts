/**
 * Letting a device or a bot in (entry design 6) on the link: the text, the box that comes back, the code typed, and the page's
 * steps. The connection is a stand-in; the text, the box and the code are the package's own.
 */
import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import type { RelayEvent } from "../../../app/link/connection.ts";
import { ENTRY_HOUR, entryToken, entryTokenHash } from "../../../src/protocol/index.ts";
import {
  A,
  ADD_A1,
  ADD_B2,
  ADD_X1,
  B,
  type DevicesRig,
  effect,
  knock,
  logOne,
  logThree,
  logTwo,
  ME,
  me,
  openText,
  PERSON_ID,
  paired,
  REM_A2,
  reading,
  rowA,
  textOf,
  X,
} from "./devices-rig.ts";
import { fill } from "./driver-rig.ts";
import { RELAY_KEY } from "./pairing-rig.ts";

/** A paired Mac with its log read, stopped after the test: an open page holds its hour's timer. */
async function mac(t: TestContext, state = paired()) {
  const r = await reading(state, logOne());
  t.after(() => r.stop());
  return r;
}
const add = async (r: DevicesRig, code: string) => await r.table["devices:entry-add"]({ code }, 1);
const leave = async (r: DevicesRig) => await r.table["devices:entry-leave"](null, 1);
const page = (r: DevicesRig) => r.list().entry;

test("the page opens with a text of this relay and person, and tells the relay its token's hash", async (t) => {
  const r = await mac(t);
  const { text: answered, ...rest } = (await openText(r)) ?? {};
  assert.deepEqual(rest, {});
  assert.ok(answered);
  // Every window that hears the devices would hear the secret with them.
  assert.ok(!JSON.stringify(r.list()).includes(answered), "not in what every window hears");
  const text = textOf(r);
  assert.deepEqual(
    { relay: text.relay, person: text.person, address: text.address },
    { relay: RELAY_KEY, person: PERSON_ID, address: "relay.example:8443" },
  );
  assert.equal(page(r)?.step, "open");
  const hashed = entryTokenHash(ME.platform, entryToken(ME.platform, text.secret));
  assert.deepEqual(r.link().invites, [hashed]);
  assert.ok(!JSON.stringify(r.load()).includes(answered), "nothing of it on disk");
});

test("the first box that opens is the one shown: a later one, another text's and one that does not open are dropped", async (t) => {
  const r = await mac(t);
  await openText(r);
  const { hashed, event } = knock(r);
  await r.read({
    do: "invite-is",
    hashed: fill(9),
    box: event.do === "invite-is" ? event.box : undefined,
  });
  await r.read({ do: "invite-is", hashed, box: fill(9, 100) });
  assert.equal(page(r)?.step, "open");
  await r.read(event, knock(r, B, "Other").event);
  assert.equal(page(r)?.step, "asked");
  assert.deepEqual(page(r)?.device, { name: "Studio Mac", kind: "app" });
});

test("nothing is signed before the code the new device shows; with it the device is added, then connected", async (t) => {
  const r = await mac(t);
  await openText(r);
  const { event, hashed, request, code } = knock(r);
  await r.read(event);
  const wrong = `${code.slice(0, -1)}${code.endsWith("0") ? "1" : "0"}`;
  assert.deepEqual(await add(r, wrong), { refused: { is: "wrong-code" } });
  assert.equal(r.link().builds.length, 0);
  r.link().built = [{ is: "built", entry: ADD_A1 }];
  assert.deepEqual(await add(r, ` ${code.toLowerCase()} `), {});
  assert.deepEqual(r.link().builds, [{ act: "add", device: request.device, proof: request.proof }]);
  assert.deepEqual(r.stored().pending, ADD_A1, "kept until it is read back");
  assert.equal(page(r)?.step, "adding");
  assert.equal(r.link().invites.at(-1), undefined, "the text is not sent again");
  await r.read(logTwo());
  assert.equal(page(r)?.step, "added");
  await r.read({ do: "invite-is", hashed, box: undefined });
  assert.equal(page(r)?.step, "connected");
});

test("an entry refused after Add ends the page on not added, with the list's notice", async (t) => {
  const r = await mac(t);
  await openText(r);
  const { event, code } = knock(r);
  await r.read(event);
  r.link().built = [{ is: "built", entry: ADD_A1 }];
  r.link().submitAnswers = [1];
  await add(r, code);
  assert.equal(page(r)?.step, "not-added");
  assert.equal(r.list().notice?.is, "add-refused");
});

test("the checks before Add stay: a pending entry answers its own refusal and the page stays asked", async (t) => {
  const r = await mac(t, paired({ pending: ADD_A1 }));
  await openText(r);
  const { event, code } = knock(r, B);
  await r.read(event);
  assert.deepEqual(await add(r, code), { refused: { is: "entry-pending" } });
  assert.equal(page(r)?.step, "asked");
});

test("a text ends an hour after it was made, and nobody is added with it", async (t) => {
  const r = await mac(t);
  let now = 1000;
  const timers: { ms: number; fire: () => void; disarmed?: boolean }[] = [];
  t.mock.method(r.core.env.host, "monotonic", () => now);
  t.mock.method(r.core.env.host, "timer", (ms: number, fire: () => void) => {
    const timer = { ms, fire, disarmed: false };
    timers.push(timer);
    return () => {
      timer.disarmed = true;
    };
  });
  await openText(r);
  const { event, code } = knock(r);
  await r.read(event);
  const hour = timers.find((timer) => timer.ms === ENTRY_HOUR);
  assert.ok(hour, "the page counts the hour");
  now += ENTRY_HOUR;
  hour.fire();
  assert.equal(page(r)?.step, "ended");
  assert.equal(r.link().invites.at(-1), undefined, "no later connection says it again");
  assert.deepEqual(await add(r, code), { refused: { is: "ended" } });
  assert.equal(r.link().builds.length, 0);
  await openText(r);
  assert.equal(page(r)?.step, "open", "a new one");
  assert.equal(hour.disarmed, true, "the replaced text's hour is no longer counted");
});

test("leaving the page drops the secret: a box that comes later shows nothing, and a new text replaces the old", async (t) => {
  const r = await mac(t);
  await openText(r);
  const old = knock(r);
  await leave(r);
  assert.equal(page(r), undefined);
  assert.equal(r.link().invites.at(-1), undefined);
  await r.read(old.event);
  assert.equal(page(r), undefined);
  assert.deepEqual(await add(r, old.code), { refused: { is: "ended" } });
  await openText(r);
  await r.read(old.event);
  assert.equal(page(r)?.step, "open", "the old text's box is not the new one's");
  assert.notDeepEqual(r.link().invites.at(-1), old.hashed);
});

test("a connection stopped for good takes the page with it", async (t) => {
  const r = await mac(t);
  await openText(r);
  await r.core.stopConnection();
  assert.equal(page(r), undefined);
});

test("a Mac that is not paired, or has not read its log yet, opens no text", async (t) => {
  const r = await mac(t);
  await r.core.eraseAll();
  assert.deepEqual(await openText(r), { refused: { is: "not-ready" } });
  const unread = await reading(paired());
  t.after(() => unread.stop());
  assert.deepEqual(await openText(unread), { refused: { is: "not-ready" } });
});

/** A page that shows who asks, on a Mac that would sign its entry. */
async function asked(t: TestContext) {
  const r = await mac(t);
  await openText(r);
  const k = knock(r);
  await r.read(k.event);
  r.link().built = [{ is: "built", entry: ADD_A1 }];
  return { r, ...k };
}
/** Something the test ends when it says. */
function gate() {
  let open = () => {};
  const held = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { held, open };
}
const turns = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};

test("nothing is signed once the page was left while Add waits its turn", async (t) => {
  const { r, code } = await asked(t);
  const other = gate();
  const busy = r.core.serially(() => other.held);
  const adding = add(r, code);
  await turns();
  await leave(r);
  other.open();
  await busy;
  assert.deepEqual(await adding, { refused: { is: "ended" } });
  assert.equal(r.link().builds.length, 0);
  assert.equal(r.stored().pending, undefined);
});

test("nothing is signed once the hour passed while Add waits its turn", async (t) => {
  let now = 1000;
  const { r, code } = await asked(t);
  t.mock.method(r.core.env.host, "monotonic", () => now);
  const other = gate();
  const busy = r.core.serially(() => other.held);
  const adding = add(r, code);
  await turns();
  now += 2 * ENTRY_HOUR;
  other.open();
  await busy;
  assert.deepEqual(await adding, { refused: { is: "ended" } });
  assert.equal(r.link().builds.length, 0);
});

test("an entry signed for a page left meanwhile is not kept", async (t) => {
  const { r, code } = await asked(t);
  const signing = gate();
  r.link().buildGate = signing.held;
  const adding = add(r, code);
  await turns();
  assert.equal(r.link().builds.length, 1);
  await leave(r);
  signing.open();
  assert.deepEqual(await adding, { refused: { is: "ended" } });
  assert.equal(r.stored().pending, undefined);
  assert.equal(r.link().sent.length, 0);
});

test("the page says adding while the kept entry waits for the relay, past the hour too", async (t) => {
  const { r, code } = await asked(t);
  const answer = gate();
  t.mock.method(r.link(), "submit", async () => {
    await answer.held;
    return 0;
  });
  const adding = add(r, code);
  await turns();
  assert.ok(r.stored().pending, "signed and kept");
  const step = page(r)?.step;
  const invited = r.link().invites.at(-1);
  answer.open();
  await adding;
  assert.equal(step, "adding");
  assert.equal(invited, undefined, "the text is not sent again");
});

test("the relay's word connected waits for the log, and does not hide a refused entry", async (t) => {
  const { r, code, hashed } = await asked(t);
  await r.read({ do: "invite-is", hashed, box: undefined });
  assert.equal(page(r)?.step, "asked");
  r.link().submitAnswers = [1];
  await add(r, code);
  assert.equal(page(r)?.step, "not-added");
});

test("the relay's word connected is shown once the log holds the device", async (t) => {
  const { r, code, hashed } = await asked(t);
  await add(r, code);
  await r.read({ do: "invite-is", hashed, box: undefined });
  assert.equal(page(r)?.step, "adding");
  await r.read(logTwo());
  assert.equal(page(r)?.step, "connected");
});

test("an entry the relay refuses at a later send ends the page on not added", async (t) => {
  const { r, code } = await asked(t);
  r.link().submitAnswers = ["ended", 1];
  await add(r, code);
  assert.equal(page(r)?.step, "adding");
  await r.read(logOne());
  assert.equal(r.list().notice?.is, "add-refused");
  assert.equal(page(r)?.step, "not-added");
});

/** The add is kept with no answer, then a removal drops it, where it may still land. */
async function removedMeanwhile(t: TestContext) {
  const r = await reading(paired(), logTwo());
  t.after(() => r.stop());
  await openText(r);
  const k = knock(r, B);
  await r.read(k.event);
  r.link().built = [{ is: "built", entry: ADD_B2 }];
  r.link().submitAnswers = ["ended"];
  await add(r, k.code);
  await r.table["devices:confirm-removal"]({ chosen: [A.hex], clicked: A.hex }, 1);
  assert.notDeepEqual(r.stored().pending, ADD_B2, "dropped");
  return r;
}

test("an add that a removal drops is not said to have failed, and is added if it lands", async (t) => {
  const r = await removedMeanwhile(t);
  assert.equal(page(r)?.step, "adding");
  await r.read(logThree());
  assert.equal(page(r)?.step, "added");
});

test("an add that a removal drops is not added once another entry took its place in the log", async (t) => {
  const r = await removedMeanwhile(t);
  await r.read(effect(3, REM_A2, [me, { ...rowA, active: false }]));
  assert.equal(page(r)?.step, "not-added");
});

test("an add that a removal drops is not added once the log was rewound past its place", async (t) => {
  const r = await removedMeanwhile(t);
  // As long as the entry's place, and ending in another entry than the one it followed.
  await r.read(effect(2, ADD_X1, [me, { ...rowA, of: X, active: false }]));
  assert.equal(page(r)?.step, "not-added");
});

test("a kept entry dropped with no notice ends the page on not added", async (t) => {
  const { r, code } = await asked(t);
  r.link().built = [{ is: "built", entry: structuredClone(ADD_A1) }];
  r.link().submitAnswers = ["ended"];
  await add(r, code);
  assert.equal(page(r)?.step, "adding");
  r.core.state()?.pending?.signed.fill(0); // bytes that read as no entry
  await r.read(logOne());
  assert.equal(r.stored().pending, undefined);
  assert.equal(page(r)?.step, "not-added");
  assert.equal(r.list().notice, undefined);
});
