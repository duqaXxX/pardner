/**
 * The persons on the phone's main half (persons design, P7 and P8) over the stand-in shell: what its page asks of the menu, what is
 * kept in `who.json`, and a removal, which here waits one turn of the timer after the link's context is killed, since none tells
 * its exit.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { HostApi, PersonRow } from "../../app/host-interface.ts";
import { installHost } from "../../app/pages/phone/host.ts";
import {
  MemoryDisk,
  PUSH_FOLDER,
  phoneShell,
  pushedTo,
  shellPost,
  switched,
  twoOnPhone,
  typeDraft,
} from "../support/phone-shell.ts";
import { tick } from "../support/tick.ts";
import { ID, OTHER } from "./good-arguments.ts";

type Phone = ReturnType<typeof phoneShell>;
const PLACE = { channel: ID };
const WHO = JSON.stringify({ name: "Test" });

/** The rows the view on screen was last told. */
const rows = (phone: Phone, view?: number) =>
  phone.heard("persons:changed", view).at(-1) as PersonRow[] | undefined;
/** The files under `folder`, sorted. */
const filesUnder = (disk: MemoryDisk, folder: string) =>
  [...disk.files.keys()].filter((path) => path.startsWith(`${folder}/`)).sort();
const listedOn = (disk: MemoryDisk) =>
  disk.json("/data/person.json") as { current: string; persons: string[]; removing: string[] };

/** Holds the turns of the timer a removal waits for: the test lets each go. */
function holdTurns(phone: Phone): (() => void)[] {
  const turns: (() => void)[] = [];
  const timer = phone.host.timer;
  phone.host.timer = (ms, fire) => {
    if (ms !== 0) return timer(ms, fire);
    turns.push(fire);
    return () => {};
  };
  return turns;
}

/** Waits until `done` says so, by the turns of the loop. */
async function until(what: string, done: () => boolean): Promise<void> {
  for (let left = 1000; left > 0; left--) {
    if (done()) return;
    await tick();
  }
  assert.fail(`never: ${what}`);
}

/** A removal asked by the page of the person in use: the new view of the first other one, loaded. */
async function removingInUse(phone: Phone, person: string) {
  const answer = phone.request("persons:remove", { person });
  await tick();
  const view = phone.renewed();
  phone.page().loaded(view);
  return { answer, view };
}

test("the page is told the persons, and adds one: a new view for them, over a folder of their own", async () => {
  const phone = phoneShell();
  phone.open();
  assert.deepEqual(rows(phone), [{ person: "1", current: true }]);
  const answer = phone.request("persons:add");
  await tick();
  const view = phone.renewed();
  phone.page().loaded(view);
  assert.deepEqual(await answer, { is: "ok", value: true });
  assert.deepEqual(rows(phone, view), [{ person: "1" }, { person: "2", current: true }]);
  assert.equal(phone.links.at(-1)?.data, "/data/persons/2");
  assert.deepEqual(listedOn(phone.disk).persons, ["1", "2"]);
});

test("a press on another person's row switches to them; one the app lacks changes nothing", async () => {
  const { phone, disk } = await twoOnPhone();
  const answer = phone.request("persons:switch", { person: "2" });
  await tick();
  phone.page().loaded(phone.renewed());
  assert.deepEqual(await answer, { is: "ok", value: undefined });
  assert.equal(listedOn(disk).current, "2");
  assert.deepEqual(await phone.request("persons:switch", { person: "9" }), {
    is: "ok",
    value: undefined,
  });
  assert.throws(() => phone.renewed(), /no new view was asked/);
});

test("the person's name and picture are kept while they are paired, out of the backup, and go with the pairing", async () => {
  const { phone, disk, inUse } = await twoOnPhone();
  const picture = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  assert.equal((await phone.request("persons:tell", { name: "Sam", picture })).is, "ok");
  assert.deepEqual(rows(phone)?.[0], { person: "1", name: "Sam", picture, current: true });
  const write = disk.did.findLast((one) => one.path === "/data/who.json" && one.is === "write");
  assert.equal(write?.options?.excludeFromBackup, true);
  inUse.say({ is: "event", event: "link:phase", payload: { is: "unpaired" } });
  assert.equal(disk.files.has("/data/who.json"), false);
  assert.deepEqual(rows(phone)?.[0], { person: "1", mark: "not-set-up", current: true });
  // A tell of a page that is not paired keeps nothing.
  await phone.request("persons:tell", { name: "Sam" });
  assert.equal(disk.files.has("/data/who.json"), false);
});

test("a removal deletes the person's folder of the push folder the shell gave", async () => {
  const device = "b2".repeat(32);
  const pushFolder = "/group/io.example.app/push";
  const marker = JSON.stringify({ version: 1, device });
  const { phone, disk } = await twoOnPhone("1", { "persons/2/push.json": marker }, { pushFolder });
  disk.files.set(`${pushFolder}/${device}/push.p256-receive`, new Uint8Array(1));
  assert.equal((await phone.request("persons:remove", { person: "2" })).is, "ok");
  assert.deepEqual(filesUnder(disk, pushFolder), []);
});

test("a removal kills the person's link and waits one turn of the timer before it deletes their files", async () => {
  const { phone, disk, other } = await twoOnPhone("1", { "persons/2/who.json": WHO });
  other.say({ is: "event", event: "link:phase", payload: { is: "paired" } });
  await switched(phone, "2");
  await typeDraft(phone, PLACE, "not sent yet", OTHER);
  await typeDraft(phone, { channel: OTHER }, "nor this", OTHER);
  await switched(phone, "1");
  await typeDraft(phone, PLACE, "mine", OTHER);
  const own = disk.files.get("/data/drafts.json")?.slice();
  const theirs = filesUnder(disk, "/data/persons/2");
  assert.ok(theirs.includes("/data/persons/2/drafts.json"), "their draft is on the disk");

  const turns = holdTurns(phone);
  const before = disk.did.length;
  const removed = phone.request("persons:remove", { person: "2" });
  await until("the link is killed", () => other.killed);
  const asked = { is: "stop", erasing: true };
  assert.deepEqual(other.posted.at(-1), asked, "asked to stop first, and to save no copy");
  await until("the turn is asked", () => turns.length === 1);
  await tick();
  assert.deepEqual(filesUnder(disk, "/data/persons/2"), theirs, "deleted before the turn");
  turns[0]?.();
  assert.deepEqual(await removed, { is: "ok", value: undefined });

  assert.deepEqual(filesUnder(disk, "/data/persons/2"), []);
  assert.deepEqual(
    disk.did.slice(before).filter((one) => one.is === "write" && one.path.includes("/persons/2/")),
    [],
    "something of theirs was written during the removal",
  );
  assert.deepEqual(listedOn(disk), { version: 1, current: "1", persons: ["1"], removing: [] });
  assert.deepEqual(rows(phone), [{ person: "1", current: true }]);
  assert.deepEqual(disk.files.get("/data/drafts.json"), own, "the other person's draft stays");
});

test("what the removed person's link still says writes nothing of theirs", async () => {
  const { phone, disk, other } = await twoOnPhone();
  other.say({ is: "event", event: "link:phase", payload: { is: "paired" } });
  const turns = holdTurns(phone);
  const removed = phone.request("persons:remove", { person: "2" });
  await until("the turn is asked", () => turns.length === 1);
  const before = disk.did.length;
  other.say({ is: "event", event: "link:phase", payload: { is: "unpaired" } });
  phone.readable();
  turns[0]?.();
  assert.equal((await removed).is, "ok");
  assert.deepEqual(filesUnder(disk, "/data/persons/2"), []);
  assert.deepEqual(
    disk.did.slice(before).filter((one) => one.is === "write" && one.path.includes("/persons/2/")),
    [],
  );
});

test("a removal of the person in use switches first, and the first person's common settings stay", async () => {
  const { phone, disk, inUse } = await twoOnPhone();
  await phone.request("prefs:set", { appearance: "Dark", lastChannel: ID });
  const turns = holdTurns(phone);
  const { view } = await removingInUse(phone, "1");
  await tick();
  assert.equal(listedOn(disk).current, "2", "switched before anything of theirs ends");
  await until("the turn is asked", () => turns.length === 1);
  assert.equal(inUse.killed, true);
  turns[0]?.();
  await until("the removal ends", () => listedOn(disk).persons.length === 1);
  assert.deepEqual(filesUnder(disk, "/data/keys"), []);
  const stored = disk.json("/data/prefs.json") as Record<string, unknown>;
  assert.equal(stored.appearance, "Dark");
  assert.equal(stored.lastChannel, undefined);
  assert.deepEqual(rows(phone, view), [{ person: "2", current: true }]);
});

test("a removal of the person in use that fails is told to the page that took its place", async () => {
  const { phone, disk } = await twoOnPhone("2", { "persons/2/who.json": WHO });
  disk.stuck.add("/data/persons/2/keys");
  const { view } = await removingInUse(phone, "2");
  await until("the page is told", () => phone.heard("persons:not-removed", view).length > 0);
  assert.deepEqual(phone.heard("persons:not-removed", view), ["Test"]);
  assert.equal(rows(phone, view)?.find((row) => row.person === "2")?.mark, "not-removed");
});

test("a removal of another person that fails is answered to the page that asked, which is told once", async () => {
  const { phone, disk } = await twoOnPhone();
  disk.stuck.add("/data/persons/2/keys");
  const answer = await phone.request("persons:remove", { person: "2" });
  assert.equal(answer.is, "refused");
  assert.deepEqual(phone.heard("persons:not-removed"), []);
  // Asked again once the disk answers, it ends.
  disk.stuck.clear();
  assert.equal((await phone.request("persons:remove", { person: "2" })).is, "ok");
  assert.deepEqual(listedOn(disk).persons, ["1"]);
});

test("a removal left unfinished is finished at the next start, before any link and with no link of theirs", async () => {
  const disk = new MemoryDisk();
  for (const file of ["keys/a", "persons/2/keys/a", "persons/2/drafts.json"])
    disk.files.set(`/data/${file}`, new TextEncoder().encode("[]"));
  disk.files.set(
    "/data/person.json",
    new TextEncoder().encode(
      JSON.stringify({ version: 1, current: "1", persons: ["1", "2"], removing: ["2"] }),
    ),
  );
  const phone = phoneShell(disk);
  phone.open();
  await until("the removal ends", () => listedOn(disk).removing.length === 0);
  assert.deepEqual(filesUnder(disk, "/data/persons/2"), []);
  await until("the link of the other is forked", () => phone.links.length === 1);
  assert.equal(phone.links[0]?.data, "/data");
});

test("the only person is not removed", async () => {
  const phone = phoneShell();
  phone.open();
  phone.disk.files.set("/data/keys/a", new Uint8Array());
  assert.equal((await phone.request("persons:remove", { person: "1" })).is, "ok");
  assert.ok(phone.disk.files.has("/data/keys/a"));
});

test("a switch pressed while a file is handed over keeps the file and what was typed after it", async () => {
  const { phone, other, view } = await twoOnPhone();
  other.say({ is: "event", event: "link:phase", payload: { is: "paired" } });
  const ticks = async (count: number) => {
    for (let n = 0; n < count; n++) await tick();
  };
  let onScreen = view;
  const target = {} as { host: HostApi };
  installHost(
    target,
    shellPost(phone, view, () => onScreen),
  );
  const { generation } = await target.host.draft({ place: PLACE });
  // The owner picks a file, types, and presses another person's row.
  const bytes = new Uint8Array(100_000);
  const type = "application/octet-stream";
  const attached = target.host.attach({ place: PLACE, name: "a.bin", type, bytes });
  const typed = target.host.setDraft({ place: PLACE, generation, text: "typed after the file" });
  const made = Promise.allSettled([attached, typed]);
  void target.host.switchPerson({ person: "2" }).catch(() => {});
  // The shell makes the new view as soon as the switch asks for it.
  await until("the new view is asked", () => {
    try {
      onScreen = phone.renewed();
      return true;
    } catch {
      return false;
    }
  });
  phone.page().loaded(onScreen);
  await ticks(30);
  await switched(phone, "1");
  const answer = await phone.request("composer:draft", { place: PLACE });
  assert.ok(answer.is === "ok");
  const draft = answer.value as { text: string; files: unknown[] };
  assert.deepEqual([draft.text, draft.files.length], ["typed after the file", 1]);
  assert.deepEqual(
    (await made).map((one) => one.status),
    ["fulfilled", "fulfilled"],
  );
});

test("a phase that ends the pairing during a removal that then fails keeps the row's name", async () => {
  const { phone, disk, other } = await twoOnPhone("1", {
    "persons/2/who.json": JSON.stringify({ name: "Test" }),
  });
  other.say({ is: "event", event: "link:phase", payload: { is: "paired" } });
  disk.stuck.add("/data/persons/2/keys");
  // The turn the removal waits after the kill is held: the link still says things before it.
  const turns = holdTurns(phone);
  const removed = phone.request("persons:remove", { person: "2" });
  // Written in the turn that ends the half.
  await until("the removal begins", () => listedOn(disk).removing.length > 0);
  for (let turn = 0; turn < 12; turn++) {
    other.say({ is: "event", event: "link:phase", payload: { is: "unpaired" } });
    await tick();
  }
  await until("the removal waits its turn", () => turns.length > 0);
  turns[0]?.();
  assert.equal((await removed).is, "refused");
  const rows = phone.heard("persons:changed").at(-1) as PersonRow[];
  assert.equal(rows.find((row) => row.person === "2")?.name, "Test");
});

const DEVICES = { one: "a1".repeat(32), two: "b2".repeat(32) };
const marker = (device: string) => JSON.stringify({ version: 1, device });
const MARKERS = { "push.json": marker(DEVICES.one), "persons/2/push.json": marker(DEVICES.two) };

/** Two persons with their devices, each with a notification on screen; the link takes the registration back. */
async function registered() {
  const two = await twoOnPhone("1", MARKERS, { pushFolder: PUSH_FOLDER });
  two.phone.answers.set("push:leave", "taken");
  two.phone.shownByIOS.push(
    { identifier: "one", envelope: pushedTo(DEVICES.one) },
    { identifier: "two", envelope: pushedTo(DEVICES.two) },
  );
  return two;
}

const saves = (link: Phone["links"][number]) =>
  link.posted.filter((m) => m.is === "call" && m.channel === "copy:save").length;

test("as the app leaves the screen every person's link saves its copy, and the phone is told once all have", async () => {
  const { phone, inUse, other } = await twoOnPhone();
  await phone.leave();
  assert.deepEqual([saves(inUse), saves(other)], [1, 1]);

  phone.unanswered.add("copy:save");
  let over = false;
  const left = phone.leave().then(() => {
    over = true;
  });
  const asked = other.posted.find((m) => m.is === "call" && m.channel === "copy:save");
  assert.ok(asked);
  inUse.exit(); // a link that ends has nothing more to write
  await tick();
  assert.equal(over, false, "the other person's link has not answered");
  const call = other.posted.findLast((m) => m.is === "call" && m.channel === "copy:save");
  assert.ok(call?.is === "call");
  other.say({ is: "fault", id: call.id, why: "failed" });
  await left;
});

test("with a link that is not running nothing is waited for as the app leaves", async () => {
  const phone = phoneShell();
  phone.links[0]?.exit();
  await phone.leave();
});

/** What a link was asked of the registration, in order. */
const registrations = (link: Phone["links"][number]) =>
  link.posted.flatMap((m) =>
    m.is === "call" && (m.channel === "push:leave" || m.channel === "push:register")
      ? [[m.channel, m.argument] as const]
      : [],
  );
const LEAVE = ["push:leave", { leaving: true }] as const;

test("a removal takes the registration back before it is written down, and takes their notifications away", async () => {
  const { phone, disk, inUse, other } = await registered();
  const write = disk.writeAtomic;
  let before: unknown;
  disk.writeAtomic = (path, bytes, options) => {
    if (new TextDecoder().decode(bytes).includes('"removing":["2"]'))
      before = registrations(other).slice();
    return write(path, bytes, options);
  };
  assert.equal((await phone.request("persons:remove", { person: "2" })).is, "ok");
  assert.deepEqual(before, [LEAVE]);
  assert.deepEqual(registrations(other), [LEAVE]);
  assert.deepEqual(registrations(inUse), [], "the others keep theirs");
  assert.deepEqual(phone.removedByIOS, ["two"]);
  assert.equal(disk.files.has("/data/persons/2/push.json"), false);
});

test("a removal waits for the link to say what became of the registration", async () => {
  const { phone, disk, other } = await registered();
  phone.unanswered.add("push:leave");
  const removed = phone.request("persons:remove", { person: "2" });
  for (let turn = 0; turn < 50; turn++) await tick();
  const kept = () => disk.json("/data/person.json") as { persons: string[]; removing: string[] };
  assert.deepEqual(
    [kept().persons, kept().removing],
    [["1", "2"], []],
    "nothing is written down yet",
  );
  assert.equal(other.killed, false);
  const call = other.posted.find((m) => m.is === "call" && m.channel === "push:leave");
  assert.ok(call?.is === "call");
  other.say({ is: "result", id: call.id, value: "left" });
  assert.equal((await removed).is, "ok");
  assert.equal(other.killed, true);
});

for (const [what, unable] of [
  ["cannot send it", (phone: Phone) => phone.answers.set("push:leave", "left")],
  [
    "faults",
    (phone: Phone) => {
      phone.unanswered.add("push:leave");
      const [, other] = phone.links;
      const post = phone.main.persons;
      assert.ok(other && post);
      const timer = setInterval(() => {
        const call = other.posted.find((m) => m.is === "call" && m.channel === "push:leave");
        if (call?.is !== "call") return;
        clearInterval(timer);
        other.say({ is: "fault", id: call.id, why: "failed" });
      }, 1);
    },
  ],
  ["is not running", (phone: Phone) => phone.links[1]?.exit()],
] as const) {
  test(`a person is removed also when their link ${what}`, async () => {
    const { phone, disk } = await registered();
    unable(phone);
    assert.deepEqual(await phone.request("persons:remove", { person: "2" }), {
      is: "ok",
      value: undefined,
    });
    assert.deepEqual(filesUnder(disk, "/data/persons/2"), []);
    assert.deepEqual(listedOn(disk).removing, []);
  });
}

test("a removal that cannot be written down gives the link its registration back", async () => {
  const { phone, disk, other } = await registered();
  const app = { environment: "sandbox", topic: "io.example.app.dev" } as const;
  const token = new Uint8Array(32).fill(5);
  phone.notified({ is: "allowed", token, ...app });
  disk.broken.add("/data/person.json");
  assert.equal((await phone.request("persons:remove", { person: "2" })).is, "refused");
  const given = ["push:register", { registration: { token, ...app } }] as const;
  assert.deepEqual(registrations(other), [given, LEAVE, ["push:leave", { leaving: false }], given]);
  assert.deepEqual(phone.removedByIOS, [], "they are still there");
  // And what iOS says from now on reaches their link again.
  phone.notified({ is: "refused" });
  assert.deepEqual(registrations(other).at(-1), ["push:register", { registration: undefined }]);
});

test("a registration iOS tells while a person is leaving is not given to their link", async () => {
  const { phone, inUse, other } = await registered();
  phone.unanswered.add("push:leave");
  const removed = phone.request("persons:remove", { person: "2" });
  for (let turn = 0; turn < 50; turn++) await tick();
  phone.notified({ is: "refused" });
  assert.deepEqual(registrations(other), [LEAVE]);
  assert.equal(registrations(inUse).length, 1);
  const call = other.posted.find((m) => m.is === "call" && m.channel === "push:leave");
  assert.ok(call?.is === "call");
  other.say({ is: "result", id: call.id, value: "taken" });
  await removed;
});

test("a removal left unfinished takes their notifications away at the next start", async () => {
  const disk = new MemoryDisk();
  disk.files.set("/data/keys/a", new Uint8Array());
  const text = (value: string) => new TextEncoder().encode(value);
  disk.files.set("/data/push.json", text(marker(DEVICES.one)));
  disk.files.set("/data/persons/2/push.json", text(marker(DEVICES.two)));
  disk.files.set(
    "/data/person.json",
    text(JSON.stringify({ version: 1, current: "1", persons: ["1", "2"], removing: ["2"] })),
  );
  const phone = phoneShell(disk, { pushFolder: PUSH_FOLDER });
  phone.shownByIOS.push({ identifier: "two", envelope: pushedTo(DEVICES.two) });
  await until("the removal is finished", () => listedOn(disk).removing.length === 0);
  assert.ok(phone.removedByIOS.includes("two"));
  assert.equal(disk.files.has("/data/persons/2/push.json"), false);
});
