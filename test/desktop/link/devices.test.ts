/**
 * The devices of a person and the bots' notes on the link's controller (device pairing design 3.3,
 * 3.4, 3.6, 3.9, 3.10): the list, the add with its pending entry and the removal act.
 * The connection is a stand-in; the entries and the pairing
 * strings are the package's own. The join's cases are `pairing-setup` and `pairing-launch`'s, the
 * list's mapping is `devices-state`'s, and the real relay is `relay-devices`'s.
 */
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Built } from "../../../app/link/connection.ts";
import { readDeviceEntry, type SignedEntry } from "../../../src/protocol/device-builders.ts";
import {
  A,
  ADD_A1,
  ADD_A2,
  ADD_B2,
  ADD_S3,
  ADD_X1,
  B,
  BAD_NAME_STRING,
  BOT,
  type DevicesRig,
  effect,
  logOne,
  logThree,
  logTwo,
  ME,
  me,
  PERSON_ID,
  paired,
  REM_A3,
  REM_B4,
  type Row,
  reading,
  rowA,
  S,
  shortOf,
  stringOf,
  X,
} from "./devices-rig.ts";
import { launched, RELAY_KEY, refused, rest, rig } from "./pairing-rig.ts";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const built = (entry: SignedEntry): Built => ({ is: "built", entry });
const gate = () => {
  let open!: () => void;
  const held = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { held, open };
};

const inspect = async (r: DevicesRig, pairingString: string) =>
  await r.table["devices:inspect"]({ pairingString }, 1);
/** The token of a string that passes the checks. */
async function token(r: DevicesRig, text = stringOf(A)): Promise<string> {
  const shown = await inspect(r, text);
  assert.ok(shown.is === "candidate", JSON.stringify(shown));
  return shown.token;
}
const confirm = async (r: DevicesRig, t: string) =>
  await r.table["devices:confirm-add"]({ token: t }, 1);
const removal = async (r: DevicesRig, chosen: string[], clicked = chosen[0] ?? A.hex) =>
  await r.table["devices:confirm-removal"]({ chosen, clicked }, 1);
const refusal = (is: string) => ({ refused: { is } });

// MARK: the list (3.9)

test("a device name the link shows replaces the label in the list, and leaving shows it again", async () => {
  const r = await reading(paired(), logThree());
  const names = (name: string | null) => ({
    do: "names" as const,
    names: [{ kind: 16, target: A.id, name }],
  });
  const labelOfA = () => r.list().rows.find((row) => row.id === A.hex)?.label;
  await r.read(names("Mac Studio"));
  assert.equal(labelOfA(), "Mac Studio");
  await r.read(names(null));
  assert.equal(labelOfA(), "Studio Mac");
});

test("the time this Mac first read an add is kept and never moves", async (t) => {
  let now = 5_000_000;
  t.mock.method(Date, "now", () => now);
  const r = await reading(paired(), logTwo());
  assert.equal(r.stored().seen[A.hex], 5_000);
  now = 9_000_000;
  await r.read(logThree());
  assert.deepEqual(
    r.list().rows.map((row) => row.seenAt),
    [9_000_000, 5_000_000, 5_000_000],
  );
  assert.equal(r.list().seenTogether, true, "two adds first read in one go");
  assert.equal(r.stored().seen[B.hex], 9_000);
});

test("adds first read in one log read are seen at one moment, though the clock moves", async (t) => {
  let now = 5_000_000;
  t.mock.method(Date, "now", () => now++);
  const r = await reading(paired(), logTwo());
  await r.read(logThree());
  assert.equal(r.list().seenTogether, true);
});

test("this Mac's device id is recorded from the log that lists it", async () => {
  const r = await reading(paired(), logTwo());
  assert.equal(hex(r.stored().device as Uint8Array), ME.hex);
});

test("a log that does not list this Mac as active records no id", async () => {
  const r = await reading(paired(), effect(2, ADD_A1, [{ ...me, active: false }, rowA]));
  assert.equal(r.stored().device, undefined);
});

test("the three values for a new device are the relay, its key and the person", async () => {
  const unlaunched = rig({ keys: true, state: paired() });
  assert.equal(await unlaunched.table["devices:handoff"](null, 1), null);
  const r = await reading();
  assert.deepEqual(await r.table["devices:handoff"](null, 1), {
    relayAddress: "relay.example:8443",
    relayKey: hex(RELAY_KEY),
    person: hex(PERSON_ID),
  });
  await r.stop();
});

// MARK: a bot's note and avatar

const bots = (a: Partial<Row> = {}, b: Partial<Row> = {}) =>
  logThree({ a: { kind: "bot", ...a }, b: { kind: "bot", ...b } });
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
const note = async (
  r: DevicesRig,
  bot: string,
  fields: { name?: string; description?: string; avatar?: "remove" | Uint8Array } = {},
) => await r.table["bots:set-note"]({ bot, ...fields } as never, 1);
const stranger = "09".repeat(32);

/** A data folder that holds the pairing and these avatars before the app starts. */
async function withAvatars(...bots: string[]) {
  const first = await launched({ keys: true, state: paired() });
  for (const bot of bots) first.core.stores().pairing.setAvatar(bot, png);
  await first.stop();
  return first.data;
}
const avatarFile = (data: string, bot: string) => join(data, "pairing", "avatars", bot);

test("the notes and the avatars are told at launch, before the log is read", async () => {
  const data = await withAvatars(A.hex);
  const notes = { [A.hex]: { name: "Mini", description: "In the study" } };
  const r = await reading(paired({ bots: notes }), undefined, data);
  assert.deepEqual(r.list().rows, []);
  assert.deepEqual(r.list().notes, notes);
  assert.deepEqual(r.list().avatars, { [A.hex]: png });
});

test("a note is saved and told, replaced by the next, and gone when both fields are", async () => {
  const r = await reading(paired(), bots());
  assert.equal(await note(r, A.hex, { name: "Mini", description: "In the study" }), "saved");
  assert.deepEqual(r.stored().bots, { [A.hex]: { name: "Mini", description: "In the study" } });
  assert.equal(r.list().notes[A.hex]?.name, "Mini");
  assert.equal(await note(r, A.hex, { description: "Only a line" }), "saved");
  assert.deepEqual(r.stored().bots, { [A.hex]: { description: "Only a line" } });
  assert.equal(await note(r, A.hex), "saved");
  assert.deepEqual(r.stored().bots, {});
  assert.deepEqual(r.list().notes, {});
});

test("a note is refused before the log is read, and for what is no active bot", async () => {
  const r = await reading();
  assert.equal(await note(r, A.hex, { name: "Mini" }), "not-ready");
  await r.read(bots({}, { active: false }));
  for (const bot of [ME.hex, B.hex, stranger])
    assert.equal(await note(r, bot, { name: "Mini", avatar: png }), "not-a-bot", bot);
  assert.deepEqual(r.stored().bots, {});
  assert.deepEqual(r.list().avatars, {});
});

test("only the notes and avatars of bots the log lists as inactive are removed", async () => {
  const data = await withAvatars(A.hex, B.hex, stranger);
  const notes = {
    [A.hex]: { name: "Mini" },
    [B.hex]: { name: "Gone" },
    [stranger]: { description: "Not in the log" },
  };
  const r = await reading(paired({ bots: notes }), undefined, data);
  assert.equal(existsSync(avatarFile(data, B.hex)), true, "no log read: nothing is removed");
  await r.read(bots({}, { active: false }));
  const left = [A.hex, stranger].sort();
  assert.deepEqual(Object.keys(r.stored().bots).sort(), left);
  assert.deepEqual(Object.keys(r.list().notes).sort(), left);
  assert.deepEqual(Object.keys(r.list().avatars).sort(), left);
  assert.equal(existsSync(avatarFile(data, B.hex)), false);
  assert.equal(existsSync(avatarFile(data, A.hex)), true);
});

test("an avatar the app never loaded goes with its bot too", async () => {
  const r = await reading();
  r.core.stores().pairing.setAvatar(B.hex, png);
  await r.read(bots({}, { active: false }));
  assert.equal(existsSync(avatarFile(r.data, B.hex)), false);
});

test("an avatar that cannot be removed stays hidden and goes at the next write", async (t) => {
  const data = await withAvatars(B.hex);
  const folder = join(data, "pairing", "avatars");
  chmodSync(folder, 0o500);
  t.after(() => existsSync(folder) && chmodSync(folder, 0o700));
  const r = await reading(paired(), bots({}, { active: false }), data);
  assert.equal(r.phase().is, "paired", "a file that stays is no fault of the pairing");
  assert.equal(existsSync(avatarFile(data, B.hex)), true);
  assert.deepEqual(r.list().avatars, {});
  chmodSync(folder, 0o700);
  assert.equal(await note(r, A.hex, { name: "Mini" }), "saved");
  assert.equal(existsSync(avatarFile(data, B.hex)), false);
});

test("an avatar alone is kept, told and removed, and writes no pairing", async () => {
  const r = await reading(paired(), bots());
  const file = join(r.data, "pairing", "pairing.json");
  const before = readFileSync(file, "utf8");
  assert.equal(await note(r, A.hex, { avatar: png }), "saved");
  assert.deepEqual(r.core.stores().pairing.avatars(), { [A.hex]: png });
  assert.deepEqual(r.list().avatars, { [A.hex]: png });
  assert.equal(readFileSync(file, "utf8"), before);
  assert.equal(await note(r, A.hex, { avatar: "remove" }), "saved");
  assert.deepEqual(r.core.stores().pairing.avatars(), {});
  assert.deepEqual(r.list().avatars, {});
});

test("a note and an avatar are saved together, and an edit without one keeps it", async () => {
  const r = await reading(paired(), bots());
  assert.equal(await note(r, A.hex, { name: "Mini", avatar: png }), "saved");
  assert.equal(await note(r, A.hex, { name: "Den" }), "saved");
  assert.deepEqual(r.core.stores().pairing.avatars(), { [A.hex]: png });
  assert.deepEqual(r.stored().bots, { [A.hex]: { name: "Den" } });
});

test("a failed avatar write is not saved, and leaves the note and the pairing alone", async () => {
  const r = await reading(paired(), bots());
  writeFileSync(join(r.data, "pairing", "avatars"), "a file where the folder goes");
  assert.equal(await note(r, A.hex, { name: "Mini", avatar: png }), "not-saved");
  assert.deepEqual(r.stored().bots, {});
  assert.equal(r.phase().is, "paired");
  assert.deepEqual(r.list().notes, {});
});

test("a failed note write after a written avatar keeps the avatar", async () => {
  const r = await reading(paired(), bots());
  const file = join(r.data, "pairing", "pairing.json");
  rmSync(file);
  mkdirSync(file); // the rename onto it fails
  assert.equal(await note(r, A.hex, { name: "Mini", avatar: png }), "not-saved");
  assert.deepEqual(r.core.stores().pairing.avatars(), { [A.hex]: png });
  assert.deepEqual(r.list().avatars, { [A.hex]: png });
  assert.equal(r.phase().is, "fault");
});

for (const keepingPairing of [false, true]) {
  test(`an erase drops the avatars and the list, ${keepingPairing ? "keeping" : "without"} the pairing file`, async () => {
    const data = await withAvatars(A.hex);
    const r = await reading(paired({ bots: { [A.hex]: { name: "Mini" } } }), bots(), data);
    await r.core.eraseAll({ keepingPairing });
    assert.equal(existsSync(join(data, "pairing", "avatars")), false);
    const { rows, notes, avatars } = r.list();
    assert.deepEqual({ rows, notes, avatars }, { rows: [], notes: {}, avatars: {} });
    assert.equal(r.pairingFile(), keepingPairing);
  });
}

// MARK: a bot's card: the edits that wait for the bot

const setCard = async (r: DevicesRig, bot: string, fields: object = {}) =>
  await r.table["bots:set-card"]({ bot, ...fields } as never, 1);
const settled = async (r: DevicesRig, bot: string, sent: object = {}) =>
  await r.table["bots:card-settled"]({ bot, ...sent } as never, 1);
const cardsFile = (data: string) => join(data, "pairing", "cards.json");
const png2 = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 4, 5]);

test("a card edit is kept in cards.json, told, merged with the next and read back at the next launch; the pairing is not written", async () => {
  const r = await reading(paired(), bots());
  const file = join(r.data, "pairing", "pairing.json");
  const before = readFileSync(file, "utf8");
  assert.equal(await setCard(r, A.hex, { name: "Rosie" }), "saved");
  assert.equal(await setCard(r, A.hex, { picture: png, description: null }), "saved");
  assert.equal(await setCard(r, A.hex, { name: "Rose" }), "saved");
  const kept = { [A.hex]: { name: "Rose", description: null, picture: png } };
  assert.deepEqual(r.list().cards, kept);
  assert.equal(await setCard(r, A.hex, { picture: null }), "saved");
  assert.deepEqual(r.list().cards, { [A.hex]: { ...kept[A.hex], picture: null } });
  assert.equal(readFileSync(file, "utf8"), before);
  assert.deepEqual(r.list().avatars, {}, "the old copy is not the pending edits'");
  await r.stop();
  const again = await reading(paired(), undefined, r.data);
  assert.deepEqual(again.list().cards, { [A.hex]: { ...kept[A.hex], picture: null } });
});

test("a card edit and its settling are refused before the log is read, and for what is no active bot", async () => {
  const r = await reading();
  assert.equal(await setCard(r, A.hex, { name: "Rosie" }), "not-ready");
  assert.equal(await settled(r, A.hex), "not-ready");
  await r.read(bots({}, { active: false }));
  for (const bot of [ME.hex, B.hex, stranger]) {
    assert.equal(await setCard(r, bot, { name: "Rosie" }), "not-a-bot", bot);
    assert.equal(await settled(r, bot), "not-a-bot", bot);
  }
  assert.deepEqual(r.list().cards, {});
  assert.equal(existsSync(cardsFile(r.data)), false);
});

test("settling clears the pending fields still equal to what was sent, and the Mac's old copy", async () => {
  const data = await withAvatars(A.hex);
  const notes = { [A.hex]: { name: "Mini", description: "In the study" } };
  const r = await reading(paired({ bots: notes }), bots(), data);
  assert.equal(await setCard(r, A.hex, { name: "Rosie", picture: png2 }), "saved");
  // The picture changed after the request left: it stays pending.
  assert.equal(await settled(r, A.hex, { name: "Rosie", picture: png }), "saved");
  assert.deepEqual(r.list().cards, { [A.hex]: { picture: png2 } });
  assert.deepEqual(r.list().notes, {});
  assert.deepEqual(r.list().avatars, {});
  assert.deepEqual(r.stored().bots, {});
  assert.equal(existsSync(avatarFile(data, A.hex)), false);
  assert.equal(await settled(r, A.hex, { picture: png2 }), "saved");
  assert.deepEqual(r.list().cards, {});
  assert.equal(existsSync(cardsFile(data)), false);
});

test("a removal is settled like a value, and a settling with nothing sent clears the old copy alone", async () => {
  const data = await withAvatars(A.hex);
  const r = await reading(paired({ bots: { [A.hex]: { name: "Mini" } } }), bots(), data);
  assert.equal(await settled(r, A.hex), "saved");
  assert.deepEqual([r.list().notes, r.list().avatars], [{}, {}]);
  assert.equal(await setCard(r, A.hex, { description: null }), "saved");
  assert.equal(await settled(r, A.hex), "saved");
  assert.deepEqual(r.list().cards, { [A.hex]: { description: null } });
  assert.equal(await settled(r, A.hex, { description: null }), "saved");
  assert.deepEqual(r.list().cards, {});
});

test("a removed bot's pending edit shows nowhere, and leaves cards.json at the pairing's next write", async () => {
  const r = await reading(paired(), bots());
  assert.equal(await setCard(r, A.hex, { name: "Rosie" }), "saved");
  assert.equal(await setCard(r, B.hex, { name: "Gone" }), "saved");
  await r.read(bots({}, { active: false }));
  assert.deepEqual(r.list().cards, { [A.hex]: { name: "Rosie" } });
  assert.equal(await note(r, A.hex, { name: "Mini" }), "saved");
  await r.stop();
  const again = await reading(paired(), undefined, r.data);
  assert.deepEqual(again.list().cards, { [A.hex]: { name: "Rosie" } });
});

for (const keepingPairing of [false, true]) {
  test(`an erase drops the pending card edits, ${keepingPairing ? "keeping" : "without"} the pairing file`, async () => {
    const r = await reading(paired(), bots());
    assert.equal(await setCard(r, A.hex, { name: "Rosie" }), "saved");
    await r.core.eraseAll({ keepingPairing });
    assert.equal(existsSync(cardsFile(r.data)), false);
    assert.deepEqual(r.list().cards, {});
  });
}

test("a cards.json that does not read holds no edit, and one bad entry or field drops alone", async () => {
  const first = await reading(paired(), bots());
  assert.equal(await setCard(first, A.hex, { name: "Rosie" }), "saved");
  await first.stop();
  for (const content of ["", "not json", "[]", '{"version":2,"bots":{}}', '{"version":1}']) {
    writeFileSync(cardsFile(first.data), content);
    const r = await reading(paired(), undefined, first.data);
    assert.deepEqual(r.list().cards, {}, content);
    assert.equal(r.phase().is, "paired");
    await r.stop();
  }
  const bad = { name: 7, description: "d", picture: "zz" };
  writeFileSync(
    cardsFile(first.data),
    JSON.stringify({ version: 1, bots: { [A.hex]: bad, short: { name: "x" }, [B.hex]: 3 } }),
  );
  const r = await reading(paired(), undefined, first.data);
  assert.deepEqual(r.list().cards, { [A.hex]: { description: "d" } });
});

test("a card edit that cannot be written is not saved, and nothing is told of it", async () => {
  const r = await reading(paired(), bots());
  mkdirSync(cardsFile(r.data)); // the rename onto it fails
  assert.equal(await setCard(r, A.hex, { name: "Rosie" }), "not-saved");
  assert.deepEqual(r.list().cards, {});
  assert.equal(r.phase().is, "paired");
});

test("a save asked while an add waits for the link keeps both", async () => {
  const r = await reading(paired(), logTwo({ kind: "bot" }));
  const t = await token(r, stringOf(B));
  const held = gate();
  r.link().buildGate = held.held;
  r.link().built = [built(ADD_B2)];
  const added = confirm(r, t);
  const saved = note(r, A.hex, { name: "Mini" });
  await r.handled();
  assert.deepEqual(r.stored().bots, {}, "the save waits for the add: one queue");
  held.open();
  assert.deepEqual(await added, {});
  assert.equal(await saved, "saved");
  assert.deepEqual(r.stored().pending, ADD_B2);
  assert.equal(r.stored().labels[B.hex], "Studio Mac");
  assert.equal(r.stored().bots[A.hex]?.name, "Mini");
});

// MARK: the checks before the confirmation (3.4)

test("a pasted string is checked and shown with its kind, name and short form", async () => {
  const r = await reading(paired(), logTwo());
  const shown = await inspect(r, `  ${stringOf(B)}\n`);
  assert.ok(shown.is === "candidate");
  const { token: t, ...rest } = shown;
  assert.ok(t.length > 0 && t.length <= 64);
  assert.deepEqual(rest, {
    is: "candidate",
    kind: "app",
    name: "Studio Mac",
    shortForm: shortOf(B),
  });
  assert.equal(r.link().submitted, 0);
  assert.equal(r.link().builds.at(-1)?.act, "check");
});

test("each string that cannot be added is refused with its own word", async () => {
  const r = await reading();
  const is = async (text: string) => {
    const shown = await inspect(r, text);
    return shown.is === "refused" ? shown.refusal : shown;
  };
  assert.deepEqual(await is(stringOf(A)), { is: "not-ready" }, "the log is not read yet");
  await r.read(logTwo());
  assert.deepEqual(await is("not hex at all"), { is: "not-a-pairing-string" });
  assert.deepEqual(await is(BAD_NAME_STRING), { is: "bad-name" });
  for (const [why, refused] of [
    ["proof", { is: "other-person" }],
    ["named", { is: "already-added" }],
    ["busy", { is: "not-ready" }],
    ["bad-input", { is: "failed", why: "the system's cryptography refused a value" }],
  ] as const) {
    r.link().checked = { is: "refused", why };
    assert.deepEqual(await is(stringOf(A)), refused, why);
  }
  r.link().checked = { is: "ended" };
  assert.deepEqual(await is(stringOf(A)), { is: "not-ready" });
  assert.equal(r.link().submitted, 0);
});

for (const [name, gone] of [
  ["this Mac was removed", async (r: DevicesRig) => await r.read(refused(1))],
  [
    "another connection reads the log",
    async (r: DevicesRig) => {
      await r.table["pairing:change-relay"]({ address: "other.example:8443" }, 1);
      await r.read(logTwo());
    },
  ],
] as const) {
  test(`a string whose check is answered after ${name} is not offered`, async () => {
    const r = await reading(paired(), logTwo());
    const held = gate();
    r.link().buildGate = held.held;
    const shown = inspect(r, stringOf(B));
    await r.handled();
    await gone(r);
    held.open();
    assert.deepEqual(await shown, { is: "refused", refusal: { is: "not-ready" } });
  });
}

test("a token the link does not hold adds nothing and says to paste again", async () => {
  const r = await reading(paired(), logTwo());
  assert.deepEqual(await confirm(r, "nothing"), {
    refused: { is: "failed", why: "the pairing string is no longer held: paste it again" },
  });
  assert.equal(r.link().builds.length, 0);
});

test("the link keeps the newest eight strings it showed", async () => {
  const r = await reading(paired(), logTwo());
  const first = await token(r, stringOf(B));
  const second = await token(r, stringOf(B));
  for (let i = 0; i < 7; i++) await token(r, stringOf(B));
  assert.match(JSON.stringify(await confirm(r, first)), /no longer held/);
  r.link().built = [built(ADD_B2)];
  assert.deepEqual(await confirm(r, second), {});
});

// MARK: adding (3.6)

test("a confirmed add is written pending with its label before it is sent", async () => {
  const r = await reading(paired(), logTwo());
  const t = await token(r, stringOf(X));
  r.link().built = [built(ADD_X1)];
  let onDisk: ReturnType<DevicesRig["load"]>;
  r.link().onSubmit = () => {
    onDisk = r.load();
  };
  assert.deepEqual(await confirm(r, t), {});
  assert.deepEqual(onDisk?.pending, ADD_X1);
  assert.equal(onDisk?.labels[X.hex], "Studio Mac");
  assert.deepEqual(r.link().sent, [{ kind: 1, signed: ADD_X1.signed, sig: ADD_X1.sig }]);
  assert.equal(r.link().builds.at(-1)?.act, "add");
  assert.equal(r.list().pendingEntry, true);
  assert.equal(r.list().pendingAddName, "Studio Mac");
});

test("a pending add shows its name from the store once the log is read; a removal's shows none", async () => {
  const state = paired({ pending: ADD_A1, labels: { [A.hex]: "Studio Mac" } });
  const r = await reading(state, logOne());
  assert.equal(r.list().pendingAddName, "Studio Mac");
  assert.equal(r.list().pendingEntry, true);
  const other = await reading(paired({ pending: REM_A3 }), logThree());
  assert.equal(other.list().pendingEntry, true);
  assert.equal(other.list().pendingAddName, undefined);
});

test("an accepted entry stays pending until the log holds it, and is not sent twice", async () => {
  const r = await reading(paired(), logTwo());
  r.link().built = [built(ADD_B2)];
  assert.deepEqual(await confirm(r, await token(r, stringOf(B))), {});
  await r.read(rest(), logTwo());
  assert.equal(r.link().submitted, 1);
  assert.deepEqual(r.stored().pending, ADD_B2);
  await r.read(logThree());
  assert.equal(r.stored().pending, undefined);
  assert.equal(r.list().pendingEntry, false);
  assert.equal(r.stored().labels[B.hex], "Studio Mac");
});

test("an add waits for the pending entry", async () => {
  const r = await reading(paired(), logTwo());
  const t = await token(r, stringOf(B));
  r.link().built = [built(ADD_B2)];
  assert.deepEqual(await confirm(r, t), {});
  assert.deepEqual(await confirm(r, t), refusal("entry-pending"));
  assert.equal(r.link().builds.filter((b) => b.act === "add").length, 1);
});

test("two adds at once take turns", async () => {
  const r = await reading(paired(), logTwo());
  const t = await token(r, stringOf(B));
  const held = gate();
  r.link().buildGate = held.held;
  r.link().built = [built(ADD_B2), built(ADD_X1)];
  const first = confirm(r, t);
  const second = confirm(r, t);
  await r.handled();
  held.open();
  assert.deepEqual(await first, {});
  assert.deepEqual(await second, refusal("entry-pending"));
  assert.equal(r.link().submitted, 1);
});

test("a relay that answers position is rebuilt for once the log moved", async () => {
  const r = await reading(paired(), logOne());
  r.link().built = [built(ADD_A1), built(ADD_A2)];
  r.link().submitAnswers = [2];
  assert.deepEqual(await confirm(r, await token(r)), {});
  await r.read(rest());
  assert.equal(r.link().submitted, 1, "the log it holds is not here yet");
  await r.read(effect(2, ADD_X1, [me, { of: X, by: ME, position: 1 }]));
  assert.equal(r.link().submitted, 2);
  assert.deepEqual(r.link().sent[1]?.signed, ADD_A2.signed);
  assert.deepEqual(r.stored().pending, ADD_A2);
  const kept = readDeviceEntry(r.core.platform(), ADD_A1.signed);
  assert.ok(kept.ok && kept.value.kind === "add");
  const adds = r.link().builds.filter((b) => b.act === "add");
  assert.equal(adds.length, 2);
  assert.deepEqual(adds[1], { act: "add", device: kept.value.keys, proof: kept.value.proof });
});

test("a refused add is dropped with a notice that names the device", async () => {
  const r = await reading(paired(), logTwo());
  r.link().built = [built(ADD_B2)];
  r.link().submitAnswers = [1];
  await confirm(r, await token(r, stringOf(B)));
  assert.deepEqual(r.list().notice, {
    is: "add-refused",
    subject: { is: "label", label: "Studio Mac", kind: "app", id: B.hex },
  });
  assert.equal(r.stored().pending, undefined);
  assert.equal(r.list().pendingEntry, false);
});

for (const [answer, is] of [
  [1, "add-refused"],
  ["invalid", "entry-invalid"],
] as const) {
  test(`a bot's ${is} notice names its kind`, async () => {
    const r = await reading(paired(), logTwo());
    const bytes = stringOf(BOT);
    r.link().built = [built(ADD_B2)]; // any real add stands for the one built
    r.link().submitAnswers = [answer];
    await confirm(r, await token(r, bytes));
    // The entry names B: the string's kind is what the notice has when the log lists none.
    assert.deepEqual(r.list().notice, {
      is,
      subject: { is: "label", label: "Studio Mac", kind: "bot", id: B.hex },
    });
  });
}

test("a submit answered removed means this device was removed", async () => {
  const r = await reading(paired(), logTwo());
  r.link().built = [built(ADD_B2)];
  r.link().submitAnswers = [5];
  assert.deepEqual(await confirm(r, await token(r, stringOf(B))), {});
  assert.deepEqual(r.phase(), { is: "removed" });
  assert.equal(r.link().stopped, true);
});

test("a pending entry the log holds is dropped at launch", async () => {
  const r = await reading(paired({ pending: ADD_A1 }), logThree({ b: { active: false } }));
  assert.equal(r.stored().pending, undefined);
  assert.equal(r.link().submitted, 0);
});

test("a pending entry the log does not hold is sent again with the same bytes", async () => {
  const r = await reading(paired({ pending: ADD_A1 }), logOne());
  assert.deepEqual(r.link().sent, [{ kind: 1, signed: ADD_A1.signed, sig: ADD_A1.sig }]);
  assert.equal(r.link().builds.length, 0);
});

test("a pending entry whose position is taken is rebuilt", async () => {
  const first = await reading(paired({ pending: ADD_A1 }));
  first.link().built = [built(ADD_A2)];
  await first.read(effect(2, ADD_X1, [me, { of: X, by: ME, position: 1 }]));
  assert.deepEqual(first.link().sent[0]?.signed, ADD_A2.signed);
  assert.deepEqual(first.stored().pending, ADD_A2);
});

test("a pending add the log can no longer take is dropped with a notice", async () => {
  const r = await reading(paired({ pending: ADD_A1 }));
  r.link().built = [{ is: "refused", why: "named" }];
  await r.read(effect(2, ADD_X1, [me, { of: X, by: ME, position: 1 }]));
  assert.equal(r.stored().pending, undefined);
  assert.equal(r.list().notice?.is, "add-refused");
  assert.equal(r.link().submitted, 0);
});

test("pending bytes that read as no entry are dropped", async () => {
  const pending = { ...ADD_A1, signed: new Uint8Array([1, 2, 3]) };
  const r = await reading(paired({ pending }), logOne());
  assert.equal(r.stored().pending, undefined);
  assert.equal(r.link().submitted, 0);
});

test("a platform that fails keeps the pending entry", async (t) => {
  const r = await reading(paired({ pending: ADD_A1 }));
  t.mock.method(r.core.platform(), "sha256", () => {
    throw new Error("no hash");
  });
  await r.read(logOne());
  assert.deepEqual(r.stored().pending, ADD_A1);
  assert.equal(r.link().submitted, 0);
});

test("an add that waits on the link writes nothing after Pair again", async () => {
  const r = await reading(paired(), logTwo());
  const t = await token(r, stringOf(B));
  const held = gate();
  r.link().buildGate = held.held;
  r.link().built = [built(ADD_B2)];
  const added = confirm(r, t);
  await r.handled();
  await r.read(refused(1));
  assert.deepEqual(r.phase(), { is: "removed" });
  const again = r.table["pairing:pair-again"](null, 1);
  await r.handled();
  held.open();
  await added;
  assert.equal(await again, true);
  assert.equal(r.pairingFile(), false);
  assert.deepEqual(r.phase(), { is: "unpaired" });
});

for (const act of ["confirm-add", "confirm-removal"] as const) {
  test(`a ${act} that waits on the link writes nothing once the app quits`, async () => {
    const r = await reading(paired(), logThree());
    const t = await token(r, stringOf(X));
    const held = gate();
    r.link().buildGate = held.held;
    r.link().built = [built(act === "confirm-add" ? ADD_X1 : REM_A3)];
    const asked = act === "confirm-add" ? confirm(r, t) : removal(r, [A.hex]);
    await r.handled();
    const file = join(r.data, "pairing", "pairing.json");
    const before = readFileSync(file, "utf8");
    const stopped = r.stop();
    held.open();
    await asked;
    await stopped;
    assert.equal(readFileSync(file, "utf8"), before);
    assert.equal(r.link().submitted, 0);
  });
}

test("every devices request answers before the launch and after the stop", async () => {
  const unlaunched = rig({ keys: true, state: paired() });
  const r = await reading(paired(), logThree());
  const t = await token(r, stringOf(X));
  await r.stop();
  for (const table of [unlaunched.table, r.table]) {
    assert.deepEqual(await table["devices:inspect"]({ pairingString: "x" }, 1), {
      is: "refused",
      refusal: { is: "not-ready" },
    });
    assert.deepEqual(await table["devices:confirm-add"]({ token: t }, 1), refusal("not-ready"));
    assert.deepEqual(
      await table["devices:confirm-removal"]({ chosen: [A.hex], clicked: A.hex }, 1),
      {
        refused: "not-ready",
      },
    );
    assert.equal(await table["bots:set-note"]({ bot: A.hex } as never, 1), "not-ready");
  }
});

test("a failure of the platform while a string is read is answered, not thrown", async (t) => {
  const r = await reading(paired(), logTwo());
  const text = stringOf(B);
  t.mock.method(r.core.platform(), "sha256", () => {
    throw new Error("no hash");
  });
  assert.deepEqual(await inspect(r, text), {
    is: "refused",
    refusal: { is: "failed", why: "an unexpected error (Error)" },
  });
});

for (const answer of ["unanswered", "busy", "ended", 3] as const) {
  test(`a submit answered ${answer} keeps the entry, which goes again at the next rest`, async () => {
    const r = await reading(paired(), logTwo());
    r.link().built = [built(ADD_B2)];
    r.link().submitAnswers = [answer];
    assert.deepEqual(await confirm(r, await token(r, stringOf(B))), {});
    assert.deepEqual(r.stored().pending, ADD_B2);
    assert.equal(r.list().notice, undefined);
    await r.read(rest());
    assert.equal(r.link().submitted, 2);
    assert.deepEqual(r.link().sent[1], r.link().sent[0]);
  });
}

test("an add that cannot be written answers so and sends nothing", async (t) => {
  const r = await reading(paired(), logTwo());
  const added = await token(r, stringOf(B));
  r.link().built = [built(ADD_B2)];
  const folder = join(r.data, "pairing");
  chmodSync(folder, 0o500);
  t.after(() => chmodSync(folder, 0o700));
  assert.deepEqual(await confirm(r, added), {
    refused: { is: "failed", why: "the pairing could not be written" },
  });
  assert.equal(r.link().submitted, 0);
  assert.equal(r.phase().is, "fault");
});

test("a removal's entry whose position is taken is built again, and waits while the link is busy", async () => {
  const state = paired({ pending: REM_A3, removal: { devices: [A.id], length: 3, left: [] } });
  const r = await reading(state);
  const extra = [{ of: S, by: ME, position: 3 }];
  const taken = () => logThree({ extra, length: 4, last: ADD_S3 });
  await r.read(taken());
  assert.deepEqual(r.stored().pending, REM_A3, "busy: nothing changes");
  assert.equal(r.link().submitted, 0);
  r.link().built = [built(REM_B4)]; // any entry stands for the one built again
  await r.read(rest());
  assert.deepEqual(r.link().builds.at(-1), { act: "remove", target: A.id });
  assert.deepEqual(r.stored().pending, REM_B4);
  assert.equal(r.link().submitted, 1);
});

// MARK: removing (3.9, 3.10)

test("a removal is stored, then runs the clicked device first, one entry at a time", async () => {
  const r = await reading(paired(), logThree());
  r.link().built = [built(REM_A3), built(REM_B4)];
  let onDisk: ReturnType<DevicesRig["load"]>;
  r.link().onSubmit = () => {
    onDisk = r.load();
  };
  assert.deepEqual(await removal(r, [B.hex, A.hex], A.hex), {});
  assert.deepEqual(onDisk?.removal, { devices: [A.id, B.id], length: 3, left: [] });
  assert.deepEqual(onDisk?.pending, REM_A3, "kept before it is sent");
  assert.deepEqual(r.link().builds, [{ act: "remove", target: A.id }]);
  assert.equal(r.list().pendingEntry, true);
  assert.equal(r.list().pendingAddName, undefined);
  assert.deepEqual(r.list().removing, [A.hex, B.hex]);
  await r.read(rest(), logThree());
  assert.equal(r.link().builds.length, 1, "one pending entry at a time");
  await r.read(logThree({ a: { active: false }, length: 4, last: REM_A3 }));
  assert.equal(r.link().submitted, 2);
  assert.deepEqual(r.link().builds.at(-1), { act: "remove", target: B.id });
  assert.ok(r.stored().removal, "B is still active");
  await r.read(logThree({ a: { active: false }, b: { active: false }, length: 5, last: REM_B4 }));
  assert.equal(r.stored().removal, undefined);
  assert.equal(r.stored().pending, undefined);
  assert.deepEqual(r.list().removing, []);
});

test("the others go newest first behind the clicked one, each once", async () => {
  const extra = [{ of: S, by: ME, position: 3 }];
  const r = await reading(paired(), logThree({ extra, length: 4, last: ADD_S3 }));
  await removal(r, [A.hex, B.hex, S.hex, S.hex, A.hex], A.hex);
  assert.deepEqual(r.stored().removal?.devices, [A.id, S.id, B.id]);
});

test("this Mac is never removed, and an empty or stale choice is refused", async () => {
  const r = await reading(paired(), logThree({ a: { active: false } }));
  assert.deepEqual(await removal(r, [ME.hex, B.hex], B.hex), { refused: "this-mac" });
  assert.deepEqual(await removal(r, [], B.hex), { refused: "nothing-chosen" });
  assert.deepEqual(await removal(r, [A.hex]), { refused: "not-active" });
  assert.deepEqual(await removal(r, [stranger]), { refused: "not-active" });
  assert.equal(r.stored().removal, undefined);
  assert.equal(r.link().builds.length, 0);
});

test("a device added while removing joins the act, and one this Mac added does not", async () => {
  const r = await reading(paired(), logThree());
  r.link().built = [built(REM_A3)];
  await removal(r, [A.hex]);
  const extra = [
    { of: S, by: B, position: 3 },
    { of: X, by: ME, position: 4 },
  ];
  await r.read(logThree({ extra, length: 5, last: ADD_S3 }));
  assert.deepEqual(
    r
      .list()
      .rows.filter((row) => row.addedWhileRemoving)
      .map((row) => row.id),
    [S.hex],
  );
  assert.deepEqual(r.stored().removal?.devices, [A.id, S.id]);
});

test("a stored removal resumes after a restart, past a device removed elsewhere", async () => {
  const state = paired({ removal: { devices: [A.id, B.id], length: 3, left: [] } });
  const r = await reading(state);
  r.link().built = [built(REM_B4)];
  await r.read(logThree({ a: { active: false }, length: 4, last: REM_A3 }));
  assert.deepEqual(r.link().builds, [{ act: "remove", target: B.id }]);
  assert.equal(r.link().submitted, 1);
});

test("a stored removal with no device left ends on the first log read", async () => {
  const state = paired({ removal: { devices: [A.id], length: 3, left: [] } });
  const r = await reading(state, logThree({ a: { active: false }, length: 4, last: REM_A3 }));
  assert.equal(r.stored().removal, undefined);
  assert.equal(r.link().builds.length, 0);
});

test("confirming a removal drops a pending add not yet read back", async () => {
  const r = await reading(paired({ pending: ADD_B2 }), logTwo());
  assert.equal(r.link().submitted, 1);
  assert.deepEqual(await removal(r, [A.hex]), {});
  assert.equal(r.stored().pending, undefined);
  assert.deepEqual(r.stored().removal?.devices, [A.id]);
  await r.read(rest());
  assert.equal(r.link().submitted, 1, "the dropped add is not sent again");
});

test("a removal is stored, and the pending entry kept, when the platform cannot read it", async (t) => {
  const r = await reading(paired({ pending: ADD_B2 }), logTwo());
  t.mock.method(r.core.platform(), "sha256", () => {
    throw new Error("no hash");
  });
  assert.deepEqual(await removal(r, [A.hex]), {});
  assert.deepEqual(r.stored().pending, ADD_B2);
  assert.deepEqual(r.stored().removal?.devices, [A.id]);
});

test("a removal waits for a log at rest and is tried again at the next", async () => {
  const r = await reading(paired(), logThree());
  assert.deepEqual(await removal(r, [A.hex]), {});
  assert.ok(r.stored().removal);
  assert.equal(r.stored().pending, undefined);
  r.link().built = [built(REM_A3)];
  await r.read(rest());
  assert.equal(r.link().submitted, 1);
});

test("a removal while another runs is refused, and so is an add", async () => {
  const state = paired({ removal: { devices: [A.id], length: 3, left: [] } });
  const r = await reading(state, logThree());
  assert.deepEqual(await removal(r, [B.hex]), { refused: "running" });
  assert.deepEqual(await confirm(r, await token(r, stringOf(X))), refusal("removal-running"));
  assert.equal(r.stored().pending, undefined);
});

test("a removal the log refuses is named as one, and the device leaves the act", async () => {
  const r = await reading(paired(), logThree());
  await r.read({ do: "names", names: [{ kind: 16, target: A.id, name: "Mac Studio" }] });
  r.link().built = [built(REM_A3)];
  r.link().submitAnswers = [1];
  assert.deepEqual(await removal(r, [A.hex, B.hex], A.hex), {});
  assert.deepEqual(r.list().notice, {
    is: "remove-refused",
    subject: { is: "label", label: "Mac Studio", kind: "app", id: A.hex },
  });
  assert.equal(r.stored().pending, undefined);
  assert.deepEqual(r.stored().removal, { devices: [B.id], length: 3, left: [A.id] });
  assert.equal(r.link().builds.length, 1);
});

test("a device the log refused stays out of the act, which ends without it", async () => {
  const r = await reading(paired(), logThree());
  r.link().built = [built(REM_A3)];
  await removal(r, [A.hex]);
  const extra = [{ of: S, by: B, position: 3 }];
  await r.read(logThree({ extra, length: 4, last: ADD_S3 }));
  assert.deepEqual(r.stored().removal?.devices, [A.id, S.id]);
  r.link().built = [built(REM_B4)];
  r.link().submitAnswers = [1];
  await r.read(logThree({ a: { active: false }, extra, length: 5, last: REM_A3 }));
  assert.deepEqual(r.stored().removal, { devices: [A.id], length: 3, left: [S.id] });
  await r.read(rest());
  assert.equal(r.stored().removal, undefined);
  assert.deepEqual(r.link().builds, [
    { act: "remove", target: A.id },
    { act: "remove", target: S.id },
  ]);
  assert.equal(r.link().submitted, 2);
  assert.equal(r.list().rows.find((row) => row.id === S.hex)?.active, true);
  assert.deepEqual(r.list().removing, []);
});

test("a removal that cannot be written answers so and stores nothing", async (t) => {
  const r = await reading(paired(), logTwo());
  const folder = join(r.data, "pairing");
  chmodSync(folder, 0o500);
  t.after(() => chmodSync(folder, 0o700));
  assert.deepEqual(await removal(r, [A.hex]), {
    refused: { failed: "the pairing could not be written" },
  });
  chmodSync(folder, 0o700);
  assert.equal(r.stored().removal, undefined);
  assert.equal(r.link().builds.length, 0);
});

test("a later connection reads the log again: nothing accepted on the last one holds it back", async () => {
  const r = await reading(paired(), logTwo());
  r.link().built = [built(ADD_B2)];
  await confirm(r, await token(r, stringOf(B)));
  assert.deepEqual(await r.table["pairing:change-relay"]({ address: "other.example:8443" }, 1), {});
  assert.equal(r.links.length, 2);
  assert.equal(r.list().rows.length, 2, "the last rows stay until the new log is read");
  assert.deepEqual(await inspect(r, stringOf(X)), {
    is: "refused",
    refusal: { is: "not-ready" },
  });
  await r.read(logTwo());
  assert.deepEqual(r.link().sent[0]?.signed, ADD_B2.signed);
});
