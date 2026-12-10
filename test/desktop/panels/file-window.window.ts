/**
 * The page of a file's own window in a real window (`FileWindow.swift`, the window cases of `FileViewerTests`): the viewer with what the card
 * held, titled by the file's name, with Save, zoom and Quick Look, no arrows, thread or close button, Escape, and a window with nothing to show.
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Content, Held } from "../../../desktop/host-interface.ts";
import type { Fixtures } from "../fake-host.ts";
import { count, rect } from "../rows/page.ts";
import { problems } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { calls, frames, PREFS } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { png } from "./png.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(760, 600);
});
after(() => page.close());

type FileContent = Extract<Content, { kind: "file" }>;

const ID = "ab".repeat(32);
const bytes = (text: string) => new TextEncoder().encode(text);
const AT = 1_700_000_000_000;
const SENT: FileContent = {
  kind: "file",
  channel: ID,
  thread: "",
  bot: ID,
  source: { is: "sent", blob: ID, name: "report.txt", size: 5, type: "text/plain", at: AT },
};
const PATH: FileContent = {
  kind: "file",
  channel: ID,
  thread: "t",
  bot: ID,
  source: { is: "path", path: "/work/src/a b.txt" },
};
const HELD: Held = {
  bytes: bytes("hello"),
  name: "report.txt",
  sender: "Mini",
  isBot: true,
  line: "10:13 in #build · report.txt · Plain text",
};

const VIEWER = ".pd-file-window";
const SAVE = ".pd-viewer-bar > button";
const LINE = ".pd-viewer-line";
const BODY = ".pd-viewer-body";
const DIALOG = "dialog[open]";

const read = (selector: string) =>
  page.eval<string>(`document.querySelector(${literal(selector)})?.textContent ?? ""`);
const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
const closes = async () => (await calls(page, "closeWindow")).length;

const ANSWERS: Fixtures = {
  closeWindow: undefined,
  savePanel: true,
  previewFile: undefined,
  closePreview: undefined,
  writeClipboard: undefined,
  openLink: undefined,
  prefs: PREFS,
};

/** The window of `content` and `held`, with its page run. */
async function load(content: FileContent | null, held: Held | null, answers: Fixtures = ANSWERS) {
  await page.load(
    "file.html",
    { ...answers, windowContent: content, windowHeld: held },
    { kind: "file", ...(content && { content }) },
  );
}

async function opened(content: FileContent, held: Held, answers?: Fixtures) {
  await load(content, held, answers);
  await page.until(has(VIEWER));
  await page.eval("document.fonts.ready.then(() => true)");
  await frames(page);
}

test("the window shows what the card held under the file's name, and asks nothing else", async () => {
  await opened(SENT, HELD);
  assert.equal(await page.eval("document.title"), "report.txt");
  assert.equal(await read(".pd-viewer-sender"), "Mini");
  assert.equal(await read(LINE), HELD.line);
  assert.ok(await page.eval(`document.querySelector("${LINE}").title.length > 0`), "its date");
  await page.until(`document.querySelector("${BODY}").textContent === "hello"`);
  assert.equal(await count(page, ".pd-avatar-bot"), 1);
  // No arrows, no thread and its toggle, no `Open in a window`, no close button: the bar is Save's.
  assert.equal(await count(page, "button"), 1);
  assert.equal(await page.text(SAVE), "Save…");
  const box = await rect(page, VIEWER);
  assert.deepEqual([box.left, box.top, box.right, box.bottom], [0, 0, 760, 600]);
  const asked = new Set((await page.calls()).map((call) => call.method));
  assert.deepEqual([...asked].sort(), ["prefs", "windowContent", "windowHeld"]);
  assert.equal((await calls(page, "windowHeld")).length, 1);
  assert.deepEqual(await problems(page), []);
});

test("a path's header has the path to select, its size and time, and the change after its call", async () => {
  const read_ = "5 bytes · Read at 10:14";
  const note = "Changed after this call (modified 10:15)";
  await opened(PATH, { ...HELD, name: "a b.txt", line: "/work/src/a b.txt", read: read_, note });
  assert.equal(await page.eval("document.title"), "a b.txt");
  assert.equal(await read(LINE), "/work/src/a b.txt");
  assert.equal(await page.style(LINE, "user-select"), "text");
  assert.match(await page.style(LINE, "font-family"), /JetBrains Mono/);
  assert.equal(await page.eval(`document.querySelector("${LINE}").title`), "");
  assert.equal(await read(".pd-viewer-read"), read_);
  assert.equal(await read(".pd-viewer-note"), note);
});

test("Save and Cmd+S hand the bytes to the save panel under the file's name", async () => {
  await opened(SENT, { ...HELD, name: "dir/report.txt" });
  await page.click(SAVE);
  await waitFor("the save", async () => (await calls(page, "savePanel")).length === 1);
  await page.press("s", ["meta"]);
  await waitFor("two saves", async () => (await calls(page, "savePanel")).length === 2);
  for (const saved of await calls(page, "savePanel"))
    assert.deepEqual(saved, { name: "report.txt", bytes: bytes("hello") });
});

test("Escape closes the window, after a dialog has taken its own", async () => {
  const { savePanel: _, ...refusing } = ANSWERS;
  await opened(SENT, HELD, refusing);
  await page.click(SAVE);
  await page.until(has(DIALOG));
  await page.press("Escape");
  await page.until(gone(DIALOG));
  await frames(page);
  assert.equal(await closes(), 0);
  await page.press("Escape");
  await waitFor("the close", async () => (await closes()) === 1);
});

test("an image stands on the app's ground and zooms", async () => {
  await opened(SENT, { ...HELD, bytes: png(100, 80), name: "shot.png" });
  const width = () =>
    page.eval<number>(
      `document.querySelector(".pd-viewer-picture img").getBoundingClientRect().width`,
    );
  await page.until(has(".pd-viewer-picture img"));
  await waitFor("the fit", async () => (await width()) === 100);
  assert.equal(
    await page.style(BODY, "background-color"),
    "rgba(0, 0, 0, 0)",
    "the window's ground, not the card's darker one",
  );
  await page.click('[aria-label="Zoom in"]');
  await waitFor("the zoom", async () => (await width()) === 125);
});

test("a binary file has its name card, and its Quick Look at a press", async () => {
  const pdf = Uint8Array.from([0x25, 0, 1]);
  await opened(SENT, { ...HELD, bytes: pdf, name: "two.pdf" });
  assert.equal(await read(".pd-viewer-other"), "two.pdfPDF document · 3 bytesQuick Look");
  assert.deepEqual(await calls(page, "previewFile"), []);
  await page.click(".pd-viewer-other button");
  await waitFor("the preview", async () => (await calls(page, "previewFile")).length === 1);
  assert.deepEqual(await calls(page, "previewFile"), [{ name: "two.pdf", bytes: pdf }]);
});

test("a type of no known extension is the one the bot sends a path's file as", async () => {
  await opened(PATH, { ...HELD, bytes: Uint8Array.from([0]), name: "core", line: "/core" });
  assert.equal(await read(".pd-viewer-other p"), "application/octet-stream · 1 byte");
});

test("a window with nothing to show closes: no bytes, as after a reload, or no content", async () => {
  for (const [content, held] of [
    [SENT, null],
    [null, null],
    [null, HELD],
  ] as const) {
    await load(content, held);
    await waitFor("the close", async () => (await closes()) === 1);
    assert.equal(await count(page, VIEWER), 0);
  }
});

test("the window follows this Mac's appearance", async () => {
  await opened(SENT, HELD, { ...ANSWERS, prefs: { ...PREFS, appearance: "Dark" } });
  await page.until("document.documentElement.dataset.theme === 'dark'");
  await page.emit("prefs:changed", { ...PREFS, appearance: "Light" });
  await page.until("document.documentElement.dataset.theme === 'light'");
});

test("a hostile name, sender and line make no element and show their marks", async () => {
  const hostile = `<img src=x onerror=__pwn(1)>‮txt.exe`;
  await opened(SENT, {
    ...HELD,
    name: hostile,
    sender: hostile,
    line: hostile,
    note: hostile,
    read: hostile,
  });
  await page.until(`document.querySelector("${BODY}").textContent === "hello"`);
  assert.equal(await page.eval(`document.querySelectorAll("img, iframe, a[href]").length`), 0);
  assert.equal(await page.eval(`document.title.includes("\\u202e")`), false);
  assert.deepEqual(await page.eval("globalThis.__hits ?? []"), []);
  assert.deepEqual(await problems(page), []);
});
