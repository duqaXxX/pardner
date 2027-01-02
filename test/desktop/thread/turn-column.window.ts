/**
 * The column under the bot's avatar in a thread's list, in a real window (#608): the line through the turn, the state marks beside
 * a row, and a text's time on hover. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { bareTime, dateTime } from "../../../app/pages/shared/reading/naming.ts";
import { Talk } from "../conversation/data.ts";
import { ALICE, BOT, keyOf, RAN, type Ref, START } from "../rows/session.ts";
import { computed } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { frames } from "../window/shell.ts";
import { arrives, foldRow, lineRow, list, messageRow } from "./list-page.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(700, 900);
});
after(async () => {
  await page.close();
});

interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

const box = (selector: string) =>
  page.eval<Box>(
    `(() => { const r = document.querySelector(${literal(selector)}).getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; })()`,
  );
const count = (selector: string) =>
  page.eval<number>(`document.querySelectorAll(${literal(selector)}).length`);
/** The middle of a box, from the left edge of the row it stands in. */
const middle = async (row: string, of: string) => {
  const [outer, inner] = [await box(row), await box(`${row} ${of}`)];
  return (inner.left + inner.right) / 2 - outer.left;
};

/** The segment of the turn's line each row of the list draws, in page pixels; none for a row outside the turn. */
const segments = () =>
  page.eval<({ from: number; to: number; x: number; width: string; color: string } | null)[]>(
    `[...document.querySelectorAll(".pd-thread-row[data-row]")].map((row) => {
      const line = getComputedStyle(row, "::before");
      if (line.content === "none") return null;
      const r = row.getBoundingClientRect();
      return { from: r.top + parseFloat(line.top), to: r.bottom - parseFloat(line.bottom),
        x: parseFloat(line.left), width: line.borderLeftWidth, color: line.borderLeftColor };
    })`,
  );

const theme = (name: "light" | "dark") =>
  page.eval(`void (document.documentElement.dataset.theme = ${literal(name)})`);

async function hover(selector: string): Promise<void> {
  const at = await box(selector);
  await page.mouse("move", Math.round(at.left + 4), Math.round((at.top + at.bottom) / 2), {
    button: "none",
  });
  await frames(page);
}

const opacity = (selector: string) => page.style(selector, "opacity");

const where = (talk: Talk) => ({ re: talk.prompt, inThread: true });
const requestRow = (ref: Ref) => `.pd-thread-row[data-request="${keyOf(ref)}"]`;

/** A turn with a text, a failed stretch, a text, a preview, a waiting request and a running call, then a person's words. */
function turn() {
  const talk = new Talk();
  const first = talk.put("text", BOT, { markdown: "Looking." }, { inThread: true });
  const failed = talk.call("Bash: false", { status: "error", kind: "shell" });
  const second = talk.put("text", BOT, { markdown: "It failed, so I write." }, { inThread: true });
  const preview = { title: "Write(a.txt)", summary: "", body: "1 one\n2 two", language: "" };
  talk.line("Write", { preview });
  const running = talk.line("Bash: sleep 60", { status: "in_progress", startedAt: START });
  const request = talk.put(
    "request",
    BOT,
    { at: 0, title: "Allow Bash?", request: {} },
    where(talk),
  );
  const person = talk.put("text", ALICE, { markdown: "go on" }, { inThread: true });
  return { talk, first, failed, second, running, request, person };
}

// MARK: the line

test("the line runs from under the avatar through the whole turn, over every gap, in both themes", async () => {
  const { talk, first, person } = turn();
  await list(page, talk);
  const personLine = `getComputedStyle(document.querySelector(${literal(messageRow(person))}), "::before").content`;
  for (const name of ["light", "dark"] as const) {
    await theme(name);
    const drawn = await segments();
    assert.equal(await page.eval(personLine), "none", "a person's words are no part of the turn");
    const inTurn = drawn.filter((segment) => segment !== null);
    assert.equal(inTurn.length, drawn.length - 1, "every row of the reply, and no other");
    const color = await computed(page, "color", "var(--color-line)");
    for (const segment of inTurn)
      assert.deepEqual([segment.x, segment.width, segment.color], [15, "1px", color]);
    const avatar = await box(`${messageRow(first)} .pd-avatar`);
    const start = inTurn[0]?.from as number;
    assert.ok(
      start >= avatar.bottom && start <= avatar.bottom + 8,
      `${start} under ${avatar.bottom}`,
    );
    // The column's middle is the avatar's.
    assert.ok(Math.abs((avatar.left + avatar.right) / 2 - (avatar.left + 15.5)) <= 1);
    for (const [at, segment] of inTurn.slice(1).entries()) {
      const above = inTurn[at] as { to: number };
      assert.ok(segment.from <= above.to + 0.5, `a break of ${segment.from - above.to} at ${at}`);
    }
  }
  await theme("light");
});

test("a segment that goes on after the owner's message has its line from its own top, under a day word too", async () => {
  for (const later of [0, 86_400_000]) {
    const talk = new Talk();
    talk.part(200, "The first part.");
    const person = talk.typed("and this?");
    const at = talk.position;
    const time = START + at * 1000 + later;
    talk.put(
      "piece",
      BOT,
      { at: 0, markdown: "The second part." },
      { re: [BOT, 200], inThread: true, time },
    );
    await list(page, talk);
    const row = `[data-row="a${at}"]`;
    const above = `document.querySelector(${literal(row)}).previousElementSibling`;
    assert.equal(
      await page.eval(`${above}.className`),
      later === 0 ? "pd-thread-row" : "pd-day",
      `after ${keyOf(person)}`,
    );
    assert.equal(await count(`${row}[data-turn]:not([data-head])`), 1);
    assert.equal(
      await page.eval(`getComputedStyle(document.querySelector(${literal(row)}), "::before").top`),
      "0px",
    );
  }
});

// MARK: the state marks

test("a failed stretch, a request that waits and the running step each wear their mark in the column", async () => {
  const { talk, failed, running, request } = turn();
  await list(page, talk);
  const marked: [string, string, string][] = [
    [foldRow(failed), "failed", ".pd-fold-row"],
    [lineRow(running), "running", ".pd-call-head"],
    [requestRow(request), "waiting", ".pd-request"],
  ];
  assert.equal(await count(".pd-turn-mark"), 3, "and no other row has one");
  for (const name of ["light", "dark"] as const) {
    await theme(name);
    for (const [row, mark, beside] of marked) {
      const selector = `${row} .pd-turn-mark[data-mark="${mark}"]`;
      assert.equal(await count(selector), 1, mark);
      assert.ok(Math.abs((await middle(row, ".pd-turn-mark")) - 16) <= 1, `${mark} in the column`);
      const [at, words] = [await box(selector), await box(`${row} ${beside}`)];
      assert.ok(at.top < words.bottom && at.bottom > words.top, `${mark} beside its row`);
      // A running row says no word, so its spinner is named; any other row's words say what its mark does.
      assert.deepEqual(
        await page.eval(`(({ ariaHidden, ariaLabel, role }) => [ariaHidden, ariaLabel, role])(
          document.querySelector(${literal(selector)}))`),
        mark === "running" ? [null, "Running", "img"] : ["true", null, null],
        mark,
      );
    }
    assert.equal(
      await page.style(`${foldRow(failed)} .pd-turn-mark .pd-call-mark-failed`, "color"),
      await computed(page, "color", "var(--color-del-text)"),
    );
    assert.equal(
      await page.style(`${requestRow(request)} .pd-turn-mark .pd-dot`, "background-color"),
      await computed(page, "background-color", "var(--color-wait-text)"),
    );
    assert.equal(await count(`${lineRow(running)} .pd-turn-mark .pd-spinner`), 1);
    assert.equal(await count(".pd-call .pd-spinner"), 0, "the column says it, not the row");
  }
  await theme("light");
});

test("a mark on the row that opens the reply stands under the avatar, and goes when the step ends well", async () => {
  const talk = new Talk();
  const running = talk.line("Bash: sleep 60", { status: "in_progress", fold: RAN });
  await list(page, talk);
  const avatar = await box(`${lineRow(running)} .pd-avatar`);
  const mark = await box(`${lineRow(running)} .pd-turn-mark`);
  assert.ok(mark.top >= avatar.bottom, `${mark.top} under ${avatar.bottom}`);
  const from = talk.views.length;
  talk.edit(running, "Bash: sleep 60", { fold: RAN });
  await arrives(page, talk, from, foldRow(running));
  assert.equal(await count(".pd-turn-mark"), 0);
});

test("an answered request wears no mark", async () => {
  const talk = new Talk();
  const request = talk.put("request", BOT, { at: 0, title: "Allow?", request: {} }, where(talk));
  await list(page, talk);
  assert.equal(await count(".pd-turn-mark"), 1);
  const from = talk.views.length;
  talk.put("outcome", BOT, { answered: true }, { re: request, inThread: true });
  await arrives(page, talk, from);
  await page.until("document.querySelector('.pd-turn-mark') === null");
});

// MARK: a text's time

test("a text of the bot says its time alone, small and faint, clear of the words, on hover", async () => {
  const { talk, first, second, person, failed } = turn();
  await list(page, talk);
  await page.mouse("move", 690, 890, { button: "none" });
  assert.equal(await count(".pd-turn-text"), 2, "the bot's two texts, nothing else");
  assert.equal(await count(`${messageRow(person)} .pd-turn-text`), 0);
  assert.equal(await count(`${foldRow(failed)} .pd-turn-text`), 0);
  assert.equal(await count(".pd-turn-text button"), 0, "no Copy");
  for (const row of [messageRow(first), messageRow(second)]) {
    assert.equal(await opacity(`${row} .pd-turn-text`), "0", "not until the pointer is over it");
    await hover(`${row} .pd-msg-body`);
    assert.equal(await opacity(`${row} .pd-turn-text`), "0.6");
    assert.ok(Math.abs((await middle(row, ".pd-turn-time")) - 16) <= 1, "in the column");
    assert.equal(await page.style(`${row} .pd-turn-time`, "font-size"), "10px");
    const [at, words] = [await box(`${row} .pd-turn-time`), await box(`${row} .pd-msg-body`)];
    assert.ok(words.left - at.right >= 8, `clear of the text: ${words.left - at.right}`);
  }
  const sent = START + first[1] * 1000;
  assert.equal(await page.text(`${messageRow(first)} .pd-turn-time`), bareTime(sent));
  assert.doesNotMatch(bareTime(sent), /[AP]M/i);
  assert.equal(
    await page.eval(`document.querySelector('${messageRow(first)} .pd-turn-time').title`),
    dateTime(sent),
  );
  // Under the avatar of the row that has one.
  const avatar = await box(`${messageRow(first)} .pd-avatar`);
  assert.ok((await box(`${messageRow(first)} .pd-turn-time`)).top >= avatar.bottom);
});

test("the time of a one-line row is within reach of the pointer, for its tooltip", async () => {
  const talk = new Talk();
  const first = talk.put(
    "text",
    BOT,
    { markdown: "I'll check the files first." },
    { inThread: true },
  );
  const second = talk.put("text", BOT, { markdown: "Done." }, { inThread: true });
  talk.line("Bash: sleep 60", { status: "in_progress", startedAt: START, fold: RAN });
  await list(page, talk);
  for (const row of [messageRow(first), messageRow(second)]) {
    await page.mouse("move", 690, 890, { button: "none" });
    await hover(`${row} .pd-msg-body`);
    const at = await box(`${row} .pd-turn-time`);
    const [x, y] = [Math.round((at.left + at.right) / 2), Math.round(at.bottom - 2)];
    await page.mouse("move", x, y, { button: "none" });
    await frames(page);
    assert.equal(await opacity(`${row} .pd-turn-text`), "0.6", "still shown under the pointer");
    assert.equal(
      await page.eval(`document.elementFromPoint(${x}, ${y}).closest(".pd-turn-time") !== null`),
      true,
    );
  }
});

test("a bot's notice offers no time, and a text of the bot takes the row as a person's does", async () => {
  await page.resize(1400, 900);
  const talk = new Talk();
  talk.put("text", BOT, { say: "notice", markdown: "word ".repeat(300) }, where(talk));
  const text = talk.put("text", BOT, { markdown: "word ".repeat(300) }, { inThread: true });
  const person = talk.put("text", ALICE, { markdown: "word ".repeat(300) }, { inThread: true });
  await list(page, talk, { width: 1200 });
  assert.equal(await count(".pd-turn-text"), 1);
  const wide = async (selector: string) => {
    const at = await box(selector);
    return at.right - at.left;
  };
  const whole = await wide(`${messageRow(person)} .pd-msg-body`);
  assert.ok(whole > 680, `${whole}`);
  assert.equal(await wide(`${messageRow(text)} .pd-msg-body`), whole);
  assert.ok((await wide(".pd-notice > .pd-msg-body")) > 680, "nor is a notice capped");
  await page.resize(700, 900);
});
