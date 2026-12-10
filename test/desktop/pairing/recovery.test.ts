/**
 * A recovery with the recovery key apart from its drawing (P9 design 4.3): the form and the block pasted into it, the screen of each
 * step with its words, the answers, the earlier keys given up and the key typed. The cases of the Swift `RecoveryModelTests`; its
 * words are Swift's. Synthetic content.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Phase, RecoveryStep } from "../../../desktop/host-interface.ts";
import { FAILED } from "../../../desktop/pages/form/sentences.ts";
import { conversations } from "../../../desktop/pages/pairing/model/recovery.ts";
import { createEntry, type EntryHost } from "../../../desktop/pages/pairing/secret/entry-model.ts";
import { formatRecoveryKey, RECOVERY_SYMBOLS } from "../../../desktop/recovery-text.ts";
import { buttons, field, lines, type Rig, rig, words } from "./rig.ts";

const PERSON = "ab".repeat(32);
const ADDRESS = "relay.example.net:7443";
const KEY = `04${"cd".repeat(64)}`;
const COPIED = `Person: ${PERSON}\nRelay: ${ADDRESS}\nRelay key: ${KEY}\n`;
const UNPAIRED: Phase = { is: "unpaired" };
const KEEP = "Keep every recovery key you have until Pardner says the recovery is done";
const STOPPED = "The recovery was stopped before it finished. Nothing was kept; start again.";
const NOT_PASTED =
  "That text does not hold the three values. Paste the person id, the relay address and the relay key, or type them.";
const ERASES =
  "Continue erases this Mac's old device keys and pairing, then asks for your recovery key.";

const at = (step: RecoveryStep): Phase => ({ is: "recovering", step });
const opening = (
  waiting: Extract<RecoveryStep, { is: "opening" }>["waiting"],
  more: Partial<Extract<RecoveryStep, { is: "opening" }>> = {},
): RecoveryStep => ({ is: "opening", unsealed: 0, refusedKey: false, waiting, ...more });
const EARLIER = "02".repeat(32);
const CURRENT = "03".repeat(32);
const missing = (key: string, isCurrent = false) => ({ key, isCurrent, epochs: [] });

/** The recovery's form, filled and open over `phase`. */
function formed(phase: Phase = UNPAIRED): Rig {
  const model = rig(phase);
  model.model.openRecover();
  model.model.edit("recoverPerson", PERSON);
  model.model.edit("recoverAddress", ADDRESS);
  model.model.edit("recoverKey", KEY);
  return model;
}

/** The form's request sent, and the link's recovery under way. */
function started(phase: Phase = UNPAIRED): Rig {
  const model = formed(phase);
  model.model.recover();
  model.to(at({ is: "starting" }));
  return model;
}

const values = (model: Rig) =>
  ["recoverPerson", "recoverAddress", "recoverKey"].map(
    (name) => field(model.screen(), name).value,
  );

// MARK: the form

test("the form is the first screen's fourth page, with Swift's words and no Paste button", () => {
  const model = rig();
  model.model.openRecover();
  const screen = model.screen();
  assert.deepEqual(
    [screen.is, screen.title, screen.mark],
    ["recover", "Recover with your recovery key", false],
  );
  assert.deepEqual(lines(screen), [
    "Paste what Copy gave when you wrote your recovery key down, or type the three values.",
  ]);
  assert.deepEqual(
    ["recoverPerson", "recoverAddress", "recoverKey"].map((name) => {
      const { label, hint, placeholder } = field(screen, name);
      return [label, hint, placeholder];
    }),
    [
      ["Person id", "64 hexadecimal characters.", undefined],
      ["Relay address", "As host:port.", "relay.example.net:7443"],
      ["Relay public key", "130 hexadecimal characters.", "04…"],
    ],
  );
  assert.deepEqual(words(screen), ["Back", "Continue"]);
  assert.deepEqual(
    buttons(screen).map((button) => [button.label, button.submit]),
    [
      [undefined, undefined],
      ["Continue with these values", true],
    ],
  );
  model.model.back();
  assert.equal(model.screen().is, "first");
});

test("a form from a dead end says Continue erases the old keys, and Back returns to the notice", () => {
  for (const [phase, notice] of [
    [{ is: "removed" }, "removed"],
    [{ is: "keys-missing" }, "keys-missing"],
  ] as const) {
    const model = rig(phase);
    model.model.openRecover();
    assert.equal(model.screen().is, "recover");
    assert.equal(lines(model.screen())[1], ERASES);
    model.model.back();
    assert.equal(model.screen().is, notice);
  }
});

test("the public part as Copy gave it, pasted, fills the three fields", () => {
  const model = rig();
  model.model.openRecover();
  assert.equal(model.model.paste(COPIED), true, "the field is not to take it too");
  assert.deepEqual(values(model), [PERSON, ADDRESS, KEY]);
  assert.equal(model.model.paste("hello\nthere"), true);
  assert.equal(lines(model.screen()).at(-1), NOT_PASTED);
  assert.deepEqual(values(model), [PERSON, ADDRESS, KEY], "what does not read changes nothing");
});

test("a paste reads any case and line break, with other lines around, and keeps an IPv6 address's brackets", () => {
  const model = rig();
  model.model.openRecover();
  model.model.paste(
    `\r\nFor your records\r\n PERSON : ${PERSON} \r\nrelay: [fd00::1]:7443\r\nRelay Key:${KEY}\r\n`,
  );
  assert.deepEqual(values(model), [PERSON, "[fd00::1]:7443", KEY]);
});

test("a paste of one value is the field's own, a trailing line break too", () => {
  const model = rig();
  model.model.openRecover();
  for (const text of [PERSON, `${PERSON}\n`, `Person: ${PERSON}`, "", "relay: a:1"])
    assert.equal(model.model.paste(text), false, JSON.stringify(text));
  assert.deepEqual(lines(model.screen()).length, 1, "and says nothing");
});

test("a block that lacks one of the three lines fills nothing", () => {
  const model = rig();
  model.model.openRecover();
  model.model.paste(`Person: ${PERSON}\nRelay: ${ADDRESS}`);
  assert.deepEqual(values(model), ["", "", ""]);
  assert.equal(lines(model.screen()).at(-1), NOT_PASTED);
});

test("a successful paste takes back an earlier field's error", async () => {
  const model = formed();
  model.model.recover();
  await model.answer("recover", { refused: "address" });
  assert.ok(field(model.screen(), "recoverAddress").error);
  model.model.paste(COPIED);
  assert.equal(field(model.screen(), "recoverAddress").error, undefined);
});

test("Continue sends the three values once, and a refused one is named in its field", async () => {
  const model = formed();
  model.model.recover();
  model.model.recover();
  assert.deepEqual(model.calls("recover"), [{ person: PERSON, address: ADDRESS, relayKey: KEY }]);
  assert.equal(buttons(model.screen()).at(-1)?.disabled, true, "off while working");
  await model.answer("recover", { refused: "person" });
  assert.equal(
    field(model.screen(), "recoverPerson").error,
    "The person id is 64 hexadecimal characters.",
  );
  for (const [refused, name, said] of [
    [
      "address",
      "recoverAddress",
      "Enter host:port, with a port from 1 to 65535. No scheme, no path.",
    ],
    [
      "relayKey",
      "recoverKey",
      "The relay key must be 130 hexadecimal characters that make a P-256 public key.",
    ],
  ] as const) {
    model.model.recover();
    await model.answer("recover", { refused });
    assert.equal(field(model.screen(), name).error, said);
  }
});

test("a value the contract would not take is named without asking", () => {
  for (const [name, value] of [
    ["recoverAddress", ""],
    ["recoverKey", "0".repeat(201)],
    ["recoverPerson", "0".repeat(257)],
  ] as const) {
    const model = formed();
    model.model.edit(name, value);
    model.model.recover();
    assert.deepEqual(model.calls("recover"), [], name);
    assert.ok(field(model.screen(), name).error, name);
  }
});

test("a recovery that cannot start says so on the form", async () => {
  const model = formed();
  model.model.recover();
  await model.answer("recover", { refused: "notReady" });
  assert.equal(lines(model.screen()).at(-1), "The recovery cannot start now.");
  model.model.recover();
  await model.reject("recover");
  assert.equal(lines(model.screen()).at(-1), FAILED);
});

test("a recovery stopped before it finished says so, as a setup and a join do", async () => {
  const model = started();
  model.to(UNPAIRED);
  await model.answer("recover", {});
  assert.equal(model.screen().is, "recover");
  assert.equal(lines(model.screen()).at(-1), STOPPED);
  assert.deepEqual(values(model), [PERSON, ADDRESS, KEY], "the form is still filled");
});

test("a request that answers while the recovery runs says nothing, then or later", async () => {
  const model = started();
  model.to(at({ is: "reading" }));
  await model.answer("recover", {});
  model.to(UNPAIRED);
  assert.equal(model.screen().is, "recover");
  assert.equal(lines(model.screen()).length, 1);
});

test("a recovery that failed says the link's sentence on the form, over a dead end too", async () => {
  for (const phase of [UNPAIRED, { is: "removed" } as const]) {
    const model = started(phase);
    model.to(phase);
    await model.answer("recover", { failed: "The recovery could not start: x. Check." });
    assert.equal(lines(model.screen()).at(-1), "The recovery could not start: x. Check.");
  }
});

test("a fault's screen wins over the request's line, and no line comes back after it", async () => {
  const model = started();
  model.to({ is: "fault", kind: "failed", advice: "The fault's sentence." });
  await model.answer("recover", { failed: "The recovery could not start: x. Check." });
  assert.deepEqual(lines(model.screen()), ["The fault's sentence."]);
  model.to(UNPAIRED);
  model.model.openRecover();
  assert.equal(lines(model.screen()).length, 1, "the form's hint alone");
});

test("the form and what was typed in it do not outlive the recovery", () => {
  const model = started();
  model.to(at({ is: "done", destroyable: [] }));
  model.to({ is: "paired" });
  model.to({ is: "removed" });
  assert.equal(model.screen().is, "removed");
  model.model.openRecover();
  assert.deepEqual(values(model), ["", "", ""]);
});

// MARK: the steps

test("each step of a recovery draws its screen, and the new key's sheet the preparing one", () => {
  const steps: [Phase, string, string, string[], string[]][] = [
    [
      at({ is: "starting" }),
      "recovery-starting",
      "Recovery",
      ["Pardner is preparing the recovery."],
      [],
    ],
    [
      { is: "sheet", context: "x", recovering: true },
      "recovery-starting",
      "Recovery",
      ["Pardner is preparing the recovery."],
      [],
    ],
    [
      at({ is: "type-key" }),
      "recovery-type-key",
      "Type your recovery key",
      ["Type the characters you wrote down. Case and dashes do not matter."],
      [],
    ],
    [
      at({ is: "reading" }),
      "recovery-reading",
      "Reading your devices",
      ["Pardner is checking your recovery key with your relay."],
      ["Cancel"],
    ],
    [
      at({ is: "sending" }),
      "recovery-sending",
      "Recovering your devices",
      [
        "Pardner is sending your recovery to the relay. This Mac becomes one of your devices when the relay places it.",
        KEEP,
      ],
      [],
    ],
    [
      at({ is: "placed" }),
      "recovery-placed",
      "Opening your history",
      ["This Mac is one of your devices again. Pardner is opening your history.", KEEP],
      [],
    ],
  ];
  for (const [phase, is, title, said, pressed] of steps) {
    const screen = rig(phase).screen();
    assert.deepEqual(
      [screen.is, screen.title, screen.mark, lines(screen), words(screen)],
      [is, title, true, said, pressed],
      is,
    );
  }
});

test("Cancel of a recovery asks the link", () => {
  const model = rig(at({ is: "reading" }));
  assert.equal(buttons(model.screen())[0]?.label, "Cancel the recovery");
  model.model.cancel();
  assert.deepEqual(model.calls("cancel"), [{ confirmedUnreachable: false }]);
});

const choices = (model: Rig) =>
  model
    .screen()
    .blocks.flatMap((block) =>
      block.is === "buttons" && block.line !== undefined
        ? [[block.buttons[0]?.text, block.line, block.buttons[0]?.prominent === true]]
        : [],
    );

const DEVICES = "Your other devices stay as they are. You can remove any of them later in Devices.";

test("the devices question says which of this Mac's earlier keys stay active", () => {
  const asked = (earlier: Extract<RecoveryStep, { is: "ask-devices" }>["earlier"]) =>
    rig(at({ is: "ask-devices", others: 1, earlier }));
  const model = asked({ is: "not-active" });
  assert.equal(model.screen().title, "Could someone else have one of your devices?");
  assert.deepEqual(choices(model), [
    ["No", DEVICES, true],
    [
      "Yes",
      "Only this device stays. Every other device is removed; pair again each one you still have.",
      false,
    ],
  ]);
  assert.deepEqual(words(model.screen()), ["No", "Yes", "Cancel"]);
  assert.equal(
    choices(asked({ is: "unnamed" }))[0]?.[1],
    `${DEVICES} Your earlier keys on this Mac may still be active; remove them in Devices if so.`,
  );
  assert.equal(
    choices(asked({ is: "named", shortForm: "5e5e 5e5e" }))[0]?.[1],
    `${DEVICES} Your earlier keys on this Mac (5e5e 5e5e) stay active until you remove them in Devices.`,
  );
  model.model.answerDevices(false);
  model.model.answerDevices(true);
  assert.deepEqual(model.calls("answerDevices"), [{ someoneElse: false }, { someoneElse: true }]);
});

test("the new key question has a line for each answer, and asks the one pressed", () => {
  const model = rig(at({ is: "ask-new-key" }));
  assert.equal(model.screen().title, "Make a new recovery key?");
  assert.deepEqual(lines(model.screen()), [
    "You just typed your recovery key on this device. With a new one, the key you typed opens nothing new after the recovery is done.",
  ]);
  assert.deepEqual(choices(model), [
    [
      "Make a new recovery key",
      "A new recovery key is shown for you to write down and type back before anything is sent.",
      true,
    ],
    [
      "Keep my recovery key",
      "Nothing new is made. The key you typed stays your current recovery key.",
      false,
    ],
  ]);
  model.model.answerNewKey(true);
  model.model.answerNewKey(false);
  assert.deepEqual(model.calls("answerNewKey"), [{ make: true }, { make: false }]);
});

test("a second answer of the question shows nothing, and a line does not outlive its step", async () => {
  const model = rig(at({ is: "ask-new-key" }));
  model.model.answerNewKey(true);
  await model.answer("answerNewKey", { refused: "notReady" });
  assert.equal(lines(model.screen()).length, 1);
  model.model.answerNewKey(true);
  await model.reject("answerNewKey");
  assert.equal(lines(model.screen()).at(-1), FAILED);
  model.to(at({ is: "sending" }));
  assert.ok(!lines(model.screen()).includes(FAILED));
});

test("a recovery that could not go on says so on the form it returns to, never on a fault", async () => {
  const said = "The recovery could not go on: x. Start the recovery again.";
  const model = started();
  model.to(at({ is: "ask-new-key" }));
  model.model.answerNewKey(false);
  model.to(at({ is: "starting" }));
  model.to(UNPAIRED);
  await model.answer("answerNewKey", { failed: said });
  assert.equal(model.screen().is, "recover");
  assert.equal(lines(model.screen()).at(-1), said);

  const faulted = started();
  faulted.to(at({ is: "ask-new-key" }));
  faulted.model.answerNewKey(false);
  faulted.to({ is: "fault", kind: "failed", advice: "The fault's sentence." });
  await faulted.answer("answerNewKey", { failed: said });
  assert.deepEqual(lines(faulted.screen()), ["The fault's sentence."]);
  faulted.to(UNPAIRED);
  faulted.model.openRecover();
  assert.equal(lines(faulted.screen()).length, 1);
});

test("a key asked for after the past began to open is an earlier one", () => {
  const title = (model: Rig) => model.screen().title;
  const model = rig(at({ is: "starting" }));
  model.to(at({ is: "type-key" }));
  assert.equal(title(model), "Type your recovery key");
  model.to(at(opening([missing(EARLIER)])));
  model.to(at({ is: "type-key" }));
  assert.equal(title(model), "Type an earlier recovery key");
  model.to(at({ is: "placed" }));
  model.to(at({ is: "type-key" }));
  assert.equal(title(model), "Type an earlier recovery key", "still opening");
  model.to(at(opening([missing(CURRENT, true)])));
  model.to(at({ is: "type-key" }));
  assert.equal(title(model), "Type your recovery key", "the current key is asked for");
  model.to(at(opening([missing(EARLIER)])));
  model.to(UNPAIRED);
  model.to(at({ is: "type-key" }));
  assert.equal(title(model), "Type your recovery key");
});

// MARK: opening the past

/** The cards of the opening step, each as its lines and its buttons. */
const cards = (model: Rig) =>
  model.screen().blocks.flatMap((block) => {
    if (block.is !== "card") return [];
    const inner = { ...model.screen(), blocks: block.blocks };
    return [[lines(inner), words(inner)]];
  });

test("the opening step says what waits and offers each key, never giving up the current one", () => {
  const model = rig(at(opening([], { unsealed: 1 })));
  assert.equal(model.screen().title, "Opening your history");
  assert.deepEqual(lines(model.screen()), [
    "Pardner is sealing your history to your recovery key.",
    KEEP,
  ]);
  model.to(at(opening([missing(EARLIER), missing(CURRENT, true)], { refusedKey: true })));
  const said = lines(model.screen()).filter((line) => !line.includes("0303"));
  assert.deepEqual(said.slice(0, 2), [
    "That is not one of your recovery keys, or you typed it already.",
    "Part of your history is sealed to an earlier recovery key. Type it to open that history.",
  ]);
  assert.deepEqual(cards(model), [
    [
      [
        "Part of your history is sealed to the earlier recovery key 02020202. Type it to open that history.",
      ],
      ["Type the key", "I no longer have this key"],
    ],
    [
      ["Type your current recovery key, 03030303, to open the rest of your history."],
      ["Type the key"],
    ],
  ]);
  assert.deepEqual(
    buttons(model.screen()).map((button) => button.label),
    [
      "Type the recovery key 02020202",
      "I no longer have the recovery key 02020202",
      "Type the recovery key 03030303",
    ],
  );
  model.to(at(opening([missing(CURRENT, true)])));
  assert.ok(!lines(model.screen()).some((line) => line.startsWith("Part of your history")));
  model.model.earlierKey();
  assert.equal(model.calls("earlierKey").length, 1);
});

test("giving up asks for a confirmation, names what stays unreadable and never takes the current key", () => {
  const model = rig(at(opening([missing(EARLIER), missing(CURRENT, true)])));
  model.model.askToGiveUp(CURRENT);
  assert.deepEqual(words(model.screen()), [
    "Type the key",
    "I no longer have this key",
    "Type the key",
  ]);
  model.model.giveUp();
  assert.deepEqual(model.calls("giveUp"), [], "nothing was confirmed");
  model.model.askToGiveUp(EARLIER);
  assert.ok(
    lines(model.screen()).includes(
      "No conversation stays unreadable on this device. This may be a recovery key Pardner told you could be destroyed.",
    ),
  );
  model.model.giveUp();
  model.model.giveUp();
  assert.deepEqual(model.calls("giveUp"), [{ key: EARLIER }]);
});

test("the confirmation names the conversations, and its Type the key closes it and opens the field", () => {
  const epochs = ["0a", "0b"].map((byte) => ({
    channel: byte.repeat(32),
    epoch: byte.repeat(32),
    place: 0,
    space: false,
    unopened: { count: 0 },
  }));
  const model = rig(at(opening([{ key: EARLIER, isCurrent: false, epochs }])));
  assert.equal(cards(model)[0]?.[0]?.[1], "#0a0a0a0a, no messages\n#0b0b0b0b, no messages");
  model.model.askToGiveUp(EARLIER);
  assert.ok(
    lines(model.screen()).includes(
      "These conversations stay unreadable on this device: #0a0a0a0a, no messages; #0b0b0b0b, no messages. This may be a recovery key Pardner told you could be destroyed.",
    ),
  );
  model.model.typeInstead();
  assert.deepEqual([model.calls("earlierKey").length, model.calls("giveUp")], [1, []]);
  assert.equal(cards(model)[0]?.[1]?.[1], "I no longer have this key");
  assert.equal(model.model.get().givingUp, undefined);
});

test("a confirmation ends when its key is no longer waiting", () => {
  const model = rig(at(opening([missing(EARLIER)])));
  model.model.askToGiveUp(EARLIER);
  model.to(at(opening([missing(EARLIER)], { unsealed: 1 })));
  assert.equal(model.model.get().givingUp, EARLIER, "still waiting: it stands");
  model.to(at(opening([], { unsealed: 1 })));
  assert.equal(model.model.get().givingUp, undefined);
});

// MARK: the end and the refusals

test("done names the keys to destroy and the one to keep, and Done is the Return button", () => {
  const model = rig(at({ is: "done", destroyable: [] }));
  assert.equal(model.screen().title, "The recovery is done");
  assert.deepEqual(lines(model.screen()), [], "nothing to destroy makes no sentence");
  model.to(at({ is: "done", destroyable: [EARLIER], keep: CURRENT }));
  assert.deepEqual(lines(model.screen()), [
    "You can destroy this recovery key: 02020202.",
    "Keep the recovery key you typed to start: it is still your current recovery key.",
  ]);
  model.to(at({ is: "done", destroyable: [EARLIER, CURRENT] }));
  assert.deepEqual(lines(model.screen()), [
    "You can destroy these recovery keys: 02020202, 03030303.",
  ]);
  assert.deepEqual(
    buttons(model.screen()).map((b) => [b.text, b.label, b.submit]),
    [["Done", "Finish the recovery", true]],
  );
  model.model.finishRecovery();
  assert.equal(model.calls("recoveryDone").length, 1);
});

test("every refusal has Swift's words and its own way on", () => {
  const TYPE = "Type the key";
  const QUIT = "Quit recovery and keep this Mac as it is";
  const CANNOT =
    "Pardner cannot finish this recovery now. Quit Pardner: your recovery key and this Mac's keys stay as they are.";
  const expected: [Extract<RecoveryStep, { is: "refused" }>["why"], string, string, string[]][] = [
    [
      "unknown-person",
      "The relay does not know you",
      "The relay does not know this person id, or its address is wrong. Check the public part of your recovery key.",
      ["Cancel"],
    ],
    [
      "not-current",
      "This is not your current recovery key",
      "This recovery key is not the current one. If you have another recovery key, type it.",
      [TYPE, "Cancel"],
    ],
    [
      "made-earlier",
      "This key opens nothing",
      "This is the key made in the recovery that stopped. It opens nothing. Type the recovery key you used to start that recovery.",
      [TYPE, "Cancel"],
    ],
    [
      "not-the-start-key",
      "Type the key you started with",
      "Type the recovery key you used to start this recovery.",
      [TYPE],
    ],
    [
      "your-new-key",
      "This is your new recovery key",
      "This is your new recovery key. Type the recovery key you used to start this recovery.",
      [TYPE],
    ],
    [
      "not-typed",
      "No recovery key was given",
      "Nothing was stopped. Type the recovery key you used to start this recovery, so that Pardner can finish it.",
      [TYPE],
    ],
    [
      "person-gone",
      "Your relay no longer knows this person",
      "Your relay no longer knows this person id, or its address has changed, and this Mac is not one of your devices yet.",
      [QUIT],
    ],
    [
      "no-longer-current",
      "The relay no longer accepts this key",
      "The relay no longer accepts the recovery key you typed, and this Mac is not one of your devices yet. A recovery on another device may have replaced it.",
      [QUIT],
    ],
  ];
  for (const [why, title, said, pressed] of expected) {
    const screen = rig(at({ is: "refused", why })).screen();
    const keeps = !pressed.includes("Cancel");
    assert.deepEqual(
      [screen.title, words(screen), lines(screen)],
      [
        title,
        pressed,
        [said, ...(pressed.includes(QUIT) ? [CANNOT] : []), ...(keeps ? [KEEP] : [])],
      ],
      why,
    );
  }
  const model = rig(at({ is: "refused", why: "not-current" }));
  assert.equal(buttons(model.screen())[0]?.label, "Type a recovery key");
  model.model.anotherKey();
  model.model.quitRecovery();
  assert.deepEqual([model.calls("anotherKey").length, model.calls("quitRecovery").length], [1, 1]);
});

// MARK: the conversations that stay unreadable

const NOON = 1_795_000_000_000; // 2026-11-18
const DAY = 86_400_000;
const stretch = (channel: number, place: number, count: number, first?: number, last?: number) => ({
  channel: `0${channel}`.repeat(32),
  epoch: `0${place}`.repeat(32),
  place,
  space: false,
  unopened: { count, ...(first !== undefined && { first }), ...(last !== undefined && { last }) },
});
const dated = (...epochs: ReturnType<typeof stretch>[]) =>
  conversations(epochs, { locale: "en-GB", timeZone: "UTC" });

test("consecutive epochs of a conversation make one range, in their places' order", () => {
  assert.deepEqual(
    dated(stretch(1, 1, 1, NOON + 3 * DAY, NOON + 4 * DAY), stretch(1, 0, 2, NOON, NOON + DAY)),
    ["#01010101, from 18 Nov 2026 to 22 Nov 2026"],
  );
});

test("a readable epoch between splits the range, and an empty one inside adds no date", () => {
  assert.deepEqual(
    dated(stretch(1, 0, 1, NOON, NOON), stretch(1, 2, 1, NOON + 5 * DAY, NOON + 5 * DAY)),
    ["#01010101, on 18 Nov 2026", "#01010101, on 23 Nov 2026"],
  );
  assert.deepEqual(
    dated(stretch(1, 0, 1, NOON, NOON), stretch(1, 1, 0), stretch(1, 2, 1, NOON + DAY, NOON + DAY)),
    ["#01010101, from 18 Nov 2026 to 19 Nov 2026"],
  );
});

test("a stretch has its three texts, and one day at both ends is written once", () => {
  assert.deepEqual(dated(stretch(2, 0, 3)), ["#02020202, dates unknown"]);
  assert.deepEqual(dated(stretch(2, 0, 0)), ["#02020202, no messages"]);
  assert.deepEqual(dated(stretch(3, 0, 2, NOON, NOON + 60_000)), ["#03030303, on 18 Nov 2026"]);
});

test("the space is no conversation of the list, and conversations keep their first epoch's order", () => {
  const home = { ...stretch(7, 0, 1), space: true };
  assert.deepEqual(dated(home, stretch(2, 0, 0)), ["#02020202, no messages"]);
  assert.deepEqual(dated(home), []);
  assert.deepEqual(dated(stretch(5, 0, 0), stretch(4, 0, 0), stretch(5, 1, 0)), [
    "#05050505, no messages",
    "#04040404, no messages",
  ]);
});

// MARK: the key typed

const secret = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
const SYMBOLS = formatRecoveryKey(secret).replaceAll("-", "");

function entered() {
  const sent: unknown[] = [];
  let fail = false;
  const host: EntryHost = {
    keyAnswer: (argument) => {
      sent.push(argument);
      return fail ? Promise.reject(new Error("refused")) : Promise.resolve(undefined);
    },
  };
  const entry = createEntry(host);
  const type = (text: string) => {
    for (const key of text) entry.typed.press({ key, metaKey: false, ctrlKey: false });
  };
  const erase = () => entry.typed.press({ key: "Backspace", metaKey: false, ctrlKey: false });
  return {
    entry,
    sent,
    type,
    erase,
    fails: (value: boolean) => {
      fail = value;
    },
  };
}

test("a key with a wrong check symbol sends nothing; one that reads is sent once, as typed", () => {
  const { entry, sent, type, erase } = entered();
  type(SYMBOLS.slice(0, -1));
  assert.equal(entry.reads(), false, "one symbol short");
  entry.use();
  const last = SYMBOLS.at(-1) as string;
  type(RECOVERY_SYMBOLS[(RECOVERY_SYMBOLS.indexOf(last) + 1) % 37] as string);
  assert.equal(entry.reads(), false);
  entry.use();
  assert.deepEqual(sent, []);
  erase();
  type(last.toLowerCase());
  assert.equal(entry.reads(), true);
  entry.use();
  entry.use();
  assert.deepEqual(sent, [{ key: SYMBOLS }]);
});

test("Cancel declines with no key and wipes, and the first answer stands", () => {
  const { entry, sent, type } = entered();
  type(SYMBOLS);
  const held = entry.typed.values();
  entry.cancel();
  assert.deepEqual([entry.typed.count(), held.every((value) => value === 0)], [0, true]);
  type(SYMBOLS);
  entry.use();
  entry.cancel();
  assert.deepEqual(sent, [{}]);
});

test("leaving the step wipes what was typed and answers nothing", () => {
  const { entry, sent, type } = entered();
  type(SYMBOLS);
  const held = entry.typed.values();
  entry.close();
  assert.ok(held.every((value) => value === 0));
  assert.deepEqual([entry.typed.count(), sent], [0, []]);
});

test("a request that failed answered nothing: the key may be used again", async () => {
  const { entry, sent, type, fails } = entered();
  type(SYMBOLS);
  fails(true);
  entry.use();
  await new Promise((resolve) => setImmediate(resolve));
  fails(false);
  entry.use();
  assert.equal(sent.length, 2);
});
