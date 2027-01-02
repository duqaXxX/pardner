/**
 * The thread column's list in a real window: what it draws and in which order, its heads, notices and
 * requests, the slots it keeps for the cards and the pending sends, its menus and copies, text
 * nobody trusted, and that a streamed part renders one row. How it scrolls is `list-scroll.window.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { BOT_ID, Talk } from "../conversation/data.ts";
import { at, copy, drag, inside, type Point, press } from "../conversation/pointing.ts";
import { fileView } from "../reading/fixtures.ts";
import { ALICE, BOB, BOT, keyOf, RAN, READ, START } from "../rows/session.ts";
import { computed } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { EVIL_FIELD, hostileTexts } from "../window/pages/hostile-texts.ts";
import { testPages } from "../window/pages.ts";
import { calls, devices, frames } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { arrives, lineRow, list, messageRow, png, tell } from "./list-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(async () => {
  await page.close();
});

/** A session of the bot the page's device list names `alpha`. */
const session = (): Talk => new Talk();

const texts = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((el) => el.textContent)`,
  );
const count = (selector: string) =>
  page.eval<number>(`document.querySelectorAll(${literal(selector)}).length`);
const width = (selector: string) =>
  page.eval<number>(`document.querySelector(${literal(selector)}).getBoundingClientRect().width`);
const left = (selector: string) =>
  page.eval<number>(`document.querySelector(${literal(selector)}).getBoundingClientRect().left`);
/** What each child of the list says it is, in order. */
const order = () =>
  page.eval<string[]>(
    `[...document.querySelector(".pd-thread-rows").children].map((el) => el.className.split(" ")[0])`,
  );

const inRoot = (selector: string) => `.pd-thread-root ${selector}`;

// MARK: the order

test("the list draws the day, the opening message, the count of replies and the replies", async () => {
  const talk = session();
  talk.answer("Here it is.");
  const reply = `.pd-thread-row[data-answer="${keyOf(talk.turn)}"]`;
  await list(page, talk);
  assert.deepEqual(await order(), ["pd-day", "pd-thread-row", "pd-thread-count", "pd-thread-row"]);
  assert.deepEqual(await texts(".pd-thread-count"), ["1 reply"]);
  assert.deepEqual(await texts(inRoot(".pd-msg-body")), ["@alpha go"]);
  assert.equal(await width(inRoot(".pd-avatar")), 32);
  assert.equal(await count(inRoot(".pd-bot-badge")), 0, "a person");
  assert.deepEqual(await texts(`${reply} .pd-bot-badge`), ["Bot"]);
  assert.equal(await width(`${reply} .pd-avatar`), 32);
  // The opening message is no row the scroll holds.
  assert.equal(await count(".pd-thread-root[data-row]"), 0);

  const from = talk.views.length;
  talk.put("text", ALICE, { markdown: "thanks" }, { inThread: true });
  await arrives(page, talk, from);
  assert.deepEqual(await texts(".pd-thread-count"), ["2 replies"]);
});

test("a thread nothing has answered says no count, and a day word stands at each change of day", async () => {
  const empty = session();
  await list(page, empty);
  assert.deepEqual(await order(), ["pd-day", "pd-thread-row"]);

  const talk = session();
  talk.put(
    "closing",
    BOT,
    { texts: ["next day"] },
    { re: talk.turn, inThread: true, time: START + 86_400_000 },
  );
  await list(page, talk);
  assert.deepEqual(await order(), [
    "pd-day",
    "pd-thread-row",
    "pd-thread-count",
    "pd-day",
    "pd-thread-row",
  ]);
});

test("a thread whose opening message is not held draws its replies alone", async () => {
  const talk = session();
  talk.views.length = 0;
  talk.text("a reply");
  await list(page, talk);
  assert.equal(await count(".pd-thread-root"), 0);
  assert.equal(await count(".pd-thread-count"), 0);
  assert.equal(await count(".pd-thread-row"), 1);
});

test("a reading that starts over empties the list, and its replay draws it again", async () => {
  const talk = session();
  talk.text("a reply");
  await list(page, talk);
  await tell(page, { is: "reset" });
  await page.until(`document.querySelector(".pd-list") === null`);
  await arrives(page, talk, 0, ".pd-thread-row");
});

// MARK: the heads

test("a call's head wears the Bot badge for a bot the app knows nothing of yet", async () => {
  const talk = session();
  const call = talk.line("Bash: ls");
  await list(page, talk);
  const known = devices();
  const rows = known.rows.filter((row) => row.id !== BOT_ID);
  await page.emit("link:devices", { ...known, rows });
  await frames(page);
  assert.deepEqual(await texts(`${lineRow(call)} .pd-bot-badge`), ["Bot"]);
});

test("a bot's reply has one head, with the turn's length, and no word under a headless answer still open", async () => {
  const talk = session();
  const call = talk.line("Bash: ls");
  // The whole answer is the message its parts name: the next but one the talk makes.
  const answer = talk.position + 1;
  talk.part(answer, "The first ");
  await list(page, talk);
  assert.deepEqual(await texts(`${lineRow(call)} .pd-msg-name`), ["alpha"]);
  assert.deepEqual(await texts(`${lineRow(call)} .pd-bot-badge`), ["Bot"]);
  const segment = '[data-row^="a"]';
  assert.equal(await count(`${segment} .pd-msg-head`), 0, "it joins the call's head");
  assert.equal(await count(`${segment} .pd-note`), 0, "the row above the composer says it");

  const from = talk.views.length;
  talk.answer("The first answer.");
  talk.turnEnd("9s");
  await arrives(page, talk, from);
  assert.doesNotMatch((await texts(`${lineRow(call)} .pd-msg-time`))[0] as string, /worked/);
  assert.equal(await count(".pd-msg-head"), 2, "alice's prompt and the bot's reply");
  assert.deepEqual(await texts(".pd-thread-rows > :last-child .pd-note"), ["Worked for 9s"]);
});

/** The colour and the other facts of the line that says a turn's length, and the row it stands in. */
const lengthLine = (selector: string) =>
  page.eval<{
    color: string;
    muted: string;
    size: string;
    select: string;
    cursor: string;
    button: boolean;
    last: boolean;
  }>(
    `(() => {
      const note = document.querySelector(${literal(`${selector} .pd-note`)});
      const probe = document.createElement("i");
      probe.style.color = "var(--color-muted)";
      document.body.append(probe);
      const muted = getComputedStyle(probe).color;
      probe.remove();
      const style = getComputedStyle(note);
      return {
        color: style.color, muted, size: style.fontSize, select: style.userSelect, cursor: style.cursor,
        button: note.closest("button, a, [role=button]") !== null,
        last: note.closest(".pd-thread-row") === document.querySelector(".pd-thread-rows").lastElementChild,
      };
    })()`,
  );

test("the turn's length is a muted line of its own under the turn's last row, never beside a head", async () => {
  const talk = session();
  const call = talk.line("Read: a.txt");
  talk.answer("All done.");
  talk.turnEnd("9s");
  await list(page, talk);
  const end = '[data-row^="w"]';
  assert.deepEqual(await texts(`${end} .pd-note`), ["Worked for 9s"]);
  const line = await lengthLine(end);
  assert.equal(line.color, line.muted);
  assert.equal(line.size, "12px");
  assert.equal(line.select, "none", "not selectable, as the other notes");
  assert.notEqual(line.cursor, "pointer", "not clickable");
  assert.equal(line.button, false);
  assert.ok(line.last, "the last row of the list");
  assert.equal(await count(`${end} .pd-msg-head`), 0, "it has no head of its own");
  assert.doesNotMatch((await texts(".pd-msg-time")).join(" "), /worked/, "no time carries it");
  // It hangs on the text's column, 42 in, as the rows with no head do, under the answer's text.
  assert.equal(await left(`${end} .pd-note`), await left(`${lineRow(call)} .pd-call-head`));
  const above = await page.eval<number>(
    `[...document.querySelectorAll('[data-row^="a"]')].at(-1).getBoundingClientRect().bottom`,
  );
  const under = await page.eval<number>(
    `document.querySelector('${end}').getBoundingClientRect().top`,
  );
  assert.equal(under - above, 12, "as far under the answer as the blocks of a reply stand apart");
});

test("the turn's length shows when a person's message stands inside the turn", async () => {
  const talk = session();
  talk.line("Read: a.txt");
  talk.put("text", ALICE, { markdown: "and one more thing" }, { inThread: true });
  talk.answer("Did both.");
  talk.turnEnd("5s");
  await list(page, talk);
  assert.deepEqual(await texts('[data-row^="w"] .pd-note'), ["Worked for 5s"]);
  assert.doesNotMatch((await texts(".pd-msg-time")).join(" "), /worked/);
});

test("a turn that was stopped draws no length line", async () => {
  const talk = session();
  talk.line("Read: a.txt");
  talk.answer("Half of it.");
  await list(page, talk);
  assert.equal(await count('[data-row^="w"]'), 0);
});

test("an answer still being written has no word beside its head or under its text", async () => {
  const talk = session();
  talk.part(200, "Working on it");
  await list(page, talk);
  const row = '[data-row^="a"]';
  // The head holds the `Bot` badge and the time alone: the row above the composer says the bot works.
  assert.equal(await count(`${row} .pd-msg-head > span`), 2);
  assert.equal(await count(`${row} .pd-note`), 0);
});

test("a message under the same author and day has no head", async () => {
  const talk = session();
  talk.put("text", ALICE, { markdown: "one" }, { inThread: true });
  const second = talk.put("text", ALICE, { markdown: "two" }, { inThread: true });
  await list(page, talk);
  assert.equal(await count(`${messageRow(second)} .pd-msg-head`), 0);
  assert.equal(await count(`${messageRow(second)} .pd-avatar`), 0);
});

test("a person's text and a bot's prose take the row in a thread, and so does the code", async () => {
  const talk = session();
  const long = "word ".repeat(200);
  const mine = talk.put("text", ALICE, { markdown: long }, { inThread: true });
  const theirs = talk.put(
    "text",
    BOT,
    { markdown: `${long}\n\n\`\`\`\ncode\n\`\`\`` },
    { inThread: true },
  );
  await list(page, talk, { width: 1000 });
  assert.ok((await width(`${messageRow(mine)} .pd-msg-body`)) > 800);
  assert.ok((await width(`${messageRow(theirs)} .pd-md p`)) > 800);
  assert.ok((await width(`${messageRow(theirs)} .pd-md-code`)) > 800);
});

/** The top and bottom of the row `selector` names. */
const edges = (selector: string) =>
  page.eval<{ top: number; bottom: number }>(
    `(() => { const r = document.querySelector(${literal(selector)}).getBoundingClientRect();
      return { top: r.top, bottom: r.bottom }; })()`,
  );
/** How far under the row `above` the row `below` stands. */
const apart = async (above: string, below: string) =>
  (await edges(below)).top - (await edges(above)).bottom;

test("the blocks of a reply stand 12 apart, a preview's body 6 under its head, and a message 20 under the one above", async () => {
  const talk = session();
  const reply = (markdown: string) => talk.put("text", BOT, { markdown }, { inThread: true });
  const first = reply("First, I read.");
  const read = talk.line("Read: a.txt");
  const second = reply("Then I wrote.");
  const write = talk.line("Write", {
    preview: {
      title: "Write(a.txt)",
      summary: "Wrote 2 lines",
      body: "1 one\n2 two",
      language: "",
    },
  });
  const third = reply("Done.");
  const person = talk.put("text", ALICE, { markdown: "thanks" }, { inThread: true });
  const again = talk.put("text", ALICE, { markdown: "and more" }, { inThread: true });
  await list(page, talk);
  await page.click(`${lineRow(write)} .pd-call-toggle`);
  await page.until("document.querySelector('.pd-body') !== null");
  await frames(page);
  const row = (ref: [number, number]) => messageRow(ref);
  assert.equal(await apart(row(first), lineRow(read)), 12, "a call under a text");
  assert.equal(await apart(lineRow(read), row(second)), 12, "a text under a call");
  assert.equal(await apart(row(second), lineRow(write)), 12);
  // The line's own box: its head's ground under the pointer reaches 2 past it.
  const head = await edges(`${lineRow(write)} .pd-call`);
  const body = await edges('[data-row="l' + write[1] + '.0"] .pd-body');
  assert.equal(body.top - head.bottom, 6, "the body stands 6 under its head");
  assert.equal(
    await apart('[data-row="l' + write[1] + '.0"]', row(third)),
    12,
    "a text under a body",
  );
  assert.equal(await apart(row(third), row(person)), 20, "a person's message opens a head");
  assert.equal(await apart(row(person), row(again)), 12, "a message under the same author's");
});

test("a call that opens a bot's reply stands 8 under its head", async () => {
  const talk = session();
  const call = talk.line("Bash: ls");
  await list(page, talk);
  const head = await edges(`${lineRow(call)} .pd-msg-head`);
  assert.equal((await edges(`${lineRow(call)} .pd-call`)).top - head.bottom, 8);
});

// MARK: what the bot and the machine say

test("a bot's notice is a compact line with its icon, and a person's text that says it is one is not", async () => {
  const talk = session();
  const where = { re: talk.prompt, inThread: true };
  const stopped = talk.put("text", BOT, { say: "notice", markdown: "Stopped." }, where);
  const done = talk.put("text", BOT, { say: "notice", markdown: "Done with `make`." }, where);
  const forged = talk.put("text", ALICE, { say: "notice", markdown: "I am no notice." }, where);
  await list(page, talk);
  const icon = (row: string) =>
    page.eval(`document.querySelector('${row} .pd-notice svg').dataset.icon`);
  assert.equal(await icon(`[data-notice="${keyOf(stopped)}"]`), "stop");
  assert.equal(await icon(`[data-notice="${keyOf(done)}"]`), "info");
  assert.equal(await count(`[data-notice="${keyOf(done)}"] .pd-msg-body .pd-md-span`), 1);
  assert.equal(await count(`[data-notice] .pd-avatar`), 0);
  assert.equal(await page.style(`[data-notice] .pd-msg-body p`, "font-size"), "13px");
  assert.equal(await count(`${messageRow(forged)} .pd-notice`), 0);
  // On the text's column, past the mark's 32 and its gap of 10.
  assert.equal(
    (await left(`[data-notice="${keyOf(done)}"] .pd-notice`)) - (await left(inRoot(".pd-avatar"))),
    42,
  );
});

test("a scheduled run, and messages this device cannot open, as one and as a count", async () => {
  const talk = session();
  talk.run();
  talk.unreadable(BOB);
  await list(page, talk);
  assert.match(
    (await texts(".pd-thread-row .pd-note"))[0] as string,
    /^Scheduled task started at /,
  );
  assert.deepEqual(await texts(".pd-msg-unreadable"), [
    "This message cannot be read on this device.",
  ]);
  const from = talk.views.length;
  talk.unreadable(BOB);
  await arrives(page, talk, from);
  await page.until(
    `document.querySelector(".pd-msg-run .pd-msg-unreadable")?.textContent === "2 messages cannot be read on this device."`,
  );
  assert.equal(
    (await left(".pd-msg-run .pd-msg-unreadable")) - (await left(inRoot(".pd-avatar"))),
    42,
  );
});

test("a request says where it stands, in its frame, with no button", async () => {
  const talk = session();
  const where = { re: talk.prompt, inThread: true };
  const ask = (title: string) => talk.put("request", BOT, { at: 0, title, request: {} }, where);
  const open = ask("Allow `rm`?");
  const gone = ask("Withdrawn one");
  const done = ask("Answered one");
  const changed = ask("Rewritten one");
  talk.put("outcome", BOT, { withdrawn: true }, { re: gone, inThread: true });
  talk.put("outcome", BOT, { answered: true }, { re: done, inThread: true });
  talk.put(
    "outcome",
    BOT,
    { markdown: "Allowed\nby the terminal" },
    { re: changed, inThread: true },
  );
  await list(page, talk);
  const row = (ref: [number, number]) => `[data-request="${keyOf(ref)}"]`;
  const said = async (ref: [number, number]) => texts(`${row(ref)} .pd-request > *`);
  assert.deepEqual(await said(open), ["Allow `rm`?", "Waiting for you"]);
  assert.deepEqual(await said(gone), ["Withdrawn one", "Withdrawn"]);
  assert.deepEqual(await said(done), ["Answered one", "Answered"]);
  assert.deepEqual(await said(changed), ["Rewritten one", "Allowed\nby the terminal"]);
  assert.equal(await count(".pd-request button"), 0);
  assert.equal(await count(".pd-request[data-open]"), 1);
  const frame = (ref: [number, number]) =>
    page.style(`${row(ref)} .pd-request`, "border-top-color");
  assert.notEqual(await frame(open), await frame(done), "the waiting one is in the waiting red");
  const colour = (token: string) => computed(page, "color", `var(--color-${token})`);
  assert.equal(await frame(open), await colour("wait-text"));
  assert.equal(
    await page.style(`${row(open)} .pd-request`, "background-color"),
    await computed(page, "background-color", "var(--color-wait-soft)"),
  );
  assert.equal(
    await page.style(`${row(open)} .pd-request-state`, "color"),
    await colour("wait-text"),
  );
});

test("a card given for the requests stands in their place, and a pending row after the replies", async () => {
  const talk = session();
  talk.put(
    "request",
    BOT,
    { at: 0, title: "Allow?", request: {} },
    { re: talk.turnOf(talk.prompt), inThread: true },
  );
  await list(page, talk, { card: true, pending: "Sending…" });
  assert.equal(await count(".pd-request"), 0);
  assert.equal(await count("[data-request] .test-card"), 1);
  assert.equal((await order()).at(-1), "test-pending");
  assert.equal(await count(".test-pending[data-row]"), 0);
});

// MARK: the calls

test("calls fold and open, and images come under their call", async () => {
  const talk = session();
  talk.call("Read(a)", {}, READ);
  const second = talk.call("Bash(ls)", {}, RAN);
  const shot = talk.line("Read(shot.png)");
  talk.put(
    "line",
    BOT,
    { at: 0, title: "", status: "complete", of: shot[1].toString(16).padStart(2, "0").repeat(16) },
    { inThread: true, files: [fileView(7, "image-1.png")] },
  );
  await list(page, talk, {}, { fetchFile: { is: "file", bytes: png(200, 100) } });
  assert.deepEqual(await texts(".pd-fold-row bdi"), ["Read 1 file, ran 1 shell command"]);
  assert.equal(await count(".pd-step .pd-call"), 0);
  await page.click(".pd-fold-row");
  await page.until("document.querySelectorAll('.pd-step .pd-call').length === 2");
  // The summary and each step are rows of their own, the summary naming the first step's.
  assert.equal(await count(".pd-thread-row[data-row]:has(.pd-fold)"), 1);
  assert.equal(await count(`${lineRow(second)} .pd-step .pd-call`), 1);
  assert.equal(await count("[data-row] [data-row]"), 0, "no row inside a row");
  // The steps stand a call's gap under their summary and apart, not a reply's blocks' 16.
  const [summary, ...steps] = await page.eval<{ top: number; bottom: number }[]>(
    `[...document.querySelectorAll(".pd-fold-row, .pd-step .pd-call")].map((el) =>
      (({ top, bottom }) => ({ top, bottom }))(el.getBoundingClientRect()))`,
  );
  assert.equal((steps[0]?.top ?? 0) - (summary?.bottom ?? 0), 8);
  assert.equal((steps[1]?.top ?? 0) - (steps[0]?.bottom ?? 0), 8);
  assert.equal(
    await page.eval(
      `document.getElementById(document.querySelector(".pd-fold-row").getAttribute("aria-controls"))
        ?.querySelector(".pd-step .pd-call") != null`,
    ),
    true,
  );
  await page.click(".pd-fold-row");
  await page.until("document.querySelector('.pd-step') === null");
  await page.until("document.querySelector('.pd-thumbs img') !== null");
});

test("a reply's row opens it in place, with or without a way to open a window", async () => {
  const talk = session();
  talk.line("Agent replied", { message: true, output: "The **whole** reply" });
  for (const replies of [false, true]) {
    await list(page, talk, { replies });
    await page.click(".pd-call-toggle");
    await page.until("document.querySelector('.pd-detail-prose strong') !== null");
    assert.equal(await page.eval("__replies.length"), 0);
    await page.click(".pd-call-toggle");
    await page.until("document.querySelector('.pd-detail') === null");
  }
});

test("a queued prompt says so, and one whose bot is offline says that", async () => {
  const talk = session();
  const second = talk.typed("and then this");
  await list(page, talk, { present: [] });
  assert.deepEqual(await texts(`${messageRow(second)} .pd-note`), [
    "alpha is offline. It gets this message when it is back.",
  ]);
  await list(page, talk);
  assert.deepEqual(await texts(`${messageRow(second)} .pd-note`), ["Queued"]);
});

test("with no connection one line says that the details of the copy's steps are on the relay", async () => {
  const talk = session();
  talk.line("Run the tests", { status: "in_progress" }, { alone: true });
  const said = ".pd-thread-rows > .pd-thread-indent > .pd-note";
  await list(page, talk, { light: "unreached" });
  assert.deepEqual(await texts(said), [
    "Not connected. The details of the steps are on the relay.",
  ]);
  await list(page, talk);
  assert.deepEqual(await texts(said), []);
});

// MARK: one row at a time

test("a streamed part renders one row", async () => {
  const talk = session();
  talk.text("before");
  talk.call("Bash(ls)");
  talk.part(200, "The answer ", 0);
  await list(page, talk);
  await page.eval("void (__renders.length = 0)");
  const from = talk.views.length;
  talk.part(200, "grows.", 0);
  await arrives(page, talk, from);
  await page.until(`document.querySelector('[data-row^="a"]').textContent.includes("grows.")`);
  const renders = await page.eval<string[]>("__renders");
  assert.equal(renders.length, 1, renders.join());
  assert.match(renders[0] as string, /^a/);
});

test("long strings with no break keep the column of 320 from scrolling sideways", async () => {
  const talk = session();
  const long = "x".repeat(2_000);
  const where = { re: talk.prompt, inThread: true };
  talk.line(long, { output: long });
  talk.call(long);
  talk.put("text", BOT, { markdown: long }, where);
  talk.put("text", BOT, { say: "notice", markdown: long }, where);
  talk.put("request", BOT, { at: 0, title: long, request: {} }, where);
  const changed = talk.put("request", BOT, { at: 0, title: "x", request: {} }, where);
  talk.put("outcome", BOT, { markdown: long }, { re: changed, inThread: true });
  talk.turnEnd(long);
  await list(page, talk, { width: 320 });
  assert.equal(
    await page.eval(`((l) => l.scrollWidth - l.clientWidth)(document.querySelector(".pd-list"))`),
    0,
  );
});

// MARK: text nobody trusted

test("hostile texts in every field of the list make no element and run nothing", async () => {
  const talk = session();
  const where = { re: talk.prompt, inThread: true };
  const hostile = hostileTexts("http://127.0.0.1:9").slice(0, -1);
  for (const text of hostile.slice(0, 12)) talk.put("text", BOT, { markdown: text }, where);
  talk.put("text", BOT, { say: "notice", markdown: hostile.slice(12).join("\n\n") }, where);
  talk.put("request", BOT, { at: 0, title: EVIL_FIELD, request: {} }, where);
  const changed = talk.put("request", BOT, { at: 0, title: "x", request: {} }, where);
  talk.put("outcome", BOT, { markdown: EVIL_FIELD }, { re: changed, inThread: true });
  talk.line(EVIL_FIELD, { output: EVIL_FIELD, details: EVIL_FIELD });
  talk.turnEnd(EVIL_FIELD);
  await list(page, talk);
  await frames(page);
  assert.equal(await count("#root script, #root iframe, #root object, #root form, #root style"), 0);
  assert.equal(await count("#root img[src]:not([src^='blob:'])"), 0);
  assert.equal(
    await page.eval(
      `[...document.querySelectorAll("*")].filter((el) => el.getAttributeNames().some((n) => n.startsWith("on"))).length`,
    ),
    0,
  );
  assert.deepEqual(await texts(".pd-request-title"), [EVIL_FIELD, "x"]);
  assert.equal(await page.style(".pd-request-title", "unicode-bidi"), "isolate");
  assert.equal(await page.style(".pd-request-state", "unicode-bidi"), "isolate");
  assert.deepEqual(await page.eval("globalThis.__problems"), []);
});

// MARK: the menus

/** The labels of the menu popped by a right press at `point`; none when nothing pops. */
async function menu(point: Point): Promise<string[]> {
  await page.eval("void (__menus.length = 0)");
  await press(page, point, "right");
  await frames(page);
  return page.eval("__menus[0]?.items.map((item) => item.label) ?? []");
}

/** Answers the menu held with the id of the entry labelled `label`. */
const answer = (label: string) =>
  page.eval(
    `void __menus[0].answer(__menus[0].items.find((item) => item.label === ${literal(label)}).id)`,
  );

const written = async () =>
  (await calls(page, "writeClipboard")).map((argument) => (argument as { text: string }).text);

/** A session with every row that has a menu, and those that have none. */
function menued() {
  const talk = session();
  const where = { re: talk.prompt, inThread: true };
  const preview = {
    title: "Update(a)",
    summary: "Added 2 lines",
    body: "+a\n+b",
    language: "diff",
  };
  const call = talk.line("Update(a)", { preview });
  talk.call("Bash(a)");
  talk.put("text", BOT, { markdown: "A **text** of the bot." }, where);
  talk.part(200, "An **answer**");
  const notice = talk.put("text", BOT, { say: "notice", markdown: "Stopped." }, where);
  const request = talk.put("request", BOT, { at: 0, title: "Allow?", request: {} }, where);
  talk.run();
  talk.unreadable(BOB);
  talk.unreadable(BOB);
  return { talk, call, notice, request };
}

test("the menus of a thread: the opening message, a reply, an answer, a call, a fold and a body", async () => {
  const { talk, call } = menued();
  await list(page, talk);
  // A preview's body stands once its line is opened.
  await page.eval(`document.querySelectorAll(".pd-call-toggle").forEach((row) => row.click())`);
  await page.until("document.querySelector('.pd-body') !== null");
  await frames(page);
  assert.deepEqual(await menu(await inside(page, inRoot(".pd-msg-name"), 3)), [
    "Copy as Markdown",
    "Delete Thread…",
  ]);
  assert.deepEqual(await menu(await at(page, '[data-row^="m"] .pd-msg-body', "text")), [
    "Copy",
    "Copy as Markdown",
    "Delete…",
  ]);
  await press(page, await inside(page, inRoot(".pd-msg-name"), 3));
  assert.deepEqual(await menu(await inside(page, '[data-row^="a"] .pd-msg-body', 300)), [
    "Copy as Markdown",
    "Delete…",
  ]);
  // A call's head with the avatar over it, a preview's body and a fold with its calls.
  for (const selector of [
    `${lineRow(call)} .pd-avatar`,
    `${lineRow(call)} .pd-call-head`,
    ".pd-body",
    ".pd-fold-row",
  ])
    assert.deepEqual(await menu(await inside(page, selector, 3)), ["Delete…"], selector);
  await page.click(".pd-fold-row");
  await page.until("document.querySelector('.pd-step .pd-call') !== null");
  await frames(page);
  for (const selector of [".pd-fold-row", ".pd-step .pd-call-head"])
    assert.deepEqual(await menu(await inside(page, selector, 3)), ["Delete…"], selector);
});

test("Status is on the opening message of a thread's own list, and on no other row", async () => {
  const { talk } = menued();
  await list(page, talk);
  await page.eval("void (globalThis.__status = true)");
  assert.deepEqual(await menu(await inside(page, inRoot(".pd-msg-name"), 3)), [
    "Status",
    "Copy as Markdown",
    "Delete Thread…",
  ]);
  assert.deepEqual(await menu(await at(page, '[data-row^="m"] .pd-msg-body', "text")), [
    "Copy",
    "Copy as Markdown",
    "Delete…",
  ]);
  await page.eval("void (globalThis.__status = false)");
});

test("a notice offers Copy of its whole text and the deletion, a request the exchange's alone", async () => {
  const { talk, notice, request } = menued();
  await list(page, talk);
  const point = await at(page, `[data-notice="${keyOf(notice)}"] .pd-msg-body`, "Stopped");
  assert.deepEqual(await menu(point), ["Copy", "Delete…"]);
  await answer("Copy");
  await waitFor("the notice's text", async () => (await written()).length === 1);
  assert.deepEqual(await written(), ["Stopped."]);
  assert.deepEqual(await menu(await inside(page, `[data-request="${keyOf(request)}"]`, 3)), [
    "Delete…",
  ]);
  await answer("Delete…");
  await page.until("__deletions.length === 1");
  assert.equal(await page.eval("__deletions[0].subject"), "thread");
});

test("a run's line, a count of unreadable messages, a day word and the count of replies have no menu", async () => {
  const { talk } = menued();
  await list(page, talk);
  const run = ".pd-thread-row > .pd-thread-indent > .pd-note";
  assert.match((await texts(run))[0] as string, /^Scheduled task/);
  for (const selector of [run, ".pd-msg-run", ".pd-day", ".pd-thread-count"]) {
    await page.eval(`void document.querySelector('${selector}').scrollIntoView()`);
    await frames(page);
    assert.deepEqual(await menu(await inside(page, selector, 3)), [], selector);
  }
});

test("a selection in a notice is copied as its words", async () => {
  const talk = session();
  talk.put("text", BOT, { say: "notice", markdown: "alpha beta gamma" }, { inThread: true });
  await list(page, talk);
  const body = "[data-notice] .pd-msg-body";
  await drag(page, await at(page, body, "beta"), await at(page, body, "gamma", true));
  assert.equal((await copy(page)).text, "beta gamma");
});
