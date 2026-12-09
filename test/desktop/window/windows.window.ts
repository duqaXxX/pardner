/**
 * The windows the main process opens (design 3.1, 3.5, 4.1; `desktop/main/windows.ts`): one for each
 * kind of the table, on its own origin and folder, each with the page process's settings and the
 * lock-down the main window has, each registered with the router so that its page may send the
 * kind's own messages and no other, one for a kind that has one, one for a reply, and a page's content
 * taken once.
 */
import assert from "node:assert/strict";
import { before, test } from "node:test";
import { WINDOWS, type WindowKind } from "../../../desktop/host-interface.ts";
import { CONTENT } from "./contents.ts";
import { builtKindPages, pagesOfEveryKind } from "./pages.ts";
import { type Outcome, runScenario } from "./run.ts";

interface Opened {
  answer: { value?: unknown; error?: string };
  url: string;
  urlAfterNavigation: string;
  size: number[];
  visible: boolean;
  throttling: boolean;
  page: { require: string; process: string; popup: boolean; host: string };
  appInfo: { error?: string };
  showMain: { error?: string };
}

let result: Outcome;
let live: {
  opened: Record<string, Opened>;
  renderers: (boolean | undefined)[];
  second: { raised: number; sameCount: boolean; again: { value?: unknown }[] };
  manyOfAKind: boolean;
  pulled: Record<string, unknown>;
  bad: { error?: string };
  refusedOpens: boolean;
  renames: number[][][];
  fit: { answer: { value?: unknown }; size: number[] };
  closed: boolean;
  showMain: {
    shown: { value?: unknown };
    viaOpen: { value?: unknown; error?: string };
    mainRaised: number;
    heard: unknown[];
    windows: number;
  };
  reopenedSettings: unknown[];
  announcedToMain: unknown[];
  afterClose: number;
  reopened: string[];
  firstPull: { value: unknown }[];
};

before(async () => {
  result = await runScenario({ name: "windows-kinds", options: { pages: pagesOfEveryKind() } });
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

test("each content kind opens a window on its own origin, with the main window's page process", () => {
  assert.deepEqual(Object.keys(live.opened).sort(), Object.keys(CONTENT).sort());
  for (const [kind, window] of Object.entries(live.opened)) {
    const spec = WINDOWS[kind as WindowKind];
    assert.equal(window.answer.error, undefined, kind);
    assert.equal(window.url, `${spec.origin}/`, kind);
    assert.equal(window.urlAfterNavigation, window.url, `${kind}: a navigation is refused`);
    assert.deepEqual(
      window.page,
      { require: "undefined", process: "undefined", popup: true, host: "object" },
      kind,
    );
    assert.equal(window.visible, false, `${kind}: a test run keeps it hidden`);
    assert.equal(window.throttling, false, `${kind}: and awake`);
  }
});

test("every page process of the windows is sandboxed, read from the engine", () => {
  assert.ok(live.renderers.length >= 1);
  assert.deepEqual(
    live.renderers.filter((sandboxed) => sandboxed !== true),
    [],
    JSON.stringify(live.renderers),
  );
});

test("each window has the size its kind names, the composer a share of the main window's", () => {
  for (const [kind, window] of Object.entries(live.opened)) {
    const { size } = WINDOWS[kind as WindowKind];
    const expected =
      "share" in size
        ? [Math.round(1280 * size.share), Math.round(800 * size.share)]
        : [size.width, size.height];
    assert.deepEqual(window.size, expected, kind);
  }
});

test("a page of a kind is refused what only another kind may send", () => {
  for (const [kind, window] of Object.entries(live.opened)) {
    assert.match(window.appInfo.error ?? "", /refused: app:info \(not allowed\)/, kind);
    const may = (WINDOWS[kind as WindowKind].may as readonly string[]).includes("window:show-main");
    assert.equal(window.showMain.error === undefined, may, kind);
  }
});

test("a kind that has one window raises it, and one that has many opens another", () => {
  assert.equal(live.second.raised, 2, "opened from the main page and from the window itself");
  assert.equal(live.second.sameCount, true);
  assert.deepEqual(
    live.second.again.map((a) => a.value),
    [undefined, undefined],
  );
  assert.equal(live.manyOfAKind, true);
});

test("a window takes its content once, and the main process holds none after", () => {
  for (const kind of ["reply", "table", "file", "settings"])
    assert.deepEqual(live.pulled[kind], [{ value: CONTENT[kind] }, { value: null }], kind);
  assert.deepEqual(live.pulled.main, { value: null }, "a window opened with none");
});

test("a path that is not normalised opens no window and says only that the shape is wrong", () => {
  assert.match(live.bad.error ?? "", /refused: window:open \(wrong shape\)$/);
  assert.equal(live.refusedOpens, true);
});

test("a rename's window is 420 wide, of a channel or of this Mac, before and after it fits its page", () => {
  const { height } = WINDOWS.form.size as { height: number };
  const each = [
    [420, height],
    [420, 210],
  ];
  assert.deepEqual(live.renames, [each, each]);
});

test("a window fits its page's height and closes itself", () => {
  assert.equal(live.fit.answer.value, undefined);
  assert.deepEqual(live.fit.size, [(WINDOWS.form.size as { width: number }).width, 333]);
  assert.equal(live.closed, true);
});

test("a single window opened again with other content is told, and pulls the new content", () => {
  assert.deepEqual(live.reopenedSettings, [{ kind: "settings", pane: "Bots" }]);
  assert.deepEqual(live.announcedToMain, [], "another window of another kind is told nothing");
});

test("show-main raises the main window, which pulls the thread to show, from the page or from another window", () => {
  assert.deepEqual(live.showMain.shown, {}, "the answer is nothing");
  assert.equal(live.showMain.viaOpen.error, undefined);
  assert.equal(live.showMain.mainRaised, 2, "raised by each");
  assert.deepEqual(live.showMain.heard, [
    { kind: "main", channel: "ab".repeat(32), thread: "t1" },
    { kind: "main", channel: "ab".repeat(32) },
  ]);
});

test("a main window opened again after it closed has its target as its first content, whatever was asked while it loaded", () => {
  assert.deepEqual(live.reopened, ["app://main/"], "one window for two asks");
  assert.deepEqual(live.firstPull, [
    { value: { kind: "main", channel: "ab".repeat(32), thread: "t3" } },
    { value: null },
  ]);
});

test("a reply has one window, and its window cannot be minimised", async () => {
  const outcome = await runScenario({
    name: "windows-reply",
    options: { pages: pagesOfEveryKind() },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.deepEqual(outcome.result, {
    twice: 1,
    raised: 1,
    taken: { kind: "reply", title: "Agent replied", output: "the output" },
    again: 0,
    kept: null,
    output: 1,
    title: 1,
    split: 1,
    halves: 2,
    minimisable: { reply: false, main: true },
    reopened: 1,
  });
});

test("a window of another kind runs the script of a real multi-entry build, which the main origin cannot serve it", async () => {
  const outcome = await runScenario({
    name: "built-kind-page",
    options: { pages: await builtKindPages() },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  // The title is set by the page's script, from the module both pages import.
  assert.deepEqual(outcome.result, { mainTitle: "MAIN", settingsTitle: "SETTINGS", refused: 404 });
});
