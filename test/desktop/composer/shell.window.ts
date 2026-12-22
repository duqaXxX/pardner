/**
 * The composer's parts in the app's own window (plan section 1, `shell/app.tsx`): the card under the conversation and under the thread, each
 * made for its own place, the rows on their way in the list of their own channel or thread, and Stop of the thread's activity row. The card's
 * own cases are `card.window.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DraftState, OutboxItem } from "../../../app/host-interface.ts";
import { ALICE_ID, CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import { hexOf } from "../reading/fixtures.ts";
import { rect } from "../rows/page.ts";
import { keyOf } from "../rows/session.ts";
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
  markers: [],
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
  kind: 1,
  content: JSON.stringify({ markdown: text }),
  state: "waiting",
  files: [],
  ...(thread && { thread: { device: thread[0], name: thread[1] } }),
});
const outbox = (items: OutboxItem[]) =>
  page.emit("link:channels", {
    outboxes: { [CHANNEL_ID]: items },
    undelivered: { [CHANNEL_ID]: [] },
    faulted: [],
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
    ((await calls(page, "send")) as { message: { text: string; thread?: unknown } }[]).filter(
      (call) => call.message.text === "/stop",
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
  await page.click('#pd-conversation [aria-label="Write in a window (⌃G)"]');
  assert.deepEqual((await asked("openWindow", 1)).at(-1), OPENED);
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
