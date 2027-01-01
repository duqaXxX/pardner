/**
 * The thread panel in the app's own window, on its `index.html`: what opens it and what closes it, its column of head, list and foot, a
 * task of the list brought into view, the replies it and the conversation open in a window of their own, and the usage boxes in the
 * sidebar. Synthetic content.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Json, Prefs } from "../../../app/host-interface.ts";
import { head } from "../../../src/protocol/items.ts";
import { CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import { filled } from "../reading/fixtures.ts";
import { channelId } from "../reading/sidebar-changes.ts";
import { linkEvents } from "../reading/sidebar-link.ts";
import { count, rect } from "../rows/page.ts";
import { keyOf, type Ref, task } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import {
  calls,
  choose,
  devices,
  frames,
  open,
  openedOn,
  PREFS,
  paired,
  tell,
} from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";
import { given, has, list, show } from "./list-page.ts";
import { profile, usage } from "./page.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

const PANEL = "#pd-panel";
const LIST = `${PANEL} .pd-list`;
const BAND = ".pd-block[data-selected]";
const CLOSE = `${PANEL} [aria-label="Close the thread"]`;
const FIRST = channelId(0);
/** The id of the device list's one bot. */
const BOT_ID = "03".repeat(32);
const running = { task: true, status: "in_progress" };
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
const block = (ref: Ref) => `.pd-block[data-message="${keyOf(ref)}"]`;
const gap = () =>
  page.eval<number>(
    `((l) => l.scrollHeight - l.scrollTop - l.clientHeight)(document.querySelector("${LIST}"))`,
  );

/** The window, paired and uncovered, with the talk's channel on screen. */
async function app(talk: Talk) {
  await open(page, openedOn(CHANNEL_ID));
  await paired(page);
  await tell(page, { is: "loaded" }, delivered(talk), { is: "unreached" });
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
}

/** Clicks the summary under `ref` and waits for the panel. */
async function openThread(ref: Ref) {
  await page.click(`${block(ref)} .pd-summary`);
  await page.until(has(`${PANEL} .pd-thread-head`));
  await frames(page);
}

/** A talk whose thread is longer than the panel. */
function long(lines = 60): Talk {
  const talk = new Talk();
  for (let n = 0; n < lines; n++) talk.text(`reply ${n}`);
  return talk;
}

// MARK: what opens it, and its column

test("a summary's click opens the panel: head, list, foot and composer in one column, the list at its end", async () => {
  const talk = long();
  await app(talk);
  assert.equal(await count(page, PANEL), 0);
  await openThread(talk.prompt);
  await page.until(has(`${PANEL} .pd-activity`));
  const [panel, head, replies, foot, composer] = [
    await rect(page, PANEL),
    await rect(page, `${PANEL} .pd-thread-head`),
    await rect(page, LIST),
    await rect(page, `${PANEL} .pd-activity`),
    await rect(page, `${PANEL} .pd-composer`),
  ];
  assert.equal(head.top, panel.top);
  assert.ok(Math.abs(replies.top - head.bottom) <= 1, `${replies.top} under ${head.bottom}`);
  assert.ok(replies.bottom <= foot.top + 1);
  assert.ok(Math.abs(foot.bottom - composer.top) <= 12, `${foot.bottom} over ${composer.top}`);
  assert.ok(Math.abs(composer.bottom - panel.bottom) <= 1, `${composer.bottom} at ${panel.bottom}`);
  assert.equal(await page.style(PANEL, "overflow-y"), "visible", "the panel does not scroll");
  assert.equal(
    await page.eval(`((l) => l.scrollHeight > l.clientHeight)(document.querySelector("${LIST}"))`),
    true,
  );
  await waitFor("the end", async () => (await gap()) <= 1);
  assert.equal(await count(page, `${block(talk.prompt)}[data-selected]`), 1);
});

test("each thread opens anew, at its end", async () => {
  const talk = long();
  const other = talk.prompted("again");
  talk.put("closing", 3, { texts: ["Done."] }, { re: talk.turnOf(other), thread: other });
  await app(talk);
  await openThread(talk.prompt);
  await waitFor("the end", async () => (await gap()) <= 1);
  await page.eval(`void (document.querySelector("${LIST}").scrollTop = 0)`);
  await page.eval(`void (document.querySelector("${LIST}").dataset.first = "yes")`);
  await openThread(other);
  await page.until(`!document.querySelector("${LIST}").dataset.first`);
  await openThread(talk.prompt);
  await waitFor("the end again", async () => (await gap()) <= 1);
});

test("a thread shown in another's place has its task list closed", async () => {
  const talk = new Talk();
  talk.line("Run: make test", { task: true, status: "in_progress" });
  const other = talk.prompted("again");
  talk.put("started", 3, {}, { re: other });
  talk.put(
    "line",
    3,
    { at: 0, ...task("Run: lint", running) },
    { re: talk.turnOf(other), thread: other },
  );
  await app(talk);
  await openThread(talk.prompt);
  await page.click(`${PANEL} .pd-activity-open`);
  await page.until(`document.querySelector("${PANEL} .pd-tasks").matches(":popover-open")`);
  // The window is opened on the other thread, as a notification's click does: no press closes the list first.
  await page.set({
    windowContent: { kind: "main", channel: CHANNEL_ID, thread: keyOf(other) },
  });
  await page.emit("window:content-changed", undefined);
  await page.until(`document.querySelector("${PANEL} .pd-task-name")?.textContent === "Run: lint"`);
  assert.equal(
    await page.eval(`document.querySelector("${PANEL} .pd-tasks").matches(":popover-open")`),
    false,
  );
});

// MARK: what closes it

test("Escape on a bot's card closes the card alone, and then the panel", async () => {
  const talk = new Talk();
  talk.answer();
  await app(talk);
  await openThread(talk.prompt);
  await tell(
    page,
    profile("atlas", undefined, undefined, undefined, { description: "Writes docs." }),
  );
  const card = `${PANEL} .pd-who-card:popover-open`;
  await page.until(has(`${PANEL} button.pd-msg-name`));
  await page.click(`${PANEL} button.pd-msg-name`);
  await page.until(has(card));
  await page.press("Escape");
  await page.until(gone(card));
  await frames(page);
  assert.equal(await count(page, PANEL), 1, "the key was the card's");
  await page.press("Escape");
  await page.until(gone(PANEL));
});

for (const [what, act] of [
  ["Esc", () => page.press("Escape")],
  ["the close button", () => page.click(CLOSE)],
] as const) {
  test(`${what} closes the panel and empties the band, and the summary opens it again`, async () => {
    const talk = new Talk();
    talk.answer();
    await app(talk);
    await openThread(talk.prompt);
    await act();
    await page.until(gone(PANEL));
    await page.until(gone(BAND));
    await openThread(talk.prompt);
    assert.equal(await count(page, BAND), 1);
  });
}

test("a reset closes the panel and the replay brings it back", async () => {
  const talk = new Talk();
  talk.answer();
  await app(talk);
  await openThread(talk.prompt);
  await tell(page, { is: "reset" });
  await page.until(gone(PANEL));
  await tell(page, { is: "loaded" }, delivered(talk));
  await page.until(has(`${PANEL} .pd-thread-head`));
});

test("another channel chosen closes the panel, which does not come back with its channel", async () => {
  const talk = new Talk();
  await app(talk);
  await tell(page, linkEvents()({ is: "add", channel: FIRST }));
  await choose(page, CHANNEL_ID);
  await page.until(has(block(talk.prompt)));
  await openThread(talk.prompt);
  await choose(page, FIRST);
  await page.until(gone(PANEL));
  await choose(page, CHANNEL_ID);
  await page.until(has(".pd-summary"));
  await frames(page);
  assert.equal(await count(page, PANEL), 0);
});

test("the thread's deletion closes the panel", async () => {
  const talk = new Talk();
  talk.answer();
  await app(talk);
  await openThread(talk.prompt);
  // `Delete Thread…` covers the opening message and every reply under it.
  const covered = talk.views.map(({ sender, name }) => ({ device: sender, name }));
  await tell(page, {
    is: "delivered",
    views: [
      { do: "deletion", channel: filled(1, 32), scope: "messages", covered },
    ] as unknown as Json[],
  });
  await page.until(gone(PANEL));
});

// MARK: the head

test("the head's Delete Thread… follows the device list, beside the note", async () => {
  const talk = new Talk();
  talk.answer();
  await app(talk);
  await openThread(talk.prompt);
  const actions = `${PANEL} [aria-label="Thread actions"]`;
  assert.equal(await count(page, actions), 1);
  /** Clicks `…` and gives the labels of the menu the page popped (the fixture answers it with no choice). */
  const labels = async () => {
    const popped = (await calls(page, "popMenu")).length;
    await page.click(actions);
    await waitFor("the menu", async () => (await calls(page, "popMenu")).length > popped);
    const menu = (await calls(page, "popMenu")).at(-1) as { items: { label: string }[] };
    return menu.items.map((item) => item.label);
  };
  // `Detach` is the main window's, with or without a deletion to offer (#115).
  const offered = ["Status", "Detach", "Delete Thread…"];
  assert.deepEqual(await labels(), offered);
  const all = devices();
  await page.emit("link:devices", { ...all, rows: all.rows.filter((r) => r.kind === "bot") });
  await frames(page);
  assert.deepEqual(await labels(), ["Status", "Detach"]);
  assert.equal(await count(page, `${PANEL} [aria-label="Note"]`), 1);
  await page.emit("link:devices", all);
  await frames(page);
  assert.deepEqual(await labels(), offered);
});

test("the app's head writes the thread's note through channels:send and shows it from the link's outbox", async () => {
  const talk = new Talk();
  talk.answer();
  await app(talk);
  await openThread(talk.prompt);
  const name = "51".repeat(16);
  await page.set({ send: { is: "queued", name } });
  await page.click(`${PANEL} [aria-label="Note"]`);
  await page.until(`document.activeElement?.matches("${PANEL} .pd-note-field") === true`);
  await page.type("Why it exists");
  await page.press("Enter", ["meta"]);
  const thread = { device: keyOf(talk.prompt).slice(0, 64), name: keyOf(talk.prompt).slice(64) };
  await waitFor("the send", async () => (await calls(page, "send")).length === 1);
  assert.deepEqual(await calls(page, "send"), [
    { message: { is: "note", channel: CHANNEL_ID, thread, text: "Why it exists" } },
  ]);
  const item = {
    name,
    ...head("note"),
    thread,
    re: { device: thread.device, name: "f0".repeat(16) },
    content: '{"note":"Why it exists"}',
    state: "waiting" as const,
    files: [],
  };
  await page.emit("link:channels", {
    outboxes: { [CHANNEL_ID]: [item] },
    unreadable: [],
    undelivered: {},
  });
  await frames(page);
  await page.click(`${PANEL} [aria-label="Note"]`);
  await page.until(
    `document.querySelector("${PANEL} .pd-note-field")?.textContent === "Why it exists"`,
  );
  await page.press("Escape");
  await page.until(
    `document.querySelector("${PANEL} .pd-note-popover").matches(":popover-open") === false`,
  );
  await frames(page);
  assert.equal(await count(page, PANEL), 1, "Escape closed the note, not the panel");
});

// MARK: the task list

test("a task of the list brings its line into view and the end is followed no more", async () => {
  const talk = new Talk();
  const task = talk.line("Run: make test", { task: true, status: "in_progress" });
  for (let n = 0; n < 60; n++) talk.text(`reply ${n}`);
  await app(talk);
  await openThread(talk.prompt);
  await waitFor("the end", async () => (await gap()) <= 1);
  const row = `${LIST} [data-row="l${task[1]}"]`;
  const top = async () => (await rect(page, row)).top - (await rect(page, LIST)).top;
  assert.ok((await top()) < 0, "the line is above the view");
  await page.click(`${PANEL} .pd-activity-open`);
  await page.until(`document.querySelector("${PANEL} .pd-tasks").matches(":popover-open")`);
  await page.click(`${PANEL} .pd-task`);
  await waitFor("the line in view", async () => (await top()) >= -1 && (await top()) < 40);
  const held = await top();
  const from = talk.views.length;
  talk.text("one more");
  await tell(page, delivered(talk, from));
  await frames(page);
  assert.ok((await gap()) > 100, "not at the end");
  assert.ok(Math.abs((await top()) - held) <= 1);
});

// MARK: a reply read whole

const replies = async () =>
  (await calls(page, "openWindow")).map((c) => (c as { content: object }).content);

/** A failed hook's row is what still opens a window from a call. */
const hooked = {
  hookFailures: [
    { title: "PreToolUse:Bash hook failed", line: "boom", text: "Traceback", count: 1 },
  ],
};
const hookReply = {
  kind: "reply",
  title: "PreToolUse:Bash hook failed",
  output: "```\nTraceback\n```",
};

test("a reply of the thread opens in its row, and only a failed hook's row opens a window", async () => {
  const talk = new Talk();
  talk.line("Message from @look", {
    agent: "look",
    agentType: "look",
    message: true,
    output: "The **whole** reply",
  });
  talk.line("A note", hooked);
  await app(talk);
  await openThread(talk.prompt);
  await page.click(`${PANEL} .pd-call-toggle`);
  await page.until(has(`${PANEL} .pd-detail-prose strong`));
  await page.click(`${PANEL} .pd-call-hook`);
  await waitFor("the window", async () => (await replies()).length === 1);
  assert.deepEqual(await replies(), [hookReply]);
});

test("a message under a typed word opens in its row too, and a failed hook's row opens its window", async () => {
  const talk = new Talk();
  const word = talk.word("/context");
  talk.under(word, "A note", { message: true, output: "Under a word" });
  talk.under(word, "Bash: ls", hooked);
  await app(talk);
  const answered = "#pd-conversation .pd-answered";
  await page.until(has(`${answered} .pd-call-toggle`));
  await page.click(`${answered} .pd-call-toggle`);
  await page.until(has(`${answered} .pd-detail-prose`));
  await page.click(`${answered} .pd-call-hook`);
  await waitFor("the window", async () => (await replies()).length === 1);
  assert.deepEqual(await replies(), [hookReply]);
});

// MARK: the usage boxes

test("the usage boxes stand in the sidebar's foot, over the person's row", async () => {
  await app(new Talk());
  assert.equal(await count(page, ".pd-usage"), 0);
  const session = { percent: 40, resetsAt: Date.now() + 7_200_000 };
  await tell(page, profile("mini", { name: "a@example.com", plan: "Claude Max" }));
  await tell(page, usage({ at: 1, session, week: null }));
  await page.until(has(".pd-side-foot > .pd-usage"));
  const [box, person, side] = [
    await rect(page, ".pd-side-foot > .pd-usage"),
    await rect(page, ".pd-side-user"),
    await rect(page, "#pd-sidebar"),
  ];
  assert.ok(box.bottom <= person.top);
  assert.ok(box.left >= side.left && box.right <= side.right);
});

const TOGGLE = ".pd-usage-toggle";
const openUsage = async () =>
  (await calls(page, "setPrefs")).flatMap((change) => {
    const { openUsage: written } = change as { openUsage?: string[] };
    return written ? [written] : [];
  });
/** The window with one bot's box, on the settings given. */
async function usageBox(prefs: Partial<Prefs> = {}) {
  await open(page, { prefs: { ...PREFS, ...prefs } });
  await paired(page);
  const session = { percent: 40, resetsAt: null };
  await tell(page, profile("mini", { name: "a@example.com", plan: "Claude Max" }));
  await tell(page, usage({ at: 1, session, week: null }));
  await page.until(has(TOGGLE));
}

test("a usage box opened is written to the settings as its bot's id, and taken out when closed", async () => {
  await usageBox();
  assert.equal(await count(page, ".pd-usage-donut"), 1, "closed with no settings for it");
  await page.eval(`document.querySelector("${TOGGLE}").click()`);
  await page.until(has(".pd-usage-bar"));
  await waitFor("the write", async () => (await openUsage()).length === 1, 10_000);
  assert.deepEqual(await openUsage(), [[BOT_ID]]);
  await page.eval(`document.querySelector("${TOGGLE}").click()`);
  await page.until(has(".pd-usage-donut"));
  await waitFor("the second write", async () => (await openUsage()).length === 2, 10_000);
  assert.deepEqual(await openUsage(), [[BOT_ID], []]);
});

test("the sidebar's usage boxes have a refresh button, told of the bot's profile and of who is online", async () => {
  await open(page);
  await paired(page);
  const account = { name: "a@example.com", plan: "Claude Max" };
  const refresh = ".pd-side-foot .pd-usage-refresh";
  const says = (title: string) =>
    page.until(`document.querySelector(${literal(refresh)})?.title === ${literal(title)}`);
  await tell(page, profile("mini", account));
  await says("Update the bot to refresh usage");
  await tell(page, profile("mini", account, 3, ["usage"]));
  await says("The bot is offline");
  await page.emit("link:light", "connected");
  await page.emit("link:present", [BOT_ID]);
  await says("Refresh usage");
});

test("a usage box left open is open at the next start", async () => {
  await usageBox({ openUsage: [BOT_ID] });
  await page.until(has(".pd-usage-bar"));
  assert.equal(await count(page, ".pd-usage-donut"), 0);
  assert.deepEqual(await openUsage(), []);
});

test("an unpairing closes every usage box in the settings, and a link that starts again none", async () => {
  await usageBox({ openUsage: [BOT_ID] });
  await page.emit("link:phase", { is: "starting" });
  await frames(page);
  assert.deepEqual(await openUsage(), []);
  await page.emit("link:phase", { is: "unpaired" });
  await waitFor("the write", async () => (await openUsage()).length === 1, 10_000);
  assert.deepEqual(await openUsage(), [[]]);
});

// MARK: the places of what is not built

test("the panel holds the composer under its foot and what is being sent under the replies", async (t) => {
  // The app gives neither yet: the panel is drawn on the list's test page, which does.
  const harness = await openPage({ pages: testPages() });
  t.after(() => harness.close());
  const talk = new Talk();
  await list(harness, talk);
  await show(harness, given(talk, { composer: "the composer", pending: "sending" }));
  await harness.until(has(".test-composer"));
  assert.equal(await count(harness, ".pd-thread-rows > .test-pending"), 1);
  const [foot, composer] = [
    await rect(harness, ".pd-activity"),
    await rect(harness, ".test-composer"),
  ];
  assert.ok(composer.top >= foot.bottom);
});
