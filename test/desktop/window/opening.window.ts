/**
 * The opening of a result (#110, W3b and W3c) on the app's own page: a click on a result shows its channel, loads its pages down to the message, brings the row
 * to the top of the list and marks it for a moment; a hit the conversation does not draw opens at the row before it; a hit in a thread loads the thread and opens it in the side column
 * at its row (a typed word's, in the conversation at its block). The link holds the channels' messages in pages (the fake host's
 * `history:page` is answered by hand, one page at a time), so what loads, and when, is the test's. Synthetic content. The runner has Reduce Motion on: the mark is asserted as the class
 * the row carries and its removal, not as an animation.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fromHex, type Hex } from "../../../app/pages/shared/reading/ids.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import type { Fixtures } from "../fake-host.ts";
import { ofCopy } from "../reading/fixtures.ts";
import { delivered as deliver, row as viewOf } from "../reading/history-rig.ts";
import { linkEvents } from "../reading/sidebar-link.ts";
import { COMMAND } from "../requests/rig.ts";
import { A, ALICE, type Ask, B, batch, hit, nameOf } from "../search/rig.ts";
import { focusOn } from "./components.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import { barInput } from "./search-ids.ts";
import { arrived, calls, devices, names, open, openedOn, paired, tell } from "./shell.ts";
import { waitFor } from "./wait.ts";

let page: Page;
// The Mac that runs the tests may say Reduce Motion, as a CI runner does: each case states which it wants. The page has it on; the case of the animation opens its own.
before(async () => {
  page = await openPage({ switches: ["--force-prefers-reduced-motion"] });
});
after(() => page.close());

const BOT_ID: Hex = "03".repeat(32);
const BOT = 3;
/** The session thread of the tests, rooted at position 2, and the typed word's, rooted at 44: their messages arrive when the thread's page is answered. */
const ROOT = { device: ALICE, name: nameOf(2) };
const WORD = { device: ALICE, name: nameOf(44) };
/** A session thread of the channel B, rooted at 31. */
const ROOT_B = { device: ALICE, name: nameOf(31) };
/** The starts of the session's turn and of the word's, which the bot's items of them name. */
const START = { device: BOT_ID, name: nameOf(5) };
const WORD_START = { device: BOT_ID, name: nameOf(45) };
/** A message a run finds in the channel's list, and one in a thread: a message of the bot unless it says otherwise. */
const chit = (p: number, channel = A) => hit(p, { channel, snippet: `alpha number ${p}` });
const thit = (
  p: number,
  snippet: string,
  over: { row?: RowName; thread?: typeof ROOT; sender?: Hex; channel?: Hex } = {},
) => {
  const { thread = ROOT, sender = BOT_ID, ...rest } = over;
  return hit(p, {
    ...rest,
    sender,
    key: sender + nameOf(p),
    thread: thread.device + thread.name,
    snippet,
  });
};
const CALL = {
  title: "Bash: ls",
  status: "complete",
  details: null,
  output: null,
  task: false,
  message: false,
  calls: 0,
  preview: null,
  startedAt: null,
};
/** What the run finds: the messages the tests open. 77 has no message in the channel's list. */
const LIST = [
  chit(75),
  chit(77),
  chit(70),
  chit(50),
  chit(25),
  chit(10),
  chit(20, B),
  // The thread: a text the bot took back (3, which the thread draws no row for), a reply (6), an answer of two texts (12), a request (11).
  thit(3, "alpha text taken back"),
  thit(6, "alpha reply six", { row: "prompt", sender: ALICE }),
  thit(12, "alpha first alpha second", { row: "closing" }),
  thit(11, "alpha allow?", { row: "request" }),
  // A call that `foldedViews` folds with another.
  thit(14, "Bash: grep alpha src", { row: "line" }),
  // The word: the bot's answer to it.
  thit(46, "alpha word answer", { row: "closing", thread: WORD }),
  // A reply of a thread of the other channel.
  thit(33, "alpha reply of the other channel", {
    channel: B,
    row: "prompt",
    thread: ROOT_B,
    sender: ALICE,
  }),
];
const SEARCH: Fixtures = {
  searchOpen: { is: "asked" },
  searchStop: undefined,
  floor: 100,
};
const CLEAR = "rgba(0, 0, 0, 0)";
const BACK = ".pd-results-back";
const LIST_OF_ROWS = "#pd-conversation .pd-list";
/** A message taller than the list: forty paragraphs. */
const TALL = Array.from({ length: 40 }, (_, at) => `paragraph ${at}`).join("\n\n");

const key = (position: number) => `${ALICE}${nameOf(position)}`;
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, at) => from + at);

/** A message of the channel as the link delivers it, named as the candidate of its position names it. */
const view = (channel: Hex, position: number) => ({
  ...viewOf(channel, position, {
    content: { markdown: position === 70 ? TALL : `message ${position}` },
  }),
  name: fromHex(nameOf(position)),
});

/** A message of a thread as the link delivers it, named as the candidate of its position names it. */
const threaded = (position: number, over: Parameters<typeof viewOf>[2], channel: Hex = A) => ({
  ...viewOf(channel, position, over),
  name: fromHex(nameOf(position)),
});
/** The session thread whole: its prompt, a text the bot took back, the reply, an answer in two parts around a call and its whole, a request, and replies that fill the list. */
const sessionViews = () => [
  threaded(2, { row: "prompt", to: BOT, content: { text: "begin work" } }),
  threaded(3, {
    row: "text",
    sender: BOT,
    thread: ROOT,
    content: { markdown: "alpha text taken back" },
  }),
  threaded(4, {
    row: "change",
    sender: BOT,
    thread: ROOT,
    re: { device: BOT_ID, name: nameOf(3) },
    content: { withdrawn: true },
  }),
  threaded(5, { row: "started", sender: BOT, re: ROOT, thread: ROOT, content: {} }),
  threaded(6, { row: "prompt", to: BOT, thread: ROOT, content: { text: "alpha reply six" } }),
  threaded(7, {
    row: "piece",
    sender: BOT,
    re: START,
    thread: ROOT,
    content: { at: 0, markdown: "alpha first " },
  }),
  threaded(8, {
    row: "line",
    sender: BOT,
    re: START,
    thread: ROOT,
    content: { ...CALL, at: 1 },
  }),
  threaded(9, {
    row: "piece",
    sender: BOT,
    re: START,
    thread: ROOT,
    content: { at: 1, markdown: "alpha second" },
  }),
  threaded(12, {
    row: "closing",
    sender: BOT,
    re: START,
    thread: ROOT,
    content: { texts: ["alpha first ", "alpha second"] },
  }),
  threaded(11, {
    row: "request",
    sender: BOT,
    re: START,
    thread: ROOT,
    content: { at: 2, title: "alpha allow?", request: {} },
  }),
  ...range(13, 40).map((p) =>
    threaded(p, { row: "prompt", to: BOT, thread: ROOT, content: { text: `ordinary reply ${p}` } }),
  ),
];
/** The session thread with two finished calls in a row at 13 and 14, which the list folds (a call folds when its tool declares the words, as `fold` does). */
const foldedViews = () =>
  sessionViews().map((view) => {
    const position = view.position;
    return position === 13 || position === 14
      ? threaded(position, {
          row: "line",
          sender: BOT,
          re: START,
          thread: ROOT,
          content: {
            ...CALL,
            at: 2,
            fold: ["Ran {n} shell command", "Ran {n} shell commands"],
            title: position === 13 ? "Bash: ls" : "Bash: grep alpha src",
          },
        })
      : view;
  });
/** A typed word: the prompt and the bot's answer, which settles it as a word (no session) and holds its text. */
const wordViews = () => [
  threaded(44, { row: "prompt", to: BOT, content: { text: "a word" } }),
  threaded(45, { row: "started", sender: BOT, re: WORD, thread: WORD, content: {} }),
  threaded(46, {
    row: "closing",
    sender: BOT,
    re: WORD_START,
    thread: WORD,
    content: { texts: ["alpha word answer"], session: false },
  }),
];

/** Answers the next page asked of the thread rooted at `root`: its messages, then the page that ends it. */
async function serveThread(root: typeof ROOT, views: unknown[], channel: Hex = A) {
  const next = async () =>
    (await calls(page, "page")).findIndex(
      (call, at) =>
        (call as { channel: Hex }).channel === channel &&
        (call as { root?: typeof ROOT }).root?.name === root.name &&
        !answered.has(at),
    );
  await waitFor("a page of the thread asked", async () => (await next()) >= 0);
  answered.add(await next());
  await tell(page, deliver(...views));
  await tell(page, {
    is: "page",
    value: {
      do: "page",
      channel: fromHex(channel),
      root: { device: fromHex(root.device), name: fromHex(root.name) },
      done: true,
    },
  } as never);
}
/** The thread pages asked so far. */
const threadPages = async () =>
  (await calls(page, "page")).filter((call) => (call as { root?: unknown }).root !== undefined)
    .length;

/** The thread of the channel B: its prompt and the reply the result names, under fillers that make the list taller than its column. */
const otherViews = () => [
  threaded(31, { row: "prompt", to: BOT, content: { text: "begin" } }, B),
  threaded(32, { row: "started", sender: BOT, re: ROOT_B, thread: ROOT_B, content: {} }, B),
  threaded(
    33,
    {
      row: "prompt",
      to: BOT,
      thread: ROOT_B,
      content: { text: "alpha reply of the other channel" },
    },
    B,
  ),
  ...range(34, 60).map((p) =>
    threaded(
      p,
      { row: "prompt", to: BOT, thread: ROOT_B, content: { text: `ordinary reply ${p}` } },
      B,
    ),
  ),
];

const PANEL = ".pd-side-column .pd-list";
/** Where a row of the side column's thread list stands: how far under the list's top, and whether it carries the mark; none while it is not drawn. */
const inPanel = (row: string) =>
  page.eval<{ offset: number; marked: boolean; scrolled: number } | null>(`(() => {
    const list = document.querySelector(${literal(PANEL)});
    const el = list?.querySelector('[data-row="${row}"]');
    if (!el) return null;
    return {
      offset: Math.round(el.getBoundingClientRect().top - list.getBoundingClientRect().top),
      marked: el.classList.contains("pd-found"),
      scrolled: Math.round(list.scrollTop),
    };
  })()`);
const panelMarked = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(`${PANEL} .pd-found`)})].map((row) => row.dataset.row ?? row.className)`,
  );
const panelAtEnd = () =>
  page.eval<boolean>(`(() => {
    const list = document.querySelector(${literal(PANEL)});
    return list !== null && list.scrollHeight - list.clientHeight - list.scrollTop < 2;
  })()`);
/** Waits until the row is at the top of the thread's list and marked: both read at once. */
const panelMarking = (row: string) =>
  waitFor(
    `row ${row} of the thread at the top and marked`,
    async () => {
      const at = await inPanel(row);
      return at !== null && Math.abs(at.offset) <= 1 && at.marked;
    },
    15_000,
  );

let event: ReturnType<typeof linkEvents>;
/** The pages of `history:page` the test has answered, by their place in the calls. */
let answered = new Set<number>();

/**
 * Answers the next page asked of `channel` that was not answered: its messages at `positions`, the floor the page leaves and the `page` effect. It waits until the page has asked it, so
 * a page the history has not asked is never answered. `asks` is how many are waited for: two of a channel a search opens, by its column
 * without `Done` and by the search with them.
 */
async function serve(channel: Hex, positions: number[], floor: number, last = false, asks = 1) {
  const pending = async () =>
    (await calls(page, "page"))
      .map((call, at) => ({ ...(call as { channel: Hex; root?: unknown; open?: true }), at }))
      .filter((call) => call.channel === channel && !call.root && !answered.has(call.at));
  await waitFor(
    `${asks} page(s) of ${channel.slice(0, 2)} asked`,
    async () => (await pending()).length >= asks,
  );
  const waiting = await pending();
  await tell(page, deliver(...positions.map((p) => view(channel, p))));
  await page.set({ floor });
  for (const { at, open: without } of waiting) {
    answered.add(at);
    await tell(page, {
      is: "page",
      value: { do: "page", channel: fromHex(channel), done: last, ...(without && { open: true }) },
    });
  }
}
/** The pages asked so far. */
const asked = async () => (await calls(page, "page")).length;

const opens = async () => (await calls(page, "searchOpen")) as Ask[];
const text = (selector: string) =>
  page.eval<string>(`document.querySelector(${literal(selector)})?.textContent ?? ""`);
const count = (selector: string) =>
  page.eval<number>(`document.querySelectorAll(${literal(selector)}).length`);

/** The channel A with its newest 39 messages read, the search open on a run that found every message of `LIST`, and the list of its results on screen. */
async function ready() {
  answered = new Set();
  await open(page, { ...SEARCH, ...openedOn(A) });
  // Short rows in a low window: the rows after the message fill more than the list, so that it can stand at the top.
  await page.resize(1440, 600);
  await paired(page, devices());
  // On line before the first page is asked: a channel's list is then a spinner until its first go ends.
  await page.emit("link:light", "connected");
  event = linkEvents();
  await tell(
    page,
    event({ is: "add", channel: A }),
    event({ is: "add", channel: B }),
    names([
      [A, "dev"],
      [B, "ops"],
    ]),
    { is: "loaded" },
    arrived,
  );
  await serve(
    A,
    range(61, 99).filter((p) => p !== 77),
    61,
  );
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await drawn(99);
  await page.emit("window:find", undefined);
  await focusOn(page, await barInput(page));
  await page.type("alpha");
  await waitFor("the run's batch", async () => (await opens()).length === 1);
  const { run } = (await opens())[0] as Ask;
  await tell(page, { is: "found", value: batch(run, LIST) });
  await page.until(`document.querySelectorAll(".pd-search-row[data-result]").length > 0`);
  await page.press("Return");
  await page.until(`document.querySelectorAll(".pd-result").length === ${LIST.length}`);
}

/**
 * A click with no press before it: the cases that end an opening by the list shown again, the channel left or a newer result need it, since a real press is the reader's input and
 * ends the opening by itself (`the reader's wheel ...`).
 */
const tap = (selector: string) => page.eval(`document.querySelector(${literal(selector)}).click()`);
/** `choose` of the shell's helpers, by `tap`. */
async function pick(channel: Hex) {
  await tap(`[data-channel="${channel}"] .pd-row-main`);
  await page.until(
    `document.querySelector(".pd-side-list [aria-current]")?.closest("[data-channel]")?.dataset.channel === "${channel}"`,
  );
}

const clickCard = (position: number) =>
  page.eval(`document.querySelector('.pd-result[data-position="${position}"]').click()`);

/** Where a row of the conversation's list stands: how far under the list's top it starts, its height and the list's, and whether it carries the mark. */
const geometry = (position: number) =>
  page.eval<{
    offset: number;
    height: number;
    list: number;
    marked: boolean;
    tinted: boolean;
    animation: string;
    scrolled: number;
  } | null>(`(() => {
    const list = document.querySelector(${literal(LIST_OF_ROWS)});
    const row = list?.querySelector('[data-row="${key(position)}"]');
    if (!row) return null;
    return {
      offset: Math.round(row.getBoundingClientRect().top - list.getBoundingClientRect().top),
      height: Math.round(row.getBoundingClientRect().height),
      list: Math.round(list.clientHeight),
      marked: row.classList.contains("pd-found"),
      tinted: getComputedStyle(row).backgroundColor !== "rgba(0, 0, 0, 0)",
      animation: getComputedStyle(row).animationName,
      scrolled: Math.round(list.scrollTop),
    };
  })()`);
const marked = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll("[data-row].pd-found")].map((row) => row.dataset.row)`,
  );
const atEnd = () =>
  page.eval<boolean>(`(() => {
    const list = document.querySelector(${literal(LIST_OF_ROWS)});
    return list.scrollHeight - list.clientHeight - list.scrollTop < 2;
  })()`);
const drawn = (position: number) =>
  page.until(`document.querySelector('[data-row="${key(position)}"]') !== null`);

/** Waits until the row is at the top of the list, which the reveal holds, and carries its mark: both read at once, so that a slow runner cannot let the mark's time pass between them. */
const marking = (position: number) =>
  waitFor(
    `row ${position} at the top and marked`,
    async () => {
      const row = await geometry(position);
      return row !== null && Math.abs(row.offset) <= 1 && row.marked && row.tinted;
    },
    15_000,
  );

/** Waits until the row is at the top of the list, which the reveal holds. */
const atTop = (position: number) =>
  waitFor(
    `row ${position} at the top`,
    async () => Math.abs((await geometry(position))?.offset ?? 99) <= 1,
    15_000,
  );

/** The colour the mark paints, read from the tokens on the page. */
const brandSoft = () =>
  page.eval<string>(`(() => {
    const probe = document.createElement("div");
    probe.style.background = "var(--color-brand-soft)";
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  })()`);
const background = (position: number) =>
  page.eval<string>(
    `getComputedStyle(document.querySelector('[data-row="${key(position)}"]')).backgroundColor`,
  );
/** The centre of the conversation's list on screen. */
const centre = () =>
  page.eval<{ x: number; y: number }>(`(() => {
    const box = document.querySelector(${literal(LIST_OF_ROWS)}).getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  })()`);

test("a message already read opens at the top of the list, marked for a moment, with `← Results` to go back", async () => {
  await ready();
  const pages = await asked();
  await clickCard(75);
  await page.until(`document.querySelector(".pd-results") === null`);
  await marking(75);
  assert.deepEqual(await marked(), [key(75)], "and no other row does");
  assert.equal(await asked(), pages, "no page is asked for what is held");
  assert.equal(await text("#pd-header h1"), "#dev");
  assert.equal(await text(BACK), "← Results");
  await waitFor("the mark gone", async () => (await marked()).length === 0);
  assert.equal((await geometry(75))?.offset, 0, "the row stays where it was brought");
});

test("opening the same result again, after `← Results`, marks it again", async () => {
  await ready();
  await clickCard(75);
  await marking(75);
  await waitFor("the mark gone", async () => (await marked()).length === 0);
  await page.click(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  await clickCard(75);
  await page.until(`document.querySelector('[data-row="${key(75)}"].pd-found') !== null`);
  await waitFor("the mark gone", async () => (await marked()).length === 0);
});

test("a message older than the pages read loads them down to it, one by one, and no further", async () => {
  await ready();
  await clickCard(50);
  await page.until(`document.querySelector(".pd-results") === null`);
  await serve(A, range(41, 60), 41);
  await marking(50);
  await frames();
  assert.equal(await asked(), 2, "the second page holds it: a third is not asked");
});

test("U4 cr4: an older root a reply named does not end the loop before the message", async () => {
  await ready();
  // The first page also brought the root at 5, which a reply of it named.
  await tell(page, deliver(view(A, 5)));
  await clickCard(25);
  await page.until(`document.querySelector(".pd-results") === null`);
  await serve(A, range(41, 60), 41);
  await serve(A, range(21, 40), 21);
  await marking(25);
  assert.equal(await asked(), 3, "the page that reaches 25 is the last asked");
});

test("a message the conversation does not draw opens at the row before it, with no mark", async () => {
  await ready();
  await clickCard(77);
  await page.until(`document.querySelector(".pd-results") === null`);
  await atTop(76);
  assert.deepEqual(
    await marked(),
    [],
    "a row that only stands near the message says nothing of it",
  );
});

test("U4 cr2: a message taller than the list opens at its start", async () => {
  await ready();
  await clickCard(70);
  await marking(70);
  const row = await geometry(70);
  assert.ok((row?.height ?? 0) > (row?.list ?? Infinity), "the message is taller than the list");
  await frames();
  assert.ok(Math.abs((await geometry(70))?.offset ?? 99) <= 1, "its top, not its tail");
});

test("U4 cr1: after the reader scrolls to the end the conversation follows its end again", async () => {
  await ready();
  await clickCard(75);
  await atTop(75);
  assert.equal(await atEnd(), false, "the list holds the row, not its end");
  // The reader's wheel ends the hold; the end of the list is then followed as it always is.
  const box = await page.eval<{ x: number; y: number }>(
    `(() => { const r = document.querySelector(${literal(LIST_OF_ROWS)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
  );
  for (let i = 0; i < 20 && !(await atEnd()); i++) await page.wheel(box.x, box.y, -2000);
  await waitFor("the end", atEnd);
  await tell(page, deliver(view(A, 100)));
  await drawn(100);
  await waitFor("the new message followed", atEnd);
});

test("U4 cr1: a channel left before its page came is not opened at the old hit when it is shown later", async () => {
  await ready();
  await clickCard(20);
  await page.until(`document.querySelector(".pd-results") === null`);
  await waitFor("the channel's page asked", async () => (await asked()) >= 2);
  assert.equal(await text("#pd-header h1"), "#ops");
  await pick(A);
  // The page of the channel left comes now: nothing is revealed, and showing the channel again opens it at its end.
  await serve(B, range(10, 39), 10, false, 2);
  await frames();
  await pick(B);
  await serve(B, range(1, 9), 1, true);
  await drawn(39);
  await waitFor("the channel at its end", atEnd);
  assert.deepEqual(await marked(), []);
  assert.notEqual((await geometry(20))?.offset, 0, "the old hit is not at the top");
});

test("U4 cr3: closing the search while pages load leaves the channel as it is when they come", async () => {
  await ready();
  await clickCard(50);
  await page.until(`document.querySelector(".pd-results") === null`);
  await waitFor("the page asked", async () => (await asked()) === 2);
  await page.emit("window:find", undefined);
  await focusOn(page, await barInput(page));
  await page.press("Escape");
  await page.press("Escape");
  await waitFor("the search closed", async () => (await count(BACK)) === 0);
  await serve(A, range(41, 60), 41);
  await drawn(50);
  await frames();
  assert.deepEqual(await marked(), []);
  assert.equal(await atEnd(), true, "the channel stays at its end");
});

// `← Results` (by `tap`, with no press) ends the first run through `isListed`; `isLatest` is the controller's unit tests'.
test("U4 cr3: `← Results` ends the opening whose pages are on their way, and the result clicked next opens on its own", async () => {
  await ready();
  await clickCard(50);
  await page.until(`document.querySelector(".pd-results") === null`);
  await waitFor("the page asked", async () => (await asked()) === 2);
  await tap(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  await clickCard(75);
  await marking(75);
  await serve(A, range(41, 60), 41);
  await drawn(50);
  await frames();
  assert.ok(
    Math.abs((await geometry(75))?.offset ?? 99) <= 1,
    "the newer opening's row stays at the top",
  );
  assert.equal((await geometry(50))?.marked, false, "the older one marks nothing");
});

test("a result of another channel shows that channel", async () => {
  await ready();
  await clickCard(20);
  await page.until(`document.querySelector(".pd-results") === null`);
  assert.equal(await text("#pd-header h1"), "#ops");
  await serve(B, range(10, 39), 10, false, 2);
  await marking(20);
});

test("the keyboard is not taken: a click on a result leaves it on the page's body, not in the field or the rows", async () => {
  await ready();
  await page.click('.pd-result[data-position="75"]');
  await page.until(`document.querySelector(".pd-results") === null`);
  await atTop(75);
  assert.equal(await page.eval<string>(`document.activeElement?.tagName ?? ""`), "BODY");
});

// The first run ends with `← Results`, as above; the thread's result then opens in the side column and the channel stays at its end when the pages come.
test("`← Results` then a result of a thread while pages load: the first opening is over, the channel stays at its end", async () => {
  await ready();
  await clickCard(50);
  await page.until(`document.querySelector(".pd-results") === null`);
  await waitFor("the page asked", async () => (await asked()) === 2);
  await tap(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  await clickCard(6);
  await page.until(`document.querySelector(".pd-results") === null`);
  await serve(A, range(41, 60), 41);
  await drawn(50);
  await frames();
  assert.deepEqual(await marked(), []);
  assert.equal(await atEnd(), true, "the channel stays at its end");
});

test("closing the search takes the mark off the row", async () => {
  await ready();
  await clickCard(75);
  await marking(75);
  await page.emit("window:find", undefined);
  await focusOn(page, await barInput(page));
  await page.press("Escape");
  await page.press("Escape");
  await waitFor("the search closed", async () => (await count(BACK)) === 0);
  assert.deepEqual(await marked(), []);
});

test("a result chosen in the dropdown while the sessions board is shown leaves the board for the channel", async () => {
  await ready();
  await tap(".pd-side-entry");
  await page.until(`document.querySelector(".pd-results") === null`);
  assert.equal(await count(".pd-side-entry[aria-current]"), 1, "the board is on screen");
  await page.click(`input[role="combobox"]`);
  await page.until(`document.querySelectorAll(".pd-search-row[data-result]").length > 0`);
  await page.click(`.pd-search-row[data-result]`);
  await page.until(`document.querySelector(".pd-side-entry[aria-current]") === null`);
  await atTop(76);
  assert.equal(await text("#pd-header h1"), "#dev");
});

test("U4 cr1: a reveal that waits for a channel's list is dropped when the column leaves the channel", async () => {
  await ready();
  // The channel's messages are read, but its first page is not answered: its list is a spinner, and the request waits for the list.
  await tell(page, deliver(...range(10, 39).map((p) => view(B, p))));
  await page.click('.pd-result[data-position="20"]');
  await page.until(`document.querySelector(".pd-results") === null`);
  assert.equal(await text("#pd-header h1"), "#ops");
  assert.equal(
    await count("#pd-conversation .pd-channel-loading"),
    1,
    "the channel's list is a spinner",
  );
  assert.equal(await count("#pd-conversation .pd-list"), 0, "and draws no row");
  await tap(".pd-side-entry");
  await page.until(`document.querySelector(".pd-side-entry[aria-current]") !== null`);
  await pick(B);
  await serve(B, range(1, 9), 1, true);
  await drawn(39);
  await frames();
  assert.equal(await atEnd(), true, "the channel opens at its end, not at the old hit");
  assert.deepEqual(await marked(), []);
});

test("going to the sessions board while pages load ends the opening: the channel is not opened at the hit when it comes back", async () => {
  await ready();
  await page.click('.pd-result[data-position="50"]');
  await page.until(`document.querySelector(".pd-results") === null`);
  await waitFor("the page asked", async () => (await asked()) === 2);
  await tap(".pd-side-entry");
  await page.until(`document.querySelector(".pd-side-entry[aria-current]") !== null`);
  await serve(A, range(41, 60), 41);
  await pick(A);
  await drawn(50);
  await frames();
  assert.deepEqual(await marked(), []);
  assert.equal(await atEnd(), true, "the channel stays at its end");
});

test("with motion allowed the mark is an animation of the row, and under Reduce Motion a tint that does not fade until the mark goes", async (t) => {
  await ready();
  await clickCard(75);
  await marking(75);
  assert.equal(
    (await geometry(75))?.animation,
    "pd-found-still",
    "Reduce Motion: the tint stands, as an animation that does not fade",
  );
  const still = page;
  page = await openPage({ switches: ["--force-prefers-no-reduced-motion"] });
  t.after(async () => {
    const motion = page;
    page = still;
    await motion.close();
  });
  await ready();
  await clickCard(75);
  await waitFor("the animation", async () => (await geometry(75))?.animation === "pd-found");
  const colours = await page.eval<string[]>(
    `[...document.querySelector('[data-row="${key(75)}"]').getAnimations()].flatMap((a) => a.effect.getKeyframes().map((k) => String(k.backgroundColor)))`,
  );
  assert.notEqual(colours[0], CLEAR, "it starts tinted");
  assert.equal(colours.at(-1), CLEAR, "and ends clear");
});

test("under Reduce Motion the marked row shows its tint with the pointer over it", async () => {
  await ready();
  await clickCard(75);
  await marking(75);
  const at = await page.eval<{ x: number; y: number }>(`(() => {
    const box = document.querySelector('[data-row="${key(75)}"]').getBoundingClientRect();
    return { x: box.left + 200, y: box.top + 10 };
  })()`);
  await page.mouse("move", at.x, at.y, { button: "none" });
  await page.until(`document.querySelector('[data-row="${key(75)}"]').matches(":hover")`);
  assert.deepEqual(await marked(), [key(75)], "still marked");
  assert.equal(await background(75), await brandSoft(), "the mark's tint, not the hover's");
});

test("a click on a result, with the system's own press, does not end the opening it starts", async () => {
  await ready();
  await page.click('.pd-result[data-position="50"]');
  await page.until(`document.querySelector(".pd-results") === null`);
  await serve(A, range(41, 60), 41);
  await marking(50);
});

test("the reader's wheel while the pages load gives the opening up: the list is not moved to the hit when they come", async () => {
  await ready();
  await clickCard(50);
  await page.until(`document.querySelector(".pd-results") === null`);
  await waitFor("the page asked", async () => (await asked()) === 2);
  const at = await centre();
  await page.wheel(at.x, at.y, 120);
  await serve(A, range(41, 60), 41);
  await drawn(50);
  await frames();
  await frames();
  assert.deepEqual(await marked(), [], "no mark");
  assert.equal(await asked(), 2, "and no page after the reader's input");
  assert.notEqual((await geometry(50))?.offset, 0, "the hit is not brought to the top");
});

/** A real press and release of the left button at a point of the page: `clicks` is the press's place in a series (2 for the second press of a double click). */
async function press(at: { x: number; y: number }, clicks: 1 | 2 = 1) {
  await page.mouse("down", at.x, at.y, { clicks, button: "left" });
  await page.mouse("up", at.x, at.y, { clicks, button: "left" });
}

test("a double click on a result that needs pages opens it, marked: the second press of the gesture is not the reader's input", async () => {
  await ready();
  const at = await page.eval<{ x: number; y: number }>(`(() => {
    const card = document.querySelector('.pd-result[data-position="50"]');
    card.scrollIntoView({ block: "center" });
    const box = card.getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  })()`);
  await press(at);
  // The first press opens the result and the cards go; the second lands on the conversation, with the run already listening.
  await page.until(`document.querySelector(".pd-results") === null`);
  await press(at, 2);
  await waitFor("the page asked", async () => (await asked()) === 2);
  await serve(A, range(41, 60), 41);
  await marking(50);
  assert.deepEqual(await marked(), [key(50)], "the double-clicked result is opened and marked");
});

test("a real single press on the conversation while the pages load gives the opening up", async () => {
  await ready();
  await clickCard(50);
  await page.until(`document.querySelector(".pd-results") === null`);
  await waitFor("the page asked", async () => (await asked()) === 2);
  await press(await centre());
  await serve(A, range(41, 60), 41);
  await drawn(50);
  await frames();
  await frames();
  assert.deepEqual(await marked(), [], "no mark");
  assert.equal(await asked(), 2, "and no page after the reader's press");
});

test("a real key while the pages load gives the opening up", async () => {
  await ready();
  await clickCard(50);
  await page.until(`document.querySelector(".pd-results") === null`);
  await waitFor("the page asked", async () => (await asked()) === 2);
  await page.press("Shift");
  await serve(A, range(41, 60), 41);
  await drawn(50);
  await frames();
  await frames();
  assert.deepEqual(await marked(), [], "no mark");
  assert.equal(await asked(), 2, "and no page after the reader's key");
});

test("`← Results` while the pages load ends the opening: the channel chosen later opens at its end", async () => {
  await ready();
  await clickCard(50);
  await page.until(`document.querySelector(".pd-results") === null`);
  await waitFor("the page asked", async () => (await asked()) === 2);
  await tap(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  // The page does not hold the hit: a loop still alive would ask for a third.
  await serve(A, range(51, 60), 51);
  await frames();
  assert.equal(await asked(), 2, "no page is asked behind the list");
  await pick(A);
  await page.until(`document.querySelector(".pd-results") === null`);
  await frames();
  await frames();
  assert.deepEqual(await marked(), [], "no mark on the old hit");
  assert.equal(await atEnd(), true, "the channel at its end");
});

// MARK: a result in a thread (W3c)

test("a reply of a session's thread opens the thread in the side column, brings its row to the top and marks it; the channel stays as it is", async () => {
  await ready();
  const pages = await asked();
  await clickCard(6);
  await page.until(`document.querySelector(".pd-results") === null`);
  assert.equal(
    await count(`${PANEL} .pd-thread-rows`),
    0,
    "nothing opens before the thread is read",
  );
  await serveThread(ROOT, sessionViews());
  await panelMarking("m6");
  assert.deepEqual(await panelMarked(), ["m6"]);
  assert.equal(await text("#pd-header h1"), "#dev");
  assert.equal(await asked(), pages + 1, "the thread's page is the only one asked");
  assert.equal(await count("#pd-conversation .pd-found"), 0, "the conversation marks nothing");
  assert.equal(await atEnd(), true, "and stays at its end");
  await waitFor("the mark gone", async () => (await panelMarked()).length === 0);
  assert.equal((await inPanel("m6"))?.offset, 0, "the row stays where it was brought");
});

/** The result at `position` opened while the thread's page waits for the relay, the device's copy drawing `views` of it. */
async function openedOnCopy(position: number, views: ReturnType<typeof sessionViews>) {
  await ready();
  await clickCard(position);
  await waitFor("the thread's page asked", async () => (await threadPages()) === 1);
  await tell(page, deliver(...ofCopy(views)));
}

/** Waits until the row is at the top of the thread's list, marked or not: the whole thread may come after the mark's time. */
const panelAtRow = (row: string) =>
  waitFor(
    `row ${row} of the thread at the top`,
    async () => Math.abs((await inPanel(row))?.offset ?? 99) <= 1,
    15_000,
  );

/** The middle of the thread's list, where one of its ordinary replies stands. */
const panelMiddle = () =>
  page.eval<{ x: number; y: number }>(`(() => {
    const box = document.querySelector(${literal(PANEL)}).getBoundingClientRect();
    return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
  })()`);

test("an answer opens on the copy's drawing while the page waits for the relay, and stays at the top when the whole thread gives it another row [local copy design 7]", async () => {
  await openedOnCopy(12, sessionViews());
  await panelMarking("a12");
  assert.deepEqual(await panelMarked(), ["a12"]);
  await serveThread(ROOT, sessionViews());
  await panelAtRow("a7");
  assert.equal(await inPanel("a12"), null, "the copy's row is gone");
  await waitFor("the mark gone", async () => (await panelMarked()).length === 0);
  await frames();
  await panelAtRow("a7");
});

test("a step opened on the copy's drawing stays at the top when the whole thread folds it, in its open fold", async () => {
  await openedOnCopy(14, foldedViews());
  await panelMarking("l14");
  assert.equal(await inPanel("f13"), null, "the copy folds nothing");
  await serveThread(ROOT, foldedViews());
  await page.until(`document.querySelector(${literal(`${PANEL} [data-row="f13"]`)}) !== null`);
  await panelAtRow("l14");
  // The reader closes the fold: what comes next leaves it closed.
  await tap(`${PANEL} .pd-fold-row`);
  await page.until(`document.querySelector(${literal(`${PANEL} [data-row="l14"]`)}) === null`);
  await tell(
    page,
    deliver(
      threaded(41, { row: "prompt", to: BOT, thread: ROOT, content: { text: "one more reply" } }),
    ),
  );
  await page.until(`document.querySelector(${literal(`${PANEL} [data-row="m41"]`)}) !== null`);
  assert.equal(await inPanel("l14"), null);
});

test("the second press of a double click on the result does not let the row go, and the reader's wheel does", async () => {
  await openedOnCopy(14, foldedViews());
  await panelMarking("l14");
  await press(await panelMiddle(), 2);
  await serveThread(ROOT, foldedViews());
  await panelAtRow("l14");

  await openedOnCopy(14, foldedViews());
  await panelMarking("l14");
  const { x, y } = await panelMiddle();
  // The wheel's own scroll is lost in the frame that brings the row to the top.
  await frames();
  await page.wheel(x, y, 120);
  await waitFor(
    "the list scrolled",
    async () => Math.abs((await inPanel("l14"))?.offset ?? 0) > 20,
  );
  await serveThread(ROOT, foldedViews());
  await page.until(`document.querySelector(${literal(`${PANEL} [data-row="f13"]`)}) !== null`);
  await frames();
  assert.equal(await inPanel("l14"), null, "the fold stays closed: the reader went on");
});

test("an answer of two texts opens at the segment of its first, marked", async () => {
  await ready();
  await clickCard(12);
  await page.until(`document.querySelector(".pd-results") === null`);
  await serveThread(ROOT, sessionViews());
  await panelMarking("a7");
  assert.equal(await threadPages(), 1, "the thread was read once");
});

test("a hit on a call that a fold hides opens the fold, then reveals and marks that call's row", async () => {
  await ready();
  await clickCard(14);
  await serveThread(ROOT, foldedViews());
  await panelMarking("l14");
  assert.deepEqual(await panelMarked(), ["l14"]);
  assert.notEqual(await inPanel("l13"), null, "the fold is open: its first call is drawn too");
  // The reader closes the fold: it stays closed until a result names a call of it again, which opens it for the panel already drawn.
  await tap(`${PANEL} .pd-fold-row`);
  await page.until(`document.querySelector(${literal(`${PANEL} [data-row="l14"]`)}) === null`);
  await page.click(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  assert.equal(await inPanel("l14"), null, "closed by the reader, it stays closed");
  await clickCard(14);
  await panelMarking("l14");
});

test("a result of a thread the channel's filter hides ticks the thread's status for that channel", async () => {
  await ready();
  await clickCard(12);
  const marked = {
    ...threaded(90, { row: "state", thread: ROOT, content: { state: "done" } }),
    field: { slot: "state", senderKind: "app" },
  };
  // The first turn alone, ended: a request, or a prompt still to answer, would have the thread drawn whatever its state.
  const turn = sessionViews().filter((view) => [2, 5, 7, 9, 12].includes(view.position));
  await serveThread(ROOT, [...turn, marked]);
  // One row: the list is too short to scroll it to its top.
  await page.until(
    `document.querySelector(${literal(`${PANEL} [data-row="a7"].pd-found`)}) !== null`,
  );
  await page.until(
    `document.querySelector('.pd-channel-header [data-chip="state"]').title === "Status: All"`,
  );
});

test("a request of the thread opens at its row", async () => {
  await ready();
  await clickCard(11);
  await serveThread(ROOT, sessionViews());
  await panelMarking("m11");
});

test("an answer to the searched request lets its row go: its button's press cancels the `mousedown`, the `click` comes", async () => {
  await ready();
  await clickCard(11);
  // With no closing message the turn is at work and its request waits for an answer.
  await serveThread(
    ROOT,
    sessionViews().flatMap((view) => {
      if (view.position === 12) return [];
      if (view.position !== 11) return [view];
      const request = {
        type: "permission",
        toolName: "Bash",
        input: { command: "ls" },
        subject: COMMAND,
        title: null,
        description: null,
        plan: null,
      };
      const content = { at: 2, title: "alpha allow?", request };
      return [threaded(11, { row: "request", sender: BOT, re: START, thread: ROOT, content })];
    }),
  );
  await panelMarking("m11");
  const button = `${PANEL} .pd-card-actions button:enabled`;
  await page.until(`document.querySelector(${literal(button)}) !== null`);
  await press(
    await page.eval<{ x: number; y: number }>(`(() => {
      const box = document.querySelector(${literal(button)}).getBoundingClientRect();
      return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
    })()`),
  );
  await page.eval(`void (document.querySelector(${literal(PANEL)}).scrollTop = 0)`);
  await tell(
    page,
    deliver(
      threaded(41, { row: "prompt", to: BOT, thread: ROOT, content: { text: "one more reply" } }),
    ),
  );
  await page.until(`document.querySelector(${literal(`${PANEL} [data-row="m41"]`)}) !== null`);
  await frames();
  const at = await inPanel("m11");
  assert.ok(at !== null && at.offset > 20, `the list is where the reader left it: ${at?.offset}`);
});

test("a hit the thread draws no row for, right after its opening message, brings the list to its top with no mark", async () => {
  await ready();
  await clickCard(3);
  await serveThread(ROOT, sessionViews());
  await page.until(`document.querySelector('${PANEL} [data-row="m6"]') !== null`);
  await waitFor(
    "the list at its top",
    async () =>
      (await page.eval<number>(`document.querySelector(${literal(PANEL)}).scrollTop`)) === 0,
  );
  assert.equal(
    await page.eval(
      `document.querySelector(${literal(PANEL)}).scrollHeight > document.querySelector(${literal(PANEL)}).clientHeight`,
    ),
    true,
  );
  assert.deepEqual(await panelMarked(), []);
});

test("opening the same result again, after `← Results`, reveals and marks it again", async () => {
  await ready();
  await clickCard(6);
  await serveThread(ROOT, sessionViews());
  await panelMarking("m6");
  await waitFor("the mark gone", async () => (await panelMarked()).length === 0);
  // The reader scrolls the thread's list: the reveal ends and the row is where the reader left it.
  const box = await page.eval<{ x: number; y: number }>(`(() => {
    const box = document.querySelector(${literal(PANEL)}).getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  })()`);
  await page.wheel(box.x, box.y, -600);
  await waitFor(
    "the list scrolled",
    async () => Math.abs((await inPanel("m6"))?.offset ?? 0) > 100,
  );
  await page.click(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  await clickCard(6);
  await panelMarking("m6");
  assert.equal(await threadPages(), 1, "the thread is not read again");
});

test("U4 cr3: leaving the channel while the thread loads opens nothing and pulls nobody back", async () => {
  await ready();
  await clickCard(6);
  await page.until(`document.querySelector(".pd-results") === null`);
  await waitFor("the thread asked", async () => (await threadPages()) === 1);
  await pick(B);
  await serveThread(ROOT, sessionViews());
  await frames();
  await frames();
  assert.equal(await text("#pd-header h1"), "#ops", "the person stays where they went");
  assert.equal(await count(`${PANEL} .pd-thread-rows`), 0, "no thread opened");
  assert.equal(await count(".pd-side-column [data-side=thread]"), 0);
});

test("U4 cr3: a newer result while the thread loads leaves the thread shut", async () => {
  await ready();
  await clickCard(6);
  await page.until(`document.querySelector(".pd-results") === null`);
  await waitFor("the thread asked", async () => (await threadPages()) === 1);
  await tap(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  await clickCard(75);
  await marking(75);
  await serveThread(ROOT, sessionViews());
  await frames();
  await frames();
  assert.equal(await count(`${PANEL} .pd-thread-rows`), 0, "the older result opens no thread");
  assert.ok(
    Math.abs((await geometry(75))?.offset ?? 99) <= 1,
    "the newer result's row stays at the top",
  );
});

test("U4 cr3: closing the search while the thread loads leaves the thread shut", async () => {
  await ready();
  await clickCard(6);
  await page.until(`document.querySelector(".pd-results") === null`);
  await waitFor("the thread asked", async () => (await threadPages()) === 1);
  await page.emit("window:find", undefined);
  await focusOn(page, await barInput(page));
  await page.press("Escape");
  await page.press("Escape");
  await waitFor("the search closed", async () => (await count(BACK)) === 0);
  await serveThread(ROOT, sessionViews());
  await frames();
  await frames();
  assert.equal(await count(`${PANEL} .pd-thread-rows`), 0, "no thread opened");
});

test("a typed word's thread opens in the conversation at its prompt's block, marked, and the side column stays shut", async () => {
  await ready();
  await clickCard(46);
  await page.until(`document.querySelector(".pd-results") === null`);
  assert.equal(await text("#pd-header h1"), "#dev");
  await serveThread(WORD, wordViews());
  // The word's prompt is below the channel's floor, so the pages load down to it, as to any hit: its mark is what says it was reached.
  await serve(
    A,
    range(41, 60).filter((p) => p < 44 || p > 46),
    41,
  );
  await waitFor(
    "the word's block marked",
    async () => (await geometry(44))?.marked === true,
    15_000,
  );
  assert.equal(await count(".pd-side-column [data-side=thread]"), 0, "a word has no panel");
  assert.equal(await count(`${PANEL} .pd-thread-rows`), 0);
});

test("a thread request taken by its panel is not repeated when the panel draws again", async () => {
  await ready();
  await clickCard(6);
  await serveThread(ROOT, sessionViews());
  await panelMarking("m6");
  await waitFor("the mark gone", async () => (await panelMarked()).length === 0);
  // The reading starts again: the thread's panel goes with its thread, and the thread comes back whole.
  await tell(page, { is: "reset" });
  await page.until(`document.querySelector(".pd-empty") !== null`);
  await tell(
    page,
    event({ is: "add", channel: A }),
    event({ is: "add", channel: B }),
    names([
      [A, "dev"],
      [B, "ops"],
    ]),
    { is: "loaded" },
    arrived,
  );
  await tell(page, deliver(...sessionViews()));
  await page.until(`document.querySelector('${PANEL} [data-row="m6"]') !== null`);
  await frames();
  assert.deepEqual(await panelMarked(), [], "nothing is marked again");
  assert.equal(await panelAtEnd(), true, "the thread opens at its end, not at the old hit");
});

test("a result of a thread in another channel shows that channel first, then loads the thread and opens it", async () => {
  await ready();
  await clickCard(33);
  await page.until(`document.querySelector(".pd-results") === null`);
  assert.equal(await text("#pd-header h1"), "#ops");
  assert.equal(
    await count(`${PANEL} .pd-thread-rows`),
    0,
    "nothing opens before the thread is read",
  );
  await serveThread(ROOT_B, otherViews(), B);
  await panelMarking("m33");
  assert.equal(await text("#pd-header h1"), "#ops");
});

const frames = () =>
  page.eval("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
