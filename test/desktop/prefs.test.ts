/**
 * This Mac's settings (`desktop/main/prefs.ts`, design 4.3): a file in a person's folder that
 * holds the contract's `Prefs` and nothing else, written whole and renamed into place, and a start
 * that never fails on what it finds there.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { type Prefs, REQUESTS } from "../../app/host-interface.ts";
import { createPrefsStore, personsPrefs } from "../../app/main/prefs-store.ts";
import { createPrefs, DEFAULT_PREFS } from "../../desktop/main/prefs.ts";
import { tempDirSync } from "../support/temp.ts";
import { tick } from "../support/tick.ts";

/** A data folder that does not exist yet, as at a first start. */
const fresh = () => join(tempDirSync("pardner-test-prefs-"), "data");
const stored = (folder: string) => JSON.parse(readFileSync(join(folder, "prefs.json"), "utf8"));

test("with no file the settings are the Swift app's defaults, and a read writes nothing", async () => {
  const folder = fresh();
  const prefs = createPrefs(join(folder, "prefs.json"));
  assert.deepEqual(await prefs.get(), {
    appearance: "System",
    menuBarItem: true,
    notifications: true,
    notifyWaiting: true,
    notifyDone: true,
    notifyChecks: true,
    notifyUpdates: true,
    columns: {},
  });
  assert.deepEqual(await prefs.get(), DEFAULT_PREFS);
  assert.throws(() => readdirSync(folder), /ENOENT/, "not even the folder");
});

test("a change keeps the other settings, is written to the file and read by a new start", async () => {
  const folder = fresh();
  const file = join(folder, "prefs.json");
  const prefs = createPrefs(file);
  const after = await prefs.set({ appearance: "Dark", notifyDone: false });
  assert.deepEqual(after, { ...DEFAULT_PREFS, appearance: "Dark", notifyDone: false });
  assert.deepEqual(stored(folder), after);
  assert.deepEqual(await createPrefs(file).get(), after, "a restart");
  assert.deepEqual(readdirSync(folder), ["prefs.json"], "no temporary file is left");
});

test("a file of a released app, which kept `askBeside`, keeps every other value and is written without it (#682)", async () => {
  const folder = fresh();
  const file = join(folder, "prefs.json");
  mkdirSync(folder, { recursive: true });
  const channel = "ab".repeat(32);
  // Every field a released app wrote, none at its default: a file read as the defaults would lose them all.
  const kept: Prefs = {
    appearance: "Dark",
    menuBarItem: false,
    notifications: false,
    notifyWaiting: false,
    notifyDone: false,
    notifyChecks: false,
    notifyUpdates: false,
    updateNotified: "1.2.3",
    columns: { sidebar: 240, panel: 360 },
    lastChannel: channel,
    read: { floor: 1_000, marks: { [`${channel}/${"cd".repeat(48)}`]: 2_000 } },
    githubRepositories: { [`${channel}/${"ef".repeat(32)}`]: "web" },
    openUsage: [channel],
    folds: { [channel]: { folded: true } },
  };
  for (const askBeside of [false, true]) {
    writeFileSync(file, JSON.stringify({ ...kept, askBeside }));
    const prefs = createPrefs(file);
    assert.deepEqual(await prefs.get(), kept, String(askBeside));
    await prefs.set({ notifyDone: true });
    assert.deepEqual(stored(folder), { ...kept, notifyDone: true }, String(askBeside));
  }
});

test("Checks done is on for a file written before it, and Off is kept by a new start", async () => {
  const folder = fresh();
  const file = join(folder, "prefs.json");
  mkdirSync(folder, { recursive: true });
  const { notifyChecks: _, ...earlier } = DEFAULT_PREFS;
  writeFileSync(file, JSON.stringify({ ...earlier, notifyDone: false }));
  const prefs = createPrefs(file);
  assert.deepEqual(await prefs.get(), { ...DEFAULT_PREFS, notifyDone: false });
  await prefs.set({ notifyChecks: false });
  assert.equal((await createPrefs(file).get()).notifyChecks, false);
});

test("a file that holds the removed `githubPanel` setting, on or off, keeps every other value and is written without it", async () => {
  const folder = fresh();
  const file = join(folder, "prefs.json");
  mkdirSync(folder, { recursive: true });
  const kept: Prefs = {
    ...DEFAULT_PREFS,
    appearance: "Dark",
    menuBarItem: false,
    columns: { panel: 360 },
  };
  for (const githubPanel of [true, false]) {
    writeFileSync(file, JSON.stringify({ ...kept, githubPanel }));
    const prefs = createPrefs(file);
    assert.deepEqual(await prefs.get(), kept, String(githubPanel));
    await prefs.set({ notifyDone: false });
    assert.deepEqual(stored(folder), { ...kept, notifyDone: false }, String(githubPanel));
  }
});

test("the columns merge one width at a time", async () => {
  const prefs = createPrefs(join(fresh(), "prefs.json"));
  await prefs.set({ columns: { sidebar: 240 } });
  const after = await prefs.set({ columns: { panel: 320 } });
  assert.deepEqual(after.columns, { sidebar: 240, panel: 320 });
  assert.deepEqual((await prefs.set({})).columns, { sidebar: 240, panel: 320 }, "an empty change");
});

test("a file of an older app, which kept the folded sections, is read without them and written without them", async () => {
  const folder = fresh();
  const file = join(folder, "prefs.json");
  mkdirSync(folder, { recursive: true });
  for (const folded of [["aa".repeat(16)], [], "x"]) {
    writeFileSync(file, JSON.stringify({ ...DEFAULT_PREFS, appearance: "Dark", folded }));
    const prefs = createPrefs(file);
    assert.deepEqual(await prefs.get(), { ...DEFAULT_PREFS, appearance: "Dark" });
    await prefs.set({ notifyDone: false });
    assert.equal("folded" in (stored(folder) as object), false);
  }
});

test("a field that is present and undefined changes nothing", async () => {
  const prefs = createPrefs(join(fresh(), "prefs.json"));
  await prefs.set({ appearance: "Dark", columns: { sidebar: 5 } });
  const after = await prefs.set({
    appearance: undefined,
    columns: { sidebar: undefined, panel: 6 },
  });
  assert.equal(after.appearance, "Dark");
  assert.deepEqual(after.columns, { sidebar: 5, panel: 6 });
});

test("the file holds the contract's fields and nothing else", async () => {
  const folder = fresh();
  const file = join(folder, "prefs.json");
  mkdirSync(folder, { recursive: true });
  writeFileSync(file, JSON.stringify({ ...DEFAULT_PREFS, token: "mkmark-secret" }));
  const prefs = createPrefs(file);
  // A file with a field of someone else's is not ours to read: the defaults stand, and the next write drops it.
  assert.deepEqual(await prefs.get(), DEFAULT_PREFS);
  await prefs.set({ menuBarItem: false });
  assert.deepEqual(Object.keys(stored(folder)).sort(), Object.keys(DEFAULT_PREFS).sort());
  assert.equal(readFileSync(file, "utf8").includes("mkmark"), false);
});

test("a file that holds only some of the fields keeps those and takes the defaults for the rest", async () => {
  const folder = fresh();
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "prefs.json"), JSON.stringify({ appearance: "Dark" }));
  const prefs = createPrefs(join(folder, "prefs.json"));
  assert.deepEqual(await prefs.get(), { ...DEFAULT_PREFS, appearance: "Dark" });
});

test("a stored Light or Dark stays as it is, and System is stored like them", async () => {
  const folder = fresh();
  mkdirSync(folder, { recursive: true });
  const file = join(folder, "prefs.json");
  for (const appearance of ["Light", "Dark", "System"] as const) {
    writeFileSync(file, JSON.stringify({ ...DEFAULT_PREFS, appearance }));
    assert.equal((await createPrefs(file).get()).appearance, appearance);
  }
  await createPrefs(file).set({ appearance: "Light" });
  await createPrefs(file).set({ appearance: "System" });
  assert.equal((await createPrefs(file).get()).appearance, "System");
});

test("the versions of the last update notification are the store's own: written and read back, kept by other changes, and a bad one gives the defaults", async () => {
  const folder = fresh();
  const file = join(folder, "prefs.json");
  const prefs = createPrefs(file);
  const after = await prefs.set({ updateNotified: "0.18.0 0.19.0" });
  assert.equal(after.updateNotified, "0.18.0 0.19.0");
  assert.equal((await createPrefs(file).get()).updateNotified, "0.18.0 0.19.0", "a restart");
  assert.equal((await prefs.set({ appearance: "Dark" })).updateNotified, "0.18.0 0.19.0");
  writeFileSync(file, JSON.stringify({ ...DEFAULT_PREFS, updateNotified: "x".repeat(1024) }));
  assert.equal((await createPrefs(file).get()).updateNotified?.length, 1024);
  for (const updateNotified of ["x".repeat(1025), 3, null, ["0.18.0"]]) {
    writeFileSync(file, JSON.stringify({ ...DEFAULT_PREFS, updateNotified }));
    assert.deepEqual(await createPrefs(file).get(), DEFAULT_PREFS, JSON.stringify(updateNotified));
  }
});

test("a file that is empty, cut, not JSON, not an object or of the wrong shape gives the defaults", async () => {
  const folder = fresh();
  mkdirSync(folder, { recursive: true });
  for (const text of [
    "",
    '{"appearance": "Da',
    "not json",
    "null",
    "[]",
    "42",
    JSON.stringify({ ...DEFAULT_PREFS, appearance: "Sepia" }),
    JSON.stringify({ ...DEFAULT_PREFS, columns: { sidebar: -1 } }),
    JSON.stringify({ ...DEFAULT_PREFS, lastChannel: "ab".repeat(16) }),
    JSON.stringify({ ...DEFAULT_PREFS, lastChannel: 7 }),
    '{"__proto__": {"appearance": "Dark"}}',
  ]) {
    writeFileSync(join(folder, "prefs.json"), text);
    assert.deepEqual(await createPrefs(join(folder, "prefs.json")).get(), DEFAULT_PREFS, text);
  }
});

test("changes made at once are written one after another, and the last one stands", async () => {
  const folder = fresh();
  const prefs = createPrefs(join(folder, "prefs.json"));
  await Promise.all(
    Array.from({ length: 25 }, (_, i) =>
      prefs.set({ columns: { sidebar: i }, appearance: i % 2 ? "Dark" : "Light" }),
    ),
  );
  const last: Prefs = { ...DEFAULT_PREFS, appearance: "Light", columns: { sidebar: 24 } };
  assert.deepEqual(stored(folder), last);
  assert.deepEqual(await prefs.get(), last);
  assert.deepEqual(readdirSync(folder), ["prefs.json"]);
});

test("a write that fails is refused, leaves the settings as they were and does not stop later ones", async () => {
  const folder = fresh();
  // A file where the folder should be: the folder cannot be made.
  mkdirSync(folder, { recursive: true });
  const blocker = join(folder, "blocked");
  writeFileSync(blocker, "");
  const prefs = createPrefs(join(blocker, "prefs.json"));
  await assert.rejects(prefs.set({ appearance: "Dark" }));
  assert.equal(
    (await prefs.get()).appearance,
    "System",
    "the memory did not take what the disk refused",
  );
  await assert.rejects(
    prefs.set({ appearance: "Dark" }),
    "and the next one is tried, not swallowed",
  );
});

/** `count` read marks, each of a thread of its own. */
const marks = (count: number) =>
  Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      `${"ab".repeat(32)}/${i.toString(16).padStart(96, "0")}`,
      1_795_000_000_000 + i,
    ]),
  );

test("a map of read marks at its cap is written and read back, and the other settings stay as they were", async () => {
  const folder = fresh();
  const file = join(folder, "prefs.json");
  const prefs = createPrefs(file);
  const others = {
    appearance: "Dark" as const,
    columns: { sidebar: 240, panel: 360 },
  };
  await prefs.set(others);
  const read = { floor: 1_794_999_999_999, marks: marks(4096) };
  assert.equal(REQUESTS["prefs:set"].arg.is({ read }), true);
  await prefs.set({ read });
  const back = await createPrefs(file).get();
  assert.deepEqual(back, { ...DEFAULT_PREFS, ...others, read });
  assert.deepEqual(stored(folder), back);
});

test("a map one mark past the cap is refused, as is a mark that is not a thread's time", () => {
  const takes = (read: unknown) => REQUESTS["prefs:set"].arg.is({ read });
  assert.equal(takes({ floor: 0, marks: {} }), true);
  assert.equal(takes({ floor: Number.MAX_SAFE_INTEGER, marks: marks(1) }), true);
  assert.equal(takes({ floor: 0, marks: marks(4097) }), false);
  const [key] = Object.keys(marks(1)) as [string];
  // A clock far ahead is still a time: the page's pruning is what keeps it from emptying the map.
  assert.equal(takes({ floor: 0, marks: { [key]: Number.MAX_SAFE_INTEGER } }), true);
  for (const [what, marked] of Object.entries({
    "a time below zero": { [key]: -1 },
    "a time that is no whole number": { [key]: 1.5 },
    "a time past a safe integer": { [key]: 2 ** 53 },
    "a text": { [key]: "mkmark" },
    "no slash": { [key.replace("/", "")]: 1 },
    "a short channel": { [key.slice(2)]: 1 },
    "a short thread": { [key.slice(0, -1)]: 1 },
    "a long thread": { [`${key}0`]: 1 },
    capitals: { [key.toUpperCase()]: 1 },
    words: { "general/mkmark": 1 },
  }))
    assert.equal(takes({ floor: 0, marks: marked }), false, what);
  assert.equal(takes({ floor: -1, marks: {} }), false);
  assert.equal(takes({ marks: {} }), false, "no floor");
  assert.equal(takes({ floor: 0 }), false, "no marks");
  assert.equal(takes({ floor: 0, marks: {}, text: "mkmark" }), false, "another field");
});

/** The keys of `count` threads of the channel `channel`, a byte in hex. */
const threads = (count: number, channel = "ab") =>
  Array.from(
    { length: count },
    (_, i) => `${channel.repeat(32)}/${i.toString(16).padStart(96, "0")}`,
  );

test("the read marks stay through another change and are absent until a page writes them", async () => {
  const folder = fresh();
  const prefs = createPrefs(join(folder, "prefs.json"));
  assert.equal("read" in (await prefs.get()), false);
  // The floor alone, as at the first use: it is on disk with no mark.
  await prefs.set({ read: { floor: 7, marks: {} } });
  assert.deepEqual(stored(folder).read, { floor: 7, marks: {} });
  const read = { floor: 8, marks: marks(2) };
  await prefs.set({ read });
  assert.deepEqual((await prefs.set({ appearance: "Dark" })).read, read);
  assert.deepEqual((await prefs.set({ read: undefined })).read, read);
});

test("two writers of read marks lose none: each thread keeps its later time and the floor the later one, in either order", async () => {
  const [one, two, three] = threads(3) as [string, string, string];
  const first = { floor: 10, marks: { [one]: 20, [two]: 50 } };
  const second = { floor: 15, marks: { [two]: 40, [three]: 30 } };
  const both = { floor: 15, marks: { [one]: 20, [two]: 50, [three]: 30 } };
  for (const order of [
    [first, second],
    [second, first],
  ]) {
    const file = join(fresh(), "prefs.json");
    const prefs = createPrefs(file);
    await Promise.all(order.map((read) => prefs.set({ read })));
    assert.deepEqual((await prefs.get()).read, both);
    assert.deepEqual((await createPrefs(file).get()).read, both, "a new start");
  }
});

test("a read mark at or under the floor is dropped, whichever writer it or the floor is of", async () => {
  const [one, two, three] = threads(3) as [string, string, string];
  const prefs = createPrefs(join(fresh(), "prefs.json"));
  const own = await prefs.set({ read: { floor: 10, marks: { [one]: 10, [two]: 9, [three]: 11 } } });
  assert.deepEqual(own.read, { floor: 10, marks: { [three]: 11 } });
  // A later floor of another writer takes a held mark; an earlier one brings back nothing under ours.
  await prefs.set({ read: { floor: 11, marks: { [one]: 12 } } });
  const after = await prefs.set({ read: { floor: 3, marks: { [two]: 11, [three]: 5 } } });
  assert.deepEqual(after.read, { floor: 11, marks: { [one]: 12 } });
});

test("two writers past the cap together keep the newest marks under it, the floor over what went, and a new start still reads every setting", async () => {
  const file = join(fresh(), "prefs.json");
  const prefs = createPrefs(file);
  await prefs.set({ appearance: "Dark" });
  const floor = 1_794_999_999_999;
  await prefs.set({ read: { floor, marks: marks(4096) } });
  const others = Object.fromEntries(threads(10, "cd").map((key, i) => [key, floor + 10_000 + i]));
  const { read } = await prefs.set({ read: { floor, marks: others } });
  const held = Object.entries(read?.marks ?? {});
  assert.equal(held.length, 4096);
  assert.equal(read?.floor, floor + 10, "the newest time dropped");
  assert.equal(
    held.every(([, time]) => time > floor + 10),
    true,
  );
  assert.equal(
    Object.keys(others).every((key) => read?.marks[key] === others[key]),
    true,
  );
  const back = await createPrefs(file).get();
  assert.equal(back.appearance, "Dark", "the file passes its own check");
  assert.deepEqual(back.read, read);
});

test("marks of one time past the cap all go under the floor, so the map never passes it", async () => {
  const prefs = createPrefs(join(fresh(), "prefs.json"));
  const same = Object.fromEntries(threads(4096).map((key) => [key, 100]));
  await prefs.set({ read: { floor: 0, marks: same } });
  const [newer] = threads(1, "cd") as [string];
  const after = await prefs.set({ read: { floor: 0, marks: { [newer]: 101 } } });
  assert.deepEqual(after.read, { floor: 100, marks: { [newer]: 101 } });
});

test("a file whose read marks are past the cap or of another shape gives the defaults", async () => {
  const folder = fresh();
  mkdirSync(folder, { recursive: true });
  for (const read of [{ floor: 0, marks: marks(4097) }, { floor: "x", marks: {} }, null]) {
    writeFileSync(join(folder, "prefs.json"), JSON.stringify({ appearance: "Dark", read }));
    assert.deepEqual(await createPrefs(join(folder, "prefs.json")).get(), DEFAULT_PREFS);
  }
});

test("the repositories picked for the GitHub panel are written by channel and bot, replaced whole and read back by a new start", async () => {
  const file = join(fresh(), "prefs.json");
  const channel = "ab".repeat(32);
  const one = `${channel}/${"cd".repeat(32)}`;
  const two = `${channel}/${"ef".repeat(32)}`;
  const prefs = createPrefs(file);
  await prefs.set({ githubRepositories: { [one]: "api", [two]: "my docs" } });
  assert.deepEqual((await createPrefs(file).get()).githubRepositories, {
    [one]: "api",
    [two]: "my docs",
  });
  assert.deepEqual(
    (await prefs.set({ notifyDone: false })).githubRepositories,
    { [one]: "api", [two]: "my docs" },
    "another change keeps them",
  );
  assert.deepEqual((await prefs.set({ githubRepositories: {} })).githubRepositories, {});
});

test("a picked repository is a name of 1 to 255 characters under a channel and a bot, and nothing else", () => {
  const takes = (githubRepositories: unknown) =>
    REQUESTS["prefs:set"].arg.is({ githubRepositories });
  const key = `${"ab".repeat(32)}/${"cd".repeat(32)}`;
  assert.equal(takes({}), true);
  assert.equal(takes({ [key]: "x".repeat(255) }), true);
  assert.equal(takes({ [key]: "x".repeat(256) }), false);
  assert.equal(takes({ [key]: "" }), false);
  assert.equal(takes({ [key]: 4 }), false);
  assert.equal(takes({ ["ab".repeat(32)]: "api" }), false);
  assert.equal(takes({ [`${key}/more`]: "api" }), false);
});

test("the channel last on screen is written, read back by a new start, and an older file without it is valid", async () => {
  const folder = fresh();
  const file = join(folder, "prefs.json");
  const channel = "ab".repeat(32);
  const prefs = createPrefs(file);
  await prefs.set({ appearance: "Dark", lastChannel: channel });
  const back = await createPrefs(file).get();
  assert.deepEqual(back, { ...DEFAULT_PREFS, appearance: "Dark", lastChannel: channel });
  assert.deepEqual(stored(folder), back);
  assert.equal(
    (await prefs.set({ notifyDone: false })).lastChannel,
    channel,
    "another change keeps it",
  );
  const other = "cd".repeat(32);
  assert.equal(
    (await prefs.set({ lastChannel: other })).lastChannel,
    other,
    "a later one replaces it",
  );
  // The file an app before this field wrote.
  writeFileSync(file, JSON.stringify(DEFAULT_PREFS));
  const old = await createPrefs(file).get();
  assert.deepEqual(old, DEFAULT_PREFS);
  assert.equal("lastChannel" in old, false);
});

test("the usage boxes left open are written, read back by a new start, and an older file without them is valid", async () => {
  const file = join(fresh(), "prefs.json");
  const bot = "cd".repeat(32);
  const prefs = createPrefs(file);
  assert.equal((await prefs.set({ notifyDone: false })).openUsage, undefined);
  assert.equal((await createPrefs(file).get()).openUsage, undefined);
  await prefs.set({ openUsage: [bot] });
  assert.deepEqual((await createPrefs(file).get()).openUsage, [bot]);
  assert.deepEqual(
    (await prefs.set({ notifyDone: false })).openUsage,
    [bot],
    "another change keeps them",
  );
  assert.deepEqual((await prefs.set({ openUsage: [] })).openUsage, [], "replaced whole");
});

test("an open usage box is a bot's id of 64 hex digits, and nothing else", () => {
  const takes = (openUsage: unknown) => REQUESTS["prefs:set"].arg.is({ openUsage });
  const bot = "cd".repeat(32);
  assert.equal(takes([]), true);
  assert.equal(takes(Array(4096).fill(bot)), true);
  assert.equal(takes(Array(4097).fill(bot)), false);
  assert.equal(takes(["a@example.com"]), false);
  assert.equal(takes([bot.slice(2)]), false);
  assert.equal(takes(bot), false);
});

test("a channel's state filter is merged channel by channel, told while the app runs and never written", async () => {
  const file = join(fresh(), "prefs.json");
  const [one, two] = ["cd".repeat(32), "ef".repeat(32)] as const;
  const prefs = createPrefs(file);
  await prefs.set({ stateFilters: { [one]: ["done"] } });
  const both = { [one]: ["done"], [two]: ["active", "verify"] } as const;
  assert.deepEqual(
    (await prefs.set({ stateFilters: { [two]: ["active", "verify"] } })).stateFilters,
    both,
  );
  assert.deepEqual((await prefs.get()).stateFilters, both);
  assert.equal("stateFilters" in JSON.parse(readFileSync(file, "utf8")), false, "never stored");
  const next = await createPrefs(file).get();
  assert.equal(next.stateFilters, undefined);
  assert.equal(next.appearance, "System", "the file is read, not given up");
});

test("a state filter names channels and states, one tick at least", () => {
  const takes = (stateFilters: unknown) => REQUESTS["prefs:set"].arg.is({ stateFilters });
  const channel = "cd".repeat(32);
  assert.equal(takes({ [channel]: ["active", "verify", "publish", "done"] }), true);
  assert.equal(takes({ [channel]: ["active", "verify", "publish", "done", "active"] }), false);
  assert.equal(takes({ [channel]: [] }), false);
  assert.equal(takes({ [channel]: ["shipped"] }), false);
  assert.equal(takes({ general: ["done"] }), false);
});

/** Two persons' stores over their own files, as an app holds them, and what each one's pages are told. */
function twoPersons() {
  const data = fresh();
  const second = join(data, "persons", "2");
  const file = join(data, "prefs.json");
  const personOf = personsPrefs(createPrefs(file));
  const told = { one: [] as Prefs[], two: [] as Prefs[] };
  const router = (to: Prefs[]) => ({
    deliver: (_: string, next: unknown) => void to.push(next as Prefs),
  });
  return {
    data,
    second,
    told,
    one: personOf(router(told.one), "1", () => createPrefs(file)),
    two: personOf(router(told.two), "2", () => createPrefs(join(second, "prefs.json"))),
  };
}

test("the first person has no settings file of their own: none is asked for, and theirs is the first's", async () => {
  const data = fresh();
  const first = createPrefs(join(data, "prefs.json"));
  const one = personsPrefs(first)({ deliver: () => {} }, "1", () =>
    assert.fail("a second store over the first's file"),
  );
  await one.set({ notifications: false });
  assert.equal((await first.get()).notifications, false);
});

test("a numbered person reads the common settings from the first's file and every other from their own", async () => {
  const { data, one, two } = twoPersons();
  await one.set({ appearance: "Dark" });
  await one.set({ columns: { sidebar: 300 } });
  await one.set({ notifications: false });
  await one.set({ lastChannel: "ab".repeat(32) });
  const theirs = await two.get();
  assert.equal(theirs.appearance, "Dark");
  assert.deepEqual(theirs.columns, { sidebar: 300 });
  assert.equal(theirs.notifications, true, "the notification settings are each person's");
  assert.equal(theirs.lastChannel, undefined, "a channel is one person's");
  assert.equal(stored(data).appearance, "Dark");
});

test("a change is stored where it belongs: the common fields in the first's file, the rest in the person's own", async () => {
  const { data, second, one, two } = twoPersons();
  const common = {
    appearance: "Light",
    menuBarItem: false,
  } as const;
  const own = {
    notifications: false,
    notifyWaiting: false,
    notifyDone: false,
    notifyUpdates: false,
    lastChannel: "cd".repeat(32),
    openUsage: ["ef".repeat(16)] as string[],
    githubRepositories: {},
    folds: { ["ab".repeat(32)]: { folded: true } },
  } as const;
  const next = await two.set({
    ...common,
    ...own,
    columns: { panel: 400 },
    updateNotified: "1.2.3",
  });
  assert.deepEqual(next, {
    ...DEFAULT_PREFS,
    ...common,
    ...own,
    columns: { panel: 400 },
    updateNotified: "1.2.3",
  });
  assert.deepEqual(await two.get(), next);
  assert.deepEqual(await one.get(), { ...DEFAULT_PREFS, ...common, columns: { panel: 400 } });
  for (const [field, value] of Object.entries({ ...common, columns: { panel: 400 } }))
    assert.deepEqual(stored(data)[field], value, field);
  for (const [field, value] of Object.entries(own)) {
    assert.deepEqual(stored(second)[field], value, field);
    assert.notDeepEqual(stored(data)[field], value, `${field} is not in the first's file`);
  }
  assert.equal(stored(second).updateNotified, "1.2.3");
  assert.equal(stored(data).updateNotified, undefined);
});

test("two persons writing a common setting in turn keep both changes, and the first's own", async () => {
  const { data, one, two } = twoPersons();
  await one.set({ lastChannel: "ab".repeat(32) });
  await two.set({ columns: { sidebar: 300 } });
  await one.set({ columns: { panel: 400 } });
  await two.set({ appearance: "Dark" });
  assert.deepEqual(stored(data).columns, { sidebar: 300, panel: 400 });
  assert.equal(stored(data).appearance, "Dark");
  assert.equal(stored(data).lastChannel, "ab".repeat(32));
  assert.deepEqual((await two.get()).columns, { sidebar: 300, panel: 400 });
});

test("a common change is told to the pages of every other person, and a person's own to no other", async () => {
  const { one, two, told } = twoPersons();
  await two.set({ notifyDone: false });
  assert.deepEqual(told, { one: [], two: [] }, "its own pages are told by `storingPrefs`");
  await two.set({ appearance: "Dark" });
  assert.deepEqual(told.two, []);
  assert.deepEqual(told.one, [{ ...DEFAULT_PREFS, appearance: "Dark" }]);
  await one.set({ menuBarItem: false });
  assert.deepEqual(told.two, [
    { ...DEFAULT_PREFS, appearance: "Dark", menuBarItem: false, notifyDone: false },
  ]);
  assert.equal(told.one.length, 1);
});

// The board's folds (issue 620): a channel id and two bits.

const [F_ONE, F_TWO, F_THREE] = ["1a".repeat(32), "2b".repeat(32), "3c".repeat(32)] as const;

test("a fold is merged channel by channel: the pressed one goes last, an empty one is removed, the others stay", async () => {
  const folder = fresh();
  const file = join(folder, "prefs.json");
  const prefs = createPrefs(file);
  assert.equal("folds" in (await prefs.get()), false, "none until one is pressed");
  await prefs.set({ folds: { [F_ONE]: { folded: true } } });
  await prefs.set({ folds: { [F_TWO]: { openInActive: true } } });
  await prefs.set({ appearance: "Dark" });
  const after = await prefs.set({ folds: { [F_ONE]: { folded: true, openInActive: true } } });
  assert.deepEqual(Object.entries(after.folds ?? {}), [
    [F_TWO, { openInActive: true }],
    [F_ONE, { folded: true, openInActive: true }],
  ]);
  const removed = await prefs.set({ folds: { [F_TWO]: {}, [F_THREE]: {} } });
  assert.deepEqual(removed.folds, { [F_ONE]: { folded: true, openInActive: true } });
  assert.deepEqual(stored(folder).folds, removed.folds);
  assert.deepEqual((await createPrefs(file).get()).folds, removed.folds, "read back");
});

test("past 4096 channels the oldest folds are dropped, and the file is still read back", async () => {
  const file = join(fresh(), "prefs.json");
  const prefs = createPrefs(file);
  const channel = (n: number) => n.toString(16).padStart(64, "0");
  const many = Object.fromEntries(
    Array.from({ length: 4096 }, (_, n) => [channel(n), { folded: true as const }]),
  );
  assert.equal(REQUESTS["prefs:set"].arg.is({ folds: many }), true);
  await prefs.set({ folds: many });
  const after = await prefs.set({ folds: { [F_ONE]: { folded: true } } });
  const kept = Object.keys(after.folds ?? {});
  assert.equal(kept.length, 4096);
  assert.equal(kept[0], channel(1), "the first one went");
  assert.equal(kept.at(-1), F_ONE);
  assert.deepEqual((await createPrefs(file).get()).folds, after.folds);
});

test("the contract takes a fold's two bits by channel and nothing else", () => {
  const takes = (folds: unknown) => REQUESTS["prefs:set"].arg.is({ folds });
  assert.equal(takes({}), true);
  assert.equal(takes({ [F_ONE]: {} }), true, "a removal");
  assert.equal(takes({ [F_ONE]: { folded: true, openInActive: true } }), true);
  const tooMany = Object.fromEntries(
    Array.from({ length: 4097 }, (_, n) => [n.toString(16).padStart(64, "0"), {}]),
  );
  for (const [what, folds] of Object.entries({
    "a fold that is off": { [F_ONE]: { folded: false } },
    "a text": { [F_ONE]: { folded: "true" } },
    "another field": { [F_ONE]: { name: "#general" } },
    "no object": { [F_ONE]: true },
    "a name for a channel": { general: {} },
    "too many channels": tooMany,
  }))
    assert.equal(takes(folds), false, what);
});

test("the read marks are each person's: one person's marks are no one else's", async () => {
  const { data, second, one, two } = twoPersons();
  const mine = { floor: 7, marks: {} };
  const theirs = { floor: 9, marks: {} };
  await one.set({ read: mine });
  assert.equal((await two.get()).read, undefined);
  await two.set({ read: theirs });
  assert.deepEqual((await one.get()).read, mine);
  assert.deepEqual(stored(data).read, mine);
  assert.deepEqual(stored(second).read, theirs);
});

test("a person's own settings are dropped in the writes' turn, and the common ones stay, in memory and in the file", async () => {
  const folder = fresh();
  const file = join(folder, "prefs.json");
  const prefs = createPrefs(file);
  const common = {
    appearance: "Dark",
    menuBarItem: false,
    columns: { sidebar: 240 },
  } as const;
  const own = { notifications: false, lastChannel: "ab".repeat(32), updateNotified: "1.2.0" };
  const asked = prefs.set({ ...common, ...own });
  // Asked behind the write, which it must not undo.
  await Promise.all([asked, prefs.forgetOwn()]);
  const left = { ...DEFAULT_PREFS, ...common };
  assert.deepEqual(await prefs.get(), left);
  assert.deepEqual(stored(folder), left);
  assert.deepEqual(await createPrefs(file).get(), left, "a restart");
});

// A removal (persons design, P8).

/** A settings file in memory whose writes end when `release` is called. */
function slowFile() {
  const writes: string[] = [];
  const held: (() => void)[] = [];
  return {
    writes,
    release: () => {
      for (const end of held.splice(0)) end();
    },
    read: async () => Promise.reject(new Error("no file")),
    write: (text: string) =>
      new Promise<void>((resolve) =>
        held.push(() => {
          writes.push(text);
          resolve();
        }),
      ),
  };
}

test("the end of a person's settings waits for the changes asked, and takes no other", async () => {
  for (const name of ["1", "2"]) {
    const files = [slowFile(), slowFile()] as const;
    const personOf = personsPrefs(createPrefsStore(files[0]));
    const told: unknown[] = [];
    const other = personOf({ deliver: () => {} }, "9", () => createPrefsStore(slowFile()));
    const theirs = personOf({ deliver: (_, next) => void told.push(next) }, name, () =>
      createPrefsStore(files[1]),
    );
    const own = name === "1" ? files[0] : files[1];
    const asked = theirs.set({ notifications: false });
    let ended = false;
    const ending = theirs.end().then(() => {
      ended = true;
    });
    await tick();
    assert.equal(ended, false, `${name}: a write is queued`);
    own.release();
    await Promise.all([asked, ending]);
    assert.equal(own.writes.length, 1);
    await assert.rejects(theirs.set({ notifications: true }), name);
    await assert.rejects(theirs.set({ appearance: "Dark" }), name);
    await tick();
    assert.equal(files[0].writes.length + files[1].writes.length, 1, name);
    // A common change of another is not told to a person who is gone.
    const common = other.set({ appearance: "Dark" });
    await tick();
    files[0].release();
    await common;
    assert.deepEqual(told, [], name);
  }
});

test("dropping the first person's own settings takes what a write that never ended left of their file", async () => {
  const data = fresh();
  const file = join(data, "prefs.json");
  const prefs = createPrefs(file);
  await prefs.set({ appearance: "Dark", lastChannel: "ab".repeat(32) });
  const uuid = "0f0f0f0f-0f0f-0f0f-0f0f-0f0f0f0f0f0f";
  for (const name of [`prefs.json.${uuid}.tmp`, `windows.json.${uuid}.tmp`, "person.json.tmp"])
    writeFileSync(join(data, name), "{}");
  await prefs.forgetOwn();
  assert.deepEqual(readdirSync(data).sort(), [
    "person.json.tmp",
    "prefs.json",
    `windows.json.${uuid}.tmp`,
  ]);
  assert.deepEqual(stored(data), { ...DEFAULT_PREFS, appearance: "Dark" });
});
