/**
 * What each phase draws (P9 design 4.2): the screen, its words and the actions the link allows in it: the screens
 * and their words.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Phase } from "../../../app/host-interface.ts";
import { buttons, field, lines, RELAY, rig, words } from "./rig.ts";

const SHEET: Phase = { is: "sheet", context: "Person: 00" };
const ENTERING: Extract<Phase, { is: "entering" }> = {
  is: "entering",
  address: "mac-mini.local:4433",
  name: "MacBook",
  asking: false,
  reading: false,
  closed: false,
  unanswered: false,
};
const CODE = "7K2M-QX4T-9RWDE";
const fault = (kind: Extract<Phase, { is: "fault" }>["kind"], advice = "The advice."): Phase => ({
  is: "fault",
  kind,
  advice,
});
const RECOVER = "Recover with your recovery key";

test("each phase draws its screen with the actions the link allows", () => {
  const table: [Phase, string, string, string[]][] = [
    [{ is: "starting" }, "starting", "Pardner", []],
    [{ is: "unpaired" }, "first", "Welcome to Pardner", ["Continue", RECOVER]],
    [{ is: "unpaired", note: "stale-sheet" }, "first", "Welcome to Pardner", ["Continue", RECOVER]],
    [{ is: "setting-up" }, "setting-up", "Setting up", ["Cancel"]],
    [SHEET, "setting-up", "Setting up", ["Cancel"]],
    [{ is: "sheet", context: "x", recovering: true }, "recovery-starting", "Recovery", []],
    [
      { is: "recovering", step: { is: "reading" } },
      "recovery-reading",
      "Reading your devices",
      ["Cancel"],
    ],
    [{ is: "enrolling", asksSecret: false }, "enrolling", "Waiting for your relay", ["Cancel"]],
    [
      { is: "enrolling", asksSecret: true },
      "enrolling",
      "Paste your relay's text again",
      ["Continue", "Cancel"],
    ],
    [
      { is: "removed" },
      "removed",
      "This Mac was removed from your devices",
      ["Pair again", RECOVER],
    ],
    [
      { is: "keys-missing" },
      "keys-missing",
      "This Mac's keys are missing",
      ["Pair again", RECOVER],
    ],
    [{ is: "put-back", advice: "a" }, "put-back", "Your relay was put back", ["Pair again"]],
    [
      { is: "link-faulted", advice: "a" },
      "link-faulted",
      "The relay connection faulted",
      ["Pair again"],
    ],
    [
      fault("malformed-store"),
      "malformed-store",
      "The pairing file cannot be read",
      ["Pair again"],
    ],
    [fault("newer-store"), "newer-store", "Update Pardner", []],
    [
      fault("keys-without-store"),
      "needs-new-pairing",
      "This Mac needs a new pairing",
      ["Pair again"],
    ],
    [fault("failed"), "failed", "Something went wrong", ["Retry"]],
  ];
  for (const [phase, is, title, acts] of table) {
    const screen = rig(phase).screen();
    assert.deepEqual([screen.is, screen.title], [is, title], phase.is);
    assert.deepEqual(words(screen), acts, `${phase.is} ${is}`);
  }
});

test("the mark and the name head every screen but the forms", async () => {
  const model = rig();
  assert.equal(model.screen().mark, true);
  model.model.enter();
  await model.answer("enterText", { asksName: true });
  assert.deepEqual([model.screen().is, model.screen().mark], ["name", false]);
  for (const phase of [SHEET, ENTERING, { is: "removed" }, fault("failed")] as Phase[])
    assert.equal(rig(phase).screen().mark, true, phase.is);
});

test("the first screen is one field for the text, and says why a stopped attempt left nothing", () => {
  const intro =
    "Paste the text from Add a device on your other device, or the one your new relay printed.";
  const said = (note?: "stale-sheet" | "stale-recovery-key") =>
    lines(rig({ is: "unpaired", ...(note && { note }) }).screen());
  assert.deepEqual(said(), [intro]);
  assert.deepEqual(said("stale-sheet"), [
    intro,
    "The recovery key from the attempt that stopped opens nothing: its secret lived in memory only. Setting up again makes a new key.",
  ]);
  assert.deepEqual(said("stale-recovery-key"), [
    intro,
    "The new recovery key from the recovery that stopped opens nothing. Start again and type the recovery key you used.",
  ]);
  const screen = rig().screen();
  const { title, label, placeholder, error } = field(screen, "entry");
  assert.deepEqual(
    { title, label, placeholder, error },
    { title: undefined, label: "Paste the text", placeholder: "Paste the text", error: undefined },
  );
  assert.deepEqual(buttons(screen)[0], {
    act: "enter",
    text: "Continue",
    prominent: true,
    submit: true,
  });
});

test("an iPhone's first screen scans where it can, offers no recovery, and names itself", async () => {
  const model = rig({ is: "unpaired" }, {}, "iPhone");
  assert.deepEqual(words(model.screen()), ["Continue"]);
  await model.answer("appInfo", { userName: "", scans: true });
  assert.deepEqual(words(model.screen()), ["Scan QR code", "Continue"]);
  assert.deepEqual(lines(model.screen()), [
    "Scan the QR code of Add a device on your other device, or paste its text.",
  ]);
  model.model.edit("entry", "x");
  model.model.enter();
  await model.answer("enterText", { refused: "first-device" });
  assert.equal(
    field(model.screen(), "entry").error,
    "This is the text of a new relay. Start on a Mac and paste it there.",
  );
});

// MARK: entering

const entering = (change: Partial<typeof ENTERING> = {}) =>
  rig({ ...ENTERING, ...change }).screen();
const said = (screen: ReturnType<typeof entering>) => [screen.title, lines(screen), words(screen)];

test("the new device's screens: the code, the question, the closed text and the silent relay", () => {
  const code = entering({ code: CODE });
  assert.deepEqual(said(code), [
    "Type this code on your other device",
    [CODE, "Your other device asks for it to add this Mac."],
    ["Cancel"],
  ]);
  assert.equal(code.blocks.find((b) => b.is === "text")?.tone, "code");
  assert.deepEqual(said(entering({ code: CODE, closed: true })), [
    "Type this code on your other device",
    [
      CODE,
      "Your other device asks for it to add this Mac.",
      "If your other device no longer asks for this code, start again.",
    ],
    ["Cancel", "Start again"],
  ]);
  const question = entering({ code: CODE, asking: true, closed: true });
  assert.deepEqual(said(question), [
    "Does your other device say “MacBook” is added?",
    ["Look at it before you answer. If it says nothing, someone may have changed the text."],
    ["No", "Yes"],
  ]);
  assert.equal(
    buttons(question).find((b) => b.submit),
    undefined,
    "Return answers nothing",
  );
  assert.deepEqual(said(entering({ closed: true })), [
    "This text is closed or was already used",
    ["Make a new one on your other device."],
    ["Start again"],
  ]);
  assert.deepEqual(said(entering({ unanswered: true })), [
    "Your relay does not answer",
    [
      "Pardner is trying mac-mini.local:4433. Check that the relay is running and that this Mac can reach it.",
    ],
    ["Cancel"],
  ]);
  assert.deepEqual(said(entering()), ["Joining", ["Connecting to your relay…"], ["Cancel"]]);
  assert.equal(
    entering({ code: CODE, unanswered: true }).title,
    "Type this code on your other device",
  );
});

test("messages rules 5 and 6: a first screen whose link asks a newer Pardner says so, and keeps its Cancel", () => {
  const asks = (update: "required" | "to-go-on") =>
    ({ reachable: true, light: "unreached", relay: { ...RELAY, update } }) as const;
  assert.deepEqual(said(rig({ ...ENTERING, reading: true }, asks("required")).screen()), [
    "Joining",
    ["Update Pardner."],
    ["Cancel"],
  ]);
  assert.deepEqual(said(rig({ ...ENTERING, reading: true }, asks("to-go-on")).screen()), [
    "Joining",
    ["Update Pardner to go on."],
    ["Cancel"],
  ]);
  assert.deepEqual(lines(rig({ is: "enrolling", asksSecret: false }, asks("required")).screen()), [
    "Update Pardner.",
  ]);
});

test("`reading` comes before `closed` and the question, which is asked again when it ends", () => {
  const model = rig({ ...ENTERING, code: CODE, asking: true, closed: true, reading: true });
  assert.deepEqual(said(model.screen()), ["Joining", ["Reading your devices…"], ["Cancel"]]);
  model.to({ ...ENTERING, code: CODE, asking: true, reading: true, unanswered: true });
  assert.equal(model.screen().title, "Your relay does not answer");
  model.to({ ...ENTERING, code: CODE, asking: true });
  assert.equal(model.screen().title, "Does your other device say “MacBook” is added?");
});

test("a read of the list that did not hold this device is said, with what reads it again", () => {
  const line = (device: string, next = "Pardner is still trying.") =>
    `Your relay's list of devices cannot be read, or does not hold this ${device}. ${next}`;
  const told = (over: object, device?: "iPhone") =>
    said(rig({ ...ENTERING, ...over }, {}, device).screen()).flat();
  const again = line("Mac", "Answer Yes to read it again.");
  assert.ok(told({ asking: true, unlisted: true }).includes(again), "Yes alone reads again");
  for (const over of [{ code: CODE }, {}]) {
    assert.ok(told({ ...over, unlisted: true }).includes(line("Mac")), JSON.stringify(over));
    assert.ok(!told(over).includes(line("Mac")));
  }
  assert.ok(
    !told({ closed: true, unlisted: true }).includes(line("Mac")),
    "it says to start again",
  );
  const reading = rig({ ...ENTERING, asking: true, reading: true, unlisted: true }).screen();
  assert.deepEqual(said(reading), ["Joining", ["Reading your devices…"], ["Cancel"]]);
  assert.ok(told({ code: CODE, unlisted: true }, "iPhone").includes(line("iPhone")));
});

test("a dead end says the page's words or the link's advice", () => {
  assert.deepEqual(lines(rig({ is: "removed" }).screen()), [
    "Another device of yours removed this Mac. Pardner erases the copy of the conversation it kept here. Pair again erases this Mac's device keys and starts from the first screen.",
  ]);
  assert.deepEqual(lines(rig({ is: "keys-missing" }).screen()), [
    "Pardner remembers a pairing, but the device keys that belong to it are gone, as after a restore from a backup. Pair again makes this Mac a new device; remove the old entry from another device of yours.",
  ]);
  for (const phase of [
    { is: "put-back", advice: "put back" },
    { is: "link-faulted", advice: "faulted" },
    fault("newer-store", "newer"),
    fault("failed", "failed"),
  ] as Phase[])
    assert.deepEqual(lines(rig(phase).screen()), [(phase as { advice: string }).advice]);
});

test("a fault that Retry alone would not end offers Pair again beside it", () => {
  assert.deepEqual(words(rig(fault("failed", "x")).screen()), ["Retry"]);
  const stuck = { ...fault("failed", "x"), pairAgain: true } as Phase;
  assert.deepEqual(words(rig(stuck).screen()), ["Retry", "Pair again"]);
});

const unreached = { reachable: false, light: "unreached", relay: RELAY } as const;
const WAIT =
  "Connecting to your relay. This Mac sends your first entry on every connection until the relay places it.";
const waiting: Phase = { is: "enrolling", asksSecret: false };

test("the wait names the address while no dial reached the relay", () => {
  assert.deepEqual(lines(rig(waiting, unreached).screen()), [
    "Nothing answers at relay.example:8443. Check the address and that the relay is running, then Cancel to paste the text again.",
  ]);
  assert.deepEqual(lines(rig(waiting, { ...unreached, light: "other-key" }).screen()), [
    "The relay at relay.example:8443 answered with another key. Cancel to paste the text your relay printed again.",
  ]);
  // The link writes an IPv6 host in brackets, as the form takes it.
  const six = { ...unreached, relay: { ...RELAY, address: "[::1]:8443" } };
  assert.match(lines(rig(waiting, six).screen())[0] ?? "", /^Nothing answers at \[::1\]:8443\. /);
});

test("the wait has its usual words once a dial reached the relay, or with no relay known", () => {
  assert.deepEqual(
    lines(rig(waiting, { ...unreached, reachable: true, light: "other-key" }).screen()),
    [WAIT],
  );
  assert.deepEqual(lines(rig(waiting, { reachable: false, light: "unreached" }).screen()), [WAIT]);
  // A refusal owns the screen.
  assert.deepEqual(lines(rig({ is: "enrolling", asksSecret: true }, unreached).screen()), [
    "The relay did not take your first entry. Paste the text pardner relay init printed; your keys and recovery key stay as they are. A relay that already has its first person takes no other.",
  ]);
});
