/**
 * The page of a thread's own window (#115), on the app's own build and the fake host, which refuses what a window of that kind may not
 * send and tells it only what it hears: it draws the thread panel whole, pages its thread and never drops, sends, answers, deletes,
 * opens a file and a path, marks the thread read while the window is not minimised, and closes once its thread or channel is deleted.
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import {
  type Channel,
  type Content,
  type DraftState,
  REQUESTS,
  type Reading,
  senderMayCall,
} from "../../../desktop/host-interface.ts";
import { fromHex } from "../../../desktop/pages/shared/reading/ids.ts";
import { buildRows, rowId } from "../../../desktop/pages/shared/rows/thread-rows.ts";
import { ALICE_ID, BOT_ID, CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { fileView, hexOf } from "../reading/fixtures.ts";
import { pageEvent } from "../reading/history-rig.ts";
import { count } from "../rows/page.ts";
import { ALICE, BOT, keyOf, type Ref } from "../rows/session.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import { calls, devices, frames, names, PREFS, tell } from "./shell.ts";

let page: Page;
before(async () => {
  page = await openPage();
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
const FIXTURES: Fixtures = {
  prefs: { ...PREFS, read: { floor: 0, marks: {} } },
  setPrefs: undefined,
  sync: undefined,
  page: { is: "asked", page: 1 },
  floor: null,
  draft: DRAFT,
  setDraft: { kept: true, generation: 1 },
  sendDraft: { is: "sent", entry: "e1", generation: 2 },
  settled: undefined,
  send: { is: "queued", name: "ab".repeat(16) },
  deleteMessages: { is: "queued", name: "cd".repeat(16) },
  popMenu: null,
  openWindow: undefined,
  closeWindow: undefined,
  attachThread: undefined,
  fetchFile: { is: "file", bytes: new TextEncoder().encode("hello") },
  savePanel: true,
  previewFile: undefined,
  closePreview: undefined,
};

const HEAD = ".pd-thread-head";
/** A button of the head with a word in place of an icon: the window has none. */
const WORDED = ".pd-thread-buttons > .pd-button-plain";
const ACTIONS = `${HEAD} [aria-label="Thread actions"]`;
const CARD = ".pd-viewer-card";
const LIST = ".pd-thread-rows";
const FOUND = ".pd-found";

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
const read = (selector: string) =>
  page.eval<string>(`document.querySelector(${literal(selector)})?.textContent ?? ""`);
const channelOf = Object.fromEntries(
  Object.entries(REQUESTS).map(([channel, { as }]) => [as, channel as Channel]),
);
/** How many times the page asked `method`. */
const asked = async (method: string) => (await calls(page, method)).length;
/** Waits until the page has asked `method` `times` times. */
async function until(method: string, times: number) {
  const end = Date.now() + 30_000;
  while ((await asked(method)) < times) {
    if (Date.now() > end) throw new Error(`${method} was not asked ${times} times`);
    await frames(page);
  }
}

// Whatever a case does, the page asks nothing a thread's window may not, and never drops.
afterEach(async () => {
  const refused = (await page.calls()).filter(
    ({ method, argument }) =>
      !senderMayCall("thread", null, channelOf[method] as Channel, argument),
  );
  assert.deepEqual(refused, []);
});

const contentOf = (talk: Talk, more: Partial<Extract<Content, { kind: "thread" }>> = {}) =>
  ({ kind: "thread", channel: CHANNEL_ID, thread: keyOf(talk.prompt), ...more }) as const;

const profile: Reading = {
  is: "profile",
  value: { do: "profile", bot: fromHex(BOT_ID), profile: { name: "alpha" } } as never,
};

/** The window loaded on `content`, its host answering with `fixtures`, before the link has said anything. */
async function load(content: Content | null, fixtures: Fixtures = {}) {
  await page.load(
    "index.html",
    { ...FIXTURES, windowContent: content, ...fixtures },
    { kind: "thread", ...(content && { content }) },
  );
  await page.emit("link:light", "connected");
}

/** What the link says to a window that asks: the device list, the names and what it holds. */
async function replay(talk: Talk) {
  await page.emit("link:devices", devices());
  await tell(page, { is: "reset" }, names([[CHANNEL_ID, "one"]]), profile, delivered(talk), {
    is: "loaded",
  });
}

/** The window of `talk`'s thread, drawn. */
async function open(talk: Talk, fixtures: Fixtures = {}, content = contentOf(talk)) {
  await load(content, fixtures);
  await replay(talk);
  await page.until(has(`${HEAD} .pd-thread-title-row`));
  await page.eval("document.fonts.ready.then(() => true)");
}

/** Delivers what `more` adds to the talk. */
async function arrives(talk: Talk, more: () => void) {
  const from = talk.views.length;
  more();
  await tell(page, delivered(talk, from));
  await frames(page);
}

/** The thread's page is answered: `done` when nothing older is left. */
const answer = (talk: Talk, done: boolean) =>
  tell(page, pageEvent({ channel: CHANNEL_ID, thread: keyOf(talk.prompt) }, done));

const references = (talk: Talk) => talk.views.map(({ sender, name }) => ({ device: sender, name }));

/** The deletion of the views `covered`, or of the whole channel. */
const deletion = (covered: { device: Uint8Array; name: Uint8Array }[], scope = "messages") =>
  tell(page, {
    is: "delivered",
    views: [{ do: "deletion", channel: fromHex(CHANNEL_ID), scope, covered }] as never,
  });

test("it draws the thread panel whole, with its actions and no close button, under a title of session, channel and bot", async () => {
  const talk = new Talk();
  talk.answer("Done at last.");
  await open(talk);
  await page.until(`document.title === "go · #one · alpha"`);
  assert.equal(await count(page, WORDED), 0);
  const buttons = await page.eval<string[]>(
    `[...document.querySelectorAll("${HEAD} button")].map((b) => b.ariaLabel ?? b.textContent)`,
  );
  assert.ok(buttons.includes("Thread actions"), JSON.stringify(buttons));
  // Its menu detaches nothing: this window is where a detached thread goes.
  await page.click(ACTIONS);
  await until("popMenu", 1);
  const [menu] = (await calls(page, "popMenu")) as { items: { id?: string; is: string }[] }[];
  assert.deepEqual(
    menu?.items.map((item) => item.id ?? item.is),
    ["submenu", "separator", "attach", "separator", "delete"],
  );
  assert.deepEqual(
    buttons.filter((name) => /Close|Search/.test(name)),
    [],
  );
  await page.until(`document.querySelector("${LIST}").textContent.includes("Done at last.")`);
  assert.equal(await count(page, ".pd-composer-card"), 1);
  assert.equal(await count(page, ".pd-settings"), 1, "the session's options");
  assert.equal(await count(page, ".pd-sidebar, .pd-frame, .pd-bar"), 0);
  // The panel fills the window, the composer at its foot.
  assert.deepEqual(
    await page.eval(
      `(() => { const c = document.querySelector(".pd-composer").getBoundingClientRect();
        return [Math.round(c.bottom) === innerHeight, Math.round(c.width) === innerWidth,
          document.documentElement.scrollHeight === innerHeight]; })()`,
    ),
    [true, true, true],
  );
  // Escape does not close the window.
  await page.press("Escape");
  await frames(page);
  assert.equal((await asked("closeWindow")) + (await asked("attachThread")), 0);
});

test("its title cuts a long session title at 80 characters, between two of them", async () => {
  const talk = new Talk();
  const called = async (title: string, shown: string) => {
    await arrives(talk, () => {
      talk.put(1, BOT, { say: "title", markdown: title }, { inThread: true });
    });
    await page.until(`document.title === ${literal(`${shown} · #one · alpha`)}`);
  };
  await open(talk);
  const whole = "w".repeat(80);
  await called(whole, whole);
  // The 79th character is two UTF-16 units, which a cut by units would halve.
  const head = `${"a".repeat(78)}\u{1F600}`;
  await called(`${head}bb`, `${head}…`);
});

test("its title writes a direction control of the channel's or the bot's name as a number, as the card does", async () => {
  const talk = new Talk();
  await open(talk);
  await tell(page, names([[CHANNEL_ID, "one\u202E"]]), {
    is: "profile",
    value: { do: "profile", bot: fromHex(BOT_ID), profile: { name: "al\u202Epha" } } as never,
  });
  await page.until(`document.title.includes("al") && !document.title.includes("\\u202E")`);
  assert.match(
    await page.eval<string>("document.title"),
    /^go · #one[^\u202E]*202E[^\u202E]* · al[^\u202E]*202E[^\u202E]*pha$/i,
  );
});

test("the menu's `Attach` asks the main process to attach, and does not close the window itself", async () => {
  await open(new Talk(), { popMenu: "attach" });
  await page.click(ACTIONS);
  await until("attachThread", 1);
  await frames(page);
  assert.equal(await asked("closeWindow"), 0);
});

test("asked from the keyboard, the menu opens under its button and not at the pointer", async () => {
  await open(new Talk());
  await page.click(ACTIONS);
  await until("popMenu", 1);
  // A click the script makes has no `detail`, as Return or Space on a focused button.
  await page.eval(`document.querySelector(${literal(ACTIONS)}).click()`);
  await until("popMenu", 2);
  const [pointed, keyed] = (await calls(page, "popMenu")) as { at?: object }[];
  assert.equal(pointed?.at, undefined);
  assert.deepEqual(
    keyed?.at,
    await page.eval(
      `(() => { const box = document.querySelector(${literal(ACTIONS)}).getBoundingClientRect();
        return { x: Math.round(box.left), y: Math.round(box.bottom) }; })()`,
    ),
  );
});

test("a thread the person cannot delete still has its menu, with `Status` and `Attach`", async () => {
  await open(new Talk());
  await page.emit("link:devices", { ...devices(), rows: [] });
  await frames(page);
  await page.click(ACTIONS);
  await until("popMenu", 1);
  const [menu] = (await calls(page, "popMenu")) as { items: { id?: string; is: string }[] }[];
  assert.deepEqual(
    menu?.items.map((item) => item.id ?? item.is),
    ["submenu", "separator", "attach"],
  );
});

test("it pages its own thread, without waiting to hold it, again as the top is reached and after a reconnection", async () => {
  const talk = new Talk();
  const root = { device: ALICE_ID, name: hexOf(talk.prompt[1], 16) };
  await load(contentOf(talk));
  // The link has said nothing of the thread yet.
  await tell(page, { is: "loaded" });
  await until("page", 1);
  assert.deepEqual(await calls(page, "page"), [{ channel: CHANNEL_ID, root }]);
  assert.equal(await count(page, HEAD), 0, "a thread not held draws nothing");
  await tell(page, delivered(talk));
  await answer(talk, false);
  // The top of a short list is on screen: the next page is asked.
  await until("page", 2);
  await answer(talk, false);
  await frames(page);
  // A link that starts over, or reconnects: the thread is asked again.
  const before = await asked("page");
  await replay(talk);
  await until("page", before + 1);
  assert.deepEqual((await calls(page, "page")).at(-1), { channel: CHANNEL_ID, root });
  assert.equal(await asked("drop"), 0);
  assert.equal(await asked("closeWindow"), 0);
});

test("its composer sends to the thread", async () => {
  const talk = new Talk();
  talk.answer();
  await open(talk);
  const place = { channel: CHANNEL_ID, thread: keyOf(talk.prompt) };
  await until("draft", 1);
  assert.deepEqual((await calls(page, "draft"))[0], { place });
  await page.click(".pd-composer-card .pd-field");
  await page.type("again");
  await page.press("Enter");
  await until("sendDraft", 1);
  const [sent] = (await calls(page, "sendDraft")) as {
    place: unknown;
    message: { text: string };
  }[];
  assert.deepEqual([sent?.place, sent?.message.text], [place, "again"]);
});

test("the activity row's Stop stops the thread's session", async () => {
  const talk = new Talk();
  await open(talk);
  const stop = ".pd-activity-stop:not(:disabled)";
  await page.until(has(stop));
  await page.click(stop);
  await until("send", 1);
  const [sent] = (await calls(page, "send")) as { message: Record<string, unknown> }[];
  assert.deepEqual(
    [sent?.message.text, sent?.message.channel, sent?.message.thread],
    ["/stop", CHANNEL_ID, { device: ALICE_ID, name: hexOf(talk.prompt[1], 16) }],
  );
});

test("a request of the thread is answered by its card", async () => {
  const talk = new Talk();
  talk.put(
    9,
    BOT,
    {
      thread: ALICE_ID + hexOf(talk.prompt[1], 16),
      request: {
        type: "permission",
        toolName: "Bash",
        input: { command: "ls" },
        title: null,
        description: null,
        plan: null,
      },
      title: "Allow Bash?",
    },
    { re: talk.prompt, inThread: true },
  );
  await open(talk);
  await page.until(has(".pd-card-actions .pd-button-prominent"));
  await page.click(".pd-card-actions .pd-button-prominent");
  await until("send", 1);
  const [sent] = (await calls(page, "send")) as { message: { answer: unknown } }[];
  assert.deepEqual(sent?.message.answer, { type: "permission", allow: true });
});

test("its menu deletes the thread after the question, and the window closes once the thread is gone", async () => {
  const talk = new Talk();
  talk.answer();
  await open(talk, { popMenu: "delete" });
  await answer(talk, true);
  await page.click(`${HEAD} [aria-label="Thread actions"]`);
  await page.until(has("dialog .pd-button-prominent"));
  await page.click("dialog .pd-button-prominent");
  await until("deleteMessages", 1);
  assert.equal(await asked("closeWindow"), 0, "asked is not deleted");
  await deletion(references(talk));
  await until("closeWindow", 1);
  await frames(page);
  assert.equal(await asked("closeWindow"), 1);
  assert.equal(await asked("attachThread"), 0);
});

test("a deleted reply, a reset and a thread that does not come back close nothing", async () => {
  const talk = new Talk();
  talk.answer();
  await open(talk);
  await deletion(references(talk).slice(-1));
  await frames(page);
  assert.equal(await asked("closeWindow"), 0, "one reply");
  // A link that starts over empties the reading, and deleted while it was down is not told apart from not yet read.
  await tell(page, { is: "reset" });
  await page.until(gone(HEAD));
  await tell(page, { is: "loaded" });
  await frames(page);
  assert.equal(await asked("closeWindow"), 0);
});

test("a thread held again after a reset and then deleted closes the window, once", async () => {
  const talk = new Talk();
  talk.answer();
  await open(talk);
  await replay(talk);
  await page.until(has(HEAD));
  await deletion(references(talk));
  await until("closeWindow", 1);
  await deletion(references(talk), "channel");
  await frames(page);
  assert.equal(await asked("closeWindow"), 1);
});

test("a deleted channel closes the window, also one deleted before the thread was read", async () => {
  const talk = new Talk();
  await open(talk);
  await deletion([], "channel");
  await until("closeWindow", 1);
  await load(contentOf(talk));
  await deletion([], "channel");
  await until("closeWindow", 1);
});

test("a window with nothing to draw closes", async () => {
  await load(null);
  await until("closeWindow", 1);
});

test("the thread is marked read while the window is not minimised, and then again", async () => {
  const talk = new Talk();
  talk.answer();
  const place = `${CHANNEL_ID}/${keyOf(talk.prompt)}`;
  const marked = async () =>
    (await calls(page, "setPrefs")).map(
      (c) => (c as { read: { marks: Record<string, number> } }).read.marks[place],
    );
  await open(talk);
  await until("setPrefs", 1);
  const [first] = await marked();
  assert.ok(first);
  await page.emit("window:minimised", true);
  await arrives(talk, () => talk.part(90, "Later."));
  await page.until(`document.querySelector("${LIST}").textContent.includes("Later.")`);
  await frames(page);
  assert.deepEqual(await marked(), [first], "a minimised window reads nothing");
  await page.emit("window:minimised", false);
  await until("setPrefs", 2);
  assert.ok(((await marked()).at(-1) as number) > first);
});

test("a window minimised before its thread was read marks nothing", async () => {
  const talk = new Talk();
  talk.answer();
  await load(contentOf(talk));
  await page.emit("window:minimised", true);
  await replay(talk);
  await page.until(has(HEAD));
  await frames(page);
  assert.equal(await asked("setPrefs"), 0);
});

/** The thread whole and held, then a click that draws the viewer's card over it. */
async function opensCard(selector: string) {
  await page.until(has(selector));
  await frames(page);
  await page.click(selector);
  await page.until(has(CARD));
  assert.equal(await count(page, ".pd-viewer-thread"), 0, "no thread beside the file");
  // This window has a title bar of its own: the card leaves no strip for a hidden one.
  assert.equal(await page.eval(`document.querySelector("${CARD}").getBoundingClientRect().top`), 8);
  assert.equal(await page.eval(`document.querySelector(".pd-thread-window").inert`), true);
}

test("a file and a call's path open in the viewer's card over the window, the path asked in the thread", async () => {
  const talk = new Talk();
  talk.put(
    1,
    ALICE,
    { markdown: "see" },
    { inThread: true, files: [fileView(0x24, "mine.pdf", "application/pdf")] },
  );
  talk.line("Edit: /work/a.ts", { path: "/work/a.ts", details: "2 lines" });
  await open(talk);
  await opensCard(`${LIST} button.pd-file-card`);
  assert.match(await read(".pd-viewer-line"), /in #one · mine\.pdf · PDF document$/);
  // The card's own window, with what the card holds.
  const openInWindow = `${CARD} .pd-viewer-actions .pd-button-plain:not(:disabled)`;
  await page.until(has(openInWindow));
  await page.click(openInWindow);
  await until("openWindow", 1);
  assert.equal(
    ((await calls(page, "openWindow"))[0] as { content: { kind: string } }).content.kind,
    "file",
  );
  await page.press("Escape");
  await page.until(gone(CARD));
  assert.equal(await page.eval(`document.querySelector(".pd-thread-window").inert`), false);
  await opensCard(`${LIST} button.pd-call-open`);
  assert.equal(await read(".pd-viewer-line"), "/work/a.ts");
  await until("send", 1);
  const [sent] = (await calls(page, "send")) as { message: Record<string, unknown> }[];
  assert.deepEqual(
    [sent?.message.text, sent?.message.channel, sent?.message.open, sent?.message.thread],
    ["/open /work/a.ts", CHANNEL_ID, true, { device: ALICE_ID, name: hexOf(talk.prompt[1], 16) }],
  );
  assert.equal((await asked("closeWindow")) + (await asked("attachThread")), 0);
});

test("a window that is ending lets its viewer and its exchange go", async () => {
  const talk = new Talk();
  talk.line("Edit: /work/a.ts", { path: "/work/a.ts" });
  await open(talk);
  await page.until(has(`${LIST} button.pd-call-open`));
  await page.eval(`void dispatchEvent(new Event("pagehide"))`);
  await page.click(`${LIST} button.pd-call-open`);
  await frames(page);
  assert.equal(await asked("send"), 0);
  assert.equal(await count(page, CARD), 0);
});

/** A thread longer than the window: many messages, then two calls a fold holds, then many more. */
function long() {
  const talk = new Talk();
  const said: Ref[] = [];
  for (let at = 0; at < 30; at++) said.push(talk.typed(`message ${at}`));
  const calls = [talk.call("Bash: ls one"), talk.call("Bash: ls two")];
  for (let at = 30; at < 60; at++) said.push(talk.typed(`message ${at}`));
  const rows = buildRows(
    talk.threadAt(talk.prompt),
    () => false,
    () => false,
    true,
  );
  const rowOf = (text: string) => {
    const at = rows.find(
      ({ content }) =>
        content.is === "message" && content.message.position === said[Number(text)]?.[1],
    );
    assert.ok(at, `no row of message ${text}`);
    return at.id;
  };
  const fold = rows.find(({ content }) => content.is === "fold");
  assert.ok(fold?.content.is === "fold");
  const hidden = fold.content.fold.lines.find((line) => line.position === calls[1]?.[1]);
  assert.ok(hidden);
  return { talk, rowOf, fold: fold.id, call: rowId(hidden) };
}

const rowSelector = (id: string) => `${LIST} [data-row="${id}"]`;
/** Whether the row stands at the top of the list's scroller, within its padding. */
const atTop = (id: string) =>
  `(() => { const row = document.querySelector(${literal(rowSelector(id))});
    if (!row) return false;
    const list = row.closest(".scroll").getBoundingClientRect();
    return Math.abs(row.getBoundingClientRect().top - list.top) < 40; })()`;
const atEnd = `(() => { const list = document.querySelector("${LIST} [data-row]")?.closest(".scroll");
  return !!list && list.scrollTop + list.clientHeight >= list.scrollHeight - 2; })()`;
const found = () =>
  page.eval<string[]>(`[...document.querySelectorAll("${FOUND}")].map((e) => e.dataset.row)`);

test("a search result's row comes to the top and is marked for a moment when it is exact, also asked again", async () => {
  const { talk, rowOf, fold, call } = long();
  await open(talk, {}, contentOf(talk, { row: rowOf("10"), exact: true }));
  await answer(talk, true);
  await page.until(atTop(rowOf("10")));
  await page.until(has(FOUND));
  assert.deepEqual(await found(), [rowOf("10")]);
  await page.until(gone(FOUND));

  // The row was taken once: the panel drawn again after a reconnection opens at its end.
  await tell(page, { is: "reset" });
  await page.until(gone(HEAD));
  await replay(talk);
  await answer(talk, true);
  await page.until(atEnd);
  await frames(page);
  assert.equal(await page.eval(atTop(rowOf("10"))), false);

  // Raised again by another result: a call a fold hides.
  const next = contentOf(talk, { row: fold, unfold: call, exact: true });
  await page.set({ windowContent: next });
  await page.emit("window:content-changed", undefined);
  await page.until(atTop(call));
  await page.until(has(FOUND));
  assert.deepEqual(await found(), [call]);

  // A row that is near the hit and not the hit is not marked, and the mark of the one before goes.
  await page.set({ windowContent: contentOf(talk, { row: rowOf("40") }) });
  await page.emit("window:content-changed", undefined);
  await page.until(atTop(rowOf("40")));
  await page.until(gone(FOUND));

  // Raised with no row: nothing moves.
  await page.set({ windowContent: contentOf(talk) });
  await page.emit("window:content-changed", undefined);
  await frames(page);
  assert.equal(await page.eval(atTop(rowOf("40"))), true);
  assert.equal(await asked("closeWindow"), 0);
});

test("the reader's key before the thread is read gives the row up", async () => {
  const { talk, rowOf } = long();
  await load(contentOf(talk, { row: rowOf("10"), exact: true }));
  await frames(page);
  await page.press("Down");
  await replay(talk);
  await answer(talk, true);
  await page.until(has(HEAD));
  await page.until(atEnd);
  await frames(page);
  assert.equal(await page.eval(atTop(rowOf("10"))), false);
  assert.equal(await count(page, FOUND), 0);
});

test("a window with no row opens at its thread's end", async () => {
  const { talk, rowOf } = long();
  await open(talk);
  await page.until(atEnd);
  assert.equal(await page.eval(atTop(rowOf("10"))), false);
  assert.equal(await count(page, FOUND), 0);
});
