/**
 * The file viewer's card in the main window (P8 plan 4, "The viewer card"):
 * real mouse and keys. A stand-in panel hands the test the viewer's opener (`window/pages/viewer.tsx`), which the file cards and
 * call paths of a later unit use; the words and the sequence are `viewer.test.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DraftState, Prefs } from "../../../app/host-interface.ts";
import type { ViewerTarget } from "../../../app/pages/panels/viewer/model.ts";
import { png } from "../../support/png.ts";
import { CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { fileView, hexOf } from "../reading/fixtures.ts";
import { linkEvents } from "../reading/sidebar-link.ts";
import { ask, bash, sent } from "../requests/page.ts";
import { count, rect } from "../rows/page.ts";
import { ALICE, BOT, keyOf, type Ref } from "../rows/session.ts";
import { WIDE } from "../table/wide.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import {
  calls,
  choose,
  FIXTURES,
  frames,
  names,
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
const FILES = '.pd-channel-header [aria-label="Files on the bot machine"]';
const SIDE_FIELD = `${PANEL} .pd-composer-field [contenteditable]`;
const FIELD = ".pd-composer-field [contenteditable]";
/** The thread's fields, in the side column and in the card: the channel's own composer is another place. */
const THREAD_FIELDS = `:is(${PANEL}, .pd-viewer-card) ${FIELD}`;
const CARD = ".pd-viewer-card";
const HEAD = ".pd-viewer-head";
const LINE = ".pd-viewer-line";
const BODY = ".pd-viewer-body";
const COLUMN = ".pd-viewer-thread";
const THREAD_CLOSE = `${COLUMN} [aria-label="Close the viewer"]`;
const HEAD_CLOSE = `${HEAD} [aria-label="Close the viewer"]`;
const HIDE = `${CARD} [aria-label="Hide thread"]`;
const SHOW = `${CARD} [aria-label="Show thread"]`;
const PREVIOUS = `${CARD} [aria-label="Previous file"]`;
const NEXT = `${CARD} [aria-label="Next file"]`;
/** Save is the bar's own button; the thread's toggle stands in the actions beside it. */
const SAVE = `${CARD} .pd-viewer-bar > button`;
const IMG = ".pd-viewer-picture img";
const DIALOG = "dialog[open]";
const OTHER = "ee".repeat(32);

const DRAFT: DraftState = {
  text: "",
  files: [],
  generation: 1,
  entries: [],
  window: false,
};
const bytes = (text: string) => new TextEncoder().encode(text);
const file = (content: Uint8Array): Fixtures => ({ fetchFile: { is: "file", bytes: content } });
const ANSWERS: Fixtures = {
  prefs: { ...PREFS, read: { floor: 0, marks: {} } } satisfies Prefs,
  send: { is: "queued", name: "ab".repeat(16) },
  draft: DRAFT,
  setDraft: { kept: true, generation: 1 },
  settled: undefined,
  savePanel: true,
  previewFile: undefined,
  closePreview: undefined,
  ...file(bytes("hello")),
};

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
const block = (ref: Ref) => `.pd-block[data-message="${keyOf(ref)}"]`;
const read = (selector: string) =>
  page.eval<string>(`document.querySelector(${literal(selector)})?.textContent ?? ""`);
const within = (selector: string) =>
  page.eval<boolean>(`document.activeElement?.closest(${literal(selector)}) != null`);

/** A thread with a person's two files and the bot's one, each of a blob of its own. */
function talkWithFiles() {
  const talk = new Talk();
  const person = talk.put(
    "text",
    ALICE,
    { markdown: "look" },
    {
      inThread: true,
      files: [fileView(0x21, "one.png"), fileView(0x22, "two.pdf", "application/pdf")],
    },
  );
  const bot = talk.put(
    "text",
    BOT,
    { markdown: "", title: "report" },
    { inThread: true, files: [fileView(0x23, "report.txt", "text/plain")] },
  );
  return { talk, person, bot };
}

/** The target of a file of the talk's thread, as its click in a message makes it. */
function target(
  talk: Talk,
  message: Ref,
  blob: number,
  name: string,
  more: Partial<Extract<ViewerTarget, { from: "sent" }>> = {},
): ViewerTarget {
  const held = talk.message(message);
  return {
    from: "sent",
    channel: CHANNEL_ID,
    thread: keyOf(talk.prompt),
    blob: hexOf(blob, 32),
    name,
    type: "text/plain",
    sender: held.sender,
    at: held.time,
    ...more,
  };
}

/** A file of no thread: the card has no column. */
const alone = (name: string, blob = 0x31): ViewerTarget => ({
  from: "sent",
  channel: CHANNEL_ID,
  blob: hexOf(blob, 32),
  name,
  type: "application/octet-stream",
  sender: hexOf(BOT, 32),
  at: 1_700_000_000_000,
});

/** The window, paired and uncovered, with the talk's channel on screen and the viewer's opener in the test's hand. */
async function open(
  talk: Talk,
  fixtures: Fixtures = {},
  answers: Fixtures = ANSWERS,
  shell: Fixtures = FIXTURES,
) {
  await page.resize(1400, 900);
  await page.load("viewer.html", { ...shell, ...openedOn(CHANNEL_ID), ...answers, ...fixtures });
  await page.until("document.querySelector('#root > *') !== null");
  await paired(page);
  await tell(page, { is: "loaded" }, delivered(talk), { is: "unreached" });
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await page.eval("document.fonts.ready.then(() => true)");
  // The stand-in panel gives the opener as it is drawn.
  await page.click(FILES);
  await page.until("typeof window.__open === 'function'");
  await page.click(FILES);
  await page.until(gone(PANEL));
}

const view = (what: ViewerTarget) => page.eval(`void window.__open(${literal(what)})`);
async function shows(what: ViewerTarget) {
  await view(what);
  await page.until(has(CARD));
  await frames(page);
}

async function openThread(talk: Talk) {
  await page.click(`${block(talk.prompt)} .pd-summary`);
  await page.until(has(`${PANEL} .pd-thread-head`));
  await frames(page);
}

const closed = () => page.until(gone(CARD));

// MARK: the card

test("the card covers the window, which is inert under it, and only Escape or its close button closes it", async () => {
  const { talk, bot } = talkWithFiles();
  await open(talk);
  await shows(target(talk, bot, 0x23, "report.txt"));
  const card = await rect(page, CARD);
  assert.deepEqual([card.left, card.top, card.right, card.bottom], [8, 32, 1392, 892]);
  assert.equal(await page.eval(`document.querySelector(".pd-window").inert`), true);
  assert.equal(await page.eval(has(`.pd-window ${CARD}`)), false);
  assert.equal(
    await page.eval(`document.querySelector("${CARD}").closest("dialog")`),
    null,
    "the card is no dialog of the platform's",
  );
  assert.equal(await within(CARD), true, "the card takes the keys as it appears");
  await page.until(`document.querySelector(${literal(BODY)}).textContent.includes("hello")`);
  assert.match(await read(LINE), /in #.* · report\.txt · Plain text$/);
  // The viewer asks the file's blob once; the file's card in the thread beside it asks it once for its first lines.
  await page.until(has(`${COLUMN} .pd-file-preview`));
  const asked = (await calls(page, "fetchFile")) as { blob: string }[];
  assert.equal(asked.filter(({ blob }) => blob === hexOf(0x23, 32)).length, 2);
  // A click on the scrim does nothing.
  for (const type of ["down", "up"] as const) await page.mouse(type, 3, 3);
  await frames(page);
  assert.equal(await count(page, CARD), 1);
  await page.press("Escape");
  await closed();
  assert.equal(await page.eval(`document.querySelector(".pd-window").inert`), false);
  assert.deepEqual(await calls(page, "closePreview"), []);
});

test("a file wins over a GitHub card, which stands again when the viewer closes", async () => {
  const { talk } = talkWithFiles();
  await open(talk);
  await page.eval("void window.__card(true)");
  await page.until(has(".stand-card"));
  await shows(alone("a.txt"));
  assert.equal(await count(page, ".stand-card"), 0);
  await page.press("Escape");
  await closed();
  await page.until(has(".stand-card"));
  assert.equal(await page.eval(`document.querySelector(".pd-window").inert`), true);
});

test("a card of 781 and more draws the file's thread 380 wide with its one composer, which the side column then gives up", async () => {
  const { talk, bot } = talkWithFiles();
  await open(talk);
  await openThread(talk);
  await page.until(has(SIDE_FIELD));
  await page.click(SIDE_FIELD);
  await page.type("draft");
  await page.until(`document.querySelector(${literal(SIDE_FIELD)}).textContent === "draft"`);
  await shows(target(talk, bot, 0x23, "report.txt"));
  await page.until(has(`${COLUMN} ${FIELD}`));
  assert.equal((await rect(page, COLUMN)).width, 380);
  assert.equal(await count(page, THREAD_FIELDS), 1, "one field for the place");
  assert.equal(await read(`${COLUMN} ${FIELD}`), "draft");
  assert.equal(await count(page, `${COLUMN} .pd-thread-head`), 1);
  assert.equal(await count(page, HEAD_CLOSE), 0, "the thread's head has the close button");

  await page.click(HIDE);
  await page.until(gone(COLUMN));
  await page.until(has(SIDE_FIELD));
  assert.equal(await count(page, THREAD_FIELDS), 1);
  assert.equal(await count(page, HEAD_CLOSE), 1);
  assert.equal(await within(CARD), true);
  await page.click(SHOW);
  await page.until(has(`${COLUMN} ${FIELD}`));
  assert.equal(await count(page, THREAD_FIELDS), 1);

  // The toggle lasts as long as the viewer.
  await page.click(HIDE);
  await page.click(HEAD_CLOSE);
  await closed();
  await shows(target(talk, bot, 0x23, "report.txt"));
  await page.until(has(COLUMN));

  // The width is the card's: 16 less than the window's.
  await page.resize(796, 700);
  await page.until(gone(COLUMN));
  assert.equal(await count(page, HIDE), 0);
  assert.equal(await count(page, SHOW), 0, "no toggle where no thread fits");
  await page.resize(797, 700);
  await page.until(has(COLUMN));
  await page.resize(1400, 900);

  // The thread's own close button closes the viewer, and the side column's composer is back with the draft.
  await page.click(THREAD_CLOSE);
  await closed();
  await page.until(has(SIDE_FIELD));
  assert.equal(await read(SIDE_FIELD), "draft");
  assert.equal(await count(page, `${PANEL} .pd-thread-head`), 1, "the side column's thread stays");
});

test("a file of no thread, or of one the reading does not hold, has no column and no toggle", async () => {
  const { talk } = talkWithFiles();
  await open(talk);
  for (const what of [
    alone("a.txt"),
    { ...alone("b.txt", 0x32), thread: "f".repeat(96) } as ViewerTarget,
  ]) {
    await shows(what);
    assert.equal(await count(page, COLUMN), 0);
    assert.equal(await count(page, HIDE), 0);
    await page.click(HEAD_CLOSE);
    await closed();
  }
});

/** The viewer opened on a call's path in a new window, the request sent and answered by the bot with `markdown` and no file. */
async function refused(markdown: string) {
  const talk = new Talk();
  await open(talk);
  const root = { device: hexOf(ALICE, 32), name: hexOf(talk.prompt[1], 16) };
  await view({ from: "call", channel: CHANNEL_ID, root, bot: hexOf(BOT, 32), path: "/big" });
  await page.until(has(CARD));
  await page.until(
    `document.querySelector("${CARD} .pd-viewer-status")?.textContent.startsWith("Waiting for ")`,
  );
  await waitFor("the request", async () => (await calls(page, "send")).length === 1);
  // The echo of the request, which this Mac (the talk's alice) sent under the name the link gave it, and the bot's answer to it.
  const from = talk.views.length;
  talk.position = 0xab;
  const asked = talk.put(
    "control",
    ALICE,
    { do: "open", path: "/big" },
    { to: BOT, thread: talk.prompt },
  );
  const start = talk.put("started", BOT, {}, { re: asked, thread: talk.prompt });
  talk.put("control-answer", BOT, { markdown }, { re: start, thread: talk.prompt });
  await tell(page, delivered(talk, from));
}

test("a call's path asks in its thread, and the bot's refusal is drawn with its path as code", async () => {
  await refused("`/big` is **empty**: [nothing](https://example.com/x) to share.");
  await page.until(
    `document.querySelector("${CARD} .pd-viewer-status code")?.textContent === "/big"`,
  );
  assert.equal(await read(`${CARD} .pd-viewer-status`), "/big is empty: nothing to share.");
  assert.equal(await read(`${CARD} .pd-viewer-status strong`), "empty");
  assert.equal(await count(page, `${CARD} .pd-viewer-status :is(a, [role="link"])`), 0);
  assert.equal(await read(LINE), "/big");
  assert.equal(await count(page, SAVE), 0);
});

test("a refusal over the Markdown view's bound is drawn as written", async () => {
  const sentence = `**big** ${"a".repeat(16_000)}`;
  await refused(sentence);
  await page.until(
    `document.querySelector("${CARD} .pd-viewer-status")?.textContent === ${literal(sentence)}`,
  );
  assert.equal(await count(page, `${CARD} .pd-viewer-status strong`), 0);
});

test("the thread is not marked read under the viewer, also in its column", async () => {
  const { talk, bot } = talkWithFiles();
  await open(talk);
  const mark = async () => {
    const writes = (await calls(page, "setPrefs")) as { read?: Prefs["read"] }[];
    return writes.findLast((w) => w.read)?.read?.marks[`${CHANNEL_ID}/${keyOf(talk.prompt)}`];
  };
  talk.answer("one");
  await tell(page, delivered(talk, talk.views.length - 1));
  await openThread(talk);
  await waitFor("the first mark", async () => (await mark()) !== undefined);
  const first = await mark();
  await shows(target(talk, bot, 0x23, "report.txt"));
  await page.until(has(COLUMN));
  talk.answer("two");
  await tell(page, delivered(talk, talk.views.length - 1));
  await page.until(`document.querySelector("${COLUMN}").textContent.includes("two")`);
  await frames(page);
  assert.equal(await mark(), first);
  await page.press("Escape");
  await waitFor("read once the card goes", async () => ((await mark()) ?? 0) > (first ?? 0));
});

// MARK: the arrows

test("Left, Right and the side arrows move through the thread's files, and not from a field or the slider", async () => {
  const { talk, person, bot } = talkWithFiles();
  await open(talk);
  const shown = (name: string) =>
    page.until(`document.querySelector(${literal(LINE)}).textContent.includes(${literal(name)})`);
  await shows(target(talk, person, 0x21, "one.png", { type: "image/png" }));
  await shown("one.png");
  assert.equal(await count(page, PREVIOUS), 0);
  await page.press("Right");
  await shown("two.pdf");
  await page.press("Right");
  await shown("report.txt");
  assert.equal(await count(page, NEXT), 0);
  // Nothing past the end.
  await page.press("Right");
  await frames(page);
  await shown("report.txt");
  await page.click(PREVIOUS);
  await shown("two.pdf");
  await page.click(NEXT);
  await shown("report.txt");
  // The arrow that was pressed is gone at the end: the card has the keys again.
  assert.equal(await within(CARD), true);
  // A modifier is not an arrow's move, and a field keeps its own.
  await page.press("Left", ["shift"]);
  await frames(page);
  await shown("report.txt");
  await page.click(`${COLUMN} ${FIELD}`);
  await page.press("Left");
  await frames(page);
  await shown("report.txt");
  assert.ok(bot);
});

test("the slider keeps its arrows", async () => {
  const { talk, person } = talkWithFiles();
  await open(talk, file(png(100, 80)));
  await shows(target(talk, person, 0x21, "one.png", { type: "image/png" }));
  await page.until(has(IMG));
  await page.eval(`void document.querySelector(${literal(`${CARD} input[type=range]`)}).focus()`);
  await page.press("Right");
  await frames(page);
  assert.match(await read(LINE), /one\.png/);
});

// MARK: Escape

test("Escape is the thread's open list's and a link's question first, then closes the viewer and nothing under it", async () => {
  const talk = new Talk();
  talk.line("Run: make test", { task: true, status: "in_progress" });
  await open(talk, file(bytes("[a link](https://example.com/x)")));
  await openThread(talk);
  const what: ViewerTarget = { ...alone("note.md"), thread: keyOf(talk.prompt) } as ViewerTarget;
  await shows(what);
  await page.click(`${COLUMN} .pd-activity-open`);
  await page.until(has(`${COLUMN} [popover]:popover-open`));
  await page.press("Escape");
  await page.until(gone(`${COLUMN} [popover]:popover-open`));
  await frames(page);
  assert.equal(await count(page, CARD), 1);

  await page.click(`${BODY} [role="link"]`);
  await page.until(has(DIALOG));
  await page.press("Escape");
  await page.until(gone(DIALOG));
  await frames(page);
  assert.equal(await count(page, CARD), 1);

  await page.click(`${COLUMN} ${FIELD}`);
  await page.press("Escape");
  await closed();
  await frames(page);
  assert.equal(await count(page, `${PANEL} .pd-thread-head`), 1, "the thread under it stays");
});

test("a request's card in the viewer's thread answers there, and takes Escape before the viewer", async () => {
  const talk = new Talk();
  ask(talk, bash("make test"));
  await open(talk);
  await openThread(talk);
  await shows({ ...alone("a.txt"), thread: keyOf(talk.prompt) } as ViewerTarget);
  const request = `${COLUMN} .pd-request`;
  // The card is drawn before its buttons, which wait for the devices to be read: Escape on a card with none goes on, and denies nothing.
  await page.until(has(`${request} .pd-card-actions button:not(:disabled)`));
  await page.click(`${request} .pd-card-heading`);
  await page.until(`document.activeElement?.matches(".pd-card")`);
  await page.press("Escape");
  await waitFor("the denial", async () => (await sent(page)).length === 1);
  assert.equal(await count(page, CARD), 1);
});

// MARK: Save

test("Save and Cmd+S hand the bytes to the save panel under the viewer's name, once for a press", async () => {
  const { talk } = talkWithFiles();
  await open(talk);
  await shows(alone("sub/dir/report.txt"));
  await page.until(`document.querySelector(${literal(SAVE)}) !== null`);
  assert.equal(await read(SAVE), "Save…");
  await page.click(SAVE);
  await page.press("s", ["meta"]);
  await waitFor("two saves", async () => (await calls(page, "savePanel")).length === 2);
  // A held key repeats and saves nothing more.
  await page.keys([{ type: "keyDown", keyCode: "s", modifiers: ["meta", "isAutoRepeat"] }]);
  await frames(page);
  const saved = (await calls(page, "savePanel")) as { name: string; bytes: Uint8Array }[];
  assert.equal(saved.length, 2);
  for (const one of saved) {
    assert.equal(one.name, "report.txt");
    assert.equal(new TextDecoder().decode(one.bytes), "hello");
  }
  // A cancelled panel says nothing.
  await page.set({ savePanel: false });
  await page.click(SAVE);
  await waitFor("the third", async () => (await calls(page, "savePanel")).length === 3);
  await frames(page);
  assert.equal(await count(page, DIALOG), 0);
});

test("a save that fails is told, and the question's Escape leaves the viewer", async () => {
  const { talk } = talkWithFiles();
  // With no fixture the host refuses the call, as the app's does a failed write.
  const { savePanel: _, ...refusing } = ANSWERS;
  await open(talk, {}, refusing);
  await shows(alone("a.txt"));
  await page.until(has(SAVE));
  await page.click(SAVE);
  await page.until(has(DIALOG));
  assert.match(await read(DIALOG), /The file could not be saved\./);
  await page.press("Escape");
  await page.until(gone(DIALOG));
  assert.equal(await count(page, CARD), 1);
});

test("while the file is on its way the card says so and offers no Save", async () => {
  const { talk } = talkWithFiles();
  await open(talk, { fetchFile: { is: "ended" } });
  await shows(alone("a.txt"));
  assert.equal(await read(`${CARD} .pd-viewer-status`), "Opening a.txt…");
  assert.equal(await count(page, SAVE), 0);
  await page.press("s", ["meta"]);
  await frames(page);
  assert.deepEqual(await calls(page, "savePanel"), []);
});

// MARK: images

const width = () => page.eval<number>(`document.querySelector(${literal(IMG)}).width`);
const room = () => rect(page, ".pd-viewer-picture");
const near = (a: number, b: number) => Math.abs(a - b) <= 2;

test("an image is fitted, never above its own size, on the viewer's ground, and zoomed by buttons, slider and pinch", async () => {
  const { talk } = talkWithFiles();
  await open(talk, file(png(100, 80)));
  await shows(alone("small.png"));
  await page.until(has(IMG));
  assert.equal(await width(), 100);
  assert.equal(
    await page.style(BODY, "background-color"),
    await page.eval(
      `((e) => { e.style.background = "var(--color-viewer-ground)"; document.body.append(e); const c = getComputedStyle(e).backgroundColor; e.remove(); return c; })(document.createElement("div"))`,
    ),
  );
  const middle = await rect(page, IMG);
  const box = await room();
  assert.ok(near(middle.left - box.left, box.right - middle.right), "centred across");
  assert.ok(near(middle.top - box.top, box.bottom - middle.bottom), "centred down");

  await page.click(`${CARD} [aria-label="Zoom in"]`);
  await page.until(`document.querySelector(${literal(IMG)}).width === 125`);
  await page.click(`${CARD} [aria-label="Zoom out"]`);
  await page.click(`${CARD} [aria-label="Zoom out"]`);
  await page.until(`document.querySelector(${literal(IMG)}).width === 80`);
  for (let n = 0; n < 12; n++) await page.click(`${CARD} [aria-label="Zoom out"]`);
  await page.until(`document.querySelector(${literal(IMG)}).width === 10`);
  for (let n = 0; n < 21; n++) await page.click(`${CARD} [aria-label="Zoom in"]`);
  await page.until(`document.querySelector(${literal(IMG)}).width === 800`);
  assert.deepEqual(
    await page.eval(
      `((i) => [i.min, i.max, Number(i.value)])(document.querySelector('${CARD} input[aria-label="Zoom"]'))`,
    ),
    ["0.1", "8", 8],
  );
  // A larger image scrolls to each of its edges.
  assert.equal(
    await page.eval(
      `((b) => b.scrollWidth >= 800 && b.querySelector("img").offsetLeft >= 0)(document.querySelector(".pd-viewer-picture"))`,
    ),
    true,
  );
  await page.eval(
    `void document.querySelector(".pd-viewer-picture").dispatchEvent(new WheelEvent("wheel", { deltaY: 100, ctrlKey: true, cancelable: true, bubbles: true }))`,
  );
  await page.until(`document.querySelector(${literal(IMG)}).width < 400`);
});

test("a large image is fitted to its room, and again as the room changes until it is zoomed", async () => {
  const { talk } = talkWithFiles();
  await open(talk, file(png(4000, 1000)));
  await shows(alone("large.png"));
  await page.until(has(IMG));
  const fitted = async () => near(await width(), (await room()).width);
  await waitFor("fitted", fitted);
  await page.resize(900, 900);
  await waitFor("fitted again", fitted);
  await page.click(`${CARD} [aria-label="Zoom in"]`);
  const zoomed = await width();
  await page.resize(1400, 900);
  await frames(page);
  await frames(page);
  assert.equal(await width(), zoomed, "a zoomed image stays as it is");
});

test("bytes with an image's start that decode to none are drawn as what else they are", async () => {
  const { talk } = talkWithFiles();
  await open(talk, file(bytes("GIF89a is how this note starts")));
  await shows(alone("note.txt"));
  await page.until(`document.querySelector(".pd-viewer-text") !== null`);
  assert.equal(await read(".pd-viewer-text"), "GIF89a is how this note starts");
  assert.equal(await count(page, IMG), 0);
});

test("a Markdown file's lines fill the width, its comments are not shown, and Save writes it as it is", async () => {
  const { talk } = talkWithFiles();
  const wrapped = `A paragraph wrapped\nat a short width\nin the file <!-- c --> itself.\n\n<!--\nhidden\n-->\n\n- an item wrapped\n  too\n`;
  await open(talk, file(bytes(wrapped)));
  await shows(alone("a.md"));
  await page.until(has(`${CARD} .pd-md p`));
  const paragraphs = () =>
    page.eval<string[]>(
      `[...document.querySelectorAll(${literal(`${CARD} .pd-md p`)})].map((p) => p.innerText)`,
    );
  assert.deepEqual(await paragraphs(), [
    "A paragraph wrapped at a short width in the file itself.",
    "an item wrapped too",
  ]);
  await page.click(SAVE);
  await waitFor("the save", async () => (await calls(page, "savePanel")).length === 1);
  const [saved] = (await calls(page, "savePanel")) as { bytes: Uint8Array }[];
  assert.equal(new TextDecoder().decode(saved?.bytes), wrapped);
});

test("a Markdown file that draws nothing says so, in a muted line", async () => {
  const { talk } = talkWithFiles();
  await open(talk, file(bytes("<!-- a -->\n\n<!--\nb\n-->\n")));
  await shows(alone("a.md"));
  const line = `${CARD} .pd-viewer-status`;
  const nothing = `document.querySelector(${literal(line)})?.textContent === "Nothing in this file shows in the preview."`;
  await page.until(nothing);
  assert.equal(await count(page, `${CARD} .pd-md`), 0);
  assert.equal(
    await page.style(line, "color"),
    await page.eval(
      `(() => { const probe = document.body.appendChild(document.createElement("i"));
        probe.style.color = "var(--color-muted)";
        const color = getComputedStyle(probe).color; probe.remove(); return color; })()`,
    ),
  );
  // Whatever draws nothing: a link definition, an empty heading, a comment with no end.
  for (const [text, blob] of [
    ["[a]: http://a.com", 0x43],
    ["#", 0x44],
    ["<!-- open\n\nmore", 0x45],
  ] as const) {
    await page.set(file(bytes(text)));
    await view(alone("b.md", blob));
    await page.until(nothing);
    assert.equal(await count(page, `${CARD} .pd-viewer-markdown`), 0, JSON.stringify(text));
  }
  // A blank file is an empty card.
  for (const [text, blob] of [
    ["", 0x46],
    [" \n\t\n", 0x47],
  ] as const) {
    await page.set(file(bytes(text)));
    await view(alone("b.md", blob));
    await page.until(has(`${CARD} .pd-viewer-markdown`));
    await frames(page);
    assert.equal(await count(page, line), 0, JSON.stringify(text));
  }
});

test("a table opened in its window from a Markdown file is read as the file's preview reads it", async () => {
  const { talk } = talkWithFiles();
  const text = `<!-- c -->\n\n${WIDE}`;
  await open(talk, file(bytes(text)), { ...ANSWERS, openWindow: { is: "opened" } });
  await shows(alone("a.md"));
  await page.until(has(`${CARD} .pd-md-table-open`));
  await page.click(`${CARD} .pd-md-table-open`);
  await waitFor("the window", async () => (await calls(page, "openWindow")).length === 1);
  assert.deepEqual(await calls(page, "openWindow"), [
    { content: { kind: "table", text, piece: 0, size: 14, file: true } },
  ]);
});

// MARK: text and names

test("Markdown is rendered; other text, HTML and SVG are drawn as written, and a hostile name makes no element", async () => {
  const { talk } = talkWithFiles();
  await open(talk, file(bytes("# Title")));
  await shows(alone("a.md"));
  await page.until(`document.querySelector("${CARD} h1")?.textContent === "Title"`);

  const markup = `<svg xmlns="http://www.w3.org/2000/svg"><script>1</script><img src=x></svg>`;
  await page.set(file(bytes(markup)));
  for (const [name, blob] of [
    ["page.html", 0x41],
    ["<img src=x>‮.svg", 0x42],
  ] as const) {
    await view(alone(name, blob));
    await page.until(
      `document.querySelector(".pd-viewer-text")?.textContent === ${literal(markup)}`,
    );
    assert.equal(await count(page, `${BODY} :is(img, script, svg)`), 0);
  }
  assert.match(await read(LINE), /<img src=x>\[U\+202E\]\.svg/);
  assert.equal(await count(page, `${HEAD} img[src="x"]`), 0);
});

test("a file's text writes its direction controls and invisible characters, and keeps CR LF line ends", async () => {
  const { talk } = talkWithFiles();
  await open(talk, file(bytes("ok\u202e\u2066 no\u200bt ok // x\r\n")));
  await shows(alone("a.txt"));
  await page.until(`document.querySelector(".pd-viewer-text") !== null`);
  assert.equal(await read(".pd-viewer-text"), "ok[U+202E][U+2066] no[U+200B]t ok // x\r\n");

  // A piece is cut at a line feed: the CR left at its end is a line end still, not a lone one.
  const long = `${"x".repeat(100)}\r\n`.repeat(700);
  await page.set(file(bytes(long)));
  await view(alone("b.txt", 0x32));
  await page.until(`document.querySelectorAll(".pd-viewer-piece").length > 1`);
  assert.doesNotMatch(await read(".pd-viewer-text"), /U\+000D/);
});

/** A document of about 100 KB, as a long README is: headings, prose, lists, code and a few tables. */
const longDocument = () => {
  const section = (n: number) =>
    `## Part ${n}\n\nA paragraph with **bold**, *emphasis*, \`code\` and [a link](https://example.com/a), long enough to wrap in the card.\n\n- one\n- two\n\n\`\`\`ts\nconst a = ${n};\n\`\`\`\n\n${n % 20 === 0 ? "| a | b |\n|---|---|\n| 1 | 2 |\n\n" : ""}`;
  return `# Title\n\n${Array.from({ length: 600 }, (_, n) => section(n)).join("")}`;
};

/** Opens `what` and answers the milliseconds until the page has drawn `selector`. */
const drawTime = (what: ViewerTarget, selector: string) =>
  page.eval<number>(
    `new Promise((resolve) => { const start = performance.now(); void window.__open(${literal(what)});
      const poll = () => { if (document.querySelector(${literal(selector)})) requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now() - start))); else setTimeout(poll, 2); };
      poll(); })`,
  );

test("a Markdown file of 100 KB is drawn as Markdown, and read once while messages arrive", async (t) => {
  const { talk } = talkWithFiles();
  const source = longDocument();
  assert.ok(source.length > 95_000 && source.length < 130_000, String(source.length));
  await open(talk, file(bytes(source)));
  // The file's bytes are decoded and read as Markdown in one place: a decode counts a reading.
  await page.eval(
    `(() => { const decode = TextDecoder.prototype.decode; window.__readings = 0;
      TextDecoder.prototype.decode = function (data, ...rest) { if (data?.byteLength === ${bytes(source).length}) window.__readings++; return decode.call(this, data, ...rest); }; return true; })()`,
  );
  const ms = await drawTime(alone("long.md"), `${CARD} .pd-md h2`);
  t.diagnostic(`${source.length} bytes of Markdown drawn in ${Math.round(ms)} ms`);
  assert.equal(await count(page, `${BODY} h2`), 600);
  assert.equal(await count(page, `${BODY} table`), 30);
  assert.equal(await count(page, ".pd-viewer-text"), 0);
  const from = talk.views.length;
  talk.said("a message while the file is open");
  await tell(page, delivered(talk, from));
  await page.until(`document.querySelector(".pd-window").textContent.includes("a message while")`);
  await frames(page);
  assert.equal(await page.eval("window.__readings"), 1);
});

test("a hostile Markdown file of 2,500 tables is drawn in good time", async (t) => {
  const { talk } = talkWithFiles();
  // 5,000 pieces, the viewer's bound, each table measuring its columns.
  await open(talk, file(bytes("|a|\n|-|\n|1|\n\n".repeat(2_500))));
  const ms = await drawTime(alone("many.md"), `${CARD} .pd-md table`);
  t.diagnostic(`2,500 tables drawn in ${Math.round(ms)} ms`);
  assert.equal(await count(page, `${BODY} table`), 2_500);
  // A bound against a freeze, far over a slow runner's time: measured one at a time they took 27 s.
  assert.ok(ms < 15_000, `${Math.round(ms)} ms`);
});

test("a long text is all there, laid out a piece at a time", async () => {
  const { talk } = talkWithFiles();
  const lines = Array.from({ length: 400_000 }, (_, n) => `line ${n} of a long log`).join("\n");
  await open(talk, file(bytes(lines)));
  const from = Date.now();
  await shows(alone("long.log"));
  await page.until(has(".pd-viewer-piece"));
  await frames(page);
  const took = Date.now() - from;
  console.log(`# a text of ${lines.length} characters was drawn in ${took} ms`);
  assert.ok(took < 8_000, `${took} ms`);
  assert.equal(
    await page.eval(
      `[...document.querySelectorAll(".pd-viewer-piece")].map((e) => e.textContent).join("\\n").length`,
    ),
    lines.length,
  );
  assert.equal(
    await page.eval(
      `getComputedStyle(document.querySelector(".pd-viewer-piece")).contentVisibility`,
    ),
    "auto",
  );
});

// MARK: Open in a window

const OPEN_WINDOW = `${CARD} .pd-viewer-actions > button:not([aria-label])`;
const disabled = () =>
  page.eval<boolean>(`document.querySelector(${literal(OPEN_WINDOW)}).disabled`);

test("Open in a window gives the window what the card holds, and the card closes", async () => {
  const { talk, bot } = talkWithFiles();
  await open(talk, { openWindow: undefined });
  await openThread(talk);
  await shows(target(talk, bot, 0x23, "report.txt"));
  await page.until(`document.querySelector(${literal(BODY)}).textContent.includes("hello")`);
  assert.equal(await page.text(OPEN_WINDOW), "Open in a window");
  assert.equal(await disabled(), false);
  const [line, sender] = [await read(LINE), await read(`${HEAD} .pd-viewer-sender`)];
  await page.click(OPEN_WINDOW);
  await closed();
  assert.deepEqual(await calls(page, "openWindow"), [
    {
      content: {
        kind: "file",
        channel: CHANNEL_ID,
        thread: keyOf(talk.prompt),
        bot: hexOf(BOT, 32),
        source: {
          is: "sent",
          blob: hexOf(0x23, 32),
          name: "report.txt",
          size: 5,
          type: "text/plain",
          at: talk.message(bot).time,
        },
      },
      held: {
        bytes: bytes("hello"),
        name: "report.txt",
        sender,
        markName: sender,
        isBot: true,
        line,
      },
    },
  ]);
  assert.equal(await count(page, `${PANEL} .pd-thread-head`), 1, "the side column stays");
});

test("while the file is on its way the window cannot be opened", async () => {
  await open(new Talk());
  const root = { device: hexOf(ALICE, 32), name: hexOf(1, 16) };
  await view({ from: "call", channel: CHANNEL_ID, root, bot: hexOf(BOT, 32), path: "/big" });
  await page.until(has(CARD));
  assert.equal(await disabled(), true);
  await page.click(OPEN_WINDOW);
  await frames(page);
  assert.deepEqual(await calls(page, "openWindow"), []);
  assert.equal(await count(page, CARD), 1);
});

test("a window that cannot be opened is told, and the card stays", async () => {
  // With no answer the host refuses the call, as the real one does a window it could not load.
  const { openWindow: _, ...refusing } = FIXTURES;
  await open(new Talk(), {}, ANSWERS, refusing);
  await shows(alone("a.txt"));
  await page.until(`document.querySelector(${literal(BODY)}).textContent.includes("hello")`);
  await page.click(OPEN_WINDOW);
  await page.until(has(DIALOG));
  assert.equal(await read(`${DIALOG} h2`), "The window could not be opened.");
  assert.equal(await read(`${DIALOG} .pd-dialog-body`), "a.txt");
  await page.press("Escape");
  await page.until(gone(DIALOG));
  assert.equal(await count(page, CARD), 1);
});

test("the bar keeps its buttons on one line in the narrowest card with a thread", async () => {
  const { talk, bot } = talkWithFiles();
  await open(talk, file(png(40, 30)));
  await shows(target(talk, bot, 0x23, "report.txt"));
  await page.resize(797, 700);
  await page.until(has(COLUMN));
  await page.until(has(IMG));
  await frames(page);
  const bar = await rect(page, `${CARD} .pd-viewer-bar`);
  for (const selector of [SAVE, OPEN_WINDOW]) {
    const button = await rect(page, selector);
    assert.ok(button.bottom - button.top <= 32, `${selector} ${button.bottom - button.top}`);
    assert.ok(button.left >= bar.left && button.right <= bar.right, `${selector} in the bar`);
  }
  await page.resize(1400, 900);
});

// MARK: Quick Look

test("a PDF is a name card with Quick Look, whose preview closes as the card moves or closes", async () => {
  const { talk, person } = talkWithFiles();
  const pdf = new Uint8Array([37, 80, 68, 70, 0, 1, 2]);
  await open(talk, file(pdf));
  const quickLook = `${CARD} .pd-viewer-other button`;
  await shows(target(talk, person, 0x22, "two.pdf", { type: "application/pdf" }));
  await page.until(has(quickLook));
  assert.equal(await read(`${CARD} .pd-viewer-other`), "two.pdfPDF document · 7 bytesQuick Look");
  assert.deepEqual(await calls(page, "previewFile"), [], "at a press alone");
  await page.press("Left");
  await page.until(`document.querySelector(${literal(LINE)}).textContent.includes("one.png")`);
  assert.deepEqual(await calls(page, "closePreview"), [], "nothing was previewed");
  await page.press("Right");
  await page.until(has(quickLook));
  await page.click(quickLook);
  await waitFor("the preview", async () => (await calls(page, "previewFile")).length === 1);
  assert.deepEqual(await calls(page, "previewFile"), [{ name: "two.pdf", bytes: pdf }]);
  await page.press("Right");
  await waitFor("closed as it moves", async () => (await calls(page, "closePreview")).length === 1);
  await page.press("Left");
  await page.until(has(quickLook));
  await page.click(quickLook);
  await waitFor("again", async () => (await calls(page, "previewFile")).length === 2);
  await page.press("Escape");
  await closed();
  await waitFor(
    "closed with the card",
    async () => (await calls(page, "closePreview")).length === 2,
  );
});

test("a type Quick Look is not given has its name and Save alone", async () => {
  const { talk } = talkWithFiles();
  await open(talk, file(new Uint8Array([0xff, 0xfe, 0x3c, 0, 0x70, 0])));
  for (const [name, blob] of [
    ["page.html", 0x51],
    ["site.webloc", 0x52],
    ["no-extension", 0x53],
  ] as const) {
    await view(alone(name, blob));
    await page.until(
      `document.querySelector(".pd-viewer-other strong")?.textContent === "${name}"`,
    );
    assert.equal(await count(page, `${CARD} .pd-viewer-other button`), 0);
    assert.equal(await read(SAVE), "Save…");
  }
});

test("a preview that cannot be shown is told", async () => {
  const { talk } = talkWithFiles();
  const { previewFile: _, ...refusing } = ANSWERS;
  await open(talk, file(new Uint8Array([0, 1])), refusing);
  await shows(alone("a.zip"));
  await page.until(has(`${CARD} .pd-viewer-other button`));
  await page.click(`${CARD} .pd-viewer-other button`);
  await page.until(has(DIALOG));
  assert.match(await read(DIALOG), /The file could not be previewed\./);
});

// MARK: what closes it

test("a change of the channel on screen closes the card, and the pairing's end too", async () => {
  const talk = new Talk();
  await open(talk);
  const event = linkEvents();
  await tell(
    page,
    event({ is: "add", channel: OTHER }),
    names([
      [CHANNEL_ID, "demo"],
      [OTHER, "other"],
    ]),
  );
  await page.until(has(`.pd-side-list [data-channel="${OTHER}"]`));
  await choose(page, OTHER);
  await shows(alone("a.txt"));
  await tell(page, event({ is: "erase", channel: OTHER }));
  await closed();

  await shows(alone("a.txt"));
  await page.emit("link:phase", { is: "unpaired" });
  await page.until(has(".pd-gate"));
  assert.equal(await count(page, CARD), 0);
  await paired(page);
  await tell(page, delivered(talk));
  await page.until(has(".pd-block"));
  await frames(page);
  assert.equal(await count(page, CARD), 0);
});
