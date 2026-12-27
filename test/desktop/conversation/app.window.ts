/**
 * The conversation in the app's own window, on its `index.html`: the header and its `…` menu, the column in the
 * frame, the thread choice with the selected band and the history it tells, what the link says of the bots and the channel, the deletions
 * from a row, the header and the sidebar, Select All, the end of a pairing, and the first paint of a long channel. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Json } from "../../../app/host-interface.ts";
import { refOfKey } from "../../../app/pages/shared/reading/ids.ts";
import type { Fixtures } from "../fake-host.ts";
import { fileView, filled, hexOf, messageView } from "../reading/fixtures.ts";
import { pageEvent } from "../reading/history-rig.ts";
import { channelId } from "../reading/sidebar-changes.ts";
import { linkEvents } from "../reading/sidebar-link.ts";
import { count, rect } from "../rows/page.ts";
import { ALICE, BOT, keyOf, type Ref } from "../rows/session.ts";
import { WIDE } from "../table/wide.ts";
import { tabTo } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { PAINT_LIMIT_MS } from "../window/paint-limit.ts";
import {
  calls,
  choose,
  columnAnswered,
  devices,
  frames,
  names,
  open,
  openedOn,
  PREFS,
  paired,
  rightClick,
  tell,
} from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { BOT_ID, CHANNEL_ID, delivered, Talk } from "./data.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

// A channel that sorts before the talk's own, so that a replay that brings it first shows it first.
const FIRST = channelId(0);
const ACTIONS = '#pd-header [aria-label="Channel actions"]';
const BAND = ".pd-block[data-selected]";
const block = (ref: Ref) => `.pd-block[data-message="${keyOf(ref)}"]`;
const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
const text = (selector: string) => page.text(selector);

/** The window, paired and uncovered, with the talk's channel on screen. */
async function app(talk: Talk, fixtures: Fixtures = {}) {
  await open(page, { ...openedOn(CHANNEL_ID), ...fixtures });
  await paired(page);
  await tell(page, { is: "loaded" }, delivered(talk), { is: "unreached" });
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
}

/** The threads whose pages the history asked, by their root's name. */
const asked = async () =>
  (await calls(page, "page")).flatMap((call) => {
    const root = (call as { root?: { name: string } }).root;
    return root ? [root.name] : [];
  });

// MARK: the header

test("the header is the title row alone above its line, 54 high in both themes", async () => {
  const talk = new Talk();
  await app(talk);
  assert.equal(await text("#pd-header h1"), `#${CHANNEL_ID.slice(0, 8)}`);
  await tell(page, names([[CHANNEL_ID, "general"]]));
  await page.until(`document.querySelector("#pd-header h1").textContent === "#general"`);
  for (const theme of ["light", "dark"]) {
    await page.eval(`void (document.documentElement.dataset.theme = "${theme}")`);
    const header = await rect(page, "#pd-header");
    assert.equal(header.height, 54, theme);
    assert.equal(await page.style("#pd-header", "border-bottom-width"), "1px");
    assert.equal(await page.style("#pd-header h1", "font-size"), "17px");
    const title = await rect(page, "#pd-header h1");
    assert.ok(Math.abs(title.top + title.height / 2 - (header.top + 27)) <= 2, "centred");
    assert.equal(title.left - header.left, 20);
  }
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll("#pd-header button")].map((e) => e.ariaLabel ?? e.textContent)`,
    ),
    ["Status: Active, To verify, To publish", "Files on the bot machine", "Channel actions"],
  );
  assert.equal(await page.style(ACTIONS, "app-region"), "no-drag");
});

test("a long name keeps one line and leaves the button its place, and a name is text", async () => {
  await app(new Talk());
  await tell(page, names([[CHANNEL_ID, `<b>${"very-long-name ".repeat(40)}`]]));
  await page.until(`document.querySelector("#pd-header h1").textContent.startsWith("#<b>")`);
  const [header, title, first, button] = [
    await rect(page, "#pd-header"),
    await rect(page, "#pd-header h1"),
    await rect(page, "#pd-header button"),
    await rect(page, ACTIONS),
  ];
  assert.equal(title.height, 22);
  assert.ok(title.right <= first.left);
  assert.equal(button.right, header.right - 20);
  assert.equal(await count(page, "#pd-header h1 b"), 0);
});

/** The bot's state in the channel: its folder and what its new threads start with. */
const botState = (talk: Talk, folder: string) =>
  talk.put(
    8,
    BOT,
    {
      folder,
      state: "usable",
      defaults: { model: "opus", effort: "high", mode: "normal" },
      working: [],
    },
    {},
  );
const FACTS = "#pd-header .pd-channel-facts";

test("the header tells the folder and what new threads start with, the folder whole in its tooltip", async () => {
  const talk = new Talk();
  botState(talk, "/srv/code/work/api");
  await app(talk);
  await page.until(`document.querySelector(${literal(FACTS)}).textContent !== ""`);
  assert.equal(await text(FACTS), "api · New threads: opus · effort high");
  const title = await page.eval<string>(`document.querySelector(${literal(FACTS)}).title`);
  assert.ok(
    /^[^:\n]+: \/srv\/code\/work\/api · opus · effort high$/.test(title),
    `the tooltip says ${title}`,
  );
  assert.equal((await rect(page, "#pd-header")).height, 54);
  // The values stand out as a thread's model does; the folder and `New threads:` stay in the muted colour.
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll(${literal(`${FACTS} .pd-fact-value`)})].map((el) => [el.textContent, getComputedStyle(el).fontWeight])`,
    ),
    [
      ["opus", "600"],
      ["effort high", "600"],
    ],
  );
});

test("a name that fills the header takes the facts' room, and a short one leaves it", async () => {
  const talk = new Talk();
  botState(talk, "/srv/code/work/api");
  await app(talk);
  await page.until(`document.querySelector(${literal(FACTS)}).textContent !== ""`);
  await tell(page, names([[CHANNEL_ID, "general"]]));
  await page.until(`document.querySelector("#pd-header h1").textContent === "#general"`);
  const [short, shortTitle, shortButton] = [
    await rect(page, FACTS),
    await rect(page, "#pd-header h1"),
    await rect(page, ACTIONS),
  ];
  assert.ok(shortTitle.right <= short.left && short.right <= shortButton.left, "in a row");
  assert.ok(short.width > 40, `the facts have ${short.width} px`);
  await tell(page, names([[CHANNEL_ID, "very-long-name ".repeat(40)]]));
  await page.until(`document.querySelector("#pd-header h1").textContent.startsWith("#very-long")`);
  const [long, longTitle, longButton] = [
    await rect(page, FACTS),
    await rect(page, "#pd-header h1"),
    await rect(page, ACTIONS),
  ];
  assert.ok(long.width < 1, `the facts keep ${long.width} px`);
  assert.ok(longTitle.right <= longButton.left, "the name stops at the button");
  assert.equal((await rect(page, "#pd-header")).height, 54);
});

const entry = (id: string, label: string, enabled: boolean) => ({ is: "item", id, label, enabled });
const menu = (rename: boolean, remove: boolean) => ({
  items: [
    entry("rename", "Rename…", rename),
    { is: "item", id: "settings", label: "Channel Settings…" },
    entry("delete", "Delete Channel…", remove),
  ],
});

/** Clicks `…` and gives the menu the page popped. */
async function actions() {
  const popped = (await calls(page, "popMenu")).length;
  await page.click(ACTIONS);
  await waitFor("the menu", async () => (await calls(page, "popMenu")).length > popped);
  return (await calls(page, "popMenu")).at(-1);
}

test("the menu offers the channel's acts, off where the channel cannot take them", async () => {
  await app(new Talk());
  assert.deepEqual(await actions(), menu(true, true));
  await page.emit("link:channels", {
    outboxes: {},
    faulted: [CHANNEL_ID],
    unreadable: [],
    undelivered: {},
  });
  await page.until(has(".pd-fault"));
  assert.deepEqual(await actions(), menu(false, true), "a faulted channel is not renamed");
  await page.emit("link:devices", { ...devices(), rows: [] });
  await frames(page);
  assert.deepEqual(await actions(), menu(false, false), "nothing before the device log is read");
});

test("Rename… opens the form with the channel's name", async () => {
  await app(new Talk(), { popMenu: "rename" });
  await tell(page, names([[CHANNEL_ID, "general"]]));
  await page.until(`document.querySelector("#pd-header h1").textContent === "#general"`);
  await actions();
  await waitFor("the form", async () => (await calls(page, "openWindow")).length === 1);
  assert.deepEqual(await calls(page, "openWindow"), [
    {
      content: {
        kind: "form",
        form: { is: "rename", what: "channel", target: CHANNEL_ID, current: "general" },
      },
    },
  ]);
});

test("Channel Settings… opens the channel's form", async () => {
  await app(new Talk(), { popMenu: "settings" });
  await actions();
  await waitFor("the form", async () => (await calls(page, "openWindow")).length === 1);
  assert.deepEqual(await calls(page, "openWindow"), [
    { content: { kind: "form", form: { is: "settings", channel: CHANNEL_ID } } },
  ]);
});

// MARK: the column in the frame

test("the list scrolls inside the centre column, which does not", async () => {
  const talk = new Talk();
  for (let n = 0; n < 40; n++) talk.said(`message ${n}`, n % 2 ? ALICE : 7);
  await app(talk);
  const [main, list, composer] = [
    await rect(page, "#pd-conversation"),
    await rect(page, ".pd-list"),
    await rect(page, ".pd-composer"),
  ];
  // The list takes the column down to the composer's card, which stands at its foot.
  assert.deepEqual([list.top, list.width], [main.top, main.width]);
  assert.ok(Math.abs(list.bottom - composer.top) <= 1, `${list.bottom} over ${composer.top}`);
  assert.ok(Math.abs(composer.bottom - main.bottom) <= 1, `${composer.bottom} at ${main.bottom}`);
  assert.equal(await page.style("#pd-conversation", "overflow-y"), "visible");
  assert.equal(
    await page.eval(
      "(() => { const l = document.querySelector('.pd-list'); return l.scrollHeight > l.clientHeight; })()",
    ),
    true,
  );
});

// MARK: the thread choice

test("a summary's click opens its thread: the band, and the history asks its pages", async () => {
  const talk = new Talk();
  talk.answer();
  await app(talk);
  assert.equal(await count(page, BAND), 0);
  assert.deepEqual(await asked(), []);
  await page.click(".pd-summary");
  await page.until(has(`${block(talk.prompt)}[data-selected]`));
  await waitFor("the thread's page", async () => (await asked()).length === 1);
  assert.equal((await asked())[0], keyOf(talk.prompt).slice(64));
});

/** A talk whose session runs a command as a task, with `after` messages under its line, and the row the line is drawn in. */
function busy(after = 0) {
  const talk = new Talk();
  const row = `l${talk.position}`;
  talk.line("Run: npm run check", { task: true, status: "in_progress" });
  for (let n = 0; n < after; n++)
    talk.put(1, ALICE, { markdown: `note ${n} ${"word ".repeat(60)}` }, { inThread: true });
  return { talk, row };
}

const RUNNING = ".pd-running";
const LIST_OPEN = `document.querySelector(".pd-running-list:popover-open") !== null`;
const LIST_CLOSED = `document.querySelector(".pd-running-list:popover-open") === null`;

/** The pointer rests on `Running` until its list is open. */
async function running() {
  await page.mouse("move", 1, 1, { button: "none" });
  const box = await rect(page, RUNNING);
  const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
  await page.mouse("move", Math.round(x), Math.round(y), { button: "none" });
  await page.until(LIST_OPEN);
}

test("a task of the list on Running opens the thread at its line, and Running itself opens the thread", async () => {
  const { talk, row } = busy(30);
  await app(talk);
  await running();
  await page.click(".pd-running-list .pd-task");
  await page.until(LIST_CLOSED);
  await page.until(has(`${block(talk.prompt)}[data-selected]`));
  await page.until(
    `(() => { const line = document.querySelector('#pd-panel [data-row="${row}"]');
      const list = line?.closest(".pd-list");
      return list !== undefined && list !== null
        && Math.abs(line.getBoundingClientRect().top - list.getBoundingClientRect().top) < 2; })()`,
  );
  await app(talk);
  assert.equal(await count(page, BAND), 0);
  await page.click(RUNNING);
  await page.until(has(`${block(talk.prompt)}[data-selected]`));
});

test("a thread with a window of its own is raised at the task's line", async () => {
  const { talk, row } = busy();
  await app(talk, { openWindow: { is: "opened" } });
  const thread = keyOf(talk.prompt);
  await page.emit("threads:detached", [{ channel: CHANNEL_ID, thread }]);
  await running();
  await page.click(".pd-running-list .pd-task");
  await waitFor("the open", async () => (await calls(page, "openWindow")).length === 1);
  assert.deepEqual(await calls(page, "openWindow"), [
    { content: { kind: "thread", channel: CHANNEL_ID, thread, row, exact: false } },
  ]);
  assert.equal(await count(page, "#pd-panel"), 0);
});

test("Tab reaches the rows of the list on Running, and Escape closes the list and leaves the thread's panel open", async () => {
  const { talk } = busy();
  await app(talk);
  await page.click(".pd-summary");
  await page.until(has("#pd-panel"));
  await page.eval(`void document.querySelector(".pd-summary").focus()`);
  await tabTo(page, RUNNING, 1);
  await page.until(LIST_OPEN);
  await tabTo(page, ".pd-running-list .pd-task", 1);
  await page.press("Escape");
  await page.until(LIST_CLOSED);
  await frames(page);
  assert.equal(await count(page, "#pd-panel"), 1, "the key was the list's");
  await page.press("Escape");
  await page.until(gone("#pd-panel"));
});

test("a thread's summary takes its bot's initial from the pairing label", async () => {
  const talk = new Talk();
  talk.answer();
  await app(talk);
  const list = devices();
  const rows = list.rows.map((row) => (row.kind === "bot" ? { ...row, label: "studio" } : row));
  await page.emit("link:devices", { ...list, rows });
  await page.until(`document.querySelector(".pd-summary .pd-avatar-bot")?.textContent === "S"`);
});

test("an unread reply is marked in the sidebar and on its thread until the thread is opened", async () => {
  const talk = new Talk();
  talk.answer();
  await app(talk, { prefs: { ...PREFS, read: { floor: 0, marks: {} } } });
  await page.until(has(".pd-summary .pd-dot:not([data-waiting])"));
  await page.until(has(".pd-side .pd-dot"));
  const label = await page.eval<string>(`document.querySelector(".pd-summary").ariaLabel`);
  assert.match(label, /, Unread reply$/);
  await page.click(".pd-summary");
  await page.until(gone(".pd-summary .pd-dot:not([data-waiting])"));
  await page.until(gone(".pd-side .pd-dot"));
});

test("a thread set Done while the link is down loses its dot in the sidebar before the state is read back", async () => {
  const talk = new Talk();
  talk.answer();
  await app(talk, { prefs: { ...PREFS, read: { floor: 0, marks: {} } } });
  await page.until(has(".pd-side .pd-dot"));
  // What the pick leaves in the link's outbox while the relay is not there.
  await page.emit("link:channels", {
    outboxes: {
      [CHANNEL_ID]: [
        {
          name: "ab".repeat(16),
          kind: 11,
          thread: refOfKey(keyOf(talk.prompt)),
          re: { device: hexOf(ALICE, 32), name: hexOf(0xf0, 16) },
          content: JSON.stringify({ state: "done" }).padEnd(32),
          state: "waiting",
          files: [],
        },
      ],
    },
    faulted: [],
    unreadable: [],
    undelivered: {},
  });
  await page.until(gone(".pd-side .pd-dot"));
});

test("the original message's popover takes its own Escape and leaves the thread open, and a file opened from it closes it", async () => {
  const talk = new Talk();
  const prompt = talk.put(
    2,
    ALICE,
    { text: "read the notes" },
    { to: BOT, files: [fileView(8, "a.pdf", "application/pdf", 1500)] },
  );
  talk.put(1, BOT, { say: "title", markdown: "Read the notes" }, { thread: prompt });
  await app(talk);
  const button = `${block(prompt)} .pd-titled button`;
  const shown = `${block(prompt)} .pd-original:popover-open`;
  await page.click(`${block(prompt)} .pd-summary`);
  await page.until(has(BAND));
  await page.click(button);
  await page.until(has(`${shown} .pd-file-card`));
  await page.press("Escape");
  await page.until(gone(shown));
  assert.equal(await count(page, BAND), 1, "the thread stayed open");
  // A selection leaves the keyboard on the body, outside the popover: its Escape is still the popover's.
  await page.click(button);
  await page.until(has(`${shown} .pd-file-card`));
  await page.eval("void document.activeElement.blur()");
  await page.press("Escape");
  await page.until(gone(shown));
  assert.equal(await count(page, BAND), 1, "the thread stayed open");
  await page.click(button);
  await page.until(has(`${shown} .pd-file-card`));
  await page.click(`${shown} .pd-file-card`);
  await page.until(gone(shown));
});

test("another channel chosen lets the thread go, and it does not come back", async () => {
  const talk = new Talk();
  await app(talk);
  const link = linkEvents();
  await tell(page, link({ is: "add", channel: FIRST }));
  await choose(page, CHANNEL_ID);
  await page.until(has(block(talk.prompt)));
  await page.click(".pd-summary");
  await page.until(has(BAND));
  await choose(page, FIRST);
  await page.until(gone(".pd-summary"));
  await choose(page, CHANNEL_ID);
  await page.until(has(".pd-summary"));
  assert.equal(await count(page, BAND), 0);
});

test("the window opened with a thread chooses it, and a typed word opens none", async () => {
  const talk = new Talk();
  const word = talk.word();
  await app(talk, {
    windowContent: { kind: "main", channel: CHANNEL_ID, thread: keyOf(talk.prompt) },
  });
  await page.until(has(`${block(talk.prompt)}[data-selected]`));
  await page.set({ windowContent: { kind: "main", channel: CHANNEL_ID, thread: keyOf(word) } });
  await page.emit("window:content-changed", undefined);
  await page.until(gone(BAND));
  await frames(page);
  assert.ok(!(await asked()).includes(keyOf(word).slice(64)));
});

test("the band returns after a reset and the replay, which empty and fill the channels", async () => {
  const talk = new Talk();
  talk.answer();
  await app(talk);
  const link = linkEvents();
  await tell(page, link({ is: "add", channel: FIRST }));
  await choose(page, CHANNEL_ID);
  await page.until(has(block(talk.prompt)));
  await page.click(".pd-summary");
  await page.until(has(BAND));
  await tell(page, { is: "reset" });
  await page.until(gone(".pd-block"));
  // The replay brings another channel first, which shows and has no band.
  await tell(page, { is: "loaded" }, linkEvents()({ is: "add", channel: FIRST }));
  await page.until(has(".pd-block"));
  assert.equal(await count(page, BAND), 0);
  const before = (await asked()).length;
  await tell(page, delivered(talk));
  await page.until(has(`${block(talk.prompt)}[data-selected]`));
  await waitFor("the thread asked again", async () => (await asked()).length > before);
});

test("a thread opened before any channel was chosen hides while another is first, and returns with its own", async () => {
  const talk = new Talk();
  talk.answer();
  // No target and no choice: the cover lifts before there is a channel, so the one that comes is on screen by default and not the sessions board.
  await open(page);
  await paired(page);
  await tell(page, { is: "unreached" });
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await tell(page, delivered(talk));
  await page.until(has(".pd-summary"));
  await page.click(".pd-summary");
  await page.until(has("#pd-panel"));
  await tell(page, linkEvents()({ is: "add", channel: FIRST }));
  await page.until(gone(".pd-summary"));
  await page.until(gone("#pd-panel"));
  await choose(page, CHANNEL_ID);
  await page.until(has(BAND));
  await page.until(has("#pd-panel"));
});

test("a window opened on a thread has chosen its channel, which a new first one does not take over", async () => {
  const talk = new Talk();
  talk.answer();
  await app(talk, {
    windowContent: { kind: "main", channel: CHANNEL_ID, thread: keyOf(talk.prompt) },
  });
  await page.until(has(BAND));
  await tell(page, linkEvents()({ is: "add", channel: FIRST }));
  await frames(page);
  assert.equal(await count(page, BAND), 1);
  assert.equal(await count(page, "#pd-panel"), 1);
});

// MARK: the menu bar panel's `#channel`

const LIST = 'document.querySelector("#pd-conversation .pd-list")';
const AT_END = `((l) => l.scrollHeight - l.scrollTop - l.clientHeight <= 1)(${LIST})`;
/** The block of `ref` stands at the list's top. */
const atTop = (ref: Ref) =>
  `Math.abs(document.querySelector(${literal(block(ref))}).getBoundingClientRect().top - ${LIST}.getBoundingClientRect().top) < 1`;
const BOARD = ".pd-board";

/** `n` messages of a few lines at the talk's end. */
const more = (talk: Talk, n: number) => {
  for (let i = 0; i < n; i++) talk.said(`m${talk.position} ${"word ".repeat(40)}`);
};

/** The window opened again on a thread, as a press in the menu bar panel does. */
async function target(ref: Ref | undefined, inChannel?: true) {
  await page.set({
    windowContent: {
      kind: "main",
      channel: CHANNEL_ID,
      ...(ref && { thread: keyOf(ref) }),
      ...(inChannel && { inChannel }),
    },
  });
  await page.emit("window:content-changed", undefined);
}

async function board() {
  await page.click(".pd-side-entry");
  await page.until(has(BOARD));
}

/** One more message at the channel's end, delivered and drawn. */
async function late(talk: Talk) {
  const from = talk.views.length;
  const ref = talk.said("a late message");
  await tell(page, delivered(talk, from));
  await page.until(has(block(ref)));
  await frames(page);
}

test("the panel's `#channel` leaves the board and shows the channel at the thread's message", async () => {
  const talk = new Talk();
  more(talk, 40);
  await app(talk);
  await board();
  await target(talk.prompt, true);
  await page.until(gone(BOARD));
  await page.until(has(`${block(talk.prompt)}[data-selected]`));
  await page.until(atTop(talk.prompt));
  await late(talk);
  assert.ok(await page.eval(atTop(talk.prompt)), "the channel did not follow to its end");
});

test("a thread opened from the panel with no `#channel` opens beside, and the board stays", async () => {
  const talk = new Talk();
  more(talk, 40);
  await app(talk);
  await board();
  await target(talk.prompt);
  await waitFor("the thread's page", async () => (await asked()).length === 1);
  await page.until(has("#pd-panel"));
  await frames(page);
  assert.equal(await count(page, BOARD), 1);

  // A channel alone leaves it too, until it says `#channel`.
  await target(undefined);
  await frames(page);
  assert.equal(await count(page, BOARD), 1);
  await target(undefined, true);
  await page.until(gone(BOARD));
});

test("with no `#channel` the channel on screen is not scrolled", async () => {
  const talk = new Talk();
  more(talk, 40);
  await app(talk);
  await target(talk.prompt);
  await page.until(has(`${block(talk.prompt)}[data-selected]`));
  await frames(page);
  assert.ok(await page.eval(AT_END));
});

/** A channel whose session starts after twenty messages, as a window just opened reads it: in parts. */
function inParts() {
  const talk = new Talk();
  talk.views.length = 0;
  talk.position = 10;
  more(talk, 20);
  const before = talk.views.length;
  const root = talk.said("the session's first message");
  more(talk, 40);
  return { talk, before, root };
}

/** The window opened on the `#channel` before its reading holds the thread's message. */
async function early(talk: Talk, before: number, root: Ref) {
  await open(page, {
    windowContent: { kind: "main", channel: CHANNEL_ID, thread: keyOf(root), inChannel: true },
  });
  await paired(page);
  await tell(page, { is: "loaded" }, {
    is: "delivered",
    views: talk.views.slice(0, before),
  } as never);
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await frames(page);
}

test("a window just opened goes to the message when its reading has it", async () => {
  const { talk, before, root } = inParts();
  await early(talk, before, root);
  await tell(page, delivered(talk, before));
  await page.until(has(block(root)));
  await page.until(atTop(root));
});

test("input before the message is there gives the reveal up", async () => {
  const { talk, before, root } = inParts();
  await early(talk, before, root);
  // A key, as a scroll or a click: the reader is here and reading, and is not moved from under their hand.
  await page.press("Shift");
  await tell(page, delivered(talk, before));
  await page.until(has(block(root)));
  await frames(page);
  assert.ok(await page.eval(AT_END));
});

test("the scroll up that asks for older messages gives the reveal up, so their page moves nothing to it", async () => {
  const { talk, before, root } = inParts();
  await early(talk, before, root);
  const { left, top, width, height } = await rect(page, "#pd-conversation .pd-list");
  await page.cdp("Input.dispatchMouseEvent", {
    type: "mouseWheel",
    x: left + width / 2,
    y: top + height / 2,
    deltaX: 0,
    deltaY: -100_000,
  });
  await page.until(`${LIST}.scrollTop === 0`);
  await tell(page, delivered(talk, before));
  await page.until(has(block(root)));
  await frames(page);
  assert.ok(!(await page.eval(atTop(root))));
});

for (const [name, text] of [
  ["a short", "A short root prompt"],
  [
    "a tall",
    `A tall root prompt\n\n${"A pasted line of a log with some words to fill it.\n\n".repeat(300)}`,
  ],
] as const)
  test(`the next channel opens at its end after a reveal of ${name} message`, async () => {
    const talk = new Talk();
    talk.views.length = 0;
    talk.position = 10;
    const root = talk.said(text);
    more(talk, 30);
    const other = new Talk();
    other.views.length = 0;
    other.position = 150;
    more(other, 39);
    const last = other.said("the other channel's newest message");
    for (const view of other.views) view.channel = filled(0, 32);
    await app(talk);
    await tell(page, linkEvents()({ is: "add", channel: FIRST }), delivered(other));
    await choose(page, CHANNEL_ID);
    await board();
    await target(root, true);
    await page.until(has(block(root)));
    await page.until(atTop(root));
    await choose(page, FIRST);
    await page.until(has(block(last)));
    await frames(page);
    await page.until(AT_END);
    const from = other.views.length;
    const added = other.said("a late message");
    for (const view of other.views.slice(from)) view.channel = filled(0, 32);
    await tell(page, delivered(other, from));
    await page.until(has(block(added)));
    await frames(page);
    assert.ok(await page.eval(AT_END), "it follows a new message to its end");
  });

// MARK: the older history

test("the window's column asks the older history from its top row, until the first message is held", async () => {
  await app(new Talk());
  const SPINNER = `.pd-older [aria-label="Loading older messages"]`;
  await page.until(has(SPINNER));
  await tell(page, columnAnswered(CHANNEL_ID));
  await page.until(gone(".pd-older"));
});

// MARK: what an earlier run left

test("a start of the app reads the Panels channel for what agent views left, and says it is done", async () => {
  const panels = channelId(0x50);
  await app(new Talk(), { agentSweep: { before: Date.now() }, agentSwept: undefined });
  await tell(page, {
    is: "arrangement",
    value: { sections: [], panels, current: true, behind: false, notApplied: false },
  });
  await page.emit("link:light", "connected");
  await waitFor("the Panels channel's history to be asked", async () =>
    (await calls(page, "page")).some((call) => (call as { channel: string }).channel === panels),
  );
  assert.equal((await calls(page, "agentSwept")).length, 0, "not done before the history is read");
  await tell(page, pageEvent({ channel: panels }, true));
  await waitFor("the sweep's end", async () => (await calls(page, "agentSwept")).length === 1);
  assert.deepEqual(await calls(page, "deleteMessages"), [], "there was nothing to delete");
});

// MARK: what the link says

test("the offline line follows the link's light and who it says is present", async () => {
  const talk = new Talk();
  const prompt = talk.prompted("are you there?");
  await app(talk);
  const note = `${block(prompt)} .pd-note`;
  await page.emit("link:light", "connected");
  await frames(page);
  assert.equal(await count(page, note), 0, "no set yet");
  await page.emit("link:present", []);
  await page.until(has(note));
  assert.match(
    (await text(note)) as string,
    /is offline\. It gets this message when it is back\.$/,
  );
  await page.emit("link:present", [BOT_ID]);
  await page.until(gone(note));
});

test("a running session whose bot goes offline says so under its message, above the composer and on the board", async () => {
  const talk = new Talk();
  talk.answer();
  talk.typed("and the rest");
  const summary = `${block(talk.prompt)} .pd-summary`;
  const word = `${block(talk.prompt)} .pd-summary-row .pd-pill`;
  await app(talk);
  await page.emit("link:light", "connected");
  await page.emit("link:present", [BOT_ID]);
  talk.put(3, BOT, {}, { re: talk.typed("go on") });
  await tell(page, delivered(talk));
  await page.until(`document.querySelector(${literal(word)})?.textContent === "Running"`);
  await page.emit("link:present", []);
  await page.until(`document.querySelector(${literal(word)})?.textContent === "Bot offline"`);
  assert.ok(await page.eval(has(`${word}.pd-pill-neutral`)));
  assert.match(
    await page.eval<string>(`document.querySelector(${literal(summary)}).ariaLabel`),
    /, Bot offline$/,
  );
  await page.click(summary);
  await page.until(`document.querySelector(".pd-activity-words")?.textContent === "Bot offline"`);
  assert.equal(await count(page, ".pd-activity button"), 0);
  await page.click('[data-nav="board:"]');
  const pill = '.pd-board-row[data-group="running"] .pd-board-pill';
  await page.until(`document.querySelector(${literal(pill)})?.textContent === "Bot offline"`);
  await page.emit("link:present", [BOT_ID]);
  await page.until(gone(pill));
  assert.ok(await page.eval(has('.pd-board-row[data-group="running"] .pd-board-stop')));
});

test("a channel the link stopped sending in says so", async () => {
  await app(new Talk());
  await page.emit("link:channels", {
    outboxes: {},
    faulted: [CHANNEL_ID],
    unreadable: [],
    undelivered: {},
  });
  await page.until(has("#pd-conversation .pd-centre-under > .pd-fault"));
  await page.emit("link:channels", { outboxes: {}, faulted: [], unreadable: [], undelivered: {} });
  await page.until(gone(".pd-fault"));
});

test("a channel the link could not read says so and keeps its composer", async () => {
  await app(new Talk());
  const state = { outboxes: {}, faulted: [], unreadable: [CHANNEL_ID], undelivered: {} };
  await page.emit("link:channels", state);
  await page.until(has("#pd-conversation .pd-centre-under > .pd-fault"));
  assert.match(
    await page.eval<string>(`document.querySelector(".pd-fault").textContent`),
    /^Pardner could not read this channel/,
  );
  assert.equal(await page.eval<boolean>(has(".pd-composer")), true, "nothing refuses a send");
  await page.emit("link:channels", { ...state, unreadable: [] });
  await page.until(gone(".pd-fault"));
});

// MARK: deletion

const QUEUED = { is: "queued", name: "0".repeat(32) } as const;
/** The menus answer `Delete…`, whatever its words, and the link takes every deletion. */
const DELETES: Fixtures = { popMenu: "delete", deleteChannel: QUEUED, deleteMessages: QUEUED };

const title = (words: string) =>
  page.until(`document.querySelector("dialog:modal h2")?.textContent === ${literal(words)}`);
const confirm = () => page.click("dialog .pd-button-prominent");
const sent = async (method: "deleteChannel" | "deleteMessages") => {
  await waitFor(method, async () => (await calls(page, method)).length > 0);
  return calls(page, method);
};
const refOfView = (ref: Ref) => ({ device: keyOf(ref).slice(0, 64), name: keyOf(ref).slice(64) });

/** Answers the page of the thread of `root` as the link does: nothing of it is older. */
async function loads(root: Ref) {
  await waitFor("the thread's page", async () => (await asked()).includes(keyOf(root).slice(64)));
  await tell(page, {
    is: "page",
    value: {
      do: "page",
      channel: filled(1, 32),
      root: { device: filled(root[0], 32), name: filled(root[1], 16) },
      done: true,
    } as unknown as Json,
  });
}

for (const [from, act] of [
  ["the header", () => page.click(ACTIONS)],
  ["the sidebar", () => rightClick(page, `[data-channel="${CHANNEL_ID}"] .pd-row-main`)],
] as const)
  test(`Delete Channel… from ${from} asks, and Delete hands the channel to the link`, async () => {
    await app(new Talk(), DELETES);
    await act();
    await title("Delete this channel?");
    assert.deepEqual(await calls(page, "deleteChannel"), []);
    await confirm();
    assert.deepEqual(await sent("deleteChannel"), [{ channel: CHANNEL_ID }]);
  });

test("a message's Delete… asks, Cancel sends nothing and Delete sends the message", async () => {
  const talk = new Talk();
  const said = talk.said("mine to delete");
  await app(talk, DELETES);
  await rightClick(page, `${block(said)} .pd-msg-body`);
  await title("Delete this message?");
  await page.click("dialog button:not(.pd-button-prominent)");
  await page.until(gone("dialog:modal"));
  assert.deepEqual(await calls(page, "deleteMessages"), []);
  await rightClick(page, `${block(said)} .pd-msg-body`);
  await title("Delete this message?");
  await confirm();
  assert.deepEqual(await sent("deleteMessages"), [
    { channel: CHANNEL_ID, targets: [refOfView(said)] },
  ]);
});

for (const [from, where] of [
  ["a thread's opening message", (ref: Ref) => `${block(ref)} .pd-msg-body`],
  ["a call under a typed word", (ref: Ref) => `${block(ref)} [data-line]`],
] as const)
  test(`the deletion from ${from} loads the thread, then sends its root`, async () => {
    const talk = new Talk();
    const word = talk.word("!ls");
    talk.under(word, "Bash(ls)");
    const root = from === "a thread's opening message" ? talk.prompt : word;
    await app(talk, DELETES);
    await rightClick(page, where(root));
    await title("Delete this thread?");
    await confirm();
    await loads(root);
    assert.deepEqual(await sent("deleteMessages"), [
      { channel: CHANNEL_ID, targets: [refOfView(root)] },
    ]);
  });

test("the deletion from an answer tied to no prompt sends the answer", async () => {
  const talk = new Talk();
  const word = talk.word("!ls");
  talk.put(4, BOT, { markdown: "listed" }, { re: [BOT, 200], thread: word });
  await app(talk, DELETES);
  await rightClick(page, `${block(word)} [data-answer]`);
  await title("Delete this message?");
  await confirm();
  assert.deepEqual(await sent("deleteMessages"), [
    { channel: CHANNEL_ID, targets: [refOfView([BOT, 200])] },
  ]);
});

test("a refused deletion says it was not taken", async () => {
  const talk = new Talk();
  const said = talk.said("mine");
  await app(talk, { ...DELETES, deleteMessages: { is: "refused", why: "not-ready" } });
  await rightClick(page, `${block(said)} .pd-msg-body`);
  await title("Delete this message?");
  await confirm();
  await title("Could not delete");
});

test("a question open when the pairing ends is not asked of the next", async () => {
  const talk = new Talk();
  await app(talk, DELETES);
  await page.click(ACTIONS);
  await title("Delete this channel?");
  await page.emit("link:phase", { is: "removed" });
  await page.until(has(".pd-gate"));
  assert.equal(await count(page, "dialog:modal"), 0);
  await paired(page);
  await frames(page);
  assert.equal(await count(page, "dialog:modal"), 0);
});

// MARK: Select All

test("Select All takes the pressed message alone, and with no selection nothing of the window", async () => {
  const talk = new Talk();
  const said = talk.said("only these words");
  await app(talk);
  await tell(page, names([[CHANNEL_ID, "general"]], "Alice"));
  await page.until(has(block(said)));
  await page.selectAll();
  await frames(page);
  assert.equal(await page.eval("getSelection().toString()"), "");
  await page.click(`${block(said)} .pd-msg-body p`);
  await frames(page);
  await page.selectAll();
  await page.until(`getSelection().toString() === "only these words"`);
});

// MARK: the end of a pairing

test("the end of a pairing revokes the images' addresses", async () => {
  const talk = new Talk();
  talk.put(1, ALICE, { markdown: "look" }, { files: [fileView(7, "a.png")] });
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  await app(talk, { fetchFile: { is: "file", bytes: new Uint8Array(png) } });
  await page.until(has(".pd-files img"));
  const url = await page.eval<string>("document.querySelector('.pd-files img').src");
  await page.eval(`void (() => { const revoke = URL.revokeObjectURL.bind(URL);
    globalThis.__revoked = []; URL.revokeObjectURL = (u) => { __revoked.push(u); revoke(u); }; })()`);
  await page.emit("link:phase", { is: "removed" });
  await page.until(has(".pd-gate"));
  await page.until(`__revoked.includes(${literal(url)})`);
});

// MARK: a long channel

test("a channel of 1,000 messages is painted within the limit", async (t) => {
  const views = Array.from({ length: 1_000 }, (_, at) => {
    const name = new Uint8Array(16);
    new DataView(name.buffer).setUint32(0, at + 1);
    const prompt = at % 4 === 0;
    return {
      ...messageView({
        kind: prompt ? 2 : 1,
        sender: prompt || at % 4 === 1 ? ALICE : 7,
        position: at + 1,
        time: Date.now() - (1_000 - at) * 600_000,
        ...(prompt && { to: 3 }),
        text: prompt
          ? { text: `Please check **item ${at}** in \`src/a.ts\`` }
          : { markdown: `Message ${at} with a [link](https://example.com/${at}).\n\n- one\n- two` },
      }),
      name,
    };
  });
  await open(page);
  await paired(page);
  await tell(page, { is: "unreached" });
  const from = await page.eval<number>("performance.now()");
  await tell(page, { is: "delivered", views: views as unknown as Json[] });
  const painted = await page.eval<number>(
    `new Promise((resolve) => { const poll = () => document.querySelectorAll(".pd-block").length === 1000
      ? requestAnimationFrame(() => setTimeout(() => resolve(performance.now()))) : setTimeout(poll, 2);
      poll(); })`,
  );
  const took = Math.round(painted - from);
  t.diagnostic(`1,000 messages painted in ${took} ms`);
  assert.ok(took < PAINT_LIMIT_MS, `${took} ms`);
});

test("a wide table of a message is a preview that asks for the table's window", async () => {
  const talk = new Talk();
  talk.said(WIDE);
  await app(talk, { openWindow: { is: "opened" } });
  await page.until(has(".pd-md-table-open"));
  await page.click(".pd-md-table-open");
  await waitFor("the open", async () => (await calls(page, "openWindow")).length === 1);
  assert.deepEqual(await calls(page, "openWindow"), [
    { content: { kind: "table", text: WIDE, piece: 0, size: 14 } },
  ]);
});
