/**
 * The channel's filter on its threads' states in the app's own window (thread state design 7): the filter button of the header, the threads it
 * hides and dims, its dot, and a thread opened from the board or by `#channel` that ticks its state. Synthetic content.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Reading } from "../../../app/host-interface.ts";
import { fromHex } from "../../../app/pages/shared/reading/ids.ts";
import { head } from "../../../src/protocol/items.ts";
import type { Fixtures } from "../fake-host.ts";
import { Deck, keyOf, ONE, ONE_ID, type Ref, TWO, TWO_ID } from "../requests/deck.ts";
import { bash, has, QUEUED, READ } from "../requests/page.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import {
  answered,
  arrangement,
  arrived,
  calls,
  choose,
  frames,
  names,
  open,
  openedOn,
  paired,
  tell,
} from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

let page: Page;
before(async () => {
  page = await openPage();
  await page.resize(1300, 800);
});
after(() => page.close());

const CHIP = '.pd-channel-header [data-chip="state"]';
const DOT = `${CHIP} .pd-dot`;
const block = (ref: Ref) => `.pd-block[data-message="${keyOf(ref)}"]`;

async function app(deck: Deck, fixtures: Fixtures = {}): Promise<void> {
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
    names([[ONE_ID, "alpha"]]),
    { is: "loaded" },
    { is: "states" },
    answered(ONE_ID),
    { is: "unreached" },
  );
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await frames(page);
}

/** An open session, a done one, a text between people and a session set `To publish`. */
function world() {
  const deck = new Deck();
  const open = deck.ended("still open", ONE, 10, 20);
  const closed = deck.ended("closed", ONE, 30, 40);
  deck.state(closed, ONE, "done", 41);
  const text = deck.send("text", ONE, 2, { markdown: "lunch?" }, 50);
  const ready = deck.ended("ready to publish", ONE, 60, 70);
  deck.state(ready, ONE, "publish", 71);
  return { deck, open, closed, text, ready };
}

/** Ticks or unticks `label` in the chip's menu. */
async function tick(label: string): Promise<void> {
  await page.click(CHIP);
  await page.until(has(".pd-results-chip-menu"));
  await page.eval(
    `void [...document.querySelectorAll(".pd-results-chip-choice")].find((c) => c.lastChild.textContent === ${literal(label)}).click()`,
  );
  await frames(page);
}

/** What a button that is an icon is named. */
const named = (selector: string) =>
  page.eval<string>(`document.querySelector(${literal(selector)}).getAttribute("aria-label")`);

/** Answers the menu a right click on the block of `root` pops with what the page's `popMenu` fixture names. */
async function pickStatus(root: Ref): Promise<void> {
  await page.eval(
    `void document.querySelector(${literal(`${block(root)} .pd-summary`)}).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }))`,
  );
}

const opacity = (selector: string) =>
  page.eval<string>(`getComputedStyle(document.querySelector(${literal(selector)})).opacity`);

test("a Done thread is hidden until Done is ticked, then dimmed; the chip names the ticks and they are kept for the channel", async () => {
  const { deck, open, closed, text, ready } = world();
  await app(deck);
  assert.equal(await named(CHIP), "Status: Active, To verify, To publish");
  assert.equal(await page.eval<boolean>(has(block(ready))), true, "To publish is shown by default");
  assert.equal(await page.eval<boolean>(has(`${CHIP}[data-marked]`)), false, "the usual choice");
  assert.equal(await page.eval<boolean>(has(block(open))), true);
  assert.equal(await page.eval<boolean>(has(block(text))), true, "a text is no session's thread");
  assert.equal(await page.eval<boolean>(has(block(closed))), false);
  await tick("Done");
  assert.equal(await named(CHIP), "Status: All");
  assert.equal(await page.eval<boolean>(has(`${CHIP}[data-marked]`)), true);
  await page.click(CHIP);
  assert.equal(await page.text(".pd-results-chip-heading"), "Status");
  // The button stands near the window's right edge: its popup opens leftwards and stays inside.
  assert.ok(
    await page.eval<boolean>(
      `((box) => box.left >= 0 && box.right <= innerWidth)(document.querySelector(".pd-results-chip-menu").getBoundingClientRect())`,
    ),
  );
  await page.click(CHIP);
  assert.equal(await page.eval<boolean>(has(block(closed))), true);
  assert.equal(await opacity(`${block(closed)} > *`), "0.55");
  assert.equal(await opacity(`${block(open)} > *`), "1");
  const written = (await calls(page, "setPrefs")) as { stateFilters?: unknown }[];
  assert.deepEqual(
    written.flatMap((change) => change.stateFilters ?? []),
    [{ [ONE_ID]: ["active", "verify", "publish", "done"] }],
  );
});

test("the last tick cannot be taken off", async () => {
  await app(world().deck);
  await tick("To verify");
  await tick("To publish");
  await tick("Active");
  // The hidden To publish thread has a reply not read, which the name adds.
  assert.match(await named(CHIP), /^Status: Active(\.|$)/);
  assert.equal(await page.eval<boolean>(has(`${CHIP}[data-marked]`)), true);
});

test("a thread marked Done from its summary leaves the channel", async () => {
  const { deck, open } = world();
  await app(deck, { popMenu: "done" });
  await pickStatus(open);
  await waitFor("the state is sent", async () => (await calls(page, "send")).length === 1);
  await page.emit("link:channels", {
    outboxes: {
      [ONE_ID]: [
        {
          name: QUEUED,
          ...head("state"),
          thread: { device: keyOf(open).slice(0, 64), name: keyOf(open).slice(64) },
          content: JSON.stringify({ state: "done" }).padEnd(32),
          state: "waiting",
          files: [],
        },
      ],
    },
    unreadable: [],
    undelivered: {},
  });
  await page.until(`document.querySelector(${literal(block(open))}) === null`);
});

test("a Done pick the relay refuses brings the thread back, which says Not saved.", async () => {
  const { deck, open } = world();
  await app(deck, { popMenu: "done" });
  await pickStatus(open);
  await waitFor("the state is sent", async () => (await calls(page, "send")).length === 1);
  const item = (state: "waiting" | "refused") => ({
    name: QUEUED,
    ...head("state"),
    thread: { device: keyOf(open).slice(0, 64), name: keyOf(open).slice(64) },
    content: JSON.stringify({ state: "done" }).padEnd(32),
    state,
    files: [],
  });
  const channels = (state: "waiting" | "refused") => ({
    outboxes: { [ONE_ID]: [item(state)] },
    unreadable: [],
    undelivered: state === "refused" ? { [ONE_ID]: [item(state)] } : {},
  });
  await page.emit("link:channels", channels("waiting"));
  await page.until(`document.querySelector(${literal(block(open))}) === null`);
  await page.emit("link:channels", channels("refused"));
  await page.until(has(`${block(open)} .pd-state-failed`));
});

test("a thread that waits is drawn though its state is not ticked, and the chip has a dot for a hidden unread reply", async () => {
  const { deck } = world();
  const waits = deck.waiting("asks", bash("ls"), ONE, 60, 61);
  deck.state(waits, ONE, "done", 62);
  await app(deck);
  assert.equal(await page.eval<boolean>(has(block(waits))), true);
  assert.equal(await page.eval<boolean>(has(DOT)), false, "a Done thread has no unread reply");
  await tick("Active");
  assert.equal(
    await page.eval<boolean>(has(DOT)),
    true,
    "the hidden open thread's reply is not read",
  );
  await tick("Active");
  assert.equal(await page.eval<boolean>(has(DOT)), false, "nothing unread is hidden");
});

const enterBoard = async () => {
  await page.click('[data-nav="board:"]');
  await page.until(has(".pd-board"));
  await page.click(".pd-board-fold");
  await page.until(has(".pd-board-fold[aria-expanded='true']"));
  await frames(page);
};

test("`Go to` the channel on a Done thread open on the board ticks Done, and the channel shows its message", async () => {
  const { deck, closed } = world();
  await app(deck);
  await enterBoard();
  await page.eval(
    `void [...document.querySelectorAll(".pd-board-title")].find((t) => t.textContent.includes("closed")).click()`,
  );
  await page.click("#pd-panel .pd-thread-go");
  await page.until(has(block(closed)));
  assert.equal(await named(CHIP), "Status: All");
});

test("`Go to` the channel on a thread set Done while open shows its message", async () => {
  const { deck, open } = world();
  await app(deck);
  await page.click('[data-nav="board:"]');
  await page.until(has(".pd-board-title"));
  await page.eval(
    `void [...document.querySelectorAll(".pd-board-title")].find((t) => t.textContent.includes("still open")).click()`,
  );
  await page.until(has("#pd-panel .pd-thread-head"));
  // Set Done from another device while the panel holds the thread.
  const from = deck.views.length;
  deck.state(open, ONE, "done", 900);
  await tell(page, { is: "delivered", views: deck.views.slice(from) as never });
  await page.click("#pd-panel .pd-thread-go");
  await page.until(has(block(open)));
  assert.equal(await named(CHIP), "Status: All");
});

test("a Done thread opened from the board is shown by its channel afterwards", async () => {
  const { deck, closed } = world();
  await app(deck);
  await enterBoard();
  await page.eval(
    `void [...document.querySelectorAll(".pd-board-title")].find((t) => t.textContent.includes("closed")).click()`,
  );
  await page.until(has("#pd-panel .pd-thread-head"));
  await page.click(`[data-channel="${ONE_ID}"] .pd-row-main`);
  await page.until(has(block(closed)));
});

test("the window opened on a hidden thread's `#channel` ticks its state and brings it to the top", async () => {
  const deck = new Deck();
  const closed = deck.ended("closed", ONE, 0, 5);
  deck.state(closed, ONE, "done", 6);
  for (let n = 1; n <= 20; n++) deck.ended(`task ${n}`, ONE, n * 10, n * 10 + 5);
  await app(deck);
  assert.equal(await page.eval<boolean>(has(block(closed))), false);
  await page.set({
    windowContent: { kind: "main", channel: ONE_ID, thread: keyOf(closed), inChannel: true },
  });
  await page.emit("window:content-changed", undefined);
  await page.until(has(block(closed)));
  await frames(page);
  const under = await page.eval<number>(
    `document.querySelector(${literal(block(closed))}).getBoundingClientRect().top - document.querySelector(${literal(block(closed))}).closest(".pd-list").getBoundingClientRect().top`,
  );
  assert.ok(Math.abs(under) < 40, `the thread is at the top, not ${under} under it`);
  assert.deepEqual(await named(CHIP), "Status: All");
});

test("a page that brings a screenful of rows, all of them hidden, is followed by the next one", async () => {
  const deck = new Deck();
  const add = (n: number) => {
    const root = deck.ended(`task ${n}`, ONE, n * 10, n * 10 + 5);
    deck.state(root, ONE, "done", n * 10 + 6);
  };
  // More rows than one read asks for, so that the pages after it are the older-messages row's own.
  for (let n = 40; n < 71; n++) add(n);
  await open(page, { ...openedOn(ONE_ID), prefs: READ });
  await paired(page);
  await tell(
    page,
    { is: "delivered", views: deck.views as never },
    names([[ONE_ID, "alpha"]]),
    { is: "loaded" },
    { is: "states" },
  );
  const asked = async () => (await calls(page, "page")).length;
  const answer = (): Reading => ({
    is: "page",
    // The reading without `Done`, the usual filter's.
    value: { do: "page", channel: fromHex(ONE_ID), done: false, open: true },
  });
  await waitFor("the first page", async () => (await asked()) === 1);
  await tell(page, answer());
  await waitFor("the row asks a page", async () => (await asked()) === 2);
  assert.equal(await page.eval<number>(`document.querySelectorAll(".pd-block").length`), 0);
  const before = deck.views.length;
  for (let n = 5; n < 35; n++) add(n);
  await tell(page, { is: "delivered", views: deck.views.slice(before) as never }, answer());
  await waitFor("and the next one", async () => (await asked()) === 3);
});

test("a channel come back to draws its rows in the first frame, with no spinner and no page asked", async () => {
  const deck = new Deck();
  // Thirty-five threads not `Done`, past a go's rows, among as many `Done`, the usual filter.
  for (let n = 1; n <= 70; n++) {
    const root = deck.ended(`task ${n}`, ONE, n * 10, n * 10 + 5);
    if (n % 2 !== 0) deck.state(root, ONE, "done", n * 10 + 6);
  }
  deck.send("text", TWO, 2, { markdown: "elsewhere" }, 800);
  await open(page, { ...openedOn(ONE_ID), prefs: READ });
  await paired(page);
  await page.emit("link:light", "connected"); // on line: a first go that waits shows its spinner
  await tell(
    page,
    { is: "delivered", views: deck.views as never },
    names([
      [ONE_ID, "alpha"],
      [TWO_ID, "beta"],
    ]),
    arrangement([]),
    { is: "loaded" },
    { is: "states" },
    arrived,
  );
  const asked = async () => (await calls(page, "page")).length;
  // Older pages are left in the first channel, so a go made again on the way back would ask one.
  const answer = (channel: string, done: boolean): Reading => ({
    is: "page",
    value: { do: "page", channel: fromHex(channel), done, open: true },
  });
  await waitFor("the first page", async () => (await asked()) === 1);
  assert.deepEqual(await calls(page, "page"), [{ channel: ONE_ID, open: true }]);
  assert.equal(await page.eval<boolean>(has(".pd-channel-loading")), true, "the first go waits");
  await tell(page, answer(ONE_ID, false));
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await frames(page);
  assert.equal(await asked(), 1, "the list fills the column: its top row asks nothing");
  const rows = await page.eval<number>(`document.querySelectorAll(".pd-block").length`);
  await choose(page, TWO_ID);
  await waitFor("the other channel's page", async () => (await asked()) === 2);
  await tell(page, answer(TWO_ID, true));
  await page.until(`document.querySelectorAll(".pd-block").length === 1`);
  await page.click(`[data-channel="${ONE_ID}"] .pd-row-main`);
  // Read in the first frame that draws the channel again.
  const drawn = await page.eval<{ rows: number; spinner: boolean }>(
    `new Promise((resolve) => {
      const look = () => {
        if (document.querySelector(".pd-channel-header h1, #pd-header h1")?.textContent !== "#alpha")
          return requestAnimationFrame(look);
        const rows = document.querySelectorAll(".pd-block").length;
        const spinner = document.querySelector(".pd-channel-loading") !== null;
        if (rows || spinner) resolve({ rows, spinner });
        else requestAnimationFrame(look);
      };
      look();
    })`,
  );
  assert.deepEqual(drawn, { rows, spinner: false });
  await frames(page);
  assert.equal(await asked(), 2, "no page is asked on the way back");
});
