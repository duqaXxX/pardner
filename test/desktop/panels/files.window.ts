/**
 * The Files panel in the app's own window (P8 plan 4): the
 * header, the filter and the tree over the bot's list, the words of each state, the ticks, the click that opens a file, hostile names, and
 * the 20,000 entries a list may hold. The rules are `files.test.ts`'s and the request's life `exchange.test.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, before, test } from "node:test";
import type { ArgOf, DraftState, Json, PlaceRef, Prefs } from "../../../app/host-interface.ts";
import { writeDraft } from "../../../app/link/writers.ts";
import type { MessageView } from "../../../src/protocol/index.ts";
import { CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { fileView, filled, hexOf, messageView } from "../reading/fixtures.ts";
import { count } from "../rows/page.ts";
import { BOT, keyOf } from "../rows/session.ts";
import { computed } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import {
  arrangement,
  calls,
  FIXTURES,
  frames,
  openedOn,
  PREFS,
  paired,
  tell,
} from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { refresh } from "./page.ts";

let page: Page;
before(async () => {
  page = await openPage();
  await page.resize(1400, 900);
});
after(() => page.close());

const PANEL = "#pd-panel";
const CELL = `${PANEL} [data-side="files"]`;
const FILES = '.pd-channel-header [aria-label="Files on the bot machine"]';
const META = `${CELL} .pd-panel-meta`;
const BODY = `${CELL} .pd-files`;
const NOTE = `${CELL} .pd-files-note`;
const FILTER = `${CELL} [aria-label="Filter files"]`;
const ROW = `${CELL} .pd-files-row`;
const REFRESH = `${CELL} [aria-label="Refresh"]`;
const COMPOSER = `${CELL} .pd-composer-card`;
const PANELS_ID = hexOf(0x50, 32);

const DRAFT: DraftState = {
  text: "",
  files: [],
  generation: 1,
  entries: [],
  window: false,
};
const NAME = 0xab;
const ANSWERS: Fixtures = {
  prefs: { ...PREFS, read: { floor: 0, marks: {} } } satisfies Prefs,
  send: { is: "queued", name: hexOf(NAME, 16) },
  draft: DRAFT,
  setDraft: { kept: true, generation: 1 },
  addressDraft: undefined,
  tickDraft: undefined,
  settled: undefined,
  aloneIn: true,
  deleteMessages: { is: "queued", name: hexOf(0xee, 16) },
};

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
const texts = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`,
  );
const says = (selector: string, words: string) =>
  page.until(
    `document.querySelector(${literal(selector)})?.textContent === ${literal(words)}`,
    10_000,
  );
/** The tree's lines: a folder's with `>` or `v`, a file's with `-`, indented by its depth. */
const tree = () =>
  page.eval<string[]>(`[...document.querySelectorAll(${literal(ROW)})].map((row) => {
    const folder = row.getAttribute("aria-expanded");
    const mark = folder === null ? "-" : folder === "true" ? "v" : ">";
    const depth = (parseFloat(getComputedStyle(row).paddingLeft) - 12) / 20;
    return " ".repeat(depth) + mark + row.querySelector(".pd-cut").textContent;
  })`);

interface Entry {
  path: string;
  size: number;
  changed: boolean;
}
const entry = (path: string, size = 1, changed = false): Entry => ({ path, size, changed });
const LIST = {
  folder: "/work/demo",
  repository: "o/demo",
  branch: "main",
  partial: false,
  scope: "channel",
  entries: [entry("README.md", 412, true), entry("src/a.ts", 187), entry("src/core/b.ts", 1_500)],
};
const blob = (list: object): Fixtures => ({
  fetchFile: { is: "file", bytes: new TextEncoder().encode(JSON.stringify(list)) },
});

const platform = {
  sha256: (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest()),
};

type Sent = Extract<ArgOf<"channels:send">["message"], { is: "control" }>;
const sends = async () =>
  ((await calls(page, "send")) as ArgOf<"channels:send">[]).map(({ message }) => message as Sent);
const requests = (n: number) =>
  waitFor(`request ${n}`, async () => (await sends()).length >= n, 10_000);

/** A talk of a bot set up in the channel; none with `bound` off. */
function talkWithBot(bound = true) {
  const talk = new Talk();
  if (bound)
    talk.put("channel", BOT, {
      folder: "/work/demo",
      state: "usable",
      defaults: { model: "default", effort: "default", mode: "normal" },
      working: [],
    });
  return talk;
}

const profile = (panels: string[], name = "Mini") => ({
  is: "profile" as const,
  value: { bot: filled(BOT, 32), profile: { name, panels } } as unknown as Json,
});

/** The window, paired and uncovered, with the talk's channel on screen and the Panels channel known. */
async function open(
  talk: Talk,
  fixtures: Fixtures = blob(LIST),
  { panels = ["files"], bot = "Mini" } = {},
) {
  await page.load("index.html", { ...FIXTURES, ...openedOn(CHANNEL_ID), ...ANSWERS, ...fixtures });
  await page.until("document.querySelector('#root > *') !== null");
  await paired(page);
  await tell(
    page,
    profile(panels, bot),
    arrangement([], { panels: PANELS_ID }),
    delivered(talk),
    { is: "loaded" },
    { is: "unreached" },
  );
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await page.eval("document.fonts.ready.then(() => true)");
}

async function show() {
  await page.click(FILES);
  await page.until(has(BODY));
  await frames(page);
}

let position = 1000;
/** The relay's echo of the last request, sent under `name`, and the bot's `answer` to it. */
async function answers(
  answer: { markdown: string; panel?: string } = { markdown: "", panel: "files" },
  { file = answer.markdown === "", name = NAME } = {},
) {
  const message = (await sends()).at(-1) as Sent;
  const made = writeDraft(platform, message);
  assert.equal(made.is, "draft");
  const content = made.is === "draft" ? made.draft.content : "";
  const view = (options: Parameters<typeof messageView>[0]): MessageView => ({
    ...messageView(options),
    channel: filled(0x50, 32),
  });
  position += 3;
  const echo = view({
    row: "control",
    text: content,
    sender: 2,
    name,
    to: BOT,
    position,
    time: Date.now(),
  });
  // The bot's start of the control, which its answer names.
  const start = view({
    row: "started",
    text: {},
    sender: BOT,
    name: name ^ 0x40,
    re: [2, name],
    position: position + 1,
  });
  const reply = view({
    row: "control-answer",
    text: answer,
    sender: BOT,
    name: name ^ 0xff,
    re: [BOT, name ^ 0x40],
    position: position + 2,
    time: Date.now(),
    ...(file && { files: [fileView(name, "files.json", "application/octet-stream")] }),
  });
  await tell(page, { is: "delivered", views: [echo, start, reply] as unknown as Json[] });
}

/** Opens the panel and has the bot answer with the list. */
async function listed(talk = talkWithBot(), list: object = LIST, options = {}) {
  await open(talk, blob(list), options);
  await show();
  await requests(1);
  await answers();
  await page.until(has(FILTER));
  await frames(page);
  return talk;
}

const row = (name: string) => `${ROW}[data-path="${name}"]`;
const folder = (path: string) => row(path);
const box = (path: string) => `${row(path)} input`;
const nameButton = (path: string) => `${row(path)} .pd-files-name`;

// MARK: the panel

test("the panel asks the bot once and draws the header, the filter and the tree of its list", async () => {
  const talk = talkWithBot();
  await open(talk);
  await show();
  await requests(1);
  await says(NOTE, "Waiting for Mini…");
  assert.equal(await count(page, FILTER), 0, "no filter before a list is held");
  assert.deepEqual(await texts(`${META} .pd-files-name-of`), ["demo"]);
  assert.deepEqual(await texts(`${META} .pd-files-machine`), ["On Mini's machine"]);
  assert.deepEqual(await texts(`${META} .pd-files-age`), []);
  assert.equal(await count(page, COMPOSER), 1, "the composer is there while the list loads");

  const [request] = await sends();
  assert.deepEqual(
    [request?.is, request?.panel, request?.about, request?.channel],
    ["control", "files", { channel: CHANNEL_ID }, PANELS_ID],
  );
  await answers();
  await page.until(has(FILTER));
  await frames(page);
  assert.deepEqual(await texts(`${META} .pd-files-name-of`), ["o/demo"]);
  assert.deepEqual(await texts(`${META} .pd-files-machine`), ["On Mini's machine · branch main"]);
  assert.deepEqual(await texts(`${META} .pd-files-age`), ["Updated just now"]);
  assert.deepEqual(await texts(`${CELL} .pd-files-filter p`), [
    "Tick files to add them to your message. Click a name to open it.",
  ]);
  assert.deepEqual(await tree(), [">src", "-README.md"]);
  assert.deepEqual(await texts(`${row("README.md")} .pd-pill`), ["Changed"]);
  // A changed file is no session that waits: it stays amber.
  assert.equal(
    await page.style(`${row("README.md")} .pd-pill`, "background-color"),
    await computed(page, "background-color", "var(--color-agent-soft)"),
  );
  assert.deepEqual(await texts(`${row("README.md")} .pd-files-size`), ["412 bytes"]);
  assert.equal(await page.style(row("README.md"), "height"), "32px");
  assert.equal(await page.style(nameButton("README.md"), "cursor"), "pointer");
  assert.equal(
    await page.eval(`document.querySelector(${literal(nameButton("README.md"))}).title`),
    "Open README.md",
  );
  assert.equal(
    await page.eval(`document.querySelector(${literal(box("README.md"))}).ariaLabel`),
    "Add README.md to message",
  );
  assert.equal(await count(page, NOTE), 0);
  // The pitch the tree places its rows by.
  assert.equal(
    await page.eval(
      `(([a, b]) => b.getBoundingClientRect().top - a.getBoundingClientRect().top)(document.querySelectorAll(${literal(ROW)}))`,
    ),
    36,
  );

  await page.click(folder("src"));
  await page.until(has(row("src/a.ts")));
  assert.deepEqual(await tree(), ["vsrc", " >core", " -a.ts", "-README.md"]);
  await page.click(folder("src/core"));
  await page.until(has(row("src/core/b.ts")));
  assert.deepEqual(await tree(), ["vsrc", " vcore", "  -b.ts", " -a.ts", "-README.md"]);
  await page.click(folder("src"));
  await page.until(gone(row("src/a.ts")));
  assert.deepEqual(await tree(), [">src", "-README.md"]);
  assert.equal((await sends()).length, 1);
});

test("the age is drawn again each minute", async () => {
  await open(talkWithBot());
  await page.eval(`void (window.__minute = [], window.__interval = setInterval,
    window.setInterval = (run, ms) => { if (ms === 60000) window.__minute.push(run); return window.__interval(run, ms); })`);
  await show();
  await requests(1);
  await answers();
  await says(`${META} .pd-files-age`, "Updated just now");
  await page.eval(
    `void (window.__now = Date.now, Date.now = () => window.__now() + 3 * 3600_000 + 1000, window.__minute.forEach((run) => run()))`,
  );
  await says(`${META} .pd-files-age`, "Updated 3 h ago");
});

test("with no bot set up the panel says so, asks nothing and has no composer; a bot set up under it is asked", async () => {
  const talk = talkWithBot(false);
  await open(talk);
  await show();
  await says(NOTE, "No files read yet.");
  assert.deepEqual(await texts(`${META} .pd-files-machine`), ["No bot is set up here"]);
  assert.equal(await page.eval(`document.querySelector(${literal(REFRESH)}).disabled`), true);
  assert.equal(await count(page, COMPOSER), 0);
  assert.equal((await sends()).length, 0);
  const from = talk.views.length;
  talk.put("channel", BOT, {
    folder: "/work/demo",
    state: "usable",
    defaults: { model: "default", effort: "default", mode: "normal" },
    working: [],
  });
  await tell(page, delivered(talk, from));
  await requests(1);
  await says(NOTE, "Waiting for Mini…");
  assert.equal(await count(page, COMPOSER), 1);
});

test("a bot that does not serve the panel is not asked until its profile says it does", async () => {
  await open(talkWithBot(), blob(LIST), { panels: [] });
  await show();
  await says(NOTE, "Update the bot to see its files here.");
  await page.click(REFRESH);
  await frames(page);
  assert.equal((await sends()).length, 0);
  await tell(page, profile(["files"]));
  await requests(1);
  await says(NOTE, "Waiting for Mini…");
});

test("a panel closed while it waits asks nothing when shown again, and has the answer that came meanwhile", async () => {
  await open(talkWithBot());
  await show();
  await requests(1);
  await page.click(FILES);
  await page.until(gone(CELL));
  await show();
  await says(NOTE, "Waiting for Mini…");
  await page.click(FILES);
  await page.until(gone(CELL));
  await answers();
  await waitFor(
    "the request deleted",
    async () => (await calls(page, "deleteMessages")).length > 0,
    10_000,
  );
  await show();
  await page.until(has(row("README.md")));
  assert.equal((await sends()).length, 1);
});

test("the bot's refusal is its sentence as Markdown with no link, kept until Refresh", async () => {
  await open(talkWithBot());
  await show();
  await requests(1);
  await answers({ markdown: "Send `/files` [here](https://example.test/) first." });
  await says(NOTE, "Send /files here first.");
  assert.equal(await count(page, `${NOTE} code`), 1);
  assert.equal(await count(page, `${NOTE} a, ${NOTE} [role="link"]`), 0);
  await page.click(FILES);
  await page.until(gone(CELL));
  await show();
  await says(NOTE, "Send /files here first.");
  assert.equal((await sends()).length, 1);
  await page.click(REFRESH);
  await requests(2);
});

test("an empty folder, a list that cannot be read and a refresh that fails over a held list", async () => {
  await listed(talkWithBot(), { ...LIST, entries: [] });
  await says(NOTE, "This folder has no files.");

  await page.set({ send: { is: "queued", name: hexOf(0xac, 16) } });
  await page.set(blob({ not: "a list" }));
  await page.click(REFRESH);
  await requests(2);
  await says(`${CELL} .pd-files-filter p + p`, "Waiting for Mini…");
  await answers(undefined, { name: 0xac });
  await says(`${CELL} .pd-files-filter p + p`, "The list of files could not be read.");
  await says(NOTE, "This folder has no files.");
});

test("over a held list the words go in their order: an old bot, a wait, what the last request came to", async () => {
  const STATUS = `${CELL} .pd-files-filter p + p`;
  const UNREADABLE = "The list of files could not be read.";
  const OLD = "Update the bot to see its files here.";
  const asks = async (n: number, name: number) => {
    await refresh(page, REFRESH, name);
    await requests(n);
  };
  const old = () => tell(page, profile([]));
  const current = () => tell(page, profile(["files"]));
  await listed();

  await page.set(blob({ not: "a list" }));
  await asks(2, 0xac);
  await answers(undefined, { name: 0xac });
  await says(STATUS, UNREADABLE);
  await old();
  await says(STATUS, OLD);
  await current();
  await says(STATUS, UNREADABLE);

  await asks(3, 0xad);
  await answers({ markdown: "Send `/files` first." }, { name: 0xad });
  await says(STATUS, "Send /files first.");
  assert.equal(await count(page, `${STATUS} code`), 1);
  await old();
  await says(STATUS, OLD);
  await current();
  await says(STATUS, "Send /files first.");

  await asks(4, 0xae);
  await says(STATUS, "Waiting for Mini…");
  await old();
  await says(STATUS, OLD);
  await current();
  await says(STATUS, "Waiting for Mini…");
  assert.equal((await sends()).length, 4, "a bot that changes asks nothing over a held list");
});

test("the filter narrows the tree, says when nothing matches, and Escape in it closes the panel", async () => {
  await listed();
  await page.click(FILTER);
  await page.type("b.ts");
  await page.until(has(row("src/core/b.ts")));
  assert.deepEqual(await tree(), ["vsrc", " vcore", "  -b.ts"]);
  await page.type("zz");
  await says(NOTE, "No file matches.");
  await page.press("Escape");
  await page.until(gone(PANEL));
});

test("a cut list says so under its last row", async () => {
  await listed(talkWithBot(), { ...LIST, partial: true });
  await says(
    `${CELL} .pd-files-partial`,
    "Showing the first 3 files. The list or its labels are not complete.",
  );
});

test("the list, the filter and the folders stay through the thread's side; another thread starts fresh", async () => {
  const talk = await listed();
  await page.click(folder("src"));
  await page.click(FILTER);
  await page.type("a");
  // A thread opens in place of the panel, and the panel's place is then the thread's.
  await page.click(`.pd-block[data-message="${keyOf(talk.prompt)}"] .pd-summary`);
  await page.until(has(`${PANEL} .pd-thread-head`));
  await page.set({ send: { is: "queued", name: hexOf(0xac, 16) } });
  await page.click(FILES);
  await page.until(has(BODY));
  await requests(2);
  assert.deepEqual((await sends())[1]?.about, { channel: CHANNEL_ID, thread: keyOf(talk.prompt) });
  await says(NOTE, "Waiting for Mini…");
  assert.equal(await count(page, ROW), 0, "the channel's list is not the thread's");
  await answers(undefined, { name: 0xac });
  await page.until(has(row("README.md")));
  assert.deepEqual(await tree(), [">src", "-README.md"]);
  assert.equal(await page.eval(`document.querySelector(${literal(FILTER)}).value`), "");
  // The foot is the open thread's own composer, which the covered thread then does not draw: a place has one field.
  assert.equal(await count(page, ".pd-side-column .pd-composer-card"), 1);
  assert.equal(await count(page, COMPOSER), 1);
  await page.click(box("README.md"));
  await waitFor("the tick", async () => (await calls(page, "tickDraft")).length === 1);
  assert.deepEqual(((await calls(page, "tickDraft")) as ArgOf<"composer:tick">[])[0]?.place, {
    channel: CHANNEL_ID,
    thread: keyOf(talk.prompt),
  });

  await page.click(folder("src"));
  await page.click(FILTER);
  await page.type("ts");
  await page.click(`${PANEL} .pd-thread-head [data-view="files"]`);
  await page.until(gone(BODY));
  assert.equal(await count(page, ".pd-side-column .pd-composer-card"), 1, "the thread has it back");
  await page.click(FILES);
  await page.until(has(row("src/a.ts")));
  assert.equal(await page.eval(`document.querySelector(${literal(FILTER)}).value`), "ts");
  await page.eval(`void (document.querySelector(${literal(FILTER)}).select())`);
  await page.press("Backspace");
  await page.until(has(row("README.md")));
  assert.deepEqual(await tree(), ["vsrc", " >core", " -a.ts", "-README.md"]);
  assert.equal((await sends()).length, 2, "shown again, the panel asks nothing");
});

test("a box ticks the file's absolute path into the panel's draft, which draws it ticked", async () => {
  await listed();
  const place: PlaceRef = { channel: CHANNEL_ID, panel: true, bot: hexOf(BOT, 32) };
  await page.click(box("README.md"));
  await waitFor("the tick", async () => (await calls(page, "tickDraft")).length === 1, 10_000);
  const source = { bot: hexOf(BOT, 32), folder: "/work/demo" };
  const item = { is: "path" as const, path: "/work/demo/README.md" };
  assert.deepEqual(await calls(page, "tickDraft"), [{ place, source, item, on: true }]);
  assert.equal(
    await page.eval(`document.querySelector(${literal(box("README.md"))}).checked`),
    false,
  );

  await page.emit("composer:changed", {
    place,
    state: { ...DRAFT, label: hexOf(BOT, 32), refs: { source, items: [item] } },
  });
  await page.until(`document.querySelector(${literal(box("README.md"))}).checked`);
  assert.equal(
    await page.eval(`document.querySelector(${literal(row("README.md"))}).dataset.ticked`),
    "true",
  );
  assert.deepEqual(await texts(`${CELL} .pd-ref-chip .pd-ref-name`), ["README.md"]);
  await page.click(box("README.md"));
  await waitFor("the untick", async () => (await calls(page, "tickDraft")).length === 2, 10_000);
  assert.deepEqual((await calls(page, "tickDraft"))[1], { place, source, item, on: false });
});

test("a file ticked on another folder's list keeps its chip, and no row of this one shows it ticked", async () => {
  await listed();
  const place: PlaceRef = { channel: CHANNEL_ID, panel: true, bot: hexOf(BOT, 32) };
  // A list of the folder above holds the same file under the same absolute path.
  const source = { bot: hexOf(BOT, 32), folder: "/work" };
  const item = { is: "path" as const, path: "/work/demo/README.md" };
  await page.emit("composer:changed", {
    place,
    state: { ...DRAFT, label: hexOf(BOT, 32), refs: { source, items: [item] } },
  });
  await page.until(has(`${CELL} .pd-ref-chip`));
  await frames(page);
  assert.equal(
    await page.eval(`document.querySelector(${literal(box("README.md"))}).checked`),
    false,
  );
  assert.deepEqual(await texts(`${CELL} .pd-ref-chip .pd-ref-name`), ["README.md"]);
});

test("a click on a name opens the viewer, which asks for the file by its absolute path", async () => {
  await listed();
  await page.set({ send: { is: "queued", name: hexOf(0xac, 16) } });
  await page.click(folder("src"));
  await page.click(nameButton("src/a.ts"));
  await page.until(has(".pd-viewer-card"));
  await requests(2);
  const asked = (await sends())[1];
  assert.deepEqual(
    [asked?.do, asked?.path, asked?.about],
    ["open", "/work/demo/src/a.ts", { channel: CHANNEL_ID }],
  );
  await page.press("Escape");
  await page.until(gone(".pd-viewer-card"));
  assert.equal(await count(page, BODY), 1, "the panel stays under the card");
});

test("a file opened with the thread beside it: the card draws the thread's composer, which the panel's foot gives up", async () => {
  const talk = await listed();
  await page.click(`.pd-block[data-message="${keyOf(talk.prompt)}"] .pd-summary`);
  await page.until(has(`${PANEL} .pd-thread-head`));
  await page.set({ send: { is: "queued", name: hexOf(0xac, 16) } });
  await page.click(FILES);
  await requests(2);
  await answers(undefined, { name: 0xac });
  await page.until(has(row("README.md")));
  assert.equal(await count(page, COMPOSER), 1);
  await page.click(nameButton("README.md"));
  await page.until(has(".pd-viewer-thread .pd-composer-card"));
  await frames(page);
  // A place has one field.
  assert.equal(await count(page, COMPOSER), 0);
  assert.equal(await count(page, ".pd-viewer-card .pd-composer-card"), 1);
  await page.press("Escape");
  await page.until(gone(".pd-viewer-card"));
  await page.until(has(COMPOSER));
});

test("hostile names are text: no element, the hidden code points as their numbers", async () => {
  const evil = '<img src=x onerror="window.__hit=1">‮gnp.ts';
  const marked = '<img src=x onerror="window.__hit=1">[U+202E]gnp.ts';
  await listed(
    talkWithBot(),
    {
      ...LIST,
      repository: evil,
      branch: "<b>x</b>‮",
      entries: [entry(evil), entry(`${evil}/in​side.txt`)],
    },
    { bot: "<i>Mini</i>‮" },
  );
  await page.click(folder(evil.replaceAll('"', '\\"')));
  await frames(page);
  assert.deepEqual(await tree(), [`v${marked}`, " -in[U+200B]side.txt", `-${marked}`]);
  assert.deepEqual(await texts(`${META} .pd-files-name-of`), [marked]);
  assert.deepEqual(await texts(`${META} .pd-files-machine`), [
    "On <i>Mini</i>[U+202E]'s machine · branch <b>x</b>[U+202E]",
  ]);
  assert.equal(await count(page, `${PANEL} img[src="x"], ${CELL} b, ${CELL} i`), 0);
  assert.equal(await page.eval("window.__hit === undefined"), true);
  assert.equal(
    await page.eval(`[...document.querySelectorAll(${literal(`${CELL} [title], ${CELL} [aria-label]`)})]
      .some((e) => (e.title + e.ariaLabel).includes("\\u202E"))`),
    false,
  );
});

test("20,000 entries stay usable: the rows on screen alone are drawn, and the last one is reached", async () => {
  const entries = Array.from({ length: 20_000 }, (_, n) =>
    entry(`file-${String(n).padStart(5, "0")}.txt`, n, n % 2 === 0),
  );
  await open(talkWithBot(), blob({ ...LIST, partial: true, entries }));
  await show();
  await requests(1);
  const started = Date.now();
  await answers();
  await page.until(has(row("file-00000.txt")));
  await frames(page);
  const drawn = Date.now() - started;
  assert.ok((await count(page, ROW)) < 100, "only the rows on screen are in the page");

  await page.click(FILTER);
  const typed = Date.now();
  await page.type("9999");
  await page.until(has(row("file-19999.txt")));
  await frames(page);
  const filtered = Date.now() - typed;
  assert.deepEqual(await tree(), ["-file-09999.txt", "-file-19999.txt"]);
  await page.eval(`void (document.querySelector(${literal(FILTER)}).select())`);
  await page.press("Backspace");
  await page.until(has(row("file-00000.txt")));

  const scrolled = Date.now();
  await page.eval(
    `void (document.querySelector(${literal(`${CELL} .pd-files-tree`)}).scrollTop = 1e9)`,
  );
  await page.until(has(row("file-19999.txt")));
  await says(
    `${CELL} .pd-files-partial`,
    "Showing the first 20,000 files. The list or its labels are not complete.",
  );
  const reached = Date.now() - scrolled;
  assert.ok((await count(page, ROW)) < 100);
  // A filter typed far down the list shows what it left.
  await page.click(FILTER);
  await page.type("00001");
  await page.until(has(row("file-00001.txt")));
  assert.deepEqual(await tree(), ["-file-00001.txt"]);
  console.log(
    `20000 entries: drawn in ${drawn} ms, filtered in ${filtered} ms, scrolled to the end in ${reached} ms`,
  );
  // Room for a slow CI runner.
  assert.ok(drawn < 5000, `drawn in ${drawn} ms`);
  assert.ok(filtered < 3000, `filtered in ${filtered} ms`);
});

test("the header is one line while it fits, else the machine goes under the name and the age stays beside it", async () => {
  const places = () =>
    page.eval<{ left: number; top: number; right: number }[]>(
      `[".pd-files-name-of", ".pd-files-machine", ".pd-files-age"].map((part) => {
        const r = document.querySelector(${literal(`${CELL} `)} + part).getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right };
      })`,
    );
  await listed();
  const [name, machine, age] = await places();
  assert.ok(name && machine && age);
  assert.deepEqual([machine.top, age.top], [name.top, name.top]);
  assert.ok(machine.left > name.right && age.left > machine.right);

  const long = `an-owner-with-a-long-name/${"a-repository-with-a-very-long-name-".repeat(3)}end`;
  await listed(talkWithBot(), { ...LIST, repository: long });
  const [first, under, beside] = await places();
  assert.ok(first && under && beside);
  assert.equal(under.top, first.top + 24, "16 px lines, 8 apart");
  assert.equal(beside.top, first.top);
  assert.ok(first.right <= beside.left, "the name is cut before the age");
  assert.equal(under.left, first.left);
});

test("the composer stands at the foot and the tree scrolls in the room over it", async () => {
  const entries = Array.from({ length: 60 }, (_, n) => entry(`file-${n}.txt`));
  await listed(talkWithBot(), { ...LIST, entries });
  const box = await page.eval<{ panel: number; foot: number; tree: number; top: number }>(
    `(() => {
      const of = (s) => document.querySelector(s).getBoundingClientRect();
      const tree = of(${literal(`${CELL} .pd-files-tree`)});
      const foot = of(${literal(`${CELL} .pd-panel-composer`)});
      return { panel: of(${literal(CELL)}).bottom, foot: foot.bottom, tree: tree.bottom, top: foot.top };
    })()`,
  );
  assert.equal(box.foot, box.panel);
  assert.ok(box.tree <= box.top, JSON.stringify(box));
  assert.equal(
    await page.eval(
      `(() => { const t = document.querySelector(${literal(`${CELL} .pd-files-tree`)}); return t.scrollHeight > t.clientHeight && t.clientHeight > 200; })()`,
    ),
    true,
  );
});
