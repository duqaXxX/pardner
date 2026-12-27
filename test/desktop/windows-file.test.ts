/**
 * The thread windows kept from one run to the next (`desktop/main/windows-file.ts`): the file `windows.json` of a person's folder, bounded
 * on its read, and what the app does with it at a quit, at the start and at the end of a pairing. The real windows and the real quit are
 * `window/thread-restore.window.ts`.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  createWindowsFile,
  keepThreadWindows,
  MAX_HOSTS,
  MAX_TABS,
  type SavedHost,
  type WindowsFile,
} from "../../desktop/main/windows-file.ts";
import { tempDirSync } from "../support/temp.ts";

const CHANNEL = "ab".repeat(32);
const keyOf = (n: number) => n.toString(16).padStart(96, "0");
const tab = (n: number) => ({ channel: CHANNEL, thread: keyOf(n) });
const BOUNDS = { x: -1440, y: 25, width: 700, height: 520 };
const host = (first: number, count: number, shown = 0): SavedHost => ({
  bounds: BOUNDS,
  shown,
  tabs: Array.from({ length: count }, (_, i) => tab(first + i)),
});

/** A path in a data folder that does not exist yet, as at a first start. */
const fresh = () => join(tempDirSync("pardner-test-windows-"), "data", "windows.json");
const seeded = (text: string) => {
  const file = fresh();
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
  return file;
};

test("the hosts written are the hosts read: bounds, the shown tab and the tabs in order", async () => {
  const file = fresh();
  const hosts = [host(1, 3, 2), host(4, 1)];
  await createWindowsFile(file).write(hosts);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { hosts });
  assert.deepEqual(await createWindowsFile(file).read(), hosts);
});

test("no file reads as no host, and logs nothing", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  assert.deepEqual(await createWindowsFile(fresh()).read(), []);
  assert.equal(logged.mock.callCount(), 0);
});

test(`at most ${MAX_HOSTS} hosts and ${MAX_TABS} tabs are read back, the first ones; a host whose shown tab was cut shows its first`, async () => {
  const many = Array.from({ length: MAX_HOSTS + 5 }, (_, i) => host(i + 1, 1));
  assert.equal(
    (await createWindowsFile(seeded(JSON.stringify({ hosts: many }))).read()).length,
    MAX_HOSTS,
  );

  // 150 tabs, then 80 of which 50 are read, then a host with none left.
  const wide = [host(1, 150), host(1000, 80, 70), host(2000, 3)];
  const read = await createWindowsFile(seeded(JSON.stringify({ hosts: wide }))).read();
  assert.deepEqual(
    read.map(({ tabs, shown }) => [tabs.length, shown]),
    [
      [150, 0],
      [50, 0],
    ],
  );
  assert.deepEqual(read[1]?.tabs.at(-1), tab(1049));
});

test("a thread listed twice is read back once, where it is first, in one host or across hosts; a host left with none is not read back", async () => {
  const twice = [
    { bounds: BOUNDS, shown: 3, tabs: [tab(1), tab(2), tab(1), tab(3)] },
    { bounds: BOUNDS, shown: 1, tabs: [tab(4), tab(2)] },
    { bounds: BOUNDS, shown: 0, tabs: [tab(3)] },
  ];
  assert.deepEqual(await createWindowsFile(seeded(JSON.stringify({ hosts: twice }))).read(), [
    { bounds: BOUNDS, shown: 2, tabs: [tab(1), tab(2), tab(3)] },
    // Its shown tab was the repeat: the first one is shown.
    { bounds: BOUNDS, shown: 0, tabs: [tab(4)] },
  ]);

  // A repeat takes nothing of the bound.
  const wide = [host(1, 150), host(1, 150), host(1000, 60)];
  const read = await createWindowsFile(seeded(JSON.stringify({ hosts: wide }))).read();
  assert.deepEqual(
    read.map(({ tabs }) => tabs.length),
    [150, 50],
  );
});

test("a host with no tab is not read back", async () => {
  const file = seeded(JSON.stringify({ hosts: [host(1, 0), host(2, 1)] }));
  assert.deepEqual(await createWindowsFile(file).read(), [host(2, 1)]);
});

for (const [what, text] of [
  ["not JSON", "{ hosts: ["],
  ["no hosts", JSON.stringify({ windows: [] })],
  ["a list for the file", JSON.stringify([host(1, 1)])],
  ["a field beside the hosts", JSON.stringify({ hosts: [host(1, 1)], note: "secret words" })],
  ["no field at all", "{}"],
  [
    "a channel that is no id",
    JSON.stringify({ hosts: [{ ...host(1, 1), tabs: [{ channel: "c", thread: keyOf(1) }] }] }),
  ],
  [
    "an empty thread",
    JSON.stringify({ hosts: [{ ...host(1, 1), tabs: [{ channel: CHANNEL, thread: "" }] }] }),
  ],
  [
    "a field it does not know",
    JSON.stringify({ hosts: [{ ...host(1, 1), note: "secret words" }] }),
  ],
  [
    "bounds of no size",
    JSON.stringify({ hosts: [{ ...host(1, 1), bounds: { ...BOUNDS, width: 0 } }] }),
  ],
  [
    "bounds that are not integers",
    JSON.stringify({ hosts: [{ ...host(1, 1), bounds: { ...BOUNDS, x: 1.5 } }] }),
  ],
  ["a shown index that is negative", JSON.stringify({ hosts: [host(1, 1, -1)] })],
] as const)
  test(`a file with ${what} is unreadable: it reads as no host, is deleted, and the log holds none of it`, async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    const file = seeded(text);
    assert.deepEqual(await createWindowsFile(file).read(), []);
    assert.equal(existsSync(file), false);
    assert.equal(logged.mock.callCount(), 1);
    const line = String(logged.mock.calls[0]?.arguments[0]);
    assert.match(line, /^pardner: /);
    for (const secret of ["secret", CHANNEL, "hosts", "windows.json"])
      assert.equal(line.includes(secret), false, secret);
  });

test("a remove of no file does nothing", async () => {
  await createWindowsFile(fresh()).remove();
});

/**
 * The keeper over a file of the test's own: what was asked, restored and written, in order. `answer` may never come, or be made for each
 * question.
 */
function rig(
  stored: SavedHost[] = [],
  answer: boolean | Promise<boolean> | (() => Promise<boolean>) = true,
  start = true,
) {
  const log: string[] = [];
  let kept: SavedHost[] | undefined = stored.length > 0 ? stored : undefined;
  let open: SavedHost[] = [];
  const restored: SavedHost[][] = [];
  const asked: number[] = [];
  // A read, a write or a remove ends when the test says, when `hold` is set.
  const held: (() => void)[] = [];
  let hold = false;
  const done = () =>
    hold ? new Promise<void>((resolve) => held.push(resolve)) : Promise.resolve();
  const file: WindowsFile = {
    read: async () => {
      await done();
      log.push("read");
      return kept ?? [];
    },
    write: async (hosts) => {
      await done();
      kept = hosts;
      log.push(`write ${hosts.length}`);
    },
    remove: async () => {
      await done();
      kept = undefined;
      log.push("remove");
    },
  };
  // The list of the main window's close, which `snapshot` gives while it is kept, as `thread-windows.ts` does.
  let closed: SavedHost[] | undefined;
  const keeper = keepThreadWindows({
    file,
    start,
    windows: {
      snapshot: () => closed ?? open,
      closed: () => closed ?? [],
      forget: (hosts) => {
        if (closed === hosts) closed = undefined;
      },
      restore: (hosts) => void restored.push(hosts),
    },
    ask: async (threads) => {
      asked.push(threads);
      log.push("ask");
      return typeof answer === "function" ? answer() : answer;
    },
  });
  return {
    keeper,
    log,
    asked,
    restored,
    kept: () => kept,
    opened: (hosts: SavedHost[]) => {
      open = hosts;
    },
    /** The owner closed the main window with `hosts` open: with none, the list of an earlier close stays. */
    closeMain: (hosts: SavedHost[]) => {
      if (hosts.length > 0) closed = hosts;
      open = [];
    },
    closedList: () => closed,
    hold: () => {
      hold = true;
    },
    release: () => {
      for (const resolve of held.splice(0)) resolve();
    },
  };
}

const settled = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve));
};

test("no file, or a file with no host: no question, and nothing is opened", async () => {
  const r = rig();
  r.keeper.shown();
  r.keeper.pairing(true);
  await settled();
  assert.deepEqual(r.asked, []);
  assert.deepEqual(r.restored, []);
});

test("Reopen: the owner is asked once, with the number of threads; the file goes at the answer, then each host opens once", async () => {
  const saved = [host(1, 3, 2), host(4, 1)];
  const r = rig(saved, true);
  r.keeper.shown();
  r.keeper.pairing(true);
  await settled();
  assert.deepEqual(r.asked, [4]);
  assert.deepEqual(r.log, ["read", "ask", "remove"]);
  assert.deepEqual(r.restored, [saved]);
  assert.equal(r.kept(), undefined);
});

test("Start without them: nothing opens, and the file goes all the same", async () => {
  const r = rig([host(1, 2)], false);
  r.keeper.shown();
  r.keeper.pairing(true);
  await settled();
  assert.deepEqual(r.asked, [2]);
  assert.deepEqual(r.restored, []);
  assert.equal(r.kept(), undefined);
});

test("the question waits for the main window and for the pairing, in either order, and comes once though `paired` comes again", async () => {
  const r = rig([host(1, 1)]);
  r.keeper.pairing(true);
  await settled();
  assert.deepEqual(r.asked, [], "not before the main window");
  r.keeper.shown();
  await settled();
  r.keeper.pairing(true);
  r.keeper.shown();
  await settled();
  assert.deepEqual(r.asked, [1]);
  assert.equal(r.restored.length, 1);

  const later = rig([host(1, 1)]);
  later.keeper.shown();
  await settled();
  assert.deepEqual(later.asked, [], "not before the pairing");
  later.keeper.pairing(true);
  await settled();
  assert.deepEqual(later.asked, [1]);
});

test("a pairing that ends while the question is up opens nothing at the answer", async () => {
  let answer: (reopen: boolean) => void = () => {};
  const restored: SavedHost[][] = [];
  const keeper = keepThreadWindows({
    file: { read: async () => [host(1, 1)], write: async () => {}, remove: async () => {} },
    windows: {
      snapshot: () => [],
      closed: () => [],
      forget: () => {},
      restore: (hosts) => void restored.push(hosts),
    },
    ask: () => new Promise((resolve) => (answer = resolve)),
  });
  keeper.shown();
  keeper.pairing(true);
  await settled();
  keeper.pairing(false);
  answer(true);
  await settled();
  assert.deepEqual(restored, []);
});

test("a quit while the question is unanswered leaves the file as it is: the owner chose neither", async () => {
  const r = rig([host(9, 1)], new Promise<boolean>(() => {}));
  r.keeper.shown();
  r.keeper.pairing(true);
  await settled();
  assert.deepEqual(r.asked, [1]);
  r.opened([host(1, 1)]);
  r.keeper.quitting();
  await r.keeper.leaving();
  assert.deepEqual(r.kept(), [host(9, 1)]);
  assert.deepEqual(r.log, ["read", "ask"]);
});

test("once a quit has begun the owner is asked nothing, and the file stays: a quit before the start's offer, or during its read", async () => {
  const before = rig([host(9, 1)]);
  before.keeper.quitting();
  before.keeper.pairing(true);
  before.keeper.shown();
  await settled();
  assert.deepEqual(before.asked, []);
  assert.deepEqual(before.kept(), [host(9, 1)]);

  const during = rig([host(9, 1)]);
  during.hold();
  during.keeper.shown();
  during.keeper.pairing(true);
  await settled();
  during.opened([host(1, 1)]);
  during.keeper.quitting();
  during.release();
  await settled();
  assert.deepEqual(during.asked, []);
  await during.keeper.leaving();
  assert.deepEqual(during.restored, []);
  assert.deepEqual(during.kept(), [host(9, 1)]);
  assert.deepEqual(during.log, ["read"]);
});

test("a quit while paired writes the open hosts, and deletes the file when none is open", async () => {
  const r = rig([host(9, 1)], false);
  r.keeper.pairing(true);
  r.opened([host(1, 2, 1)]);
  r.keeper.quitting();
  await r.keeper.leaving();
  assert.deepEqual(r.kept(), [host(1, 2, 1)]);

  const none = rig([host(9, 1)], false);
  none.keeper.pairing(true);
  none.keeper.quitting();
  await none.keeper.leaving();
  assert.equal(none.kept(), undefined);
});

test("a quit with no pairing held leaves the file as it is", async () => {
  const r = rig([host(9, 1)]);
  r.opened([host(1, 1)]);
  r.keeper.quitting();
  await r.keeper.leaving();
  assert.deepEqual(r.kept(), [host(9, 1)]);
  assert.deepEqual(r.log, []);
});

test("the quit waits for the save: `leaving` ends only once the write has", async () => {
  const r = rig();
  r.keeper.pairing(true);
  r.opened([host(1, 1)]);
  r.hold();
  r.keeper.quitting();
  let left = false;
  const leaving = r.keeper.leaving().then(() => {
    left = true;
  });
  await settled();
  assert.equal(left, false, "the write has not ended");
  r.release();
  await leaving;
  assert.deepEqual(r.kept(), [host(1, 1)]);
});

test("the `before-quit` that follows `will-quit` saves nothing: the windows are gone by then", async () => {
  const r = rig();
  r.keeper.pairing(true);
  r.opened([host(1, 1)]);
  r.keeper.quitting();
  await r.keeper.leaving();
  r.opened([]);
  r.keeper.quitting();
  await r.keeper.leaving();
  assert.deepEqual(r.kept(), [host(1, 1)]);
  assert.deepEqual(r.log, ["write 1"]);
});

test("a quit that never reached `will-quit` is followed by one that saves what is open then, written last", async () => {
  const r = rig();
  r.keeper.pairing(true);
  r.opened([host(1, 1)]);
  r.hold();
  r.keeper.quitting();
  r.opened([host(1, 1), host(2, 2)]);
  r.keeper.quitting();
  await settled();
  r.release();
  await settled();
  assert.deepEqual(r.kept(), [host(1, 1)], "the first save, while the second waits for it");
  r.release();
  await r.keeper.leaving();
  assert.deepEqual(r.kept(), [host(1, 1), host(2, 2)]);
});

test("a save that fails is logged with no content, and the quit goes on", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const keeper = keepThreadWindows({
    file: {
      read: async () => [],
      write: async () => {
        throw Object.assign(new Error(`EACCES: ${CHANNEL}`), { code: "EACCES" });
      },
      remove: async () => {},
    },
    windows: {
      snapshot: () => [host(1, 1)],
      closed: () => [],
      forget: () => {},
      restore: () => {},
    },
    ask: async () => false,
  });
  keeper.pairing(true);
  keeper.quitting();
  await keeper.leaving();
  assert.equal(logged.mock.callCount(), 1);
  const line = String(logged.mock.calls[0]?.arguments[0]);
  assert.match(line, /EACCES/);
  assert.equal(line.includes(CHANNEL), false);
});

test("the end of the pairing deletes the file", async () => {
  const r = rig([host(1, 1)], false);
  r.keeper.pairing(true);
  r.keeper.pairing(false);
  await r.keeper.leaving();
  assert.equal(r.kept(), undefined);
});

/** Answers the test gives one by one, for a rig whose questions wait for them. */
function answers() {
  const waiting: ((reopen: boolean) => void)[] = [];
  return {
    ask: () => new Promise<boolean>((resolve) => waiting.push(resolve)),
    give: (reopen: boolean) => waiting.shift()?.(reopen),
  };
}

test("a main window made again after its close asks about the list of that close: Reopen opens it and drops it", async () => {
  const r = rig([], true);
  r.keeper.pairing(true);
  r.keeper.shown();
  await settled();
  assert.deepEqual(r.asked, [], "the start's main window, with no file and no close");
  const list = [host(1, 3, 2), host(4, 1)];
  r.closeMain(list);
  r.keeper.shown();
  await settled();
  assert.deepEqual(r.asked, [4]);
  assert.deepEqual(r.restored, [list]);
  assert.equal(r.closedList(), undefined);
  assert.deepEqual(
    r.log,
    ["read", "ask"],
    "the file is read at the start alone, and the answer leaves it",
  );
});

test("Start without them drops the list and opens nothing: a quit then saves none", async () => {
  const r = rig([], false);
  r.keeper.pairing(true);
  r.keeper.shown();
  r.closeMain([host(1, 2)]);
  r.keeper.shown();
  await settled();
  assert.deepEqual(r.asked, [2]);
  assert.deepEqual(r.restored, []);
  assert.equal(r.closedList(), undefined);
  r.keeper.quitting();
  await r.keeper.leaving();
  assert.deepEqual(r.log, ["read", "ask", "remove"]);
});

test("each close and make asks again, and a make with no list asks nothing", async () => {
  const r = rig([], true);
  r.keeper.pairing(true);
  r.keeper.shown();
  r.closeMain([host(1, 1)]);
  r.keeper.shown();
  await settled();
  r.keeper.shown();
  await settled();
  r.closeMain([host(2, 2)]);
  r.keeper.shown();
  await settled();
  assert.deepEqual(r.asked, [1, 2]);
  r.closeMain([]);
  r.keeper.shown();
  await settled();
  assert.deepEqual(r.asked, [1, 2], "a close with no thread window open");
});

test("a quit while the question of the main window is up writes the list of its close", async () => {
  const r = rig([], new Promise<boolean>(() => {}));
  r.keeper.pairing(true);
  r.keeper.shown();
  const list = [host(1, 3, 2), host(4, 1)];
  r.closeMain(list);
  r.keeper.shown();
  await settled();
  assert.deepEqual(r.asked, [4]);
  r.keeper.quitting();
  await r.keeper.leaving();
  assert.deepEqual(r.kept(), list);
  assert.deepEqual(r.restored, []);
});

test("no question while no pairing is held: the list waits for the pairing", async () => {
  const r = rig([], true);
  r.keeper.shown();
  r.closeMain([host(1, 1)]);
  r.keeper.shown();
  await settled();
  assert.deepEqual(r.asked, []);
  r.keeper.pairing(true);
  await settled();
  assert.deepEqual(r.asked, [1]);
  assert.equal(r.restored.length, 1);
});

test("one question at a time: a list waits for the start's question, and a close and a make while one is up are asked next", async () => {
  const given = answers();
  const r = rig([host(9, 1)], given.ask);
  r.keeper.shown();
  r.keeper.pairing(true);
  await settled();
  assert.deepEqual(r.asked, [1], "the start's, on the file");
  r.closeMain([host(1, 2)]);
  r.keeper.shown();
  await settled();
  assert.deepEqual(r.asked, [1], "not while the start's is up");
  given.give(false);
  await settled();
  assert.deepEqual(r.asked, [1, 2]);

  const second = [host(5, 3)];
  r.closeMain(second);
  r.keeper.shown();
  await settled();
  given.give(true);
  await settled();
  assert.deepEqual(r.restored, [[host(1, 2)]]);
  assert.deepEqual(r.asked, [1, 2, 3], "the list of the close made while the question was up");
  assert.equal(r.closedList(), second, "kept: the answer dropped only the list it was about");
  given.give(false);
  await settled();
  assert.equal(r.closedList(), undefined);
});

test("a pairing that ends while the question of the main window is up opens nothing at the answer", async () => {
  const given = answers();
  const r = rig([], given.ask);
  r.keeper.pairing(true);
  r.keeper.shown();
  r.closeMain([host(1, 1)]);
  r.keeper.shown();
  await settled();
  r.keeper.pairing(false);
  given.give(true);
  await settled();
  assert.deepEqual(r.asked, [1]);
  assert.deepEqual(r.restored, []);
});

test("the end of a pairing drops the question of a main window made before it: a re-pairing asks nothing", async () => {
  const given = answers();
  const r = rig([host(9, 1)], given.ask);
  r.keeper.shown();
  r.keeper.pairing(true);
  await settled();
  // The list waits for the start's question.
  r.closeMain([host(1, 2)]);
  r.keeper.shown();
  await settled();
  r.keeper.pairing(false);
  given.give(false);
  await settled();
  // The rig keeps the list, which `thread-windows.ts` drops at the end of the pairing too: the keeper alone does not ask.
  r.keeper.pairing(true);
  await settled();
  assert.deepEqual(r.asked, [1]);
  assert.deepEqual(r.restored, []);
});

test("the real file: a quit writes it, the next start asks and deletes it", async () => {
  const path = fresh();
  const file = createWindowsFile(path);
  const first = keepThreadWindows({
    file,
    windows: {
      snapshot: () => [host(1, 2, 1)],
      closed: () => [],
      forget: () => {},
      restore: () => {},
    },
    ask: async () => false,
  });
  first.pairing(true);
  first.quitting();
  await first.leaving();
  assert.equal(existsSync(path), true);
  const restored: SavedHost[][] = [];
  const second = keepThreadWindows({
    file: createWindowsFile(path),
    windows: {
      snapshot: () => [],
      closed: () => [],
      forget: () => {},
      restore: (hosts) => void restored.push(hosts),
    },
    ask: async () => true,
  });
  second.shown();
  second.pairing(true);
  // The disk's read and remove take turns of their own, the remove after the restore: both waited on, with a bound.
  for (let i = 0; i < 500 && (restored.length === 0 || existsSync(path)); i++)
    await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(restored, [[host(1, 2, 1)]]);
  assert.equal(existsSync(path), false);
});

// The switch of persons (persons design, P4): the keeper of one person's file.

test("a switch away keeps the open thread windows as a quit does, and with none deletes the file", async () => {
  for (const [open, kept] of [
    [[host(1, 2)], [host(1, 2)]],
    [[], undefined],
  ] as const) {
    const r = rig([host(9, 1)], false);
    r.keeper.shown();
    r.keeper.pairing(true);
    await settled();
    r.opened([...open]);
    r.keeper.away();
    await settled();
    assert.deepEqual(r.kept(), kept);
  }
});

test("a switch away with the question unanswered leaves the file, and the answer that comes after does nothing", async () => {
  let answer: (reopen: boolean) => void = () => {};
  const r = rig([host(9, 1)], () => new Promise<boolean>((resolve) => (answer = resolve)));
  r.keeper.shown();
  r.keeper.pairing(true);
  await settled();
  r.opened([host(1, 1)]);
  r.keeper.away();
  answer(true);
  await settled();
  assert.deepEqual(r.kept(), [host(9, 1)]);
  assert.deepEqual(r.restored, []);
  assert.deepEqual(r.log, ["read", "ask"]);
});

test("a person left before their file was offered keeps it, and is not asked while they are away", async () => {
  const r = rig([host(9, 1)]);
  r.keeper.shown();
  r.keeper.away();
  r.keeper.pairing(true);
  await settled();
  assert.deepEqual(r.asked, []);
  assert.deepEqual(r.kept(), [host(9, 1)]);
});

test("a person who is not the one in use at the start is never asked, and a main window of theirs offers nothing", async () => {
  const r = rig([host(9, 1)], true, false);
  r.keeper.pairing(true);
  r.keeper.shown();
  await settled();
  assert.deepEqual(r.asked, []);
  assert.deepEqual(r.restored, []);
  assert.deepEqual(r.kept(), [host(9, 1)]);
});

test("a return opens the saved windows with no question and takes the file, once the person is paired", async () => {
  const r = rig([host(9, 2)], true, false);
  r.keeper.back();
  r.keeper.shown();
  await settled();
  assert.deepEqual(r.restored, [], "not before the pairing");
  assert.deepEqual(r.kept(), [host(9, 2)]);
  r.keeper.pairing(true);
  r.keeper.pairing(true);
  await settled();
  assert.deepEqual(r.asked, []);
  assert.deepEqual(r.restored, [[host(9, 2)]]);
  assert.equal(r.kept(), undefined);
});

test("a quit, a switch away or a file not read yet: what was not opened again stays in the file", async () => {
  for (const act of ["quitting", "away"] as const) {
    const unpaired = rig([host(9, 1)], true, false);
    unpaired.keeper.back();
    unpaired.opened([]);
    unpaired.keeper[act]();
    await settled();
    assert.deepEqual(unpaired.kept(), [host(9, 1)], `${act}, not paired yet`);

    const reading = rig([host(9, 1)], true, false);
    reading.keeper.pairing(true);
    reading.hold();
    reading.keeper.back();
    await settled();
    reading.keeper[act]();
    reading.release();
    await settled();
    assert.deepEqual(reading.restored, [], act);
    assert.deepEqual(reading.kept(), [host(9, 1)], `${act}, while the file was read`);
  }
});

test("a return reads the file after the save of the switch that left the person", async () => {
  const r = rig([], true);
  r.keeper.shown();
  r.keeper.pairing(true);
  await settled();
  r.log.length = 0;
  r.hold();
  r.opened([host(3, 1)]);
  r.keeper.away();
  r.keeper.back();
  for (let i = 0; i < 4; i++) {
    r.release();
    await settled();
  }
  assert.deepEqual(r.log, ["write 1", "read", "remove"]);
  assert.deepEqual(r.restored, [[host(3, 1)]]);
});

test("once they are back, the windows are saved as after an answered question", async () => {
  let answer: (reopen: boolean) => void = () => {};
  const r = rig([host(9, 1)], () => new Promise<boolean>((resolve) => (answer = resolve)));
  r.keeper.shown();
  r.keeper.pairing(true);
  await settled();
  r.keeper.away();
  r.keeper.back();
  await settled();
  assert.deepEqual(r.restored, [[host(9, 1)]], "the question ended with the return");
  r.opened([host(1, 1)]);
  r.keeper.quitting();
  await r.keeper.leaving();
  assert.deepEqual(r.kept(), [host(1, 1)]);
  answer(true);
  await settled();
  assert.equal(r.restored.length, 1);
});

test("the list a close of the main window kept is saved at a switch, and its late answer opens nothing", async () => {
  let answer: (reopen: boolean) => void = () => {};
  const r = rig([], () => new Promise<boolean>((resolve) => (answer = resolve)));
  r.keeper.pairing(true);
  r.keeper.shown();
  await settled();
  r.closeMain([host(5, 2)]);
  r.keeper.shown();
  await settled();
  assert.deepEqual(r.asked, [2]);
  r.keeper.away();
  await settled();
  assert.deepEqual(r.kept(), [host(5, 2)]);
  answer(true);
  await settled();
  assert.deepEqual(r.restored, []);
});

test("a person left again before their return could open anything opens nothing while they are away", async () => {
  const r = rig([host(9, 1)], true, false);
  r.keeper.back();
  r.keeper.away();
  r.keeper.pairing(true);
  await settled();
  assert.deepEqual(r.restored, []);
  assert.deepEqual(r.kept(), [host(9, 1)]);
  r.keeper.back();
  await settled();
  assert.deepEqual(r.restored, [[host(9, 1)]]);
});

test("a Reopen answered as its person is left, while the file is removed, opens nothing while they are away", async () => {
  let answer: (reopen: boolean) => void = () => {};
  const r = rig([host(9, 1)], () => new Promise<boolean>((resolve) => (answer = resolve)));
  r.keeper.shown();
  r.keeper.pairing(true);
  await settled();
  r.hold();
  answer(true);
  await settled();
  // The switch takes while the answer's removal is on its way.
  const before = r.restored.length;
  r.keeper.away();
  r.release();
  await settled();
  r.release();
  await settled();
  assert.equal(r.restored.length, before, "nothing opens after the person was left");
});

test("what a return was asked to do after its windows is done once they are up", async () => {
  const r = rig([host(9, 1)], true, false);
  const done: number[] = [];
  r.keeper.back(() => done.push(r.restored.length));
  await settled();
  assert.deepEqual(done, [], "not before a pairing is held");
  r.keeper.pairing(true);
  await settled();
  assert.deepEqual(done, [1]);
});

test("what a return was asked to do after its windows is dropped when its person is left first", async () => {
  const r = rig([host(9, 1)], true, false);
  const done: string[] = [];
  r.keeper.back(() => done.push("after"));
  r.keeper.away();
  r.keeper.pairing(true);
  await settled();
  r.keeper.back();
  await settled();
  assert.deepEqual(done, []);
});

test("the end of a removed person's file waits for the writes asked, and neither writes nor removes after it", async () => {
  const r = rig();
  r.keeper.pairing(true);
  r.keeper.shown();
  await settled();
  r.opened([host(1, 1)]);
  r.hold();
  r.keeper.away();
  let ended = false;
  const ending = r.keeper.end().then(() => {
    ended = true;
  });
  await settled();
  assert.equal(ended, false, "the save of the switch is on its way");
  r.release();
  await ending;
  assert.deepEqual(r.log, ["read", "write 1"]);
  // What their link and windows still tell: a pairing that ends, a quit, a main window, a return.
  r.keeper.pairing(false);
  r.keeper.pairing(true);
  r.keeper.shown();
  r.keeper.back();
  r.keeper.quitting();
  r.keeper.away();
  await r.keeper.leaving();
  for (let turn = 0; turn < 3; turn++) {
    r.release();
    await settled();
  }
  assert.deepEqual(r.log, ["read", "write 1"]);
  assert.deepEqual(r.restored, []);
});
