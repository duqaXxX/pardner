/**
 * The windows the main process opens (design 3.1, 3.5, 4.1; `desktop/main/windows.ts`): one for each
 * kind of the table, on its own origin and folder, each with the page process's settings and the
 * lock-down the main window has, each registered with the router so that its page may send the
 * kind's own messages and no other, one for a kind that has one, one for each value of a reply, a table
 * and a file, one New issue window, and a page's content and a file's bytes taken once.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import type { Rectangle } from "electron";
import { WINDOWS, type WindowKind } from "../../../app/host-interface.ts";
import { CENTRED_WITHIN } from "../../../desktop/main/os/window-place.ts";
import manifest from "../../../desktop/package.json" with { type: "json" };
import { tempDirSync } from "../../support/temp.ts";
import { CONTENT } from "./contents.ts";
import { builtKindPages, pagesOfEveryKind } from "./pages.ts";
import { type Outcome, runScenario } from "./run.ts";

/** The points a runner's screen work area may move while the app starts (679 then 677 high on CI): the rule's own allowance. */
const AREA_DRIFT = CENTRED_WITHIN;

interface Opened {
  answer: { value?: unknown; error?: string };
  url: string;
  urlAfterNavigation: string;
  size: number[];
  area: Rectangle;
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
  values: Record<string, { made: number; raises: number }>;
  another: Record<string, number>;
  replaced: { made: boolean; closed: boolean; again: number; back: number };
  repositories: { made: boolean; again: number; other: boolean; closed: boolean };
  held: { value: unknown }[];
  pulled: Record<string, unknown>;
  bad: { error?: string };
  refusedOpens: boolean;
  renames: number[][][];
  placed: Record<"area" | "first" | "short" | "tall" | "over" | "back", Rectangle>;
  fit: {
    answer: { value?: unknown };
    size: number[];
    area: Rectangle;
    bounds: Rectangle;
    before: { bounds: Rectangle; area: Rectangle };
  };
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
    const spec = WINDOWS[kind as WindowKind];
    const { size } = spec;
    const expected =
      "share" in size
        ? [Math.round(1440 * size.share), Math.round(900 * size.share)]
        : [size.width, size.height];
    if (!("least" in spec) || "share" in size) {
      assert.deepEqual(window.size, expected, kind);
      continue;
    }
    // One that may be made smaller opens no taller than the screen's work area, and never under its least; the area is read after the
    // window was placed, and a runner's moves by a point or two meanwhile (679 then 677 high on CI).
    assert.equal(window.size[0], size.width, kind);
    // A thread's takes the main window's height, its title bar counted (`thread-windows.window.ts`).
    if (kind === "thread") continue;
    const room = Math.max(spec.least.height, Math.min(size.height, window.area.height));
    const drift = window.area.height >= size.height + AREA_DRIFT ? 0 : AREA_DRIFT; // a screen with room opens it whole, to the point
    assert.ok(Math.abs((window.size[1] ?? 0) - room) <= drift, `${kind} ${JSON.stringify(window)}`);
  }
});

test("a page of a kind is refused what only another kind may send", () => {
  for (const [kind, window] of Object.entries(live.opened)) {
    assert.match(window.appInfo.error ?? "", /refused: app:info \(not allowed\)/, kind);
    // A thread's window may ask it for its own thread's conversation alone, which the scenario's bare `{}` is not.
    const may =
      (WINDOWS[kind as WindowKind].may as readonly string[]).includes("window:show-main") &&
      kind !== "thread";
    assert.equal(window.showMain.error === undefined, may, kind);
  }
});

test("a kind that has one window raises it", () => {
  assert.equal(live.second.raised, 2, "opened from the main page and from the window itself");
  assert.equal(live.second.sameCount, true);
  assert.deepEqual(
    live.second.again.map((a) => a.value),
    [undefined, undefined],
  );
});

test("a second ask for what a file's, a table's or a New issue window shows raises it", () => {
  const raised = { made: 0, raises: 1 };
  assert.deepEqual(live.values, { file: raised, table: raised, issue: raised });
});

test("the same path of two bots, another table and a relative path each open a window of their own", () => {
  assert.deepEqual(live.another, { bot: 1, table: 1, fileTable: 1, relative: 1 });
});

test("a New issue for another channel takes the window's place", () => {
  assert.deepEqual(live.replaced, { made: true, closed: true, again: 0, back: 1 });
});

test("a New issue for another subfolder's repository of the channel takes the window's place", () => {
  assert.deepEqual(live.repositories, { made: true, again: 0, other: true, closed: true });
});

test("a file's window shows the bytes it was opened with, taken once", () => {
  assert.deepEqual(live.held, [
    {
      value: {
        bytes: [104, 105, 10],
        name: "a b.txt",
        sender: "Mini",
        markName: "Mini",
        isBot: true,
        avatar: [1, 2],
        line: "/srv/a b.txt",
        read: "3 bytes",
        note: "Changed after this call",
      },
    },
    { value: null },
  ]);
});

test("a window takes its content once, and the main process holds none after", () => {
  for (const kind of ["reply", "table", "file", "settings"])
    assert.deepEqual(live.pulled[kind], [{ value: CONTENT[kind] }, { value: null }], kind);
  assert.deepEqual(live.pulled.main, { value: null }, "a window opened with none");
});

test("a file with nothing to show opens no window and says only that the shape is wrong", () => {
  assert.match(live.bad.error ?? "", /refused: window:open \(wrong shape\)$/);
  assert.equal(live.refusedOpens, true);
});

test("a rename's window and Edit bot's are 420 wide and Channel Settings' 680, before and after they fit their page", () => {
  const { height } = WINDOWS.form.size as { height: number };
  const each = (width: number) => [
    [width, height],
    [width, 210],
  ];
  assert.deepEqual(live.renames, [each(420), each(420), each(420), each(680)]);
});

test("a window fits its page's height and closes itself", () => {
  assert.equal(live.fit.answer.value, undefined);
  assert.deepEqual(live.fit.size, [(WINDOWS.form.size as { width: number }).width, 333]);
  assert.equal(live.closed, true);
});

test("a centred window stays in the middle of its screen when its page sets its height", () => {
  // Against the work area read just before the page set the height, the one the rule read too: only the rounding of a placement is left.
  const { bounds, before } = live.fit;
  const { area } = before;
  const at = JSON.stringify(live.fit);
  assert.ok(Math.abs(bounds.y + bounds.height / 2 - (area.y + area.height / 2)) <= 1, at);
  assert.ok(Math.abs(bounds.x + bounds.width / 2 - (area.x + area.width / 2)) <= 1, at);
});

test("a window that would grow past the screen's bottom is moved up, and a centred one stays centred", () => {
  const { area, first, short, tall, over, back } = live.placed;
  const at = JSON.stringify(live.placed);
  const middle = (r: Rectangle) => r.y + r.height / 2 - (area.y + area.height / 2);
  assert.ok(Math.abs(middle(first)) <= AREA_DRIFT && Math.abs(middle(short)) <= AREA_DRIFT, at);
  assert.equal(short.x, first.x, at);
  assert.ok(Math.abs(middle(tall)) <= AREA_DRIFT, at);
  assert.ok(tall.y >= area.y && tall.y + tall.height <= area.y + area.height, at);
  assert.equal(tall.x, first.x, at);
  // Taller than the room there is, it starts at the top of it.
  assert.equal(over.y, area.y, at);
  // A window that shrinks is not moved back down.
  assert.deepEqual([back.x, back.y], [over.x, over.y], at);
});

test("a single window opened again with other content is told, and pulls the new content", () => {
  assert.deepEqual(live.reopenedSettings, [{ kind: "settings", pane: "Bots" }]);
  assert.deepEqual(live.announcedToMain, [], "another window of another kind is told nothing");
});

test("show-main raises the main window, which pulls the thread to show, from the menu panel or another window's open", () => {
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

test("a reply has one window, and neither it, a table's nor a file's can be minimised", async () => {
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
    minimisable: { reply: false, table: false, file: false, main: true },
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

test("a preview is a private file under the app's own folder, removed by its close, its window's end, the app's start and its quit", async () => {
  const temp = tempDirSync("pardner-test-temp-");
  const root = join(temp, `${manifest.identifier}-viewer`);
  mkdirSync(root);
  writeFileSync(join(root, "stale"), "an earlier run's");
  const outcome = await runScenario({
    name: "windows-preview",
    options: { pages: pagesOfEveryKind(), temp },
    params: { root },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  assert.deepEqual(outcome.result, {
    swept: true,
    answered: "ok",
    written: { name: "ü.pdf", root: true, bytes: [104, 105], modes: [0o700, 0o700, 0o600] },
    closed: "ok",
    removed: true,
    ended: [true, true],
    unlisted:
      "Error invoking remote method 'file:preview': Refusal: refused: file:preview (not allowed)",
  });
  assert.equal(existsSync(root), false, "the quit swept what no window owned");
});

test("a file's window opened again shows the new copy in the same window", async () => {
  const outcome = await runScenario({
    name: "windows-recopy",
    options: { temp: tempDirSync("pardner-test-temp-") },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  // Raised, not made again; its page took the new bytes, so the main process holds none.
  assert.deepEqual(outcome.result, { windows: 1, raises: 1, body: "second", held: null });
});

test("the end of the pairing tells every window's end before the first goes, a thread's among them, in the order they were opened", async () => {
  const outcome = await runScenario({
    name: "windows-pairing-end",
    options: { pages: pagesOfEveryKind() },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  // Each is told twice: before any window goes, and as its own goes.
  const order = ["reply", "thread", "table"];
  assert.deepEqual(outcome.result, { before: [], ended: [...order, ...order] });
});

test("the end of the pairing closes the windows that hold a copy of their own, New issue, Settings and the form too, and a starting link closes none", async () => {
  const outcome = await runScenario({
    name: "windows-unpair",
    options: { pages: pagesOfEveryKind(), temp: tempDirSync("pardner-test-temp-") },
  });
  assert.equal(outcome.exit.code, 0, JSON.stringify(outcome.result));
  const all = ["composer", "file", "form", "issue", "main", "reply", "settings", "table", "thread"];
  const stayed = ["composer", "main"];
  assert.deepEqual(outcome.result, {
    kept: { windows: all, preview: true, unpreviewed: 0 },
    // A failed fault ends Settings alone, and none opens until the pairing is read again.
    faulted: {
      windows: all.filter((kind) => kind !== "settings"),
      draft: { text: "", held: true },
    },
    asked: [0, 0, 1],
    // The panel is closed while its window is still there, and nothing of the held message is left.
    removed: {
      windows: stayed,
      held: null,
      preview: false,
      unpreviewed: [true],
      draft: { text: "", held: false },
    },
    late: { file: 0, table: 0, reply: 0, issue: 0, settings: 0, form: 0, thread: 0 },
    again: { file: 1, table: 1, reply: 1, issue: 1, settings: 1, form: 1, thread: 1 },
    // What was opened again goes with the file that was loading.
    loading: { settled: true, windows: stayed },
  });
});
