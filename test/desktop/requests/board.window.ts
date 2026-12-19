/**
 * The sessions board in the app's own window, with real mouse and
 * keys: the sidebar's entry, the groups and `Show more`, the thread of any channel in the panel, `#channel` and `Go to`, the keys, the empty
 * board, what the history is told while the board is on and after it, the intervals it leaves, and the read marks. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Fixtures } from "../fake-host.ts";
import { hexOf } from "../reading/fixtures.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import {
  answered,
  calls,
  chosen,
  frames,
  names,
  open,
  openedOn,
  PREFS,
  paired,
  tell,
} from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { Deck, keyOf, ONE, ONE_ID, T0, TWO, TWO_ID } from "./deck.ts";
import { bash, has, QUEUED, texts } from "./page.ts";

let page: Page;
before(async () => {
  page = await openPage();
  await page.resize(1300, 800);
});
after(() => page.close());

const ENTRY = '[data-nav="board:"]';
const BOARD = ".pd-board";
const PANEL = "#pd-panel";
/** The seconds after `T0` that are `seconds` before now. */
const ago = (seconds: number): number => (Date.now() - T0) / 1000 - seconds;
const READ = { ...PREFS, read: { floor: T0 - 1, marks: {} } };

interface Setup {
  /** What the host answers; the owner's reads are all unread until marked. */
  fixtures?: Fixtures;
  /** The channels of the window and their names. */
  channels?: [string, string][];
  /** The channels whose history is whole; both by default. A channel not done is asked each page again. */
  done?: string[];
}

/** The window paired with `deck` delivered, both channels named, the start cover gone; `alpha` is the one shown. */
async function app(
  deck: Deck,
  { fixtures = {}, channels, done = [ONE_ID, TWO_ID] }: Setup = {},
): Promise<void> {
  await open(page, {
    ...openedOn(ONE_ID),
    send: { is: "queued", name: QUEUED },
    prefs: READ,
    ...fixtures,
  });
  await paired(page);
  await tell(
    page,
    { is: "delivered", views: deck.views as never },
    names(
      channels ?? [
        [ONE_ID, "alpha"],
        [TWO_ID, "beta"],
      ],
    ),
    { is: "loaded" },
    ...done.map(answered),
    { is: "unreached" },
  );
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await frames(page);
}

/** Two channels: `alpha` with a session waiting on a command and an ended one, `beta` with one waiting on a question. */
function world(): Deck {
  const deck = new Deck();
  deck.waiting("fix the build", bash("make all"), ONE, 0, 5);
  deck.ended("write the notes", ONE, 10, 20);
  deck.waiting(
    "pick a colour",
    {
      type: "question",
      questions: [
        { header: "Colour", text: "Which?", multiSelect: false, options: [{ label: "red" }] },
      ],
    },
    TWO,
    30,
    35,
  );
  return deck;
}

const enter = async () => {
  await page.click(ENTRY);
  await page.until(has(BOARD));
  await frames(page);
};
const rowsOf = () => texts(page, `${BOARD} .pd-board-title bdi`);
const headings = () => texts(page, ".pd-board-heading");
const sendCalls = async () => (await calls(page, "send")).length;
const openRow = (text: string) =>
  page.eval<boolean>(
    `((b) => (b?.click(), b !== undefined))([...document.querySelectorAll(".pd-board-title")].find((t) => t.textContent === ${literal(text)}))`,
  );
const chosenChannel = () => chosen(page);

// MARK: the entry and the groups

test("the sidebar's Sessions entry counts what waits; its press puts the board in the centre, with no channel chosen", async () => {
  await app(world());
  assert.equal(await page.text(`${ENTRY} .pd-badge`), "2");
  await enter();
  assert.equal(
    await page.eval(`document.querySelector(${literal(ENTRY)}).getAttribute("aria-current")`),
    "true",
  );
  assert.equal(await chosenChannel(), null, "no channel row is chosen");
  assert.equal(await page.text(".pd-board-header h1"), "Sessions");
  assert.equal(await page.text(".pd-board-summary"), "2 waiting for you · across 2 channels");
  assert.deepEqual(await headings(), ["Waiting for you2", "Ended1"]);
  assert.deepEqual(await rowsOf(), ["fix the build", "pick a colour", "write the notes"]);
});

test("a second press on the entry leaves the board where it is", async () => {
  await app(world());
  await enter();
  await page.click(ENTRY);
  await frames(page);
  assert.equal(await page.eval<boolean>(has(BOARD)), true);
});

test("Running and Recent show their counts, Ended only when no history is left", async () => {
  const deck = new Deck();
  const run = deck.prompt("running one", ONE, ago(120));
  deck.start(run, ONE, ago(110));
  deck.ended("done lately", ONE, ago(900), ago(800));
  deck.ended("done long ago", ONE, 10, 20);
  await app(deck);
  await enter();
  const found = await headings();
  assert.equal(found[0], "Running1");
  assert.ok(found.some((text) => text.startsWith("Recent")));
  assert.ok(found.some((text) => text.startsWith("Ended")));
});

test("ten ended sessions show, `Show 2 more` shows the rest and goes", async () => {
  const deck = new Deck();
  for (let n = 0; n < 12; n++) deck.ended(`task ${n}`, ONE, n * 10, n * 10 + 5);
  await app(deck);
  await enter();
  assert.equal((await rowsOf()).length, 10);
  assert.equal(await page.text(".pd-board-link"), "Show 2 more");
  await page.click(".pd-board-link");
  await page.until(`document.querySelectorAll(".pd-board-title").length === 12`);
  assert.equal(await page.eval<boolean>(has(".pd-board-link")), false);
});

// MARK: the panel

test("a row opens its thread in the panel while the board stays, also a thread of another channel; leaving closes it", async () => {
  await app(world());
  // `alpha` is the choice already, so that leaving for it moves no choice: the panel's closing is the leaving's own.
  await page.click(`[data-channel="${ONE_ID}"] .pd-row-main`);
  await enter();
  assert.equal(await openRow("pick a colour"), true);
  await page.until(has(`${PANEL} .pd-thread-head`));
  assert.equal(await page.eval<boolean>(has(BOARD)), true, "the board stays");
  assert.equal(await page.text(`${PANEL} .pd-thread-go`), "Go to #beta");
  assert.equal(
    await page.eval(
      `document.querySelector(".pd-board-row[data-selected]")?.textContent.includes("pick a colour")`,
    ),
    true,
  );
  // Leaving by the sidebar's channel `alpha`, which is not the thread's.
  await page.click(`[data-channel="${ONE_ID}"] .pd-row-main`);
  await page.until(`document.querySelector(${literal(BOARD)}) === null`);
  await page.until(`document.querySelector(${literal(`${PANEL} .pd-thread-head`)}) === null`);
  assert.equal(await chosenChannel(), ONE_ID);
  // Closed, not hidden: the thread does not come back when its own channel is chosen.
  await page.click(`[data-channel="${TWO_ID}"] .pd-row-main`);
  await frames(page);
  assert.equal(await page.eval<boolean>(has(`${PANEL} .pd-thread-head`)), false);
});

test("`Go to #beta` in the panel leaves the board for the thread's channel and keeps the thread", async () => {
  await app(world());
  await enter();
  await openRow("pick a colour");
  await page.click(`${PANEL} .pd-thread-go`);
  await page.until(`document.querySelector(${literal(BOARD)}) === null`);
  assert.equal(await chosenChannel(), TWO_ID);
  assert.equal(await page.eval<boolean>(has(`${PANEL} .pd-thread-head`)), true);
  assert.equal(
    await page.eval<boolean>(has(`${PANEL} .pd-thread-go`)),
    false,
    "no Go to off the board",
  );
});

test("`#channel` on a row leaves the board, chooses the channel and keeps the thread open", async () => {
  await app(world());
  await enter();
  await page.click(`.pd-board-row:has(.pd-board-title bdi) .pd-board-channel[title="Go to #beta"]`);
  await page.until(`document.querySelector(${literal(BOARD)}) === null`);
  assert.equal(await chosenChannel(), TWO_ID);
  await page.until(has(`${PANEL} .pd-thread-head`));
});

test("Escape closes the panel and the board stays", async () => {
  await app(world());
  await enter();
  await openRow("fix the build");
  await page.until(has(`${PANEL} .pd-thread-head`));
  await page.press("Escape");
  await page.until(`document.querySelector(${literal(`${PANEL} .pd-thread-head`)}) === null`);
  assert.equal(await page.eval<boolean>(has(BOARD)), true);
});

// MARK: the keys

test("the list has the keys on appearing: the arrows move the band over the rows and Return opens the picked one", async () => {
  await app(world());
  await enter();
  assert.equal(await page.eval(`document.activeElement.classList.contains("pd-board-list")`), true);
  await page.press("Down");
  await page.press("Down");
  await frames(page);
  const band = await page.eval<string>(
    `document.querySelector(".pd-board-row[data-selected] .pd-board-title").textContent`,
  );
  assert.equal(band, "pick a colour", "the second row of the list");
  await page.press("Up");
  await page.press("Return");
  await page.until(has(`${PANEL} .pd-thread-head`));
  await frames(page);
  assert.equal(
    await page.eval(
      `document.querySelector(".pd-board-row[data-selected] .pd-board-title").textContent`,
    ),
    "fix the build",
    "the panel draws the thread of the row Return opened",
  );
});

test("Allow on a row answers once on the one store the thread's card uses, and the card's button is busy too", async () => {
  await app(world());
  await enter();
  await openRow("fix the build");
  await page.until(has(`${PANEL} .pd-card`));
  await page.until("document.querySelector('[data-held]') === null");
  await page.click(`.pd-board-row[data-selected] .pd-board-act[data-primary]`);
  await page.until(
    `document.querySelector(${literal(`${PANEL} .pd-card-actions .pd-button-prominent`)})?.matches(":disabled")`,
  );
  assert.equal(await sendCalls(), 1);
  assert.equal(
    await page.eval(
      `document.querySelector(".pd-board-row[data-selected] .pd-board-act[data-primary]").disabled`,
    ),
    true,
  );
});

// MARK: the empty board

test("with no session the board says so, and offers the first channel", async () => {
  const deck = new Deck();
  deck.floor(ONE, 1);
  await app(deck);
  await enter();
  assert.equal(await page.text(".pd-board-none h2"), "No sessions yet");
  assert.match(await page.text(".pd-board-none p"), /^Mention a bot in any channel to start one\./);
  assert.equal(await page.text(".pd-board-go"), "Go to #alpha");
  await page.click(".pd-board-go");
  await page.until(`document.querySelector(${literal(BOARD)}) === null`);
  assert.equal(await chosenChannel(), ONE_ID);
});

// MARK: the first go

const LOADING = '.pd-board [aria-label="Loading sessions"]';
const LISTENS = `document.activeElement === document.querySelector(".pd-board-list")`;

/** The window loaded and on line with `alpha` whole: the board's go asks `beta`'s first page, which is not answered. */
async function opening(before: () => Promise<void> = async () => {}): Promise<void> {
  await open(page, { ...openedOn(ONE_ID), send: { is: "queued", name: QUEUED }, prefs: READ });
  await paired(page);
  await page.emit("link:light", "connected");
  await tell(
    page,
    { is: "delivered", views: world().views as never },
    names([
      [ONE_ID, "alpha"],
      [TWO_ID, "beta"],
    ]),
    { is: "loaded" },
    answered(ONE_ID),
  );
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await before();
  await enter();
}

test("the board waits under its spinner until its first go ends, then shows every row at once", async () => {
  await opening();
  assert.equal(await page.eval<boolean>(has(LOADING)), true);
  assert.deepEqual(await rowsOf(), [], "the held rows wait too");
  await tell(page, answered(TWO_ID));
  await page.until(`document.querySelector(${literal(LOADING)}) === null`);
  assert.equal((await rowsOf()).length, 3);
  await page.until(LISTENS);
});

test("a list that appears leaves the keyboard to a button of the thread panel", async () => {
  await opening(async () => {
    await page.click(".pd-summary");
    await page.until(has(`${PANEL} .pd-thread-head`));
  });
  const held = `document.querySelector(${literal(`${PANEL} button`)})`;
  await page.eval(`void ${held}.focus()`);
  assert.equal(await page.eval<boolean>(`document.activeElement === ${held}`), true);
  await tell(page, answered(TWO_ID));
  await page.until(`document.querySelector(${literal(LOADING)}) === null`);
  await frames(page);
  assert.equal(await page.eval<boolean>(`document.activeElement === ${held}`), true);
});

test("a board whose first go cannot end draws what is held, and keeps it when the link returns", async () => {
  // Two rows are held: `alpha`'s ended one waits for what `beta` has not read.
  await opening();
  await page.emit("link:light", "reconnecting");
  await page.until(`document.querySelector(${literal(LOADING)}) === null`);
  assert.equal((await rowsOf()).length, 2, "off line");
  await page.emit("link:light", "connected");
  await frames(page);
  assert.equal((await rowsOf()).length, 2, "not taken back");

  await opening();
  await tell(page, { is: "unreached" });
  await page.until(`document.querySelector(${literal(LOADING)}) === null`);
  assert.equal((await rowsOf()).length, 2, "stopped");
});

// MARK: what the history is told

const pagesFor = async (): Promise<string[]> =>
  (await calls(page, "page")).map((c) => (c as { channel: string }).channel);

test("a channel arriving while the board is on leaves its end row asking: the new channel is paged", async () => {
  await app(world());
  // The end row's first sight of the screen is told before the channel arrives, so that only its being made again can ask the next.
  await page.eval(`void ((Native) => {
    window.__sights = 0;
    window.IntersectionObserver = class extends Native {
      constructor(callback, options) {
        super((entries, observer) => (window.__sights++, callback(entries, observer)), options);
      }
    };
  })(window.IntersectionObserver)`);
  await enter();
  await page.until("window.__sights >= 1");
  const THREE = hexOf(0x44, 32);
  assert.ok(!(await pagesFor()).includes(THREE));
  const more = new Deck();
  more.floor(0x44, 1);
  await tell(page, { is: "delivered", views: more.views as never }, names([[THREE, "gamma"]]));
  await waitFor("the new channel is paged", async () => (await pagesFor()).includes(THREE));
});

/** Every page asked ends at once with nothing, so that a channel not done is asked again at each go of the history. */
const EACH_PAGE_ENDS: Fixtures = { page: { is: "ended" } };
const pagesOf = async (channel: string): Promise<number> =>
  (await pagesFor()).filter((asked) => asked === channel).length;

test("leaving the board for the channel last shown pages that channel again", async () => {
  await app(world(), { fixtures: EACH_PAGE_ENDS, done: [TWO_ID] });
  await page.click(`[data-channel="${ONE_ID}"] .pd-row-main`);
  await frames(page);
  await enter();
  await frames(page);
  const before = await pagesOf(ONE_ID);
  await page.click(`[data-channel="${ONE_ID}"] .pd-row-main`);
  await page.until(`document.querySelector(${literal(BOARD)}) === null`);
  await waitFor("the channel is paged again", async () => (await pagesOf(ONE_ID)) > before);
});

test("the choice moving while the board is on leaves its end row asking", async () => {
  await app(world(), { fixtures: EACH_PAGE_ENDS, done: [ONE_ID, TWO_ID] });
  await enter();
  // A channel that sorts first: with no channel chosen the shown one moves to it, and the history is not told.
  const FIRST = hexOf(0x05, 32);
  const first = new Deck();
  first.floor(0x05, 1);
  await tell(page, { is: "delivered", views: first.views as never }, names([[FIRST, "aaa"]]));
  await waitFor("the first channel is paged", async () => (await pagesOf(FIRST)) > 0);
  await tell(page, answered(FIRST));
  await frames(page);
  // A channel that sorts last: only the board's go pages it, and only while the history is still on the board.
  const LAST = hexOf(0x66, 32);
  const last = new Deck();
  last.floor(0x66, 1);
  await tell(page, { is: "delivered", views: last.views as never }, names([[LAST, "zzz"]]));
  await waitFor("the last channel is paged by the board", async () => (await pagesOf(LAST)) > 0);
  assert.equal(await page.eval<boolean>(has(BOARD)), true);
});

test("a channel arriving while more than ten ended rows are folded is asked: its missing floor brings the end row back", async () => {
  const deck = new Deck();
  for (let n = 0; n < 12; n++) deck.ended(`task ${n}`, ONE, n * 10, n * 10 + 5);
  await app(deck, { fixtures: EACH_PAGE_ENDS });
  await enter();
  assert.equal(await page.eval<boolean>(has(".pd-board-end")), false, "no end row while folded");
  const THREE = hexOf(0x44, 32);
  const more = new Deck();
  more.floor(0x44, 1);
  await tell(page, { is: "delivered", views: more.views as never }, names([[THREE, "gamma"]]));
  // The ended rows wait for the new channel's first page, which leaves nothing folded: the end row is drawn and asks.
  await waitFor("the new channel is paged", async () => (await pagesOf(THREE)) > 0);
});

// MARK: the clocks

test("no interval is left after the board is left", async () => {
  await app(world());
  // The board's clocks are the intervals whose callback reads the time: the column's own watch of the day does not.
  await page.eval(`void ((live) => {
    window.__live = live;
    const set = window.setInterval.bind(window);
    const clear = window.clearInterval.bind(window);
    window.setInterval = (...args) => { const id = set(...args); live.set(id, String(args[0])); return id; };
    window.clearInterval = (id) => { live.delete(id); clear(id); };
  })(new Map())`);
  const clocks = () =>
    page.eval<number>(
      `[...window.__live.values()].filter((text) => text.includes("Date.now")).length`,
    );
  assert.equal(await clocks(), 0);
  await enter();
  assert.ok((await clocks()) >= 2, "the board's minute and the rows' times run");
  await page.click(`[data-channel="${ONE_ID}"] .pd-row-main`);
  await page.until(`document.querySelector(${literal(BOARD)}) === null`);
  await frames(page);
  assert.equal(await clocks(), 0);
});

// MARK: the read marks

const marked = async (): Promise<Record<string, number>> => {
  const writes = (await calls(page, "setPrefs")) as { read?: { marks: Record<string, number> } }[];
  return writes.at(-1)?.read?.marks ?? {};
};

test("a thread is marked read while the panel draws it, on the board and in the channel, and on each new reply", async () => {
  const deck = new Deck();
  const root = deck.prompt("talk to me", ONE, 1);
  deck.start(root, ONE, 2);
  deck.answer(root, root, ONE, 3, "first answer");
  await app(deck);
  await enter();
  assert.equal(
    await page.eval<boolean>(has(".pd-board-dot")),
    true,
    "an unread reply shows its dot",
  );
  await openRow("talk to me");
  await page.until(has(`${PANEL} .pd-thread-head`));
  await page.until(`document.querySelector(".pd-board-dot") === null`);
  const first = Object.values(await marked());
  assert.equal(first.length, 1);
  const before = deck.views.length;
  deck.answer(root, root, ONE, 7, "a second answer");
  await tell(page, { is: "delivered", views: deck.views.slice(before) as never });
  await waitFor("the mark rises", async () => {
    const [mark] = Object.values(await marked());
    return mark !== undefined && first[0] !== undefined && mark > first[0];
  });
  assert.equal(Object.values(await marked()).length, 1, "one thread, one mark");
});

test("the board keeps no dot on the drawn thread when a reply comes, and it gives one to a thread that is not drawn", async () => {
  const deck = new Deck();
  const root = deck.prompt("talk to me", ONE, 1);
  deck.start(root, ONE, 2);
  deck.answer(root, root, ONE, 3, "first");
  const other = deck.prompt("elsewhere", ONE, 4);
  deck.start(other, ONE, 5);
  deck.answer(other, other, ONE, 6, "other first");
  await app(deck);
  await enter();
  await openRow("talk to me");
  await page.until(has(`${PANEL} .pd-thread-head`));
  const before = deck.views.length;
  deck.answer(other, other, ONE, 9, "other second");
  deck.answer(root, root, ONE, 10, "second");
  await tell(page, { is: "delivered", views: deck.views.slice(before) as never });
  await frames(page);
  const dots = await page.eval<string[]>(
    `[...document.querySelectorAll(".pd-board-row:has(.pd-board-dot) .pd-board-title bdi")].map((e) => e.textContent)`,
  );
  assert.deepEqual(dots, ["elsewhere"]);
});

test("a thread opened in the channel's own view is marked read too", async () => {
  const deck = new Deck();
  const root = deck.prompt("talk to me", ONE, 1);
  deck.start(root, ONE, 2);
  deck.answer(root, root, ONE, 3, "an answer");
  await app(deck);
  assert.equal(await page.eval<boolean>(has(BOARD)), false, "the channel is on");
  assert.deepEqual(await marked(), {});
  await page.click(`.pd-block[data-message="${keyOf(root)}"] .pd-summary`);
  await page.until(has(`${PANEL} .pd-thread-head`));
  await waitFor("the thread is marked", async () => Object.keys(await marked()).length === 1);
});
