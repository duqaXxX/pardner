/**
 * What the pairing model does between the link's phases (P9 design 4.2): which page of the first screen shows, what each act asks and
 * what its answer says, when a note or a line goes and when a secret is dropped, plus the
 * answers only a page can get: a link that is down, a call the router refuses, a value the contract would not take.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Phase } from "../../../app/host-interface.ts";
import { fitName } from "../../../app/pages/pairing/model/fields.ts";
import { buttons, field, lines, RELAY, type Rig, rig, words } from "./rig.ts";

const PAIR_AGAIN_FAILED = "Pardner could not pair this Mac again. Try again.";
const SHEET: Phase = { is: "sheet", context: "Person: 00" };
const WAITING: Phase = { is: "enrolling", asksSecret: false };
const ASKS: Phase = { is: "enrolling", asksSecret: true };
const UNPAIRED: Phase = { is: "unpaired" };
const ENTERING: Extract<Phase, { is: "entering" }> = {
  is: "entering",
  address: RELAY.address,
  name: "Studio Mac",
  asking: false,
  reading: false,
  closed: false,
  unanswered: false,
};
const TEXT = "AXBhcmRuZXIubG9jYWw6NDQzM5f1c0mE2q";
const DECLINED = "Nothing was kept. Look at the list of devices on your other device.";
const STOPPED = "Setup was stopped before it finished. Nothing was kept; start again.";

/** The first screen with a text in its field, and `Continue` pressed. */
function sent(model: Rig = rig()): Rig {
  model.model.edit("entry", TEXT);
  model.model.enter();
  return model;
}

/** The name page of the first device, its name typed. */
async function named(model: Rig = rig(), name = "Alice"): Promise<Rig> {
  sent(model);
  await model.answer("enterText", { asksName: true });
  model.model.edit("name", name);
  return model;
}

const value = (model: Rig, name: string) => field(model.screen(), name).value;
const error = (model: Rig, name: string) => field(model.screen(), name).error;

// MARK: the pages of the first screen

test("a dead end's Pair again lands on the first screen, whatever page was open", () => {
  const model = rig({ is: "removed" });
  model.model.openRecover();
  assert.equal(model.screen().is, "recover");
  model.to(UNPAIRED);
  assert.equal(model.screen().is, "first");
});

test("the recovery's page is left by Back, and by a phase it does not belong to", () => {
  const model = rig({ is: "keys-missing" });
  model.model.openRecover();
  assert.deepEqual(
    [model.screen().title, words(model.screen())],
    ["Recover with your recovery key", ["Back", "Continue"]],
  );
  model.model.back();
  assert.equal(model.screen().is, "keys-missing");
  model.model.openRecover();
  model.to({ is: "put-back", advice: "x" });
  assert.equal(model.screen().is, "put-back");
  model.to({ is: "removed" });
  assert.equal(model.screen().is, "removed", "the page was closed, not only hidden");
});

test("a link that starts again keeps the text in the field", () => {
  const model = rig();
  model.model.edit("entry", TEXT);
  model.to({ is: "starting" });
  assert.equal(model.screen().is, "starting");
  model.to({ is: "unpaired", note: "stale-sheet" });
  assert.equal(value(model, "entry"), TEXT);
});

test("the store is followed from its creation, and let go", () => {
  const model = rig();
  assert.equal(model.listeners.size, 1);
  model.unfollow();
  assert.equal(model.listeners.size, 0);
});

// MARK: the name

test("a name is cut to 64 bytes by whole characters, then trimmed", () => {
  assert.equal(fitName("  Studio Mac \n"), "Studio Mac");
  assert.equal(fitName(`${"a".repeat(63)} b`), "a".repeat(63));
  assert.equal(fitName(`${"a".repeat(63)}é`), "a".repeat(63));
  assert.equal(fitName("a".repeat(64)), "a".repeat(64));
  assert.equal(fitName("a".repeat(65)), "a".repeat(64));
  // A character of several code points goes whole.
  assert.equal(fitName(`${"a".repeat(60)}\u{1F469}\u{200D}\u{1F4BB}`), "a".repeat(60));
  assert.equal(fitName("   "), "");
  assert.equal(fitName(""), "");
  assert.equal(fitName("é".repeat(10_000)), "é".repeat(32));
});

// MARK: the text

test("Continue sends the field's text as pasted, once at a time", () => {
  const model = sent();
  model.model.enter();
  assert.deepEqual(model.calls("enterText"), [{ text: TEXT, pasted: true }]);
  assert.equal(buttons(model.screen()).find((b) => b.act === "enter")?.disabled, true);
});

test("a text that is refused stays in its field, with its line until something is typed", async () => {
  const table = [
    ["not-a-text", "This is not a text from Pardner. Copy it again from your other device."],
    ["damaged", "This text is cut or changed. Copy the whole of it and paste it again."],
    ["address", "The address in this text cannot be read. Make a new text."],
    ["notReady", "Pardner cannot start this now."],
  ] as const;
  for (const [refused, sentence] of table) {
    const model = sent();
    await model.answer("enterText", { refused });
    assert.deepEqual([error(model, "entry"), value(model, "entry")], [sentence, TEXT], refused);
    model.model.edit("entry", "x");
    assert.equal(error(model, "entry"), undefined);
  }
});

test("what the link took is dropped from the field: it holds a secret", async () => {
  const model = sent();
  model.to({ is: "setting-up" });
  assert.equal(model.screen().title, "Joining", "a join's keys are made at once");
  model.to(ENTERING);
  await model.answer("enterText", {});
  model.to(UNPAIRED);
  assert.equal(value(model, "entry"), "");
  assert.deepEqual(lines(model.screen()).slice(1), [], "nothing is said of a join that went on");
});

test("a text the link did not take, or gave no answer for, stays to try again", async () => {
  // A join that fails has been through `setting-up`, which ends on an emptied first screen.
  const failed = sent();
  failed.to({ is: "setting-up" });
  failed.to(UNPAIRED);
  await failed.answer("enterText", { failed: "Joining could not finish: x. Try again." });
  assert.equal(value(failed, "entry"), TEXT);
  assert.equal(lines(failed.screen()).at(-1), "Joining could not finish: x. Try again.");
  const refused = sent();
  await refused.reject("enterText");
  assert.equal(value(refused, "entry"), TEXT);
  assert.equal(lines(refused.screen()).at(-1), "Pardner could not do this. Try again.");
  // A screen that no longer takes the text keeps none of it.
  const gone = sent();
  gone.to({ is: "fault", kind: "failed", advice: "x" });
  await gone.answer("enterText", { failed: "Joining could not finish: y." });
  assert.equal(gone.model.get().values.entry, "");
});

test("the recovery's form starts with no line of the first screen", async () => {
  const refused = sent();
  await refused.answer("enterText", { refused: "address" });
  refused.model.openRecover();
  assert.equal(error(refused, "recoverAddress"), undefined);
  const declined = rig({ ...ENTERING, asking: true });
  declined.model.decline();
  declined.to(UNPAIRED);
  await declined.answer("cancel", { is: "erased" });
  declined.model.openRecover();
  assert.deepEqual(lines(declined.screen()).slice(1), []);
});

test("a join's fault leaves no line on the first screen it ends on", async () => {
  const model = sent();
  model.to({ is: "fault", kind: "failed", advice: "x" });
  await model.answer("enterText", { failed: "Joining could not finish: y." });
  model.to(UNPAIRED);
  assert.deepEqual(lines(model.screen()).slice(1), []);
});

// MARK: the first device's name

test("the relay's text asks the person's name, then goes again with it, trimmed", async () => {
  const model = rig();
  assert.deepEqual(model.calls("appInfo"), [], "nothing is read before the name is asked");
  sent(model);
  await model.answer("enterText", { asksName: true });
  assert.equal(model.screen().is, "name");
  assert.equal(model.screen().title, "What is your name?");
  assert.deepEqual(lines(model.screen()), ["You are the first person on this relay."]);
  await model.answer("appInfo", { userName: "  Ada Lovelace " });
  assert.equal(value(model, "name"), "Ada Lovelace");
  model.model.edit("name", "  Alice  ");
  model.model.enter();
  assert.deepEqual(model.calls("enterText")[1], { text: TEXT, pasted: true, name: "Alice" });
});

test("a typed name stays over the one the machine gives, and a machine that gives none leaves the field", async () => {
  const model = await named(rig(), "Ada");
  await model.answer("appInfo", { userName: "Someone Else" });
  assert.equal(value(model, "name"), "Ada");
  const none = await named(rig(), "");
  await none.reject("appInfo");
  assert.equal(value(none, "name"), "");
});

test("a name that is empty, too long or refused has its line and keeps the text", async () => {
  const sentence = "Use up to 64 characters, with no hidden characters and no @.";
  for (const name of ["", "   ", "\u{1F600}".repeat(65)]) {
    const model = await named(rig(), name);
    model.model.enter();
    assert.equal(model.calls("enterText").length, 1, `${name.length}`);
    assert.equal(error(model, "name"), sentence);
  }
  const model = await named(rig(), "\u{1F600}".repeat(64));
  model.model.enter();
  await model.answer("enterText", { refused: "name" });
  assert.equal(error(model, "name"), sentence);
  model.model.edit("name", "Alice");
  model.model.enter();
  assert.deepEqual(model.calls("enterText")[2], { text: TEXT, pasted: true, name: "Alice" });
});

test("Back from the name drops the text", async () => {
  const model = await named();
  model.model.back();
  assert.deepEqual([model.screen().is, value(model, "entry")], ["first", ""]);
});

test("a setup that is declined ends on the first screen, which says so", async () => {
  const model = await named();
  model.model.enter();
  model.to({ is: "setting-up" });
  assert.equal(model.screen().title, "Setting up");
  model.to(SHEET);
  model.to(UNPAIRED);
  await model.answer("enterText", {});
  assert.deepEqual([model.screen().is, value(model, "entry")], ["first", ""]);
  assert.equal(lines(model.screen()).at(-1), STOPPED);
});

test("a setup that went on says nothing afterwards", async () => {
  const model = await named();
  model.model.enter();
  model.to(SHEET);
  model.to(WAITING);
  await model.answer("enterText", {});
  model.to(UNPAIRED);
  assert.deepEqual([model.screen().is, lines(model.screen()).slice(1)], ["first", []]);
});

// MARK: while enrolling, the relay's text again

test("while enrolling the text is asked again and sent once, and dropped once taken", async () => {
  const model = rig(ASKS);
  sent(model);
  model.model.enter();
  assert.deepEqual(model.calls("enterText"), [{ text: TEXT, pasted: true }]);
  await model.answer("enterText", { retyped: true });
  assert.equal(value(model, "entry"), "");
});

test("what the text asked again may be told", async () => {
  const table = [
    [
      { refused: "relayKey" },
      "This is the text of another relay. Paste the one your relay printed.",
    ],
    [
      { refused: "device-text" },
      "This text adds a device to a person. Paste the one your relay printed.",
    ],
  ] as const;
  for (const [answer, sentence] of table) {
    const model = sent(rig(ASKS));
    await model.answer("enterText", answer);
    assert.equal(error(model, "entry"), sentence);
  }
  for (const [answer, sentence] of [
    [{ retyped: false }, "The connection could not take it just now. Try again."],
    [
      { failed: "The secret could not be checked: x. Try again." },
      "The secret could not be checked: x. Try again.",
    ],
  ] as const) {
    const model = sent(rig(ASKS));
    await model.answer("enterText", answer);
    assert.equal(lines(model.screen()).at(-1), sentence);
    assert.equal(value(model, "entry"), TEXT, sentence);
  }
});

test("the text typed again is dropped when the screen leaves the wait", () => {
  const model = rig(ASKS);
  model.model.edit("entry", "ab");
  model.to(WAITING);
  model.to(ASKS);
  assert.equal(value(model, "entry"), "ab", "still enrolling");
  model.to(UNPAIRED);
  assert.equal(value(model, "entry"), "");
});

// MARK: entering

test("Yes confirms, No cancels and says where to look, Start again and Cancel cancel", async () => {
  const model = rig({ ...ENTERING, asking: true });
  model.model.confirmEntry();
  assert.equal(model.calls("confirmEntry").length, 1);
  model.model.decline();
  assert.deepEqual(model.calls("cancel"), [{ confirmedUnreachable: false }]);
  await model.answer("cancel", { is: "erased" });
  model.to(UNPAIRED);
  assert.equal(lines(model.screen()).at(-1), DECLINED);
  const late = rig({ ...ENTERING, asking: true });
  late.model.decline();
  late.to(UNPAIRED);
  await late.answer("cancel", { is: "erased" });
  assert.equal(lines(late.screen()).at(-1), DECLINED, "the phase may come first");
  const failed = rig({ ...ENTERING, asking: true });
  failed.model.decline();
  await failed.answer("cancel", { is: "failed", why: "x" });
  failed.to(UNPAIRED);
  assert.ok(!lines(failed.screen()).includes(DECLINED), "nothing was erased");
});

// MARK: scanning, on the iPhone

const phone = async () => {
  const model = rig(UNPAIRED, {}, "iPhone");
  await model.answer("appInfo", { userName: "", scans: true });
  return model;
};

test("a scanned text is entered as scanned, and a scanner closed does nothing", async () => {
  const model = await phone();
  assert.ok(words(model.screen()).includes("Scan QR code"));
  model.model.scan();
  model.model.scan();
  assert.equal(model.calls("scanCode").length, 1);
  await model.answer("scanCode", { is: "scanned", text: TEXT });
  assert.deepEqual(model.calls("enterText"), [{ text: TEXT, pasted: false }]);
  const closed = await phone();
  closed.model.scan();
  await closed.answer("scanCode", { is: "cancelled" });
  assert.deepEqual(closed.calls("enterText"), []);
  assert.equal(lines(closed.screen()).length, 1);
});

test("a camera that cannot scan says why, and a scan that ends on another screen says nothing", async () => {
  const table = [
    [
      "denied",
      "Pardner cannot use the camera. Allow it in the Settings app, under Pardner, or paste the text.",
    ],
    ["unavailable", "The camera cannot scan now. Paste the text."],
  ] as const;
  for (const [is, sentence] of table) {
    const model = await phone();
    model.model.scan();
    await model.answer("scanCode", { is });
    assert.equal(lines(model.screen()).at(-1), sentence);
  }
  const model = await phone();
  model.model.scan();
  model.to(ENTERING);
  await model.answer("scanCode", { is: "scanned", text: TEXT });
  assert.deepEqual(model.calls("enterText"), []);
  const failed = await phone();
  failed.model.scan();
  await failed.reject("scanCode");
  assert.equal(lines(failed.screen()).at(-1), "Pardner could not do this. Try again.");
});

// MARK: Cancel

const note = (model: Rig) => lines(model.screen()).slice(1);

test("Cancel asks the link, and what it answers is said on the wait", async () => {
  const model = rig(WAITING, { relay: RELAY, reachable: false, light: "unreached" });
  model.model.cancel();
  assert.deepEqual(model.calls("cancel"), [{ confirmedUnreachable: false }]);
  await model.answer("cancel", { is: "confirm-unreachable" });
  assert.deepEqual(lines(model.screen()).slice(1), [
    "The relay does not answer.",
    "The relay may already hold your first entry and then has an owner nobody holds. The way back is pardner relay init on a new directory, or later the recovery sheet.",
  ]);
  assert.deepEqual(
    buttons(model.screen()).map((b) => [b.text, b.label]),
    [
      ["Keep waiting", "Keep waiting for the relay"],
      ["Erase and cancel", "Erase this setup and cancel"],
    ],
  );
  model.tell({ light: "other-key" });
  assert.equal(lines(model.screen())[1], "Another key answered at relay.example:8443.");
  model.model.keepWaiting();
  assert.deepEqual(words(model.screen()), ["Cancel"]);
  model.model.cancel(true);
  assert.deepEqual(model.calls("cancel")[1], { confirmedUnreachable: true });
});

test("a reachable relay is waited for, and a failed erase says why", async () => {
  const model = rig(ASKS);
  model.model.cancel();
  await model.answer("cancel", { is: "wait-for-answer" });
  assert.ok(
    lines(model.screen()).includes(
      "The relay can be reached and has not answered yet. You can cancel once it answers.",
    ),
  );
  assert.deepEqual(words(model.screen()), ["Continue", "Cancel"]);
  model.model.cancel();
  await model.answer("cancel", {
    is: "failed",
    why: "The setup could not be erased: x. Try again.",
  });
  assert.equal(lines(model.screen()).at(-1), "The setup could not be erased: x. Try again.");
  model.model.cancel();
  await model.reject("cancel");
  assert.equal(lines(model.screen()).at(-1), "Pardner could not do this. Try again.");
});

test("a note does not survive a phase change, and one said again keeps it", async () => {
  const model = rig(WAITING);
  model.model.cancel();
  await model.answer("cancel", { is: "wait-for-answer" });
  model.to({ is: "enrolling", asksSecret: false });
  assert.equal(note(model).length, 1);
  model.to(ASKS);
  assert.ok(!lines(model.screen()).some((line) => line.startsWith("The relay can be reached")));
});

test("a cancel's outcome is noted only in the phase it was asked in", async () => {
  const model = rig(WAITING);
  model.model.cancel();
  model.to(ASKS);
  await model.answer("cancel", { is: "wait-for-answer" });
  assert.ok(!lines(model.screen()).some((line) => line.startsWith("The relay can be reached")));
  for (const is of ["erased", "abandoning", "not-cancellable"]) {
    model.model.cancel();
    await model.answer("cancel", { is });
    assert.equal(lines(model.screen()).length, 1, is);
  }
});

// MARK: the other exits

test("Pair again says when it did not, on the screen it was pressed on alone", async () => {
  const model = rig({ is: "removed" });
  model.model.pairAgain();
  await model.answer("pairAgain", false);
  assert.equal(lines(model.screen()).at(-1), PAIR_AGAIN_FAILED);
  model.model.pairAgain();
  assert.ok(!lines(model.screen()).includes(PAIR_AGAIN_FAILED), "a new press takes it back");
  await model.reject("pairAgain");
  assert.equal(lines(model.screen()).at(-1), PAIR_AGAIN_FAILED);
  model.to({ is: "keys-missing" });
  assert.ok(!lines(model.screen()).includes(PAIR_AGAIN_FAILED));
  model.model.pairAgain();
  await model.answer("pairAgain", true);
  assert.ok(!lines(model.screen()).includes(PAIR_AGAIN_FAILED));
  // An erase that failed says its own sentence: the fault wins.
  model.model.pairAgain();
  model.to({ is: "fault", kind: "failed", advice: "Pardner could not erase the pairing: x." });
  await model.answer("pairAgain", false);
  assert.deepEqual(lines(model.screen()), ["Pardner could not erase the pairing: x."]);
});

test("Retry asks the link", async () => {
  const model = rig({ is: "fault", kind: "failed", advice: "x" });
  model.model.retry();
  assert.equal(model.calls("retry").length, 1);
  await model.reject("retry");
});
