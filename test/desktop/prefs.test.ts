/**
 * This Mac's settings (`desktop/main/prefs.ts`, design 4.3): a file in the app's data folder that
 * holds the contract's `Prefs` and nothing else, written whole and renamed into place, and a start
 * that never fails on what it finds there.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { Prefs } from "../../desktop/host-interface.ts";
import { createPrefs, DEFAULT_PREFS } from "../../desktop/main/prefs.ts";
import { tempDirSync } from "../support/temp.ts";

/** A data folder that does not exist yet, as at a first start. */
const fresh = () => join(tempDirSync("pardner-prefs-"), "data");
const stored = (folder: string) => JSON.parse(readFileSync(join(folder, "prefs.json"), "utf8"));

test("with no file the settings are the Swift app's defaults, and a read writes nothing", async () => {
  const folder = fresh();
  const prefs = createPrefs(join(folder, "prefs.json"));
  assert.deepEqual(await prefs.get(), {
    appearance: "Light",
    githubPanel: true,
    menuBarItem: true,
    notifications: true,
    notifyWaiting: true,
    notifyDone: true,
    folded: [],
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

test("the columns merge one width at a time, and the folded sections are replaced whole", async () => {
  const prefs = createPrefs(join(fresh(), "prefs.json"));
  await prefs.set({ columns: { sidebar: 240 }, folded: ["aa".repeat(32)] });
  const after = await prefs.set({ columns: { panel: 320 } });
  assert.deepEqual(after.columns, { sidebar: 240, panel: 320 });
  assert.deepEqual((await prefs.set({ folded: [] })).folded, []);
  assert.deepEqual((await prefs.set({})).columns, { sidebar: 240, panel: 320 }, "an empty change");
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
  await prefs.set({ githubPanel: false });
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
    JSON.stringify({ ...DEFAULT_PREFS, folded: "x" }),
    JSON.stringify({ ...DEFAULT_PREFS, columns: { sidebar: -1 } }),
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
    "Light",
    "the memory did not take what the disk refused",
  );
  await assert.rejects(
    prefs.set({ appearance: "Dark" }),
    "and the next one is tried, not swallowed",
  );
});
