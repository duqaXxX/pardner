/**
 * The main window beside a thread's own window (#115), on the app's own `index.html`: the thread's menu offers `Detach`, the column
 * closes once the set names its thread, every way to open that thread raises its window but those that ask for the conversation, and
 * the viewer's card draws no thread for it. What the main process does is `thread-windows.window.ts`. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import type { DraftState, Events } from "../../../app/host-interface.ts";
import { ALICE_ID, CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { fileView } from "../reading/fixtures.ts";
import { count } from "../rows/page.ts";
import { ALICE, BOT, keyOf } from "../rows/session.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import { answered, calls, devices, frames, names, open, openedOn, paired, tell } from "./shell.ts";
import { waitFor } from "./wait.ts";

let page: Page;
before(async () => {
  page = await openPage();
  await page.resize(1440, 900);
});
after(() => page.close());

const PANEL = "#pd-panel";
const HEAD = `${PANEL} .pd-thread-head`;
const ACTIONS = '[aria-label="Thread actions"]';
const SIDE = ".pd-viewer-thread";
const FIELD = `${PANEL} .pd-composer [contenteditable="true"]`;

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;

const DRAFT: DraftState = {
  text: "",
  files: [],
  generation: 1,
  entries: [],
  window: false,
};
const FIXTURES: Fixtures = {
  draft: DRAFT,
  setDraft: { kept: true, generation: 1 },
  settled: undefined,
  openWindow: undefined,
  popMenu: "detach",
  fetchFile: { is: "file", bytes: new TextEncoder().encode("hello") },
  send: { is: "queued", name: "ab".repeat(16) },
};

/** A thread with a file of alice's, answered. */
function talked(): Talk {
  const talk = new Talk();
  talk.put(
    "text",
    ALICE,
    { markdown: "see" },
    { inThread: true, files: [fileView(0x24, "mine.pdf", "application/pdf")] },
  );
  talk.answer("Done at last.");
  return talk;
}

/** The window, paired and uncovered, with the talk's channel on screen. */
async function app(talk: Talk, fixtures: Fixtures = {}, list = devices()) {
  await open(page, { ...openedOn(CHANNEL_ID), ...FIXTURES, ...fixtures });
  await paired(page, list);
  await tell(
    page,
    names([[CHANNEL_ID, "one"]]),
    { is: "loaded" },
    delivered(talk),
    answered(CHANNEL_ID),
    { is: "unreached" },
  );
  await page.until(has(".pd-summary"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
}

const detachedSet = (...talks: Talk[]): Events["threads:detached"] =>
  talks.map((talk) => ({ channel: CHANNEL_ID, thread: keyOf(talk.prompt) }));
const tells = async (set: Events["threads:detached"]) => {
  await page.emit("threads:detached", set);
  await frames(page);
};
const content = (talk: Talk) => ({
  content: { kind: "thread", channel: CHANNEL_ID, thread: keyOf(talk.prompt) },
});
const opened = () => calls(page, "openWindow");
const column = async () => {
  await page.click(".pd-summary");
  await page.until(has(HEAD));
};

/** Clicks the `…` of the panel inside `within` and gives the ids of the menu the page popped. */
async function actions(within: string): Promise<string[]> {
  const popped = (await calls(page, "popMenu")).length;
  await page.click(`${within} ${ACTIONS}`);
  await waitFor("the menu", async () => (await calls(page, "popMenu")).length > popped);
  const menu = (await calls(page, "popMenu")).at(-1) as { items: { is: string; id?: string }[] };
  return menu.items.map((item) => item.id ?? item.is);
}

/** A person whose own device alice is, who may delete her thread. */
const mine = () => ({
  ...devices(),
  rows: devices().rows.map((row) => (row.kind === "app" ? { ...row, id: ALICE_ID } : row)),
});

test("`Detach` asks for the thread's window, with what the field holds set first, and the column closes once the set names it", async () => {
  const talk = talked();
  await app(talk, {}, mine());
  await column();
  assert.deepEqual(await actions(PANEL), ["submenu", "detach", "delete"]);
  await waitFor("the window", async () => (await opened()).length === 1);
  await frames(page);
  const before = (await page.calls()).length;
  // Typed and detached in one task, before the frame that would set the draft.
  await page.eval(`(() => { const field = document.querySelector(${literal(FIELD)}); field.focus();
    field.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: "hello", cancelable: true }));
    document.querySelector(${literal(`${PANEL} ${ACTIONS}`)}).click(); })()`);
  await waitFor("the window", async () => (await opened()).length === 2);
  assert.deepEqual(await opened(), [content(talk), content(talk)]);
  const asked = (await page.calls()).slice(before).map(({ method }) => method);
  assert.deepEqual(
    asked.filter((method) => method === "setDraft" || method === "openWindow"),
    ["setDraft", "openWindow"],
    asked.join(" "),
  );
  // The column waits for the set.
  assert.equal(await count(page, HEAD), 1);
  const other = new Talk();
  await tells([{ channel: CHANNEL_ID, thread: keyOf(other.prompted("again")) }]);
  assert.equal(await count(page, HEAD), 1);
  await tells(detachedSet(talk));
  await page.until(gone(HEAD));
});

test("the menu offers `Detach` also where no deletion is offered", async () => {
  const talk = talked();
  await app(talk, {}, { ...devices(), rows: devices().rows.filter((row) => row.kind === "bot") });
  await column();
  assert.deepEqual(await actions(PANEL), ["submenu", "detach"]);
});

test("a detached thread's summary raises its window and opens no column", async () => {
  const talk = talked();
  await app(talk);
  await tells(detachedSet(talk));
  await page.click(".pd-summary");
  await waitFor("the raise", async () => (await opened()).length === 1);
  await frames(page);
  assert.deepEqual(await opened(), [content(talk)]);
  assert.equal(await count(page, PANEL), 0);
});

test("on the sessions board a detached thread's row raises its window and opens no column", async () => {
  const talk = talked();
  await app(talk);
  await tells(detachedSet(talk));
  await page.click('[data-nav="board:"]');
  // It ended and was read: its channel's heading holds it folded.
  const heading = '[data-group="active"] button.pd-board-place-line';
  await page.until(has(heading));
  await page.click(heading);
  await page.until(has(".pd-board-title"));
  await page.click(".pd-board-title");
  await waitFor("the raise", async () => (await opened()).length === 1);
  await frames(page);
  assert.deepEqual(await opened(), [content(talk)]);
  assert.equal(await count(page, PANEL), 0);
});

test("the viewer's card draws no thread beside a file of a detached thread, and its own `…` detaches", async () => {
  const talk = talked();
  await app(talk);
  await column();
  await page.click(`${PANEL} button.pd-file-card`);
  await page.until(has(SIDE));
  assert.deepEqual((await actions(SIDE)).slice(0, 2), ["submenu", "detach"]);
  await waitFor("the window", async () => (await opened()).length === 1);
  assert.deepEqual(await opened(), [content(talk)]);
  await tells(detachedSet(talk));
  await page.until(gone(SIDE));
  assert.equal(await count(page, ".pd-viewer-card"), 1, "the file stays");
  assert.equal(
    await count(page, '.pd-viewer-card [aria-label$="thread"]'),
    0,
    "no button to show it",
  );
});

/** The thread of `talk`, as the page tells the app what it shows. */
const shows = (talk: Talk) => ({ thread: { channel: CHANNEL_ID, thread: keyOf(talk.prompt) } });
/** Waits until the last word of the page to the app, of the thread it shows, is `what`. */
const told = (what: unknown) =>
  waitFor(`the page to tell ${JSON.stringify(what)}`, async () =>
    isDeepStrictEqual((await calls(page, "showingThread")).at(-1), what),
  );

test("the page tells the app the thread its column draws: none under Files, and none once that thread has its own window", async () => {
  const talk = talked();
  await app(talk);
  await told({});
  await column();
  await told(shows(talk));
  await page.click('.pd-channel-header [aria-label="Files on the bot machine"]');
  await page.until(has('#pd-panel [data-side="files"]'));
  await told({});
  await page.click(".pd-summary");
  await told(shows(talk));
  await tells(detachedSet(talk));
  await page.until(gone(HEAD));
  await told({});
});

test("the thread beside a file is the one the page tells, also with none in the column", async () => {
  const talk = new Talk();
  const files = [fileView(0x24, "mine.pdf", "application/pdf")];
  const read = talk.put("prompt", ALICE, { text: "read this" }, { to: BOT, files });
  await app(talk);
  await told({});
  await page.click(`button.pd-file-card`);
  await page.until(has(SIDE));
  assert.equal(await count(page, PANEL), 0, "no column");
  await told({ thread: { channel: CHANNEL_ID, thread: keyOf(read) } });
});

test("with another thread chosen in the column, the thread beside the file is still the one the page tells", async () => {
  const talk = talked();
  const files = [fileView(0x25, "theirs.pdf", "application/pdf")];
  const read = talk.put("prompt", ALICE, { text: "read this" }, { to: BOT, files });
  await app(talk);
  await column();
  await told(shows(talk));
  // The channel's own card, not the column's: the click opens the viewer and chooses no thread.
  await page.click(`button.pd-file-card`);
  await page.until(has(SIDE));
  await told({ thread: { channel: CHANNEL_ID, thread: keyOf(read) } });
});
