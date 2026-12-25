/**
 * The thread windows saved at a quit and opened again at the next start (`desktop/main/windows-file.ts`, `desktop/main/thread-windows.ts`), on
 * the real app: its own quit writes `windows.json` before the app ends, also when the link's stop is over at once, and a start over that
 * file answered `Reopen` builds each window again, its tabs, the one shown and its bounds; a main window made again after the owner closed
 * it asks the same of the windows that close took. The file's rules are `windows-file.test.ts`.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { SavedHost } from "../../../desktop/main/windows-file.ts";
import { ID } from "./contents.ts";
import { runScenario } from "./run.ts";

const keyOf = (n: string) => `${n.repeat(32)}${n.repeat(16)}`;
type Box = { x: number; y: number; width: number; height: number };
const fileOf = (userData: string) => join(userData, "windows.json");
const stored = (userData: string) =>
  (JSON.parse(readFileSync(fileOf(userData), "utf8")) as { hosts: SavedHost[] }).hosts;

const ran = (outcome: { exit: { code: number | null }; result: unknown }) => {
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.equal(
    (outcome.result as { error?: string }).error,
    undefined,
    JSON.stringify(outcome.result),
  );
};

test("a quit with one thread window and no link process writes it before the app ends", async () => {
  const outcome = await runScenario({ name: "windows-restore", params: { step: "one" } });
  ran(outcome);
  const [bounds] = (outcome.result as { hosts: Box[] }).hosts;
  assert.deepEqual(stored(outcome.userData), [
    { bounds, shown: 0, tabs: [{ channel: ID, thread: keyOf("1") }] },
  ]);
});

test("a quit with no thread window and no link process deletes the file an earlier quit wrote, before the app ends", async () => {
  const outcome = await runScenario({ name: "windows-restore", params: { step: "none" } });
  ran(outcome);
  assert.equal(existsSync(fileOf(outcome.userData)), false);
});

test("a window of three tabs and a window of one, quit and started again with Reopen: each comes back with its tabs, the one shown and its bounds", async () => {
  const saved = await runScenario({ name: "windows-restore", params: { step: "save" } });
  ran(saved);
  const { hosts: bounds, area } = saved.result as { hosts: Box[]; area: Box };
  const tabs = (...keys: string[]) => keys.map((key) => ({ channel: ID, thread: keyOf(key) }));
  assert.deepEqual(stored(saved.userData), [
    { bounds: bounds[0], shown: 2, tabs: tabs("1", "2", "3") },
    { bounds: bounds[1], shown: 0, tabs: tabs("4") },
  ]);

  // A third window, saved on a screen that is gone: it opens as a new thread window does, never off every screen.
  const gone = { x: -100_000, y: -100_000, width: 600, height: 500 };
  writeFileSync(
    fileOf(saved.userData),
    JSON.stringify({
      hosts: [...stored(saved.userData), { bounds: gone, shown: 0, tabs: tabs("5") }],
    }),
  );

  const reopened = await runScenario({
    name: "windows-restore",
    params: { step: "reopen" },
    userData: saved.userData,
  });
  ran(reopened);
  const live = reopened.result as {
    asked: number[];
    fileLeft: boolean;
    hosts: { bounds: Box; tabs: string[]; shown: number }[];
    detached: string[];
  };
  assert.deepEqual(live.asked, [5], "asked once, for five threads");
  assert.equal(live.fileLeft, false, "the file goes at the answer");
  // In the order of their first thread: the order of the app's windows is none Electron promises.
  const [first, second, third] = live.hosts.sort((a, b) =>
    (a.tabs[0] ?? "").localeCompare(b.tabs[0] ?? ""),
  );
  assert.deepEqual(first, {
    bounds: bounds[0],
    tabs: [keyOf("1"), keyOf("2"), keyOf("3")],
    shown: 2,
  });
  assert.deepEqual(second, { bounds: bounds[1], tabs: [keyOf("4")], shown: 0 });
  assert.deepEqual(third?.tabs, [keyOf("5")]);
  const placed = third?.bounds as Box;
  assert.ok(placed.x >= area.x && placed.y >= area.y, JSON.stringify(placed));
  assert.deepEqual(live.detached, ["1", "2", "3", "4", "5"].map(keyOf), "each thread opened once");
});

test("a window of three tabs and a window of one, the main window closed: no window is left; quit and started again with Reopen, the four threads come back", async () => {
  const closed = await runScenario({ name: "windows-restore", params: { step: "close" } });
  ran(closed);
  const { hosts: bounds, left } = closed.result as { hosts: Box[]; left: number };
  assert.equal(left, 0, "no window is left, and none attached its thread to a new main window");
  const tabs = (...keys: string[]) => keys.map((key) => ({ channel: ID, thread: keyOf(key) }));
  assert.deepEqual(stored(closed.userData), [
    { bounds: bounds[0], shown: 2, tabs: tabs("1", "2", "3") },
    { bounds: bounds[1], shown: 0, tabs: tabs("4") },
  ]);

  const reopened = await runScenario({
    name: "windows-restore",
    params: { step: "reopen", reopened: 2 },
    userData: closed.userData,
  });
  ran(reopened);
  const live = reopened.result as { asked: number[]; detached: string[] };
  assert.deepEqual(live.asked, [4]);
  assert.deepEqual(live.detached, ["1", "2", "3", "4"].map(keyOf));
});

test("the list of the main window's close is what a quit keeps until the question of the main window made again is answered or a thread window opens; a quit's own close keeps none", async () => {
  const outcome = await runScenario({ name: "windows-restore", params: { step: "rules" } });
  ran(outcome);
  const [k1, k2, k3, k4, k5] = ["1", "2", "3", "4", "5"].map(keyOf);
  assert.deepEqual(outcome.result, {
    closed: { list: [[k1], [k2]], threads: 0, mains: 0 },
    asking: [[k1], [k2]],
    shown: [],
    before: [[k3]],
    opened: [[k4]],
    afterThread: [],
    quit: { threads: 1, list: [[k5]] },
    // A main window made with no list asks nothing.
    asked: [2],
  });
});

test("the main window closed with a window of three tabs and a window of one, then made again: asked once for four threads, Reopen brings each back, and so again after a second close; the quit saves them", async () => {
  const outcome = await runScenario({
    name: "windows-restore",
    params: { step: "again", answers: [true, true] },
  });
  ran(outcome);
  const {
    hosts: bounds,
    asked,
    after,
  } = outcome.result as {
    hosts: Box[];
    asked: number[];
    after: { bounds: Box; tabs: string[]; shown: number }[][];
  };
  assert.deepEqual(asked, [4, 4], "one question for each close and make");
  const windows = [
    { bounds: bounds[0], tabs: [keyOf("1"), keyOf("2"), keyOf("3")], shown: 2 },
    { bounds: bounds[1], tabs: [keyOf("4")], shown: 0 },
  ];
  for (const live of after)
    assert.deepEqual(
      live.sort((a, b) => (a.tabs[0] ?? "").localeCompare(b.tabs[0] ?? "")),
      windows,
    );
  const tabs = (...keys: string[]) => keys.map((key) => ({ channel: ID, thread: keyOf(key) }));
  assert.deepEqual(
    stored(outcome.userData).sort((a, b) => a.tabs.length - b.tabs.length),
    [
      { bounds: bounds[1], shown: 0, tabs: tabs("4") },
      { bounds: bounds[0], shown: 2, tabs: tabs("1", "2", "3") },
    ],
  );
});

test("the main window made again, answered Start without them: no thread window opens and the quit saves none", async () => {
  const outcome = await runScenario({
    name: "windows-restore",
    params: { step: "again", answers: [false] },
  });
  ran(outcome);
  const { asked, after } = outcome.result as { asked: number[]; after: unknown[][] };
  assert.deepEqual(asked, [4]);
  assert.deepEqual(after, [[]]);
  assert.equal(existsSync(fileOf(outcome.userData)), false);
});

test("a quit while the question of the main window made again is up writes the list of its close", async () => {
  const outcome = await runScenario({
    name: "windows-restore",
    params: { step: "again", answers: ["never"] },
  });
  ran(outcome);
  const { hosts: bounds, asked } = outcome.result as { hosts: Box[]; asked: number[] };
  assert.deepEqual(asked, [4]);
  const tabs = (...keys: string[]) => keys.map((key) => ({ channel: ID, thread: keyOf(key) }));
  assert.deepEqual(stored(outcome.userData), [
    { bounds: bounds[0], shown: 2, tabs: tabs("1", "2", "3") },
    { bounds: bounds[1], shown: 0, tabs: tabs("4") },
  ]);
});

test("the main window made again and closed again with no thread window open, its question up: the list of the first close stays, and the quit saves it", async () => {
  const outcome = await runScenario({ name: "windows-restore", params: { step: "twice" } });
  ran(outcome);
  const {
    hosts: bounds,
    asked,
    list,
  } = outcome.result as { hosts: Box[]; asked: number[]; list: string[][] };
  assert.deepEqual(asked, [4]);
  assert.deepEqual(list, [[keyOf("1"), keyOf("2"), keyOf("3")], [keyOf("4")]]);
  const tabs = (...keys: string[]) => keys.map((key) => ({ channel: ID, thread: keyOf(key) }));
  assert.deepEqual(stored(outcome.userData), [
    { bounds: bounds[0], shown: 2, tabs: tabs("1", "2", "3") },
    { bounds: bounds[1], shown: 0, tabs: tabs("4") },
  ]);
});

test("the end of the pairing drops the list of the main window's close: a re-pairing asks nothing", async () => {
  const outcome = await runScenario({ name: "windows-restore", params: { step: "unpair" } });
  ran(outcome);
  assert.deepEqual(outcome.result, { closed: [[keyOf("1")]], ended: [], asked: [] });
});

test("a restore opens no second view of a thread: one open already or listed twice is skipped, and a window left with no thread is not built", async () => {
  const outcome = await runScenario({ name: "windows-restore", params: { step: "live" } });
  ran(outcome);
  const live = outcome.result as {
    hosts: { tabs: string[]; shown: number }[];
    detached: string[];
  };
  const windows = live.hosts
    .map(({ tabs, shown }) => ({ tabs, shown }))
    .sort((a, b) => (a.tabs[0] ?? "").localeCompare(b.tabs[0] ?? ""));
  assert.deepEqual(windows, [
    { tabs: [keyOf("1")], shown: 0 },
    // The saved one shown was the third, the second kept.
    { tabs: [keyOf("2"), keyOf("3")], shown: 1 },
    { tabs: [keyOf("4")], shown: 0 },
  ]);
  assert.deepEqual(live.detached, ["1", "2", "3", "4"].map(keyOf), "each thread opened once");
});
