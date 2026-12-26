/**
 * The main window's side column in a window (P8 plan 4, "The side column"), with the icons of its head (#618, decision 14) and the
 * buttons of the channel's header: real mouse and
 * keys. The Files and GitHub panels and the viewer's card are stand-ins (`window/pages/side.tsx`); the column's own rules are `side.test.ts`'s.
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DraftState, Prefs } from "../../../app/host-interface.ts";
import { CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { linkEvents } from "../reading/sidebar-link.ts";
import { BOT as DECK_BOT, Deck, ONE, ONE_ID } from "../requests/deck.ts";
import { ask, bash, CARD, focusCard, key, sent } from "../requests/page.ts";
import { count, rect } from "../rows/page.ts";
import { BOB, BOT, keyOf, type Ref, task } from "../rows/session.ts";
import { computed } from "../window/components.ts";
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
const CELL = `${PANEL} [data-side]:not(:has(> .pd-thread-body[inert]))`;
const THREAD = `${PANEL} [data-side="thread"]`;
const BODY = `${THREAD} .pd-thread-body`;
/** The column's one head: the open thread's, or the view's own. */
const HEAD = `${PANEL} .pd-thread-head`;
const TITLE = `${HEAD} .pd-thread-title`;
/** The head's icon of a view. */
const ICON = (view: "files" | "github") => `${HEAD} [data-view="${view}"]`;
const LIST = `${THREAD} .pd-list`;
const FIELD = `${THREAD} .pd-composer-field [contenteditable]`;
const FILES = '.pd-channel-header [aria-label="Files on the bot machine"]';
const GITHUB = '.pd-channel-header [aria-label="GitHub pull requests, issues and commits"]';
/** The close button of a thread's head, and of a view with no thread. */
const CLOSE_THREAD = `${HEAD} [aria-label="Close the thread"]`;
const CLOSE_VIEW = `${HEAD} [aria-label="Close the panel"]`;
const FILES_LABEL = "Files on the bot machine";
const GITHUB_LABEL = "GitHub pull requests, issues and commits";
const ENTRY = '[data-nav="board:"]';
// After the talk's own channel by id, so that adding it does not move the window to it.
const OTHER = "ee".repeat(32);

const DRAFT: DraftState = {
  text: "",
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

/** The head's view icons, in order, each with whether it is pressed. */
const icons = () =>
  page.eval<[string, string | null][]>(
    `[...document.querySelectorAll(${literal(`${HEAD} [data-view]`)})].map((e) => [e.dataset.view, e.ariaPressed])`,
  );
const titled = () => page.eval<string>(`document.querySelector(${literal(TITLE)}).textContent`);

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
  talk.say("title", "Fix the turn-end message");
  await open(talk);
  assert.deepEqual(await buttons(), [FILTER, FILES_LABEL, "Channel actions"]);
  assert.equal(await page.style(FILES, "app-region"), "no-drag");
  assert.equal(await count(page, PANEL), 0);
  await page.click(FILES);
  await showing("files");
  // With no thread the title is the view's name.
  assert.equal(await titled(), "Files");
  assert.deepEqual(await icons(), [["files", "true"]]);
  assert.equal(await page.eval(`document.querySelector('${FILES}').ariaPressed`), "true");
  assert.deepEqual(
    await page.eval(`({ ...document.querySelector("${CELL} .pd-panel-body").dataset })`),
    { channel: CHANNEL_ID, thread: "" },
  );
  await page.click(FILES);
  await showing(null);
  assert.equal(await page.eval(`document.querySelector('${FILES}').ariaPressed`), "false");
  await openThread(talk.prompt);
  assert.deepEqual(await icons(), [["files", "false"]]);
  await page.click(FILES);
  await showing("files");
  assert.deepEqual(await icons(), [["files", "true"]]);
  assert.equal(await titled(), "Fix the turn-end message", "the title stays");
  assert.equal(
    await page.eval(`document.querySelector("${CELL} .pd-panel-body").dataset.thread`),
    keyOf(talk.prompt),
  );
  await page.click(FILES);
  await showing("thread");
});

test("the GitHub button, icon and panel are there while the setting is on and the folder has a GitHub remote", async () => {
  const talk = new Talk();
  state(talk, false);
  await open(talk);
  assert.deepEqual(await buttons(), [FILTER, FILES_LABEL, "Channel actions"]);
  await arrives(talk, () => state(talk, true));
  await page.until(has(GITHUB));
  assert.deepEqual(await buttons(), [FILTER, FILES_LABEL, GITHUB_LABEL, "Channel actions"]);
  await openThread(talk.prompt);
  assert.deepEqual(await icons(), [
    ["files", "false"],
    ["github", "false"],
  ]);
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
  assert.deepEqual(await icons(), [["files", "true"]]);
  await arrives(talk, () => state(talk, true));
  await page.until(has(ICON("github")));
  await page.click(ICON("github"));
  await showing("github");
  await page.click(GITHUB);
  await showing("thread");
});

// MARK: the head's icons (#618, decision 14)
// In a window: real presses and keys, the focus they leave and the pressed look. Which side a press leads to is `side.test.ts`'s.

/** The names and tooltips of the head's buttons, left to right. */
const headButtons = () =>
  page.eval<[string, string][]>(
    `[...document.querySelectorAll(${literal(`${HEAD} .pd-thread-buttons > .pd-head-group > button`)})].map((e) => [e.ariaLabel, e.title])`,
  );
/** Each name with the same words as its tooltip. */
const named = (...labels: string[]) => labels.map((label) => [label, label]);

test("Files and GitHub open and close from the head's icons, by pointer and keyboard, the shown one marked, and no selector is left", async () => {
  const talk = new Talk();
  talk.say("title", "Fix the turn-end message");
  state(talk, true);
  await open(talk);
  await openThread(talk.prompt);
  assert.equal(await count(page, `${PANEL} .pd-selector`), 0);
  assert.deepEqual(
    await headButtons(),
    named(
      "Search in this thread",
      "Note",
      FILES_LABEL,
      GITHUB_LABEL,
      "Thread actions",
      "Close the thread",
    ),
  );
  assert.equal(await page.style(ICON("files"), "cursor"), "pointer");
  const idle = await page.style(ICON("files"), "background-color");
  await page.click(ICON("files"));
  await showing("files");
  assert.equal(await count(page, `${PANEL} .pd-selector`), 0);
  assert.deepEqual(await icons(), [
    ["files", "true"],
    ["github", "false"],
  ]);
  const colour = (name: string, property: string) =>
    computed(page, property, `var(--color-${name})`);
  assert.equal(
    await page.style(ICON("files"), "background-color"),
    await colour("brand-soft", "background-color"),
  );
  assert.equal(await page.style(ICON("files"), "color"), await colour("brand-text", "color"));
  assert.notEqual(await page.style(ICON("files"), "background-color"), idle);
  assert.equal(await page.style(ICON("github"), "background-color"), idle);
  // The other view's icon takes its place, and its own goes back to the conversation.
  await page.click(ICON("github"));
  await showing("github");
  assert.deepEqual(await icons(), [
    ["files", "false"],
    ["github", "true"],
  ]);
  assert.equal(await titled(), "Fix the turn-end message");
  await page.click(ICON("github"));
  await showing("thread");

  // By the keyboard: the icon keeps the focus, so a second Return goes back.
  for (const pressed of ["Enter", "Space"]) {
    await page.eval(`void document.querySelector(${literal(ICON("files"))}).focus()`);
    await key(page, pressed);
    await showing("files");
    await key(page, pressed);
    await showing("thread");
  }
});

test("with no thread open the head is the view's name, its icons and close, and the pressed icon closes the column", async () => {
  const talk = new Talk();
  state(talk, true);
  await open(talk);
  await page.click(GITHUB);
  await showing("github");
  assert.equal(await titled(), "GitHub");
  assert.deepEqual(await headButtons(), named(FILES_LABEL, GITHUB_LABEL, "Close the panel"));
  assert.equal(await count(page, `${HEAD} .pd-session`), 0);
  await page.click(ICON("files"));
  await showing("files");
  assert.equal(await titled(), "Files");
  await page.eval(`void document.querySelector(${literal(ICON("files"))}).focus()`);
  await key(page, "Enter");
  await showing(null);
});

test("the search of the thread, pressed over Files, goes back to the conversation with its field", async () => {
  const talk = new Talk();
  await open(talk);
  await openThread(talk.prompt);
  await page.click(ICON("files"));
  await showing("files");
  await page.click(`${HEAD} [aria-label="Search in this thread"]`);
  await showing("thread");
  await page.until(has(`${THREAD} .pd-thread-search`));
  await page.until(
    `document.activeElement?.closest(${literal(`${THREAD} .pd-thread-search`)}) !== null`,
  );
});

// MARK: the thread under a panel

test("the thread stays mounted under a panel, hidden and inert, its head over it, and comes back as it was", async () => {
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
  const head = await rect(page, HEAD);
  await page.click(ICON("files"));
  await showing("files");
  assert.equal(await page.eval(`document.querySelector('${BODY}').inert`), true);
  assert.equal(await page.style(BODY, "visibility"), "hidden");
  // The head stays where it was, and the panel is drawn under it, where the thread's replies are.
  assert.deepEqual(await rect(page, HEAD), head);
  assert.equal(await page.style(HEAD, "visibility"), "visible");
  assert.deepEqual(await rect(page, CELL), await rect(page, BODY));
  await arrives(talk, () => talk.text("a reply while it is hidden"));
  await page.click(ICON("files"));
  await showing("thread");
  assert.equal(await page.eval(`document.querySelector('${LIST}').dataset.kept`), "yes");
  assert.equal(await place(), top);
  assert.equal(await page.style(BODY, "visibility"), "visible");
});

const typed = () => page.eval<string>(`document.querySelector('${FIELD}').textContent`);
/** A press of the header's Files button that moves no focus, as VoiceOver's or a shortcut's would. */
const toggle = () => page.eval(`void document.querySelector('${FILES}').click()`);
const within = () => page.eval<boolean>(`document.activeElement?.closest('${BODY}') !== null`);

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
  await page.click(ICON("files"));
  await showing("files");
  await arrives(talk, () => talk.answer("two"));
  assert.equal(await mark(talk), first, "under the Files panel");
  await page.click(ICON("files"));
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
  await page.click(CLOSE_THREAD);
  await showing(null);
  assert.equal(await selected(), 0);

  await openThread(talk.prompt);
  await page.click(ICON("files"));
  await page.click(CLOSE_THREAD);
  await showing(null);
  assert.equal(await selected(), 0, "the thread went with the panel");
  await page.click(FILES);
  await showing("files");
  await page.click(CLOSE_VIEW);
  await showing(null);
  await page.click(FILES);
  assert.deepEqual(await icons(), [["files", "true"]]);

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
  assert.deepEqual(await icons(), [["files", "false"]]);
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
  await page.click(ICON("files"));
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
  await page.click(ICON("files"));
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

test("entering the sessions board turns the column back to the thread, whose icons then show a panel over it", async () => {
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
  assert.deepEqual(await icons(), [["files", "false"]]);
  await page.click(ICON("files"));
  await showing("files");
  assert.equal(await page.eval(has(`${row}[data-selected]`)), true, "the row keeps its band");
  assert.equal(await count(page, ".pd-dot"), 0);
  // The thread is not drawn: a reply that arrives now is unread.
  const from = deck.views.length;
  deck.answer(root, root, ONE, 30, "More.");
  await tell(page, { is: "delivered", views: deck.views.slice(from) as never });
  await page.until(has(".pd-dot"));
  await page.click(ICON("files"));
  await showing("thread");
  await page.until(gone(".pd-dot"));

  // Back to the channel the thread is in: the panel stays.
  await page.click(ICON("files"));
  await choose(page, ONE_ID);
  await showing("files");
});

// MARK: the geometry

/** The boxes of the head's buttons, left to right. */
const headBoxes = () =>
  page.eval<{ left: number; right: number; top: number; height: number }[]>(
    `[...document.querySelectorAll(${literal(`${HEAD} .pd-thread-buttons .pd-head-group > button`)})].map((e) => {
      const { left, right, top, height } = e.getBoundingClientRect();
      return { left, right, top, height };
    })`,
  );

test("the head stands whole under the channel's header, its icons in the same place in the thread and in a panel, also at the least width", async () => {
  const talk = new Talk();
  talk.say("title", "Retry a failed payment, and say so to the customer who waits for it");
  talk.run();
  state(talk, true);
  await open(talk);
  await page.resize(942, 560);
  await openThread(talk.prompt);
  const header = await rect(page, "#pd-header");
  const places: unknown[] = [];
  for (const view of [undefined, "files", "github"] as const) {
    if (view !== undefined) await page.click(ICON(view));
    await showing(view ?? "thread");
    await frames(page);
    const [panel, head, title, boxes] = [
      await rect(page, PANEL),
      await rect(page, HEAD),
      await rect(page, TITLE),
      await headBoxes(),
    ];
    assert.equal(boxes.length, 6, `${view}: search, note, Files, GitHub, menu and close`);
    assert.ok(head.top >= header.bottom, `${view}: under the header`);
    assert.ok(title.width >= 40, `${view}: the title is still to be read, ${title.width}px`);
    assert.ok((boxes[0]?.left ?? 0) >= title.right, `${view}: the title ends before the icons`);
    assert.ok((boxes.at(-1)?.right ?? 0) <= panel.right, `${view}: close inside the panel`);
    for (const box of boxes) assert.equal(box.height, 26);
    places.push(boxes);
  }
  assert.deepEqual(places, [places[0], places[0], places[0]]);
  await page.resize(1400, 900);
});

test("the head is one in the thread and over a panel: the title's row, then the session's data", async () => {
  const talk = new Talk();
  talk.say("title", "Fix the turn-end message");
  talk.put(
    1,
    BOT,
    { say: "turn-end", markdown: "4s", session: "Opus · ctx 7%" },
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
  const parts = async () => [
    await rect(page, `${HEAD} .pd-thread-title-row`),
    await rect(page, TITLE),
    await rect(page, `${HEAD} .pd-session`),
  ];
  const before = await parts();
  const [row, title, data] = before;
  assert.equal(row?.height, 44);
  assert.ok((data?.top ?? 0) >= (row?.bottom ?? 0), "the data are the second row");
  const [tag, first] = [await rect(page, `${HEAD} .pd-state`), (await headBoxes())[0]];
  assert.ok(tag.left >= (title?.right ?? 0) && tag.right <= (first?.left ?? 0), "after the title");
  await page.click(ICON("files"));
  await showing("files");
  assert.deepEqual(await parts(), before);
});

/** The head's title row, title, `Go to`, status tag and icons as drawn, each with whether its words are cut. */
const headLayout = () =>
  page.eval<{
    row: Drawn;
    title: Drawn;
    go: Drawn | null;
    tag: Drawn | null;
    buttons: Drawn[];
  }>(`(() => {
    const head = ${literal(HEAD)};
    const box = (el) => {
      if (el === null) return null;
      const { left, right, top, bottom, width, height } = el.getBoundingClientRect();
      return { left, right, top, bottom, width, height, cut: el.scrollWidth > el.clientWidth };
    };
    const one = (s) => box(document.querySelector(head + " " + s));
    return {
      row: one(".pd-thread-title-row"), title: one(".pd-thread-title"), go: one(".pd-thread-go"), tag: one(".pd-state"),
      buttons: [...document.querySelectorAll(head + " .pd-head-group > button")].map(box),
    };
  })()`);
type Drawn = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
  cut: boolean;
};

/** Holds the head with no room on row 1: the title is read, the icons stand on one line, and `under` take a line below them. */
async function assertPlacesUnder(under: ("go" | "tag")[], icons: number) {
  await frames(page);
  const panel = await rect(page, PANEL);
  const head = await headLayout();
  const said = JSON.stringify(head);
  assert.equal(head.buttons.length, icons, said);
  assert.ok(head.title.width >= 40, `the title is still to be read: ${said}`);
  // The title has the room the icons leave.
  assert.ok((head.buttons[0]?.left ?? 0) - head.title.right <= 9, `no blank beside it: ${said}`);
  for (const button of head.buttons) {
    assert.equal(button.top, head.buttons[0]?.top, `one line of icons: ${said}`);
    assert.equal(button.width, 26, `no icon is squeezed: ${said}`);
    assert.ok(button.left >= head.title.right, `after the title: ${said}`);
    assert.ok(button.right <= panel.right, `inside the panel: ${said}`);
  }
  for (const name of under) {
    const place = head[name] as Drawn;
    assert.ok(place.top >= (head.buttons[0]?.bottom ?? 0), `${name} under the title row: ${said}`);
    assert.ok(place.left >= panel.left && place.right <= panel.right, `${name} inside: ${said}`);
    assert.equal(place.cut, false, `${name} is whole: ${said}`);
  }
}

/** The view icon the Git view will add to the row (#709), stood in for by a copy of one. */
const oneMoreIcon = () =>
  page.eval(
    `(() => { const icon = document.querySelector(${literal(`${HEAD} [data-view]`)}); icon.after(icon.cloneNode(true)); })()`,
  );

/** The head with room: `places` on the title's row, between the title and the icons, the row as high as without them. */
async function assertOneRow(places: ("go" | "tag")[]) {
  await frames(page);
  const head = await headLayout();
  const said = JSON.stringify(head);
  assert.equal(head.row.height, 44, said);
  let from = head.title.right;
  for (const name of places) {
    const place = head[name] as Drawn;
    assert.ok(place.left >= from, `${name} in its place: ${said}`);
    const off = Math.abs(place.top + place.height / 2 - (head.row.top + head.row.height / 2));
    assert.ok(off <= 1, `${name} at the row's middle: ${said}`);
    from = place.right;
  }
  assert.ok((head.buttons[0]?.left ?? 0) >= from, `before the icons: ${said}`);
}

const LONG_TITLE = "Fix the turn-end message of the payment retry";

test("where row 1 has no room the status tag takes a line under it, and the title is still read (#618)", async () => {
  const talk = new Talk();
  talk.say("title", LONG_TITLE);
  talk.run();
  state(talk, true);
  talk.put(
    11,
    BOB,
    { state: "publish" },
    { inThread: true, re: [BOB, 0xf1], field: { slot: "state", senderKind: "app" } },
  );
  await open(talk);
  await page.resize(942, 560);
  await openThread(talk.prompt);
  await assertPlacesUnder(["tag"], 6);
  await oneMoreIcon();
  await assertPlacesUnder(["tag"], 7);
  await page.resize(1400, 900);
  await assertOneRow(["tag"]);
});

test("with no title the status tag stands before the icons, not at the row's start", async () => {
  const talk = new Talk();
  talk.run();
  talk.put(
    11,
    BOB,
    { state: "verify" },
    { inThread: true, re: [BOB, 0xf1], field: { slot: "state", senderKind: "app" } },
  );
  await open(talk);
  await openThread(talk.prompt);
  const head = await headLayout();
  const said = JSON.stringify(head);
  assert.equal(head.title, null, said);
  assert.ok((head.buttons[0]?.left ?? 0) - (head.tag?.right ?? 0) <= 9, said);
});

/**
 * The sessions board with one session thread open in the panel: a title, the status `To publish`, a repository on GitHub, and what
 * `more` adds to the thread.
 */
async function openOnBoard(
  channel: string,
  title: string | undefined = LONG_TITLE,
  more: (deck: Deck, root: [number, number]) => void = () => {},
) {
  const deck = new Deck();
  const root = deck.ended("write the notes", ONE, 10, 20);
  if (title !== undefined)
    deck.send(1, ONE, DECK_BOT, { say: "title", markdown: title }, 21, { thread: root });
  more(deck, root);
  deck.state(root, ONE, "publish", 25);
  deck.send(
    8,
    ONE,
    DECK_BOT,
    {
      folder: "/work",
      state: "usable",
      defaults: { model: "default", effort: "default", mode: "normal" },
      working: [],
      github: true,
    },
    26,
  );
  await page.load("side.html", { ...FIXTURES, ...ANSWERS });
  await paired(page);
  await tell(
    page,
    { is: "delivered", views: deck.views as never },
    names([[ONE_ID, channel]]),
    { is: "loaded" },
    answered(ONE_ID),
    { is: "unreached" },
  );
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await page.click(ENTRY);
  await page.until(has(".pd-board"));
  await page.click(".pd-board [data-place] .pd-board-title");
  await showing("thread");
  await page.until(has(`${HEAD} .pd-state`));
  await page.until(has(ICON("github")));
  await page.eval("document.fonts.ready.then(() => true)");
}

test("on the board's narrow panel `Go to` and the status tag take a line under row 1, whole, also with one more icon (#618)", async () => {
  await page.resize(942, 560);
  await openOnBoard("releases-and-payments");
  await assertPlacesUnder(["go", "tag"], 6);
  await oneMoreIcon();
  await assertPlacesUnder(["go", "tag"], 7);
  await page.resize(1600, 900);
  await assertOneRow(["go", "tag"]);
  await page.resize(1400, 900);
});

test("with no title `Go to` and the tag still leave a row that has no room for them, clear of the icons", async () => {
  await page.resize(942, 560);
  await openOnBoard("releases-and-payments", "");
  await frames(page);
  const panel = await rect(page, PANEL);
  const head = await headLayout();
  const said = JSON.stringify(head);
  assert.equal(head.title, null, said);
  for (const place of [head.go, head.tag]) {
    assert.ok((place?.top ?? 0) >= (head.buttons[0]?.bottom ?? 0), said);
    assert.ok((place?.left ?? 0) >= panel.left && (place?.right ?? 0) <= panel.right, said);
  }
  await page.resize(1600, 900);
  await frames(page);
  const wide = await headLayout();
  assert.equal(wide.row.height, 44, JSON.stringify(wide));
  assert.ok((wide.buttons[0]?.left ?? 0) - (wide.tag?.right ?? 0) <= 9, JSON.stringify(wide));
  await page.resize(1400, 900);
});

test("with no title and a shown agent's title hidden under Files, `Go to` and the tag stand before the icons (#618)", async () => {
  let launch: [number, number] = [0, 0];
  await openOnBoard("releases-and-payments", "", (deck, root) => {
    const line = task("Check the docs", {
      task: true,
      status: "in_progress",
      kind: "agent",
      agent: "Check the docs",
      agentType: "implementer",
      run: "session/agent",
    });
    launch = deck.send(1, ONE, DECK_BOT, { say: "task", task: line }, 22, { thread: root });
  });
  await page.click(`${PANEL} [data-line="${keyOf(launch)}"] button`);
  await page.until(has(`${HEAD} .pd-agent-title`));
  await page.click(ICON("files"));
  await showing("files");
  await frames(page);
  const wide = await headLayout();
  const said = JSON.stringify(wide);
  assert.equal(wide.row.height, 44, said);
  assert.ok((wide.go?.right ?? 0) <= (wide.tag?.left ?? 0), said);
  const before = (wide.buttons[0]?.left ?? 0) - (wide.tag?.right ?? 0);
  assert.ok(before >= 0 && before <= 9, `before the icons: ${said}`);
  await page.resize(942, 560);
  await frames(page);
  const panel = await rect(page, PANEL);
  const narrow = await headLayout();
  const least = JSON.stringify(narrow);
  for (const place of [narrow.go, narrow.tag]) {
    assert.ok((place?.top ?? 0) >= (narrow.buttons[0]?.bottom ?? 0), `under the icons: ${least}`);
    assert.ok((place?.left ?? 0) >= panel.left && (place?.right ?? 0) <= panel.right, least);
  }
  await page.resize(1400, 900);
});

test("a channel's name longer than the panel is cut on the line `Go to` takes, inside the panel", async () => {
  await page.resize(942, 560);
  await openOnBoard("a-very-long-channel-name-that-fits-no-narrow-column");
  await frames(page);
  const panel = await rect(page, PANEL);
  const head = await headLayout();
  const said = JSON.stringify(head);
  assert.equal(head.go?.cut, true, said);
  assert.equal(head.tag?.cut, false, said);
  assert.ok((head.go?.left ?? 0) >= panel.left && (head.tag?.right ?? 0) <= panel.right, said);
  assert.ok((head.go?.top ?? 0) >= (head.buttons[0]?.bottom ?? 0), said);
  assert.ok(head.title.width >= 40, said);
  await page.resize(1400, 900);
});
