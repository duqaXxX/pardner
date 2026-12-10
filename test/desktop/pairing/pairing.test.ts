/**
 * What the pairing model does between the link's phases (P9 design 4.2): which page of the first screen shows, what each act asks and
 * what its answer says, when a note or a line goes and when a secret is dropped. The cases of the Swift `PairingModelTests`, plus the
 * answers a page can get that Swift cannot: a link that is down, a call the router refuses, a value the contract would not take.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Phase } from "../../../desktop/host-interface.ts";
import { fitName } from "../../../desktop/pages/pairing/model/fields.ts";
import { buttons, field, lines, RELAY, type Rig, rig, words } from "./rig.ts";

const PAIR_AGAIN_FAILED = "Pardner could not pair this Mac again. Try again.";
const SHEET: Phase = { is: "sheet", context: "Person: 00" };
const WAITING: Phase = { is: "enrolling", asksSecret: false };
const ASKS: Phase = { is: "enrolling", asksSecret: true };
const JOINING: Phase = {
  is: "joining",
  pairingString: "0a".repeat(200),
  shortForm: "0000-1111-2222-3333",
  waiting: false,
  name: "Studio Mac",
};
const UNPAIRED: Phase = { is: "unpaired" };

const KEY = "04".padEnd(130, "b");
const SECRET = "cd".repeat(32);
const PERSON = "ef".repeat(32);

/** The first device's form, filled. */
function first(model: Rig = rig()): Rig {
  model.model.openFirst();
  model.model.edit("address", "relay.example:7443");
  model.model.edit("relayKey", KEY);
  model.model.edit("secret", SECRET);
  model.model.edit("name", "Alice");
  return model;
}

/** The join form, filled. */
function joinForm(model: Rig = rig()): Rig {
  model.model.openJoin();
  model.model.edit("joinAddress", "relay.example:7443");
  model.model.edit("joinKey", KEY);
  model.model.edit("person", PERSON);
  model.model.edit("joinName", "Studio Mac");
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

test("a setup that ends unpaired stays on its form, a declined sheet too", () => {
  for (const running of [{ is: "setting-up" }, SHEET] as Phase[]) {
    const model = first();
    model.to(running);
    model.to(UNPAIRED);
    assert.equal(model.screen().is, "first-device", running.is);
    assert.equal(value(model, "address"), "relay.example:7443");
  }
  const joined = joinForm();
  joined.to({ is: "setting-up" });
  joined.to(UNPAIRED);
  assert.equal(joined.screen().is, "join");
});

test("an unpaired phase said again keeps the form", () => {
  const model = first();
  model.to({ is: "unpaired", note: "stale-sheet" });
  assert.equal(model.screen().is, "first-device");
});

test("a setup the link dropped with its process lands on the first screen, which says why", () => {
  const model = first();
  model.to(SHEET);
  model.to({ is: "starting" });
  model.to({ is: "unpaired", note: "stale-sheet" });
  assert.equal(model.screen().is, "first");
  assert.match(lines(model.screen())[1] ?? "", /^The recovery key from the attempt that stopped/);
});

test("a link that starts again keeps the open form and what is typed in it", () => {
  const model = first();
  model.to({ is: "starting" });
  assert.equal(model.screen().is, "starting");
  model.to(UNPAIRED);
  assert.equal(model.screen().is, "first-device");
  assert.deepEqual(
    ["address", "relayKey", "secret", "name"].map((name) => value(model, name)),
    ["relay.example:7443", KEY, SECRET, "Alice"],
  );
});

test("Retry from a fault starts at the first page", () => {
  const model = first();
  model.to({ is: "fault", kind: "failed", advice: "x" });
  model.to({ is: "starting" });
  model.to(UNPAIRED);
  assert.equal(model.screen().is, "first");
});

test("Cancel from the wait reopens the form with that relay, after a refusal too", () => {
  for (const phase of [WAITING, ASKS]) {
    const model = rig(phase, { relay: RELAY });
    // The link erases its stored relay before the phase comes: the model keeps the last one said.
    model.to(UNPAIRED);
    assert.equal(model.screen().is, "first-device");
    assert.equal(value(model, "address"), RELAY.address);
    assert.equal(value(model, "relayKey"), RELAY.key);
  }
});

test("a join's Cancel, a Pair again and a wait with no relay land on the first screen", () => {
  for (const [phase, link] of [
    [JOINING, { relay: RELAY }],
    [{ is: "removed" }, { relay: RELAY }],
    [WAITING, {}],
  ] as const) {
    const model = rig(phase, link);
    model.to(UNPAIRED);
    assert.equal(model.screen().is, "first", phase.is);
  }
});

test("the store is followed from its creation, and let go", () => {
  const model = rig();
  assert.equal(model.listeners.size, 1);
  model.unfollow();
  assert.equal(model.listeners.size, 0);
});

// MARK: the names the forms open with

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

test("the first device's form opens with the user's full name, and keeps a typed one", async () => {
  const model = rig();
  assert.deepEqual(model.calls("appInfo"), [], "nothing is read before a form opens");
  model.model.openFirst();
  await model.answer("appInfo", { userName: "  Ada Lovelace ", computerName: "Mac A" });
  assert.equal(value(model, "name"), "Ada Lovelace");
  model.model.edit("name", "Ada");
  model.model.back();
  model.model.openFirst();
  assert.equal(value(model, "name"), "Ada");
  assert.equal(model.calls("appInfo").length, 1);
});

test("the join form opens with the computer's name, and keeps a typed one", async () => {
  const model = rig();
  model.model.openJoin();
  await model.answer("appInfo", { userName: "Ada", computerName: "  Mac A " });
  assert.equal(value(model, "joinName"), "Mac A");
  model.model.edit("joinName", "My Mac");
  model.model.back();
  model.model.openJoin();
  assert.equal(value(model, "joinName"), "My Mac");
  model.model.edit("joinName", "");
  model.model.back();
  model.model.openJoin();
  await model.answer("appInfo", { userName: "Ada", computerName: "   " });
  assert.equal(value(model, "joinName"), "", "the placeholder shows");
});

test("what was typed before the name arrived stays, and a name that cannot be read leaves the field", async () => {
  const model = rig();
  model.model.openFirst();
  model.model.edit("name", "Ada");
  await model.answer("appInfo", { userName: "Someone Else", computerName: "Mac" });
  assert.equal(value(model, "name"), "Ada");
  model.model.back();
  model.model.openJoin();
  await model.reject("appInfo");
  assert.equal(value(model, "joinName"), "");
});

// MARK: setting up

test("Set up sends the form, the name trimmed, and waits for the answer before another", () => {
  const model = first();
  model.model.edit("name", "  Alice  ");
  model.model.setUp();
  model.model.setUp();
  assert.deepEqual(model.calls("setUp"), [
    { address: "relay.example:7443", relayKey: KEY, secret: SECRET, name: "Alice" },
  ]);
  assert.equal(buttons(model.screen()).find((b) => b.act === "set-up")?.disabled, true);
  const nameless = first();
  nameless.model.edit("name", "   ");
  nameless.model.setUp();
  assert.deepEqual(nameless.calls("setUp"), [
    { address: "relay.example:7443", relayKey: KEY, secret: SECRET },
  ]);
});

test("a refusal of the address keeps the secret, and one of the secret drops it", async () => {
  const model = first();
  model.model.setUp();
  await model.answer("setUp", { refused: "address" });
  assert.equal(
    error(model, "address"),
    "Enter host:port, with a port from 1 to 65535. No scheme, no path.",
  );
  assert.equal(value(model, "secret"), SECRET);
  assert.equal(buttons(model.screen()).find((b) => b.act === "set-up")?.disabled, undefined);
  model.model.setUp();
  await model.answer("setUp", { refused: "enrolmentSecret" });
  assert.equal(error(model, "secret"), "The enrolment secret must be 64 hexadecimal characters.");
  assert.equal(value(model, "secret"), "");
});

test("each refused field has its line, and typing takes it back", async () => {
  const table = [
    [
      "relayKey",
      "relayKey",
      "The relay key must be 130 hexadecimal characters that make a P-256 public key.",
    ],
    ["name", "name", "Use up to 64 characters, with no hidden characters and no @."],
  ] as const;
  for (const [refused, name, sentence] of table) {
    const model = first();
    model.model.setUp();
    await model.answer("setUp", { refused });
    assert.equal(error(model, name), sentence);
    model.model.edit("address", "other:1");
    assert.equal(error(model, name), undefined);
  }
});

test("emptying the secret does not take back its refusal", async () => {
  const model = first();
  model.model.setUp();
  await model.answer("setUp", { refused: "enrolmentSecret" });
  model.model.edit("secret", "");
  assert.notEqual(error(model, "secret"), undefined);
  model.model.edit("secret", "a");
  assert.equal(error(model, "secret"), undefined);
});

test("the secret is dropped once the link has had it, and on Back", async () => {
  const model = first();
  model.model.setUp();
  model.to(SHEET);
  model.to(UNPAIRED);
  await model.answer("setUp", {});
  assert.equal(value(model, "secret"), "");
  assert.deepEqual(lines(model.screen()), [
    "Setup was stopped before it finished. Nothing was kept; start again.",
  ]);
  const failed = first();
  failed.model.setUp();
  await failed.answer("setUp", {
    failed: "Setup could not finish: the disk. Check the relay's values and try again.",
  });
  assert.equal(value(failed, "secret"), "");
  assert.deepEqual(lines(failed.screen()), [
    "Setup could not finish: the disk. Check the relay's values and try again.",
  ]);
  const left = first();
  left.model.back();
  left.model.openFirst();
  assert.equal(value(left, "secret"), "");
});

test("a setup that went on says nothing on its form", async () => {
  const model = first(rig({ is: "unpaired" }, { relay: RELAY }));
  model.model.setUp();
  model.to(SHEET);
  model.to(WAITING);
  await model.answer("setUp", {});
  model.to(UNPAIRED);
  assert.equal(model.screen().is, "first-device");
  assert.deepEqual(lines(model.screen()), []);
  assert.equal(value(model, "secret"), "");
});

test("a link that is down says that setup cannot start, and a refused call says it failed", async () => {
  const model = first();
  model.model.setUp();
  await model.answer("setUp", { refused: "notReady" });
  assert.deepEqual(lines(model.screen()), ["Setup cannot start now."]);
  assert.equal(value(model, "secret"), SECRET);
  model.model.setUp();
  await model.reject("setUp");
  assert.deepEqual(lines(model.screen()), ["Pardner could not do this. Try again."]);
  assert.equal(value(model, "secret"), "");
});

test("a link that ends under a setup had the secret: it is dropped", async () => {
  const model = first();
  model.model.setUp();
  model.to(SHEET);
  // The link's end is published before the request is answered for it.
  model.to({ is: "starting" });
  await model.answer("setUp", { refused: "notReady" });
  model.to({ is: "unpaired", note: "stale-sheet" });
  model.model.openFirst();
  assert.equal(value(model, "secret"), "");
});

test("the link's fault wins over the answer's line, in whichever order they come", async () => {
  const fault: Phase = {
    is: "fault",
    kind: "failed",
    advice: "Retry: the setup goes on where it stopped.",
  };
  const answer = { failed: "Setup could not finish: x. Check the values and try again." };
  for (const answerFirst of [false, true]) {
    const model = first();
    model.model.setUp();
    if (answerFirst) await model.answer("setUp", answer);
    model.to(fault);
    if (!answerFirst) await model.answer("setUp", answer);
    assert.deepEqual(lines(model.screen()), [fault.advice], `answer first: ${answerFirst}`);
    model.to({ is: "starting" });
    model.to(UNPAIRED);
    model.model.openFirst();
    assert.deepEqual(lines(model.screen()), [], `answer first: ${answerFirst}`);
  }
});

test("a value the contract would not take is refused here, as its field's, and nothing is sent", () => {
  const table = [
    ["address", "", "address"],
    ["address", "a".repeat(256), "address"],
    ["relayKey", "", "relayKey"],
    ["relayKey", "a".repeat(201), "relayKey"],
    ["secret", "", "secret"],
    ["secret", "a".repeat(257), "secret"],
    ["name", "\u{1F600}".repeat(65), "name"],
  ] as const;
  for (const [name, typed, refused] of table) {
    const model = first();
    model.model.edit(name, typed);
    model.model.setUp();
    assert.deepEqual(model.calls("setUp"), [], `${name} ${typed.length}`);
    assert.notEqual(error(model, refused), undefined, `${name} ${typed.length}`);
    assert.equal(value(model, "secret"), refused === "secret" ? "" : SECRET);
  }
  // At the limit it is the link's to judge.
  const model = first();
  model.model.edit("address", "a".repeat(255));
  model.model.edit("name", "\u{1F600}".repeat(64));
  model.model.setUp();
  assert.equal(model.calls("setUp").length, 1);
});

// MARK: joining

test("Join sends the four values as typed, once at a time", () => {
  const model = joinForm();
  model.model.join();
  model.model.join();
  assert.deepEqual(model.calls("join"), [
    { address: "relay.example:7443", relayKey: KEY, person: PERSON, name: "Studio Mac" },
  ]);
});

test("a join refused for a field names it and keeps the form", async () => {
  const model = joinForm();
  model.model.edit("person", "ab");
  model.model.join();
  await model.answer("join", { refused: "person" });
  assert.equal(error(model, "person"), "The person id is 64 hexadecimal characters.");
  assert.equal(value(model, "person"), "ab");
  model.model.join();
  await model.answer("join", { refused: "notReady" });
  assert.deepEqual(lines(model.screen()), ["Joining cannot start now."]);
  model.model.join();
  await model.answer("join", {
    failed: "Joining could not finish: x. Check the three values and try again.",
  });
  assert.deepEqual(lines(model.screen()), [
    "Joining could not finish: x. Check the three values and try again.",
  ]);
  model.model.edit("person", "abc");
  assert.deepEqual(lines(model.screen()), []);
});

test("a join that was stopped stays on its form and says so", async () => {
  const model = joinForm();
  model.model.join();
  model.to({ is: "setting-up" });
  model.to(UNPAIRED);
  await model.answer("join", {});
  assert.deepEqual(
    [model.screen().is, lines(model.screen())],
    ["join", ["Joining was stopped before it finished. Nothing was kept; start again."]],
  );
});

test("a join's name is 1 to 64 bytes, checked before it is sent", () => {
  const sentence = "A name is 1 to 64 bytes, with no hidden character and no space at either end.";
  for (const name of ["", "é".repeat(33), "a".repeat(65), "x".repeat(100_000)]) {
    const model = joinForm();
    model.model.edit("joinName", name);
    model.model.join();
    assert.deepEqual(model.calls("join"), [], `${name.length}`);
    assert.equal(error(model, "joinName"), sentence);
  }
  const model = joinForm();
  model.model.edit("joinName", "é".repeat(32));
  model.model.join();
  assert.equal(model.calls("join").length, 1);
  const empty = joinForm();
  empty.model.edit("person", "");
  empty.model.join();
  assert.deepEqual(empty.calls("join"), []);
  assert.notEqual(error(empty, "person"), undefined);
});

// MARK: the retyped secret

test("the retyped secret is sent once at a time and dropped once taken", async () => {
  const model = rig(ASKS);
  model.model.edit("retyped", SECRET);
  model.model.retype();
  model.model.retype();
  assert.deepEqual(model.calls("retypeSecret"), [{ text: SECRET }]);
  assert.equal(buttons(model.screen()).find((b) => b.act === "retype")?.disabled, true);
  await model.answer("retypeSecret", { retyped: true });
  assert.equal(value(model, "retyped"), "");
});

test("what a retype says: not taken, not waited for, not a secret, not checked", async () => {
  const model = rig(ASKS);
  model.model.edit("retyped", "ab");
  const table = [
    [{ retyped: false }, "The connection could not take it just now. Try again."],
    [{ refused: "notReady" }, "Pardner is not waiting for the secret now."],
    [{ refused: "enrolmentSecret" }, "The enrolment secret is 64 hexadecimal characters."],
    [
      { failed: "The secret could not be checked: x. Try again." },
      "The secret could not be checked: x. Try again.",
    ],
    [undefined, "Pardner could not do this. Try again."],
  ] as const;
  for (const [answer, sentence] of table) {
    model.model.retype();
    if (answer) await model.answer("retypeSecret", answer);
    else await model.reject("retypeSecret");
    assert.equal(error(model, "retyped"), sentence);
    assert.equal(value(model, "retyped"), "ab");
  }
  model.model.edit("retyped", "");
  assert.notEqual(error(model, "retyped"), undefined);
  model.model.edit("retyped", "abc");
  assert.equal(error(model, "retyped"), undefined);
});

test("a retyped value the contract would not take is refused here", () => {
  for (const typed of ["", "a".repeat(257)]) {
    const model = rig(ASKS);
    model.model.edit("retyped", typed);
    model.model.retype();
    assert.deepEqual(model.calls("retypeSecret"), []);
    assert.equal(error(model, "retyped"), "The enrolment secret is 64 hexadecimal characters.");
  }
});

test("the retyped secret is dropped when the screen leaves the wait", async () => {
  const model = rig(ASKS);
  model.model.edit("retyped", "ab");
  model.to(WAITING);
  model.to(ASKS);
  assert.equal(value(model, "retyped"), "ab", "still enrolling");
  model.model.retype();
  model.to(UNPAIRED);
  await model.answer("retypeSecret", { refused: "notReady" });
  model.to(ASKS);
  assert.equal(value(model, "retyped"), "");
  assert.equal(error(model, "retyped"), undefined);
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
  assert.deepEqual(words(model.screen()), ["Send the secret", "Cancel"]);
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

test("Retry asks the link, and Copy writes the pairing string", async () => {
  const model = rig({ is: "fault", kind: "failed", advice: "x" });
  model.model.retry();
  assert.equal(model.calls("retry").length, 1);
  await model.reject("retry");
  model.to(JOINING);
  model.model.copy();
  assert.deepEqual(model.calls("writeClipboard"), [{ text: "0a".repeat(200) }]);
  await model.reject("writeClipboard");
  model.to(UNPAIRED);
  model.model.copy();
  assert.equal(model.calls("writeClipboard").length, 1);
});
