// What the read marks decide (sessions board read marks design): the floor set once, at the first use, a reply
// after the floor and the mark is unread, marking reads it, a newer reply lights it again, the pruning by the marks' own times and by the cap, and
// what is written to this Mac's settings and when (P6 plan 4, "Read marks, on disk").
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { MAX_MARKS, type Prefs } from "../../../desktop/host-interface.ts";
import { createPrefs } from "../../../desktop/main/prefs.ts";
import { startReadMarks } from "../../../desktop/pages/requests/board/read-marks.ts";
import { newThread, type Thread } from "../../../desktop/pages/shared/reading/thread.ts";
import { tempDirSync } from "../../support/temp.ts";
import { hexOf } from "../reading/fixtures.ts";
import { loadedMarks, marksHost } from "./marks-host.ts";

const DAY = 86_400_000;
const START = 1_800_000_000_000;
const CHANNEL = hexOf(0xab, 32);
const OTHER = hexOf(0xcd, 32);

const key = (n: number) => n.toString(16).padStart(96, "0");
const stored = (n: number, channel = CHANNEL) => `${channel}/${key(n)}`;

/** The thread `n`, whose newest reply came `replied` ms after `START`. */
const thread = (replied: number | undefined, n = 1): Thread => ({
  ...newThread(key(n)),
  ...(replied !== undefined && { lastReply: START + replied }),
});

/** Marks over fresh settings, with a clock the test moves. */
async function marks(host = marksHost()) {
  const clock = { now: START };
  return { host, clock, marks: await loadedMarks(host, () => clock.now) };
}

test("the floor is set at the first use, once, and written at once with no mark", async () => {
  const host = marksHost();
  const clock = { now: START };
  const first = await loadedMarks(host, () => clock.now);
  assert.equal(host.writes.length, 0, "loading sets none");
  clock.now = START + 3_600_000;
  assert.equal(first.isUnread(CHANNEL, thread(1)), false);
  assert.deepEqual(host.writes, [{ read: { floor: START + 3_600_000, marks: {} } }]);
  clock.now = START + 7_200_000;
  first.isUnread(CHANNEL, thread(1));
  (await loadedMarks(host, () => clock.now)).isUnread(CHANNEL, thread(1));
  assert.equal(host.writes.length, 1, "a later use and a later launch write nothing");
  assert.equal(host.read?.floor, START + 3_600_000);
});

test("the floor is also set by the first mark read", async () => {
  const { host, marks: m } = await marks();
  m.markRead(CHANNEL, thread(100));
  assert.equal(host.writes[0]?.read?.floor, START);
  assert.equal(host.read?.floor, START);
});

test("no mark is written for a reply at or before the floor", async () => {
  const { host, marks: m } = await marks();
  m.markRead(CHANNEL, thread(0, 1));
  m.markRead(CHANNEL, thread(-60_000, 2));
  assert.deepEqual(host.read?.marks, {});
  assert.equal(host.writes.length, 1, "the floor alone");
  m.markRead(CHANNEL, thread(1, 3));
  assert.deepEqual(host.read?.marks, { [stored(3)]: START + 1 });
});

test("a reply at or before the first use is read, one after it with no mark is unread", async () => {
  const { marks: m } = await marks();
  assert.equal(m.isUnread(CHANNEL, thread(-60_000)), false, "before the floor");
  assert.equal(m.isUnread(CHANNEL, thread(0)), false, "at the floor");
  assert.equal(m.isUnread(CHANNEL, thread(1)), true);
});

test("a thread with no reply is never unread, and asks for no floor", async () => {
  const { host, marks: m } = await marks();
  assert.equal(m.isUnread(CHANNEL, thread(undefined)), false);
  m.markRead(CHANNEL, thread(undefined));
  assert.equal(m.isUnread(CHANNEL, thread(undefined)), false);
  assert.equal(host.writes.length, 0);
});

test("marking reads it, a newer reply lights it again, and the mark never goes back", async () => {
  const { marks: m } = await marks();
  m.markRead(CHANNEL, thread(100));
  assert.equal(m.isUnread(CHANNEL, thread(100)), false);
  assert.equal(m.isUnread(CHANNEL, thread(101)), true, "a newer reply");
  m.markRead(CHANNEL, thread(200));
  m.markRead(CHANNEL, thread(100));
  assert.equal(m.isUnread(CHANNEL, thread(200)), false, "an older value does not lower the mark");
});

test("an unchanged or an older mark writes nothing and tells nobody", async () => {
  const { host, marks: m } = await marks();
  m.markRead(CHANNEL, thread(100));
  const writes = host.writes.length;
  const before = m.get();
  let told = 0;
  m.subscribe(() => told++);
  m.markRead(CHANNEL, thread(100));
  m.markRead(CHANNEL, thread(50));
  assert.equal(host.writes.length, writes);
  assert.equal(m.get(), before);
  assert.equal(told, 0);
  m.markRead(CHANNEL, thread(101));
  assert.equal(told, 1);
  assert.notEqual(m.get(), before, "a mark that rises is a new snapshot");
});

test("asking whether a thread is unread tells nobody, since a render asks", async () => {
  const { marks: m } = await marks();
  let told = 0;
  m.subscribe(() => told++);
  const before = m.get();
  m.isUnread(CHANNEL, thread(1));
  assert.equal(told, 0);
  assert.equal(m.get(), before);
});

test("a mark belongs to its thread and its channel, stored under both", async () => {
  const { host, marks: m } = await marks();
  m.markRead(CHANNEL, thread(100));
  assert.equal(m.isUnread(CHANNEL, thread(100, 2)), true, "another thread");
  assert.equal(m.isUnread(OTHER, thread(100)), true, "the same key in another channel");
  assert.deepEqual(host.read?.marks, { [stored(1)]: START + 100 });
});

test("a second instance over the same settings reads what the first wrote", async () => {
  const { host, marks: first } = await marks();
  first.markRead(CHANNEL, thread(100));
  const second = await loadedMarks(host, () => START);
  assert.equal(second.isUnread(CHANNEL, thread(100)), false);
  assert.equal(second.isUnread(CHANNEL, thread(101)), true);
});

test("nothing is written before the settings are read; a thread drawn meanwhile is marked then", async () => {
  const host = marksHost({ floor: START, marks: { [stored(2)]: START + 5 } });
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const m = startReadMarks({ ...host, prefs: () => held.then(host.prefs) }, () => START + DAY);
  let told = 0;
  m.subscribe(() => told++);
  assert.equal(m.isUnread(CHANNEL, thread(1)), false, "nothing is known yet");
  m.markRead(CHANNEL, thread(300));
  m.markRead(CHANNEL, thread(200));
  assert.equal(host.writes.length, 0);
  answer();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(told, 1, "one change: the load");
  assert.deepEqual(host.read?.marks, { [stored(2)]: START + 5, [stored(1)]: START + 300 });
  assert.equal(host.writes.length, 1);
});

test("settings that cannot be read leave them as they are", async () => {
  const host = marksHost();
  const m = startReadMarks({ ...host, prefs: () => Promise.reject(new Error("no")) });
  await new Promise((resolve) => setImmediate(resolve));
  m.markRead(CHANNEL, thread(100));
  assert.equal(m.isUnread(CHANNEL, thread(100)), false);
  assert.equal(host.writes.length, 0);
});

test("a write drops marks older than 30 days before the newest and raises the floor", async () => {
  const { host, clock, marks: m } = await marks();
  m.markRead(CHANNEL, thread(10, 1));
  clock.now = START + 31 * DAY;
  m.markRead(CHANNEL, thread(31 * DAY, 2));
  assert.deepEqual(Object.keys(host.read?.marks ?? {}), [stored(2)]);
  assert.equal(host.read?.floor, START + DAY, "the newest mark less 30 days");
  assert.equal(
    m.isUnread(CHANNEL, thread(10, 1)),
    false,
    "a pruned thread never comes back unread",
  );
  assert.equal(m.isUnread(CHANNEL, thread(31 * DAY, 1)), true, "a reply after the floor is");
});

test("a mark inside 30 days of the newest stays", async () => {
  const { host, clock, marks: m } = await marks();
  m.markRead(CHANNEL, thread(10, 1));
  clock.now = START + 29 * DAY;
  m.markRead(CHANNEL, thread(29 * DAY, 2));
  assert.equal(Object.keys(host.read?.marks ?? {}).length, 2);
  assert.equal(m.isUnread(CHANNEL, thread(10, 1)), false);
});

test("the pruning follows the marks and not this Mac's clock", async () => {
  const { host, clock, marks: m } = await marks();
  m.markRead(CHANNEL, thread(10, 1));
  clock.now = START + 1000 * DAY;
  m.markRead(CHANNEL, thread(20, 2));
  assert.equal(Object.keys(host.read?.marks ?? {}).length, 2);
  assert.equal(host.read?.floor, START);
  assert.equal(m.isUnread(CHANNEL, thread(30, 3)), true);
});

test("one bot's clock far ahead prunes no other mark and raises the floor over no reply", async () => {
  const { host, marks: m } = await marks();
  m.markRead(CHANNEL, thread(10, 1));
  m.markRead(CHANNEL, thread(1000 * DAY, 2));
  assert.equal(Object.keys(host.read?.marks ?? {}).length, 2);
  assert.equal(m.isUnread(CHANNEL, thread(20, 3)), true);
});

test("the floor never goes back", async () => {
  const { host, marks: m } = await marks(marksHost({ floor: START + 100 * DAY, marks: {} }));
  m.markRead(CHANNEL, thread(101 * DAY));
  assert.equal(host.read?.floor, START + 100 * DAY);
});

test("a mark in the future is kept and hides later replies until its time", async () => {
  const { marks: m } = await marks();
  m.markRead(CHANNEL, thread(3_600_000));
  assert.equal(m.isUnread(CHANNEL, thread(3_000_000)), false);
  assert.equal(m.isUnread(CHANNEL, thread(3_600_001)), true);
});

/** Settings that hold `count` marks, the one of thread `n` at `n` ms after `START`. */
const full = (count: number) =>
  marksHost({
    floor: START,
    marks: Object.fromEntries(
      Array.from({ length: count }, (_, i) => [stored(i + 1), START + i + 1]),
    ),
  });

test("a map at the cap takes a mark it holds without dropping one", async () => {
  const { host, marks: m } = await marks(full(MAX_MARKS));
  m.markRead(CHANNEL, thread(DAY, 1));
  assert.equal(Object.keys(host.read?.marks ?? {}).length, MAX_MARKS);
  assert.equal(host.read?.floor, START);
});

test("a map past the cap loses its oldest, and the floor rises to the newest one it dropped", async () => {
  const { host, marks: m } = await marks(full(MAX_MARKS));
  m.markRead(CHANNEL, thread(DAY, MAX_MARKS + 1));
  const kept = host.read?.marks ?? {};
  assert.equal(Object.keys(kept).length, MAX_MARKS);
  assert.equal(kept[stored(1)], undefined);
  assert.equal(kept[stored(2)], START + 2);
  assert.equal(kept[stored(MAX_MARKS + 1)], START + DAY);
  assert.equal(host.read?.floor, START + 1);
  assert.equal(m.isUnread(CHANNEL, thread(1, 1)), false, "the dropped thread stays read");
});

test("a mark older than every mark of a full map is dropped at once and stays read", async () => {
  const host = full(MAX_MARKS);
  const { marks: m } = await marks(host);
  m.markRead(CHANNEL, thread(1, MAX_MARKS + 1));
  assert.equal(Object.keys(host.read?.marks ?? {}).length, MAX_MARKS);
  assert.equal(m.isUnread(CHANNEL, thread(1, MAX_MARKS + 1)), false);
  const writes = host.writes.length;
  m.markRead(CHANNEL, thread(1, MAX_MARKS + 1));
  assert.equal(host.writes.length, writes);
});

test("a time that is no whole number, or past a safe one, is written as one the settings take, once", async () => {
  const { host, marks: m } = await marks();
  m.markRead(CHANNEL, thread(100.5, 1));
  assert.equal(host.read?.marks[stored(1)], START + 101);
  assert.equal(m.isUnread(CHANNEL, thread(100.5, 1)), false);
  const far = { ...newThread(key(2)), lastReply: 1e300 };
  m.markRead(CHANNEL, far);
  assert.equal(host.read?.marks[stored(2)], Number.MAX_SAFE_INTEGER);
  assert.equal(m.isUnread(CHANNEL, far), false);
  const writes = host.writes.length;
  m.markRead(CHANNEL, far);
  m.markRead(CHANNEL, thread(100.5, 1));
  assert.equal(host.writes.length, writes);
});

/** Marks over fresh settings, with how many times they told their listeners. */
async function watched(host = marksHost()) {
  const m = await marks(host);
  const counted = { ...m, told: 0 };
  m.marks.subscribe(() => counted.told++);
  return counted;
}

test("another writer's marks are taken from prefs:changed, and told", async () => {
  const w = await watched();
  w.marks.markRead(CHANNEL, thread(100, 1));
  const before = w.marks.get();
  const writes = w.host.writes.length;
  assert.equal(w.marks.isUnread(CHANNEL, thread(500, 2)), true);
  w.host.hear({ floor: START, marks: { [stored(2)]: START + 500 } });
  assert.equal(w.marks.isUnread(CHANNEL, thread(500, 2)), false);
  assert.equal(w.marks.isUnread(CHANNEL, thread(100, 1)), false, "its own mark stays");
  assert.equal(w.told, 2, "its own mark, then the other's");
  assert.notEqual(w.marks.get(), before);
  assert.equal(w.host.writes.length, writes, "what was heard is not written back");
  // The next write carries both, so that nothing depends on the order they land in.
  w.marks.markRead(CHANNEL, thread(200, 3));
  assert.deepEqual(w.host.writes.at(-1)?.read?.marks, {
    [stored(1)]: START + 100,
    [stored(2)]: START + 500,
    [stored(3)]: START + 200,
  });
});

test("a later floor of another writer is taken and told", async () => {
  const w = await watched();
  assert.equal(w.marks.isUnread(CHANNEL, thread(100)), true);
  w.host.hear({ floor: START + 100, marks: {} });
  assert.equal(w.told, 1);
  assert.equal(w.marks.isUnread(CHANNEL, thread(100)), false);
  assert.equal(w.marks.isUnread(CHANNEL, thread(101)), true);
});

test("a change of the settings that raises no mark and no floor tells nobody", async () => {
  const w = await watched(marksHost({ floor: START, marks: { [stored(1)]: START + 100 } }));
  const before = w.marks.get();
  w.host.hear(); // another setting changed
  w.host.hear(w.host.read); // the echo of a write
  w.host.hear({ floor: START - 5, marks: { [stored(1)]: START + 50, [stored(2)]: START } });
  assert.equal(w.told, 0);
  assert.equal(w.marks.get(), before);
  assert.equal(w.marks.isUnread(CHANNEL, thread(100, 1)), false, "nothing went back");
  assert.equal(w.host.writes.length, 0);
});

test("another writer's marks heard before the settings are read are not lost to the older answer", async () => {
  const host = marksHost();
  let answer: (prefs: Prefs) => void = () => {};
  const held = new Promise<Prefs>((resolve) => {
    answer = resolve;
  });
  const older = await host.prefs();
  const m = startReadMarks({ ...host, prefs: () => held }, () => START + DAY);
  let told = 0;
  m.subscribe(() => told++);
  host.hear({ floor: START, marks: { [stored(2)]: START + 500 } });
  assert.equal(told, 0, "nothing is drawn yet");
  assert.equal(host.writes.length, 0);
  answer({ ...older, read: { floor: START - DAY, marks: { [stored(2)]: START + 5 } } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(told, 1);
  assert.equal(m.isUnread(CHANNEL, thread(500, 2)), false, "the later mark");
  assert.equal(m.isUnread(CHANNEL, thread(-1, 3)), false, "the later floor");
  assert.equal(host.writes.length, 0);
});

test("its own marks and another writer's past the cap together are written under it", async () => {
  const w = await watched(full(MAX_MARKS));
  const others = Object.fromEntries(
    Array.from({ length: 10 }, (_, i) => [stored(i + 1, OTHER), START + DAY + i]),
  );
  w.host.hear({ floor: START, marks: others });
  w.marks.markRead(CHANNEL, thread(2 * DAY, MAX_MARKS + 1));
  // `marksHost` refuses a write the contract does not take.
  const written = w.host.writes.at(-1)?.read;
  assert.equal(Object.keys(written?.marks ?? {}).length, MAX_MARKS);
  assert.equal(written?.floor, START + 11);
});

/** The settings of one Mac as two windows reach them: the product's own store, with each change told to both. */
function twoWindows() {
  const store = createPrefs(join(tempDirSync("pardner-test-marks-"), "prefs.json"));
  const listeners = new Set<(prefs: Prefs) => void>();
  const writes: Promise<void>[] = [];
  const window = () => ({
    prefs: () => store.get(),
    setPrefs: (change: Parameters<typeof store.set>[0]) => {
      const write = store.set(change).then((next) => {
        for (const listener of listeners) listener(next);
      });
      writes.push(write);
      return write.then(() => undefined);
    },
    onPrefs: (listener: (prefs: Prefs) => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  });
  return { store, window, settled: () => Promise.all(writes) };
}

test("two windows marking at once lose no mark, and each shows the other's", async () => {
  const mac = twoWindows();
  const main = startReadMarks(mac.window(), () => START);
  const own = startReadMarks(mac.window(), () => START);
  await mac.store.get();
  // Neither has heard of the other's write when it makes its own.
  main.markRead(CHANNEL, thread(100, 1));
  own.markRead(CHANNEL, thread(200, 2));
  await mac.settled();
  assert.deepEqual((await mac.store.get()).read, {
    floor: START,
    marks: { [stored(1)]: START + 100, [stored(2)]: START + 200 },
  });
  assert.equal(main.isUnread(CHANNEL, thread(200, 2)), false);
  assert.equal(own.isUnread(CHANNEL, thread(100, 1)), false);
});
