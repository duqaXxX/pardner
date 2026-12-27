/**
 * The phone's unsent drafts on its disk (iPhone app design, M10), and the cold start that reads them
 * (M7), over the stand-in shell's disk in memory.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_DRAFT, type Phase } from "../../app/host-interface.ts";
import { createDraftsFile } from "../../app/main/drafts-file.ts";
import { DATA, MemoryDisk, phoneShell, typeDraft } from "../support/phone-shell.ts";
import { tick } from "../support/tick.ts";
import { ID, OTHER } from "./good-arguments.ts";

const FILE = `${DATA}/drafts.json`;
const PLACE = { channel: ID };
const THREAD = { channel: ID, thread: "t" };
type Phone = ReturnType<typeof phoneShell>;

async function draft(phone: Phone, place: object) {
  const answer = await phone.request("composer:draft", { place });
  assert.ok(answer.is === "ok");
  const { text, label, held } = answer.value as { text: string; label?: string; held?: true };
  return { text, ...(label !== undefined && { label }), ...(held && { held }) };
}
const held = (disk: MemoryDisk) => disk.json(FILE);
const onDisk = (text: string) => {
  const disk = new MemoryDisk();
  disk.files.set(FILE, new TextEncoder().encode(text));
  return disk;
};
const stored = (...drafts: object[]) => onDisk(JSON.stringify(drafts));
const started = (disk?: MemoryDisk) => {
  const phone = phoneShell(disk);
  phone.open();
  return phone;
};

test("each change of a draft is written, unreadable while locked and out of the backup", async () => {
  const phone = started();
  assert.equal(phone.disk.files.has(FILE), false);
  await typeDraft(phone, PLACE, "h");
  await typeDraft(phone, PLACE, "hello ☃ 😀\nsecond line", OTHER);
  await typeDraft(phone, THREAD, "a reply");
  assert.deepEqual(held(phone.disk), [
    { place: PLACE, text: "hello ☃ 😀\nsecond line", label: OTHER },
    { place: THREAD, text: "a reply" },
  ]);
  const writes = phone.disk.did.filter((one) => one.path === FILE);
  assert.equal(writes.length, 3);
  for (const { options } of writes)
    assert.deepEqual(options, { durable: false, protection: "complete", excludeFromBackup: true });
  // A set that changes nothing writes nothing.
  await typeDraft(phone, THREAD, "a reply");
  assert.equal(phone.disk.did.filter((one) => one.path === FILE).length, 3);
});

test("a draft leaves the file when it leaves memory: cleared, sent, or the pairing ended", async () => {
  const phone = started();
  await typeDraft(phone, PLACE, "one");
  await typeDraft(phone, THREAD, "two");
  await typeDraft(phone, THREAD, "");
  assert.deepEqual(held(phone.disk), [{ place: PLACE, text: "one" }]);
  const state = await phone.request("composer:draft", { place: PLACE });
  const { generation } = (state as { value: { generation: number } }).value;
  const message = { is: "text", channel: ID, text: "one" };
  await phone.request("composer:send", { place: PLACE, generation, message, files: [] });
  await tick();
  assert.equal(phone.disk.files.has(FILE), false);
  await typeDraft(phone, PLACE, "three");
  phone.phase({ is: "removed" } satisfies Phase);
  assert.equal(phone.disk.files.has(FILE), false);
});

test("a draft the channel refuses the phone says iPhone", async () => {
  const phone = started();
  phone.answers.set("channels:send", { is: "refused", why: "not-member" });
  await typeDraft(phone, PLACE, "one");
  const state = await phone.request("composer:draft", { place: PLACE });
  const { generation } = (state as { value: { generation: number } }).value;
  const message = { is: "text", channel: ID, text: "one" };
  await phone.request("composer:send", { place: PLACE, generation, message, files: [] });
  await tick();
  const after = await phone.request("composer:draft", { place: PLACE });
  const { entries } = (after as { value: { entries: { line?: string }[] } }).value;
  assert.deepEqual(
    entries.map((entry) => entry.line),
    ["This iPhone is not a member of this channel."],
  );
});

test("a message held for a set-up is on the disk until it is sent", async () => {
  const phone = started();
  await typeDraft(phone, PLACE, "do it", OTHER);
  await phone.request("composer:setup", { place: PLACE, bot: OTHER });
  await phone.request("setup:step", { step: "started" });
  assert.deepEqual(held(phone.disk), [{ place: PLACE, text: "do it", label: OTHER }]);
  await phone.request("setup:step", { step: "done" });
  await tick();
  assert.equal(phone.disk.files.has(FILE), false);
});

test("a cold start keeps the drafts of the file through the link's first starting", async () => {
  const phone = started(stored({ place: PLACE, text: "kept", label: OTHER }));
  phone.phase({ is: "starting" } satisfies Phase);
  phone.phase({ is: "paired" } satisfies Phase);
  assert.deepEqual(await draft(phone, PLACE), { text: "kept", label: OTHER });
  assert.deepEqual(held(phone.disk), [{ place: PLACE, text: "kept", label: OTHER }]);
});

test("a cold start of a pairing that ended drops the drafts and their file", async () => {
  for (const phase of [{ is: "unpaired" }, { is: "removed" }, { is: "keys-missing" }]) {
    const phone = started(stored({ place: PLACE, text: "kept" }));
    phone.phase({ is: "starting" } satisfies Phase);
    assert.equal(phone.disk.files.has(FILE), true, "starting ends no pairing");
    phone.phase(phase);
    assert.deepEqual(await draft(phone, PLACE), { text: "" }, phase.is);
    assert.equal(phone.disk.files.has(FILE), false, phase.is);
  }
});

test("a locked phone's file is not written, and is merged when it can be read", async () => {
  const disk = stored({ place: PLACE, text: "from the file" }, { place: THREAD, text: "there" });
  disk.locked = true;
  const phone = started(disk);
  phone.phase({ is: "starting" } satisfies Phase);
  phone.phase({ is: "paired" } satisfies Phase);
  await typeDraft(phone, PLACE, "typed meanwhile");
  assert.equal(phone.disk.did.filter((one) => one.path === FILE).length, 0);
  phone.readable(); // still locked
  assert.equal(phone.disk.did.filter((one) => one.path === FILE).length, 0);
  disk.locked = false;
  phone.sent.length = 0;
  phone.readable();
  assert.deepEqual(await draft(phone, PLACE), { text: "typed meanwhile" }, "the typed one wins");
  assert.deepEqual(await draft(phone, THREAD), { text: "there" });
  assert.deepEqual(held(disk), [
    { place: PLACE, text: "typed meanwhile" },
    { place: THREAD, text: "there" },
  ]);
  assert.equal(phone.disk.did.filter((one) => one.path === FILE).length, 1, "one merged write");
});

test("a page that shows a place is told the draft the file gave it", async () => {
  const disk = stored({ place: PLACE, text: "from the file" });
  disk.locked = true;
  const phone = started(disk);
  await draft(phone, PLACE);
  disk.locked = false;
  phone.readable();
  const told = phone.heard("composer:changed") as { state: { text: string } }[];
  assert.equal(told.at(-1)?.state.text, "from the file");
});

test("a pairing that ends while the file is unread deletes it", async () => {
  const disk = stored({ place: PLACE, text: "old" });
  disk.locked = true;
  const phone = started(disk);
  phone.phase({ is: "removed" } satisfies Phase);
  assert.equal(disk.files.has(FILE), false);
  disk.locked = false;
  phone.readable();
  assert.deepEqual(await draft(phone, PLACE), { text: "" });
});

test("a file that does not read as drafts is deleted, and the drafts reach the disk again", async () => {
  const one = { place: PLACE, text: "t" };
  const bad = [
    "",
    "{",
    "null",
    "{}",
    "[1]",
    JSON.stringify([{ ...one, place: { channel: "x" } }]),
    JSON.stringify([{ ...one, extra: 1 }]),
    JSON.stringify([{ place: PLACE }]),
  ];
  const cases = [...bad.map((text) => onDisk(text)), new MemoryDisk()];
  cases.at(-1)?.files.set(FILE, new Uint8Array([0x5b, 0xff, 0x5d])); // not UTF-8
  for (const disk of cases) {
    const phone = started(disk);
    assert.equal(disk.files.has(FILE), false);
    await typeDraft(phone, PLACE, "new");
    assert.deepEqual(held(disk), [{ place: PLACE, text: "new" }]);
  }
});

test("a write that fails leaves no older draft on the disk, and the next change writes", async () => {
  const phone = started();
  await typeDraft(phone, PLACE, "one");
  phone.disk.broken.add(FILE);
  await typeDraft(phone, PLACE, "two");
  assert.equal(phone.disk.files.has(FILE), false);
  phone.disk.broken.delete(FILE);
  await typeDraft(phone, PLACE, "three");
  assert.deepEqual(held(phone.disk), [{ place: PLACE, text: "three" }]);
});

test("a send the link does not take puts the text back in the file", async () => {
  const phone = started();
  phone.answers.set("channels:send", { is: "ended" });
  await typeDraft(phone, PLACE, "one");
  const state = await phone.request("composer:draft", { place: PLACE });
  const { generation } = (state as { value: { generation: number } }).value;
  const message = { is: "text", channel: ID, text: "one" };
  await phone.request("composer:send", { place: PLACE, generation, message, files: [] });
  await tick();
  assert.deepEqual(held(phone.disk), [{ place: PLACE, text: "one" }]);
});

test("Retry of a failed link keeps the drafts: on the phone no starting ends a pairing", async () => {
  const phone = started(stored({ place: PLACE, text: "from the file" }));
  phone.phase({ is: "starting" } satisfies Phase);
  phone.phase({ is: "paired" } satisfies Phase);
  await typeDraft(phone, THREAD, "typed");
  phone.phase({ is: "fault", kind: "failed", advice: "x" } satisfies Phase);
  phone.phase({ is: "starting" } satisfies Phase); // `retry` of `link/pairing.ts`
  phone.phase({ is: "paired" } satisfies Phase);
  assert.deepEqual(await draft(phone, PLACE), { text: "from the file" });
  assert.deepEqual(await draft(phone, THREAD), { text: "typed" });
  assert.deepEqual(held(phone.disk), [
    { place: PLACE, text: "from the file" },
    { place: THREAD, text: "typed" },
  ]);
});

test("a failed write keeps a file that holds only drafts memory still has", async () => {
  const disk = stored({ place: PLACE, text: "kept" });
  disk.broken.add(FILE);
  const phone = started(disk);
  phone.phase({ is: "starting" } satisfies Phase);
  phone.phase({ is: "paired" } satisfies Phase);
  const writes = disk.did.filter((one) => one.is === "write");
  assert.equal(writes.length, 0, "what was read is what the file holds: nothing to write");
  await typeDraft(phone, THREAD, "x");
  assert.deepEqual(held(disk), [{ place: PLACE, text: "kept" }]);
  // The draft the file holds is rewritten: the older text must not come back.
  await typeDraft(phone, PLACE, "kept, and more");
  assert.equal(disk.files.has(FILE), false);
});

test("a send whose write fails does not leave the sent draft in the file", async () => {
  const phone = started();
  await typeDraft(phone, PLACE, "sent");
  await typeDraft(phone, THREAD, "other");
  const state = await phone.request("composer:draft", { place: PLACE });
  const { generation } = (state as { value: { generation: number } }).value;
  phone.disk.broken.add(FILE);
  const message = { is: "text", channel: ID, text: "sent" };
  await phone.request("composer:send", { place: PLACE, generation, message, files: [] });
  await tick();
  assert.equal(phone.disk.files.has(FILE), false);
});

test("a file that fails to read is neither written nor removed, and is merged when it reads", async () => {
  const disk = stored({ place: PLACE, text: "from the file" });
  disk.unreadable.add(FILE);
  const phone = started(disk);
  phone.phase({ is: "starting" } satisfies Phase);
  phone.phase({ is: "paired" } satisfies Phase);
  await typeDraft(phone, THREAD, "typed");
  assert.equal(disk.did.length, 0);
  assert.deepEqual(held(disk), [{ place: PLACE, text: "from the file" }]);
  disk.unreadable.delete(FILE);
  phone.readable();
  assert.deepEqual(await draft(phone, PLACE), { text: "from the file" });
  assert.deepEqual(held(disk), [
    { place: THREAD, text: "typed" },
    { place: PLACE, text: "from the file" },
  ]);
});

test("a removal that fails is tried again", async () => {
  const phone = started();
  await typeDraft(phone, PLACE, "one");
  phone.disk.stuck.add(FILE);
  await typeDraft(phone, PLACE, "");
  assert.equal(phone.disk.files.has(FILE), true);
  phone.disk.stuck.delete(FILE);
  phone.readable();
  assert.equal(phone.disk.files.has(FILE), false);
});

test("a held message joined to a full field is read again, with the other drafts", async () => {
  const phone = started();
  await typeDraft(phone, THREAD, "there");
  await typeDraft(phone, PLACE, "do it", OTHER);
  await phone.request("composer:setup", { place: PLACE, bot: OTHER });
  await phone.request("setup:step", { step: "started" });
  await typeDraft(phone, PLACE, "x".repeat(MAX_DRAFT));
  const next = started(phone.disk);
  assert.equal((await draft(next, PLACE)).text, `do it\n\n${"x".repeat(MAX_DRAFT)}`);
  assert.deepEqual(await draft(next, THREAD), { text: "there" });
});

test("the temporary a cut write left goes wherever the drafts file does", async () => {
  const TEMPORARY = `${FILE}.tmp`;
  const left = (disk: MemoryDisk) => disk.files.set(TEMPORARY, new Uint8Array([1]));
  // Cleared.
  const phone = started();
  await typeDraft(phone, PLACE, "one");
  left(phone.disk);
  await typeDraft(phone, PLACE, "");
  assert.deepEqual([...phone.disk.files.keys()], []);
  // Unpaired with no drafts file, and with one not read yet.
  for (const disk of [new MemoryDisk(), stored({ place: PLACE, text: "t" })]) {
    disk.locked = true;
    left(disk);
    const other = started(disk);
    other.phase({ is: "removed" } satisfies Phase);
    assert.deepEqual([...disk.files.keys()], []);
  }
});

test("a cold start removes the temporary a cut first write left", async () => {
  const disk = new MemoryDisk();
  disk.files.set(`${FILE}.tmp`, new Uint8Array([1]));
  started(disk);
  assert.deepEqual([...disk.files.keys()], []);
});

test("a failed write removes a file whose content is not known", async () => {
  const phone = started();
  await typeDraft(phone, PLACE, "one");
  phone.disk.stuck.add(FILE);
  await typeDraft(phone, PLACE, "");
  phone.disk.stuck.delete(FILE);
  phone.disk.broken.add(FILE);
  await typeDraft(phone, PLACE, "two");
  assert.equal(phone.disk.files.has(FILE), false);
});

test("an ended drafts file is read and written no more", () => {
  // The person is being removed: a read now would put their drafts back in memory, and a write on the disk.
  const disk = stored({ place: PLACE, text: "kept" });
  disk.locked = true;
  const loaded: unknown[] = [];
  let drafts = [{ place: PLACE, text: "typed" }];
  const file = createDraftsFile({
    disk,
    path: FILE,
    drafts: () => ({ saved: () => drafts, load: (saved) => void loaded.push(saved) }),
  });
  file.open();
  file.end();
  disk.locked = false;
  file.readable();
  drafts = [{ place: PLACE, text: "typed more" }];
  file.save();
  assert.deepEqual(loaded, []);
  assert.deepEqual(disk.did, []);
});
