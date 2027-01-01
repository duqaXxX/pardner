/**
 * What opens the file viewer from the conversation and the thread (P8 plan 4, "The viewer card"):
 * a message's file card and image, a call's image, a call's path and `Open file`, in the app's own shell
 * with real mouse. Where a click does nothing the pointer is no hand. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DraftState, Prefs } from "../../../app/host-interface.ts";
import { CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { fileView } from "../reading/fixtures.ts";
import { count, texts } from "../rows/page.ts";
import { ALICE, BOT, keyOf, type Ref } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import {
  calls,
  devices,
  FIXTURES,
  frames,
  openedOn,
  PREFS,
  paired,
  tell,
} from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(1400, 900);
});
after(() => page.close());

const PANEL = "#pd-panel";
const CARD = ".pd-viewer-card";
const LINE = ".pd-viewer-line";
const COLUMN = ".pd-viewer-thread";

const flag =
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAOElEQVR4nO3PsQkAAAzDsPz/dHpFliLwbFCaTBvvu94DAAAAAAAAAAAAAAAAAAAAAAAAAAAAPAQcOkv4asq/aw0AAAAASUVORK5CYII=";
const PNG = new Uint8Array(Buffer.from(flag, "base64"));
const DRAFT: DraftState = {
  text: "",
  files: [],
  generation: 1,
  entries: [],
  window: false,
};
const answers = (bytes: Uint8Array): Fixtures => ({
  prefs: { ...PREFS, read: { floor: 0, marks: {} } } satisfies Prefs,
  send: { is: "queued", name: "ab".repeat(16) },
  draft: DRAFT,
  setDraft: { kept: true, generation: 1 },
  settled: undefined,
  savePanel: true,
  previewFile: undefined,
  closePreview: undefined,
  fetchFile: { is: "file", bytes },
});

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
const block = (ref: Ref) => `.pd-block[data-message="${keyOf(ref)}"]`;
const row = (ref: Ref) => `${PANEL} [data-line="${keyOf(ref)}"]`;
const read = (selector: string) =>
  page.eval<string>(`document.querySelector(${literal(selector)})?.textContent ?? ""`);

/** The app, paired and uncovered, with the talk's channel on screen. */
async function open(talk: Talk, fixtures: Fixtures = {}, list = devices()) {
  await page.load("viewer.html", {
    ...FIXTURES,
    ...openedOn(CHANNEL_ID),
    ...answers(PNG),
    ...fixtures,
  });
  await page.until("document.querySelector('#root > *') !== null");
  await paired(page, list);
  await tell(page, { is: "loaded" }, delivered(talk), { is: "unreached" });
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await page.eval("document.fonts.ready.then(() => true)");
}

async function openThread(talk: Talk) {
  await page.click(`${block(talk.prompt)} .pd-summary`);
  await page.until(has(`${PANEL} .pd-thread-head`));
  await frames(page);
}

/** The card's box and what is under its centre, for a red run's message (issue #458). */
const boxOf = (selector: string) =>
  page.eval<string>(
    `(() => { const el = document.querySelector(${literal(selector)}); if (!el) return "gone";
      const r = el.getBoundingClientRect();
      const under = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return JSON.stringify({ top: r.top, left: r.left, width: r.width, height: r.height,
        under: under?.outerHTML.slice(0, 200) }); })()`,
  );

/** The centre of `selector`, where a click lands. */
const centreOf = (selector: string) =>
  page.eval<{ x: number; y: number }>(
    `(() => { const r = document.querySelector(${literal(selector)}).getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
  );

/** Waits until `selector` is there and has the same box over two frames, so that a click at its centre lands on it. */
async function still(selector: string) {
  await waitFor(`${selector} to stop moving`, async () => {
    const before = await boxOf(selector);
    await frames(page);
    return before !== "gone" && before === (await boxOf(selector));
  });
}

/**
 * Clicks `selector` once it is there, in view and still, and waits for the viewer's card. The page driver's own `click` sends the
 * move, the press and the release one after another without waiting for the page, and a hover or a thumbnail that changes the
 * layout between them can take them for no click (issue #458, not reproduced locally). Here each event is awaited until the page
 * has heard it, and the page gets frames after the move to apply its hover first. The click is made once: a click that opens
 * nothing fails, with the card's box and what was under its centre.
 */
async function clickOpens(selector: string) {
  await page.until(has(selector));
  await page.eval(
    `void document.querySelector(${literal(selector)}).scrollIntoView({ block: "center" })`,
  );
  await frames(page);
  await still(selector);
  const before = await boxOf(selector);
  const hover = await centreOf(selector);
  await page.mouse("move", hover.x, hover.y);
  await frames(page);
  await still(selector);
  const { x, y } = await centreOf(selector);
  await page.mouse("down", x, y);
  await page.mouse("up", x, y);
  try {
    await page.until(has(CARD));
  } catch (error) {
    throw new Error(
      `the click on ${selector} opened nothing: box before ${before}, after ${await boxOf(selector)}\n${error instanceof Error ? error.message : error}`,
    );
  }
  await frames(page);
}

async function close() {
  await page.press("Escape");
  await page.until(gone(CARD));
}

/** The messages the page asked the host to send. */
const opens = async () =>
  ((await calls(page, "send")) as { message: Record<string, unknown> }[]).map((c) => c.message);

test("a channel's file card and the image under a name open the viewer on that file", async () => {
  const talk = new Talk();
  const said = talk.put(
    "text",
    ALICE,
    { markdown: "see" },
    {
      files: [fileView(0x21, "shot.png"), fileView(0x22, "two.pdf", "application/pdf")],
    },
  );
  await open(talk);
  const card = `${block(said)} button.pd-file-card`;
  await clickOpens(card);
  assert.match(await read(LINE), /in #.* · two\.pdf · PDF document$/);
  // A message of the channel is the opening message of its thread: the card has its column, and its files the arrows.
  assert.equal(await count(page, `${COLUMN} .pd-thread-head`), 1);
  assert.equal(await count(page, `${CARD} [aria-label="Previous file"]`), 1);
  await close();
  await clickOpens(`${block(said)} .pd-file-open`);
  assert.match(await read(LINE), /· shot\.png ·/);
});

test("a thread's files and a call's image open in the thread, and the arrows go through them", async () => {
  const talk = new Talk();
  talk.put(
    "text",
    ALICE,
    { markdown: "see" },
    {
      inThread: true,
      files: [fileView(0x24, "mine.pdf", "application/pdf")],
    },
  );
  const call = talk.line("Read: /work/seen.png", { path: "/work/seen.png" });
  talk.image(call);
  talk.put(
    "text",
    BOT,
    { markdown: "", title: "report" },
    {
      inThread: true,
      files: [fileView(0x23, "report.bin", "application/octet-stream")],
    },
  );
  await open(talk);
  await openThread(talk);
  await clickOpens(`${PANEL} .pd-thumb .pd-file-open`);
  assert.match(await read(LINE), /· seen\.png ·/, "the name from the call's path");
  assert.equal(await count(page, `${COLUMN} .pd-thread-head`), 1);
  await page.press("Left");
  await page.until(`document.querySelector("${LINE}").textContent.includes("mine.pdf")`);
  await page.press("Right");
  await page.press("Right");
  await page.until(`document.querySelector("${LINE}").textContent.includes("report.bin")`);
  // A file of the card's own thread column opens in the same card.
  await page.click(`${COLUMN} .pd-thumb .pd-file-open`);
  await page.until(`document.querySelector("${LINE}").textContent.includes("seen.png")`);
});

test("a finished call's path is a link, its title alone: the bot is asked for the file in the thread", async () => {
  const talk = new Talk();
  const done = talk.line("Edit: /work/a.ts", { path: "/work/a.ts", details: "2 lines" });
  await open(talk);
  await openThread(talk);
  const title = `${row(done)} button.pd-call-open`;
  await page.until(has(title));
  assert.equal(await page.style(title, "cursor"), "pointer");
  assert.equal(
    await count(page, `${title} .pd-call-words`),
    0,
    "the words are no part of the link",
  );
  assert.equal(await page.style(`${row(done)} .pd-call-words`, "cursor"), "auto");
  assert.equal(await page.style(`${row(done)} .pd-call-head`, "cursor"), "auto");
  assert.match(
    await page.eval<string>(
      `document.querySelector(${literal(`${row(done)} .pd-call-head`)}).title`,
    ),
    /^\/work\/a\.ts\n/,
  );
  await clickOpens(title);
  assert.equal(await read(LINE), "/work/a.ts");
  await waitFor("the request", async () => (await opens()).length === 1);
  const [message] = await opens();
  assert.deepEqual(
    [message?.is, message?.do, message?.path, message?.channel, message?.thread !== undefined],
    ["control", "open", "/work/a.ts", CHANNEL_ID, true],
  );
});

test("a long body's footer offers Open file, which asks for the call's path", async () => {
  const body = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
  const preview = { title: "Write(long.txt)", summary: "40 lines", body, language: null };
  const talk = new Talk();
  talk.line("Write: /work/long.txt", { path: "/work/long.txt", preview });
  await open(talk);
  await openThread(talk);
  // The path is no link while the row has a preview to open.
  await page.until(has(`${PANEL} button.pd-call-head`));
  assert.equal(await count(page, `${PANEL} .pd-call-open`), 0);
  await page.click(`${PANEL} button.pd-call-head`);
  const button = `${PANEL} .pd-body-open`;
  await page.until(has(button));
  assert.deepEqual(await texts(page, button), ["Open file"]);
  assert.equal(await page.style(button, "cursor"), "pointer");
  assert.equal(await page.style(`${PANEL} .pd-body-foot`, "column-gap"), "12px");
  assert.equal(await page.style(`${PANEL} .pd-body-foot`, "cursor"), "auto");
  await clickOpens(button);
  assert.equal(await read(LINE), "/work/long.txt");
  await waitFor("the request", async () => (await opens()).length === 1);
  assert.equal((await opens())[0]?.path, "/work/long.txt");
});

test("a short preview, once opened, offers Open file with no fold button", async () => {
  const preview = { title: "Write(a.txt)", summary: "2 lines", body: "one\ntwo", language: null };
  const talk = new Talk();
  talk.line("Write: /work/a.txt", { path: "/work/a.txt", preview });
  await open(talk);
  await openThread(talk);
  await page.until(has(`${PANEL} button.pd-call-head`));
  assert.equal(await count(page, `${PANEL} .pd-body-open`), 0, "closed by default");
  await page.click(`${PANEL} button.pd-call-head`);
  await page.until(has(`${PANEL} .pd-body-open`));
  assert.equal(await count(page, `${PANEL} .pd-body-fold`), 0);
  await clickOpens(`${PANEL} .pd-body-open`);
  await waitFor("the request", async () => (await opens()).length === 1);
  assert.equal((await opens())[0]?.path, "/work/a.txt");
});

test("a call under a typed word links its path too", async () => {
  const talk = new Talk();
  const word = talk.word("/review");
  const line = talk.under(word, "Edit: /work/w.ts", { path: "/work/w.ts" });
  await open(talk);
  await clickOpens(`.pd-block [data-line="${keyOf(line)}"] button.pd-call-open`);
  assert.equal(await read(LINE), "/work/w.ts");
});

test("a failed or running call, and a call of a bot that is no longer one's own, link nothing", async () => {
  const body = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
  const preview = { title: "Write(long.txt)", summary: "40 lines", body, language: null };
  const talk = new Talk();
  talk.line("Edit: /work/f.ts", { path: "/work/f.ts", status: "error", preview });
  talk.line("Edit: /work/r.ts", { path: "/work/r.ts", status: "in_progress" });
  talk.line("Run: ls", {});
  await open(talk);
  await openThread(talk);
  await page.until(`document.querySelectorAll("${PANEL} .pd-call").length === 3`);
  await page.click(`${PANEL} button.pd-call-head`);
  await page.until(has(`${PANEL} .pd-body-fold`));
  assert.equal(await count(page, `${PANEL} .pd-call-open`), 0);
  assert.equal(await count(page, `${PANEL} .pd-body-open`), 0);
  assert.deepEqual(await texts(page, `${PANEL} .pd-body-fold`), ["Show all 40 lines"]);

  const gone = new Talk();
  gone.line("Edit: /work/a.ts", { path: "/work/a.ts", preview });
  await open(gone, {}, devices({ bot: false }));
  await openThread(gone);
  await page.until(has(`${PANEL} button.pd-call-head`));
  await page.click(`${PANEL} button.pd-call-head`);
  await page.until(has(`${PANEL} .pd-body-fold`));
  assert.equal(await count(page, `${PANEL} .pd-call-open`), 0);
  assert.equal(await count(page, `${PANEL} .pd-body-open`), 0);
});

test("the person's own text file shows its first lines in the app, and a removed bot's does not", async () => {
  const talk = new Talk();
  const mine = talk.put(
    "text",
    ALICE,
    { markdown: "see" },
    { files: [fileView(0x31, "a.txt", "text/plain")] },
  );
  const theirs = talk.put(
    "text",
    BOT,
    { markdown: "", title: "b" },
    { files: [fileView(0x32, "b.txt", "text/plain")] },
  );
  const text = answers(new TextEncoder().encode("hello\nworld"));
  await open(talk, text);
  await page.until(`document.querySelectorAll(".pd-file-preview").length === 2`);
  assert.deepEqual(await texts(page, `${block(mine)} .pd-file-preview text`), ["hello", "world"]);
  await open(talk, text, devices({ bot: false }));
  await page.until(has(`${block(mine)} .pd-file-preview`));
  await frames(page);
  assert.equal(await count(page, `${block(theirs)} .pd-file-preview`), 0);
});
