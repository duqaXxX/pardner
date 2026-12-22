/**
 * The main window's side column in a window (P8 plan 4, "The side column"), with the buttons of the header:
 * real mouse and
 * keys. The Files and GitHub panels and the viewer's card are stand-ins (`window/pages/side.tsx`); the column's own rules are `side.test.ts`'s.
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DraftState, Prefs } from "../../../app/host-interface.ts";
import { CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { linkEvents } from "../reading/sidebar-link.ts";
import { Deck, ONE, ONE_ID } from "../requests/deck.ts";
import { ask, bash, CARD, focusCard, key, sent } from "../requests/page.ts";
import { count, rect } from "../rows/page.ts";
import { BOB, BOT, keyOf, type Ref } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import {
  answered,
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
const CELL = `${PANEL} [data-side]:not([inert])`;
const THREAD = `${PANEL} [data-side="thread"]`;
const LIST = `${THREAD} .pd-list`;
const FIELD = `${THREAD} .pd-composer-field [contenteditable]`;
const FILES = '.pd-channel-header [aria-label="Files on the bot machine"]';
const GITHUB = '.pd-channel-header [aria-label="GitHub pull requests, issues and commits"]';
const CLOSE = `${CELL} [aria-label="Close the panel"]`;
const ENTRY = '[data-nav="board:"]';
// After the talk's own channel by id, so that adding it does not move the window to it.
const OTHER = "ee".repeat(32);

const DRAFT: DraftState = {
  text: "",
  markers: [],
  files: [],
  generation: 1,
  entries: [],
  window: false,
};
const MARKS: Prefs = { ...PREFS, read: { floor: 0, marks: {} } };
const ANSWERS: Fixtures = {
  prefs: MARKS,
  send: { is: "queued", name: "ab".repeat(16) },
  draft: DRAFT,
  setDraft: { kept: true, generation: 1 },
  settled: undefined,
};

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
const block = (ref: Ref) => `.pd-block[data-message="${keyOf(ref)}"]`;

/** What the column draws: the side of the cell that takes the pointer, none when it is closed. */
const drawn = () =>
  page.eval<string | null>(
    `document.querySelector(${literal(CELL)})?.dataset.side ?? (document.querySelector("${PANEL}") ? "nothing" : null)`,
  );
const showing = (side: string | null) =>
  waitFor(`the column draws ${side}`, async () => (await drawn()) === side);

/** The selector's entries of the cell drawn, and the chosen one. */
const entries = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(`${CELL} .pd-selector button`)})].map((e) => e.textContent)`,
  );
const picked = () =>
  page.eval<string | null>(
    `document.querySelector(${literal(`${CELL} .pd-selector [aria-pressed="true"]`)})?.textContent ?? null`,
  );
/** Clicks the selector's entry `title` of the cell drawn. */
async function pick(title: string) {
  await page.eval(
    `void [...document.querySelectorAll(${literal(`${CELL} .pd-selector button`)})].forEach((b) => b.dataset.pick = b.textContent)`,
  );
  await page.click(`${CELL} .pd-selector [data-pick="${title}"]`);
}

/** The name of the header's status filter, an icon. */
const FILTER = "Status: Active, To verify, To publish";
const buttons = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll(".pd-channel-header button")].map((e) => e.ariaLabel ?? e.textContent)`,
  );

/** A talk whose thread is longer than the panel. */
function long(lines = 40): Talk {
  const talk = new Talk();
  for (let n = 0; n < lines; n++) talk.text(`reply ${n}`);
  return talk;
}

/** The bot's state of the channel, with or without a GitHub remote. */
const state = (talk: Talk, github: boolean) =>
  talk.put(8, BOT, {
    folder: "/srv/demo",
    state: "usable",
    defaults: { model: "default", effort: "default", mode: "normal" },
    working: [],
    ...(github && { github }),
  });

/** Delivers what `more` adds to the talk. */
async function arrives(talk: Talk, more: () => void) {
  const from = talk.views.length;
  more();
  await tell(page, delivered(talk, from));
  await frames(page);
}

/** The window, paired and uncovered, with the talk's channel on screen. */
async function open(talk: Talk, fixtures: Fixtures = {}) {
  await page.load("side.html", { ...FIXTURES, ...openedOn(CHANNEL_ID), ...ANSWERS, ...fixtures });
  await page.until("document.querySelector('#root > *') !== null");
  await paired(page);
  await tell(page, { is: "loaded" }, delivered(talk), { is: "unreached" });
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await page.eval("document.fonts.ready.then(() => true)");
  await page.eval(`void (window.__ups = 0, addEventListener("keyup", () => window.__ups++, true))`);
}

async function openThread(ref: Ref) {
  await page.click(`${block(ref)} .pd-summary`);
  await showing("thread");
  await page.until(has(`${THREAD} .pd-thread-head`));
  await frames(page);
}

// MARK: the header's buttons

test("the Files button shows its panel and closes it, and goes back to the thread when one is open", async () => {
  const talk = new Talk();
  await open(talk);
  assert.deepEqual(await buttons(), [FILTER, "Files on the bot machine", "Channel actions"]);
  assert.equal(await page.style(FILES, "app-region"), "no-drag");
  assert.equal(await count(page, PANEL), 0);
  await page.click(FILES);
  await showing("files");
  assert.deepEqual(await entries(), ["Files"]);
  assert.equal(await page.eval(`document.querySelector('${FILES}').ariaPressed`), "true");
  assert.deepEqual(
    await page.eval(`({ ...document.querySelector("${CELL} .pd-panel-body").dataset })`),
    { channel: CHANNEL_ID, thread: "" },
  );
  await page.click(FILES);
  await showing(null);
  assert.equal(await page.eval(`document.querySelector('${FILES}').ariaPressed`), "false");
  await openThread(talk.prompt);
  assert.deepEqual(await entries(), ["Thread", "Files"]);
  assert.equal(await picked(), "Thread");
  await page.click(FILES);
  await showing("files");
  assert.deepEqual(await entries(), ["Thread", "Files"]);
  assert.equal(await picked(), "Files");
  assert.equal(
    await page.eval(`document.querySelector("${CELL} .pd-panel-body").dataset.thread`),
    keyOf(talk.prompt),
  );
  await page.click(FILES);
  await showing("thread");
});

test("the GitHub button, entry and panel are there while the setting is on and the folder has a GitHub remote", async () => {
  const talk = new Talk();
  state(talk, false);
  await open(talk);
  assert.deepEqual(await buttons(), [FILTER, "Files on the bot machine", "Channel actions"]);
  await arrives(talk, () => state(talk, true));
  await page.until(has(GITHUB));
  assert.deepEqual(await buttons(), [
    FILTER,
    "Files on the bot machine",
    "GitHub pull requests, issues and commits",
    "Channel actions",
  ]);
  await openThread(talk.prompt);
  assert.deepEqual(await entries(), ["Thread", "Files", "GitHub"]);
  await page.click(GITHUB);
  await showing("github");
  // The setting turned off while it shows closes the column, and on brings it back.
  await page.emit("prefs:changed", { ...MARKS, githubPanel: false });
  await showing(null);
  assert.equal(await count(page, GITHUB), 0);
  await page.emit("prefs:changed", MARKS);
  await showing("github");
  await arrives(talk, () => state(talk, false));
  await showing(null);
  assert.equal(await count(page, GITHUB), 0);
  await page.click(FILES);
  await showing("files");
  assert.deepEqual(await entries(), ["Thread", "Files"]);
  await arrives(talk, () => state(talk, true));
  await pick("GitHub");
  await showing("github");
  await page.click(GITHUB);
  await showing("thread");
});

// MARK: the thread under a panel

test("the thread stays mounted under a panel, hidden and inert, and comes back as it was", async () => {
  const talk = long();
  await open(talk);
  await openThread(talk.prompt);
  await page.until(
    `((l) => l.scrollHeight - l.scrollTop - l.clientHeight < 2)(document.querySelector('${LIST}'))`,
  );
  const spot = await rect(page, LIST);
  await page.wheel(spot.left + 40, spot.top + 40, 300);
  await frames(page);
  const place = () => page.eval<number>(`document.querySelector('${LIST}').scrollTop`);
  const top = await place();
  await page.eval(`void (document.querySelector('${LIST}').dataset.kept = "yes")`);
  await pick("Files");
  await showing("files");
  assert.equal(await page.eval(`document.querySelector('${THREAD}').inert`), true);
  assert.equal(await page.style(THREAD, "visibility"), "hidden");
  // The two share one cell: the panel is drawn where the thread is.
  assert.deepEqual(await rect(page, CELL), await rect(page, THREAD));
  await arrives(talk, () => talk.text("a reply while it is hidden"));
  await pick("Thread");
  await showing("thread");
  assert.equal(await page.eval(`document.querySelector('${LIST}').dataset.kept`), "yes");
  assert.equal(await place(), top);
  assert.equal(await page.style(THREAD, "visibility"), "visible");
});

const typed = () => page.eval<string>(`document.querySelector('${FIELD}').textContent`);
/** A press of the header's Files button that moves no focus, as VoiceOver's or a shortcut's would. */
const toggle = () => page.eval(`void document.querySelector('${FILES}').click()`);
const within = () => page.eval<boolean>(`document.activeElement?.closest('${THREAD}') !== null`);

test("the hidden composer loses the keyboard, Tab does not reach it, and it has it back on return", async () => {
  const talk = new Talk();
  await open(talk);
  await openThread(talk.prompt);
  await page.until(has(FIELD));
  await page.click(FIELD);
  await page.type("a");
  await page.until(`document.querySelector('${FIELD}').textContent === "a"`);
  assert.equal(await within(), true);
  await toggle();
  await showing("files");
  await waitFor("the keyboard leaves", async () => !(await within()));
  await page.type("y");
  await key(page, "Enter");
  assert.equal(await typed(), "a", "typing went into the hidden composer");
  assert.deepEqual(await calls(page, "send"), [], "Return sent into the thread nobody sees");
  for (let n = 0; n < 30; n++) {
    await page.press("Tab");
    assert.equal(await within(), false, `Tab ${n} reached the hidden thread`);
  }
  await toggle();
  await showing("thread");
  await page.click(FIELD);
  assert.equal(await within(), true);
  await page.type("z");
  await page.until(`document.querySelector('${FIELD}').textContent.includes("z")`);
});

test("a request's card under a panel takes no key, and answers again once it is back", async () => {
  const talk = new Talk();
  ask(talk, bash("make test"));
  await open(talk);
  await openThread(talk.prompt);
  await page.until(has(CARD));
  await focusCard(page);
  await toggle();
  await showing("files");
  await waitFor("the keyboard leaves", async () => !(await within()));
  await key(page, "Enter");
  await page.eval(`void document.querySelector('${CARD}').focus()`);
  assert.equal(await within(), false, "a hidden card cannot be focused");
  await key(page, "Enter");
  assert.deepEqual(await sent(page), []);
  await toggle();
  await showing("thread");
  await focusCard(page);
  await key(page, "Enter");
  await waitFor("the answer", async () => (await sent(page)).length === 1);
});

test("a list open in the thread is closed when a panel covers it", async () => {
  const talk = new Talk();
  talk.line("Run: make test", { task: true, status: "in_progress" });
  await open(talk);
  await openThread(talk.prompt);
  await page.click(`${THREAD} .pd-activity-open`);
  await page.until(`document.querySelector('${THREAD} [popover]:popover-open') !== null`);
  await toggle();
  await showing("files");
  await page.until(`document.querySelector('${THREAD} [popover]:popover-open') === null`);
  // Its Escape is not left behind: the first press closes the column.
  await page.press("Escape");
  await showing(null);
});

// MARK: what is read

/** The newest mark written for the talk's thread. */
const mark = async (talk: Talk) => {
  const writes = (await calls(page, "setPrefs")) as { read?: Prefs["read"] }[];
  return writes.findLast((w) => w.read)?.read?.marks[`${CHANNEL_ID}/${keyOf(talk.prompt)}`];
};

test("the thread is marked read while the column draws it, never under a panel or a card", async () => {
  const talk = new Talk();
  talk.answer("one");
  await open(talk);
  await openThread(talk.prompt);
  await waitFor("the first mark", async () => (await mark(talk)) !== undefined);
  const first = (await mark(talk)) as number;
  await pick("Files");
  await showing("files");
  await arrives(talk, () => talk.answer("two"));
  assert.equal(await mark(talk), first, "under the Files panel");
  await pick("Thread");
  await showing("thread");
  await waitFor("read on return", async () => ((await mark(talk)) as number) > first);
  const second = (await mark(talk)) as number;

  const card = (up: boolean) =>
    page.eval(`void dispatchEvent(new CustomEvent("stand-card", { detail: ${up} }))`);
  await card(true);
  await page.until(has(".stand-card"));
  // The card is a sibling of the window, which nothing reaches under it, and Escape is the card's.
  assert.equal(await page.eval(`document.querySelector(".pd-window").inert`), true);
  assert.equal(
    await page.eval(`document.querySelector(".stand-card").closest(".pd-window")`),
    null,
  );
  await page.press("Escape");
  await arrives(talk, () => talk.answer("three"));
  assert.equal(await mark(talk), second, "under a card");
  assert.equal(await count(page, PANEL), 1, "the column is still there");
  await card(false);
  await page.until(gone(".stand-card"));
  await showing("thread");
  await waitFor("read once the card goes", async () => ((await mark(talk)) as number) > second);
  assert.equal(await page.eval(`document.querySelector(".pd-window").inert`), false);
});

// MARK: closing

test("the close button and Escape close the panel and the thread", async () => {
  const talk = new Talk();
  await open(talk);
  const selected = () => count(page, ".pd-block[data-selected]");
  await openThread(talk.prompt);
  assert.equal(await selected(), 1);
  await page.click(CLOSE);
  await showing(null);
  assert.equal(await selected(), 0);

  await openThread(talk.prompt);
  await pick("Files");
  await page.click(CLOSE);
  await showing(null);
  assert.equal(await selected(), 0, "the thread went with the panel");
  await page.click(FILES);
  assert.deepEqual(await entries(), ["Files"]);

  await page.click(`${CELL} input`);
  await page.press("Escape");
  await showing(null);

  await openThread(talk.prompt);
  await page.click(FILES);
  await showing("files");
  await page.press("Escape");
  await showing(null);
  assert.equal(await selected(), 0);

  await openThread(talk.prompt);
  await page.press("Escape");
  await showing(null);
});

test("opening a thread takes the column from a panel, also the thread that was open", async () => {
  const talk = new Talk();
  await open(talk);
  await openThread(talk.prompt);
  await page.click(FILES);
  await showing("files");
  await openThread(talk.prompt);
  assert.equal(await picked(), "Thread");
});

test("a panel does not come back with another pairing", async () => {
  const talk = new Talk();
  await open(talk);
  await page.click(FILES);
  await showing("files");
  await page.emit("link:phase", { is: "unpaired" });
  await page.until(has(".pd-gate"));
  await paired(page);
  await tell(page, delivered(talk));
  await page.until(has(".pd-block"));
  await frames(page);
  assert.equal(await drawn(), null);
});

// MARK: the channel and the board

/** A second channel in the sidebar. */
async function second() {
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
}

test("choosing another channel closes a panel, and it stays closed on the way back", async () => {
  const talk = new Talk();
  await open(talk);
  await second();
  await page.click(FILES);
  await showing("files");
  await choose(page, OTHER);
  await showing(null);
  assert.deepEqual(
    await page.eval("__mounted"),
    [CHANNEL_ID],
    "no panel was drawn, and so nothing asked, for the new channel",
  );
  await choose(page, CHANNEL_ID);
  await frames(page);
  assert.equal(await drawn(), null);
  await openThread(talk.prompt);
  await pick("Files");
  await choose(page, OTHER);
  await showing(null);
  await choose(page, CHANNEL_ID);
  await frames(page);
  assert.equal(await drawn(), null);
  assert.equal(await count(page, ".pd-block[data-selected]"), 0);
});

test("a channel missing from a refilled list for a moment closes its panel and keeps the open thread", async () => {
  const talk = new Talk();
  await open(talk);
  await second();
  await choose(page, CHANNEL_ID);
  await openThread(talk.prompt);
  await pick("Files");
  await showing("files");
  // A reset, whose refill reaches the other channel first: the window shows it, with the choice unchanged.
  const event = linkEvents();
  await tell(page, { is: "reset" }, event({ is: "add", channel: OTHER }));
  await showing(null);
  await tell(page, delivered(talk));
  await showing("thread");
});

test("a deletion of the channel shown closes its panel", async () => {
  const talk = new Talk();
  await open(talk);
  const event = linkEvents();
  await tell(page, event({ is: "add", channel: OTHER }));
  await page.until(has(`.pd-side-list [data-channel="${OTHER}"]`));
  await choose(page, OTHER);
  await page.click(FILES);
  await showing("files");
  await tell(page, event({ is: "erase", channel: OTHER }));
  await showing(null);
});

test("entering the sessions board turns the column back to the thread, whose selector then shows a panel over it", async () => {
  const deck = new Deck();
  const root = deck.ended("write the notes", ONE, 10, 20);
  await page.load("side.html", {
    ...FIXTURES,
    ...openedOn(ONE_ID),
    ...ANSWERS,
    prefs: { ...MARKS },
  });
  await paired(page);
  await tell(
    page,
    { is: "delivered", views: deck.views as never },
    names([[ONE_ID, "alpha"]]),
    { is: "loaded" },
    answered(ONE_ID),
    { is: "unreached" },
  );
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  const row = ".pd-board [data-place]";

  await page.click(FILES);
  await showing("files");
  await page.click(ENTRY);
  await page.until(has(".pd-board"));
  await showing(null);

  // With a thread open under the Files panel, the board turns back to it.
  await choose(page, ONE_ID);
  await page.until(has(".pd-block .pd-summary"));
  await page.click(".pd-block .pd-summary");
  await showing("thread");
  await page.click(FILES);
  await showing("files");
  await page.click(ENTRY);
  await page.until(has(".pd-board"));
  await showing("thread");

  await page.click(`${row} .pd-board-title`);
  await showing("thread");
  assert.deepEqual(await entries(), ["Thread", "Files"]);
  await pick("Files");
  await showing("files");
  assert.equal(await page.eval(has(`${row}[data-selected]`)), true, "the row keeps its band");
  assert.equal(await count(page, ".pd-board-dot"), 0);
  // The thread is not drawn: a reply that arrives now is unread.
  const from = deck.views.length;
  deck.answer(root, root, ONE, 30, "More.");
  await tell(page, { is: "delivered", views: deck.views.slice(from) as never });
  await page.until(has(".pd-board-dot"));
  await pick("Thread");
  await showing("thread");
  await page.until(gone(".pd-board-dot"));

  // Back to the channel the thread is in: the panel stays.
  await pick("Files");
  await choose(page, ONE_ID);
  await showing("files");
});

// MARK: the geometry

test("the selector stands whole under the channel's header, in the same place in the thread and in a panel, also at the least width", async () => {
  const talk = new Talk();
  talk.run();
  state(talk, true);
  await open(talk);
  await page.resize(942, 560);
  await openThread(talk.prompt);
  const selector = `${CELL} .pd-selector`;
  const header = await rect(page, "#pd-header");
  const places: { left: number; top: number }[] = [];
  for (const side of ["Thread", "Files", "GitHub"]) {
    await pick(side);
    await frames(page);
    const [panel, box, close] = [
      await rect(page, PANEL),
      await rect(page, selector),
      await rect(page, CLOSE),
    ];
    assert.ok(box.top >= header.bottom, `${side}: under the header`);
    assert.ok(box.left > panel.left && box.right <= close.left, `${side}: whole, left of close`);
    assert.ok(close.right <= panel.right, `${side}: close inside the panel`);
    assert.equal(box.height, 32);
    places.push({ left: box.left, top: box.top });
  }
  assert.deepEqual(places, [places[0], places[0], places[0]]);
  await page.resize(1400, 900);
});

test("under the selector the thread's title and data are two muted lines, 16 px each and 12 apart, in a head as high as Files'", async () => {
  const talk = new Talk();
  talk.say("title", "Fix the turn-end message");
  talk.put(
    1,
    BOT,
    { say: "turn-end", markdown: "4s", session: "Opus · Effort high" },
    { inThread: true },
  );
  // `Active` has no tag: a thread to verify has one.
  talk.put(
    11,
    BOB,
    { state: "verify" },
    { inThread: true, re: [BOB, 0xf1], field: { slot: "state", senderKind: "app" } },
  );
  await open(talk);
  await openThread(talk.prompt);
  const [selector, title, data] = [
    await rect(page, `${CELL} .pd-selector`),
    await rect(page, `${CELL} .pd-thread-title`),
    await rect(page, `${CELL} .pd-session`),
  ];
  assert.deepEqual([title.left, data.left], [selector.left, selector.left]);
  assert.deepEqual([title.height, data.height], [16, 16]);
  // The state is no button of the selector's row here, which has no room for it: it ends the title's line, which stays 16 px.
  const [mark, panel] = [await rect(page, `${CELL} .pd-state`), await rect(page, PANEL)];
  assert.ok(
    mark.left >= title.right && mark.right <= panel.right,
    "at the end of the title's line",
  );
  assert.ok(Math.abs(mark.top + mark.bottom - title.top - title.bottom) < 2, "on the title's line");
  assert.equal(data.top - title.bottom, 12);
  assert.equal(await page.style(`${CELL} .pd-thread-head`, "padding-bottom"), "4px");
  assert.equal(await page.style(`${CELL} .pd-thread-title`, "font-size"), "13px");
  // What the three heads hold under the selector with two lines of 16 px: 6 + 6 + 40 + 6 + 8.
  const head = await rect(page, `${CELL} .pd-thread-head`);
  const border = parseFloat(await page.style(`${CELL} .pd-thread-head`, "border-bottom-width"));
  assert.ok(Math.abs(head.bottom - border - selector.bottom - 66) < 0.6);
  await pick("Files");
  await showing("files");
  assert.equal(await page.style(`${CELL} .pd-panel-meta`, "margin-top"), "6px");
  assert.equal(await page.style(`${CELL} .pd-panel-head`, "padding-bottom"), "8px");
});

test("at the least width the board's Go to is cut before the head's buttons", async () => {
  const deck = new Deck();
  deck.ended("write the notes", ONE, 10, 20);
  await page.resize(942, 560);
  await page.load("side.html", { ...FIXTURES, ...ANSWERS });
  await paired(page);
  await tell(
    page,
    { is: "delivered", views: deck.views as never },
    names([[ONE_ID, "a-very-long-channel-name-that-fits-no-narrow-column"]]),
    { is: "loaded" },
    answered(ONE_ID),
    { is: "unreached" },
  );
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await page.click(ENTRY);
  await page.until(has(".pd-board"));
  await page.click(".pd-board [data-place] .pd-board-title");
  await showing("thread");
  const [panel, selector, go, close] = [
    await rect(page, PANEL),
    await rect(page, `${CELL} .pd-selector`),
    await rect(page, `${CELL} .pd-thread-go`),
    await rect(page, CLOSE),
  ];
  assert.ok(
    close.right <= panel.right,
    `close at ${close.right}, the panel ends at ${panel.right}`,
  );
  assert.ok(go.left >= selector.right && go.right <= close.left, "between the selector and close");
  await page.resize(1400, 900);
});
