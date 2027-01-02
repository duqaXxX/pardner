/**
 * The page of a thread's own window (#115), on the app's own build and the fake host, which refuses what a window of that kind may not
 * send and tells it only what it hears: it draws the thread panel whole, pages its thread and never drops, sends, answers, deletes,
 * opens a file and a path, marks the thread read while the main process says it is seen, reports its tab's title and mark, and closes once its
 * thread or channel is deleted.
 * Synthetic content.
 */

import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import {
  type Binding,
  bindingOf,
  type Channel,
  type Content,
  type DraftState,
  REQUESTS,
  type Reading,
  senderMayCall,
} from "../../../app/host-interface.ts";
import { fromHex, refOfKey } from "../../../app/pages/shared/reading/ids.ts";
import { buildRows, rowId } from "../../../app/pages/shared/rows/thread-rows.ts";
import { markedTitle } from "../../../desktop/main/tab-groups.ts";
import { head } from "../../../src/protocol/items.ts";
import { ALICE_ID, BOT_ID, CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { agentExchange, type Sent } from "../panels/agent-exchange.ts";
import { fileView, hexOf, ofCopy } from "../reading/fixtures.ts";
import { pageEvent } from "../reading/history-rig.ts";
import { count } from "../rows/page.ts";
import { ALICE, BOT, keyOf, type Ref } from "../rows/session.ts";
import { WIDE } from "../table/wide.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import { calls, devices, frames, names, PREFS, tell } from "./shell.ts";
import { driveDrags, TYPE } from "./tab-drive.ts";
import { waitFor } from "./wait.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

/** The Panels channel an arrangement names. */
const PANELS = hexOf(0x50, 32);
const DRAFT: DraftState = {
  text: "",
  files: [],
  generation: 1,
  entries: [],
  window: false,
};
const FIXTURES: Fixtures = {
  prefs: { ...PREFS, read: { floor: 0, marks: {} } },
  setPrefs: undefined,
  sync: undefined,
  page: { is: "asked", page: 1 },
  floor: null,
  draft: DRAFT,
  setDraft: { kept: true, generation: 1 },
  sendDraft: { is: "sent", entry: "e1", generation: 2 },
  settled: undefined,
  send: { is: "queued", name: "ab".repeat(16) },
  deleteMessages: { is: "queued", name: "cd".repeat(16) },
  popMenu: null,
  openWindow: undefined,
  closeWindow: undefined,
  attachThread: undefined,
  showMain: undefined,
  reportTab: undefined,
  joinTab: undefined,
  fetchFile: { is: "file", bytes: new TextEncoder().encode("hello") },
  savePanel: true,
  previewFile: undefined,
  closePreview: undefined,
};

const { install: drags, foreign, fire, start } = driveDrags(() => page);
const HEAD = ".pd-thread-head";
/** A button of the head with a word in place of an icon: the window has none. */
const WORDED = ".pd-thread-buttons > .pd-button-plain";
const ACTIONS = `${HEAD} [aria-label="Thread actions"]`;
const CARD = ".pd-viewer-card";
const LIST = ".pd-thread-rows";
const FOUND = ".pd-found";

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
const read = (selector: string) =>
  page.eval<string>(`document.querySelector(${literal(selector)})?.textContent ?? ""`);
/** What the host window would show as its title: the page's last report of its tab, led by the dot when it is marked. */
const shown = async (): Promise<string | undefined> => {
  const reports = (await calls(page, "reportTab")) as { title: string; mark?: string }[];
  const last = reports.at(-1);
  return last && markedTitle(last.title, last.mark !== undefined);
};
/** Waits until the page's report of its tab is `wanted`, and gives every report it made. */
async function titled(wanted: string): Promise<void> {
  const end = Date.now() + 30_000;
  while ((await shown()) !== wanted) {
    if (Date.now() > end) throw new Error(`the title was ${await shown()}, not ${wanted}`);
    await frames(page);
  }
}
const channelOf = Object.fromEntries(
  Object.entries(REQUESTS).map(([channel, { as }]) => [as, channel as Channel]),
);
/** How many times the page asked `method`. */
const asked = async (method: string) => (await calls(page, method)).length;
/** Waits until the page has asked `method` `times` times. */
async function until(method: string, times: number) {
  const end = Date.now() + 30_000;
  while ((await asked(method)) < times) {
    if (Date.now() > end) throw new Error(`${method} was not asked ${times} times`);
    await frames(page);
  }
}

/** What the window of the case is held to, as the main process computes it from its content. */
let binding: Binding | null = null;

// Whatever a case does, the page asks nothing a thread's window may not, and never drops.
afterEach(async () => {
  const refused = (await page.calls()).filter(
    ({ method, argument }) =>
      !senderMayCall("thread", binding, channelOf[method] as Channel, argument),
  );
  assert.deepEqual(refused, []);
});

const contentOf = (talk: Talk, more: Partial<Extract<Content, { kind: "thread" }>> = {}) =>
  ({ kind: "thread", channel: CHANNEL_ID, thread: keyOf(talk.prompt), ...more }) as const;

const profile: Reading = {
  is: "profile",
  value: { do: "profile", bot: fromHex(BOT_ID), profile: { name: "alpha" } } as never,
};

/** The window loaded on `content`, its host answering with `fixtures`, before the link has said anything. */
async function load(content: Content | null, fixtures: Fixtures = {}) {
  binding = content && bindingOf(content);
  await page.load(
    "index.html",
    { ...FIXTURES, windowContent: content, ...fixtures },
    { kind: "thread", ...(content && { content }) },
  );
  await page.emit("link:light", "connected");
}

/** What the link says to a window that asks: the device list, the names and what it holds. */
async function replay(talk: Talk) {
  await page.emit("link:devices", devices());
  await tell(page, { is: "reset" }, names([[CHANNEL_ID, "one"]]), profile, delivered(talk), {
    is: "loaded",
  });
}

/** The window of `talk`'s thread, drawn. */
async function open(talk: Talk, fixtures: Fixtures = {}, content = contentOf(talk)) {
  await load(content, fixtures);
  // The main process tells at each load, before the link says anything: a window seen reads what it draws.
  await page.emit("window:seen", true);
  await replay(talk);
  await page.until(has(`${HEAD} .pd-thread-title-row`));
  await page.eval("document.fonts.ready.then(() => true)");
}

/** Delivers what `more` adds to the talk. */
async function arrives(talk: Talk, more: () => void) {
  const from = talk.views.length;
  more();
  await tell(page, delivered(talk, from));
  await frames(page);
}

/** The thread's page is answered: `done` when nothing older is left. */
const answer = (talk: Talk, done: boolean) =>
  tell(page, pageEvent({ channel: CHANNEL_ID, thread: keyOf(talk.prompt) }, done));

const references = (talk: Talk) => talk.views.map(({ sender, name }) => ({ device: sender, name }));

/** The deletion of the views `covered`, or of the whole channel. */
const deletion = (covered: { device: Uint8Array; name: Uint8Array }[], scope = "messages") =>
  tell(page, {
    is: "delivered",
    views: [{ do: "deletion", channel: fromHex(CHANNEL_ID), scope, covered }] as never,
  });

test("a bot known only by its pairing label is named in quotes in the window's title and its caption", async () => {
  const talk = new Talk();
  talk.answer("Done at last.");
  talk.line("Run: make test", { task: true, status: "in_progress" });
  await load(contentOf(talk));
  await page.emit("window:seen", true);
  const list = devices();
  const rows = list.rows.map((row) => (row.kind === "bot" ? { ...row, label: "studio" } : row));
  await page.emit("link:devices", { ...list, rows });
  await tell(page, { is: "reset" }, names([[CHANNEL_ID, "one"]]), delivered(talk), {
    is: "loaded",
  });
  await titled("go · #one · “studio”");
  assert.equal(await read(`${HEAD} .pd-thread-caption`), "#one · “studio”");
  // The bot's marks take their initial from the label, not from the quote it is drawn in.
  await page.until(has(`${LIST} .pd-avatar-bot`));
  assert.equal(await read(`${LIST} .pd-avatar-bot`), "S");
  await page.until(has(".pd-activity .pd-avatar-bot"));
  assert.equal(await read(".pd-activity .pd-avatar-bot"), "S");
});

test("it draws the thread panel whole, with its actions and no close button, under a title of session, channel and bot", async () => {
  const talk = new Talk();
  talk.answer("Done at last.");
  await open(talk);
  await titled("go · #one · alpha");
  assert.equal(await count(page, WORDED), 0);
  const buttons = await page.eval<string[]>(
    `[...document.querySelectorAll("${HEAD} button")].map((b) => b.ariaLabel ?? b.textContent)`,
  );
  assert.ok(buttons.includes("Thread actions"), JSON.stringify(buttons));
  // Its menu detaches nothing: this window is where a detached thread goes.
  await page.click(ACTIONS);
  await until("popMenu", 1);
  const [menu] = (await calls(page, "popMenu")) as { items: { id?: string; is: string }[] }[];
  assert.deepEqual(
    menu?.items.map((item) => item.id ?? item.is),
    ["submenu", "attach", "delete"],
  );
  assert.deepEqual(
    buttons.filter((name) => /Close|Search/.test(name)),
    [],
  );
  // Its own window has neither of the main window's panels: no icon for them, and no selector. Git's icon every thread has.
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll("${HEAD} [data-view]")].map((e) => e.dataset.view)`,
    ),
    ["git"],
  );
  assert.equal(await count(page, ".pd-selector"), 0);
  await page.until(`document.querySelector("${LIST}").textContent.includes("Done at last.")`);
  assert.equal(await count(page, ".pd-composer-card"), 1);
  assert.equal(await count(page, ".pd-settings"), 1, "the session's options");
  assert.equal(await count(page, ".pd-sidebar, .pd-frame, .pd-bar"), 0);
  // The panel fills the window, the composer at its foot.
  assert.deepEqual(
    await page.eval(
      `(() => { const c = document.querySelector(".pd-composer").getBoundingClientRect();
        return [Math.round(c.bottom) === innerHeight, Math.round(c.width) === innerWidth,
          document.documentElement.scrollHeight === innerHeight]; })()`,
    ),
    [true, true, true],
  );
  // Escape does not close the window.
  await page.press("Escape");
  await frames(page);
  assert.equal((await asked("closeWindow")) + (await asked("attachThread")), 0);
});

test("`Go to` the channel stands in the head and asks the main window for its thread's conversation", async () => {
  const talk = new Talk();
  talk.answer("Done at last.");
  await open(talk);
  const GO = `${HEAD} .pd-thread-go`;
  assert.equal(await page.text(GO), "Go to #one");
  await page.click(GO);
  await until("showMain", 1);
  assert.deepEqual(await calls(page, "showMain"), [
    { channel: CHANNEL_ID, thread: keyOf(talk.prompt), inChannel: true },
  ]);
});

test("at its least width the head keeps its title and its buttons inside the window, and `Go to` is what is cut", async () => {
  const talk = new Talk();
  talk.put("title", BOT, { title: "Fix the turn-end message" }, { inThread: true });
  talk.answer("Done at last.");
  await open(talk);
  // A channel whose name is longer than the window has room for.
  await tell(page, names([[CHANNEL_ID, "a-channel-with-a-very-long-name-indeed"]]));
  const ROW = `${HEAD} .pd-thread-title-row`;
  await page.until(
    `document.querySelector("${HEAD} .pd-thread-go").textContent.includes("indeed")`,
  );
  const measure = () =>
    page.eval<{ over: number; title: number; goCut: boolean; go: number; others: number[] }>(
      `(() => {
        const row = document.querySelector("${ROW}");
        const room = row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight);
        const go = row.querySelector(".pd-thread-go");
        const buttons = [...row.querySelectorAll("button")];
        return {
          over: Math.max(...buttons.map((b) => b.getBoundingClientRect().right - room)),
          title: row.querySelector(".pd-thread-title").clientWidth,
          goCut: go.scrollWidth > go.clientWidth,
          go: go.getBoundingClientRect().width,
          others: buttons.filter((b) => b !== go).map((b) => b.getBoundingClientRect().width),
        };
      })()`,
    );
  await page.resize(640, 600);
  const whole = await measure();
  // A long title gives way before `Go to` does.
  await page.eval(
    `document.querySelector("${ROW} .pd-thread-title bdi").textContent = "a long title ".repeat(10)`,
  );
  const titled = await measure();
  await page.resize(320, 600);
  const least = await measure();
  assert.equal(whole.goCut, false, "whole where there is room");
  assert.equal(titled.goCut, false, "whole beside a long title");
  assert.ok(least.over <= 0.5, `inside the row: ${JSON.stringify(least)}`);
  assert.equal(least.goCut, true, "cut");
  assert.ok(least.go >= 24, `a button still: ${JSON.stringify(least)}`);
  assert.ok(least.title >= 24, `and a title: ${JSON.stringify(least)}`);
  assert.deepEqual(least.others, whole.others, "the other buttons keep their width");
  // The row at its fullest, with the window's grip and the status a thread set aside writes there: nothing leaves the window.
  await page.emit("window:view", 7);
  await arrives(talk, () =>
    talk.put(
      "state",
      ALICE,
      { state: "verify" },
      {
        thread: talk.prompt,
        re: [ALICE, 0xf0],
        field: { slot: "state", senderKind: "app" },
      },
    ),
  );
  await page.until(has(`${ROW} .pd-thread-grip`));
  await page.until(`document.querySelector("${ROW}").textContent.includes("To verify")`);
  await page.resize(320, 600);
  const fullest = await measure();
  await page.resize(640, 600);
  assert.ok(fullest.over <= 0.5, `inside the row: ${JSON.stringify(fullest)}`);
});

test("where row 1 has no room `Go to` and the status tag take a line under it, and the title is still read (#618)", async () => {
  const talk = new Talk();
  talk.put("title", BOT, { title: "Fix the turn-end message" }, { inThread: true });
  talk.answer("Done at last.");
  talk.put(
    "state",
    ALICE,
    { state: "publish" },
    { thread: talk.prompt, re: [ALICE, 0xf0], field: { slot: "state", senderKind: "app" } },
  );
  await page.resize(640, 600);
  await open(talk);
  await tell(page, names([[CHANNEL_ID, "releases"]]));
  await page.emit("window:view", 7);
  const ROW = `${HEAD} .pd-thread-title-row`;
  await page.until(has(`${ROW} .pd-thread-grip`));
  await page.until(has(`${ROW} .pd-state`));
  const measure = () =>
    page.eval<{
      row: number;
      title: number;
      blank: number;
      under: boolean;
      goCut: boolean;
      inside: boolean;
    }>(
      `(() => {
        const row = document.querySelector("${ROW}");
        const room = row.getBoundingClientRect();
        const icons = [...row.querySelectorAll(".pd-head-group > button")].map((e) => e.getBoundingClientRect());
        const places = [".pd-thread-go", ".pd-state"].map((s) => row.querySelector(s).getBoundingClientRect());
        const go = row.querySelector(".pd-thread-go");
        return {
          row: room.height,
          title: row.querySelector(".pd-thread-title").clientWidth,
          // Between the title and the icons, past the caption's empty box and its two gaps.
          blank: (() => {
            const t = row.querySelector(".pd-thread-title");
            return t.scrollWidth > t.clientWidth ? icons[0].left - t.getBoundingClientRect().right - 16 : 0;
          })(),
          under: places.every((p) => p.top >= icons[0].bottom),
          goCut: go.scrollWidth > go.clientWidth,
          inside: [...icons, ...places].every((b) => b.left >= room.left && b.right <= room.right - 12 + 0.5),
        };
      })()`,
    );
  const wide = await measure();
  assert.deepEqual([wide.row, wide.under], [46, false], "one row where there is room");
  // What names the head stands at the row's middle, the grip and the sign of a working thread with it.
  const middles = () =>
    page.eval<number[]>(
      `(() => {
        const middle = (e) => { const { top, height } = e.getBoundingClientRect(); return top + height / 2; };
        const row = middle(document.querySelector("${ROW}"));
        return [".pd-thread-grip", ".pd-board-spin", ".pd-thread-title", ".pd-thread-caption"].map(
          (s) => Math.abs(middle(document.querySelector("${ROW} .pd-thread-lead > " + s)) - row),
        );
      })()`,
    );
  await arrives(talk, () => talk.line("Run: make test", { task: true, status: "in_progress" }));
  await page.until(has(`${ROW} .pd-thread-lead > .pd-board-spin`));
  const off = await middles();
  assert.ok(
    off.every((by) => by <= 1),
    `off the middle: ${JSON.stringify(off)}`,
  );
  for (const [width, tabbed] of [
    [400, false],
    [320, false],
    [320, true],
  ] as const) {
    await page.emit("window:tabbed", tabbed);
    await page.resize(width, 600);
    await frames(page);
    const narrow = await measure();
    const said = `${width} ${tabbed}: ${JSON.stringify(narrow)}`;
    assert.ok(narrow.title >= 40, said);
    assert.deepEqual([narrow.under, narrow.goCut, narrow.inside], [true, false, true], said);
    // The title has the room the icons leave: no blank stretch beside a title that is cut.
    assert.ok(narrow.blank <= 1, said);
  }
  await page.emit("window:tabbed", false);
  await page.resize(640, 600);
});

test("beside a long channel name a refused status pick stays inside the narrow window: `Go to` alone is cut (#618)", async () => {
  const talk = new Talk();
  talk.put("title", BOT, { title: "Fix it" }, { inThread: true });
  talk.answer("Done at last.");
  talk.put(
    "state",
    ALICE,
    { state: "publish" },
    { thread: talk.prompt, re: [ALICE, 0xf0], field: { slot: "state", senderKind: "app" } },
  );
  await page.resize(640, 600);
  await open(talk);
  await tell(page, names([[CHANNEL_ID, "a-very-long-channel-name-that-fits-no-narrow-column"]]));
  const ROW = `${HEAD} .pd-thread-title-row`;
  await page.set({ send: { is: "refused", why: "not-member" }, popMenu: "done" });
  await page.click(ACTIONS);
  await page.until(has(`${ROW} .pd-state-failed`));
  await page.resize(320, 600);
  await frames(page);
  const least = await page.eval<{ room: number; rights: number[]; cut: boolean[] }>(
    `(() => {
      const row = document.querySelector("${ROW}");
      const parts = [".pd-thread-go", ".pd-state", ".pd-state-failed"].map((s) => row.querySelector(s));
      return {
        room: row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight),
        rights: parts.map((e) => e.getBoundingClientRect().right),
        cut: parts.map((e) => e.scrollWidth > e.clientWidth),
      };
    })()`,
  );
  const said = JSON.stringify(least);
  assert.ok(
    least.rights.every((right) => right <= least.room + 0.5),
    `inside the row: ${said}`,
  );
  assert.deepEqual(least.cut, [true, false, false], said);
  await page.resize(640, 600);
});

test("a title that is cut is no part of the drag area, so that its tooltip shows: one that fits drags the window, as the head's blank space does", async () => {
  const talk = new Talk();
  talk.put("title", BOT, { title: "Fix it" }, { inThread: true });
  talk.put(
    "work-done",
    BOT,
    { duration: "4s", session: "Opus · effort high · ctx 7%" },
    { inThread: true },
  );
  talk.put(
    "state",
    ALICE,
    { state: "publish" },
    { thread: talk.prompt, re: [ALICE, 0xf0], field: { slot: "state", senderKind: "app" } },
  );
  await page.resize(680, 600);
  await open(talk);
  const ROW = `${HEAD} .pd-thread-title-row`;
  const TITLE = `${ROW} .pd-thread-title`;
  const region = (selector: string) => page.style(selector, "-webkit-app-region");
  const noDrag = (selector: string, is: boolean) =>
    page.until(
      `(getComputedStyle(document.querySelector(${literal(selector)})).webkitAppRegion === "no-drag") === ${is}`,
    );
  await noDrag(TITLE, false);
  assert.equal(await region(ROW), "drag");
  // The tag, `Go to`, the icons and the lists over the head have their own tooltips and presses.
  for (const own of [".pd-state", ".pd-thread-go", ".pd-head-group button", ".pd-session-details"])
    assert.equal(await region(`${HEAD} ${own}`), "no-drag", own);
  // What holds them is the strip's: its blank space drags.
  for (const holder of [".pd-thread-lead", ".pd-thread-places", ".pd-thread-buttons"])
    assert.notEqual(await region(`${ROW} ${holder}`), "no-drag", holder);
  // A title that comes to be cut, by its own words or by the window.
  await arrives(talk, () =>
    talk.put("title", BOT, { title: "a long title ".repeat(20) }, { inThread: true }),
  );
  await noDrag(TITLE, true);
  await arrives(talk, () =>
    talk.put("title", BOT, { title: "Fix the turn-end message" }, { inThread: true }),
  );
  await noDrag(TITLE, false);
  await page.resize(320, 600);
  await page.eval(
    `document.querySelector(${literal(`${TITLE} bdi`)}).textContent = "a title ".repeat(6)`,
  );
  await noDrag(TITLE, true);
  await page.resize(680, 600);
  await noDrag(TITLE, false);
  // A pixel short is a width's rounding and no cut; two are one.
  const short = (by: number) =>
    page.eval(
      `(() => { const title = document.querySelector(${literal(TITLE)});
        title.style.maxWidth = title.scrollWidth - ${by} + "px"; })()`,
    );
  await short(2);
  await noDrag(TITLE, true);
  await short(1);
  await noDrag(TITLE, false);
});

test("its head's title row is the strip of the traffic lights, which move the window, with the channel and bot as a caption", async () => {
  const talk = new Talk();
  talk.put("title", BOT, { title: "Fix the turn-end message" }, { inThread: true });
  talk.answer("Done at last.");
  await open(talk);
  const ROW = `${HEAD} .pd-thread-title-row`;
  const CAPTION = `${ROW} .pd-thread-caption`;
  await page.resize(640, 600);
  assert.equal(await page.style(ROW, "height"), "46px", "as high as the host's strip");
  assert.equal(await page.style(ROW, "padding-left"), "80px", "the lights' room");
  assert.equal(await page.style(ROW, "-webkit-app-region"), "drag");
  assert.notEqual(await page.style(`${ROW} .pd-thread-title`, "-webkit-app-region"), "no-drag");
  for (const button of await page.eval<string[]>(
    `[...document.querySelectorAll(${literal(`${ROW} button`)})].map((b, at) => (b.dataset.at = at, "[data-at='" + at + "']"))`,
  ))
    assert.equal(await page.style(`${ROW} ${button}`, "-webkit-app-region"), "no-drag", button);
  assert.equal(await page.text(CAPTION), "#one · alpha");
  const widths = `(() => { const box = (s) => document.querySelector(${literal(ROW)} + " " + s);
    const c = box(".pd-thread-caption"), t = box(".pd-thread-title"), r = document.querySelector(${literal(ROW)});
    return { caption: c.clientWidth, captionCut: c.scrollWidth > c.clientWidth,
      title: t.clientWidth, titleCut: t.scrollWidth > t.clientWidth,
      slack: box(".pd-thread-places").getBoundingClientRect().left - c.getBoundingClientRect().right - parseFloat(getComputedStyle(r).columnGap) }; })()`;
  type Widths = {
    caption: number;
    captionCut: boolean;
    title: number;
    titleCut: boolean;
    slack: number;
  };
  const wide = await page.eval<Widths>(widths);
  assert.deepEqual(
    [wide.captionCut, wide.titleCut],
    [false, false],
    "both whole where there is room",
  );
  // Short of room for the caption by half, the caption is cut and the title is whole.
  const room = 640 - wide.slack - wide.caption / 2;
  await page.resize(Math.round(room), 600);
  const short = await page.eval<Widths>(widths);
  assert.equal(short.captionCut, true, "the caption is cut first");
  assert.equal(short.titleCut, false, "the title is whole");
  // At the least width of a long title, nothing is left of the caption before the title is cut.
  await page.resize(320, 600);
  await page.eval(
    `document.querySelector(${literal(`${ROW} .pd-thread-title bdi`)}).textContent = "a long title ".repeat(10)`,
  );
  const least = await page.eval<Widths>(widths);
  assert.deepEqual([least.caption, least.titleCut], [0, true]);
  await page.resize(640, 600);
});

test("with two or more tabs the strip holds the traffic lights and the move: the head's row gives up its room and its drag, and has them back with one", async () => {
  const talk = new Talk();
  talk.answer("Done at last.");
  await open(talk);
  const ROW = `${HEAD} .pd-thread-title-row`;
  assert.equal(await page.style(ROW, "padding-left"), "80px", "one tab: the lights' room");
  await page.emit("window:tabbed", true);
  await page.until(has(".pd-thread-window[data-tabbed]"));
  assert.equal(await page.style(ROW, "height"), "32px", "the row under the strip is the one of 32");
  assert.equal(await page.style(ROW, "padding-left"), "20px", "the room of the lights is given up");
  assert.notEqual(
    await page.style(ROW, "-webkit-app-region"),
    "drag",
    "the strip moves the window",
  );
  await page.emit("window:tabbed", false);
  await page.until(gone(".pd-thread-window[data-tabbed]"));
  assert.equal(await page.style(ROW, "padding-left"), "80px");
  assert.equal(await page.style(ROW, "-webkit-app-region"), "drag");
});

test("a window whose thread is not held has no strip of its own under the host's strip", async () => {
  const talk = new Talk();
  const STRIP = ".pd-thread-window > .pd-thread-drag";
  await load(contentOf(talk));
  await page.until(has(STRIP));
  await page.emit("window:tabbed", true);
  await page.until(
    `getComputedStyle(document.querySelector(${literal(STRIP)})).display === "none"`,
  );
  await page.emit("window:tabbed", false);
  await page.until(
    `getComputedStyle(document.querySelector(${literal(STRIP)})).display !== "none"`,
  );
});

test("a window of several tabs takes the drop of a tab on its head's row and asks to join, and a drag that is no tab, or falls elsewhere, is left alone", async () => {
  const talk = new Talk();
  talk.answer("Done at last.");
  await open(talk);
  await page.until(has(LIST));
  await drags();
  await page.emit("window:tabbed", true);
  await page.until(has(".pd-thread-window[data-tabbed]"));
  const ROW = `${HEAD} .pd-thread-title-row`;
  const WINDOW = ".pd-thread-window";
  await foreign(TYPE, "41");
  assert.deepEqual(await fire("dragover", ROW), { prevented: true, effect: "move" });
  await page.until(has(`${WINDOW}[data-drop]`));
  const line = await page.style(ROW, "box-shadow");
  assert.match(line, /0px -2px 0px 0px inset/, "a 2 point line under the row");
  assert.equal(
    (await fire("drop", `${ROW} .pd-thread-caption`)).prevented,
    true,
    "a drop on its caption is a drop on the row",
  );
  assert.deepEqual(await calls(page, "joinTab"), [{ id: 41 }]);
  await page.until(gone(`${WINDOW}[data-drop]`));
  // Over the list, the card or the composer: not taken, and no line.
  await foreign(TYPE, "42");
  assert.equal((await fire("dragover", LIST)).prevented, false);
  assert.equal((await fire("drop", LIST)).prevented, false);
  await frames(page);
  assert.equal(
    await page.eval(`document.querySelector(${literal(WINDOW)}).hasAttribute("data-drop")`),
    false,
  );
  // Over the row, a drag that carries no tab, or a payload that is no id.
  await foreign("text/plain", "43");
  assert.equal((await fire("dragover", ROW)).prevented, false);
  assert.equal((await fire("drop", ROW)).prevented, false);
  for (const payload of ["", "x", "0", "-1", "2.5"]) {
    await foreign(TYPE, payload);
    await fire("drop", ROW);
  }
  assert.deepEqual(await calls(page, "joinTab"), [{ id: 41 }]);
  // The line goes when the drag leaves the page.
  await foreign(TYPE, "44");
  await fire("dragover", ROW);
  await page.until(has(`${WINDOW}[data-drop]`));
  await fire("dragleave", ROW);
  await page.until(gone(`${WINDOW}[data-drop]`));
  // The page starts no drag of a tab: it asks for none.
  assert.equal(await page.eval(`document.querySelector('[draggable="true"]') === null`), true);
});

const GRIP = `${HEAD} .pd-thread-grip`;
/** The type that names the page a tab is dragged from (`shared/tab-drag.ts`), written out so that a test cannot agree with a wrong one. */
const FROM = (id: number) => `application/x-pardner-from-${id}`;

test("a window of one thread takes the drop of a tab anywhere on it, with a ring and not the head's line, also with the viewer's card over it", async () => {
  const talk = new Talk();
  talk.answer("Done at last.");
  await open(talk);
  await page.until(has(LIST));
  await drags();
  const WINDOW = ".pd-thread-window";
  const wrapper = `document.querySelector(${literal(WINDOW)}).parentElement`;
  assert.equal(
    await page.eval(`getComputedStyle(${wrapper}).display`),
    "contents",
    "the handlers' element has no box of its own",
  );
  await foreign(TYPE, "41");
  assert.deepEqual(await fire("dragover", LIST), { prevented: true, effect: "move" });
  await page.until(has(`${WINDOW}[data-drop]`));
  const ring = (property: string) =>
    page.eval<string>(
      `getComputedStyle(document.querySelector(${literal(WINDOW)}), "::after").${property}`,
    );
  assert.match(await ring("boxShadow"), /0px 0px 0px 2px inset/, "a ring of 2 points");
  assert.equal(await ring("pointerEvents"), "none", "it takes no event from what is under it");
  assert.equal(await ring("position"), "fixed");
  assert.equal(
    await page.style(`${HEAD} .pd-thread-title-row`, "box-shadow"),
    "none",
    "the head has no line of its own: that is a window of several tabs'",
  );
  assert.equal((await fire("drop", LIST)).prevented, true);
  assert.deepEqual(await calls(page, "joinTab"), [{ id: 41 }]);
  await page.until(gone(`${WINDOW}[data-drop]`));
  // A release in the update that crosses to another element has had a `dragenter` and no `dragover`: it is cancelled too.
  await foreign(TYPE, "42");
  assert.deepEqual(await fire("dragenter", LIST), { prevented: true, effect: "move" });
  // A drag of another type is left alone.
  await foreign("text/plain", "43");
  assert.equal((await fire("dragover", LIST)).prevented, false);
  assert.equal((await fire("drop", LIST)).prevented, false);
  assert.equal((await fire("dragenter", LIST)).prevented, false);
  assert.deepEqual(await calls(page, "joinTab"), [{ id: 41 }]);
});

test("a window of one thread takes a tab dropped on the viewer's card, which makes the window inert: the card is inside the element that holds the handlers", async () => {
  const talk = new Talk();
  talk.put(
    "text",
    ALICE,
    { markdown: "see" },
    { inThread: true, files: [fileView(0x24, "mine.pdf", "application/pdf")] },
  );
  await open(talk);
  await opensCard(`${LIST} button.pd-file-card`);
  await drags();
  await foreign(TYPE, "42");
  assert.deepEqual(await fire("dragover", ".pd-viewer"), { prevented: true, effect: "move" });
  assert.equal((await fire("drop", ".pd-viewer")).prevented, true);
  assert.deepEqual(await calls(page, "joinTab"), [{ id: 42 }]);
});

test("the grip is drawn once the page knows its id, only in a window of one thread, and drags the thread as a tab", async () => {
  const talk = new Talk();
  talk.answer("Done at last.");
  await open(talk);
  await arrives(talk, () => {
    talk.put("title", BOT, { title: "A session" }, { inThread: true });
  });
  await page.until(has(`${HEAD} .pd-thread-title`));
  await page.until(has(LIST));
  await drags();
  assert.equal(
    await page.eval(`document.querySelector('[draggable="true"]') === null`),
    true,
    "no id, no grip",
  );
  await page.emit("window:view", 7);
  await page.until(has(GRIP));
  assert.equal(await page.style(GRIP, "-webkit-app-region"), "no-drag");
  assert.equal(await page.style(GRIP, "cursor"), "grab");
  assert.equal(
    await page.eval(`document.querySelector(${literal(GRIP)}).getAttribute("draggable")`),
    "true",
  );
  assert.equal(
    await page.eval(`document.querySelector(${literal(GRIP)}).getAttribute("role")`),
    "img",
  );
  assert.match(
    await page.eval<string>(`document.querySelector(${literal(GRIP)}).getAttribute("aria-label")`),
    /join it as a tab/,
  );
  assert.equal(
    await page.eval(
      `document.querySelector(${literal(GRIP)}).compareDocumentPosition(document.querySelector(".pd-thread-title")) & Node.DOCUMENT_POSITION_FOLLOWING`,
    ),
    4, // `Node.DOCUMENT_POSITION_FOLLOWING`
    "before the title",
  );
  // The drag: the tab's type with the page's own id, the type that names its source, the move, and the title as its picture.
  const began = await start(GRIP);
  assert.equal(began.data, "7");
  assert.equal(began.effect, "move");
  assert.deepEqual([...began.types].sort(), [TYPE, FROM(7)].sort());
  assert.match(began.image ?? "", /pd-thread-title/);
  // Over its own window the drag lights nothing: the page sees its own id among the types.
  assert.deepEqual(await fire("dragover", LIST), { prevented: false, effect: "none" });
  assert.deepEqual(await fire("drop", LIST), { prevented: false, effect: "none" });
  assert.equal(
    await page.eval(`document.querySelector(".pd-thread-window").hasAttribute("data-drop")`),
    false,
  );
  // Its end asks for nothing: the join is the receiver's, and a window of one thread is not torn.
  await fire("dragend", GRIP, { effect: "none", sx: 900, sy: 700 });
  const asks = (await page.calls()).filter(({ method }) =>
    ["joinTab", "tearTab", "reorderTab", "selectTab", "closeTab"].includes(method),
  );
  assert.deepEqual(asks, []);
  // A tabbed window has no grip: its tab is the handle. Tabbed and one thread again with no `dragend` between, nothing is left refusing drops.
  await page.emit("window:tabbed", true);
  await page.until(has(".pd-thread-window[data-tabbed]"));
  assert.equal(await page.style(GRIP, "display"), "none");
  await page.emit("window:tabbed", false);
  await page.until(gone(".pd-thread-window[data-tabbed]"));
  assert.notEqual(await page.style(GRIP, "display"), "none");
  await foreign(TYPE, "41");
  assert.deepEqual(await fire("dragover", LIST), { prevented: true, effect: "move" });
  assert.equal((await fire("drop", LIST)).prevented, true);
  assert.deepEqual(await calls(page, "joinTab"), [{ id: 41 }]);
});

/** A request of the thread, which is open until it is answered. */
const request = (talk: Talk) =>
  talk.put(
    "request",
    BOT,
    {
      at: 0,
      request: {
        type: "permission",
        toolName: "Bash",
        input: { command: "ls" },
        subject: { key: "command", is: "command", quiet: [] },
        title: null,
        description: null,
        plan: null,
      },
      title: "Allow Bash?",
    },
    { re: talk.turnOf(talk.prompt), inThread: true },
  );
const MARK = `${HEAD} .pd-dot`;

test("a request waiting for the owner leads the window's title with a dot and shows one beside the head's title", async () => {
  const talk = new Talk();
  request(talk);
  await open(talk);
  await titled("● go · #one · alpha");
  assert.equal(await count(page, MARK), 1);
  assert.equal(
    await page.style(MARK, "-webkit-app-region"),
    "drag",
    "it moves the window with the row",
  );
  // Seen or not, the request still waits.
  await page.emit("window:seen", false);
  await frames(page);
  assert.equal(await shown(), "● go · #one · alpha");
  await page.emit("window:seen", true);
  await frames(page);
  assert.equal(await shown(), "● go · #one · alpha");
  // A request that waits is the one sign: no arc on the head, and no work told of the tab.
  assert.equal(await count(page, `${HEAD} .pd-board-spin`), 0);
  assert.deepEqual(await reported(), { title: "go · #one · alpha", mark: "waiting" });
});

/** The page's last report of its tab, whole. */
const reported = async () => (await calls(page, "reportTab")).at(-1);
/** Waits until the last report is `wanted`. */
async function reports(wanted: object): Promise<void> {
  const end = Date.now() + 30_000;
  while (!isDeepStrictEqual(await reported(), wanted)) {
    if (Date.now() > end) assert.deepEqual(await reported(), wanted);
    await frames(page);
  }
}
const TAB = { title: "go · #one · alpha" };
const ROW_ARC = `${HEAD} .pd-thread-lead > .pd-board-spin`;

test("its tab is told the thread's work and status, and its head shows the board's arc while it works", async () => {
  // A prompt the bot has started and not answered.
  const talk = new Talk();
  await open(talk);
  await reports({ ...TAB, work: "running" });
  assert.equal(await count(page, `${ROW_ARC}:not([data-still])`), 1);
  // The bot goes offline: the arc stands, on the head and in what the tab is told.
  await page.emit("link:present", []);
  await reports({ ...TAB, work: "still" });
  assert.equal(await count(page, `${ROW_ARC}[data-still]`), 1);
  await page.emit("link:present", [BOT_ID]);
  await reports({ ...TAB, work: "running" });
  await arrives(talk, () =>
    talk.put(
      "state",
      ALICE,
      { state: "verify" },
      { inThread: true, re: [ALICE, 0xf0], field: { slot: "state", senderKind: "app" } },
    ),
  );
  await reports({ ...TAB, work: "running", status: "verify" });
  // The head's tag says the status: it draws no icon of it.
  assert.equal(await count(page, `${HEAD} .pd-state-glyph`), 0);
  await arrives(talk, () => talk.answer("Done at last."));
  await reports({ ...TAB, status: "verify" });
  assert.equal(await count(page, ROW_ARC), 0);
  assert.equal(await count(page, MARK), 0);
});

test("a thread set Done while the link is down has no mark on its tab or head", async () => {
  const talk = new Talk();
  talk.answer("Done at last.");
  await load(contentOf(talk));
  await replay(talk);
  await reports({ ...TAB, mark: "unread" });
  await page.emit("link:channels", {
    outboxes: {
      [CHANNEL_ID]: [
        {
          name: "ab".repeat(16),
          ...head("state"),
          thread: refOfKey(keyOf(talk.prompt)),
          re: { device: hexOf(ALICE, 32), name: hexOf(0xf0, 16) },
          content: JSON.stringify({ state: "done" }).padEnd(32),
          state: "waiting",
          files: [],
        },
      ],
    },
    unreadable: [],
    undelivered: {},
  });
  await reports({ ...TAB, status: "done" });
  assert.equal(await count(page, MARK), 0);
});

test("an unread reply marks the title while the page is not seen, and the dot goes when it is seen", async () => {
  const talk = new Talk();
  talk.answer("Done at last.");
  await load(contentOf(talk));
  await replay(talk);
  await titled("● go · #one · alpha");
  assert.equal(await count(page, MARK), 1);
  await page.emit("window:seen", true);
  await titled("go · #one · alpha");
  assert.equal(await count(page, MARK), 0);
  // The reply is read now: not seen again, the window needs nothing.
  await page.emit("window:seen", false);
  await frames(page);
  assert.equal(await shown(), "go · #one · alpha");
});

test("a reply that arrives in an open window marks nothing", async () => {
  const talk = new Talk();
  talk.answer("Done at last.");
  await open(talk);
  await titled("go · #one · alpha");
  // Every report the page makes, not the one it has after the reply is read: the mark would show for the moment between the two.
  const before = (await calls(page, "reportTab")).length;
  await arrives(talk, () => talk.part(90, "Later."));
  await page.until(`document.querySelector("${LIST}").textContent.includes("Later.")`);
  await frames(page);
  assert.equal(await shown(), "go · #one · alpha");
  const reports = (await calls(page, "reportTab")) as { mark?: string }[];
  assert.deepEqual(
    reports.slice(before).filter(({ mark }) => mark !== undefined),
    [],
    "no report was marked",
  );
  assert.equal(await count(page, MARK), 0);
});

test("its title cuts a long session title at 80 characters, between two of them", async () => {
  const talk = new Talk();
  const called = async (title: string, cut: string) => {
    await arrives(talk, () => {
      talk.put("title", BOT, { title: title }, { inThread: true });
    });
    await titled(`${cut} · #one · alpha`);
  };
  await open(talk);
  const whole = "w".repeat(80);
  await called(whole, whole);
  // The 79th character is two UTF-16 units, which a cut by units would halve.
  const head = `${"a".repeat(78)}\u{1F600}`;
  await called(`${head}bb`, `${head}…`);
});

test("its title writes a direction control of the channel's or the bot's name as a number, as the card does", async () => {
  const talk = new Talk();
  await open(talk);
  await tell(page, names([[CHANNEL_ID, "one\u202E"]]), {
    is: "profile",
    value: { do: "profile", bot: fromHex(BOT_ID), profile: { name: "al\u202Epha" } } as never,
  });
  const end = Date.now() + 30_000;
  while (!(await shown())?.includes("al") || (await shown())?.includes("\u202E")) {
    if (Date.now() > end) throw new Error(`the title was ${await shown()}`);
    await frames(page);
  }
  assert.match(
    (await shown()) ?? "",
    /^go · #one[^\u202E]*202E[^\u202E]* · al[^\u202E]*202E[^\u202E]*pha$/i,
  );
});

test("the menu's `Attach` asks the main process to attach, and does not close the window itself", async () => {
  await open(new Talk(), { popMenu: "attach" });
  await page.click(ACTIONS);
  await until("attachThread", 1);
  await frames(page);
  assert.equal(await asked("closeWindow"), 0);
});

test("asked from the keyboard, the menu opens under its button and not at the pointer", async () => {
  await open(new Talk());
  await page.click(ACTIONS);
  await until("popMenu", 1);
  // A click the script makes has no `detail`, as Return or Space on a focused button.
  await page.eval(`document.querySelector(${literal(ACTIONS)}).click()`);
  await until("popMenu", 2);
  const [pointed, keyed] = (await calls(page, "popMenu")) as { at?: object }[];
  assert.equal(pointed?.at, undefined);
  assert.deepEqual(
    keyed?.at,
    await page.eval(
      `(() => { const box = document.querySelector(${literal(ACTIONS)}).getBoundingClientRect();
        return { x: Math.round(box.left), y: Math.round(box.bottom) }; })()`,
    ),
  );
});

test("a thread the person cannot delete still has its menu, with `Status` and `Attach`", async () => {
  await open(new Talk());
  await page.emit("link:devices", { ...devices(), rows: [] });
  await frames(page);
  await page.click(ACTIONS);
  await until("popMenu", 1);
  const [menu] = (await calls(page, "popMenu")) as { items: { id?: string; is: string }[] }[];
  assert.deepEqual(
    menu?.items.map((item) => item.id ?? item.is),
    ["submenu", "attach"],
  );
});

test("it pages its own thread, without waiting to hold it, once and again after a reconnection", async () => {
  const talk = new Talk();
  const root = { device: ALICE_ID, name: hexOf(talk.prompt[1], 16) };
  await load(contentOf(talk));
  // The link has said nothing of the thread yet.
  await tell(page, { is: "loaded" });
  await until("page", 1);
  assert.deepEqual(await calls(page, "page"), [{ channel: CHANNEL_ID, root }]);
  assert.equal(await count(page, HEAD), 0, "a thread not held draws nothing");
  await tell(page, delivered(talk));
  await answer(talk, true);
  await frames(page);
  // A thread's one page brings the whole of it, and its column has no top row to ask for another.
  assert.equal(await asked("page"), 1);
  // A link that starts over, or reconnects: the thread is asked again.
  const before = await asked("page");
  await replay(talk);
  await until("page", before + 1);
  assert.deepEqual((await calls(page, "page")).at(-1), { channel: CHANNEL_ID, root });
  assert.equal(await asked("drop"), 0);
  assert.equal(await asked("closeWindow"), 0);
});

// In the window: the view in its own window's thread, which has no card to open and tells the main process what it has read.
test("its Git view asks to open an item's page, has a commit as text, and keeps a reply unread while it shows", async () => {
  const talk = new Talk();
  talk.answer("Done.");
  const git = {
    commits: 1,
    items: 1,
    issues: 1,
    repositories: [
      {
        name: "example/shop",
        panel: true,
        items: [
          {
            kind: "issue",
            number: 31,
            did: ["opened"],
            state: "open",
            title: "Payments fail",
            url: "https://github.com/example/shop/issues/31",
          },
        ],
        commits: [{ sha: "b81f0c2".padEnd(40, "0"), time: 0 }],
      },
    ],
  };
  talk.put(
    "work",
    BOT,
    { git },
    {
      inThread: true,
      re: [BOT, 0xf0],
      field: { slot: "work", senderKind: "bot" },
    },
  );
  await open(talk, { openLink: undefined });
  const ICON = `${HEAD} [data-view="git"]`;
  await page.click(ICON);
  await page.until(has(".pd-git"));
  assert.equal(await count(page, ".pd-git button.pd-git-row"), 1, "the commit is text");
  await page.click(".pd-git button.pd-git-row");
  await page.until(has("dialog[open]"));
  assert.equal(
    await read("dialog[open] .pd-link-question-address"),
    "https://github.com/example/shop/issues/31",
  );
  await page.press("Escape");
  await page.until(gone("dialog[open]"));
  assert.equal(await count(page, ".pd-git"), 1);

  const marked = async () => (await calls(page, "setPrefs")).length;
  const before = await marked();
  await arrives(talk, () => {
    const more = talk.put("prompt", ALICE, { text: "and?" }, { inThread: true, to: BOT });
    talk.put("closing", BOT, { texts: ["Done too."] }, { re: talk.turnOf(more), inThread: true });
  });
  for (let n = 0; n < 5; n++) await frames(page);
  assert.equal(await marked(), before, "nothing is marked as read");
  await page.press("Escape");
  await page.until(gone(".pd-git"));
  await waitFor("the mark", async () => (await marked()) > before);
});

test("its composer sends to the thread", async () => {
  const talk = new Talk();
  talk.answer();
  await open(talk);
  const place = { channel: CHANNEL_ID, thread: keyOf(talk.prompt) };
  await until("draft", 1);
  assert.deepEqual((await calls(page, "draft"))[0], { place });
  await page.click(".pd-composer-card .pd-field");
  await page.type("again");
  await page.press("Enter");
  await until("sendDraft", 1);
  const [sent] = (await calls(page, "sendDraft")) as {
    place: unknown;
    message: { text: string };
  }[];
  assert.deepEqual([sent?.place, sent?.message.text], [place, "again"]);
});

// A window: the handler of `pagehide` is the drawn page's own, which no controller test runs.
test("a window that closes while a word's answer waits deletes the request and keeps the last text typed", async () => {
  const talk = new Talk();
  talk.answer();
  await open(talk, { aloneIn: true, send: { is: "queued", name: hexOf(0x40, 16) } });
  await tell(
    page,
    {
      is: "arrangement",
      value: { sections: [], panels: PANELS, current: true, behind: false },
    },
    {
      is: "profile",
      value: {
        do: "profile",
        bot: fromHex(BOT_ID),
        profile: { name: "alpha", panels: ["files"] },
      } as never,
    },
  );
  await page.click(".pd-composer-card .pd-field");
  await page.type("/status");
  await page.press("Enter");
  await until("send", 1);
  // The relay holds the request and the bot has not answered.
  const [{ message }] = (await calls(page, "send")) as [{ message: Sent }];
  const [echo] = agentExchange(message, { name: 0x40, position: 1000, markdown: "", file: false });
  await tell(page, { is: "delivered", views: [echo] as never });
  await frames(page);
  assert.equal(await asked("deleteMessages"), 0, "the request waits");
  await page.click(".pd-composer-card .pd-field");
  // Typed and left in one task, as the field takes a key: no frame comes between them.
  await page.eval(`{
    document.querySelector(".pd-composer-card .pd-field").dispatchEvent(
      new InputEvent("beforeinput", { inputType: "insertText", data: "next", bubbles: true, cancelable: true }));
    dispatchEvent(new PageTransitionEvent("pagehide"));
  }`);
  await until("deleteMessages", 1);
  await waitFor(
    "the draft set",
    async () => ((await calls(page, "setDraft")) as { text: string }[]).at(-1)?.text === "next",
    5000,
  );
});

// MARK: the composer's tools (#662)

test("its composer shows every tool at rest, and keeps them when the focus goes to the thread", async () => {
  const talk = new Talk();
  talk.answer();
  await open(talk);
  const shown = () =>
    page.eval<boolean[]>(
      `[...document.querySelectorAll(".pd-composer-card .pd-composer-tools button")].filter((b) => !b.closest("[popover]")).map((b) => b.checkVisibility())`,
    );
  // `+`, formatting, mention, commands, the session settings and Send (#618, decision 13).
  assert.deepEqual(await shown(), Array(6).fill(true), "never focused");
  await page.click(".pd-composer-card .pd-field");
  await page.eval("document.activeElement.blur()");
  await frames(page);
  assert.deepEqual(await shown(), Array(6).fill(true), "the focus left the composer");
});

test("the activity row's Stop stops the thread's session", async () => {
  const talk = new Talk();
  await open(talk);
  const stop = ".pd-activity-stop:not(:disabled)";
  await page.until(has(stop));
  await page.click(stop);
  await until("send", 1);
  const [sent] = (await calls(page, "send")) as { message: Record<string, unknown> }[];
  assert.deepEqual(
    [sent?.message.do, sent?.message.channel, sent?.message.thread],
    ["stop", CHANNEL_ID, { device: ALICE_ID, name: hexOf(talk.prompt[1], 16) }],
  );
});

test("a request of the thread is answered by its card", async () => {
  const talk = new Talk();
  talk.put(
    "request",
    BOT,
    {
      at: 0,
      request: {
        type: "permission",
        toolName: "Bash",
        input: { command: "ls" },
        subject: { key: "command", is: "command", quiet: [] },
        title: null,
        description: null,
        plan: null,
      },
      title: "Allow Bash?",
    },
    { re: talk.turnOf(talk.prompt), inThread: true },
  );
  await open(talk);
  await page.until(has(".pd-card-actions .pd-button-prominent"));
  await page.click(".pd-card-actions .pd-button-prominent");
  await until("send", 1);
  const [sent] = (await calls(page, "send")) as { message: { answer: unknown } }[];
  assert.deepEqual(sent?.message.answer, { type: "permission", allow: true });
});

test("its menu deletes the thread after the question, and the window closes once the thread is gone", async () => {
  const talk = new Talk();
  talk.answer();
  await open(talk, { popMenu: "delete" });
  await answer(talk, true);
  await page.click(`${HEAD} [aria-label="Thread actions"]`);
  await page.until(has("dialog .pd-button-prominent"));
  await page.click("dialog .pd-button-prominent");
  await until("deleteMessages", 1);
  assert.equal(await asked("closeWindow"), 0, "asked is not deleted");
  await deletion(references(talk));
  await until("closeWindow", 1);
  await frames(page);
  assert.equal(await asked("closeWindow"), 1);
  assert.equal(await asked("attachThread"), 0);
});

test("a deleted reply, a reset and a thread that does not come back close nothing", async () => {
  const talk = new Talk();
  talk.answer();
  await open(talk);
  await deletion(references(talk).slice(-1));
  await frames(page);
  assert.equal(await asked("closeWindow"), 0, "one reply");
  // A link that starts over empties the reading, and deleted while it was down is not told apart from not yet read.
  await tell(page, { is: "reset" });
  await page.until(gone(HEAD));
  await tell(page, { is: "loaded" });
  await frames(page);
  assert.equal(await asked("closeWindow"), 0);
});

test("a thread held again after a reset and then deleted closes the window, once", async () => {
  const talk = new Talk();
  talk.answer();
  await open(talk);
  await replay(talk);
  await page.until(has(HEAD));
  await deletion(references(talk));
  await until("closeWindow", 1);
  await deletion(references(talk), "channel");
  await frames(page);
  assert.equal(await asked("closeWindow"), 1);
});

test("a deleted channel closes the window, also one deleted before the thread was read", async () => {
  const talk = new Talk();
  await open(talk);
  await deletion([], "channel");
  await until("closeWindow", 1);
  await load(contentOf(talk));
  await deletion([], "channel");
  await until("closeWindow", 1);
});

test("a window whose thread is not held has a strip that moves it, and none once the panel is drawn", async () => {
  const talk = new Talk();
  const STRIP = ".pd-thread-window > .pd-thread-drag";
  await load(contentOf(talk));
  await page.until(has(STRIP));
  assert.equal(await page.style(STRIP, "height"), "46px");
  assert.equal(await page.style(STRIP, "-webkit-app-region"), "drag");
  assert.equal(await page.text(STRIP), "", "no text");
  assert.equal(await page.style(STRIP, "user-select"), "none", "nothing to select");
  await replay(talk);
  await page.until(has(`${HEAD} .pd-thread-title-row`));
  await page.until(gone(STRIP));
});

test("a window with nothing to draw closes", async () => {
  await load(null);
  await until("closeWindow", 1);
});

test("the thread is marked read while the page is seen, and then again", async () => {
  const talk = new Talk();
  talk.answer();
  const place = `${CHANNEL_ID}/${keyOf(talk.prompt)}`;
  const marked = async () =>
    (await calls(page, "setPrefs")).map(
      (c) => (c as { read: { marks: Record<string, number> } }).read.marks[place],
    );
  await open(talk);
  await until("setPrefs", 1);
  const [first] = await marked();
  assert.ok(first);
  await page.emit("window:seen", false);
  await arrives(talk, () => talk.part(90, "Later."));
  await page.until(`document.querySelector("${LIST}").textContent.includes("Later.")`);
  await frames(page);
  assert.deepEqual(await marked(), [first], "a page that is not seen reads nothing");
  await page.emit("window:seen", true);
  await until("setPrefs", 2);
  assert.ok(((await marked()).at(-1) as number) > first);
});

test("a page is not seen until the main process says so, and reads nothing before", async () => {
  const talk = new Talk();
  talk.answer();
  await load(contentOf(talk));
  await replay(talk);
  await page.until(has(HEAD));
  await frames(page);
  assert.equal(await asked("setPrefs"), 0);
});

/** The thread whole and held, then a click that draws the viewer's card over it. */
async function opensCard(selector: string) {
  await page.until(has(selector));
  await frames(page);
  await page.click(selector);
  await page.until(has(CARD));
  assert.equal(await count(page, ".pd-viewer-thread"), 0, "no thread beside the file");
  // This window has no title bar either: with one tab the card leaves the head's row of 46, the strip of the traffic lights.
  assert.equal(
    await page.eval(`document.querySelector("${CARD}").getBoundingClientRect().top`),
    46,
  );
  assert.equal(await page.eval(`document.querySelector(".pd-thread-window").inert`), true);
}

test("a file and a call's path open in the viewer's card over the window, the path asked in the thread", async () => {
  const talk = new Talk();
  talk.put(
    "text",
    ALICE,
    { markdown: "see" },
    { inThread: true, files: [fileView(0x24, "mine.pdf", "application/pdf")] },
  );
  talk.line("Edit: /work/a.ts", { path: "/work/a.ts", details: "2 lines" });
  await open(talk);
  await opensCard(`${LIST} button.pd-file-card`);
  assert.match(await read(".pd-viewer-line"), /in #one · mine\.pdf · PDF document$/);
  // The card's own window, with what the card holds.
  const openInWindow = `${CARD} .pd-viewer-actions .pd-button-plain:not(:disabled)`;
  await page.until(has(openInWindow));
  await page.click(openInWindow);
  await until("openWindow", 1);
  assert.equal(
    ((await calls(page, "openWindow"))[0] as { content: { kind: string } }).content.kind,
    "file",
  );
  await page.press("Escape");
  await page.until(gone(CARD));
  assert.equal(await page.eval(`document.querySelector(".pd-thread-window").inert`), false);
  await opensCard(`${LIST} button.pd-call-open`);
  assert.equal(await read(".pd-viewer-line"), "/work/a.ts");
  await until("send", 1);
  const [sent] = (await calls(page, "send")) as { message: Record<string, unknown> }[];
  assert.deepEqual(
    [sent?.message.do, sent?.message.path, sent?.message.channel, sent?.message.thread],
    ["open", "/work/a.ts", CHANNEL_ID, { device: ALICE_ID, name: hexOf(talk.prompt[1], 16) }],
  );
  assert.equal((await asked("closeWindow")) + (await asked("attachThread")), 0);
});

test("a window that is ending lets its viewer and its exchange go", async () => {
  const talk = new Talk();
  talk.line("Edit: /work/a.ts", { path: "/work/a.ts" });
  await open(talk);
  await page.until(has(`${LIST} button.pd-call-open`));
  await page.eval(`void dispatchEvent(new Event("pagehide"))`);
  await page.click(`${LIST} button.pd-call-open`);
  await frames(page);
  assert.equal(await asked("send"), 0);
  assert.equal(await count(page, CARD), 0);
});

/** A thread longer than the window: many messages, then two calls a fold holds, then many more. */
function long() {
  const talk = new Talk();
  const said: Ref[] = [];
  for (let at = 0; at < 30; at++) said.push(talk.typed(`message ${at}`));
  const calls = [talk.call("Bash: ls one"), talk.call("Bash: ls two")];
  for (let at = 30; at < 60; at++) said.push(talk.typed(`message ${at}`));
  const rows = buildRows(
    talk.threadAt(talk.prompt),
    () => false,
    () => false,
    true,
  );
  const positionOf = (text: string) => said[Number(text)]?.[1] as number;
  const rowOf = (text: string) => {
    const at = rows.find(
      ({ content }) => content.is === "message" && content.message.position === positionOf(text),
    );
    assert.ok(at, `no row of message ${text}`);
    return at.id;
  };
  const fold = rows.find(({ content }) => content.is === "fold");
  assert.ok(fold?.content.is === "fold");
  const hidden = fold.content.fold.lines.find((line) => line.position === calls[1]?.[1]);
  assert.ok(hidden);
  return { talk, positionOf, rowOf, call: rowId(hidden), hidden: hidden.position };
}

const rowSelector = (id: string) => `${LIST} [data-row="${id}"]`;
/** Whether the row stands at the top of the list's scroller, within its padding. */
const atTop = (id: string) =>
  `(() => { const row = document.querySelector(${literal(rowSelector(id))});
    if (!row) return false;
    const list = row.closest(".scroll").getBoundingClientRect();
    return Math.abs(row.getBoundingClientRect().top - list.top) < 40; })()`;
const atEnd = `(() => { const list = document.querySelector("${LIST} [data-row]")?.closest(".scroll");
  return !!list && list.scrollTop + list.clientHeight >= list.scrollHeight - 2; })()`;
const found = () =>
  page.eval<string[]>(`[...document.querySelectorAll("${FOUND}")].map((e) => e.dataset.row)`);

test("a search result's row comes to the top and is marked for a moment when it is exact, also asked again", async () => {
  const { talk, positionOf, rowOf, call, hidden } = long();
  await open(talk, {}, contentOf(talk, { position: positionOf("10"), exact: true }));
  await answer(talk, true);
  await page.until(atTop(rowOf("10")));
  await page.until(has(FOUND));
  assert.deepEqual(await found(), [rowOf("10")]);
  await page.until(gone(FOUND));

  // The row was taken once: the panel drawn again after a reconnection opens at its end.
  await tell(page, { is: "reset" });
  await page.until(gone(HEAD));
  await replay(talk);
  await answer(talk, true);
  await page.until(atEnd);
  await frames(page);
  assert.equal(await page.eval(atTop(rowOf("10"))), false);

  // Raised again by another result: a call a fold hides.
  const next = contentOf(talk, { position: hidden, exact: true });
  await page.set({ windowContent: next });
  await page.emit("window:content-changed", undefined);
  await page.until(atTop(call));
  await page.until(has(FOUND));
  assert.deepEqual(await found(), [call]);

  // A row that is near the hit and not the hit is not marked, and the mark of the one before goes.
  await page.set({ windowContent: contentOf(talk, { position: positionOf("40") }) });
  await page.emit("window:content-changed", undefined);
  await page.until(atTop(rowOf("40")));
  await page.until(gone(FOUND));

  // Raised by a title: the top, which no message is.
  await page.set({ windowContent: contentOf(talk, { position: 0, exact: false }) });
  await page.emit("window:content-changed", undefined);
  await page.until(
    `document.querySelector("${LIST} [data-row]").closest(".scroll").scrollTop === 0`,
  );
  await frames(page);
  assert.deepEqual(await found(), []);
  await page.set({ windowContent: contentOf(talk, { position: positionOf("40") }) });
  await page.emit("window:content-changed", undefined);
  await page.until(atTop(rowOf("40")));

  // Raised with no row: nothing moves.
  await page.set({ windowContent: contentOf(talk) });
  await page.emit("window:content-changed", undefined);
  await frames(page);
  assert.equal(await page.eval(atTop(rowOf("40"))), true);
  assert.equal(await asked("closeWindow"), 0);
});

test("a search result opens on the copy's drawing of the thread, and its row stays at the top when the whole thread gives it another", async () => {
  for (const kind of ["answer", "step"] as const) {
    const talk = new Talk();
    const own = { re: talk.turn, inThread: true };
    talk.call("Bash: ls one");
    const step = talk.call("Bash: needle two");
    const piece = talk.put("piece", BOT, { at: 0, markdown: "the needle answer" }, own);
    const closing = talk.put("closing", BOT, { texts: ["the needle answer"] }, own);
    for (let at = 0; at < 60; at++) talk.typed(`message ${at}`);
    const [hit, copy, whole] =
      kind === "answer"
        ? [closing, `a${closing[1]}`, `a${piece[1]}`]
        : [step, `l${step[1]}`, `l${step[1]}`];
    await load(contentOf(talk, { position: hit[1], exact: true, words: "needle" }));
    await page.emit("link:devices", devices());
    await tell(
      page,
      { is: "reset" },
      names([[CHANNEL_ID, "one"]]),
      profile,
      { is: "delivered", views: ofCopy(talk.views) as never },
      { is: "loaded" },
    );
    await page.until(atTop(copy));
    await page.until(has(FOUND));
    assert.deepEqual(await found(), [copy], kind);
    assert.equal(await count(page, `${LIST} .pd-fold-row`), 0, "the copy folds nothing");
    await tell(page, delivered(talk));
    await answer(talk, true);
    await page.until(has(`${LIST} .pd-fold-row`));
    await page.until(atTop(whole));
    assert.equal(await count(page, rowSelector(`l${step[1]}`)), kind === "step" ? 1 : 0);
  }
});

test("the reader's key before the thread is read gives the row up", async () => {
  const { talk, positionOf, rowOf } = long();
  await load(contentOf(talk, { position: positionOf("10"), exact: true }));
  await frames(page);
  await page.press("Down");
  await replay(talk);
  await answer(talk, true);
  await page.until(has(HEAD));
  await page.until(atEnd);
  await frames(page);
  assert.equal(await page.eval(atTop(rowOf("10"))), false);
  assert.equal(await count(page, FOUND), 0);
});

test("a window with no row opens at its thread's end", async () => {
  const { talk, rowOf } = long();
  await open(talk);
  await page.until(atEnd);
  assert.equal(await page.eval(atTop(rowOf("10"))), false);
  assert.equal(await count(page, FOUND), 0);
});

const AGENT_VIEW = ".pd-agent-body";
const BACK = '[aria-label="Back"]';

/** A thread whose one line launched an agent. */
function launched(more: (talk: Talk) => void = () => {}) {
  const talk = new Talk();
  talk.call(
    "Explore",
    { agent: "Find the checks", agentType: "Explore", kind: "agent", task: true, run: "s/a" },
    null,
  );
  more(talk);
  return talk;
}

/** The window on a launched agent's thread, its view open: `panels` is the Panels channel the arrangement names. */
async function viewing(talk: Talk, panels: string | null = PANELS, fixtures: Fixtures = {}) {
  await open(talk, { aloneIn: true, ...fixtures });
  await tell(
    page,
    {
      is: "arrangement",
      value: { sections: [], panels, current: true, behind: false },
    },
    {
      is: "profile",
      value: {
        do: "profile",
        bot: fromHex(BOT_ID),
        profile: { name: "alpha", panels: ["agent"] },
      } as never,
    },
  );
  await page.until(has("button.pd-call-head"));
  await page.click("button.pd-call-head");
  await page.until(has(AGENT_VIEW));
}

test("a click on an agent's step draws the agent in the window, asking through the Panels channel the person has, and ‹ returns", async () => {
  const talk = launched((t) => t.answer("Done."));
  await viewing(talk);
  await until("send", 1);
  assert.deepEqual(await calls(page, "send"), [
    {
      message: {
        is: "control",
        channel: PANELS,
        bot: BOT_ID,
        files: [],
        panel: "agent",
        about: { channel: CHANNEL_ID, thread: keyOf(talk.prompt) },
        run: "s/a",
      },
    },
  ]);
  assert.equal(await read(".pd-agent-title h2"), "Explore · Find the checks");
  assert.equal(await count(page, ".pd-composer-card"), 0);
  await page.click(BACK);
  await page.until(gone(AGENT_VIEW));
  assert.equal(await count(page, ".pd-composer-card"), 1);
  await until("deleteMessages", 1);
  assert.equal(await asked("openWindow"), 0);
});

test("with an agent shown, a narrow window cuts its title before `Go to`, and `‹` stays clear of the buttons", async () => {
  await viewing(launched((t) => t.answer("Done.")));
  // A channel whose name is longer than the window has room for, and an agent's title longer still.
  await tell(page, names([[CHANNEL_ID, "a-channel-with-a-very-long-name-indeed"]]));
  const ROW = `${HEAD} .pd-thread-title-row`;
  await page.until(
    `document.querySelector("${HEAD} .pd-thread-go").textContent.includes("indeed")`,
  );
  await page.eval(
    `document.querySelector(".pd-agent-title h2").textContent = "a long title ".repeat(10)`,
  );
  const measure = () =>
    page.eval<{ goCut: boolean; overlap: number; over: number }>(
      `(() => {
        const row = document.querySelector("${ROW}");
        const room = row.getBoundingClientRect().right - parseFloat(getComputedStyle(row).paddingRight);
        const go = row.querySelector(".pd-thread-go");
        const back = row.querySelector('.pd-agent-title button').getBoundingClientRect();
        const buttons = row.querySelector(".pd-thread-buttons").getBoundingClientRect();
        return {
          goCut: go.scrollWidth > go.clientWidth,
          overlap: back.right - buttons.left,
          over: buttons.right - room,
        };
      })()`,
    );
  await page.resize(640, 600);
  const whole = await measure();
  // The row at its fullest with an agent shown: the window's grip, and `Not saved.` after a status the link did not take.
  // The agent's title is cut: its tooltip needs the pointer, so it is no drag area.
  await page.until(
    `getComputedStyle(document.querySelector(".pd-agent-title h2")).webkitAppRegion === "no-drag"`,
  );
  await page.emit("window:view", 7);
  await page.set({ send: { is: "refused", why: "not-member" }, popMenu: "done" });
  await page.click(ACTIONS);
  await page.until(`document.querySelector("${ROW}").textContent.includes("Not saved.")`);
  await page.until(has(`${ROW} .pd-thread-grip`));
  await page.resize(320, 600);
  const fullest = await measure();
  await page.resize(640, 600);
  assert.equal(whole.goCut, false, "whole beside a long title");
  assert.ok(fullest.overlap <= 0.5, `‹ clear of the buttons: ${JSON.stringify(fullest)}`);
  assert.ok(fullest.over <= 0.5, `inside the row: ${JSON.stringify(fullest)}`);
});

// A thread's window makes no channel: it asks through the one the main window made.
test("with no Panels channel, an agent's view in a thread's window says where to open one first", async () => {
  await viewing(launched(), null);
  await page.until(
    `document.body.textContent.includes("Open an agent from the main window once.")`,
  );
  assert.equal(await asked("send"), 0);
});

test("while an agent is shown the thread's window keeps a reply unread, and ‹ reads it", async () => {
  const talk = launched((t) => t.answer("Started it."));
  await viewing(talk);
  await titled("go · #one · alpha");
  await arrives(talk, () => {
    const more = talk.typed("and the rest?");
    talk.put("closing", BOT, { texts: ["Done too."] }, { re: talk.turnOf(more), inThread: true });
  });
  await titled("● go · #one · alpha");
  await page.until(has(`${BACK} .pd-dot`));
  await page.click(BACK);
  await titled("go · #one · alpha");
});

test("a search result handed to the thread's window returns from the agent to the thread", async () => {
  const talk = launched((t) => t.answer("Done."));
  await viewing(talk);
  // The message is handed to the list once the thread is loaded whole.
  await answer(talk, true);
  await page.set({ windowContent: contentOf(talk, { position: 0 }) });
  await page.emit("window:content-changed", undefined);
  await page.until(gone(AGENT_VIEW));
});

// As for a file: another person's bot answers nothing of this person's, and a view of its agent would wait for ever.
test("an agent's step of a bot that is not the person's is no button", async () => {
  const talk = new Talk();
  talk.call(
    "Explore",
    { agent: "Find the checks", agentType: "Explore", kind: "agent", task: true, run: "s/a" },
    null,
  );
  await open(talk);
  await page.emit("link:devices", devices({ bot: false }));
  await page.until(has("div.pd-call-head"));
  assert.equal(await count(page, "button.pd-call-head"), 0);
  // The bot is the person's: the same line is the button.
  await page.emit("link:devices", devices());
  await page.until(has("button.pd-call-head"));
});

test("a wide table of an answer is a preview that asks for the table's window", async () => {
  const talk = new Talk();
  talk.answer(WIDE);
  await open(talk, { openWindow: { is: "opened" } });
  await page.until(has(".pd-md-table-open"));
  await page.click(".pd-md-table-open");
  await waitFor("the open", async () => (await calls(page, "openWindow")).length === 1);
  assert.deepEqual(await calls(page, "openWindow"), [
    { content: { kind: "table", text: WIDE, piece: 0, size: 14 } },
  ]);
});
