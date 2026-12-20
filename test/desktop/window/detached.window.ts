/**
 * The main window beside a thread's own window (#115), on the app's own `index.html`: the thread's menu offers `Detach`, the column
 * closes once the set names its thread, every way to open that thread raises its window but those that ask for the conversation, and
 * the viewer's card draws no thread for it. What the main process does is `thread-windows.window.ts`. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DraftState, Events } from "../../../desktop/host-interface.ts";
import { ALICE_ID, CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { fileView } from "../reading/fixtures.ts";
import { count } from "../rows/page.ts";
import { ALICE, keyOf } from "../rows/session.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import {
  answered,
  calls,
  chosen,
  devices,
  frames,
  names,
  open,
  openedOn,
  paired,
  tell,
} from "./shell.ts";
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
  markers: [],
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
    1,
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

/** Clicks the `…` of the panel inside `within` and gives the ids of the menu the page popped, a separator by its word. */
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
  assert.deepEqual(await actions(PANEL), ["submenu", "separator", "detach", "separator", "delete"]);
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
  assert.deepEqual(await actions(PANEL), ["submenu", "separator", "detach"]);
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

test("on the sessions board a detached thread's row raises its window, and its `#channel` shows the channel with no column", async () => {
  const talk = talked();
  await app(talk);
  await tells(detachedSet(talk));
  await page.click('[data-nav="board:"]');
  await page.until(has(".pd-board-title"));
  await page.click(".pd-board-title");
  await waitFor("the raise", async () => (await opened()).length === 1);
  await frames(page);
  assert.deepEqual(await opened(), [content(talk)]);
  assert.equal(await count(page, PANEL), 0);
  await page.click(".pd-board-channel");
  await page.until(gone(".pd-board"));
  await frames(page);
  assert.equal(await chosen(page), CHANNEL_ID);
  assert.equal((await opened()).length, 1, "no raise");
  assert.equal(await count(page, PANEL), 0);
});

test("the viewer's card draws no thread beside a file of a detached thread, and its own `…` detaches", async () => {
  const talk = talked();
  await app(talk);
  await column();
  await page.click(`${PANEL} button.pd-file-card`);
  await page.until(has(SIDE));
  assert.deepEqual((await actions(SIDE)).slice(0, 3), ["submenu", "separator", "detach"]);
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
