/**
 * The thread windows as tabs of one host, in the main process (`desktop/main/tab-groups.ts`, #571, point 6, unit 2), on the real pages and
 * windows: join, select, close, reorder, tear and merge, and what each refuses. The strip's drawing and the drag are unit 3's.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { type Outcome, runScenario } from "./run.ts";

const keyOf = (n: string) => `${n.repeat(32)}${n.repeat(16)}`;
const STRIP = 46;
type Box = { x: number; y: number; width: number; height: number };
type View = { id: number; bounds: Box; visible: boolean };
type Tabs = { tabs: { id: number; title: string; mark?: string }[]; shown: number | null };
type Popped = { x?: number; y?: number; host: boolean };
type Heard = (string | undefined)[];

let result: Outcome;
let live: {
  ids: Record<string, number>;
  quickIds: Record<string, number>;
  mergeIds: Record<string, number>;
  twoHosts: { menu: { arrange: boolean; merge: boolean }; hosts: number };
  afterJoin: {
    answer: string;
    list: Tabs;
    hostGone: boolean;
    views: View[];
    content: number[];
    set: string[];
    hosts: number;
    menu: { arrange: boolean; merge: boolean };
    title: string;
    kept: boolean;
  };
  menuPoint: Record<"tabbed" | "ownPage" | "alone", { x: number; y: number }> & {
    popped: Popped;
    clamped: Popped;
    unplaced: Popped;
    size: [number, number];
  };
  selectedInBackground: { answer: string; shown: number; focus: number[]; title: string };
  selectedWithKeys: {
    shown: number;
    focus: number[];
    title: string;
    again: number[];
    reordered: number[];
    tornInside: { focus: number[]; hosts: number };
    joinedOwn: number[];
  };
  seenFollows: { shown: number; title: string };
  unchanged: {
    before: { views: number[]; shown: number; others: number[] };
    after: { views: number[]; shown: number; others: number[] };
    hosts: number;
    answers: { refusals: Record<string, string>; fromThread: Record<string, string> };
  };
  ending: {
    views: number[];
    shown: number;
    others: number[];
    hosts: number;
    attached: Heard;
    thread: string;
  };
  pageJoin: { answer: string; list: Tabs; hostGone: boolean; shown: number };
  afterReorder: {
    answers: string[];
    shown: number;
    titles: string[];
    marks: (string | null)[];
  };
  layout: { content: number[]; views: View[]; focus: number[]; shown: number };
  background: {
    answer: string;
    list: Tabs;
    shown: number;
    focus: number[];
    attached: Heard;
    set: string[];
  };
  withKeys: { list: Tabs; shown: number; focus: number[] };
  unshown: { shown: number; focus: number[] };
  afterRed: {
    prevented: boolean;
    thread: string;
    list: Tabs;
    attached: Heard;
    tabbed: boolean;
    views: View[];
    content: number[];
  };
  lastClosed: { prevented: boolean; attached: Heard; thread: string };
  noTear: { answers: string[]; hosts: number; views: number[] };
  tear: {
    answer: string;
    hosts: number;
    views: number[];
    expected: number;
    sourceViews: number[];
    size: number[];
    sourceSize: number[];
    inside: boolean;
    set: string[];
    menu: { arrange: boolean; merge: boolean };
    tabbed: boolean[];
    attached: Heard;
    pageKept: boolean;
  };
  tornLayout: { bounds: Box; content: Box };
  alone: { answer: string; hosts: number };
  secondOpen: { raised: number; hosts: number; shown: number };
  tornRed: { prevented: boolean; attached: Heard; thread: string };
  unpaired: { hosts: number; attached: Heard; set: string[] };
  unpairedPanel: { closed: number[]; tab: number; heldBy: boolean };
  farTear: { answer: string; made: boolean; inside: boolean };
  failed: {
    answer: string;
    list: Tabs;
    hosts: number;
    attached: Heard;
    set: string[];
    thread: string;
  };
  quickLook: { owner: number; previewed: number[]; afterOther: number[]; afterOwn: number[] };
  quickLookMoved: { closed: number[]; tab: number; heldBy: boolean; movedTo: boolean };
  fitted: { movedTo: number; wanted: number; old: number; oldBefore: number };
  fromZoomed: { size: number[]; normal: number[]; inside: boolean };
  cutToScreen: { height: number; work: number; inside: boolean };
  beside: { dx: number; dy: number };
  zoomedKept: { opened: Electron.Rectangle; saved: Electron.Rectangle };
  unpairedTorn: { hosts: number; attached: Heard };
  mergeAround: { hostsAfter: number; survivorIsOther: boolean };
  mergeRestored: { hostsAfter: number; survivorIsFront: boolean; restored: string[] };
  merge: {
    menu: { arrange: boolean; merge: boolean };
    ids: number[];
    hostsBefore: number;
    hostsAfter: number;
    survivor: boolean;
    shown: boolean;
    setKept: boolean;
    pagesKept: boolean;
    attached: Heard;
    menuAfter: { arrange: boolean; merge: boolean };
  };
  mergedFromMain: { split: number; hostsAfter: number; survivorIsLastUsed: boolean };
  keyed: Record<string, unknown>;
  quit: { prevented: boolean; tabs: number; attached: Heard; set: string[] };
};

before(async () => {
  result = await runScenario({ name: "windows-tabs" });
  live = result.result as typeof live;
});

test("the scenario ran to its end", () => {
  assert.equal(result.exit.code, 0, JSON.stringify(result.result));
  assert.equal(
    (result.result as { error?: string }).error,
    undefined,
    JSON.stringify(result.result),
  );
  assert.doesNotMatch(result.exit.stderr, /Uncaught|Object has been destroyed/);
});

test("the strip of a window takes the tab of another: the page, the id and the thread's place are kept, and the other window goes", () => {
  const { afterJoin: join, ids } = live;
  assert.equal(join.answer, "ok");
  assert.deepEqual(join.list.tabs, [
    { id: ids.a, title: "alpha" },
    { id: ids.b, title: "beta", mark: "waiting" },
  ]);
  assert.equal(join.list.shown, ids.b, "the tab joined is the one shown");
  assert.equal(join.hostGone, true);
  assert.equal(join.hosts, 1);
  assert.deepEqual(join.set, [keyOf("01"), keyOf("02")]);
  assert.equal(join.kept, true, "no page was loaded again or closed");
  assert.equal(join.title, "● beta", "the window's title is the shown tab's");
});

test("a menu a page asks for opens at the page's point as the host window has it: under the strip, the point moves down by the strip's 46 points", () => {
  const { menuPoint } = live;
  assert.deepEqual(
    menuPoint.tabbed,
    { x: 10, y: 20 + STRIP },
    "the thread's view sits 46 points down",
  );
  assert.deepEqual(menuPoint.alone, { x: 10, y: 20 }, "with one tab the view fills the window");
  assert.deepEqual(
    menuPoint.ownPage,
    { x: 10, y: 20 },
    "a page that is the window's own is not moved",
  );
  // The system's `popMenu` uses that point: a mutant that hands the menu the page's own point is red here.
  assert.deepEqual(menuPoint.popped, { x: 10, y: 20 + STRIP, host: true });
  assert.deepEqual(
    menuPoint.clamped,
    { x: menuPoint.size[0], y: menuPoint.size[1], host: true },
    "a point past the window's content is brought to its edge",
  );
  assert.equal(menuPoint.unplaced.x, undefined, "a menu with no point opens where the pointer is");
  assert.equal(menuPoint.unplaced.host, true);
});

test("a window with two tabs leaves the strip's 46 points on top and shows one view; the Window menu counts windows, not tabs", () => {
  const { afterJoin: join, ids, twoHosts } = live;
  const [width = 0, height = 0] = join.content;
  const shown = join.views.find((view) => view.visible);
  assert.deepEqual(
    join.views.map((view) => [view.id, view.visible]),
    [
      [ids.a, false],
      [ids.b, true],
    ],
  );
  assert.deepEqual(shown?.bounds, { x: 0, y: STRIP, width, height: height - STRIP });
  assert.deepEqual(twoHosts, { menu: { arrange: true, merge: true }, hosts: 2 });
  assert.deepEqual(join.menu, { arrange: false, merge: false });
});

test("a tab selected by the strip is shown, and takes the keys only when its window has them", () => {
  const { selectedInBackground: back, selectedWithKeys: keys, ids } = live;
  assert.deepEqual([back.answer, back.shown, back.focus, back.title], ["ok", ids.a, [], "alpha"]);
  assert.deepEqual([keys.shown, keys.focus, keys.title], [ids.b, [ids.b], "● beta"]);
  assert.deepEqual(
    keys.again,
    [ids.b],
    "a click on the tab shown gives the keys back to its thread",
  );
  assert.deepEqual(keys.reordered, [ids.b], "so does a reorder, which changes no tab");
  assert.deepEqual(
    keys.tornInside,
    { focus: [ids.b], hosts: 1 },
    "so does a drag released inside its own window: no window is made",
  );
  assert.deepEqual(keys.joinedOwn, [ids.b], "and one released on a strip that holds the tab");
});

test("a page is seen only while its tab is the one shown in the window that has the focus", () => {
  assert.deepEqual(live.seenFollows, { shown: live.ids.a, title: "alpha" });
});

test("a request for a stale tab, a tab of another window or one the page may not ask for changes nothing", () => {
  const { unchanged } = live;
  assert.deepEqual(unchanged.after, unchanged.before);
  assert.equal(unchanged.hosts, 2);
  for (const [name, answer] of Object.entries(unchanged.answers.refusals))
    assert.equal(answer, "ok", `${name} is answered, and changes nothing`);
  assert.deepEqual(
    Object.values(unchanged.answers.fromThread).map((answer) => /not allowed/.test(answer)),
    [true, true, true, true],
    "a thread's page may not select, close, reorder or tear",
  );
});

test("a tab that is ending is no tab: nothing joins, selects, closes, reorders or tears it, and its page's close leaves the other tab alone", () => {
  const { ending, ids } = live;
  assert.deepEqual(ending.views, [ids.a, ids.b]);
  assert.equal(ending.shown, ids.b);
  assert.deepEqual(ending.others, [ids.c]);
  assert.equal(ending.hosts, 2);
  assert.deepEqual(ending.attached, [ending.thread], "and the attach of its thread was asked once");
});

test("a thread's page drops a tab on its own window, which joins it and shows it; a reorder keeps the tab shown and refuses an index out of range", () => {
  const { pageJoin, afterReorder, ids } = live;
  assert.equal(pageJoin.answer, "ok");
  assert.deepEqual(
    pageJoin.list.tabs.map((tab) => tab.id),
    [ids.a, ids.b, ids.c],
  );
  assert.equal(pageJoin.hostGone, true);
  assert.equal(pageJoin.shown, ids.c);
  assert.deepEqual(afterReorder.answers, ["ok", "ok", "ok"]);
  assert.deepEqual(afterReorder.titles, ["gamma", "alpha", "beta"]);
  assert.deepEqual(
    afterReorder.marks,
    [null, null, "waiting"],
    "a tab with no mark crosses as null",
  );
  assert.equal(afterReorder.shown, ids.c);
});

test("a window in the background lays its views out under the strip and takes no keys", () => {
  const { layout } = live;
  const [width = 0, height = 0] = layout.content;
  assert.deepEqual(layout.focus, []);
  for (const view of layout.views)
    assert.deepEqual(view.bounds, { x: 0, y: STRIP, width, height: height - STRIP });
  assert.deepEqual(
    layout.views.filter((view) => view.visible).map((view) => view.id),
    [layout.shown],
  );
});

test("the strip's close ends the tab shown and attaches its thread; the next tab is shown and takes the keys only when its window has them", () => {
  const { background, withKeys, unshown, ids } = live;
  assert.equal(background.answer, "ok");
  assert.deepEqual(
    background.list.tabs.map((tab) => tab.id),
    [ids.a, ids.b],
  );
  assert.equal(background.shown, ids.a, "the one after it");
  assert.deepEqual(background.focus, []);
  assert.deepEqual(background.attached, [keyOf("03")]);
  assert.deepEqual(background.set, [keyOf("01"), keyOf("02")]);
  assert.equal(withKeys.shown, ids.b, "the one before it, for the last");
  assert.deepEqual(withKeys.focus, [ids.b]);
  assert.deepEqual(
    unshown.focus,
    [ids.a],
    "the x of a tab that is not shown: the tab shown takes the keys back, once",
  );
  assert.equal(unshown.shown, ids.a);
});

test("the red button closes the tab shown, keeps a window that holds another, and its last tab closes the window", () => {
  const { afterRed, lastClosed, ids } = live;
  assert.equal(afterRed.prevented, true);
  assert.deepEqual(
    afterRed.list.tabs.map((tab) => tab.id),
    [ids.b],
  );
  assert.deepEqual(afterRed.attached, [afterRed.thread]);
  assert.equal(afterRed.tabbed, false, "the tab left alone is not tabbed");
  const [width = 0, height = 0] = afterRed.content;
  assert.deepEqual(
    afterRed.views.map((view) => view.bounds),
    [{ x: 0, y: 0, width, height }],
  );
  assert.equal(lastClosed.prevented, false);
  assert.deepEqual(lastClosed.attached, [lastClosed.thread]);
});

test("a tear needs a window of several tabs and a point outside it", () => {
  assert.deepEqual(live.noTear, {
    answers: ["ok", "ok"],
    hosts: 1,
    views: [live.ids.g, live.ids.h],
  });
  assert.deepEqual(live.alone, { answer: "ok", hosts: 2 });
});

test("a tear makes a window at the point with the tab and its page, the size of the old one, kept whole on its screen, and nothing is released", () => {
  const { tear, tornLayout } = live;
  assert.equal(tear.answer, "ok");
  assert.equal(tear.hosts, 2);
  assert.deepEqual(tear.views, [tear.expected]);
  assert.deepEqual(tear.size, tear.sourceSize);
  assert.equal(tear.inside, true);
  assert.deepEqual(tear.set, [keyOf("07"), keyOf("08")]);
  assert.deepEqual(tear.menu, { arrange: true, merge: true });
  assert.deepEqual(tear.tabbed, [false, false]);
  assert.deepEqual(tear.attached, []);
  assert.equal(tear.pageKept, true);
  assert.deepEqual(tornLayout.bounds, tornLayout.content);
});

test("a second open of the torn thread raises its new window, and makes none", () => {
  assert.deepEqual(live.secondOpen, { raised: 1, hosts: 2, shown: live.ids.h });
});

test("the red button of a torn window attaches its tab, and the end of the pairing ends the tabs of a joined window and attaches none", () => {
  const { tornRed, unpaired } = live;
  assert.deepEqual(tornRed, {
    prevented: false,
    attached: [tornRed.thread],
    thread: tornRed.thread,
  });
  assert.deepEqual(unpaired, { hosts: 0, attached: [], set: [] });
});

test("a point off every screen is brought back onto one", () => {
  assert.deepEqual(live.farTear, { answer: "ok", made: true, inside: true });
});

test("a torn window whose page does not load ends its tab and attaches nothing", () => {
  const { failed } = live;
  assert.equal(failed.hosts, 1);
  assert.deepEqual(failed.attached, []);
  assert.equal(failed.set.includes(failed.thread), false);
  assert.equal(failed.list.tabs.length, 1);
});

test("one tab's Quick Look panel is closed by that tab's end and by no other's", () => {
  const { quickLook } = live;
  assert.deepEqual(quickLook.previewed, [quickLook.owner]);
  assert.deepEqual(quickLook.afterOther, []);
  assert.deepEqual(quickLook.afterOwn, [quickLook.owner]);
});

test("a tab that moves takes its Quick Look panel off the window that holds it, and a pairing's end does the same for each of its tabs", () => {
  const { quickLookMoved: moved, unpairedPanel: unpaired } = live;
  assert.deepEqual(moved.closed, [moved.tab]);
  assert.equal(moved.heldBy, true, "closed while the tab is still a view of the old window");
  assert.equal(moved.movedTo, true);
  assert.deepEqual(unpaired.closed, [unpaired.tab]);
  assert.equal(unpaired.heldBy, true, "closed while the window is still there");
});

test("what the app keeps by a tab's id follows the tab to its new window: a fit resizes that window, and the pairing's end takes it", () => {
  const { fitted, unpairedTorn } = live;
  assert.equal(fitted.movedTo, fitted.wanted);
  assert.equal(fitted.old, fitted.oldBefore, "the window the tab left is not resized");
  assert.deepEqual(unpairedTorn, { hosts: 0, attached: [] });
});

test("a tab torn from a window taller than the work area opens cut to it", () => {
  const { cutToScreen } = live;
  assert.ok(cutToScreen.height <= cutToScreen.work, JSON.stringify(cutToScreen));
  assert.equal(cutToScreen.inside, true);
});

test("a window that a join emptied is not where the next window is put beside: with one used last that fills its screen it opens beside the one left", () => {
  const { beside } = live;
  // One cascade step to the right, where the centre would be far from it. A window as high as the work area, as on a low screen, cannot
  // move down, so its `dy` is 0 there and a step on a high one.
  assert.equal(beside.dx, 20, JSON.stringify(beside));
  assert.ok(beside.dy >= 0 && beside.dy <= 20, JSON.stringify(beside));
});

test("an open of a thread that has a window gives the keys to its tab, for a second open and for a press on a notification", () => {
  const { keyed } = live;
  const tabs = keyed.tabIds as number[];
  assert.deepEqual(keyed.focusedByOpen, [tabs[2]]);
  assert.deepEqual(keyed.focusedByPress, [tabs[1]]);
});

test("Move Tab to New Window from a zoomed window opens the size the zoomed one returns to", () => {
  const { fromZoomed } = live;
  assert.deepEqual(fromZoomed.size, fromZoomed.normal);
  assert.equal(fromZoomed.inside, true);
});

test("a window made where a torn tab was let go, zoomed before anyone moved it, is saved there", () => {
  assert.deepEqual(live.zoomedKept.saved, live.zoomedKept.opened);
});

test("Merge All Thread Windows gathers the tabs in a window that is not minimised, else restores the one it takes", () => {
  assert.deepEqual(live.mergeAround, { hostsAfter: 1, survivorIsOther: true });
  assert.deepEqual(live.mergeRestored, {
    hostsAfter: 1,
    survivorIsFront: true,
    restored: ["front"],
  });
});

test("Merge All Thread Windows leaves one window with every tab in order, and ends and releases none", () => {
  const { merge, mergeIds } = live;
  assert.deepEqual(merge.menu, { arrange: true, merge: true });
  assert.deepEqual(merge.ids, [mergeIds.m1, mergeIds.m2, mergeIds.m3]);
  assert.deepEqual([merge.hostsBefore, merge.hostsAfter], [2, 1]);
  assert.equal(merge.survivor, true);
  assert.equal(merge.shown, true, "the tab the owner had shown stays");
  assert.equal(merge.setKept, true);
  assert.equal(merge.pagesKept, true);
  assert.deepEqual(merge.attached, []);
  assert.deepEqual(merge.menuAfter, { arrange: false, merge: false });
});

test("with the main window in front, the tabs gather in the thread window used last", () => {
  assert.deepEqual(live.mergedFromMain, { split: 2, hostsAfter: 1, survivorIsLastUsed: true });
});

test("the keys of the Window menu act on the window in front: next, previous, the nth, and a tab out to a window of its own", () => {
  const { keyed } = live;
  assert.deepEqual(
    [keyed.next, keyed.nextAgain, keyed.previous, keyed.wraps, keyed.third, keyed.first],
    [2, 3, 2, 3, 3, 1],
  );
  assert.equal(keyed.ninth, 1, "there is no ninth tab");
  assert.equal(keyed.mainInFront, 1, "and the main window in front has none");
  assert.deepEqual(
    [keyed.shownBeforeOpen, keyed.openedThird, keyed.pressedSecond],
    [1, 3, 2],
    "a second open and a press on a notification show the tab of the thread",
  );
  assert.deepEqual(keyed.moved, { tabsLeft: 2, tabsOut: 1, outInside: true });
  assert.deepEqual(keyed.single, { hosts: 2, tabs: 1 });
});

test("a quit with a window of two tabs lets it close, ends both pages and attaches neither", () => {
  assert.deepEqual(live.quit, { prevented: false, tabs: 2, attached: [], set: [] });
});
