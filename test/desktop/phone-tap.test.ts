/**
 * The phone's main half and the notifications iOS shows (iPhone push design 9, 10 and 11) over the stand-in shell: where a tap
 * leads, which notification stays silent on screen, what the page's stale rule reads and takes away, and those of no person.
 * Only the link opens an envelope: here it answers what the test says.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { toHex } from "../../src/protocol/bytes.ts";
import {
  MemoryDisk,
  PUSH_FOLDER,
  phoneShell,
  pushedTo,
  switched,
  switching,
  twoOnPhone,
} from "../support/phone-shell.ts";
import { tick } from "../support/tick.ts";

type Phone = ReturnType<typeof phoneShell>;

/** The device of each person: the first is the data folder, the second `persons/2`. */
const ONE = "a1".repeat(32);
const TWO = "b2".repeat(32);
const marker = (device: string) => JSON.stringify({ version: 1, device });
const MARKERS = { "push.json": marker(ONE), "persons/2/push.json": marker(TWO) };

const CHANNEL = "c3".repeat(32);
const thread = (at: number) => `${"d4".repeat(32)}${toHex(new Uint8Array(16).fill(at))}`;
const request = (at: number) => `${CHANNEL}/${thread(at)}/${"e5".repeat(48)}`;
/** What the link answers for an envelope of the thread `at`. */
const opened = (at: number) => ({ channel: CHANNEL, thread: thread(at), id: request(at) });

/** The link's answer to `push:read`: what `known` says of each envelope, by its bytes. */
function reads(phone: Phone, ...known: [Uint8Array, ReturnType<typeof opened>][]): void {
  const by = new Map(known.map(([bytes, at]) => [toHex(bytes), at]));
  phone.answers.set("push:read", ({ envelopes }: { envelopes: Uint8Array[] }) =>
    envelopes.map((one) => by.get(toHex(one)) ?? null),
  );
}

/** The envelopes each link was asked to open, in order. */
const asked = (link: Phone["links"][number]) =>
  link.posted.flatMap((m) =>
    m.is === "call" && m.channel === "push:read"
      ? (m.argument as { envelopes: Uint8Array[] }).envelopes.map(toHex)
      : [],
  );

/** The answers to whatever is on its way: the fake link and iOS answer on a later turn. */
async function settled(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await tick();
}

/** The page says the thread it shows, as it does once it is drawn and paired. */
const showing = (phone: Phone, at?: number, view?: number) =>
  phone.request(
    "window:showing-thread",
    at === undefined ? {} : { thread: { channel: CHANNEL, thread: thread(at) } },
    view === undefined ? {} : { view },
  );

const told = (phone: Phone, view: number) => phone.heard("notify:open", view);
const to = (at: number) => ({ channel: CHANNEL, thread: thread(at) });

/** Two persons, the first in use, with their devices. */
async function two(files: Record<string, string> = MARKERS) {
  return twoOnPhone("1", files, { pushFolder: PUSH_FOLDER });
}

test("a tap for the person in use opens the thread on their page, with no switch", async () => {
  const { phone, view, inUse, other } = await two();
  await showing(phone);
  const tapped = pushedTo(ONE, 1);
  reads(phone, [tapped, opened(1)]);
  phone.tap(tapped);
  await settled();
  assert.deepEqual(asked(inUse), [toHex(tapped)]);
  assert.deepEqual(asked(other), []);
  assert.deepEqual(told(phone, view), [to(1)]);
  assert.throws(() => phone.renewed(), /no new view was asked/);
});

test("a tap before the page is drawn is given at its first word of the thread it shows, once", async () => {
  const { phone, view } = await two();
  const tapped = pushedTo(ONE, 1);
  reads(phone, [tapped, opened(1)]);
  phone.tap(tapped);
  await settled();
  assert.deepEqual(told(phone, view), []);
  await showing(phone);
  assert.deepEqual(told(phone, view), [to(1)]);
  await showing(phone, 1);
  assert.deepEqual(told(phone, view), [to(1)]);
});

test("a tap for the other person switches to them, and waits for their page to be drawn", async () => {
  const { phone, view, inUse, other } = await two();
  await showing(phone);
  const tapped = pushedTo(TWO, 2);
  reads(phone, [tapped, opened(2)]);
  phone.tap(tapped);
  await settled();
  assert.deepEqual(asked(other), [toHex(tapped)]);
  assert.deepEqual(asked(inUse), []);
  const next = phone.renewed();
  phone.page().loaded(next);
  await settled();
  assert.deepEqual([told(phone, view), told(phone, next)], [[], []]);
  await showing(phone, undefined, next);
  assert.deepEqual(told(phone, next), [to(2)]);
});

test("a tap for a person whose link is not forked yet waits for it", async () => {
  const disk = new MemoryDisk();
  for (const file of ["keys/a", "persons/2/keys/a"])
    disk.files.set(`/data/${file}`, new Uint8Array());
  for (const [file, text] of Object.entries(MARKERS))
    disk.files.set(`/data/${file}`, new TextEncoder().encode(text));
  const phone = phoneShell(disk, { pushFolder: PUSH_FOLDER });
  const view = phone.open();
  const tapped = pushedTo(TWO, 2);
  reads(phone, [tapped, opened(2)]);
  phone.tap(tapped);
  await settled();
  assert.equal(phone.links.length, 1, "the other waits for the first phase");
  phone.links[0]?.say({ is: "event", event: "link:phase", payload: { is: "paired" } });
  await settled();
  const other = phone.links[1];
  assert.ok(other);
  assert.deepEqual(asked(other), [toHex(tapped)]);
  const next = phone.renewed();
  phone.page().loaded(next);
  await settled();
  await showing(phone, undefined, next);
  assert.deepEqual(told(phone, next), [to(2)]);
  assert.deepEqual(told(phone, view), []);
});

test("a tap over an envelope that does not open, of no person or that is no envelope leaves the app where it is", async () => {
  const { phone, view, inUse, other } = await two();
  await showing(phone);
  reads(phone);
  phone.tap(pushedTo(TWO, 2));
  await settled();
  assert.equal(asked(other).length, 1);
  phone.tap(pushedTo("f6".repeat(32), 3));
  phone.tap(new Uint8Array([1, 2, 3]));
  phone.tap(new Uint8Array());
  await settled();
  assert.equal(asked(other).length, 1, "no link is asked for a phone that is no person's");
  assert.deepEqual(asked(inUse), []);
  assert.deepEqual(told(phone, view), []);
  assert.throws(() => phone.renewed(), /no new view was asked/);
});

test("a tap over a refused switch is dropped", async () => {
  const { phone, view, inUse } = await two();
  await showing(phone);
  inUse.say({ is: "event", event: "link:phase", payload: { is: "sheet", context: "c" } });
  const tapped = pushedTo(TWO, 2);
  reads(phone, [tapped, opened(2)]);
  phone.tap(tapped);
  await settled();
  assert.throws(() => phone.renewed(), /no new view was asked/);
  assert.deepEqual(told(phone, view), []);
});

test("another person chosen by hand while the envelope is read drops the tap", async () => {
  const { phone, view, inUse } = await two();
  await showing(phone);
  const tapped = pushedTo(ONE, 1);
  phone.unanswered.add("push:read");
  phone.tap(tapped);
  await settled();
  const next = await switched(phone, "2");
  const call = inUse.posted.find((m) => m.is === "call" && m.channel === "push:read");
  assert.ok(call?.is === "call");
  inUse.say({ is: "result", id: call.id, value: [opened(1)] });
  await settled();
  assert.throws(() => phone.renewed(), /no new view was asked/, "no switch back");
  await showing(phone, undefined, next);
  assert.deepEqual([told(phone, view), told(phone, next)], [[], []]);
});

test("another person chosen by hand before the page is drawn drops the tap, also once back", async () => {
  const { phone, view } = await two();
  const tapped = pushedTo(ONE, 1);
  reads(phone, [tapped, opened(1)]);
  phone.tap(tapped);
  await settled();
  await switched(phone, "2");
  const back = await switched(phone, "1");
  await showing(phone, undefined, back);
  assert.deepEqual([told(phone, view), told(phone, back)], [[], []]);
});

test("a person chosen while the tap's own switch is under way drops the tap", async () => {
  const { phone } = await two();
  const tapped = pushedTo(TWO, 2);
  reads(phone, [tapped, opened(2)]);
  phone.tap(tapped);
  await settled();
  const taps = phone.renewed();
  const chosen = phone.main.persons.switchTo("1");
  phone.page().loaded(taps);
  await settled();
  const back = phone.renewed();
  phone.page().loaded(back);
  await chosen;
  await showing(phone, undefined, back);
  assert.deepEqual([told(phone, taps), told(phone, back)], [[], []]);
});

test("of two taps the last alone is followed", async () => {
  const { phone, view, inUse } = await two();
  await showing(phone);
  const first = pushedTo(ONE, 1);
  const last = pushedTo(ONE, 3);
  reads(phone, [first, opened(1)], [last, opened(3)]);
  phone.tap(first);
  phone.tap(last);
  await settled();
  assert.equal(asked(inUse).length, 2);
  assert.deepEqual(told(phone, view), [to(3)]);
});

test("a tap kept for a page is dropped when its pairing ends", async () => {
  const { phone, view, inUse } = await two();
  const tapped = pushedTo(ONE, 1);
  reads(phone, [tapped, opened(1)]);
  phone.tap(tapped);
  await settled();
  inUse.say({ is: "event", event: "link:phase", payload: { is: "unpaired" } });
  inUse.say({ is: "event", event: "link:phase", payload: { is: "paired" } });
  await showing(phone);
  assert.deepEqual(told(phone, view), []);
});

test("a later tap that opens nothing drops the one still waiting for the page", async () => {
  // One that does not open, one of no person and one that is no envelope.
  for (const nothing of [pushedTo(ONE, 9), pushedTo("f6".repeat(32), 3), new Uint8Array([9])]) {
    const { phone, view } = await two();
    const tapped = pushedTo(ONE, 1);
    reads(phone, [tapped, opened(1)]);
    phone.tap(tapped);
    await settled();
    phone.tap(nothing);
    await settled();
    await showing(phone);
    assert.deepEqual(told(phone, view), []);
  }
});

test("the notification of the thread on screen is silent, and no other", async () => {
  const { phone, view } = await two();
  const silent = `${ONE}/${CHANNEL}/${thread(1)}`;
  assert.equal(phone.presents(silent), false, "no page has said what it shows");
  await showing(phone, 1);
  assert.equal(phone.presents(silent), true);
  assert.equal(phone.presents(`${TWO}/${CHANNEL}/${thread(1)}`), false, "another person's");
  assert.equal(phone.presents(`${ONE}/${CHANNEL}/${thread(2)}`), false, "another thread");
  assert.equal(phone.presents(""), false, "the fixed text has no thread");
  await showing(phone);
  assert.equal(phone.presents(silent), false, "the thread was left");
  await showing(phone, 1);
  const next = (await switching(phone, "2")).view;
  assert.equal(phone.presents(silent), false, "their view is gone");
  assert.notEqual(next, view);
});

test("a person with no device of their own silences nothing", async () => {
  const { phone } = await two({});
  await showing(phone, 1);
  assert.equal(phone.presents(`undefined/${CHANNEL}/${thread(1)}`), false);
});

test("the page is given the names of what iOS shows of its person, and takes away by iOS's identifiers", async () => {
  const { phone, inUse, other } = await two();
  const mine = pushedTo(ONE, 1);
  const unread = pushedTo(ONE, 2);
  const theirs = pushedTo(TWO, 3);
  reads(phone, [mine, opened(1)], [theirs, opened(3)]);
  phone.shownByIOS.push(
    { identifier: "ios-1", envelope: mine },
    { identifier: "ios-2", envelope: unread },
    { identifier: "ios-3", envelope: theirs },
    { identifier: "ios-4", envelope: new Uint8Array([9]) },
  );
  const delivered = await phone.request("notify:delivered");
  assert.deepEqual(delivered, { is: "ok", value: [request(1)] });
  assert.deepEqual(asked(inUse), [toHex(mine), toHex(unread)]);
  assert.deepEqual(asked(other), []);
  const removed = await phone.request("notify:remove", { ids: [request(1), request(3)] });
  assert.equal(removed.is, "ok");
  assert.deepEqual(phone.removedByIOS, ["ios-1"]);
});

test("an envelope is opened once: a later judgement asks the link for the new ones alone", async () => {
  const { phone, inUse } = await two();
  const [first, second, unread] = [pushedTo(ONE, 1), pushedTo(ONE, 2), pushedTo(ONE, 4)];
  reads(phone, [first, opened(1)], [second, opened(2)]);
  const delivered = () => phone.request("notify:delivered");
  phone.shownByIOS.push(
    { identifier: "ios-1", envelope: first },
    { identifier: "ios-4", envelope: unread },
  );
  assert.deepEqual(await delivered(), { is: "ok", value: [request(1)] });
  assert.deepEqual(asked(inUse), [first, unread].map(toHex));
  phone.shownByIOS.push({ identifier: "ios-2", envelope: second });
  assert.deepEqual(await delivered(), { is: "ok", value: [request(1), request(2)] });
  // One that did not open is tried again: it may open next time.
  assert.deepEqual(asked(inUse), [first, unread, unread, second].map(toHex));
  phone.shownByIOS.splice(1, 1);
  assert.deepEqual(await delivered(), { is: "ok", value: [request(1), request(2)] });
  assert.equal(asked(inUse).length, 4, "nothing new, nothing asked");
  // Two notifications of one request go together.
  phone.shownByIOS.push({ identifier: "ios-5", envelope: first });
  await delivered();
  await phone.request("notify:remove", { ids: [request(1)] });
  assert.deepEqual(phone.removedByIOS, ["ios-1", "ios-5"]);
});

test("with nothing of theirs shown the link is asked nothing, and a link that answers nothing names nothing", async () => {
  const { phone, inUse } = await two();
  assert.deepEqual(await phone.request("notify:delivered"), { is: "ok", value: [] });
  assert.deepEqual(asked(inUse), []);
  phone.shownByIOS.push({ identifier: "ios-1", envelope: pushedTo(ONE, 1) });
  // As the link client answers while its link is not running.
  phone.answers.set("push:read", []);
  assert.deepEqual(await phone.request("notify:delivered"), { is: "ok", value: [] });
});

/** A phone with these files that iOS shows one notification of each device to, the third of no person. */
async function atStart(files: Record<string, string>, change?: (disk: MemoryDisk) => void) {
  const disk = new MemoryDisk();
  for (const file of ["keys/a", "persons/2/keys/a"])
    disk.files.set(`/data/${file}`, new Uint8Array());
  for (const [file, text] of Object.entries(files))
    disk.files.set(`/data/${file}`, new TextEncoder().encode(text));
  change?.(disk);
  const phone = phoneShell(disk, { pushFolder: PUSH_FOLDER });
  for (const [identifier, device] of [
    ["one", ONE],
    ["two", TWO],
    ["gone", "f6".repeat(32)],
  ] as const)
    phone.shownByIOS.push({ identifier, envelope: pushedTo(device, 1) });
  phone.shownByIOS.push({ identifier: "unread", envelope: new Uint8Array([9]) });
  await settled();
  return phone;
}

test("at the start the notifications of a device that is no person's are taken away", async () => {
  assert.deepEqual((await atStart(MARKERS)).removedByIOS, ["gone"]);
  // A person with no `push.json` has no device id.
  assert.deepEqual((await atStart({ "push.json": marker(ONE) })).removedByIOS, ["two", "gone"]);
});

test("nothing is taken away while a push.json or the persons' folder cannot be read", async () => {
  const unreadable = await atStart(MARKERS, (disk) =>
    disk.unreadable.add("/data/persons/2/push.json"),
  );
  assert.deepEqual(unreadable.removedByIOS, []);
  const locked = await atStart(MARKERS, (disk) => {
    disk.locked = true;
  });
  assert.deepEqual(locked.removedByIOS, []);
  const unlisted = await atStart(MARKERS, (disk) => disk.unreadable.add("/data/persons"));
  assert.deepEqual(unlisted.removedByIOS, []);
});

test("without the app group iOS is asked nothing", async () => {
  const phone = phoneShell();
  let reads = 0;
  phone.host.system.delivered = (done) => {
    reads++;
    done([]);
  };
  phone.open();
  phone.links[0]?.say({ is: "event", event: "link:phase", payload: { is: "unpaired" } });
  await settled();
  assert.equal(reads, 0);
});

test("a pairing that ends takes away what is no person's, and a removed device what is its person's", async () => {
  const { phone, disk, inUse, other } = await two();
  await settled();
  const shows = () => {
    phone.removedByIOS.length = 0;
    phone.shownByIOS.length = 0;
    phone.shownByIOS.push(
      { identifier: "one", envelope: pushedTo(ONE, 1) },
      { identifier: "two", envelope: pushedTo(TWO, 1) },
    );
  };
  // Another of the person's devices removed this one: `push.json` still names it.
  shows();
  other.say({ is: "event", event: "link:phase", payload: { is: "removed" } });
  await settled();
  assert.deepEqual(phone.removedByIOS, ["two"]);
  // Unpaired: the link has erased `push.json` before it says so.
  shows();
  disk.files.delete("/data/push.json");
  inUse.say({ is: "event", event: "link:phase", payload: { is: "unpaired" } });
  await settled();
  assert.deepEqual(phone.removedByIOS, ["one"]);
});

/** The page's own screens go with these: it says nothing of them until it is paired again. */
const FAULT = { is: "fault", kind: "failed", advice: "x" } as const;

test("a notification shows while a fault's screen stands in place of its thread; a link that starts again keeps it silent", async () => {
  const { phone, inUse } = await two();
  await showing(phone, 1);
  const silent = `${ONE}/${CHANNEL}/${thread(1)}`;
  inUse.say({ is: "event", event: "link:phase", payload: { is: "starting" } });
  await settled();
  assert.equal(phone.presents(silent), true, "its screen stays");
  inUse.say({ is: "event", event: "link:phase", payload: FAULT });
  await settled();
  assert.equal(phone.presents(silent), false);
});

test("a tap at a fault's screen is kept for the page's next word once paired", async () => {
  const { phone, inUse, view } = await two();
  await showing(phone);
  inUse.say({ is: "event", event: "link:phase", payload: FAULT });
  const tapped = pushedTo(ONE, 1);
  reads(phone, [tapped, opened(1)]);
  phone.tap(tapped);
  await settled();
  assert.deepEqual(told(phone, view), []);
  inUse.say({ is: "event", event: "link:phase", payload: { is: "paired" } });
  await showing(phone);
  assert.deepEqual(told(phone, view), [to(1)]);
});

test("a word of the thread sent before the page heard of the fault, and received after it, silences nothing", async () => {
  const { phone, inUse, view } = await two();
  await showing(phone);
  inUse.say({ is: "event", event: "link:phase", payload: FAULT });
  await showing(phone, 1);
  assert.equal(phone.presents(`${ONE}/${CHANNEL}/${thread(1)}`), false);
  // Nor is that view taken as drawn: a tap still waits for the page's next word once paired.
  const tapped = pushedTo(ONE, 1);
  reads(phone, [tapped, opened(1)]);
  phone.tap(tapped);
  await settled();
  await showing(phone, 1);
  assert.deepEqual(told(phone, view), []);
  inUse.say({ is: "event", event: "link:phase", payload: { is: "paired" } });
  await showing(phone);
  assert.deepEqual(told(phone, view), [to(1)]);
});
