/**
 * The conversation's column as drawn, on a real reading store and real Chromium: the list and its day separators, the
 * blocks and their bands, the notes, the summary row, a prompt drawn as its title, the rows under a typed word, the files
 * and the fault line, and which blocks render when something changes. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Fixtures } from "../fake-host.ts";
import { fileView, hexOf } from "../reading/fixtures.ts";
import { all, count, rect, texts } from "../rows/page.ts";
import { ALICE, BOT, keyOf, type Ref, task } from "../rows/session.ts";
import { contrast, LEAST_CONTRAST, readChip, THEMES } from "../window/chip-colours.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { calls, devices, frames, names } from "../window/shell.ts";
import { BOT_ID, CHANNEL_ID, delivered, Talk } from "./data.ts";
import type { Given } from "./given.ts";
import { copy } from "./pointing.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(async () => {
  await page.close();
});

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

const block = (ref: Ref) => `.pd-block[data-message="${keyOf(ref)}"]`;
const DAY = 86_400_000;

/** The column, with the person's devices read and `talk` delivered, its channel shown. */
async function column(talk: Talk, given: Partial<Given> = {}, fixtures: Fixtures = {}) {
  await page.load("conversation.html", {
    fetchFile: { is: "file", bytes: new Uint8Array(PNG) },
    ...fixtures,
  });
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.emit("link:devices", devices());
  await page.emit("link:reading", delivered(talk));
  await show(given);
  const first = talk.channel.timeline[0];
  if (first !== undefined) await page.until("document.querySelector('.pd-block') !== null");
  await page.eval("document.fonts.ready.then(() => true)");
}

const show = (given: Partial<Given> = {}) =>
  page.eval(`void showColumn(${literal({ channel: CHANNEL_ID, bots: [BOT_ID], ...given })})`);

/** Delivers what the talk made since it held `from` views, and waits for `until`. */
async function more(talk: Talk, from: number, until: string) {
  await page.emit("link:reading", delivered(talk, from));
  await page.until(until);
}

const text = (selector: string) => page.text(selector);
const problems = () => page.eval<string[]>("globalThis.__problems");
const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;

// MARK: the list

test("the channel's own messages stand in order under their day separators", async () => {
  const now = Date.now();
  const fresh = emptied();
  const old = fresh.said("long ago", ALICE, now - 30 * DAY);
  const yesterday = fresh.said("yesterday's", ALICE, now - DAY);
  const today = fresh.said("today's", ALICE, now);
  await column(fresh);
  const days = await texts(page, ".pd-day");
  assert.equal(days.length, 3);
  assert.deepEqual(days.slice(1), ["Yesterday", "Today"]);
  assert.match(days[0] as string, /\d{4}/, "a short date");
  assert.deepEqual(
    await all(page, ".pd-block", "el.dataset.message"),
    [old, yesterday, today].map(keyOf),
  );
  assert.deepEqual(await problems(), []);
});

/** A talk that holds no message yet: the session's own prompt and start are not delivered. */
function emptied(): Talk {
  const talk = new Talk();
  talk.views.length = 0;
  return talk;
}

test("a channel with nothing in it draws no words", async () => {
  const talk = emptied();
  await page.load("conversation.html", {});
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.emit("link:reading", delivered(talk));
  await show();
  await frames(page);
  assert.equal(await text("main"), "");
});

test("a message under its author's own joins it, 4 apart, and others stand 20 apart", async () => {
  const talk = emptied();
  const one = talk.said("one");
  const two = talk.said("two");
  const bob = talk.said("three", 7);
  await column(talk);
  assert.equal(await count(page, `${block(two)} .pd-avatar`), 0, "no mark on the joined one");
  assert.equal(await count(page, `${block(two)} .pd-msg-head`), 0);
  const content = async (ref: Ref) => await rect(page, `${block(ref)} > .pd-msg`);
  const [a, b, c] = [await content(one), await content(two), await content(bob)];
  assert.equal(b.top - a.bottom, 4);
  assert.equal(c.top - b.bottom, 20);
  const day = await rect(page, ".pd-day");
  const list = await rect(page, ".pd-list");
  assert.equal(day.top - list.top, 16, "room under the header before the first");
  assert.equal(a.top - day.bottom, 20);
  assert.equal(a.left - list.left, 20, "the side margin");
});

// MARK: the bands

const band = (ref: Ref) => page.style(block(ref), "background-color");
const token = (name: string) =>
  page.eval<string>(
    `(() => { const p = document.createElement("p"); p.style.color = "var(${name})"; document.body.append(p);
      const c = getComputedStyle(p).color; p.remove(); return c; })()`,
  );
const CLEAR = "rgba(0, 0, 0, 0)";

/** The pointer to the middle of the block of `ref`. */
async function over(ref: Ref) {
  const box = await rect(page, block(ref));
  await page.mouse(
    "move",
    Math.round(box.left + box.width / 2),
    Math.round(box.top + box.height / 2),
    {
      button: "none",
    },
  );
}

test("the band is hover under the pointer and select while the thread is open, which it keeps", async () => {
  const talk = new Talk();
  const said = talk.said("between people", 7);
  await column(talk);
  assert.equal(await band(talk.prompt), CLEAR);
  await over(talk.prompt);
  await page.until(
    `getComputedStyle(document.querySelector(${literal(block(talk.prompt))})).backgroundColor !== "${CLEAR}"`,
  );
  assert.equal(await band(talk.prompt), await token("--color-hover"));
  assert.equal(await band(said), CLEAR);
  await show({ open: keyOf(talk.prompt) });
  await page.until(has(`${block(talk.prompt)}[data-selected]`));
  assert.equal(await band(talk.prompt), await token("--color-select"), "select under the pointer");
  assert.notEqual(await token("--color-select"), await token("--color-hover"));
  assert.equal(await count(page, ".pd-block[data-selected]"), 1);
  await show();
  await page.until(`document.querySelector(".pd-block[data-selected]") === null`);
});

test("the band reaches both edges, 8 above and below, and only the gap above a joined message", async () => {
  const talk = emptied();
  const one = talk.said("one");
  const two = talk.said("two");
  await column(talk);
  const list = await rect(page, ".pd-list");
  for (const [ref, above] of [
    [one, 8],
    [two, 4],
  ] as const) {
    const box = await rect(page, block(ref));
    const content = await rect(page, `${block(ref)} > .pd-msg`);
    assert.equal(box.left, list.left);
    assert.equal(box.right, list.right);
    assert.equal(content.top - box.top, above);
    assert.equal(box.bottom - content.bottom, 8);
  }
});

test("the band moves nothing, and a message whose thread opens stands on its own", async () => {
  const talk = new Talk();
  talk.answer();
  await column(talk);
  const places = () => all(page, ".pd-block *", "JSON.stringify(el.getBoundingClientRect())");
  const before = await places();
  await show({ open: keyOf(talk.prompt) });
  await page.until(has(".pd-block[data-selected]"));
  assert.deepEqual(await places(), before);
});

test("the open thread's message neither joins nor is joined", async () => {
  const talk = emptied();
  const said = talk.said("before");
  const prompt = talk.prompted("go");
  const after = talk.said("after");
  talk.put(1, ALICE, { markdown: "a reply" }, { thread: after });
  await column(talk);
  assert.equal(await count(page, `${block(prompt)}[data-joins]`), 1);
  await show({ open: keyOf(prompt) });
  await page.until(has(`${block(prompt)}[data-selected]`));
  assert.equal(await count(page, ".pd-block[data-joins]"), 0);
  assert.equal(await count(page, `${block(said)}[data-joins]`), 0);
});

test("a code span on the selected band is drawn on surface", async () => {
  const talk = new Talk();
  const prompt = talk.prompted("run `ls` now");
  await column(talk);
  const span = `${block(prompt)} .pd-md-span-ground`;
  assert.equal(await page.style(span, "background-color"), await token("--color-code-inline"));
  await show({ open: keyOf(prompt) });
  await page.until(has(`${block(prompt)}[data-selected]`));
  assert.equal(await page.style(span, "background-color"), await token("--color-surface"));
});

// MARK: the summary row

const SUMMARY = ".pd-summary";

test("the summary says the replies and the last reply, with no box, and opens the thread", async () => {
  const talk = new Talk();
  talk.answer();
  talk.say("title", "ls -la command");
  await column(talk);
  const row = `${block(talk.prompt)} ${SUMMARY}`;
  assert.equal(await text(`${row} .pd-summary-replies`), "1 reply");
  assert.doesNotMatch((await text(row)) as string, /ls -la/, "the message above says the title");
  assert.match((await text(`${row} .pd-summary-last`)) as string, /^Last reply \d\d:\d\d/);
  assert.equal((await rect(page, `${row} .pd-avatar`)).width, 18);
  assert.equal(await page.style(row, "background-color"), CLEAR);
  assert.equal(await page.style(row, "border-top-width"), "0px");
  assert.equal(await count(page, `${row} .pd-pill`), 0, "an idle session writes no state");
  const label = await page.eval<string>(`document.querySelector(${literal(row)}).ariaLabel`);
  assert.match(label, /^ls -la command, .*1 reply, Last reply/);
  const indent =
    (await rect(page, row)).left - (await rect(page, `${block(talk.prompt)} > .pd-msg`)).left;
  assert.equal(indent, 48);
  await page.click(row);
  await page.until("globalThis.__chosen.length === 1");
  assert.deepEqual(await page.eval("globalThis.__chosen"), [
    { channel: CHANNEL_ID, root: keyOf(talk.prompt) },
  ]);
});

test("the open summary draws no label and is as wide as any other", async () => {
  const talk = new Talk();
  talk.answer();
  talk.say("title", "ls -la command");
  await column(talk);
  const width = (await rect(page, SUMMARY)).width;
  const words = await text(SUMMARY);
  assert.equal(await count(page, `${SUMMARY}[aria-current]`), 0);
  await show({ open: keyOf(talk.prompt) });
  await page.until(has(`${SUMMARY}[aria-current="true"]`));
  assert.equal((await rect(page, SUMMARY)).width, width);
  assert.equal(await text(SUMMARY), words);
});

test("a long title wraps inside the column, and a prompt with none keeps its words", async () => {
  const bare = new Talk();
  await column(bare);
  assert.equal(await count(page, ".pd-titled"), 0);
  assert.match((await text(".pd-msg-body")) as string, /^@\S+.*go$/);
  assert.equal(await text(".pd-summary-replies"), "0 replies");
  const long = new Talk();
  long.say("title", "Update the setup guide for the new store folder. ".repeat(8));
  await column(long);
  const box = await rect(page, ".pd-titled");
  assert.ok(box.right <= (await rect(page, ".pd-list")).right - 20, "never past its column");
  assert.ok(box.height > 60, "as many lines as the title needs");
  assert.equal(await page.eval("document.querySelector('.pd-list').scrollWidth <= 800"), true);
});

test("a title is drawn as text", async () => {
  const talk = new Talk();
  talk.say("title", '<img src=x onerror="__pwn(1)">');
  await column(talk);
  assert.equal(await count(page, ".pd-titled img"), 0);
  assert.match((await text(".pd-titled-title")) as string, /<img/);
  assert.deepEqual(await page.eval("globalThis.__hits"), []);
});

// MARK: a prompt drawn as its session's title

test("a prompt whose session has a title is drawn as the title, and its popover holds what was written", async () => {
  const talk = emptied();
  const prompt = talk.put(
    2,
    ALICE,
    { text: "please *clean up* the export" },
    { to: BOT, files: [fileView(8, "a.pdf", "application/pdf", 1500)] },
  );
  await column(talk);
  const at = block(prompt);
  assert.match((await text(`${at} .pd-msg-body`)) as string, /clean up the export/);
  assert.equal(await count(page, `${at} .pd-titled`), 0, "no title yet: the words stand");
  const views = talk.views.length;
  talk.put(1, BOT, { say: "title", markdown: "Export cleanup" }, { thread: prompt });
  await more(talk, views, has(`${at} .pd-titled`));
  assert.equal(await text(`${at} .pd-titled-title`), "Export cleanup");
  assert.equal(await text(`${at} .pd-titled-files`), "1 file");
  // Whom it was asked of, before the title, and the start of what was asked under it, as plain text.
  assert.match((await text(`${at} .pd-titled > .pd-mention:first-child`)) as string, /^@\S+/);
  assert.equal(await text(`${at} .pd-titled-preview`), "please clean up the export");
  assert.doesNotMatch((await text(at)) as string, /\*|a\.pdf/);
  assert.equal(await count(page, `${at} .pd-original *`), 0, "not drawn until it is opened");

  await page.click(`${at} .pd-titled button`);
  await page.until(has(`${at} .pd-original:popover-open .pd-msg-body`));
  const original = `${at} .pd-original`;
  assert.match((await text(`${original} .pd-msg-body`)) as string, /^@\S+.*clean up the export$/);
  assert.equal(await count(page, `${original} .pd-msg-body em`), 1, "its formatting");
  assert.equal(await text(`${original} .pd-file-card`), "a.pdf2 KB");
  const box = await rect(page, original);
  assert.ok(box.width > 300 && box.bottom <= 600, "on screen");
  await page.click(`${original} .pd-original-actions button`);
  await page.until("globalThis.__chosen.length === 0");
  const written = await calls(page, "writeClipboard");
  assert.deepEqual(written, [{ text: "please *clean up* the export" }]);

  await page.press("Escape");
  await page.until(`document.querySelector(${literal(`${original}:popover-open`)}) === null`);
  assert.deepEqual(await problems(), []);
});

test("the title is heavier and larger than the preview under it and the text around it", async () => {
  const talk = emptied();
  const prompt = talk.prompted("please clean up the export");
  talk.put(1, BOT, { say: "title", markdown: "Export cleanup" }, { thread: prompt });
  await column(talk);
  const at = block(prompt);
  const size = async (selector: string) =>
    Number.parseFloat(await page.style(selector, "font-size"));
  assert.equal(await page.style(`${at} .pd-titled-title`, "font-weight"), "600");
  assert.equal(await page.style(`${at} .pd-titled-preview`, "font-weight"), "400");
  assert.ok((await size(`${at} .pd-titled-title`)) > (await size(`${at} .pd-titled-preview`)));
  assert.ok((await size(`${at} .pd-titled-title`)) > (await size(`${at} .pd-titled`)));
});

/** The height of the preview under the prompt `ref`, in its own lines. */
const previewLines = (ref: Ref) =>
  page.eval<number>(
    `(() => { const e = document.querySelector(${literal(`${block(ref)} .pd-titled-preview`)});
      return e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight); })()`,
  );

test("a prompt typed with hard breaks reads as one paragraph, and a list keeps one item a line", async () => {
  const talk = emptied();
  const typed = talk.prompted("Make it\neasier to\nfind a\nsession.");
  talk.put(1, BOT, { say: "title", markdown: "Find a session" }, { thread: typed });
  const listed = talk.prompted("- design\n- tests\n- code\n- docs");
  talk.put(1, BOT, { say: "title", markdown: "Do the list" }, { thread: listed });
  await column(talk);
  assert.equal(
    await text(`${block(typed)} .pd-titled-preview`),
    "Make it easier to find a session.",
  );
  assert.equal(await previewLines(typed), 1);
  assert.equal(await text(`${block(listed)} .pd-titled-preview`), "design\ntests\ncode\ndocs");
  assert.equal(await previewLines(listed), 2, "two items, one a line, and no third line");
});

test("under a title stand at most two lines of the prompt, its blocks as plain text", async () => {
  const talk = emptied();
  const prompt = talk.prompted(
    [
      "# Plan",
      "",
      "1. read the **design**",
      "2. <img src=x> write the `test`",
      "",
      "word ".repeat(400),
    ].join("\n"),
  );
  talk.put(1, BOT, { say: "title", markdown: "Do the plan" }, { thread: prompt });
  await column(talk);
  const preview = `${block(prompt)} .pd-titled-preview`;
  assert.equal(
    ((await text(preview)) as string).split("\n").slice(0, 3).join("\n"),
    "Plan\n1. read the design\n2. <img src=x> write the test",
  );
  assert.equal(await count(page, `${preview} img`), 0);
  assert.equal(await previewLines(prompt), 2);
  assert.equal(await page.style(preview, "-webkit-line-clamp"), "2");
  assert.ok(((await text(preview)) as string).length <= 1000, "not the whole prompt");
});

test("a prompt too long to read as Markdown is marked in its preview as in the message", async () => {
  const talk = emptied();
  const prompt = talk.prompted(`abc\u202Edef ${"word ".repeat(4_000)}`);
  talk.put(1, BOT, { say: "title", markdown: "Long one" }, { thread: prompt });
  await column(talk);
  const shown = (await text(`${block(prompt)} .pd-titled-preview`)) as string;
  assert.ok(shown.startsWith("abc[U+202E]def"), shown.slice(0, 40));
});

test("a copy of a titled message keeps its parts apart and leaves the count of files out", async () => {
  const talk = emptied();
  const prompt = talk.put(
    2,
    ALICE,
    { text: "please clean up" },
    { to: BOT, files: [fileView(8, "a.pdf", "application/pdf", 1500)] },
  );
  talk.put(1, BOT, { say: "title", markdown: "Export cleanup" }, { thread: prompt });
  await column(talk);
  await page.eval(
    `void getSelection().selectAllChildren(document.querySelector(${literal(`${block(prompt)} .pd-titled`)}))`,
  );
  assert.match((await copy(page)).text, /^@\S+ Export cleanup ?\nplease clean up$/);
});

test("a long title starts on the mention's line", async () => {
  const long = new Talk();
  long.say("title", "Update the setup guide for the new store folder. ".repeat(3));
  await column(long);
  const top = (selector: string) =>
    page.eval<number>(`document.querySelector(${literal(selector)}).getClientRects()[0].top`);
  const [mention, title] = [await top(".pd-titled .pd-mention"), await top(".pd-titled-title")];
  assert.ok(Math.abs(mention - title) < 8, `${mention} and ${title}`);
});

/**
 * The lengths of `sentence`, 20 to 200 characters, at which the title's button does not stand on the last line of the title, and those at
 * which the title's last word is split over two lines. The title of the prompt drawn is set in place: its markup and sheet are the
 * column's own, and one layout for each length is what finds a title that ends within a button's width of the end of a line.
 */
const strandedButton = (sentence: string) =>
  page.eval<{ stranded: number[]; split: number[] }>(`(() => {
    const sentence = ${literal(sentence)};
    const title = document.querySelector(".pd-titled-title");
    const button = document.querySelector(".pd-titled button");
    const found = { stranded: [], split: [] };
    for (let n = 20; n <= 200; n++) {
      title.textContent = sentence.slice(0, n).trimEnd();
      const lines = title.getClientRects();
      const last = lines[lines.length - 1];
      const box = button.getBoundingClientRect();
      const middle = box.top + box.height / 2;
      if (middle < last.top || middle > last.bottom) found.stranded.push(n);
      const text = title.firstChild;
      const range = document.createRange();
      range.setStart(text, text.data.lastIndexOf(" ") + 1);
      range.setEnd(text, text.data.length);
      const tops = [...range.getClientRects()].map((rect) => Math.round(rect.top));
      if (new Set(tops).size > 1) found.split.push(n);
    }
    return found;
  })()`);

const SENTENCE =
  "Update the setup guide for the new store folder and check every link in it. ".repeat(3);

test("the title's button stands on the title's last line, for every length of a title", async () => {
  const long = new Talk();
  long.say("title", SENTENCE);
  await column(long);
  assert.deepEqual(await strandedButton(SENTENCE), { stranded: [], split: [] });
});

test("the button stands on the last line of a title that is followed by a count of files", async () => {
  const talk = emptied();
  const prompt = talk.put(
    2,
    ALICE,
    { text: "please clean up" },
    {
      to: BOT,
      files: [
        fileView(8, "a.pdf", "application/pdf", 1500),
        fileView(9, "b.pdf", "application/pdf", 1500),
      ],
    },
  );
  talk.put(1, BOT, { say: "title", markdown: SENTENCE }, { thread: prompt });
  await column(talk);
  assert.equal(await text(`${block(prompt)} .pd-titled-files`), "2 files");
  assert.deepEqual(await strandedButton(SENTENCE), { stranded: [], split: [] });
});

test("the button stands on the last line of a title in a right-to-left script", async () => {
  const hebrew = "עדכן את מדריך ההתקנה לתיקיית החנות החדשה ובדוק כל קישור בו ".repeat(4);
  const long = new Talk();
  long.say("title", hebrew);
  await column(long);
  assert.deepEqual(await strandedButton(hebrew), { stranded: [], split: [] });
});

test("a prompt that only says its title has no second line saying it again", async () => {
  const talk = emptied();
  const prompt = talk.prompted("Issue  567");
  talk.put(1, BOT, { say: "title", markdown: "issue 567" }, { thread: prompt });
  await column(talk);
  assert.equal(await count(page, `${block(prompt)} .pd-titled`), 1);
  assert.equal(await count(page, `${block(prompt)} .pd-titled-preview`), 0);
});

test("a link in the original asks before it opens, and the question outlives the popover", async () => {
  const talk = emptied();
  const prompt = talk.prompted("read https://example.com/notes first");
  talk.put(1, BOT, { say: "title", markdown: "Read the notes" }, { thread: prompt });
  await column(talk);
  await page.click(`${block(prompt)} .pd-titled button`);
  await page.until(has('.pd-original:popover-open [role="link"]'));
  await page.click('.pd-original [role="link"]');
  await page.until(has("dialog[open]"));
  // The question's modal closed the popover; a frame later the question must still stand.
  await frames(page);
  assert.equal(await count(page, "dialog[open]"), 1);
});

test("a prompt of files alone offers no Copy, which would empty the clipboard", async () => {
  const talk = emptied();
  const prompt = talk.put(
    2,
    ALICE,
    { text: "" },
    { to: BOT, files: [fileView(8, "a.pdf", "application/pdf", 1500)] },
  );
  talk.put(1, BOT, { say: "title", markdown: "A document" }, { thread: prompt });
  await column(talk);
  await page.click(`${block(prompt)} .pd-titled button`);
  await page.until(has(".pd-original:popover-open .pd-file-card"));
  assert.equal(await count(page, ".pd-original-actions"), 0);
});

test("a long original scrolls inside its popover", async () => {
  const talk = emptied();
  const prompt = talk.prompted("A line of a long request.\n\n".repeat(60));
  talk.put(1, BOT, { say: "title", markdown: "A long request" }, { thread: prompt });
  await column(talk);
  await page.click(`${block(prompt)} .pd-titled button`);
  await page.until(has(".pd-original:popover-open .pd-msg-body"));
  assert.ok((await rect(page, ".pd-original")).height <= 480);
  assert.equal(
    await page.eval(
      "(() => { const e = document.querySelector('.pd-original'); return e.scrollHeight > e.clientHeight; })()",
    ),
    true,
  );
});

test("the pill says Running, then Waiting for you with its dot", async () => {
  const talk = new Talk();
  talk.typed("more");
  talk.put(3, BOT, {}, { re: [ALICE, talk.position - 1], inThread: true });
  await column(talk);
  assert.equal(await text(`${SUMMARY} .pd-pill`), "Running");
  assert.equal(await count(page, ".pd-dot[data-waiting]"), 0);
  const from = talk.views.length;
  talk.put(
    9,
    BOT,
    { title: "Allow?", request: { type: "permission" } },
    { re: talk.prompt, inThread: true },
  );
  await more(
    talk,
    from,
    `document.querySelector(".pd-summary .pd-pill").textContent === "Waiting for you"`,
  );
  assert.equal((await rect(page, ".pd-dot[data-waiting]")).width, 7);
});

const pill = (ref: Ref) => `${block(ref)} .pd-summary-row .pd-pill`;

test("Running, Waiting for you and the replies have three colours, each readable, in both themes", async () => {
  const talk = emptied();
  const running = talk.prompted("one");
  talk.put(3, BOT, {}, { re: running });
  talk.put(4, BOT, { markdown: "A part" }, { re: [BOT, 200], thread: running });
  const waiting = talk.prompted("two");
  talk.put(3, BOT, {}, { re: waiting });
  const allow = { title: "Allow?", request: { type: "permission" } };
  talk.put(9, BOT, allow, { re: waiting, thread: waiting });
  await column(talk, { opensTasks: true });
  for (const theme of THEMES) {
    await page.eval(`void (document.documentElement.dataset.theme = "${theme}")`);
    assert.equal(await text(pill(running)), "Running");
    assert.equal(await text(pill(waiting)), "Waiting for you");
    const chips = {
      running: await readChip(page, pill(running)),
      waiting: await readChip(page, pill(waiting)),
      replies: await readChip(page, `${block(running)} .pd-summary-replies`),
    };
    for (const [name, chip] of Object.entries(chips)) {
      const ratio = contrast(chip.text, chip.ground);
      assert.ok(ratio >= LEAST_CONTRAST, `${theme}, ${name}: ${ratio.toFixed(2)}:1`);
    }
    for (const [first, second] of [
      ["running", "waiting"],
      ["running", "replies"],
      ["waiting", "replies"],
    ] as const) {
      const apart = chips[first].text.map((c, at) => Math.abs(c - (chips[second].text[at] ?? 0)));
      assert.ok(Math.max(...apart) >= 8, `${theme}: ${first} and ${second} are alike`);
    }
    assert.equal(
      await page.style(pill(running), "background-color"),
      await token("--color-mention-bg"),
      theme,
    );
    assert.equal(await page.style(pill(running), "color"), await token("--color-mention-text"));
    assert.equal(await page.style(pill(waiting), "color"), await token("--color-wait-text"));
    assert.equal(
      await page.style(`${pill(waiting)} .pd-dot`, "background-color"),
      await token("--color-wait-text"),
    );
  }
});

// MARK: the list on Running

const LIST = ".pd-running-list";
const PILL = ".pd-running";
const LIST_OPEN = `document.querySelector("${LIST}:popover-open") !== null`;
const LIST_CLOSED = `document.querySelector("${LIST}:popover-open") === null`;
const opened = () => page.eval<unknown[][]>("globalThis.__askedTasks");
const chosen = () => page.eval<{ root: string }[]>("globalThis.__chosen");

/** The pointer onto `selector` from away, as a hand brings it: the platform's interest begins there. */
async function hover(selector: string) {
  await page.mouse("move", 1, 1, { button: "none" });
  const box = await rect(page, selector);
  const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
  await page.mouse("move", Math.round(x), Math.round(y), { button: "none" });
}

/** The list of the one running session, opened by the pointer. */
async function list() {
  await hover(PILL);
  await page.until(LIST_OPEN);
}

/** A talk whose bot runs an agent and a command, and the rows their lines are drawn in. */
function working() {
  const talk = new Talk();
  const agentRow = `l${talk.position}`;
  const agent = talk.line("Agent", {
    task: true,
    agent: "Verdict on design revision 2",
    agentType: "critical-reviewer",
    status: "in_progress",
    startedAt: Date.now() - 417_000,
  });
  const runRow = `l${talk.position}`;
  const run = talk.line("Run: npm run check", {
    task: true,
    status: "in_progress",
    startedAt: Date.now() - 130_000,
  });
  return { talk, agent, agentRow, run, runRow };
}

test("with the pointer on Running a list shows each task with its name, an agent's task and the time it has run", async () => {
  const { talk } = working();
  await column(talk, { opensTasks: true });
  assert.equal(await count(page, `${SUMMARY} .pd-pill`), 0, "a button of its own");
  assert.equal(await text(PILL), "Running");
  assert.equal(await page.eval(LIST_CLOSED), true);
  await list();
  assert.deepEqual(await texts(page, `${LIST} .pd-task-name`), [
    "critical-reviewer",
    "Run: npm run check",
  ]);
  assert.deepEqual(await texts(page, `${LIST} .pd-task-task`), ["Verdict on design revision 2"]);
  const [first, second] = await texts(page, `${LIST} .pd-task-time`);
  assert.match(first as string, /^[67]m \d\ds$/);
  assert.match(second as string, /^2m \d\ds$/);
  // The agent's time ends its task's line, and the command's its name's.
  const [task, time] = [
    await rect(page, `${LIST} .pd-task-task`),
    await rect(page, `${LIST} .pd-task-time`),
  ];
  assert.ok(Math.abs(task.bottom - time.bottom) <= 2 && task.right <= time.left);
  const run = `${LIST} .pd-task:nth-child(2)`;
  const [name, timed] = [
    await rect(page, `${run} .pd-task-name`),
    await rect(page, `${run} .pd-task-time`),
  ];
  assert.ok(Math.abs(name.bottom - timed.bottom) <= 2 && name.right <= timed.left);
  // Each second.
  await page.until(`document.querySelector("${LIST} .pd-task-time").textContent !== "${first}"`);
  // Under the pill, inside the window.
  const [box, button] = [await rect(page, LIST), await rect(page, PILL)];
  assert.ok(box.top >= button.bottom, "under the pill");
  assert.ok(box.left >= 0 && box.right <= (await page.eval<number>("innerWidth")));
  assert.deepEqual(await problems(), []);
});

test("the Running button is named with its session, which its pill does not show", async () => {
  const { talk } = working();
  await column(talk, { opensTasks: true });
  const label = `document.querySelector("${PILL}").getAttribute("aria-label")`;
  assert.equal(await page.eval(label), "Running, go");
  const from = talk.views.length;
  talk.put(1, BOT, { say: "title", markdown: "Export cleanup" }, { thread: talk.prompt });
  await more(talk, from, `${label} === "Running, Export cleanup"`);
  assert.equal(await text(PILL), "Running");
});

test("under the newest session, at the window's end, the list opens above the pill and stays inside the window", async () => {
  const talk = new Talk();
  talk.answer();
  for (let n = 0; n < 40; n++) talk.said(`message ${n}`);
  const newest = talk.prompted("run the checks");
  talk.put(3, BOT, {}, { re: newest });
  const running = task("Run: npm run check", { task: true, status: "in_progress" });
  talk.put(1, BOT, { say: "task", task: running }, { re: newest, thread: newest });
  await column(talk, { opensTasks: true });
  // The channel opens on its newest message.
  await page.until(
    `document.querySelector(${literal(PILL)}).getBoundingClientRect().bottom <= innerHeight`,
  );
  await list();
  const [box, button] = [await rect(page, LIST), await rect(page, PILL)];
  assert.ok(box.bottom <= button.top, "no room under the pill, so above it");
  assert.ok(box.top >= 0);
});

test("the list closes when the pointer leaves and goes when the session ends", async () => {
  const { talk, agent, run } = working();
  await column(talk, { opensTasks: true });
  await list();
  await page.mouse("move", 1, 1, { button: "none" });
  await page.until(LIST_CLOSED);
  await list();
  const from = talk.views.length;
  talk.edit(agent, "Agent", { task: true, status: "complete" });
  talk.edit(run, "Run: npm run check", { task: true, status: "complete" });
  talk.answer();
  await more(talk, from, `document.querySelector("${LIST}") === null`);
  assert.equal(await count(page, PILL), 0);
});

test("a press on a row of the list asks for the thread at that task's line, and the pill's for the thread", async () => {
  const { talk, runRow } = working();
  await column(talk, { opensTasks: true });
  await list();
  await page.click(`${LIST} .pd-task:nth-child(2)`);
  await page.until(LIST_CLOSED);
  const thread = { channel: CHANNEL_ID, root: keyOf(talk.prompt) };
  assert.deepEqual(await opened(), [
    [thread, { channel: CHANNEL_ID, root: runRow }, { row: runRow, exact: false }],
  ]);
  assert.deepEqual(await chosen(), [], "one opening");
  await page.click(PILL);
  assert.deepEqual(await chosen(), [thread]);
  assert.equal((await opened()).length, 1);
});

test("a session with no task shows its current step, and Working… with none; a press opens the thread", async () => {
  const talk = new Talk();
  await column(talk, { opensTasks: true });
  await list();
  assert.deepEqual(await texts(page, `${LIST} .pd-task`), ["Working…"]);
  const from = talk.views.length;
  talk.line("Bash: make test", { status: "in_progress" });
  await more(talk, from, `document.querySelector("${LIST} .pd-task").textContent !== "Working…"`);
  assert.deepEqual(await texts(page, `${LIST} .pd-task`), ["Bash make test"]);
  const command = `${LIST} .pd-task-subject[data-mono]`;
  assert.match(await page.style(command, "font-family"), /JetBrains Mono/);
  await list();
  await page.click(`${LIST} .pd-task`);
  await page.until(LIST_CLOSED);
  assert.deepEqual(await chosen(), [{ channel: CHANNEL_ID, root: keyOf(talk.prompt) }]);
  assert.deepEqual(await opened(), []);
});

test("no list and no button of its own on the iPhone, for Waiting for you or for Bot offline", async () => {
  const { talk } = working();
  await column(talk);
  assert.equal(await count(page, `${PILL}, ${LIST}`), 0);
  assert.equal(await text(`${SUMMARY} .pd-pill`), "Running");
  await show({ opensTasks: true, present: [], bots: [BOT_ID] });
  await page.until(`document.querySelector(".pd-summary .pd-pill")?.textContent === "Bot offline"`);
  assert.equal(await count(page, `${PILL}, ${LIST}`), 0);
  await show({ opensTasks: true });
  await page.until(has(PILL));
  const from = talk.views.length;
  talk.put(9, BOT, { title: "Allow?", request: { type: "permission" } }, { inThread: true });
  await more(
    talk,
    from,
    `document.querySelector(".pd-summary .pd-pill")?.textContent === "Waiting for you"`,
  );
  assert.equal(await count(page, `${PILL}, ${LIST}`), 0);
});

test("a task's words of markup are text in the list", async () => {
  const talk = new Talk();
  talk.line("Agent", {
    task: true,
    agent: "<img src=x> look\u202E",
    agentType: "<b>type</b>",
    status: "in_progress",
  });
  await column(talk, { opensTasks: true });
  await list();
  assert.deepEqual(await texts(page, `${LIST} .pd-task-name`), ["<b>type</b>"]);
  assert.deepEqual(await texts(page, `${LIST} .pd-task-task`), ["<img src=x> look[U+202E]"]);
  assert.equal(await count(page, `${LIST} :is(img, b)`), 0);
  assert.equal(await count(page, `${LIST} .pd-task-time`), 0, "no start, no time");
});

test("a thread between people has a summary with no mark and no state", async () => {
  const talk = emptied();
  const root = talk.said("lunch?");
  talk.put(1, ALICE, { markdown: "yes" }, { thread: root });
  talk.put(1, ALICE, { markdown: "at one" }, { thread: root });
  await column(talk);
  assert.equal(await text(".pd-summary-replies"), "2 replies");
  assert.equal(await count(page, `${SUMMARY} .pd-avatar, ${SUMMARY} .pd-pill`), 0);
});

// MARK: the notes

test("a prompt with no sign of its bot yet says Started or Interrupted above the summary", async () => {
  const talk = emptied();
  const started = talk.prompted("one");
  talk.put(3, BOT, {}, { re: started });
  const cut = talk.prompted("two");
  talk.put(3, BOT, {}, { re: cut });
  talk.put(6, BOT, {}, { re: cut });
  await column(talk);
  for (const [ref, note] of [
    [started, "Started"],
    [cut, "Interrupted"],
  ] as const) {
    assert.equal(await text(`${block(ref)} .pd-block-thread > .pd-note`), note);
    const above = await rect(page, `${block(ref)} .pd-block-thread > .pd-note`);
    assert.ok(above.bottom <= (await rect(page, `${block(ref)} ${SUMMARY}`)).top);
  }
});

test("the offline line stands under a prompt its offline bot has not taken, the name isolated", async () => {
  const talk = emptied();
  const prompt = talk.prompted("hello");
  await column(talk, { present: [] });
  const note = `${block(prompt)} .pd-msg-column > .pd-note`;
  const named = await text(`${note} bdi`);
  assert.equal(await text(note), `${named} is offline. It gets this message when it is back.`);
  for (const given of [
    { present: [BOT_ID] },
    { present: null },
    { present: [], light: "reconnecting" as const },
    { present: [], bots: [] },
  ]) {
    await show(given);
    await page.until(`document.querySelector(".pd-note") === null`);
    await show({ present: [] });
    await page.until(has(note));
  }
});

// MARK: under a typed word

test("under a typed word stand the thread's rows, 8 apart, each named, with the turn's length", async () => {
  const talk = emptied();
  const bind = talk.put(2, ALICE, { text: "/bind /work/app" }, { to: BOT });
  talk.put(
    1,
    BOT,
    { markdown: "ok", bind: { folder: "/work/app", state: "usable" } },
    { re: bind },
  );
  const word = talk.word("!ls");
  talk.under(word, "Bash: ls", { fold: ["Ran {n} shell command", "Ran {n} shell commands"] });
  talk.under(word, "Bash: pwd", { fold: ["Ran {n} shell command", "Ran {n} shell commands"] });
  talk.under(word, "Read: /work/app/src/a.ts", {
    path: "/work/app/src/a.ts",
    status: "in_progress",
    preview: { title: "Read: /work/app/src/a.ts", summary: "", body: "one\ntwo" },
  });
  talk.put(1, BOT, { markdown: "Done." }, { thread: word });
  talk.put(1, BOT, { say: "turn-end", markdown: "9s" }, { thread: word });
  await column(talk);
  const under = `${block(word)} .pd-answered`;
  assert.equal(await count(page, `${block(word)} ${SUMMARY}`), 0, "a word opens no session");
  assert.equal(await text(`${under} .pd-fold-row bdi`), "Ran 2 shell commands");
  assert.match((await text(`${under} .pd-call-subject`)) as string, /^src\/a\.ts$/);
  const rows = `${under} > .pd-answered-row`;
  // A preview is closed until its row is clicked.
  assert.deepEqual(await all(page, rows, "Object.keys(el.dataset).join()"), [
    "line",
    "line",
    "message",
  ]);
  await page.click(`${under} button.pd-call-toggle`);
  await page.until(has(`${under} .pd-body`));
  assert.deepEqual(await all(page, rows, "Object.keys(el.dataset).join()"), [
    "line",
    "line",
    "line",
    "message",
  ]);
  const answer = await rect(page, under);
  const msg = await rect(page, `${block(word)} > .pd-msg`);
  assert.equal(answer.top - msg.bottom, 10);
  assert.equal(answer.left - msg.left, 48);
  const boxes = await all<{ top: number; bottom: number }>(
    page,
    `${rows} > *`,
    "(({ top, bottom }) => ({ top, bottom }))(el.getBoundingClientRect())",
  );
  const [fold, head, body, said] = boxes as [
    { top: number; bottom: number },
    { top: number; bottom: number },
    { top: number; bottom: number },
    { top: number; bottom: number },
  ];
  assert.equal(head.top - fold.bottom, 8);
  assert.equal(body.top - head.bottom, 6, "a preview's body stands 6 under its head");
  assert.equal(said.top - body.bottom, 8);
  assert.equal(await count(page, `${rows} .pd-msg-head`), 1, "each message draws its head");
  assert.deepEqual(await texts(page, `${under} > .pd-note`), ["Worked for 9s"]);
});

test("a fold under a typed word opens by a click and stays open while more arrives", async () => {
  const talk = emptied();
  const word = talk.word("!ls");
  talk.under(word, "Bash: ls", { fold: ["Ran {n} shell command", "Ran {n} shell commands"] });
  await column(talk);
  await page.click(".pd-fold-row");
  await page.until(has(".pd-step .pd-call"));
  assert.equal(
    await count(page, ".pd-answered-row[data-line]:has(> .pd-step)"),
    1,
    "each call is named",
  );
  const from = talk.views.length;
  talk.under(word, "Bash: pwd", { fold: ["Ran {n} shell command", "Ran {n} shell commands"] });
  await more(talk, from, `document.querySelectorAll(".pd-step .pd-call").length === 2`);
});

test("under a typed word, closing a step opened while it ran leaves its fold open", async () => {
  const talk = emptied();
  const word = talk.word("!ls");
  const fold = ["Ran {n} shell command", "Ran {n} shell commands"];
  const detail = { input: "sleep 60" };
  const running = talk.under(word, "Bash: sleep 60", { status: "in_progress", fold, detail });
  await column(talk);
  await page.click(".pd-answered button.pd-call-head");
  await page.until(has(".pd-detail"));
  const from = talk.views.length;
  const ended = task("Bash: sleep 60", { fold, detail: { ...detail, output: "done" } });
  talk.put(11, BOT, { task: ended }, { re: running, thread: word });
  await more(talk, from, has(".pd-step .pd-detail-output"));
  await page.click(".pd-answered button.pd-call-head");
  await page.until(`!${has(".pd-detail")}`);
  await frames(page);
  assert.equal(await count(page, ".pd-step .pd-call"), 1);
});

test("under a typed word a running call spins in its row, where no column says that it runs", async () => {
  const talk = emptied();
  const word = talk.word("!ls");
  const fold = ["Ran {n} shell command", "Ran {n} shell commands"];
  const running = talk.under(word, "Bash: sleep 60", { status: "in_progress", fold });
  await column(talk);
  const spinner = '.pd-answered .pd-call-head .pd-spinner[aria-label="Running"]';
  assert.equal(await count(page, spinner), 1, "with no time to show too");
  const from = talk.views.length;
  talk.put(11, BOT, { task: task("Bash: sleep 60", { fold }) }, { re: running, thread: word });
  await more(talk, from, `!${has(".pd-answered .pd-call-head .pd-spinner")}`);
});

test("a call's reply length stands on a line of its own, then what became of the prompt", async () => {
  const talk = emptied();
  const told = talk.word("/model");
  talk.put(1, BOT, { markdown: "Opus." }, { thread: told });
  talk.put(1, BOT, { say: "turn-end", markdown: "2s" }, { thread: told });
  const word = talk.word("!sleep 9");
  talk.under(word, "Bash: sleep 9");
  talk.put(1, BOT, { say: "turn-end", markdown: "9s" }, { thread: word });
  const refused = talk.prompted("/nope");
  talk.put(7, BOT, {}, { re: refused });
  const cut = talk.prompted("/half");
  talk.put(5, BOT, { markdown: "", session: false }, { re: cut, thread: cut });
  talk.put(6, BOT, {}, { re: cut });
  const removedRefused = talk.prompted("/gone");
  talk.put(7, BOT, { why: "removed" }, { re: removedRefused });
  const removedCut = talk.prompted("/halted");
  talk.put(5, BOT, { markdown: "", session: false }, { re: removedCut, thread: removedCut });
  talk.put(6, BOT, { why: "removed" }, { re: removedCut });
  await column(talk);
  assert.match(
    (await text(`${block(told)} .pd-answered .pd-msg-time`)) as string,
    /worked for 2s$/,
  );
  assert.equal(await count(page, `${block(told)} .pd-answered > .pd-note`), 0, "beside its time");
  assert.deepEqual(await texts(page, `${block(word)} .pd-answered > .pd-note`), ["Worked for 9s"]);
  assert.deepEqual(await texts(page, `${block(refused)} .pd-answered > .pd-note`), ["Not run"]);
  assert.deepEqual(await texts(page, `${block(cut)} .pd-answered > .pd-note`), ["Interrupted"]);
  assert.deepEqual(await texts(page, `${block(removedRefused)} .pd-answered > .pd-note`), [
    "Not run: the device that sent it was removed.",
  ]);
  assert.deepEqual(await texts(page, `${block(removedCut)} .pd-answered > .pd-note`), [
    "Stopped: the device that started it was removed.",
  ]);
});

test("under a typed word: a run's line, an answer's segment, a run of unreadable and a call's images", async () => {
  const talk = emptied();
  const word = talk.word("/loop");
  talk.put(
    1,
    BOT,
    { say: "run", at: Date.now(), markdown: "Running scheduled task" },
    { thread: word },
  );
  talk.put(4, BOT, { markdown: "A part." }, { re: [BOT, 200], thread: word });
  talk.put(1, ALICE, undefined, { re: word });
  talk.put(1, ALICE, undefined, { re: word });
  const shot = talk.under(word, "Read: shot.png", { path: "/work/shot.png" });
  talk.put(
    1,
    BOT,
    { say: "image", line: hexOf(shot[1], 16) },
    {
      thread: word,
      files: [fileView(7, "image-1.png")],
    },
  );
  await column(talk);
  const under = `${block(word)} .pd-answered`;
  await page.until(has(`${under} .pd-thumbs img`));
  assert.equal(await page.eval(`document.querySelector(".pd-thumbs img").title`), "shot.png");
  const notes = await texts(page, `${under} > .pd-answered-row > .pd-note`);
  assert.match(notes[0] as string, /^Scheduled task started at /);
  assert.equal(await text(`${under} [data-answer] .pd-md`), "A part.");
  assert.equal(await text(`${under} .pd-msg-run`), "2 messages cannot be read on this device.");
  assert.deepEqual(await problems(), []);
});

// MARK: the files

test("a person's image shows under the words, another file is a card, and a bot's file is its body", async () => {
  const talk = emptied();
  const photo = talk.put(1, ALICE, { markdown: "look" }, { files: [fileView(7, "a.png")] });
  const paper = talk.put(
    2,
    ALICE,
    { text: "read it" },
    {
      to: BOT,
      files: [fileView(8, "a.pdf", "application/pdf", 1500)],
    },
  );
  const made = talk.put(1, BOT, { say: "file", title: "report.txt" }, {});
  await column(talk);
  await page.until(has(`${block(photo)} .pd-files img`));
  assert.equal(await text(`${block(paper)} .pd-file-card`), "a.pdf2 KB");
  assert.equal(await text(`${block(made)} .pd-file-card`), "report.txt", "the title with no blob");
  assert.deepEqual(await problems(), []);
});

// MARK: the fault line

test("a faulted channel says so above the list", async () => {
  const talk = new Talk();
  await column(talk);
  assert.equal(await count(page, ".pd-fault"), 0);
  await show({ faulted: true });
  await page.until(has(".pd-fault"));
  assert.equal(
    await text(".pd-fault"),
    "Pardner stopped sending in this channel: the relay answered what it should not.",
  );
  assert.ok((await rect(page, ".pd-fault")).bottom <= (await rect(page, ".pd-list")).top);
});

test("an unreadable channel says so above the list, and a faulted one beside it", async () => {
  const talk = new Talk();
  await column(talk);
  await show({ unreadable: true });
  await page.until(has(".pd-fault"));
  assert.equal(
    await text(".pd-fault"),
    "Pardner could not read this channel: a message in it is not one Pardner can handle. New messages, answers and approvals of its bots are not shown. The other channels are not affected.",
  );
  assert.ok((await rect(page, ".pd-fault")).bottom <= (await rect(page, ".pd-list")).top);
  await show({ unreadable: true, faulted: true });
  await page.until(`document.querySelectorAll(".pd-fault").length === 2`);
  await show({});
  await page.until(`document.querySelector(".pd-fault") === null`);
});

// MARK: the days

// The page's clock a day on, still running: a frozen one would let no wait end. The minute's own reading comes after any wait here.
const tomorrow = () =>
  page.eval(`void (() => { const Real = Date;
    globalThis.Date = class extends Real { constructor(...a) { a.length ? super(...a) : super(Real.now() + ${DAY}); }
      static now() { return Real.now() + ${DAY}; } };
  })()`);

for (const [seen, event] of [
  ["the window's focus", `window.dispatchEvent(new Event("focus"))`],
  ["the page's return to sight", `document.dispatchEvent(new Event("visibilitychange"))`],
] as const)
  test(`the day words follow a change of date at ${seen}`, async () => {
    const talk = emptied();
    talk.said("today's", ALICE, Date.now());
    await column(talk);
    assert.deepEqual(await texts(page, ".pd-day"), ["Today"]);
    await tomorrow();
    await frames(page);
    assert.deepEqual(await texts(page, ".pd-day"), ["Today"], "nothing has told the page");
    await page.eval(`void ${event}`);
    await page.until(`document.querySelector(".pd-day").textContent === "Yesterday"`);
  });

test("and at the minute, with nothing else to tell the page", async () => {
  const talk = emptied();
  talk.said("today's", ALICE, Date.now());
  await page.load("conversation.html", {});
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.eval(
    `void (globalThis.setInterval = (read, ms) => { globalThis.__minute = { read, ms }; return 0; })`,
  );
  await page.emit("link:reading", delivered(talk));
  await show();
  await page.until("globalThis.__minute !== undefined");
  assert.equal(await page.eval("__minute.ms"), 60_000);
  await tomorrow();
  await page.eval("void __minute.read()");
  await page.until(`document.querySelector(".pd-day").textContent === "Yesterday"`);
});

// MARK: what renders

const renders = () => page.eval<string[]>("globalThis.__renders.splice(0)");

test("a streamed part renders one block", async () => {
  const talk = emptied();
  for (let n = 0; n < 5; n++) talk.said(`message ${n}`, n % 2 ? ALICE : 7);
  const prompt = talk.prompted("go");
  talk.put(3, BOT, {}, { re: prompt });
  talk.prompted("another");
  await column(talk);
  await renders();
  const from = talk.views.length;
  talk.put(4, BOT, { markdown: "A part" }, { re: [BOT, 200], thread: prompt });
  await more(
    talk,
    from,
    `document.querySelector(${literal(`${block(prompt)} .pd-summary-replies`)}).textContent === "1 reply"`,
  );
  assert.deepEqual(await renders(), [keyOf(prompt)]);
});

test("a part streamed under a typed word renders that block alone", async () => {
  const talk = emptied();
  talk.said("before");
  const word = talk.word("!ls");
  talk.prompted("after");
  await column(talk);
  await renders();
  const from = talk.views.length;
  talk.put(4, BOT, { markdown: "A part" }, { re: [BOT, 200], thread: word });
  await more(talk, from, has(`${block(word)} [data-answer]`));
  assert.deepEqual(await renders(), [keyOf(word)]);
});

test("a new name redraws its blocks and no other", async () => {
  const talk = emptied();
  const mine = talk.said("mine", ALICE);
  const bob = talk.said("his", 7);
  await column(talk);
  await renders();
  await page.emit("link:reading", names([], "Alice"));
  await page.until(
    `document.querySelector(${literal(`${block(mine)} .pd-msg-name`)}).textContent === "Alice"`,
  );
  assert.deepEqual(await renders(), [keyOf(mine)]);
  await page.emit("link:devices", { ...devices(), notes: { [hexOf(7, 32)]: { name: "bobby" } } });
  await page.until(
    `document.querySelector(${literal(`${block(bob)} .pd-msg-name`)}).textContent === "bobby"`,
  );
  assert.deepEqual(await renders(), [keyOf(bob)]);
});

test("a bot's new name redraws the prompts that mention it", async () => {
  const talk = emptied();
  const said = talk.said("no bot here", 7);
  const prompt = talk.prompted("go");
  await column(talk);
  await renders();
  await page.emit("link:devices", { ...devices(), notes: { [BOT_ID]: { name: "mini" } } });
  await page.until(`document.querySelector(".pd-mention")?.textContent === "@mini"`);
  assert.deepEqual(await renders(), [keyOf(prompt)], `not ${keyOf(said)}`);
});

test("the same reading and the same day render no block", async () => {
  const talk = new Talk();
  await column(talk);
  await renders();
  await page.eval(`void window.dispatchEvent(new Event("focus"))`);
  await page.eval(`void document.dispatchEvent(new Event("visibilitychange"))`);
  await show({ light: "reconnecting" });
  await frames(page);
  assert.deepEqual(await renders(), []);
});
