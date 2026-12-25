/**
 * A thread's window as a host over one view (`desktop/main/tab-groups.ts`, #571, point 6), on the real pages and the real window: its
 * shape, the view's layout and focus, the window's title, the Edit menu's target, and every way a thread ends.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { type Outcome, runScenario } from "./run.ts";

interface End {
  leftPages: number[];
  draft: number;
  preview: boolean;
  closes: { id: number; owner: boolean }[];
  heardLeave: boolean;
  took: number;
}
let result: Outcome;
let live: {
  shape: Record<string, unknown> & { bounds: unknown; content: unknown };
  resized: { bounds: Record<string, number>; content: number[] };
  focus: { afterResize: number; afterFocus: number; afterLayout: number };
  title: { plain: string; marked: string; reloaded: string; stripTitleAfter: string };
  edit: { native: string[]; heard: string[] };
  ends: Record<string, End>;
  failedView: { refused: string; windows: number; leftPages: number[]; set: string[] };
};

before(async () => {
  result = await runScenario({ name: "windows-thread-host" });
  live = result.result as typeof live;
});

test("the scenario ran to its end", () => {
  assert.equal(result.exit.code, 0, JSON.stringify(result.result));
  assert.equal(
    (result.result as { error?: string }).error,
    undefined,
    JSON.stringify(result.result),
  );
});

test("a thread's window is a host whose own page is a strip with no tab drawn, and one view with the thread's page fills it", () => {
  const { bounds, content, ...shape } = live.shape;
  assert.deepEqual(bounds, content);
  assert.deepEqual(shape, {
    strip: "app://thread-frame/",
    stripTitle: "Thread",
    stripTabs: 0,
    children: 1,
    view: "app://thread/",
    visible: true,
    throttled: false,
    title: "Thread",
    listed: true,
    lights: { x: 9, y: 16 },
    first: [false],
  });
});

test("the view follows the window's size", () => {
  assert.deepEqual(live.resized.bounds, {
    x: 0,
    y: 0,
    width: live.resized.content[0],
    height: live.resized.content[1],
  });
});

test("the window that becomes key hands its keys to the shown view, and a layout takes none", () => {
  assert.deepEqual(live.focus, { afterResize: 0, afterFocus: 1, afterLayout: 1 });
});

test("the window shows the title and the mark the page reports, and the strip's own title never replaces them", () => {
  assert.equal(live.title.plain, "go · #one · alpha");
  assert.equal(live.title.marked, "● go · #one · alpha");
  assert.equal(live.title.reloaded, "● go · #one · alpha", "the strip loaded again");
  assert.equal(live.title.stripTitleAfter, "Thread", "and its own title is what it had");
});

test("Undo and Redo reach the shown view and its page, and not the strip", () => {
  assert.deepEqual(live.edit.native, ["view undo", "view redo"]);
  assert.deepEqual(live.edit.heard, ["undo", "redo"]);
});

for (const [way, closes] of [
  ["red button", [true]],
  ["the page's own close", [true]],
  ["attach", [true]],
  ["the end of the pairing", [true]],
  ["a crashed strip", []],
  ["a crashed view", []],
  ["a destroyed host", [false]],
] as const)
  test(`${way} leaves no page of the thread, tells the draft once, and takes the preview with it`, () => {
    const end = live.ends[way];
    assert.ok(end, way);
    assert.deepEqual(end.leftPages, [], "no page is left in the app");
    assert.equal(end.draft, 1, "the draft's new generation, once");
    assert.equal(end.preview, false, "the file of the preview is gone");
    // The panel is closed by the window that opened it, while that window is there for the system to find.
    assert.deepEqual(
      end.closes.map(({ owner }) => owner),
      closes,
    );
  });

test("a page that ends with its tab still runs its `pagehide`: the composer's last text goes to the main process then", () => {
  const end = live.ends["the page leaves"];
  assert.ok(end);
  assert.equal(
    end.heardLeave,
    true,
    `what the page asked as it left reached the main process (it went in ${Math.round(end.took)} ms)`,
  );
  assert.deepEqual(end.leftPages, [], "and no page is left");
});

test("a page that does not load ends its window and leaves no page and no thread in the set", () => {
  assert.match(live.failedView.refused, /no thread page/);
  assert.deepEqual(live.failedView, {
    refused: live.failedView.refused,
    windows: 0,
    leftPages: [],
    set: [],
  });
});
