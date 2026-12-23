/**
 * The phone's `Scan QR code` and `Share…` in the pairing model (iPhone app design M8), over a host of
 * the test's own: what the scanner ended in, the text read by the link, the three fields filled.
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { screenOf } from "../../app/pages/pairing/model/screen.ts";
import { buttons, lines, type Rig, rig, words } from "./pairing/rig.ts";

const VALUES = {
  address: "alices-Mac-mini.local:7443",
  relayKey: "04".padEnd(130, "a"),
  person: "cd".repeat(32),
};
const APP = { userName: "", computerName: "iPhone", scans: true };

const phone = (r: Rig) => screenOf(r.model.get(), "iPhone");
const problem = (r: Rig) => r.model.get().problem;
const value = (r: Rig, name: "joinAddress" | "joinKey" | "person" | "joinName") =>
  r.model.get().values[name];

const onPhone = (phase?: Parameters<typeof rig>[0]) => rig(phase, {}, "iPhone");

/** The join form of a phone that can scan: the device's facts answered, then the form's name. */
async function atJoin() {
  const r = onPhone();
  await r.answer("appInfo", APP);
  r.model.openJoin();
  await r.answer("appInfo", APP);
  return r;
}

/** The join form once the scanner read `text`. */
async function scanned(text = "the code") {
  const r = await atJoin();
  r.model.scan();
  await r.answer("scanCode", { is: "scanned", text });
  return r;
}

test("the join form offers Scan QR code on a phone that can scan, above its fields", async () => {
  const r = await atJoin();
  assert.equal(value(r, "joinName"), "iPhone", "the name field opens with iPhone");
  assert.deepEqual(words(phone(r)), ["Scan QR code", "Back", "Join"]);
  assert.equal(phone(r).blocks[0]?.is, "buttons");
  assert.equal(buttons(phone(r))[0]?.submit, undefined, "Return presses Join");
  assert.deepEqual(words(screenOf(r.model.get())), ["Back", "Join"], "never on the Mac");
});

test("a phone that cannot scan offers no button", async () => {
  const r = onPhone();
  await r.answer("appInfo", { userName: "", computerName: "iPhone" });
  r.model.openJoin();
  await r.answer("appInfo", { userName: "", computerName: "iPhone" });
  assert.deepEqual(words(phone(r)), ["Back", "Join"]);
});

test("the phone's facts are asked once, as the model is created, and no form asks them again", async () => {
  const r = onPhone();
  assert.equal(r.calls("appInfo").length, 1);
  await r.answer("appInfo", APP);
  assert.equal(value(r, "joinName"), "", "the facts fill no field");
  r.model.openJoin();
  r.model.edit("joinName", "Pocket");
  assert.ok(words(phone(r)).includes("Scan QR code"), "before the name is answered");
  await r.reject("appInfo");
  assert.ok(words(phone(r)).includes("Scan QR code"));
  r.model.back();
  r.model.openJoin();
  assert.equal(r.calls("appInfo").length, 2, "a typed name asks nothing");
});

test("a name's answer says nothing of the camera, and the Mac asks no fact of its own", async () => {
  const r = rig();
  assert.deepEqual(r.calls("appInfo"), []);
  r.model.openJoin();
  await r.answer("appInfo", APP);
  assert.equal(r.model.get().scans, undefined);
});

test("the form that opens again still knows the phone scans, and keeps the typed name", async () => {
  const r = await atJoin();
  r.model.edit("joinName", "Pocket");
  r.model.back();
  r.model.openJoin();
  assert.equal(r.calls("appInfo").length, 2, "nothing is left to ask");
  assert.equal(value(r, "joinName"), "Pocket");
  assert.ok(words(phone(r)).includes("Scan QR code"));
});

test("a scanned code's text is read by the link and fills the three fields", async () => {
  const r = await scanned("the code");
  assert.deepEqual(r.calls("readJoinCode"), [{ text: "the code" }]);
  await r.answer("readJoinCode", VALUES);
  assert.equal(value(r, "joinAddress"), VALUES.address);
  assert.equal(value(r, "joinKey"), VALUES.relayKey);
  assert.equal(value(r, "person"), VALUES.person);
  assert.equal(value(r, "joinName"), "iPhone", "the name is the phone's own");
  assert.equal(problem(r), undefined);
  assert.equal(r.model.get().working, false);
  assert.deepEqual(r.calls("join"), [], "Join is the person's to press");
});

test("a scan in hand sends nothing again, and Join waits for it", async () => {
  const r = await atJoin();
  r.model.scan();
  r.model.scan();
  r.model.join();
  assert.equal(r.calls("scanCode").length, 1);
  assert.equal(r.calls("join").length, 0);
  assert.ok(buttons(phone(r)).every((button) => button.act === "back" || button.disabled));
  await r.answer("scanCode", { is: "cancelled" });
  assert.equal(r.model.get().working, false);
});

test("a scanner closed with no code leaves the form as it was, with no line", async () => {
  const r = await atJoin();
  r.model.edit("joinAddress", "relay.example:7443");
  r.model.scan();
  await r.answer("scanCode", { is: "cancelled" });
  assert.equal(value(r, "joinAddress"), "relay.example:7443");
  assert.equal(problem(r), undefined);
});

test("each way a scan gives no values says why, and fills nothing", async () => {
  const notACode =
    "That code does not hold the three values. Scan the code your other device shows under Add a device, or paste them.";
  for (const [answer, said] of [
    [
      { is: "denied" },
      "Pardner cannot use the camera. Allow it in the Settings app, under Pardner, or paste the three values.",
    ],
    [{ is: "unavailable" }, "The camera cannot scan now. Paste the three values."],
  ] as const) {
    const r = await atJoin();
    r.model.scan();
    await r.answer("scanCode", answer);
    assert.equal(problem(r), said, answer.is);
    assert.ok(lines(phone(r)).includes(said), answer.is);
    assert.equal(value(r, "joinAddress"), "");
    assert.equal(r.calls("readJoinCode").length, 0);
    assert.equal(r.model.get().working, false);
  }
  const r = await scanned("https://example.com/");
  await r.answer("readJoinCode", null);
  assert.equal(problem(r), notACode);
  assert.equal(value(r, "joinAddress"), "");
});

test("a new scan takes the line back, and so does typing", async () => {
  const r = await scanned();
  await r.answer("readJoinCode", null);
  r.model.scan();
  assert.equal(problem(r), undefined);
  await r.answer("scanCode", { is: "unavailable" });
  r.model.edit("person", "a");
  assert.equal(problem(r), undefined);
});

test("a request that fails says so, and the form can be used again", async () => {
  for (const failing of ["scanCode", "readJoinCode"] as const) {
    const r = await atJoin();
    r.model.scan();
    if (failing === "readJoinCode") await r.answer("scanCode", { is: "scanned", text: "t" });
    await r.reject(failing);
    assert.equal(problem(r), "Pardner could not do this. Try again.", failing);
    assert.equal(r.model.get().working, false);
  }
});

test("an answer that comes after the form was left changes nothing", async () => {
  const left = await scanned();
  left.model.back();
  await left.answer("readJoinCode", VALUES);
  assert.equal(value(left, "joinAddress"), "");
  assert.equal(left.model.get().working, false);

  const restarted = await atJoin();
  restarted.model.scan();
  restarted.to({ is: "starting" });
  await restarted.answer("scanCode", { is: "unavailable" });
  assert.equal(problem(restarted), undefined);
  assert.equal(restarted.model.get().working, false);
});

const JOINING = {
  is: "joining",
  pairingString: "ab".repeat(200),
  shortForm: "3f9a-1c02",
  waiting: true,
  name: "iPhone",
} as const;

test("the phone's pairing string screen has Share beside Copy, and the Mac's has Copy alone", () => {
  const r = onPhone(JOINING);
  assert.deepEqual(words(phone(r)), ["Copy", "Share…", "Cancel"]);
  const [copy, share] = buttons(phone(r));
  assert.equal(share?.label, "Share the pairing string");
  assert.ok(copy && share);
  assert.deepEqual(words(screenOf(r.model.get())), ["Copy", "Cancel"]);
  assert.equal(phone(r).title, "Add this iPhone from your other device");
  assert.ok(
    lines(phone(r)).includes(
      "On your other device, open Devices, choose Add a device and paste this pairing string.",
    ),
  );
});

test("Share hands the pairing string to the system, once while its sheet is open", async () => {
  const r = onPhone(JOINING);
  r.model.share();
  r.model.share();
  assert.deepEqual(r.calls("shareText"), [{ text: JOINING.pairingString }]);
  await r.answer("shareText");
  r.model.share();
  assert.equal(r.calls("shareText").length, 2);
  await r.reject("shareText");
  r.model.share();
  assert.equal(r.calls("shareText").length, 3, "a sheet that failed does not stop the next");
});

test("there is nothing to share once the phase has no pairing string", () => {
  const r = rig();
  r.model.share();
  assert.deepEqual(r.calls("shareText"), []);
});
