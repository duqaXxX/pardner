/**
 * The Devices and Bots panes' model (P9
 * design 4.5): which acts it offers, the add's states, the removal's choices, the words a row carries
 * and the answers it drops. Every call of the link waits for the test to answer it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeviceRow, DevicesState, EntryPage, Results } from "../../../app/host-interface.ts";
import {
  canAdd,
  canConfirm,
  canRemove,
  canSend,
  createDevicesModel,
  type DevicePane,
  pageIn,
  stepOf,
} from "../../../app/pages/settings/devices-model.ts";
import {
  adder,
  addingNote,
  apps,
  choices,
  confirmLabel,
  entryWords,
  isClaim,
  notice,
  removingNote,
  shownName,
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
  addedWhileRemoving: false,
  isEarlierKeys: false,
  ...more,
});
const by = (byte: number) => ({ is: "device", id: id(byte) }) as const;

/** This Mac (1), a bot (2), a Mac named "Studio" (3), a removed device (4) and a Mac the bot added (5): newest first. */
const state = (more: Partial<DevicesState> = {}): DevicesState => ({
  rows: [
    row(5, { adder: by(2) }),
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

const TEXT = "AXBhcmRuZXIubG9jYWw6NDQzM5f1c0mE2q";
const CODE = "7K2M-QX4T-9RWDE";
const PICTURE = new Uint8Array([137, 80, 78, 71]);
const entry = (step: EntryPage["step"], kind: "app" | "bot" = "app"): DevicesState =>
  state({ entry: { step, ...(step !== "open" && { device: { name: "iPhone", kind } }) } });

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
    confirmRemoval: call("confirmRemoval"),
    qr: call("qr"),
    openEntry: call("openEntry"),
    addEntry: call("addEntry"),
    leaveEntry: call("leaveEntry"),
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

/** The add page with its text given. */
async function adding(pane: DevicePane = "Devices"): Promise<Rig> {
  const made = rig();
  made.model.showAdd(pane);
  await made.last("openEntry").answer({ text: TEXT });
  return made;
}
/** The add page of a device that asks to join, its code typed. */
async function asked(code = CODE): Promise<Rig> {
  const made = await adding();
  made.model.apply(entry("asked"));
  made.model.type(code);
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

// MARK: the add

test("the add page asks a text, and the Devices one its QR code", async () => {
  const made = await adding();
  assert.equal(made.model.get().text, TEXT);
  assert.equal(made.last("qr").argument, TEXT);
  await made.last("qr").answer(PICTURE);
  assert.equal(made.model.get().qr, PICTURE);
  const bot = await adding("Bots");
  assert.equal(bot.of("qr").length, 0, "a bot's machine scans nothing");
});

test("a text refused or not given says so, and a code that cannot be drawn leaves the text", async () => {
  for (const [answer, line] of [
    [
      { refused: { is: "not-ready" } },
      "Pardner is still reading your devices. Try again in a moment.",
    ],
    [undefined, "Pardner could not do this. Try again."],
  ] as const) {
    const made = rig();
    made.model.showAdd("Devices");
    if (answer) await made.last("openEntry").answer(answer);
    else await made.last("openEntry").fail();
    assert.deepEqual([made.model.get().text, made.model.get().refusal], [undefined, line]);
  }
  const drawn = await adding();
  await drawn.last("qr").fail();
  assert.equal(drawn.model.get().text, TEXT);
});

test("leaving the add page drops its text, once; the list and a removal drop none", async () => {
  for (const [what, leave] of [
    ["Cancel", (made: Rig) => made.model.back()],
    ["the pane or the window left", (made: Rig) => made.model.leave()],
  ] as const) {
    const made = await adding();
    leave(made);
    assert.equal(made.of("leaveEntry").length, 1, what);
    assert.deepEqual([made.model.get().page, made.model.get().text], ["list", undefined], what);
    leave(made);
    assert.equal(made.of("leaveEntry").length, 1, what);
  }
  const removal = rig();
  removal.model.askRemoval(id(3), "Devices");
  removal.model.leave();
  assert.equal(removal.model.get().page, "remove", "a removal's page stays");
  removal.model.back();
  assert.equal(removal.of("leaveEntry").length, 0);
});

test("an answer for a page that was left is dropped", async () => {
  const made = rig();
  made.model.showAdd("Devices");
  const late = made.last("openEntry");
  made.model.back();
  await late.answer({ text: TEXT });
  assert.equal(made.model.get().text, undefined);
  made.model.showAdd("Devices");
  await made.last("openEntry").answer({ text: TEXT });
  const drawn = made.last("qr");
  made.model.renew();
  await drawn.answer(PICTURE);
  assert.equal(made.model.get().qr, undefined, "the code of the text before");
});

test("Add is sent once the typed text is a code, and once at a time", async () => {
  for (const typed of ["", "7K2M-QX4T", `${CODE}1`, "7K2M-QX4T-9RWDU"]) {
    const made = await asked(typed);
    assert.equal(canSend(made.model.get()), false, typed);
    made.model.add();
    assert.equal(made.of("addEntry").length, 0, typed);
  }
  const made = await asked("7k2m qx4t 9rwde");
  made.model.add();
  made.model.add();
  assert.equal(made.of("addEntry").length, 1);
  assert.equal(made.last("addEntry").argument, "7k2m qx4t 9rwde");
  assert.equal(canSend(made.model.get()), false);
  made.model.back();
  assert.equal(canAdd(made.model.get()), false, "the add that was asked will stand");
  await made.last("addEntry").answer({});
  assert.equal(canAdd(made.model.get()), true);
});

test("an add not taken says why, until something is typed, and nothing to a page left", async () => {
  for (const [refused, line] of [
    [{ is: "wrong-code" }, "This is not the code the new device shows."],
    [{ is: "ended" }, "This text has ended."],
    [{ is: "other-person" }, "The new device was made for another person. Make a new text."],
    [{ is: "already-added" }, "This device was already added once. Make a new text."],
    [{ is: "not-ready" }, "Pardner is still reading your devices. Try again in a moment."],
    [
      { is: "entry-pending" },
      "A change to your devices is still being confirmed. Try again in a moment.",
    ],
    [
      { is: "removal-running" },
      "Finish removing first. A device is being removed, and an add waits for it.",
    ],
    [
      { is: "failed", why: "no disk" },
      "The device could not be added: no disk. Try again in a moment.",
    ],
  ] as const) {
    const made = await asked();
    made.model.add();
    await made.last("addEntry").answer({ refused });
    assert.equal(made.model.get().refusal, line, refused.is);
    made.model.type("7");
    assert.equal(made.model.get().refusal, undefined);
  }
  const failed = await asked();
  failed.model.add();
  await failed.last("addEntry").fail();
  assert.equal(failed.model.get().refusal, "Pardner could not do this. Try again.");
  for (const act of [(made: Rig) => made.model.type("7"), (made: Rig) => made.model.back()]) {
    const made = await asked();
    made.model.add();
    act(made);
    await made.last("addEntry").answer({ refused: { is: "wrong-code" } });
    assert.equal(made.model.get().refusal, undefined);
  }
});

test("a text the link no longer holds is ended, as after the link started again", async () => {
  const made = rig();
  made.model.showAdd("Devices");
  assert.equal(stepOf(made.model.get()), "open", "the text is awaited");
  made.model.apply(entry("open"));
  await made.last("openEntry").answer({ text: TEXT });
  assert.equal(stepOf(made.model.get()), "open");
  made.model.apply(entry("asked"));
  made.model.apply(state()); // the new process holds no page
  assert.equal(stepOf(made.model.get()), "ended");
  made.model.renew();
  assert.equal(stepOf(made.model.get()), "open", "the new one is awaited");
});

test("a line about an add goes when the step changes, and stays while it does not", async () => {
  const made = await asked();
  made.model.add();
  await made.last("addEntry").answer({ refused: { is: "wrong-code" } });
  made.model.apply(entry("asked"));
  assert.equal(made.model.get().refusal, "This is not the code the new device shows.");
  made.model.apply(entry("ended"));
  assert.equal(made.model.get().refusal, undefined);
});

test("a new one starts with no code typed and no line", async () => {
  const made = await asked();
  made.model.add();
  await made.last("addEntry").answer({ refused: { is: "ended" } });
  made.model.renew();
  const now = made.model.get();
  assert.deepEqual([now.page, now.text, now.code, now.refusal], ["add", undefined, "", undefined]);
  assert.equal(made.of("openEntry").length, 2);
  assert.equal(made.of("leaveEntry").length, 0, "the link replaces its page");
});

test("each moment of the page has its title and its line", () => {
  const words = (devices: DevicesState, owner: DevicePane = "Devices") =>
    entryWords(devices, owner, stepOf({ devices }));
  assert.deepEqual(words(state()), {
    title: "Add a device",
    lead: "Open Pardner on the new device. Scan this with an iPhone, or paste the text on a Mac.",
  });
  assert.deepEqual(words(entry("open"), "Bots"), {
    title: "Add a bot",
    lead: "Run pardner setup on the bot's machine and paste this text there.",
  });
  for (const [devices, title, lead] of [
    [entry("asked"), "“iPhone” wants to join", "It is an app. Type the code it shows."],
    [entry("asked", "bot"), "“iPhone” wants to join", "It is a bot. Type the code it shows."],
    [entry("adding"), "Adding “iPhone”", undefined],
    [entry("added"), "“iPhone” is added", "It reads everything you can read."],
    [entry("added", "bot"), "“iPhone” is added", undefined],
    [entry("connected"), "“iPhone” is added and connected", "It reads everything you can read."],
    [entry("not-added"), "“iPhone” was not added", "Your devices changed meanwhile."],
    [entry("ended"), "This text has ended", "A text works for one hour."],
  ] as const)
    assert.deepEqual(words(devices), { title, ...(lead && { lead }) }, title);
  const notice = { is: "add-refused", subject: { ...SUBJECT, label: "iPhone" } } as const;
  assert.equal(
    words({ ...entry("not-added"), notice }).lead,
    "The log refused the entry. If the device shows in the list, it was added.",
  );
  const other = { is: "remove-refused", subject: { ...SUBJECT, label: "iPhone" } } as const;
  assert.equal(
    words({ ...entry("not-added"), notice: other }).lead,
    "Your devices changed meanwhile.",
  );
  const unsent = { is: "entry-invalid", subject: { is: "unknown" } } as const;
  assert.equal(
    words({ ...entry("not-added"), notice: unsent }).lead,
    "A change to this device could not be sent.",
  );
  const hidden = state({ entry: { step: "asked", device: { name: "a\u202eb", kind: "app" } } });
  assert.ok(!words(hidden).title.includes("\u202e"));
});

test("a pending add shows its line, which follows the link's state", () => {
  assert.equal(addingNote(state()), undefined);
  assert.deepEqual(addingNote(state({ pendingEntry: true, pendingAddName: "Laptop" })), {
    lead: "Adding this device",
    name: "Laptop",
  });
  assert.deepEqual(addingNote(state({ pendingEntry: true })), { lead: "Adding a device" });
});

test("an add during a removal shows its progress, and a removal's entry does not", () => {
  const during = state({ pendingEntry: true, removing: [id(3)], pendingAddName: "Laptop" });
  assert.equal(addingNote(during)?.name, "Laptop");
  assert.equal(addingNote(state({ pendingEntry: true, removing: [id(3)] })), undefined);
});

test("Add opens only when the link would take it", () => {
  const pending = rig(state({ pendingEntry: true }));
  pending.model.showAdd("Devices");
  assert.equal(pending.model.get().page, "list");
  const quiet = rig();
  quiet.model.showAdd("Devices");
  assert.equal(quiet.model.get().page, "add");
});

test("an add page of one pane does not show in the other", async () => {
  const made = await adding("Devices");
  assert.equal(pageIn(made.model.get(), "Devices"), "add");
  assert.equal(pageIn(made.model.get(), "Bots"), "list");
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
