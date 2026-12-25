/**
 * A thread's own window as the main process keeps it (`desktop/main/thread-windows.ts`, #115): one for each thread, the set of detached
 * threads told to the main window and spared by each drop, the paths that raise it, and every way it ends, of which `Attach`
 * and a close of the window alone put the thread back in the main window; a close of the main window closes them all.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { ID } from "./contents.ts";
import { pagesOfEveryKind } from "./pages.ts";
import { type Outcome, runScenario } from "./run.ts";

const keyOf = (n: string) => `${n.repeat(32)}${n.repeat(16)}`;
const [T1, T2] = [keyOf("01"), keyOf("02")];
const refOf = (key: string) => ({ device: key.slice(0, 64), name: key.slice(64) });

interface Ended {
  main: { focused: number; restored: number };
  heard: unknown[];
  set: string[];
}
let result: Outcome;
let live: {
  first: Record<string, unknown> & { height: number; mainHeight: number };
  narrowest: number;
  lowest: number;
  widest: number;
  again: Record<string, unknown>;
  second: Record<string, unknown>;
  paths: Record<string, { main: number; one: number; heard: unknown[] }>;
  restored: number;
  seen: boolean[];
  button: Ended & { keep: unknown };
  redButton: Ended;
  mainMinimised: Ended;
  pageClose: Ended;
  crash: Ended & { other: boolean };
  failedLoad: Ended & { refused: string; windows: number };
  quickly: Record<string, unknown>;
  closedAll: Record<string, unknown>;
  later: unknown;
  closedMain: Record<string, unknown>;
  reopened: Record<string, unknown>;
  dock: Record<string, unknown>;
  unpaired: Ended;
  late: number;
  both: Record<string, unknown>;
  quit: Ended;
};

before(async () => {
  result = await runScenario({ name: "windows-thread", options: { pages: pagesOfEveryKind() } });
  live = result.result as typeof live;
});

const target = (thread: string, more: object = {}) => ({
  kind: "main",
  channel: ID,
  thread,
  ...more,
});
/** The main window hears the new set first, then the thread to show, and is raised. */
const attached = (ended: Ended, thread: string, left: string[]) => {
  assert.deepEqual(ended.heard, [["set", left], ["told"], ["content", target(thread)]]);
  assert.equal(ended.main.focused, 1);
  assert.deepEqual(ended.set, left);
};
/** The set alone changes: no thread to show, and the main window stays where it is. */
const closedOnly = (ended: Ended, left: string[] = []) => {
  assert.deepEqual(ended.heard, [["set", left]]);
  assert.deepEqual(ended.main, { focused: 0, restored: 0 });
  assert.deepEqual(ended.set, left);
};

test("the scenario ran to its end", () => {
  assert.equal(result.exit.code, 0, JSON.stringify(result.result));
  assert.equal(
    (result.result as { error?: string }).error,
    undefined,
    JSON.stringify(result.result),
  );
});

test("a thread's window is 640 wide, as high as the main window, without a title bar, sized and minimised as the owner likes, and listed in the Window menu", () => {
  const { heard, pulled, keep, height, mainHeight, ...window } = live.first;
  assert.deepEqual(window, {
    url: "app://thread/",
    width: 640,
    resizable: true,
    minimisable: true,
    listed: true,
    lights: { x: 9, y: 16 },
    replyListed: false,
  });
  assert.equal(height, mainHeight);
  assert.deepEqual(pulled, { kind: "thread", channel: ID, thread: T1 });
  assert.equal(live.narrowest, 320, "never narrower than the panel");
  assert.equal(live.lowest, 400, "nor lower than what holds the head, some rows and the composer");
  assert.ok(live.widest > 640, `and as wide as the owner makes it: ${live.widest}`);
});

test("a detached thread is told to the main window and spared by a drop of its channel", () => {
  assert.deepEqual(live.first.heard, [["set", [T1]]]);
  assert.deepEqual(live.first.keep, [refOf(T1)]);
});

test("a second ask raises the thread's window, which is told and pulls the row it was asked with", () => {
  assert.deepEqual(live.again, {
    made: false,
    windows: 1,
    raised: 1,
    pulled: [{ kind: "thread", channel: ID, thread: T1, row: "l12", unfold: "l13" }],
    set: [T1],
  });
});

test("each thread has a window of its own, beside the one before", () => {
  assert.deepEqual(live.second, {
    windows: 2,
    moved: true,
    heard: [["set", [T1, T2]]],
    keep: [refOf(T1), refOf(T2)],
  });
});

test("a notification press, show-main and a main window's target raise the detached thread's window", () => {
  for (const path of ["notification", "showMain", "openWindow"])
    assert.deepEqual(live.paths[path], { main: 0, one: 1, heard: [] }, path);
  assert.equal(live.restored, 1, "a minimised one is restored");
});

test("the conversation of a detached thread, a thread in the column and another channel's go to the main window", () => {
  const shown = (content: unknown) => ({
    main: 1,
    one: 0,
    heard: [["told"], ["content", content]],
  });
  assert.deepEqual(live.paths.inChannel, shown(target(T1, { inChannel: true })));
  assert.deepEqual(live.paths.attached, shown(target(keyOf("03"))));
  assert.deepEqual(
    live.paths.otherChannel,
    shown({ kind: "main", channel: "cd".repeat(32), thread: T1 }),
  );
});

test("a thread's page hears whether it is seen at each focus, blur, minimise, restore and load: not until the window has the focus", () => {
  assert.deepEqual(live.seen, [true, false, true, false, false, true, true]);
});

test("`Attach` leaves the set, then gives the main window the thread and closes the window", () => {
  attached(live.button, T1, [T2]);
  assert.deepEqual(live.button.keep, [refOf(T2)], "no longer spared");
});

test("the red button attaches, also with the main window minimised, which comes back", () => {
  attached(live.redButton, T2, []);
  attached(live.mainMinimised, T1, []);
  assert.equal(live.mainMinimised.main.restored, 1);
});

test("a close the page asks, as for a deleted thread, attaches nothing", () =>
  closedOnly(live.pageClose));

test("a crashed renderer's window goes, attaches nothing and leaves the others", () => {
  closedOnly(live.crash, [T2]);
  assert.equal(live.crash.other, false, "the other thread's window stays");
});

test("a page that does not load leaves no window and no thread in the set", () => {
  assert.match(live.failedLoad.refused, /no page/);
  assert.equal(live.failedLoad.windows, 0);
  assert.deepEqual(live.failedLoad.set, []);
  assert.deepEqual(live.failedLoad.heard, [
    ["set", [T1]],
    ["set", []],
  ]);
  assert.deepEqual(live.failedLoad.main, { focused: 0, restored: 0 });
});

test("attach and detach at once leave the thread detached, in a window of its own", () => {
  assert.deepEqual(live.quickly, { windows: 1, set: [T1] });
});

test("closing the main window closes every thread window, a window of tabs included, and attaches none", () => {
  assert.deepEqual(live.closedAll, { hosts: 2, threads: 0, mains: 0 });
});

test("a main window opened later hears the set", () => {
  // Its own load may replay it too, before the load the scenario says again: the same state either way.
  const later = live.later as unknown[];
  assert.ok(later.length > 0);
  for (const one of later) assert.deepEqual(one, ["set", [T1]]);
});

test("with the main window closed, closing only closes, and `Attach` opens it on the thread", () => {
  assert.deepEqual(live.closedMain, { mains: 0, set: [] });
  assert.deepEqual(live.reopened, { content: target(T1), set: [] });
});

test("a click on the Dock's icon with only thread windows open opens the main window and leaves them", () => {
  assert.deepEqual(live.dock, { threads: 1, set: [T1] });
});

test("the end of the pairing closes every thread's window, attaches none, and opens none after", () => {
  assert.deepEqual(live.unpaired.set, []);
  assert.deepEqual(live.unpaired.main, { focused: 0, restored: 0 });
  assert.ok(!JSON.stringify(live.unpaired.heard).includes("told"), "no thread to show");
  assert.equal(live.late, 0);
});

test("a main window and a thread's ending in one turn leave the set empty", () => {
  assert.deepEqual(live.both, { set: [], mains: 0 });
});

test("a quit attaches nothing and raises no main window", () => closedOnly(live.quit));
