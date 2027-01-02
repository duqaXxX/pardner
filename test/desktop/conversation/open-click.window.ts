/**
 * A click on a message that has a thread opens it, in a real window with real mouse input (#599): from the whole block, its text
 * included, never from the name, the avatar or what acts on its own, and never as the end of a drag.
 * The column's harness records each thread the page was told to open. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Fixtures } from "../fake-host.ts";
import { fileView } from "../reading/fixtures.ts";
import { count, rect } from "../rows/page.ts";
import { ALICE, BOT, keyOf, type Ref } from "../rows/session.ts";
import { profile } from "../thread/page.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { frames } from "../window/shell.ts";
import { CHANNEL_ID } from "./data.ts";
import {
  at,
  block,
  column,
  drag,
  emptied,
  inside,
  type Point,
  press,
  selected,
} from "./pointing.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(async () => {
  await page.close();
});

/** A 64 by 32 image: a press can land inside it. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAEAAAAAgCAIAAAAt/+nTAAAAOElEQVR4nO3PsQkAAAzDsPz/dHpFliLwbFCaTBvvu94DAAAAAAAAAAAAAAAAAAAAAAAAAAAAPAQcOkv4asq/aw0AAAAASUVORK5CYII=",
  "base64",
);
const FILES: Fixtures = { fetchFile: { is: "file", bytes: new Uint8Array(PNG) } };

const problems = () => page.eval<string[]>("globalThis.__problems");
const chosen = () => page.eval<{ channel: string; root: string }[]>("globalThis.__chosen");
const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
/** Four paragraphs, so that the block is taller than its avatar. */
const MORE = "alpha one two three.\n\nbravo second paragraph.\n\ncharlie third.\n\ndelta fourth.";
const RICH = "alpha see [docs](https://example.com/x) now\n\n```js\nlet x = 1;\n```\n\nomega";

/** A text of alice's with a reply under it: its block has a thread and a summary. */
function threaded(markdown = MORE) {
  const talk = emptied();
  const said = talk.said(markdown, ALICE);
  talk.put("text", ALICE, { markdown: "Yes." }, { thread: said });
  return { talk, said };
}

/** The thread of `ref` was the one opened, once. */
async function opened(ref: Ref) {
  await page.until("globalThis.__chosen.length >= 1");
  await frames(page);
  assert.deepEqual(await chosen(), [{ channel: CHANNEL_ID, root: keyOf(ref) }]);
}

/** Nothing was opened; a press on the time then opens, so that the block is known to be live. */
async function none(ref: Ref) {
  await frames(page);
  assert.deepEqual(await chosen(), []);
  await press(page, await inside(page, `${block(ref)} .pd-msg-time`));
  await opened(ref);
}

/** The block's text is one short line: a point on the empty space right of it. */
async function rightOfLine(ref: Ref): Promise<Point> {
  const body = await rect(page, `${block(ref)} .pd-msg-body`);
  const line = await at(page, `${block(ref)} .pd-msg-body`, "short");
  assert.ok(body.right - 30 > line.x + 60, "room right of the line");
  return { x: Math.round(body.right - 30), y: line.y };
}

/** Below the avatar in the mark column. */
async function underAvatar(ref: Ref): Promise<Point> {
  const mark = await rect(page, `${block(ref)} .pd-msg-mark`);
  const avatar = await rect(page, `${block(ref)} .pd-avatar`);
  assert.ok(mark.bottom > avatar.bottom + 12, "the column reaches below the avatar");
  return { x: Math.round(mark.left + 8), y: Math.round(mark.bottom - 6) };
}

async function headBlank(ref: Ref): Promise<Point> {
  const head = await rect(page, `${block(ref)} .pd-msg-head`);
  return inside(page, `${block(ref)} .pd-msg-head`, head.width - 20);
}

/** Selects the word `word` of the block's text with a double click: the first click opens the thread. */
async function doubleClick(ref: Ref, word: string) {
  const point = await at(page, `${block(ref)} .pd-msg-body`, word);
  await page.mouse("move", point.x, point.y, { button: "none" });
  for (const clicks of [1, 2]) {
    await page.mouse("down", point.x, point.y, { clicks });
    await page.mouse("up", point.x, point.y, { clicks });
  }
  await page.until(`getSelection().toString().startsWith(${literal(word)})`);
}

// MARK: where a click opens

const AREAS: [string, (ref: Ref) => Promise<Point>][] = [
  ["the text", (ref) => at(page, `${block(ref)} .pd-msg-body`, "alpha")],
  ["the time", (ref) => inside(page, `${block(ref)} .pd-msg-time`)],
  ["the blank part of the header", headBlank],
  ["the mark column under the avatar", underAvatar],
  [
    "the space right of the summary",
    async (ref) => {
      const thread = await rect(page, `${block(ref)} .pd-block-thread`);
      const summary = await rect(page, `${block(ref)} .pd-summary-row`);
      assert.ok(thread.right - 30 > summary.right, "room beside the summary");
      return {
        x: Math.round(thread.right - 30),
        y: Math.round((summary.top + summary.bottom) / 2),
      };
    },
  ],
  [
    "the block's own padding",
    async (ref) => {
      const box = await rect(page, block(ref));
      return { x: Math.round(box.left + 4), y: Math.round((box.top + box.bottom) / 2) };
    },
  ],
];

for (const [where, point] of AREAS)
  test(`a click on ${where} opens the thread`, async () => {
    const { talk, said } = threaded();
    await column(page, talk);
    await press(page, await point(said));
    await opened(said);
    assert.deepEqual(await problems(), []);
  });

test("a click on the empty space right of a short line opens the thread", async () => {
  const { talk, said } = threaded("a short line");
  await column(page, talk);
  await press(page, await rightOfLine(said));
  await opened(said);
});

test("a click on the empty mark column of a joined message opens its thread", async () => {
  const talk = emptied();
  talk.said("one");
  const joined = talk.said(MORE);
  talk.put("text", ALICE, { markdown: "Yes." }, { thread: joined });
  await column(page, talk);
  assert.equal(await count(page, `${block(joined)}[data-joins]`), 1, "precondition: it joins");
  assert.equal(await count(page, `${block(joined)} .pd-avatar`), 0);
  await press(page, await inside(page, `${block(joined)} .pd-msg-mark`, 8));
  await opened(joined);
});

test("the Summary button still opens the thread, once", async () => {
  const { talk, said } = threaded();
  await column(page, talk);
  await page.click(`${block(said)} .pd-summary`);
  await opened(said);
});

// MARK: where it does not

const REFUSED: [string, string, (ref: Ref) => Promise<Point>][] = [
  ["the sender's name", MORE, (ref) => inside(page, `${block(ref)} .pd-msg-name`, 3)],
  ["the avatar", MORE, (ref) => inside(page, `${block(ref)} .pd-avatar`, 8)],
  ["a code block's Copy", RICH, (ref) => inside(page, `${block(ref)} .pd-md-code-head button`, 8)],
];

for (const [where, markdown, point] of REFUSED)
  test(`a click on ${where} opens no thread`, async () => {
    const { talk, said } = threaded(markdown);
    await column(page, talk);
    await press(page, await point(said));
    await none(said);
  });

test("a click on a link asks its own question and opens no thread", async () => {
  const { talk, said } = threaded(RICH);
  await column(page, talk);
  await press(page, await inside(page, `${block(said)} [role="link"]`, 3));
  await page.until(has('[role="alertdialog"]'));
  assert.deepEqual(await chosen(), []);
  await page.press("Escape");
  await page.until(`document.querySelector('[role="alertdialog"]') === null`);
  await none(said);
});

test("a click on a mention opens the thread: it is plain text", async () => {
  const talk = emptied();
  const prompt = talk.prompted("hello there");
  await column(page, talk);
  await press(page, await inside(page, `${block(prompt)} .pd-mention`, 4));
  await opened(prompt);
});

test("a click on an image, or on a file card that cannot be opened, opens no thread", async () => {
  const talk = emptied();
  const photo = talk.put("text", ALICE, { markdown: "look" }, { files: [fileView(7, "a.png")] });
  talk.put("text", ALICE, { markdown: "Yes." }, { thread: photo });
  const paper = talk.put(
    "prompt",
    ALICE,
    { text: "read it" },
    { to: BOT, files: [fileView(8, "a.pdf", "application/pdf", 1500)] },
  );
  await column(page, talk, {}, FILES);
  await page.until(has(`${block(photo)} .pd-files img`));
  assert.equal(await count(page, `${block(paper)} button.pd-file-card`), 0, "a plain div");
  await press(page, await inside(page, `${block(paper)} .pd-file-card`, 8));
  await press(page, await inside(page, `${block(photo)} .pd-files img`, 20));
  await none(photo);
});

test("a click on the offline note opens the thread: it is plain text", async () => {
  const talk = emptied();
  const prompt = talk.prompted("hello");
  talk.put("started", BOT, {}, { re: prompt, thread: prompt });
  await column(page, talk, { present: [] });
  await page.until(has(`${block(prompt)} .pd-note`));
  await press(page, await inside(page, `${block(prompt)} .pd-note`, 4));
  await opened(prompt);
});

test("a click on the status tag and on a word's answer opens no thread", async () => {
  const talk = emptied();
  const prompt = talk.prompted("hello");
  talk.put("started", BOT, {}, { re: prompt, thread: prompt });
  talk.put(
    "state",
    ALICE,
    { state: "verify" },
    { thread: prompt, re: [ALICE, 0xf1], field: { slot: "state", senderKind: "app" } },
  );
  const word = talk.word("!ls");
  talk.under(word, "Bash: ls");
  await column(page, talk, { states: true, present: [] });
  await page.until(has(`${block(prompt)} .pd-state`));
  await page.until(has(`${block(word)} .pd-block-word`));
  await press(page, await inside(page, `${block(prompt)} .pd-state`, 4));
  await press(page, await inside(page, `${block(word)} .pd-block-word`, 4));
  await none(prompt);
});

test("a click on a titled prompt's info icon, on its popover and on Copy inside it opens no thread", async () => {
  const talk = emptied();
  const prompt = talk.prompted("please clean up the export");
  talk.put("title", BOT, { title: "Export cleanup" }, { thread: prompt });
  await column(page, talk);
  await page.until(has(`${block(prompt)} .pd-titled`));
  const original = `${block(prompt)} .pd-original`;
  await press(page, await inside(page, `${block(prompt)} .pd-titled button`, 8));
  await page.until(has(`${original}:popover-open .pd-msg-body`));
  assert.deepEqual(await chosen(), []);
  await press(page, await inside(page, original, 3));
  await press(page, await inside(page, `${original} .pd-original-actions button`, 8));
  await frames(page);
  assert.deepEqual(await chosen(), []);
  await page.until(has(`${original}:popover-open`));
  await page.press("Escape");
  await page.until(`document.querySelector(${literal(`${original}:popover-open`)}) === null`);
  await none(prompt);
});

// MARK: selecting and dragging

for (const [where, target] of [
  ["the mark column under the avatar", underAvatar],
  ["the blank part of the header", headBlank],
  ["the time", (ref: Ref) => inside(page, `${block(ref)} .pd-msg-time`)],
] as const)
  test(`a drag that selects text and ends on ${where} opens nothing and keeps the selection`, async () => {
    const { talk, said } = threaded();
    await column(page, talk);
    const to = await target(said);
    await drag(page, await at(page, `${block(said)} .pd-msg-body`, "bravo", true), to);
    const kept = await selected(page);
    assert.notEqual(kept, "", "the drag selected text");
    await frames(page);
    assert.deepEqual(await chosen(), []);
    assert.equal(await selected(page), kept);
    assert.deepEqual(await problems(), []);
  });

test("a drag that selects nothing and ends on an area that opens opens nothing", async () => {
  const { talk, said } = threaded();
  await column(page, talk);
  // From the time to the header's blank part: the head's text cannot be selected.
  await drag(page, await inside(page, `${block(said)} .pd-msg-time`, 2), await headBlank(said));
  await frames(page);
  assert.equal(await selected(page), "");
  assert.deepEqual(await chosen(), []);
  await none(said);
});

test("a short drag that selects text and ends just outside it opens nothing", async () => {
  const { talk, said } = threaded();
  await column(page, talk);
  const last = await at(page, `${block(said)} .pd-msg-body`, "delta");
  const body = await rect(page, `${block(said)} .pd-msg-body`);
  // Pressed on the last line's lower edge, released 3 pixels below the text: a move of 3, over a target that is not the text.
  const from = { x: last.x, y: Math.round(body.bottom - 2) };
  const to = { x: last.x, y: Math.round(body.bottom + 1) };
  await drag(page, from, to);
  assert.notEqual(await selected(page), "", "the drag selected text");
  await frames(page);
  assert.deepEqual(await chosen(), []);
});

test("a selection made in the text by a double click does not stop a later press on the time or the header", async () => {
  const { talk, said } = threaded();
  await column(page, talk);
  await doubleClick(said, "bravo");
  await page.eval("void (globalThis.__chosen.length = 0)");
  await press(page, await inside(page, `${block(said)} .pd-msg-time`));
  await opened(said);
  await page.eval("void (globalThis.__chosen.length = 0)");
  await press(page, await headBlank(said));
  await opened(said);
});

test("a plain press under the avatar after a selection opens the thread: it only clears the selection", async () => {
  const { talk, said } = threaded();
  await column(page, talk);
  await doubleClick(said, "bravo");
  await page.eval("void (globalThis.__chosen.length = 0)");
  // The column drops a selection when a press begins outside its text (`holdSelection`): the click finds none.
  await press(page, await underAvatar(said));
  assert.equal(await selected(page), "", "the press cleared the selection");
  await opened(said);
});

/** A table of `columns` columns of `cell`, two rows. */
const grid = (columns: number, cell: string) =>
  [0, 1, 2]
    .map(
      (row) =>
        `| ${Array.from({ length: columns }, (_, n) => (row === 1 ? "---" : `${cell}${n}`)).join(" | ")} |`,
    )
    .join("\n");

test("nothing inside a message's block scrolls, so no press lands on a scroll bar that could end in a click", async () => {
  // The block's click has no scroll-bar exclusion: in the column a code block wraps and a table is whole, wrapped or a preview.
  const long = "x".repeat(400);
  const fits = new Set<string>();
  for (const markdown of [
    `\`\`\`js\nlet a = "${long}";\n\`\`\``,
    ...[2, 4, 6, 9].map((columns) => grid(columns, "abcdefghijklmnopqrst")),
    grid(20, "column-"),
  ]) {
    // One message a column: the list draws only the rows in view.
    const { talk, said } = threaded(markdown);
    await column(page, talk);
    await page.until(has(`${block(said)} :is(.pd-md-code, .pd-md-table)`));
    // A table is measured, then drawn as whole, wrapped or a preview.
    await page.until(`document.querySelector(".pd-md-measure") === null`);
    await frames(page);
    for (const fit of await page.eval<string[]>(
      `[...document.querySelectorAll(".pd-md-table")].map((card) => card.className.match(/pd-md-table-(preview|squeezed|whole)/)?.[1] ?? "plain")`,
    ))
      fits.add(fit);
    const scrolling = await page.eval<string[]>(
      `[...document.querySelectorAll(${literal(`${block(said)} *`)})]
        .filter((el) => /auto|scroll/.test(getComputedStyle(el).overflowX + getComputedStyle(el).overflowY)
          && (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight))
        .map((el) => el.className)`,
    );
    assert.deepEqual(scrolling, [], "a box that scrolls inside the block");
  }
  assert.ok(fits.has("preview") && fits.size > 1, `the tables drawn: ${[...fits]}`);
});

// MARK: the other events, and a message with no thread

test("a right click on a message with a thread opens none and pops the menu as before", async () => {
  const { talk, said } = threaded();
  await column(page, talk);
  await page.eval("void (__menus.length = 0)");
  await press(page, await inside(page, `${block(said)} .pd-msg-time`), "right");
  await page.until("__menus.length === 1");
  assert.deepEqual(await chosen(), []);
  await page.eval("void __menus[0].answer(null)");
  await none(said);
});

test("a message with no thread opens nothing and its block shows no pointing hand", async () => {
  const { talk, said } = threaded();
  const alone = talk.said("nobody replied", ALICE);
  await column(page, talk);
  await press(page, await inside(page, `${block(alone)} .pd-msg-time`));
  await press(page, await inside(page, block(alone), 4));
  await frames(page);
  assert.deepEqual(await chosen(), []);
  assert.equal(await page.style(block(alone), "cursor"), "auto");
  assert.equal(await page.style(block(said), "cursor"), "pointer");
});

// MARK: a bot's card

/** A text of the bot's with a reply under it, in a column that has read the bot's profile. */
async function ofBot(description?: string) {
  const talk = emptied();
  const said = talk.said(MORE, BOT);
  talk.put("text", ALICE, { markdown: "Yes." }, { thread: said });
  await column(page, talk);
  const card = description === undefined ? true : { description };
  await page.emit("link:reading", profile("atlas", undefined, undefined, undefined, card));
  await page.until(`document.querySelector(".pd-msg-name").textContent === "atlas"`);
  await frames(page);
  return said;
}

test("a click on a described bot's name or mark opens its card under the mark, and no thread", async () => {
  const said = await ofBot("Writes and checks the docs.");
  const b = block(said);
  const open = `${b} .pd-who-card:popover-open`;
  for (const [what, offset] of [
    [`${b} .pd-msg-name`, 3],
    [`${b} .pd-who-mark`, 8],
  ] as const) {
    assert.equal(await page.style(what, "cursor"), "pointer", what);
    await press(page, await inside(page, what, offset));
    await page.until(has(open));
    assert.equal(await page.text(`${open} .pd-who-card-name`), "atlas");
    assert.equal(await page.text(`${open} .pd-who-card-text`), "Writes and checks the docs.");
    const mark = await rect(page, `${b} .pd-who-mark`);
    const card = await rect(page, open);
    assert.ok(card.top >= mark.bottom, "under the mark");
    assert.ok(Math.abs(card.left - mark.left) < 1, "from the mark's left edge");
    assert.equal((await rect(page, `${open} .pd-avatar`)).width, 64);
    // The name, which the card does not cover, closes it again.
    await press(page, await inside(page, `${b} .pd-msg-name`, 3));
    await page.until(`!${has(open)}`);
    assert.equal(await count(page, `${b} .pd-who-card *`), 0, "nothing drawn while closed");
  }
  // Escape closes it too.
  await press(page, await inside(page, `${b} .pd-msg-name`, 3));
  await page.until(has(open));
  await page.press("Escape");
  await page.until(`!${has(open)}`);
  assert.deepEqual(await chosen(), []);
  assert.deepEqual(await problems(), []);
});

test("a bot with no description has no card, and its name and mark keep the arrow", async () => {
  const b = block(await ofBot());
  assert.equal(await count(page, ".pd-who, .pd-who-card"), 0);
  for (const what of [`${b} .pd-msg-name`, `${b} .pd-avatar`])
    assert.equal(await page.style(what, "cursor"), "auto", what);
});

/** Two prompts to the bot, each with a reply of it under: two lines that show its picture, its profile read. */
async function linesOfBot(description?: string) {
  const talk = emptied();
  const prompts = [talk.prompted("hello"), talk.prompted("again")] as const;
  for (const prompt of prompts)
    talk.put("closing", BOT, { texts: ["Yes."] }, { re: talk.turnOf(prompt), thread: prompt });
  await column(page, talk);
  const card = description === undefined ? true : { description };
  await page.emit("link:reading", profile("atlas", undefined, undefined, undefined, card));
  await page.until(`document.querySelector(".pd-summary").ariaLabel.includes("atlas")`);
  await frames(page);
  return prompts;
}

/** The line's button and its picture, and what a screen reader hears of it. */
const line = async (b: string) => ({
  button: await rect(page, `${b} .pd-summary`),
  picture: await rect(page, `${b} .pd-summary .pd-avatar`),
  replies: await rect(page, `${b} .pd-summary-replies`),
  heard: await page.eval<string>(
    `document.querySelector(${literal(`${b} .pd-summary`)}).ariaLabel`,
  ),
});

test("a click on a described bot's picture in a thread's line opens its card under it, and the rest of the line its thread", async () => {
  const [first, second] = await linesOfBot();
  const plain = await line(block(second));
  assert.equal(await count(page, ".pd-who, .pd-who-card"), 0);
  // The wrapper every line stands in adds nothing to its box.
  assert.deepEqual(await rect(page, `${block(second)} .pd-summary-line`), plain.button);

  await linesOfBot("Writes and checks the docs.");
  assert.deepEqual(await line(block(second)), plain, "the line looks and is heard as before");
  assert.equal(await count(page, "button button"), 0);
  for (const ref of [second, first]) {
    const b = block(ref);
    const mark = `${b} .pd-summary-line .pd-who-mark`;
    const open = `${b} .pd-who-card:popover-open`;
    assert.equal(await page.style(mark, "cursor"), "pointer");
    const picture = await rect(page, `${b} .pd-summary .pd-avatar`);
    assert.deepEqual(await rect(page, mark), picture, "the button is over the picture");
    await press(page, await inside(page, `${b} .pd-summary .pd-avatar`));
    await page.until(has(open));
    assert.equal(await page.text(`${open} .pd-who-card-name`), "atlas");
    assert.equal(await page.text(`${open} .pd-who-card-text`), "Writes and checks the docs.");
    const card = await rect(page, open);
    assert.ok(card.top >= picture.bottom, "under its own line's picture");
    assert.ok(card.top - picture.bottom < 8 && Math.abs(card.left - picture.left) < 1);
    await press(page, await inside(page, `${open} .pd-who-card-text`));
    await page.press("Escape");
    await page.until(`!${has(open)}`);
  }
  assert.deepEqual(await chosen(), [], "no thread from the picture or the card");
  // The mouse's way alone, as a head's mark: the keyboard and a screen reader meet the line's button alone.
  assert.deepEqual(
    await page.eval(
      `(() => { const el = document.querySelector(".pd-summary-line .pd-who-mark");
        return [el.tabIndex, el.ariaHidden]; })()`,
    ),
    [-1, "true"],
  );
  await press(page, await inside(page, `${block(first)} .pd-summary-replies`));
  await opened(first);
  assert.deepEqual(await problems(), []);
});

test("the keyboard's focus stays on a thread's line when its bot's description comes or goes", async () => {
  const [first] = await linesOfBot();
  await page.eval(
    `(() => { globalThis.__line = document.querySelector(${literal(`${block(first)} .pd-summary`)});
      globalThis.__line.focus(); })()`,
  );
  const focused = "document.activeElement === globalThis.__line";
  assert.equal(await page.eval(focused), true);
  for (const [card, marks] of [
    [{ description: "Writes docs." }, 1],
    [true, 0],
  ] as const) {
    await page.emit("link:reading", profile("atlas", undefined, undefined, undefined, card));
    await page.until(
      `document.querySelectorAll(${literal(`${block(first)} .pd-who-mark`)}).length === ${marks}`,
    );
    assert.equal(await page.eval(focused), true, `${marks} marks`);
  }
});

// MARK: the hand

test("the hand shows over what opens the thread, its text included, and the arrow over what does not", async () => {
  const { talk, said } = threaded(RICH);
  const prompt = talk.prompted("hello");
  talk.put("title", BOT, { title: "Titled" }, { thread: prompt });
  await column(page, talk, { present: [] });
  await page.until(has(`${block(prompt)} .pd-titled`));
  await press(page, await inside(page, `${block(prompt)} .pd-titled button`, 8));
  await page.until(has(`${block(prompt)} .pd-original:popover-open`));
  const b = block(said);
  for (const selector of [
    b,
    `${b} .pd-msg-body`,
    `${b} .pd-msg-time`,
    `${b} .pd-msg-head`,
    `${b} .pd-msg-mark`,
    `${b} .pd-block-thread`,
    `${b} [role="link"]`,
    `${b} .pd-summary`,
    `${b} .pd-md-code-head button`,
    `${block(prompt)} .pd-note`,
  ])
    assert.equal(await page.style(selector, "cursor"), "pointer", selector);
  for (const selector of [`${b} .pd-msg-name`, `${b} .pd-avatar`, `${block(prompt)} .pd-original`])
    assert.equal(await page.style(selector, "cursor"), "auto", selector);
});

test("a click with no pointer behind it opens the thread, after a right click and after a press that ended outside the block", async () => {
  const { talk, said } = threaded();
  await column(page, talk);
  // A right click opens a menu, not the thread, and ends in no click: its press must not wait for the next one.
  const head = await headBlank(said);
  await page.mouse("move", head.x, head.y, { button: "none" });
  await page.mouse("down", head.x, head.y, { button: "right" });
  await page.mouse("up", head.x, head.y, { button: "right" });
  await frames(page);
  assert.deepEqual(await chosen(), []);
  // A primary press that ends outside the block gives the block no click, so its press stays: the next click has none of its own.
  const stale = await headBlank(said);
  const box = await rect(page, block(said));
  const away = { x: Math.round(box.left + 4), y: Math.round(box.bottom + 40) };
  assert.equal(
    await page.eval(
      `document.elementFromPoint(${away.x}, ${away.y})?.closest(${literal(block(said))}) ?? null`,
    ),
    null,
    "the release lies outside the block",
  );
  await drag(page, stale, away);
  await frames(page);
  assert.deepEqual(await chosen(), []);
  // What an assistive technology or a script does: a click with no pointer press, at no place the page can compare with the press.
  await page.eval(`void document.querySelector(${literal(`${block(said)} .pd-msg-time`)}).click()`);
  await opened(said);
});
