/**
 * The sessions board in the app's own window, with real mouse and
 * keys: the sidebar's entry, the groups, `Done` and its `Show 20 more`, a row's state, the thread of any channel in the panel, `#channel` and `Go to`, the keys, the empty
 * board, what the history is told while the board is on and after it, the intervals it leaves, and the read marks. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fromHex, refOfKey } from "../../../app/pages/shared/reading/ids.ts";
import type { Fixtures } from "../fake-host.ts";
import { hexOf } from "../reading/fixtures.ts";
import { task } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import {
  answered,
  arrived,
  calls,
  chosen,
  columnAnswered,
  frames,
  names,
  open,
  openedOn,
  PREFS,
  paired,
  tell,
} from "../window/shell.ts";
import { count } from "../window/sidebar.ts";
import { waitFor } from "../window/wait.ts";
import { at, Deck, keyOf, ONE, ONE_ID, type Ref, T0, TWO, TWO_ID } from "./deck.ts";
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
  /** Whether the link has told that it holds every state; true by default. */
  stated?: boolean;
  /** Whether the link stays live for a test to say threads are on their way again: it is not told `unreached`. False by default. */
  coming?: boolean;
  /** The channels whose history is whole; both by default. A channel not done is asked each page again. */
  done?: string[];
}

/** The window paired with `deck` delivered, both channels named, the start cover gone; `alpha` is the one shown. */
async function app(
  deck: Deck,
  { fixtures = {}, channels, done = [ONE_ID, TWO_ID], stated = true, coming = false }: Setup = {},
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
    arrived,
    ...(stated ? [{ is: "states" } as const] : []),
    // Both readings: the column reads without the `Done` threads, the board with them.
    ...done.flatMap((channel) => [answered(channel), columnAnswered(channel)]),
    // A link with a thread on its way has not stopped.
    ...(coming ? [] : [{ is: "unreached" } as const]),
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
  assert.deepEqual(await headings(), ["Waiting for you2", "Active1"]);
  assert.deepEqual(await rowsOf(), ["fix the build", "pick a colour", "write the notes"]);
});

test("a second press on the entry leaves the board where it is", async () => {
  await app(world());
  await enter();
  await page.click(ENTRY);
  await frames(page);
  assert.equal(await page.eval<boolean>(has(BOARD)), true);
});

const FOLD = ".pd-board-fold";
const fold = () => page.eval<string>(`document.querySelector(${literal(FOLD)}).textContent`);

test("a number is shown once every thread it counts has arrived, and a spinner stands in its place until then", async () => {
  const deck = new Deck();
  const run = deck.prompt("running one", ONE, ago(120));
  deck.start(run, ONE, ago(110));
  deck.ended("open one", ONE, 10, 20);
  deck.state(deck.ended("checked one", ONE, 30, 40), ONE, "verify", 41);
  deck.waiting("asks", bash("ls"), TWO, 50, 51);
  // A relay started again, after the start: the page is told everything is on its way once more.
  await app(deck, { stated: false, coming: true });
  await tell(page, {
    is: "coming",
    value: { do: "coming", all: true, channels: [] } as never,
  });
  await page.emit("link:light", "connected");
  await enter();
  const spins = (selector: string) => page.eval<boolean>(has(`${selector} .pd-spinner`));
  const channel = (id: string) => `[data-channel="${id}"]`;
  assert.deepEqual(await headings(), ["Waiting for you", "Running", "Active", "To verify"]);
  assert.equal(await spins(".pd-board-summary"), true);
  assert.equal(await spins(ENTRY), true);
  assert.equal(await spins(channel(ONE_ID)), true);
  assert.equal(await spins(channel(TWO_ID)), true);

  // Only the second channel still waits.
  await tell(page, {
    is: "coming",
    value: { do: "coming", all: false, channels: [fromHex(TWO_ID)] } as never,
  });
  await frames(page);
  assert.equal(await spins(channel(ONE_ID)), false);
  assert.equal(await spins(channel(TWO_ID)), true);
  assert.equal(await spins(ENTRY), true, "a count over every channel waits for each");

  await tell(page, { is: "states" }, arrived);
  await frames(page);
  assert.deepEqual(await headings(), ["Waiting for you1", "Running1", "Active1", "To verify1"]);
  assert.equal(await page.eval<boolean>(has(".pd-board .pd-spinner")), false);
  assert.equal(await spins(ENTRY), false);
  assert.equal(await page.text(`${ENTRY} .pd-badge`), "1");
  assert.equal(await spins(channel(TWO_ID)), false);
});

test("Done is folded, opens on a press with 20 rows and `Show 20 more`, and is folded again on a return", async () => {
  const deck = new Deck();
  deck.ended("open one", ONE, 1, 2);
  for (let n = 0; n < 23; n++)
    deck.state(deck.ended(`task ${n}`, ONE, n * 10 + 10, n * 10 + 15), ONE, "done", n * 10 + 16);
  await app(deck);
  await enter();
  assert.deepEqual(await rowsOf(), ["open one"]);
  assert.equal(await fold(), "\u25b8Done", "no count");
  await page.click(FOLD);
  await page.until(`document.querySelectorAll(".pd-board-title").length === 21`);
  assert.equal(await fold(), "\u25beDone");
  assert.equal(await page.text(".pd-board-more .pd-board-link"), "Show 20 more");
  await page.click(".pd-board-more .pd-board-link");
  await page.until(`document.querySelectorAll(".pd-board-title").length === 24`);
  assert.equal(await page.eval<boolean>(has(".pd-board-more")), false, "nothing older is left");
  await page.click(`[data-channel="${ONE_ID}"] .pd-row-main`);
  await enter();
  assert.deepEqual(await rowsOf(), ["open one"]);
});

test("a Done session has no unread dot, folded or open", async () => {
  const deck = new Deck();
  deck.state(deck.ended("closed", ONE, 10, 20), ONE, "done", 21);
  await app(deck);
  await enter();
  assert.equal(await page.eval<boolean>(has(`${FOLD} .pd-board-dot`)), false);
  await page.click(FOLD);
  await page.until(`document.querySelectorAll(".pd-board-title").length === 1`);
  assert.equal(await page.eval<boolean>(has(".pd-board-row .pd-board-dot")), false);
});

const rightClickRow = () =>
  page.eval(
    `void document.querySelector(".pd-board-row").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }))`,
  );

test("a right click on a row offers Status: a pick sends it, and the row moves at once from the outbox", async () => {
  const deck = new Deck();
  const root = deck.ended("open one", ONE, 10, 20);
  await app(deck, { fixtures: { popMenu: "verify" } });
  await enter();
  await rightClickRow();
  await waitFor("the state is sent", async () => (await sendCalls()) === 1);
  assert.equal(await page.eval<boolean>(has(`${PANEL} .pd-thread-head`)), false, "no thread opens");
  await page.emit("link:channels", {
    outboxes: {
      [ONE_ID]: [
        {
          name: QUEUED,
          kind: 11,
          thread: refOfKey(keyOf(root)),
          content: JSON.stringify({ state: "verify" }).padEnd(32),
          state: "waiting",
          files: [],
        },
      ],
    },
    faulted: [],
    undelivered: {},
  });
  await page.until(
    `document.querySelector(".pd-board-heading")?.textContent.startsWith("To verify")`,
  );
});

const movedBy = (root: Ref, state: "waiting" | "refused") => {
  const item = {
    name: QUEUED,
    kind: 11,
    thread: refOfKey(keyOf(root)),
    content: JSON.stringify({ state: "verify" }).padEnd(32),
    state,
    files: [],
  };
  return {
    outboxes: { [ONE_ID]: [item] },
    faulted: [],
    undelivered: state === "refused" ? { [ONE_ID]: [item] } : {},
  };
};

test("a pick the relay refuses after its row moved says Not saved. on the row back in its group", async () => {
  const deck = new Deck();
  const root = deck.ended("open one", ONE, 10, 20);
  await app(deck, { fixtures: { popMenu: "verify" } });
  await enter();
  await rightClickRow();
  await waitFor("the state is sent", async () => (await sendCalls()) === 1);
  await page.emit("link:channels", movedBy(root, "waiting"));
  await page.until(
    `document.querySelector(".pd-board-heading")?.textContent.startsWith("To verify")`,
  );
  await page.emit("link:channels", movedBy(root, "refused"));
  await page.until(`document.querySelector(".pd-board-row .pd-state-failed") !== null`);
  assert.deepEqual(await headings(), ["Active1"]);
});

interface Place {
  x: number;
  y: number;
  right: number;
  bottom: number;
}

/** The boxes of the first match of each selector of the first row. */
const placesIn = (...selectors: string[]) =>
  page.eval<Place[]>(
    `${literal(selectors)}.map((s) => {
      const r = document.querySelector(".pd-board-row " + s).getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom }; })`,
  );

test("a waiting row with a status tag draws it on a line of its own under the place, and Allow stands under the command", async () => {
  const deck = new Deck();
  const root = deck.waiting("asks to run it", bash("ls -la"), ONE, 0, 5);
  deck.state(root, ONE, "verify", 6);
  await app(deck);
  await enter();
  const [title, where, tag, detail, allow] = await placesIn(
    ".pd-board-title",
    ".pd-board-where",
    ".pd-state",
    ".pd-board-detail",
    ".pd-board-act[data-primary]",
  );
  assert.ok(title && where && tag && detail && allow);
  assert.ok(where.y >= title.bottom - 0.5, "the place is under the title");
  assert.ok(tag.y >= where.bottom - 0.5, "the tag is under the place");
  assert.ok(detail.y >= tag.bottom - 0.5, "the step is under the tag");
  assert.ok(allow.y >= detail.bottom - 0.5, "Allow comes last");
  assert.ok(Math.abs(tag.x - where.x) <= 0.5, "the tag starts where the place does");
});

test("a running row with a status tag has it between the place and the step, away from Stop", async () => {
  const deck = new Deck();
  const root = deck.prompt("running one", ONE, 0);
  deck.start(root, ONE, 1);
  deck.line(task("Run the tests", { status: "in_progress", startedAt: at(2) }), root, ONE, 2);
  deck.state(root, ONE, "verify", 3);
  await app(deck);
  await enter();
  assert.equal(await page.eval(`document.querySelector(".pd-board-row").dataset.group`), "running");
  const [title, where, tag, detail, stop] = await placesIn(
    ".pd-board-title",
    ".pd-board-where",
    ".pd-state",
    ".pd-board-detail",
    ".pd-board-stop",
  );
  assert.ok(title && where && tag && detail && stop);
  assert.ok(where.y >= title.bottom - 0.5, "the place is under the title");
  assert.ok(tag.y >= where.bottom - 0.5, "the tag is under the place");
  assert.ok(detail.y >= tag.bottom - 0.5, "the step is under the tag");
  assert.ok(tag.right <= stop.x, "the tag stands left of Stop, not beside it as a second button");
});

test("only a row with a tag has the line: an Active row is as high as it was, a To verify row one pill higher", async () => {
  const deck = new Deck();
  deck.ended("plain", ONE, 10, 20);
  deck.state(deck.ended("checked", ONE, 30, 40), ONE, "verify", 41);
  await app(deck);
  await enter();
  const heights = await page.eval<Record<string, number>>(
    `Object.fromEntries([...document.querySelectorAll(".pd-board-row")].map((r) => [r.querySelector(".pd-board-title").textContent, r.getBoundingClientRect().height]))`,
  );
  assert.equal(await count(page, ".pd-board-row"), 2);
  assert.equal(await count(page, ".pd-board-row .pd-state"), 1, "Active draws no tag");
  const pill = await page.eval<number>(
    `parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--pill-height"))`,
  );
  assert.ok(
    Math.abs((heights.checked ?? 0) - (heights.plain ?? 0) - pill) <= 1,
    `${heights.checked} ${heights.plain}`,
  );
});

test("a keyboard left on nothing, as by a press on the panel's text, stays there when the board changes", async () => {
  const deck = new Deck();
  deck.ended("open one", ONE, 10, 20);
  await app(deck);
  await enter();
  await openRow("open one");
  await page.until(has(`${PANEL} .pd-thread-head`));
  await page.eval("void document.activeElement.blur()");
  const from = deck.views.length;
  deck.ended("another", ONE, 30, 40);
  await tell(page, { is: "delivered", views: deck.views.slice(from) as never });
  await page.until(`document.querySelectorAll(".pd-board-row").length === 2`);
  await frames(page);
  assert.equal(await page.eval("document.activeElement === document.body"), true);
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
    arrived,
    { is: "states" },
    columnAnswered(ONE_ID),
    // The board reads with the `Done` threads.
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
  // The sessions at rest wait for no history: all three rows are held.
  await opening();
  await page.emit("link:light", "reconnecting");
  await page.until(`document.querySelector(${literal(LOADING)}) === null`);
  assert.equal((await rowsOf()).length, 3, "off line");
  await page.emit("link:light", "connected");
  await frames(page);
  assert.equal((await rowsOf()).length, 3, "not taken back");

  await opening();
  await tell(page, { is: "unreached" });
  await page.until(`document.querySelector(${literal(LOADING)}) === null`);
  assert.equal((await rowsOf()).length, 3, "stopped");
});

// MARK: what the history is told

const pagesFor = async (): Promise<string[]> =>
  (await calls(page, "page")).map((c) => (c as { channel: string }).channel);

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

/** `world` and one session done, so that `Done` has a heading to open. */
function withDone(): Deck {
  const deck = world();
  deck.state(deck.ended("closed", ONE, 40, 50), ONE, "done", 51);
  return deck;
}

test("a channel arriving while Done is open is asked its first page, also after the choice moves to it", async () => {
  await app(withDone(), { fixtures: EACH_PAGE_ENDS });
  await enter();
  await page.click(FOLD);
  await frames(page);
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
  assert.ok((await clocks()) >= 1, "the rows' times run");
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
