/**
 * The composer's parts in the app's own window (plan section 1, `shell/app.tsx`): the card under the conversation and under the thread, each
 * made for its own place, the rows on their way in the list of their own channel or thread, and Stop of the thread's activity row. The card's
 * own cases are `card.window.ts`'s. Synthetic content.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DraftState, Json, OutboxItem } from "../../../app/host-interface.ts";
import { head } from "../../../src/protocol/items.ts";
import { png } from "../../support/png.ts";
import { ALICE_ID, BOT_ID, CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import { hexOf } from "../reading/fixtures.ts";
import { rect } from "../rows/page.ts";
import { ALICE, BOT, keyOf } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { calls, frames, open, openedOn, paired, tell } from "../window/shell.ts";

let page: Page;
before(async () => {
  page = await openPage();
  await page.resize(1400, 900);
});
after(() => page.close());

const DRAFT: DraftState = {
  text: "",
  files: [],
  generation: 1,
  entries: [],
  window: false,
};
const ANSWERS = {
  send: { is: "queued", name: "ab".repeat(16) },
  draft: DRAFT,
  setDraft: { kept: true, generation: 1 },
  settled: undefined,
  dismiss: undefined,
  acknowledgeUndelivered: undefined,
} as const;

const exists = (selector: string) =>
  page.eval<boolean>(`document.querySelector(${literal(selector)}) !== null`);
const texts = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`,
  );

async function app(talk: Talk) {
  await open(page, { ...openedOn(CHANNEL_ID), ...ANSWERS });
  await paired(page);
  await tell(page, { is: "loaded" }, delivered(talk), { is: "unreached" });
  await page.until(`document.querySelector(".pd-block") !== null`);
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await page.until(`document.querySelector("#pd-conversation .pd-composer-card") !== null`);
  await page.eval("document.fonts.ready.then(() => true)");
}

async function openThread() {
  await page.click(".pd-summary");
  await page.until(`document.querySelector("#pd-panel .pd-composer-card") !== null`);
  await frames(page);
}

const waiting = (name: string, text: string, thread?: [string, string]): OutboxItem => ({
  name,
  ...head("text"),
  content: JSON.stringify({ markdown: text }),
  state: "waiting",
  files: [],
  ...(thread && { thread: { device: thread[0], name: thread[1] } }),
});
const outbox = (items: OutboxItem[]) =>
  page.emit("link:channels", {
    outboxes: { [CHANNEL_ID]: items },
    undelivered: { [CHANNEL_ID]: [] },
    unreadable: [],
  });

test("the channel's card stands at the foot of the conversation, the thread's at the foot of its panel, each asked its own draft", async () => {
  const talk = new Talk();
  talk.answer();
  await app(talk);
  const [conversation, list, composer] = [
    await rect(page, "#pd-conversation"),
    await rect(page, ".pd-list"),
    await rect(page, "#pd-conversation .pd-composer"),
  ];
  assert.ok(Math.abs(list.bottom - composer.top) <= 1);
  assert.ok(Math.abs(composer.bottom - conversation.bottom) <= 1);
  assert.equal(
    await exists("#pd-conversation .pd-settings"),
    false,
    "a channel has no session settings",
  );
  await openThread();
  assert.equal(await exists("#pd-panel .pd-settings"), true);
  assert.deepEqual(await calls(page, "draft"), [
    { place: { channel: CHANNEL_ID } },
    { place: { channel: CHANNEL_ID, thread: keyOf(talk.prompt) } },
  ]);
  // Each card's host holds its own field: the bot's label and the editing root.
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll(".pd-composer-field")].map((e) => e.children.length)`,
    ),
    [2, 2],
  );
});

test("a message on its way is a row at the end of its own list: the channel's in the conversation, a thread's in its panel alone", async () => {
  const talk = new Talk();
  talk.answer();
  await app(talk);
  await openThread();
  const threadName = hexOf(1, 16);
  await outbox([
    waiting("b1".repeat(16), "to the channel"),
    waiting("b2".repeat(16), "to the thread", [ALICE_ID, threadName]),
  ]);
  await page.until(`document.querySelectorAll(".pd-pending").length === 2`);
  assert.deepEqual(await texts("#pd-conversation .pd-pending .pd-msg-body"), ["to the channel"]);
  assert.deepEqual(await texts("#pd-panel .pd-pending .pd-msg-body"), ["to the thread"]);
  // Each is in its own list, above its own card.
  assert.equal(await exists("#pd-conversation .pd-list .pd-pending"), true);
  assert.equal(await exists("#pd-panel .pd-thread-rows .pd-pending"), true);
  const [row, card] = [
    await rect(page, "#pd-conversation .pd-pending"),
    await rect(page, "#pd-conversation .pd-composer"),
  ];
  assert.ok(row.bottom <= card.top + 1);
});

const PICTURE = new Uint8Array(png(8, 8));
/** What the main process tells the page of the entries of the channel's draft. */
const sending = (entries: DraftState["entries"]) =>
  page.emit("composer:changed", {
    place: { channel: CHANNEL_ID },
    state: { ...DRAFT, entries },
  });
const SENT_AT = new Date(2026, 10, 3, 14, 21).getTime();
const mine = (id: string, text: string, more: Partial<DraftState["entries"][number]> = {}) => ({
  id,
  text,
  phase: "calling" as const,
  at: SENT_AT,
  ...more,
});
const ROW = "#pd-conversation .pd-pending";

test("a sending message shows the person's own name, picture and time, and You when no name is known", async () => {
  const talk = new Talk();
  talk.said("theirs", BOT, SENT_AT);
  await app(talk);
  await sending([mine("e1", "on its way")]);
  await page.until(`document.querySelector("${ROW}") !== null`);
  assert.deepEqual(await texts(`${ROW} .pd-msg-name`), ["You"]);
  // The time of the press, written as an arrived message of that minute writes it.
  assert.deepEqual(
    await texts(`${ROW} .pd-msg-time`),
    (await texts("#pd-conversation .pd-block .pd-msg-time")).slice(-1),
  );
  await tell(page, {
    is: "names",
    value: {
      do: "names",
      names: [{ row: "person", target: new Uint8Array(32).fill(7), name: "Dana", icon: PICTURE }],
    } as unknown as Json,
  });
  await page.until(`document.querySelector("${ROW} .pd-msg-name").textContent === "Dana"`);
  await page.until(`document.querySelector("${ROW} .pd-avatar img") !== null`);
  assert.deepEqual(await texts(`${ROW} .pd-pending-line`), ["Sending…"]);
});

test("a sending message stands under the head above where the arrived one would: after your own, not after another's, a failed one or a prompt", async () => {
  const talk = new Talk();
  talk.said("first", ALICE, SENT_AT - 120_000);
  talk.said("again", ALICE, SENT_AT - 60_000);
  await app(talk);
  const joined = () =>
    page.eval<boolean[]>(
      `[...document.querySelectorAll("${ROW}")].map((row) => row.querySelector(".pd-msg-head") === null)`,
    );
  await sending([mine("e1", "second")]);
  await page.until(`document.querySelector("${ROW}") !== null`);
  assert.deepEqual(await joined(), [true]);
  // It stands where a joined message does: in the column of the one above, at the gap two joined messages have.
  const [first, again, row] = await page.eval<{ left: number; top: number; bottom: number }[]>(
    `[...document.querySelectorAll("#pd-conversation .pd-msg-body")].slice(-3).map((e) => e.getBoundingClientRect().toJSON())`,
  );
  assert.ok(first && again && row);
  assert.equal(Math.round(row.left), Math.round(again.left));
  assert.equal(Math.round(row.top - again.bottom), Math.round(again.top - first.bottom));
  // A failed message never arrives: what follows it keeps its head.
  await sending([mine("e1", "not this", { phase: "failed", line: "No." }), mine("e2", "third")]);
  await page.until(`document.querySelectorAll("${ROW}").length === 2`);
  assert.deepEqual(await joined(), [false, false]);
  // In the channel a prompt has its thread under it, so the message after it draws its head.
  await sending([mine("e1", "ask", { label: BOT_ID }), mine("e2", "and")]);
  await page.until(`document.querySelector("${ROW} .pd-msg-body").textContent.includes("ask")`);
  assert.deepEqual(await joined(), [true, false]);
  // Another's message last: no join.
  const from = talk.views.length;
  talk.said("theirs", BOT, SENT_AT - 30_000);
  await page.emit("link:reading", delivered(talk, from));
  await sending([mine("e1", "second")]);
  await page.until(`document.querySelectorAll("#pd-conversation .pd-block").length === 4`);
  await frames(page);
  assert.deepEqual(await joined(), [false]);
});

/**
 * The room over each message of the channel but the first, sent or on its way: from the foot of the column above, its status line
 * included, to the message's own head, or to its words when it has none.
 */
const rooms = () =>
  page.eval<number[]>(
    `[...document.querySelectorAll("#pd-conversation .pd-msg-column")].map((column) => [column.firstElementChild.getBoundingClientRect().top, column.getBoundingClientRect().bottom]).map((box, at, all) => at === 0 ? 0 : Math.round(box[0] - all[at - 1][1])).slice(1)`,
  );

test("messages on their way stand where the arrived ones will: joined ones as joined ones, a headed one as a headed one", async () => {
  const talk = new Talk();
  talk.said("theirs", BOT, SENT_AT - 180_000);
  talk.said("first", ALICE, SENT_AT - 120_000);
  talk.said("again", ALICE, SENT_AT - 60_000);
  await app(talk);
  // The arrived ones: a headed message under another's, and a joined one.
  const [headed, joinedRoom] = (await rooms()).slice(-2) as [number, number];
  assert.notEqual(headed, joinedRoom);
  await sending([mine("e1", "second"), mine("e2", "third"), mine("e3", "fourth")]);
  await page.until(`document.querySelectorAll("${ROW}").length === 3`);
  assert.deepEqual((await rooms()).slice(-3), [joinedRoom, joinedRoom, joinedRoom]);
  // A prompt's row, after which the next draws its head.
  await sending([mine("e1", "ask", { label: BOT_ID }), mine("e2", "and", { label: BOT_ID })]);
  await page.until(`document.querySelectorAll("${ROW}").length === 2`);
  await frames(page);
  assert.equal((await rooms()).at(-1), headed, "between two rows");
  const from = talk.views.length;
  talk.said("theirs too", BOT, SENT_AT - 30_000);
  await page.emit("link:reading", delivered(talk, from));
  await sending([mine("e1", "second")]);
  // The talk's own prompt, the three said before and this one.
  await page.until(`document.querySelectorAll("#pd-conversation .pd-block").length === 5`);
  await page.until(`document.querySelectorAll("${ROW}").length === 1`);
  await frames(page);
  assert.equal((await rooms()).at(-1), headed, "under the last message");
});

test("Stop of the thread's activity row sends one /stop in its thread through the same place's composer", async () => {
  const talk = new Talk();
  await app(talk);
  await openThread();
  await page.until(`document.querySelector("#pd-panel .pd-activity-stop") !== null`);
  assert.equal(
    await page.eval(`document.querySelector("#pd-panel .pd-activity-stop").disabled`),
    false,
  );
  await page.click("#pd-panel .pd-activity-stop");
  const stopped = async () =>
    ((await calls(page, "send")) as { message: { do?: string; thread?: unknown } }[]).filter(
      (call) => call.message.do === "stop",
    );
  const stop = Date.now() + 30_000;
  while ((await stopped()).length === 0 && Date.now() < stop)
    await new Promise((done) => setTimeout(done, 20));
  const [one] = await stopped();
  assert.deepEqual(one?.message.thread, { device: ALICE_ID, name: hexOf(1, 16) });
  assert.equal((await stopped()).length, 1);
  assert.equal(keyOf(talk.prompt), ALICE_ID + hexOf(1, 16));
});

// MARK: the stub and the window button (U8)

const OPENED = {
  content: { kind: "composer", channel: CHANNEL_ID, panel: false },
};

/** Waits until the page has made `count` calls of `method`: the host answers on a later turn. */
async function asked(method: string, count: number): Promise<unknown[]> {
  const stop = Date.now() + 30_000;
  for (;;) {
    const made = await calls(page, method);
    if (made.length >= count) return made;
    if (Date.now() > stop) assert.fail(`${method} was called ${made.length} times of ${count}`);
    await new Promise((done) => setTimeout(done, 20));
  }
}

test("the window button opens the place's window, with the draft set first", async () => {
  const talk = new Talk();
  await app(talk);
  await page.click('#pd-conversation [aria-label="Add"]');
  await page.click('#pd-conversation .pd-add-menu [aria-label="Write in a window (⌃G)"]');
  assert.deepEqual((await asked("openWindow", 1)).at(-1), OPENED);
});

test("with the panel's composer on the page too, a composer's `+` menu stands by its own card", async () => {
  await app(new Talk());
  await openThread();
  for (const column of ["#pd-conversation", "#pd-panel"]) {
    await page.click(`${column} [aria-label="Add"]`);
    await page.until(`document.querySelector("${column} .pd-add-menu").matches(":popover-open")`);
    const [menu, card] = await page.eval<{ left: number; bottom: number; top: number }[]>(
      `[".pd-add-menu", ".pd-composer-card"].map((s) => { const r = document.querySelector("${column} " + s).getBoundingClientRect(); return { left: r.left, top: r.top, bottom: r.bottom }; })`,
    );
    assert.equal(menu?.left, (card?.left ?? 0) + 8, column);
    assert.equal(menu?.bottom, (card?.top ?? 0) - 6, column);
    await page.press("Escape");
    await page.until(`!document.querySelector("${column} .pd-add-menu").matches(":popover-open")`);
  }
});

test("while the place's window is open the small composer shows the stub, and Show raises the window", async () => {
  const talk = new Talk();
  await app(talk);
  await page.emit("composer:changed", {
    place: { channel: CHANNEL_ID },
    state: { ...DRAFT, window: true },
  });
  await page.until(`document.querySelector("#pd-conversation .pd-composer-stub") !== null`);
  assert.equal(await exists("#pd-conversation .pd-composer-card"), false);
  assert.deepEqual(await texts("#pd-conversation .pd-composer-stub span"), [
    "Writing in a window.",
  ]);
  assert.equal(await page.style("#pd-conversation .pd-composer-stub button", "cursor"), "pointer");
  const before = (await calls(page, "openWindow")).length;
  await page.click("#pd-conversation .pd-composer-stub button");
  assert.deepEqual((await asked("openWindow", before + 1)).at(-1), OPENED);
  // The window closes: the card comes back with what the window wrote.
  await page.emit("composer:changed", {
    place: { channel: CHANNEL_ID },
    state: { ...DRAFT, text: "written in the window", window: false },
  });
  await page.until(`document.querySelector("#pd-conversation .pd-composer-card") !== null`);
  assert.equal(await exists("#pd-conversation .pd-composer-stub"), false);
  await page.until(
    `document.querySelector("#pd-conversation .pd-composer-field").textContent.includes("written in the window")`,
  );
});

test("a first mention held for its set-up says so, and the line goes when the message returns", async () => {
  const talk = new Talk();
  await app(talk);
  await page.emit("composer:changed", {
    place: { channel: CHANNEL_ID },
    state: { ...DRAFT, held: true },
  });
  await page.until(`document.querySelector("#pd-conversation .pd-composer-line") !== null`);
  assert.deepEqual(await texts("#pd-conversation .pd-composer-line"), [
    "Your message will be sent when the set-up is done.",
  ]);
  await page.emit("composer:changed", {
    place: { channel: CHANNEL_ID },
    state: { ...DRAFT, generation: 2 },
  });
  await page.until(`document.querySelector("#pd-conversation .pd-composer-line") === null`);
});

/** The channel's composer tells of one send of a mention: its start, then the name it was queued under. */
async function sendMention(name: string, meanwhile?: () => Promise<unknown>) {
  const entry = { id: "e1", text: "again", label: hexOf(2, 32) };
  const changed = (more: { phase: "calling" | "queued"; name?: string }) =>
    page.emit("composer:changed", {
      place: { channel: CHANNEL_ID },
      state: { ...DRAFT, entries: [{ ...entry, ...more }] },
    });
  await changed({ phase: "calling" });
  await frames(page);
  await meanwhile?.();
  await changed({ phase: "queued", name });
  await frames(page);
}

/** Two threads in the channel; the name of the second one's opening message. */
function twoThreads(): { talk: Talk; second: string } {
  const talk = new Talk();
  talk.answer();
  const [, name] = talk.prompted("the second one");
  return { talk, second: hexOf(name, 16) };
}

const threadText = () =>
  page.eval<string>(`document.querySelector("#pd-panel")?.textContent ?? ""`);

test("a mention sent in the channel opens its thread", async () => {
  const { talk, second } = twoThreads();
  await app(talk);
  assert.equal(await exists("#pd-panel .pd-composer-card"), false);
  await sendMention(second);
  await page.until(`document.querySelector("#pd-panel .pd-composer-card") !== null`);
  assert.ok((await threadText()).includes("the second one"));
});

test("a press in the thread on screen while the mention is on its way keeps that thread", async () => {
  const { talk, second } = twoThreads();
  await app(talk);
  await openThread();
  await sendMention(second, () => page.click("#pd-panel .pd-composer-card"));
  assert.ok(!(await threadText()).includes("the second one"));
});

test("a mention sent with the Files panel drawn keeps the panel", async () => {
  const { talk, second } = twoThreads();
  await app(talk);
  await page.click('.pd-channel-header [aria-label="Files on the bot machine"]');
  await page.until(`document.querySelector("#pd-panel .pd-files") !== null`);
  await sendMention(second);
  assert.equal(await exists("#pd-panel .pd-files"), true);
  assert.equal(await exists("#pd-panel .pd-composer-card .pd-settings"), false);
  assert.ok(!(await threadText()).includes("the second one"));
});

test("a drop on the thread on screen while the mention is on its way keeps that thread", async () => {
  const { talk, second } = twoThreads();
  await app(talk);
  await openThread();
  await sendMention(second, () =>
    page.eval(
      `document.querySelector("#pd-panel .pd-composer-card").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true }))`,
    ),
  );
  assert.ok(!(await threadText()).includes("the second one"));
});
