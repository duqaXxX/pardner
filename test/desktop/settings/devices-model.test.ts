/**
 * The Devices and Bots panes' model (P9
 * design 4.5): which acts it offers, the add's states, the removal's choices, the words a row carries
 * and the answers it drops. Every call of the link waits for the test to answer it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeviceRow, DevicesState, Results } from "../../../app/host-interface.ts";
import { writeJoinCode } from "../../../app/join-code.ts";
import {
  canAdd,
  canConfirm,
  canRemove,
  createDevicesModel,
  type DevicePane,
  pageIn,
} from "../../../app/pages/settings/devices-model.ts";
import {
  adder,
  addHint,
  addIntro,
  addingNote,
  apps,
  choices,
  confirmLabel,
  isClaim,
  notice,
  removingNote,
  shownName,
  soleWarning,
  titleOf,
} from "../../../app/pages/settings/devices-words.ts";
import {
  emptyReading,
  setBotLabels,
  setBotNames,
} from "../../../app/pages/shared/reading/reading.ts";

const id = (byte: number) => byte.toString(16).padStart(2, "0").repeat(32);
const short = (byte: number) => Array(4).fill(String(byte).repeat(4)).join("-");

const row = (byte: number, more: Partial<DeviceRow> = {}): DeviceRow => ({
  id: id(byte),
  kind: "app",
  shortForm: short(byte),
  adder: { is: "none" },
  position: byte,
  active: true,
  isThisMac: false,
  onlyHolderEpochs: 0,
  addedWhileRemoving: false,
  isEarlierKeys: false,
  ...more,
});
const by = (byte: number) => ({ is: "device", id: id(byte) }) as const;

/** This Mac (1), a bot (2), a Mac named "Studio" (3), a removed device (4) and a Mac the bot added (5): newest first. */
const state = (more: Partial<DevicesState> = {}, solo = 0): DevicesState => ({
  rows: [
    row(5, { adder: by(2), onlyHolderEpochs: solo }),
    row(4, { label: "Old", active: false }),
    row(3, { label: "Studio", adder: by(1) }),
    row(2, { kind: "bot", adder: by(1) }),
    row(1, { position: 0, isThisMac: true }),
  ],
  pendingEntry: false,
  removing: [],
  seenTogether: false,
  notes: {},
  avatars: {},
  cards: {},
  ...more,
});
const NONE: DevicesState = { ...state(), rows: [] };

const CANDIDATE = {
  is: "candidate",
  token: "t1",
  kind: "app",
  name: "Laptop",
  shortForm: "aaaa-bbbb-cccc-dddd",
} as const;
const HANDOFF = { relayAddress: "relay.example:8443", relayKey: "04ab", person: "cd" };

interface Asked {
  method: string;
  argument: unknown;
  answer(value: unknown): Promise<void>;
  fail(): Promise<void>;
}

/** Every promise callback queued so far has run. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

function rig(devices: DevicesState = state()) {
  const asked: Asked[] = [];
  const call = (method: string) => (argument?: unknown) =>
    new Promise<never>((resolve, reject) => {
      asked.push({
        method,
        argument,
        answer: (value) => {
          resolve(value as never);
          return settled();
        },
        fail: () => {
          reject(new Error("refused"));
          return settled();
        },
      });
    });
  const model = createDevicesModel({
    inspect: call("inspect"),
    confirmAdd: call("confirmAdd"),
    confirmRemoval: call("confirmRemoval"),
    handoff: call("handoff"),
    qr: call("qr"),
  });
  model.apply(devices);
  const of = (method: string) => asked.filter((a) => a.method === method);
  /** The newest call of `method`. */
  const last = (method: string) => {
    const one = of(method).at(-1);
    assert.ok(one, `no call of ${method}`);
    return one;
  };
  return { model, asked, of, last };
}
type Rig = ReturnType<typeof rig>;

/** The add page with `text` pasted. */
function adding(text = "00", devices?: DevicesState, pane: DevicePane = "Devices"): Rig {
  const made = rig(devices);
  made.model.showAdd(pane);
  made.model.type(text);
  return made;
}
/** The add page with the candidate of its string shown. */
async function shownCandidate(text = "00"): Promise<Rig> {
  const made = adding(text);
  made.model.check();
  await made.last("inspect").answer(CANDIDATE);
  return made;
}
const chosen = (made: Rig) => [...made.model.get().chosen].sort();

// MARK: the acts offered match the link's

test("the acts offered are the ones the link allows", () => {
  for (const [what, devices, add, remove] of [
    ["the log not read", NONE, false, false],
    ["quiet", state(), true, true],
    ["an add pending", state({ pendingEntry: true }), false, true],
    ["a removal running", state({ pendingEntry: true, removing: [id(5)] }), false, false],
  ] as const) {
    const now = rig(devices).model.get();
    assert.equal(canAdd(now), add, what);
    assert.equal(canRemove(now, row(3)), remove, what);
    assert.equal(canRemove(now, row(1, { isThisMac: true })), false, what);
    assert.equal(canRemove(now, row(4, { active: false })), false, what);
  }
});

test("the list holds the active Macs and iPhones, newest first", () => {
  assert.deepEqual(
    apps(state()).map((r) => r.position),
    [5, 3, 0],
  );
});

// MARK: the words of a row

test("a row is told by its label in quotes, else its kind", () => {
  const reading = emptyReading();
  assert.equal(titleOf(row(3, { label: "Studio" }), reading), "“Studio”");
  assert.equal(titleOf(row(2, { kind: "bot" }), reading), "Bot");
  assert.equal(titleOf(row(5), reading), "App");
  // A hidden code point of a label is written as its number, so that no label hides a part of itself.
  assert.equal(titleOf(row(5, { label: "a​b‮" }), reading), "“a[U+200B]b[U+202E]”");
});

test("a bot's row is told in quotes only while its name is the pairing label", () => {
  const bot = row(2, { kind: "bot", label: "Zed" });
  const labels = setBotLabels(emptyReading(), new Map([[bot.id, "Zed"]]));
  assert.equal(titleOf(bot, labels), "“Zed”");
  const named = setBotNames(labels, new Map([[bot.id, "a\u200bb"]]));
  assert.equal(titleOf(bot, named), "a[U+200B]b", "a chosen name, its hidden code point written");
});

test("who added a device is a name, a short form, a removed device or the first device", () => {
  const reading = emptyReading();
  const devices = state();
  const at = (r: DeviceRow, from = devices) => adder(from, r, reading);
  const [five, , three, bot, own] = devices.rows as [
    DeviceRow,
    DeviceRow,
    DeviceRow,
    DeviceRow,
    DeviceRow,
  ];
  assert.deepEqual(
    at(five),
    { words: `added by ${bot.shortForm}, ` },
    "the bot has no name: its short form",
  );
  assert.deepEqual(at(three), { words: `added by ${own.shortForm}, ` });
  assert.deepEqual(at(own), { words: "the first device, " });
  assert.deepEqual(
    at(row(5, { adder: by(3) })),
    { name: "Studio" },
    "a value, not a joined sentence",
  );
  assert.deepEqual(at(row(5, { adder: by(9) })), { words: "added by a device, " });
  assert.deepEqual(at(row(5, { adder: { is: "removed-device" } })), {
    words: "added by a removed device, ",
  });
  assert.equal(at(row(5)), undefined, "a device a reset named, not the first: no words");
});

const SUBJECT = { is: "label", kind: "app", id: id(3) } as const;

test("a name that holds quotes cannot fake part of the app's sentence", () => {
  const hostile = "A”, position 0, “B";
  for (const is of ["add-refused", "remove-refused", "entry-invalid"] as const) {
    const devices = state({ notice: { is, subject: { ...SUBJECT, label: hostile } } });
    const told = notice(devices, "Devices", emptyReading());
    assert.ok(told);
    assert.equal(told.name, hostile, is);
    assert.equal(told.words, undefined, "a name is never the app's own text");
    assert.ok(!`${told.headline}${told.detail ?? ""}`.includes(hostile), is);
    assert.ok(!told.headline.includes("“"), "the app's words carry no quote of their own");
  }
});

test("a bot with only a pairing label is named by it in quotes, by its row and by a notice about it", () => {
  const bot = row(2, { kind: "bot", label: "Helper" });
  const reading = setBotLabels(emptyReading(), new Map([[bot.id, "Helper"]]));
  assert.equal(shownName(bot, reading), "Helper", "bare: the pane's `Name` quotes it");
  assert.equal(isClaim(bot, reading), true);
  const subject = { is: "label", kind: "bot", id: bot.id, label: "Helper" } as const;
  const told = (seen: typeof reading) =>
    notice(state({ notice: { is: "add-refused", subject } }), "Bots", seen);
  // A refused add is in no list, so the reading holds no label of it: the notice's own names it.
  for (const seen of [reading, emptyReading()])
    assert.deepEqual([told(seen)?.name, told(seen)?.quoted], ["Helper", true]);
  const named = setBotNames(reading, new Map([[bot.id, "Study"]]));
  assert.deepEqual([told(named)?.name, told(named)?.quoted], ["Study", false]);
  assert.equal(isClaim(bot, named), false);
});

test("a notice says what failed, names a device with no name in the app's words, and stands in its kind's pane", () => {
  const read = (is: "add-refused" | "remove-refused" | "entry-invalid", kind?: "app" | "bot") =>
    notice(
      state({
        notice: {
          is,
          subject: kind ? { is: "short-form", kind, shortForm: "2b2b" } : { is: "unknown" },
        },
      }),
      kind === "bot" ? "Bots" : "Devices",
      emptyReading(),
    );
  assert.deepEqual(read("add-refused", "app"), {
    headline: "Adding this device failed",
    words: "the app 2b2b",
    detail: "The log refused the entry. If the device shows in the list, it was added.",
  });
  assert.deepEqual(read("remove-refused", "bot"), {
    headline: "Removing this device failed",
    words: "the bot 2b2b",
    detail: "The log refused the entry.",
  });
  assert.deepEqual(read("entry-invalid"), {
    headline: "A change to this device could not be sent",
    words: "a device",
  });
  const bots = state({
    notice: { is: "add-refused", subject: { ...SUBJECT, kind: "bot", label: "Helper" } },
  });
  assert.equal(notice(bots, "Devices", emptyReading()), undefined);
  assert.deepEqual(notice(bots, "Bots", emptyReading())?.quoted, true);
});

test("the pairing string's hint follows the pane that opened the page", () => {
  assert.equal(
    addHint("Bots"),
    "Run pardner setup on the bot's machine. It prints this string at its end. Paste it here.",
  );
  assert.equal(
    addHint("Devices"),
    "The new device shows it when its values are set. Paste it here.",
  );
});

// MARK: the add

test("a good string shows the candidate, and typing takes it back", async () => {
  const made = adding(" aaaa ");
  made.model.check();
  assert.deepEqual(made.last("inspect").argument, "aaaa");
  assert.equal(made.model.get().checking, true);
  await made.last("inspect").answer(CANDIDATE);
  assert.deepEqual(made.model.get().candidate, CANDIDATE);
  assert.equal(made.model.get().checking, false);
  made.model.type("00");
  assert.equal(made.model.get().candidate, undefined);
});

test("each refusal has its sentence, the string's own ones under its field", async () => {
  for (const [refusal, line, field] of [
    [
      { is: "not-a-pairing-string" },
      "This is not a pairing string. Copy it again from the new device.",
      true,
    ],
    [
      { is: "bad-name" },
      "The name in this string cannot be used. Make a new string on the device with another name.",
      true,
    ],
    [
      { is: "other-person" },
      "This string was made for another person id. Check the values you gave the device.",
      true,
    ],
    [{ is: "already-added" }, "This device was already added once. Make a new string on it.", true],
    [{ is: "not-ready" }, "Pardner is still reading your devices. Try again in a moment.", false],
    [
      { is: "entry-pending" },
      "A change to your devices is still being confirmed. Try again in a moment.",
      false,
    ],
    [
      { is: "removal-running" },
      "Finish removing first. A device is being removed, and an add waits for it.",
      false,
    ],
    [
      { is: "failed", why: "no disk" },
      "The device could not be added: no disk. Try again in a moment.",
      false,
    ],
  ] as const) {
    const checked = adding();
    checked.model.check();
    await checked.last("inspect").answer({ is: "refused", refusal });
    assert.deepEqual(checked.model.get().refusal, { line, field }, refusal.is);
    assert.equal(checked.model.get().candidate, undefined);
    const confirmed = await shownCandidate();
    confirmed.model.confirmAdd();
    await confirmed.last("confirmAdd").answer({ refused: refusal });
    assert.deepEqual(confirmed.model.get().refusal, { line, field }, refusal.is);
    assert.equal(confirmed.model.get().page, "add", "a refused add leaves the form where it is");
  }
});

test("a request the host refuses says so and leaves the form usable", async () => {
  const made = adding();
  made.model.check();
  await made.last("inspect").fail();
  assert.equal(made.model.get().refusal?.line, "Pardner could not do this. Try again.");
  assert.equal(made.model.get().checking, false);
  const confirmed = await shownCandidate();
  confirmed.model.confirmAdd();
  await confirmed.last("confirmAdd").fail();
  assert.equal(confirmed.model.get().refusal?.line, "Pardner could not do this. Try again.");
  assert.equal(confirmed.model.get().addAsked, false);
});

test("a string the host takes no request for is refused by the page", async () => {
  for (const text of [" \n ", "a".repeat(4097)]) {
    const made = adding(text);
    made.model.check();
    assert.equal(made.of("inspect").length, 0);
    assert.equal(
      made.model.get().refusal?.line,
      "This is not a pairing string. Copy it again from the new device.",
    );
  }
  const longest = adding(` ${"a".repeat(4096)} `);
  longest.model.check();
  assert.equal(longest.of("inspect").length, 1);
});

test("a written add returns to the list, and its line follows the link's state", async () => {
  const made = await shownCandidate();
  made.model.confirmAdd();
  assert.equal(made.last("confirmAdd").argument, "t1");
  await made.last("confirmAdd").answer({});
  const now = made.model.get();
  assert.deepEqual([now.page, now.pasted, now.candidate], ["list", "", undefined]);
  assert.equal(addingNote(now.devices), undefined, "no entry pending is known yet");
  assert.deepEqual(addingNote(state({ pendingEntry: true, pendingAddName: "Laptop" })), {
    lead: "Adding this device",
    name: "Laptop",
  });
  assert.equal(addingNote(state()), undefined);
  assert.deepEqual(addingNote(state({ pendingEntry: true })), { lead: "Adding a device" });
});

test("an add during a removal shows its progress, and a removal's entry does not", () => {
  const during = state({ pendingEntry: true, removing: [id(3)], pendingAddName: "Laptop" });
  assert.equal(addingNote(during)?.name, "Laptop");
  assert.equal(addingNote(state({ pendingEntry: true, removing: [id(3)] })), undefined);
});

test("a check that ends after the field changed or the page left is dropped", async () => {
  for (const [what, act] of [
    ["typed", (made: Rig) => made.model.type("abd")],
    [
      "typed back to the same text",
      (made: Rig) => {
        made.model.type("abd");
        made.model.type("abc");
      },
    ],
    ["back", (made: Rig) => made.model.back()],
    [
      "back and opened again",
      (made: Rig) => {
        made.model.back();
        made.model.showAdd("Devices");
        made.model.type("abc");
      },
    ],
  ] as const) {
    const made = adding("abc");
    made.model.check();
    act(made);
    await made.last("inspect").answer(CANDIDATE);
    assert.equal(made.model.get().candidate, undefined, what);
    assert.equal(made.model.get().checking, false, what);
  }
  const same = adding("  abc\n");
  same.model.check();
  await same.last("inspect").answer({ is: "refused", refusal: { is: "already-added" } });
  assert.ok(same.model.get().refusal, "an untouched form takes its answer");
});

test("an older check's answer does not end the newer one", async () => {
  const made = adding("abc");
  made.model.check();
  made.model.type("abd");
  made.model.check();
  const [first, second] = made.of("inspect") as [Asked, Asked];
  await first.answer({ is: "refused", refusal: { is: "bad-name" } });
  assert.deepEqual([made.model.get().checking, made.model.get().refusal], [true, undefined]);
  await second.answer(CANDIDATE);
  assert.equal(made.model.get().checking, false);
  assert.ok(made.model.get().candidate);
});

test("an add that ends after the field changed or the page left shows no refusal", async () => {
  for (const act of [(made: Rig) => made.model.type("abd"), (made: Rig) => made.model.back()]) {
    const made = await shownCandidate("abc");
    made.model.confirmAdd();
    act(made);
    await made.last("confirmAdd").answer({ refused: { is: "entry-pending" } });
    assert.equal(made.model.get().refusal, undefined);
    assert.equal(made.model.get().addAsked, false);
  }
});

test("an add that ends late closes no form opened after it", async () => {
  const made = await shownCandidate("abc");
  made.model.confirmAdd();
  made.model.type("abd");
  await made.last("confirmAdd").answer({});
  assert.deepEqual([made.model.get().page, made.model.get().pasted], ["add", "abd"]);
});

test("while an add is asked no other is asked, also after Back", async () => {
  const made = await shownCandidate();
  made.model.confirmAdd();
  made.model.confirmAdd();
  assert.equal(made.of("confirmAdd").length, 1);
  made.model.back();
  assert.equal(canAdd(made.model.get()), false, "the add that was asked will stand");
  made.model.showAdd("Devices");
  assert.equal(made.model.get().page, "list");
  await made.last("confirmAdd").answer({});
  assert.equal(canAdd(made.model.get()), true);
});

test("while an answer is awaited the other pane opens no page of its own", async () => {
  const checking = adding("abc");
  checking.model.check();
  assert.equal(canAdd(checking.model.get()), false);
  checking.model.showAdd("Bots");
  assert.equal(checking.model.get().owner, "Devices", "a check");
  await checking.last("inspect").answer(CANDIDATE);
  assert.equal(canAdd(checking.model.get()), true);

  const added = await shownCandidate();
  added.model.confirmAdd();
  const row = added.model.get().devices.rows.find((one) => one.id === id(1)) as DeviceRow;
  assert.equal(canRemove(added.model.get(), row), false);
  added.model.askRemoval(id(1), "Bots");
  assert.equal(added.model.get().page, "add", "an add");
  await added.last("confirmAdd").answer({ refused: { is: "entry-pending" } });
  assert.ok(added.model.get().refusal, "its refusal is on its page");
});

test("one check is asked at a time", () => {
  const made = adding();
  made.model.check();
  made.model.check();
  assert.equal(made.of("inspect").length, 1);
});

test("Add opens only when the link would take it", () => {
  const pending = rig(state({ pendingEntry: true }));
  pending.model.showAdd("Devices");
  assert.equal(pending.model.get().page, "list");
  const quiet = rig();
  quiet.model.showAdd("Devices");
  assert.equal(quiet.model.get().page, "add");
});

test("the add page asks the three values, and asks them again when its pane comes back", async () => {
  const made = rig();
  made.model.showAdd("Devices");
  await made.last("handoff").answer(HANDOFF);
  assert.deepEqual(made.model.get().handoff, HANDOFF);
  made.model.enter("Devices");
  assert.equal(made.of("handoff").length, 2, "the relay's address may have changed meanwhile");
  await made.last("handoff").answer(null);
  assert.equal(made.model.get().handoff, undefined);
  made.model.enter("Bots");
  assert.equal(made.of("handoff").length, 2, "the other pane shows no add page");
});

/** The join code of a hand-over: what the pane asks to be drawn. */
const codeOf = (handoff: typeof HANDOFF) =>
  writeJoinCode({
    address: handoff.relayAddress,
    relayKey: handoff.relayKey,
    person: handoff.person,
  });
const PICTURE = new Uint8Array([137, 80, 78, 71]);
const OTHER_RELAY = { ...HANDOFF, relayAddress: "other.example:8443" };

/** The Devices add page with its values and their QR code. */
async function drawn() {
  const made = rig();
  made.model.showAdd("Devices");
  await made.last("handoff").answer(HANDOFF);
  await made.last("qr").answer(PICTURE);
  return made;
}

test("the Devices add page asks a QR code of the three values, written as a join code", async () => {
  const made = await drawn();
  assert.deepEqual(
    made.of("qr").map((one) => one.argument),
    [codeOf(HANDOFF)],
  );
  assert.equal(made.model.get().qr?.png, PICTURE);
});

test("the Bots add page asks no QR code: a bot's machine scans nothing", async () => {
  const made = rig();
  made.model.showAdd("Bots");
  await made.last("handoff").answer(HANDOFF);
  assert.equal(made.of("qr").length, 0);
});

test("the same values asked again keep their QR code, and other values get their own", async () => {
  const made = await drawn();
  made.model.enter("Devices");
  await made.last("handoff").answer(HANDOFF);
  assert.equal(made.of("qr").length, 1);
  assert.equal(made.model.get().qr?.png, PICTURE);

  made.model.enter("Devices");
  await made.last("handoff").answer(OTHER_RELAY);
  assert.equal(made.model.get().qr, undefined, "the old code is not shown over the new values");
  assert.equal(made.of("qr").at(-1)?.argument, codeOf(OTHER_RELAY));
});

test("a QR code answered after the values changed or went is dropped", async () => {
  const made = rig();
  made.model.showAdd("Devices");
  await made.last("handoff").answer(HANDOFF);
  const late = made.last("qr");
  made.model.enter("Devices");
  await made.last("handoff").answer(OTHER_RELAY);
  await late.answer(PICTURE);
  assert.equal(made.model.get().qr, undefined);

  const gone = made.last("qr");
  made.model.enter("Devices");
  await made.last("handoff").answer(null);
  await gone.answer(PICTURE);
  assert.equal(made.model.get().qr, undefined);
});

test("values that go take their QR code with them, and a code that cannot be drawn leaves the values", async () => {
  const made = await drawn();
  made.model.enter("Devices");
  await made.last("handoff").answer(null);
  assert.equal(made.model.get().qr, undefined);
  made.model.enter("Devices");
  await made.last("handoff").answer(HANDOFF);
  await made.last("qr").fail();
  assert.deepEqual(made.model.get().handoff, HANDOFF);
  assert.equal(made.model.get().qr, undefined);
});

test("the Devices add page names the iPhone beside the Mac, the Bots one the bot's machine", () => {
  assert.equal(
    addIntro("Devices"),
    "On the new Mac or iPhone, choose I already use Pardner on another device on its first screen, and give these three values.",
  );
  assert.match(addIntro("Bots"), /^On the bot's machine/);
});

test("a half made add of one pane does not show in the other", () => {
  const made = adding("abc", undefined, "Devices");
  assert.equal(pageIn(made.model.get(), "Devices"), "add");
  assert.equal(pageIn(made.model.get(), "Bots"), "list");
  made.model.showAdd("Bots");
  assert.deepEqual([pageIn(made.model.get(), "Bots"), made.model.get().pasted], ["add", ""]);
});

// MARK: the removal

test("a removal's choices are every active device but this Mac, with the clicked one chosen", () => {
  const made = rig();
  made.model.askRemoval(id(3), "Devices");
  assert.equal(made.model.get().page, "remove");
  assert.deepEqual(
    choices(made.model.get().devices).map((r) => r.position),
    [5, 3, 2],
  );
  assert.deepEqual(chosen(made), [id(3)]);
  made.model.toggle(id(5));
  made.model.toggle(id(3));
  assert.deepEqual(chosen(made), [id(5)]);
});

test("Remove sends the chosen devices in the list's order and the clicked one", () => {
  const made = rig();
  made.model.askRemoval(id(3), "Devices");
  made.model.toggle(id(2));
  made.model.toggle(id(5));
  made.model.confirmRemoval();
  assert.deepEqual(made.last("confirmRemoval").argument, {
    chosen: [id(5), id(3), id(2)],
    clicked: id(3),
  });
});

test("this Mac, a removed device and a running removal cannot be asked", () => {
  for (const [target, devices] of [
    [1, state()],
    [4, state()],
    [9, state()],
    [5, state({ pendingEntry: true, removing: [id(3)] })],
  ] as const) {
    const made = rig(devices);
    made.model.askRemoval(id(target), "Devices");
    assert.equal(made.model.get().page, "list");
  }
});

test("the warning counts the chosen devices that alone hold some keys", () => {
  const made = rig(state({}, 2));
  made.model.askRemoval(id(3), "Devices");
  assert.equal(soleWarning(made.model.get()), undefined, "that device is not chosen");
  made.model.toggle(id(5));
  assert.equal(
    soleWarning(made.model.get()),
    "A device you chose alone holds the keys to some earlier messages. Only your recovery key will open them after the removal. The removal goes on either way.",
  );
  assert.equal(canConfirm(made.model.get()), true, "the removal goes on either way");
  const two = state({}, 2);
  two.rows[2] = row(3, { label: "Studio", onlyHolderEpochs: 1 });
  const both = rig(two);
  both.model.askRemoval(id(3), "Devices");
  both.model.toggle(id(5));
  assert.match(soleWarning(both.model.get()) ?? "", /^2 devices you chose alone hold the keys/);
});

test("the button counts the devices, and nothing chosen cannot be confirmed", () => {
  assert.deepEqual([0, 1, 2].map(confirmLabel), ["Remove", "Remove", "Remove 2 devices"]);
  const made = rig();
  made.model.askRemoval(id(3), "Devices");
  made.model.toggle(id(3));
  assert.equal(canConfirm(made.model.get()), false);
  made.model.confirmRemoval();
  assert.equal(made.of("confirmRemoval").length, 0);
});

test("each refusal of a removal has its sentence, and a tick takes it away", async () => {
  for (const [refused, line] of [
    ["nothing-chosen", "Choose at least one device."],
    ["this-mac", "This Mac does not remove itself. Remove it from another device."],
    ["not-active", "A chosen device is no longer in your list. Choose again."],
    ["running", "A removal is still running. It ends before another starts."],
    ["not-ready", "Pardner is still reading your devices. Try again in a moment."],
    [{ failed: "no disk" }, "The removal could not be started: no disk. Try again in a moment."],
  ] as const) {
    const made = rig();
    made.model.askRemoval(id(3), "Devices");
    made.model.confirmRemoval();
    await made
      .last("confirmRemoval")
      .answer({ refused } satisfies Results["devices:confirm-removal"]);
    assert.deepEqual([made.model.get().page, made.model.get().problem], ["remove", line]);
    made.model.toggle(id(5));
    assert.equal(made.model.get().problem, undefined);
  }
  const made = rig();
  made.model.askRemoval(id(3), "Devices");
  made.model.confirmRemoval();
  await made.last("confirmRemoval").fail();
  assert.equal(made.model.get().problem, "Pardner could not do this. Try again.");
  assert.equal(canConfirm(made.model.get()), true);
});

test("a stale removal answer does not act on a later confirmation", async () => {
  for (const answer of [{}, { refused: "running" }]) {
    const made = rig();
    made.model.askRemoval(id(3), "Devices");
    made.model.confirmRemoval();
    made.model.back();
    await made.last("confirmRemoval").answer(answer);
    assert.deepEqual([made.model.get().page, made.model.get().problem], ["list", undefined]);
    made.model.askRemoval(id(5), "Devices");
    made.model.confirmRemoval();
    made.model.back();
    made.model.askRemoval(id(5), "Devices");
    assert.equal(made.model.get().page, "list", "that removal is still asked");
  }
});

test("while a removal is asked nothing more is removed, and its ticks stand", async () => {
  const made = rig();
  made.model.askRemoval(id(3), "Devices");
  made.model.confirmRemoval();
  made.model.confirmRemoval();
  made.model.toggle(id(3));
  made.model.toggle(id(5));
  assert.equal(made.of("confirmRemoval").length, 1);
  assert.deepEqual(chosen(made), [id(3)], "what is shown is what was sent");
  assert.equal(canConfirm(made.model.get()), false);
  made.model.back();
  assert.equal(canRemove(made.model.get(), row(5)), false, "the removal asked will stand");
  await made.last("confirmRemoval").answer({});
  assert.equal(canRemove(made.model.get(), row(5)), true);
});

test("a started removal returns to the list, and a progress line follows", async () => {
  const made = rig();
  made.model.askRemoval(id(3), "Devices");
  made.model.confirmRemoval();
  await made.last("confirmRemoval").answer({});
  assert.deepEqual([made.model.get().page, chosen(made)], ["list", []]);
  assert.equal(
    removingNote(state({ pendingEntry: true, removing: [id(3), id(5)] })),
    "Removing… 2 left. Pardner keeps going until none of the chosen devices is active, also after a restart.",
  );
  assert.equal(removingNote(state()), undefined);
});

test("a device that goes while the confirmation is open is no longer a choice", () => {
  const made = rig();
  made.model.askRemoval(id(3), "Devices");
  made.model.toggle(id(5));
  // Each list is a copy of its own, as the link sends it.
  const without = (...bytes: number[]) =>
    state({
      rows: state().rows.map((one) =>
        bytes.some((byte) => one.id === id(byte)) ? { ...one, active: false } : one,
      ),
    });
  made.model.apply(without(5));
  assert.deepEqual([chosen(made), made.model.get().page], [[id(3)], "remove"]);
  made.model.apply(without(5, 3));
  assert.equal(made.model.get().page, "list", "nothing left to remove");
});

test("unticking the clicked device keeps the confirmation open", () => {
  const made = rig();
  made.model.askRemoval(id(3), "Devices");
  made.model.toggle(id(3));
  made.model.apply(state());
  assert.deepEqual([made.model.get().page, canConfirm(made.model.get())], ["remove", false]);
});
