/**
 * The right click on the column's rows in a real window: where a row is and what its menu holds, what
 * each entry does, and what happens when the native menu answers late. The harness holds each popped menu until the test answers it.
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { refKey } from "../../../app/pages/shared/reading/ids.ts";
import { hexOf } from "../reading/fixtures.ts";
import { ALICE, BOB, BOT, keyOf, RAN } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { calls, frames } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { delivered } from "./data.ts";
import {
  at,
  block,
  body,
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

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;

/** The labels of the menu popped by a right press at `point`. */
async function menu(point: Point): Promise<string[]> {
  await page.eval("void (__menus.length = 0)");
  await press(page, point, "right");
  await page.until("__menus.length === 1");
  return page.eval("__menus[0].items.map((item) => item.label)");
}

/** Answers the menu held with the id of the entry labelled `label`, or with none. */
const answer = (label: string | null) =>
  page.eval(
    `void __menus[0].answer(__menus[0].items.find((item) => item.label === ${literal(label)})?.id ?? null)`,
  );

/** The texts the page asked the host to put on the clipboard. */
const written = async () =>
  (await calls(page, "writeClipboard")).map((argument) => (argument as { text: string }).text);
async function wrote(n = 1) {
  await waitFor("the clipboard's text", async () => (await written()).length >= n);
  return written();
}

const asked = () =>
  page.eval<{ subject: string; targets: { name: string }[]; working: boolean }[]>("__deletions");

/** No menu is popped by a right press at `point`. */
async function none(point: Point) {
  await page.eval("void (__menus.length = 0)");
  await press(page, point, "right");
  await frames(page);
  assert.equal(await page.eval("__menus.length"), 0);
}

const MINE = ["Copy as Markdown", "Delete…"];

/** A message of the person's own and one of another's. */
async function people(markdown = "First paragraph here.\n\nSecond.") {
  const talk = emptied();
  const mine = talk.said(markdown, ALICE);
  const theirs = talk.said("from another", BOB);
  await column(page, talk);
  return { talk, mine, theirs };
}

// MARK: a message's text

test("a right click on a word selects it, and Copy takes it, Copy as Markdown the source", async () => {
  const { mine } = await people("A **strong** word here.");
  assert.deepEqual(await menu(await at(page, body(mine), "strong")), ["Copy", ...MINE]);
  assert.equal(await selected(page), "strong");
  await answer("Copy");
  assert.deepEqual(await wrote(), ["strong"]);
  await menu(await at(page, body(mine), "strong"));
  await answer("Copy as Markdown");
  assert.deepEqual(await wrote(2), ["strong", "A **strong** word here."]);
  assert.equal(await page.eval("__deletions.length"), 0);
});

test("a right click on a selection keeps it, and Copy takes the whole of it", async () => {
  const { mine } = await people();
  await drag(
    page,
    await at(page, body(mine), "paragraph"),
    await at(page, body(mine), "Second", true),
  );
  assert.deepEqual(await menu(await at(page, body(mine), "here")), ["Copy", ...MINE]);
  await answer("Copy");
  assert.deepEqual(await wrote(), ["paragraph here.\n\nSecond"]);
});

test("Copy of a selection across a table's preview takes its rows and nothing of its footer", async () => {
  const columns = Array.from({ length: 20 }, (_, n) => `column-${n}`);
  const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const table = [row(columns), row(columns.map(() => "---")), row(columns)].join("\n");
  const { mine } = await people(`Before\n\n${table}\n\nAfter`);
  await page.until(`document.querySelector(".pd-md-table-preview") !== null`);
  await drag(page, await at(page, body(mine), "Before"), await at(page, body(mine), "After", true));
  assert.deepEqual(await menu(await at(page, body(mine), "After")), ["Copy", ...MINE]);
  await answer("Copy");
  const line = columns.join("\t");
  assert.deepEqual(await wrote(), [`Before\n\n${line}\n${line}\n\nAfter`]);
});

test("the empty room of a short message, its head and its band give its menu with no Copy", async () => {
  const { mine, theirs } = await people();
  const width = await page.eval<number>(`document.querySelector(".pd-list").clientWidth`);
  assert.deepEqual(await menu(await inside(page, body(mine), width - 120)), MINE);
  assert.deepEqual(await menu(await inside(page, `${block(mine)} .pd-msg-head`)), MINE);
  assert.deepEqual(await menu(await inside(page, block(mine), 4)), MINE);
  assert.deepEqual(await menu(await inside(page, block(theirs), width - 8)), ["Copy as Markdown"]);
  await none(await inside(page, ".pd-day", 100));
});

test("a link's menu is the message's own, with no entry of the link", async () => {
  const talk = emptied();
  const link = talk.said("See [the notes](https://example.com/n) now.", BOB);
  const table = talk.said(
    "| Name | Link |\n|---|---|\n| a | [other](https://example.com/n) |",
    BOB,
  );
  await column(page, talk);
  assert.deepEqual(await menu(await at(page, body(link), "notes")), ["Copy", "Copy as Markdown"]);
  assert.deepEqual(await menu(await at(page, body(table), "other")), ["Copy", "Copy as Markdown"]);
  await answer("Copy as Markdown");
  assert.match((await wrote())[0] as string, /^\| Name \| Link \|/);
  assert.equal(await page.eval("document.querySelector('dialog')"), null, "no link is asked");
});

test("a file and an unreadable row offer Copy, of the whole", async () => {
  const talk = emptied();
  const file = talk.put("text", BOT, { markdown: "", title: "notes.txt" });
  const sealed = talk.put("text", BOB, undefined);
  await column(page, talk);
  assert.deepEqual(await menu(await at(page, body(file), "notes")), ["Copy", "Delete…"]);
  assert.deepEqual(await menu(await at(page, body(sealed), "cannot")), ["Copy"]);
  await answer("Copy");
  assert.deepEqual(await wrote(), ["This message cannot be read on this device."]);
});

// MARK: deletion

test("Delete… asks for the message, Delete Thread… for the thread", async () => {
  const talk = emptied();
  const mine = talk.said("mine");
  const prompt = talk.prompted("a session");
  talk.put("started", BOT, {}, { re: prompt });
  await column(page, talk);
  await menu(await at(page, body(mine), "mine"));
  await answer("Delete…");
  await page.until("__deletions.length === 1");
  assert.deepEqual(await menu(await at(page, body(prompt), "session")), [
    "Copy",
    "Copy as Markdown",
    "Delete Thread…",
  ]);
  await answer("Delete Thread…");
  await page.until("__deletions.length === 2");
  assert.deepEqual(
    (await asked()).map((ask) => [ask.subject, ask.targets[0]?.name]),
    [
      ["message", keyOf(mine).slice(64)],
      ["thread", keyOf(prompt).slice(64)],
    ],
  );
  assert.deepEqual(await written(), []);
});

test("the summary row opens the menu of its block's message", async () => {
  const talk = emptied();
  const prompt = talk.prompted("a session");
  talk.put("started", BOT, {}, { re: prompt });
  await column(page, talk);
  assert.deepEqual(await menu(await inside(page, `${block(prompt)} .pd-summary`)), [
    "Copy as Markdown",
    "Delete Thread…",
  ]);
});

// MARK: a late answer

test("a menu answered after its message went does nothing", async () => {
  const { talk, mine } = await people();
  for (const label of ["Copy as Markdown", "Delete…"]) {
    await column(page, talk);
    await menu(await at(page, body(mine), "First"));
    const next = emptied();
    await page.emit("link:reading", { is: "reset" });
    await page.until(`document.querySelector(".pd-block") === null`);
    next.said("another", BOB);
    await page.emit("link:reading", delivered(next));
    await page.until(has(".pd-block"));
    await answer(label);
    await frames(page);
  }
  assert.equal(await page.eval("__deletions.length"), 0);
  assert.deepEqual(await written(), []);
});

test("a deletion chosen late asks what is offered then", async () => {
  const talk = emptied();
  const mine = talk.said("mine");
  await column(page, talk);
  await menu(await at(page, body(mine), "mine"));
  const from = talk.views.length;
  talk.put("text", ALICE, { markdown: "a reply" }, { thread: mine });
  await page.emit("link:reading", delivered(talk, from));
  await page.until(has(`${block(mine)} .pd-summary`));
  await answer("Delete…");
  await page.until("__deletions.length === 1");
  assert.equal(
    (await asked())[0]?.subject,
    "thread",
    "the replies go with it, which the question says",
  );
});

test("a menu closed with no choice does nothing", async () => {
  const { mine } = await people();
  await menu(await at(page, body(mine), "First"));
  await answer(null);
  await frames(page);
  assert.equal(await page.eval("__deletions.length"), 0);
  assert.deepEqual(await written(), []);
});

// MARK: under a typed word

/** A typed word of alice's with two finished calls, an answer, a scheduled run, unreadable messages and a message of the bot under it. */
async function worked() {
  const talk = emptied();
  const word = talk.word("!ls");
  const first = talk.under(word, "Bash(ls one)", { fold: RAN });
  talk.under(word, "Bash(ls two)", { fold: RAN });
  const notice = talk.put(
    "text",
    BOT,
    { markdown: "A notice." },
    { re: talk.turnOf(word), thread: word },
  );
  talk.put("text", BOB, undefined, { re: talk.turnOf(word), thread: word });
  talk.put("text", BOB, undefined, { re: talk.turnOf(word), thread: word });
  talk.put(
    "line",
    BOT,
    { at: 0, title: "Running", status: "complete", scheduledAt: 1_763_999_940_000 },
    { thread: word },
  );
  talk.put(
    "piece",
    BOT,
    { at: 0, markdown: "The **answer** is short" },
    { re: [BOT, 200], thread: word },
  );
  await column(page, talk);
  const row = (selector: string) => `${block(word)} .pd-answered-row${selector}`;
  const answer = row(`[data-answer="${refKey({ device: hexOf(BOT, 32), name: hexOf(200, 16) })}"]`);
  return { talk, word, first, notice, row, answer };
}

test("an answer's segment copies its selection or the whole answer, and deletes the exchange", async () => {
  const { answer: segment } = await worked();
  assert.deepEqual(await menu(await at(page, segment, "short")), ["Copy", ...MINE]);
  await answer("Copy");
  assert.deepEqual(await wrote(), ["short"]);
  // Past the words and inside the text's box, which spans the text's column.
  const room = await inside(page, `${segment} .pd-msg-body`, 500);
  assert.deepEqual(await menu(room), ["Copy", ...MINE], "the selection is still its text's");
  await press(page, await inside(page, ".pd-day", 100));
  assert.deepEqual(await menu(room), MINE, "the room beside it");
  await answer("Copy as Markdown");
  assert.deepEqual(await wrote(2), ["short", "The **answer** is short"]);
  await menu(await at(page, segment, "short"));
  await answer("Delete…");
  await page.until("__deletions.length === 1");
});

test("a fold, a call of an open one and the room beside them offer the exchange's deletion alone", async () => {
  const { row, word } = await worked();
  const fold = row("[data-line]");
  const width = await page.eval<number>(`document.querySelector(".pd-list").clientWidth`);
  assert.deepEqual(await menu(await inside(page, fold, width - 120)), ["Delete…"]);
  await answer("Delete…");
  await page.until("__deletions.length === 1");
  await press(page, await inside(page, `${fold} .pd-fold-row`));
  const step = row("[data-line]:has(> .pd-step)");
  await page.until(has(step));
  assert.deepEqual(await menu(await inside(page, step, 40)), ["Delete…"]);
  assert.equal((await asked())[0]?.targets[0]?.name, keyOf(word).slice(64));
});

test("a message under a word has its own menu; a run's line and unreadable ones have the block's", async () => {
  const { notice, row } = await worked();
  const own = row(`[data-message="${keyOf(notice)}"]`);
  assert.deepEqual(await menu(await at(page, own, "notice")), ["Copy", ...MINE]);
  await answer("Copy as Markdown");
  assert.deepEqual(await wrote(), ["A notice."]);
  const blocks = ["Copy as Markdown", "Delete Thread…"];
  assert.deepEqual(await menu(await inside(page, ".pd-answered-row .pd-note", 20)), blocks);
  assert.deepEqual(await menu(await inside(page, ".pd-answered-row .pd-msg-run", 80)), blocks);
});

test("a call with nothing to offer pops no menu", async () => {
  const talk = emptied();
  const word = talk.put("prompt", BOB, { text: "!ls" }, { to: BOT });
  talk.put(
    "closing",
    BOT,
    { texts: [""], session: false },
    { re: talk.turnOf(word), thread: word },
  );
  talk.under(word, "Bash(ls)");
  await column(page, talk);
  await none(await inside(page, `${block(word)} [data-line]`, 40));
});
