/**
 * The thread's note in the head, in a real window (thread fields design 7): the `ⓘ` that opens its field (the composer's field with its
 * formatting row, the note kept as Markdown), what saves it (a press outside, the
 * `ⓘ`, the keyboard leaving, the window's blur, Cmd+Enter, the head going) through `channels:send` and the app's outbox, what keeps it (a note
 * from another device, a text too long, a newest note that does not read here) and a send that did not go. The link's side is played by the
 * fake host's answers and its `link:channels`. Synthetic content.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ChannelsState, OutboxItem } from "../../../app/host-interface.ts";
import { PARAGRAPH_STYLES, ROW } from "../../../app/pages/composer/field/tools.ts";
import { refOfKey } from "../../../app/pages/shared/reading/ids.ts";
import { head } from "../../../src/protocol/items.ts";
import { CHANNEL_ID, Talk } from "../conversation/data.ts";
import { hexOf } from "../reading/fixtures.ts";
import { count, rect } from "../rows/page.ts";
import { ALICE, BOB, keyOf } from "../rows/session.ts";
import { literal, type Page } from "../window/page-driver.ts";
import { devices, frames } from "../window/shell.ts";
import { more, openParts, problems, show } from "./page.ts";

let page: Page;
before(async () => {
  page = await openParts();
});
after(async () => {
  await page.close();
});

const ACTIONS = '[aria-label="Thread actions"]';
const INFO = '[aria-label="Note"]';
const FAILED = '[aria-label="Note, not saved"]';
const FIELD = ".pd-note-field";
/** A field of the page outside the head, as the composer is. */
const COMPOSER = "#composer";
/** Return in the field: a new line. */
const ENTER = [
  { type: "keyDown" as const, keyCode: "Enter" },
  { type: "char" as const, keyCode: "\r" },
  { type: "keyUp" as const, keyCode: "Enter" },
];
const OPEN = "document.querySelector('.pd-note-popover')?.matches(':popover-open') === true";
const CLOSED = "document.querySelector('.pd-note-popover')?.matches(':popover-open') !== true";
const FOCUSED = `document.activeElement?.matches('${FIELD}') === true`;

/** A note field message of `from`'s in the thread; `content` undefined is one this device cannot open. */
const note = (talk: Talk, content: object | undefined, from = ALICE) =>
  talk.put("note", from, content, {
    inThread: true,
    field: { slot: "note", senderKind: "app" },
  });

/** A note of this device's outbox in the talk's thread. */
const queued = (talk: Talk, name: string, text: string, state: OutboxItem["state"] = "waiting") =>
  ({
    name,
    ...head("note"),
    thread: refOfKey(keyOf(talk.prompt)),
    re: { device: hexOf(ALICE, 32), name: hexOf(0xf0, 16) },
    content: JSON.stringify({ note: text }),
    state,
    files: [],
  }) as OutboxItem;

/** `link:channels` with the channel's outbox and refused items. */
const channels = (outbox: OutboxItem[], undelivered: OutboxItem[] = []): ChannelsState => ({
  outboxes: outbox.length > 0 ? { [CHANNEL_ID]: outbox } : {},
  unreadable: [],
  undelivered: undelivered.length > 0 ? { [CHANNEL_ID]: undelivered } : {},
});

const NAME = hexOf(0x51, 16);

/** The page on `talk`, its sends answered as queued under `NAME`, with a field outside the head. */
async function shown(talk: Talk, list = devices()): Promise<void> {
  await show(page, talk, { list });
  await page.set({ send: { is: "queued", name: NAME }, acknowledgeUndelivered: undefined });
  await page.eval(
    `void document.body.append(Object.assign(document.createElement('input'), { id: 'composer', style: 'position:fixed;left:560px;top:640px;z-index:10' }))`,
  );
}

/** The message a save of `text` sends. */
const message = (talk: Talk, text: string) => ({
  is: "note",
  channel: CHANNEL_ID,
  thread: refOfKey(keyOf(talk.prompt)),
  text,
});

const sends = async () =>
  (await page.calls())
    .filter((call) => call.method === "send")
    .map((call) => (call.argument as { message: unknown }).message);

/** A few frames, for what must not come. */
async function settle(): Promise<void> {
  for (let tries = 0; tries < 3; tries++) await frames(page);
}

/** Waits for `n` sends, then a few frames more for one that must not come, and gives their messages. */
async function sent(n: number): Promise<unknown[]> {
  for (let tries = 0; tries < 200 && (await sends()).length < n; tries++) await frames(page);
  await settle();
  const all = await sends();
  assert.equal(all.length, n);
  return all;
}

const acknowledged = async () =>
  (await page.calls())
    .filter((call) => call.method === "acknowledgeUndelivered")
    .map((call) => call.argument);

/** Waits, a frame at a time, for the one acknowledgement of the refused note `NAME`, then a few frames more for a second that must not come. */
async function acknowledgedOnce(): Promise<void> {
  const want = [{ channel: CHANNEL_ID, names: [NAME] }];
  for (let tries = 0; tries < 200 && (await acknowledged()).length === 0; tries++)
    await frames(page);
  for (let tries = 0; tries < 5; tries++) await frames(page);
  assert.deepEqual(await acknowledged(), want);
}

/** The field's lines as the owner reads them: the text of each block, without the Markdown's signs. */
const fieldValue = () =>
  page.eval<string>(
    `[...document.querySelector('${FIELD}').children]
      .flatMap((el) => (el.matches('ul, ol') ? [...el.children] : [el]))
      .map((el) => el.textContent).join('\\n')`,
  );

/** Puts the caret `from` characters into the field's first line, or at the end of its last with none, and waits for the field to hear it. */
async function caret(from?: number): Promise<void> {
  await page.eval(
    from === undefined
      ? `(() => { const last = document.querySelector('${FIELD}').lastElementChild;
          getSelection().collapse(last, last.childNodes.length); })()`
      : `void getSelection().collapse(document.querySelector('${FIELD}').firstElementChild.firstChild, ${from})`,
  );
  await frames(page);
}

/** The tool of the formatting row named `label`. */
const tool = (label: string) => `.pd-note-popover .pd-formatting [aria-label="${label}"]`;
const noteTexts = () =>
  page.eval<string[]>(
    "[...document.querySelectorAll('.pd-note-text')].map((el) => el.textContent)",
  );
const lines = () =>
  page.eval<string[]>(
    "[...document.querySelectorAll('.pd-note-line')].map((el) => el.textContent)",
  );

/** Clicks the `ⓘ` and waits for the field to have the keyboard. */
async function openField(info = INFO): Promise<void> {
  await page.click(info);
  await page.until(OPEN);
  await page.until(FOCUSED);
}

/** A real press on the page away from the head, its popover and the outside field, then the frames a toggle would take. */
async function clickOutside(): Promise<void> {
  assert.equal(
    await page.eval("document.elementFromPoint(450, 750)?.closest('.pd-note-popover') == null"),
    true,
  );
  await page.mouse("down", 450, 750);
  await page.mouse("up", 450, 750);
  await settle();
}

/** Clicks the button named `label` in the popover. */
async function choose(label: string): Promise<void> {
  await page.eval(
    `void [...document.querySelectorAll('.pd-note-actions button')].forEach((b) => b.dataset.pick = b.textContent)`,
  );
  await page.click(`.pd-note-actions button[data-pick="${label}"]`);
}

test("the ⓘ is there with no note and opens an empty field with the keyboard, with no Save and no Cancel; a press outside saves what was typed", async () => {
  const talk = new Talk();
  await shown(talk);
  assert.equal(await count(page, INFO), 1);
  assert.equal(await page.style(INFO, "cursor"), "pointer");
  assert.equal(await page.eval(CLOSED), true);
  await openField();
  assert.equal(await fieldValue(), "");
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('.pd-note-popover button')].map((b) => b.textContent).filter((t) => t === 'Save' || t === 'Cancel')",
    ),
    [],
  );
  assert.equal(
    await page.eval(`document.querySelector('${INFO}').getAttribute('aria-expanded')`),
    "true",
  );
  await page.type("Why it exists");
  await page.keys(ENTER);
  await page.type("and where I left off");
  await settle();
  assert.deepEqual(await sends(), [], "nothing is sent while it is typed");
  await clickOutside();
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "Why it exists\nand where I left off")]);
  // The outbox lists it, then the relay places it: the ⓘ opens on it.
  await page.emit(
    "link:channels",
    channels([queued(talk, NAME, "Why it exists\nand where I left off")]),
  );
  await settle();
  assert.equal(await page.eval(CLOSED), true, "a note on its way is not shown");
  await page.emit("link:channels", channels([]));
  const from = talk.views.length;
  note(talk, { note: "Why it exists\nand where I left off" });
  await more(page, talk, from, "true");
  await settle();
  await openField();
  assert.equal(await fieldValue(), "Why it exists\nand where I left off");
  assert.deepEqual(await problems(page), []);
});

test("the popover stands under the ⓘ, 420 px wide, with a field of seven rows", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  const [info, popover, field] = [
    await rect(page, INFO),
    await rect(page, ".pd-note-popover"),
    await rect(page, FIELD),
  ];
  assert.equal(popover.width, 420);
  assert.ok(popover.top >= info.bottom, "under the ⓘ");
  assert.ok(Math.abs(popover.right - info.right) < 2, `${popover.right} at ${info.right}`);
  assert.ok(field.height >= 7 * 18, `${field.height}`);
  assert.ok(info.right <= (await rect(page, ACTIONS)).left, "the ⓘ stands left of the …");
  assert.deepEqual(await problems(page), []);
});

test("the … offers nothing about the note, and a thread with nothing to delete has Status alone", async () => {
  const talk = new Talk();
  note(talk, { note: "Old note" });
  await shown(talk);
  await page.click(ACTIONS);
  await page.until("globalThis.__menus.length === 1");
  assert.deepEqual(await page.eval("globalThis.__menus[0].items.map((i) => i.label)"), [
    "Status",
    "Delete Thread…",
  ]);
  await page.eval("globalThis.__menus[0].answer(null)");
  const list = devices();
  await shown(talk, { ...list, rows: list.rows.filter((r) => r.kind === "bot") });
  await page.click(ACTIONS);
  await page.until("globalThis.__menus.length === 1");
  assert.deepEqual(await page.eval("globalThis.__menus[0].items.map((i) => i.label)"), ["Status"]);
  assert.equal(await count(page, INFO), 1);
  assert.deepEqual(await problems(page), []);
});

test("the ⓘ closes the field it opened: an unchanged one sends nothing, a changed one is saved once", async () => {
  const talk = new Talk();
  note(talk, { note: "Old note" });
  await shown(talk);
  await openField();
  assert.equal(await fieldValue(), "Old note");
  await page.click(INFO);
  await page.until(CLOSED);
  assert.equal(
    await page.eval(`document.querySelector('${INFO}').getAttribute('aria-expanded')`),
    "false",
  );
  assert.deepEqual(await sent(0), []);
  await openField();
  await page.type(" and more");
  await page.click(INFO);
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "Old note and more")]);
  assert.deepEqual(await problems(page), []);
});

test("an unchanged field, and one typed back to what it opened with, close on a press outside and send nothing", async () => {
  const talk = new Talk();
  note(talk, { note: "Old note" });
  await shown(talk);
  await openField();
  await clickOutside();
  await page.until(CLOSED);
  await openField();
  await page.type("!");
  await page.press("Backspace");
  assert.equal(await fieldValue(), "Old note");
  await clickOutside();
  await page.until(CLOSED);
  assert.deepEqual(await sent(0), []);
  assert.deepEqual(await problems(page), []);
});

test("an emptied field deletes the note", async () => {
  const talk = new Talk();
  note(talk, { note: "Old note" });
  await shown(talk);
  await openField();
  await page.selectAll();
  await page.press("Backspace");
  assert.equal(await fieldValue(), "");
  await clickOutside();
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "")]);
  assert.deepEqual(await problems(page), []);
});

test("the keyboard leaving for an element outside saves the note; leaving for the ⓘ does not", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.type("Tabbed away");
  await page.eval(`document.querySelector('${INFO}').focus()`);
  assert.deepEqual(await sent(0), []);
  assert.equal(await page.eval(OPEN), true);
  await page.eval(`document.querySelector('${COMPOSER}').focus()`);
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "Tabbed away")]);
  assert.deepEqual(await problems(page), []);
});

test("Tab from the field goes to its formatting row and saves nothing; Tab past the row saves the note", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.type("By Tab");
  await page.press("Tab");
  await page.until("document.activeElement?.closest('.pd-note-popover .pd-formatting') != null");
  assert.deepEqual(await sent(0), []);
  assert.equal(await page.eval(OPEN), true);
  for (let tries = 0; tries < ROW.length && (await page.eval<boolean>(OPEN)); tries++)
    await page.press("Tab");
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "By Tab")]);
  assert.deepEqual(await problems(page), []);
});

test("the window's blur saves the note, and a blur of the field alone does not", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.type("Another app");
  await page.eval(`document.querySelector('${FIELD}').blur()`);
  assert.deepEqual(await sent(0), []);
  assert.equal(await page.eval(OPEN), true);
  await page.eval(`void window.dispatchEvent(new FocusEvent('blur'))`);
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "Another app")]);
  assert.deepEqual(await problems(page), []);
});

test("Cmd+Enter saves the note and closes the field", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.type("By the keys");
  await page.press("Enter", ["meta"]);
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "By the keys")]);
  assert.deepEqual(await problems(page), []);
});

test("triggers that come together send the note once", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.type("Once");
  await page.eval(
    `(() => {
      document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      document.querySelector('${COMPOSER}').focus();
      window.dispatchEvent(new FocusEvent('blur'));
    })()`,
  );
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "Once")]);
  assert.deepEqual(await problems(page), []);
});

test("Escape in the popover discards what was typed, the panel stays, and the ⓘ opens on the note as it was", async () => {
  const talk = new Talk();
  note(talk, { note: "Old note" });
  await shown(talk);
  await openField();
  await page.type(" and more");
  await page.press("Escape");
  await page.until(CLOSED);
  assert.deepEqual(await sent(0), []);
  assert.equal(await page.eval("globalThis.__parts.escaped"), 0);
  await openField();
  assert.equal(await fieldValue(), "Old note");
  assert.deepEqual(await problems(page), []);
});

test("a press on the popover's own text keeps the keyboard in it: Escape still discards", async () => {
  const talk = new Talk();
  note(talk, { note: "Mine" });
  await shown(talk);
  await openField();
  await page.type(" and more");
  const from = talk.views.length;
  note(talk, { note: "Theirs" }, BOB);
  await more(page, talk, from, "document.querySelector('.pd-note-line') !== null");
  await page.click(".pd-note-line");
  await settle();
  assert.equal(await page.eval(OPEN), true);
  assert.equal(
    await page.eval("document.querySelector('.pd-note-popover').contains(document.activeElement)"),
    true,
  );
  await page.press("Escape");
  await page.until(CLOSED);
  assert.equal(await page.eval("globalThis.__parts.escaped"), 0);
  assert.deepEqual(await sent(0), []);
  assert.deepEqual(await problems(page), []);
});

test("a note holds 500 characters, counted as code points: one more keeps the field open through a press outside and the ⓘ, and says why", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.type("😀".repeat(500));
  assert.deepEqual(await lines(), []);
  await page.type("x");
  await page.until("document.querySelector('.pd-note-line[data-failed]') !== null");
  assert.deepEqual(await lines(), ["A note holds at most 500 characters."]);
  await clickOutside();
  assert.equal(await page.eval(OPEN), true, "a press outside");
  await page.click(INFO);
  await settle();
  assert.equal(await page.eval(OPEN), true, "the ⓘ");
  assert.deepEqual(await sent(0), []);
  await page.click(FIELD);
  await page.until(FOCUSED);
  await caret();
  await page.press("Backspace");
  await page.until("document.querySelector('.pd-note-line') === null");
  await clickOutside();
  await page.until(CLOSED);
  const [only] = await sent(1);
  assert.equal([...(only as { text: string }).text].length, 500);
  assert.deepEqual(await problems(page), []);
});

test("the 500 characters are counted on the text that is sent: a Return after a note of 500 says nothing and saves", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.press("b", ["meta"]);
  await page.until(
    `document.querySelector('${tool("Bold (⌘B)")}').getAttribute('aria-pressed') === 'true'`,
  );
  await page.type("a".repeat(496));
  await page.keys(ENTER);
  await settle();
  assert.deepEqual(await lines(), []);
  await clickOutside();
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, `**${"a".repeat(496)}**`)]);
  assert.deepEqual(await problems(page), []);
});

test("another note that arrives while the field is open is shown and nothing is saved over it; Keep mine saves, Use theirs closes", async () => {
  const talk = new Talk();
  note(talk, { note: "Mine" });
  await shown(talk);
  await openField();
  await page.type(" and more");
  assert.deepEqual(await lines(), []);
  assert.equal(await count(page, ".pd-note-actions"), 0);
  let from = talk.views.length;
  note(talk, { note: "Theirs\nsecond \u202E line" }, BOB);
  await more(page, talk, from, "document.querySelector('.pd-note-line') !== null");
  assert.deepEqual(await lines(), ["Another note was saved while you were editing:"]);
  assert.deepEqual(await noteTexts(), ["Theirs\nsecond [U+202E] line"]);
  assert.equal(await fieldValue(), "Mine and more", "the field keeps what was typed");
  await clickOutside();
  assert.equal(await page.eval(OPEN), true, "a press outside");
  await page.click(INFO);
  await settle();
  assert.equal(await page.eval(OPEN), true, "the ⓘ");
  assert.deepEqual(await sent(0), []);
  assert.equal(await page.style(".pd-note-actions button", "cursor"), "pointer");
  await choose("Use theirs");
  await page.until(CLOSED);
  assert.deepEqual(await sent(0), []);
  await openField();
  assert.equal(await fieldValue(), "Theirs\nsecond \u202E line");
  await page.selectAll();
  await page.type("Mine after all");
  // A removal is said as one.
  from = talk.views.length;
  note(talk, { note: "" }, BOB);
  await more(
    page,
    talk,
    from,
    "document.querySelector('.pd-note-line')?.textContent === 'The note was removed while you were editing.'",
  );
  await choose("Keep mine");
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "Mine after all")]);
  assert.deepEqual(await problems(page), []);
});

test("a newest note that does not read here keeps an open field up with why, and offers no ⓘ once it is closed", async () => {
  const talk = new Talk();
  note(talk, { note: "Readable" });
  await shown(talk);
  await openField();
  await page.type(" changed");
  const from = talk.views.length;
  note(talk, undefined, BOB);
  await more(page, talk, from, "document.querySelector('.pd-note-line') !== null");
  assert.deepEqual(await lines(), ["A newer note cannot be read on this device."]);
  await page.until(`document.querySelector('${FIELD}').isContentEditable === false`);
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('.pd-note-popover .pd-formatting button[aria-label]')].filter((b) => !b.disabled).map((b) => b.ariaLabel)",
    ),
    [],
    "the row is off",
  );
  assert.equal(await page.style(tool("Quote"), "cursor"), "default");
  await clickOutside();
  assert.equal(await page.eval(OPEN), true);
  // A field that takes no edit takes no keyboard either: a press on it leaves the keyboard in the popover, whose Escape it is.
  await page.click(FIELD);
  await page.until("document.querySelector('.pd-note-popover').contains(document.activeElement)");
  await page.press("Escape");
  await page.until(CLOSED);
  assert.deepEqual(await sent(0), []);
  assert.equal(await count(page, INFO), 0);
  const list = devices();
  await shown(talk, { ...list, rows: list.rows.filter((r) => r.kind === "bot") });
  assert.equal(await count(page, ".pd-thread-head"), 1);
  assert.equal(await count(page, INFO), 0);
  await page.click(ACTIONS);
  await page.until("globalThis.__menus.length === 1");
  assert.deepEqual(await page.eval("globalThis.__menus[0].items.map((i) => i.label)"), ["Status"]);
  await page.eval("globalThis.__menus[0].answer(null)");
  assert.deepEqual(await problems(page), []);
});

test("a send that did not go comes back with Not saved. and takes no keyboard: what is typed elsewhere stays there, and Escape there is not the note's", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.type("Kept");
  // The answer is taken when the call is made and given at the release, with the keyboard outside by then.
  await page.set({ send: { is: "refused", why: "not-member" } });
  await page.hold("send");
  await page.click(COMPOSER);
  await page.until(CLOSED);
  await page.until(`document.activeElement?.matches('${COMPOSER}') === true`);
  await page.release("send");
  await page.until(OPEN);
  assert.deepEqual(await lines(), ["Not saved."]);
  assert.equal(await fieldValue(), "Kept");
  assert.equal(await count(page, FAILED), 0, "no mark on the ⓘ while the failure is shown");
  await settle();
  assert.equal(
    await page.eval(`document.activeElement?.matches('${COMPOSER}') === true`),
    true,
    "the keyboard stays where it was",
  );
  await page.type("a message");
  assert.equal(
    await page.eval(`document.querySelector('${COMPOSER}').value`),
    "a message",
    "typed in the outside field",
  );
  await page.press("Escape");
  await page.until("globalThis.__parts.escaped === 1");
  assert.equal(await page.eval(OPEN), true);
  assert.equal(await fieldValue(), "Kept");
  assert.equal((await sent(1)).length, 1);
  assert.deepEqual(await problems(page), []);
});

test("a failure is not sent again by a press elsewhere: it hides behind a marked ⓘ, comes back as it was, and Cmd+Enter sends it", async () => {
  const talk = new Talk();
  await shown(talk);
  await page.set({ send: { is: "refused", why: "not-member" } });
  await openField();
  await page.type("Kept");
  await page.press("Enter", ["meta"]);
  await page.until("document.querySelector('.pd-note-line[data-failed]') !== null");
  await page.until(OPEN);
  await clickOutside();
  await page.until(CLOSED);
  await page.until(`document.querySelector('${FAILED}') !== null`);
  assert.equal(await page.style(FAILED, "cursor"), "pointer");
  await sent(1);
  await openField(FAILED);
  assert.equal(await fieldValue(), "Kept");
  assert.deepEqual(await lines(), ["Not saved."]);
  await page.click(INFO);
  await page.until(CLOSED);
  await openField(FAILED);
  await page.eval(`void window.dispatchEvent(new FocusEvent('blur'))`);
  await page.until(CLOSED);
  await sent(1);
  await openField(FAILED);
  await page.set({ send: { is: "queued", name: NAME } });
  await page.press("Enter", ["meta"]);
  await page.until(CLOSED);
  assert.deepEqual(await sent(2), [message(talk, "Kept"), message(talk, "Kept")]);
  assert.equal(await count(page, FAILED), 0);
  assert.deepEqual(await problems(page), []);
});

/** A field back up with `Not saved.` after its Cmd+Enter failed, the keyboard on nothing. */
async function failedUp(talk: Talk): Promise<void> {
  await shown(talk);
  await page.set({ send: { is: "refused", why: "not-member" } });
  await openField();
  await page.type("Kept");
  await page.press("Enter", ["meta"]);
  await page.until("document.querySelector('.pd-note-line[data-failed]') !== null");
  await page.until(OPEN);
  await settle();
  assert.equal(await page.eval("document.activeElement === document.body"), true);
}

test("Escape with the keyboard in no field, as after a failed Cmd+Enter, is the note's: it is discarded and the panel stays", async () => {
  const talk = new Talk();
  await failedUp(talk);
  await page.press("Escape");
  await page.until(CLOSED);
  await settle();
  assert.equal(await page.eval("globalThis.__parts.escaped"), 0);
  assert.equal(await count(page, FAILED), 0);
  await openField();
  assert.equal(await fieldValue(), "");
  assert.equal((await sent(1)).length, 1);
  assert.deepEqual(await problems(page), []);
});

for (const [what, make] of [
  [
    "a dialog is open",
    "document.body.append(Object.assign(document.createElement('dialog'), { id: 'other', open: true }))",
  ],
  [
    "another popover is up",
    "const el = Object.assign(document.createElement('div'), { id: 'other', popover: 'manual' }); document.body.append(el); el.showPopover()",
  ],
  [
    "something took the key",
    "addEventListener('keydown', (event) => event.preventDefault(), { capture: true, once: true })",
  ],
] as const)
  test(`Escape while ${what} leaves the note's field as it is`, async () => {
    const talk = new Talk();
    await failedUp(talk);
    await page.eval(`(() => { ${make}; })()`);
    await page.press("Escape");
    await settle();
    assert.equal(await page.eval(OPEN), true);
    assert.equal(await fieldValue(), "Kept");
    assert.deepEqual(await problems(page), []);
  });

test("typing after a failure clears it, and leaving the field then saves", async () => {
  const talk = new Talk();
  await shown(talk);
  await page.set({ send: { is: "refused", why: "not-member" } });
  await openField();
  await page.type("Kept");
  await page.press("Enter", ["meta"]);
  await page.until("document.querySelector('.pd-note-line[data-failed]') !== null");
  await page.click(FIELD);
  await page.until(FOCUSED);
  await caret();
  await page.type("!");
  await page.until("document.querySelector('.pd-note-line') === null");
  await page.set({ send: { is: "queued", name: NAME } });
  await clickOutside();
  await page.until(CLOSED);
  assert.deepEqual(await sent(2), [message(talk, "Kept"), message(talk, "Kept!")]);
  assert.deepEqual(await problems(page), []);
});

test("a note the relay refuses comes back with Not saved., and its refused item is acknowledged", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.type("Refused");
  await clickOutside();
  await page.until(CLOSED);
  await sent(1);
  await page.emit("link:channels", channels([queued(talk, NAME, "Refused")]));
  const refused = queued(talk, NAME, "Refused", "refused");
  await page.emit("link:channels", channels([refused], [refused]));
  await page.until(OPEN);
  assert.deepEqual(await lines(), ["Not saved."]);
  assert.equal(await fieldValue(), "Refused");
  assert.equal(await page.eval(FOCUSED), false);
  await acknowledgedOnce();
  assert.deepEqual(await problems(page), []);
});

test("a removal refused after another note came shows that note with the failure; Keep mine sends it again", async () => {
  const talk = new Talk();
  note(talk, { note: "Old note" });
  await shown(talk);
  await openField();
  await page.selectAll();
  await page.press("Backspace");
  await clickOutside();
  await page.until(CLOSED);
  await sent(1);
  await page.emit("link:channels", channels([queued(talk, NAME, "")]));
  const from = talk.views.length;
  note(talk, { note: "Theirs" }, BOB);
  await more(page, talk, from, "true");
  await settle();
  assert.equal(await page.eval(CLOSED), true, "nothing about another note until the send ends");
  const refused = queued(talk, NAME, "", "refused");
  await page.emit("link:channels", channels([refused], [refused]));
  await page.until(OPEN);
  assert.deepEqual(await lines(), ["Another note was saved while you were editing:", "Not saved."]);
  assert.deepEqual(await noteTexts(), ["Theirs"]);
  assert.equal(await fieldValue(), "");
  await acknowledgedOnce();
  await clickOutside();
  assert.equal(await page.eval(OPEN), true, "another note keeps it up");
  // The refused item goes with its acknowledgement, and the second send is queued under a name of its own.
  await page.emit("link:channels", channels([]));
  await page.set({ send: { is: "queued", name: hexOf(0x52, 16) } });
  await choose("Keep mine");
  await page.until(CLOSED);
  assert.deepEqual(await sent(2), [message(talk, ""), message(talk, "")]);
  assert.equal(await count(page, FAILED), 0);
  assert.deepEqual(await problems(page), []);
});

test("the ⓘ while a note is on its way opens the field on that note; refused later, it goes quietly", async () => {
  const talk = new Talk();
  note(talk, { note: "Placed" });
  await shown(talk);
  await openField();
  await page.selectAll();
  await page.type("Offline");
  await clickOutside();
  await page.until(CLOSED);
  await sent(1);
  await page.emit("link:channels", channels([queued(talk, NAME, "Offline")]));
  await settle();
  await openField();
  assert.equal(await fieldValue(), "Offline", "the outbox's note");
  assert.deepEqual(await lines(), []);
  const refused = queued(talk, NAME, "Offline", "refused");
  await page.emit("link:channels", channels([refused], [refused]));
  await acknowledgedOnce();
  assert.deepEqual(await lines(), ["Another note was saved while you were editing:"]);
  assert.deepEqual(await noteTexts(), ["Placed"]);
  await clickOutside();
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "Offline")]);
  assert.deepEqual(await problems(page), []);
});

test("a save during an input method composition waits for its end", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.type("Composed");
  await page.eval(
    `void document.querySelector('${FIELD}').dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))`,
  );
  await page.eval(`void window.dispatchEvent(new FocusEvent('blur'))`);
  assert.deepEqual(await sent(0), []);
  assert.equal(await page.eval(OPEN), true);
  await page.eval(
    `void document.querySelector('${FIELD}').dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '!' }))`,
  );
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "Composed!")]);
  assert.deepEqual(await problems(page), []);
});

test("a composition with no save waiting ends without one, and one discarded with its field holds nothing back", async () => {
  const talk = new Talk();
  note(talk, { note: "Mine" });
  await shown(talk);
  await openField();
  await page.type(" still");
  await page.eval(
    `(() => { const f = document.querySelector('${FIELD}');
      f.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
      f.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })); })()`,
  );
  assert.deepEqual(await sent(0), []);
  assert.equal(await page.eval(OPEN), true);
  const from = talk.views.length;
  note(talk, { note: "Theirs" }, BOB);
  await more(page, talk, from, "document.querySelector('.pd-note-line') !== null");
  await page.eval(
    `void document.querySelector('${FIELD}').dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))`,
  );
  await choose("Use theirs");
  await page.until(CLOSED);
  await openField();
  await page.selectAll();
  await page.type("Next");
  await clickOutside();
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "Next")]);
  assert.deepEqual(await problems(page), []);
});

/** Takes the head off the page, as a change of thread does. */
const unmount = () => page.eval("showParts(undefined)");

test("the head going saves what is typed in its field", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.type("Before it goes");
  await unmount();
  assert.deepEqual(await sent(1), [message(talk, "Before it goes")]);
  assert.deepEqual(await problems(page), []);
});

for (const [what, act] of [
  [
    "a composition",
    async () => {
      await page.eval(
        `void document.querySelector('${FIELD}').dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))`,
      );
    },
  ],
  [
    "another note come since",
    async (talk: Talk) => {
      const from = talk.views.length;
      note(talk, { note: "Theirs" }, BOB);
      await more(page, talk, from, "document.querySelector('.pd-note-line') !== null");
    },
  ],
  [
    "a text too long",
    async () => {
      await page.type("x".repeat(500));
      await page.until("document.querySelector('.pd-note-line[data-failed]') !== null");
    },
  ],
] as const)
  test(`the head going with ${what} sends nothing`, async () => {
    const talk = new Talk();
    note(talk, { note: "Mine" });
    await shown(talk);
    await openField();
    await page.type(" changed");
    await act(talk);
    await unmount();
    await page.until("document.querySelector('.pd-thread-head') === null");
    assert.deepEqual(await sent(0), []);
    assert.deepEqual(await problems(page), []);
  });

test("the head going with a failure not touched since sends nothing", async () => {
  const talk = new Talk();
  await shown(talk);
  await page.set({ send: { is: "refused", why: "not-member" } });
  await openField();
  await page.type("Kept");
  await page.press("Enter", ["meta"]);
  await page.until("document.querySelector('.pd-note-line[data-failed]') !== null");
  await page.until(OPEN);
  await unmount();
  await page.until("document.querySelector('.pd-thread-head') === null");
  await sent(1);
  assert.deepEqual(await problems(page), []);
});

test("a note's text is the owner's: hidden code points are written as numbers above the field, markup stays text", async () => {
  const talk = new Talk();
  note(talk, { note: "<b>bold</b> \u202E reversed" });
  await shown(talk);
  await openField();
  assert.equal(await fieldValue(), "<b>bold</b> \u202E reversed");
  assert.deepEqual(await noteTexts(), ["<b>bold</b> [U+202E] reversed"]);
  assert.equal(await count(page, ".pd-note-text b"), 0);
  assert.equal(await page.style(".pd-note-text", "white-space"), "pre-wrap");
  assert.ok((await rect(page, ".pd-note-text")).bottom <= (await rect(page, FIELD)).top);
  assert.equal(
    await page.eval(
      `document.querySelector(${literal(".pd-note-text")}).closest('[contenteditable]')`,
    ),
    null,
  );
  assert.deepEqual(await problems(page), []);
});

// MARK: formatting

test("the field has the composer's formatting row under it, inside the popover, and nothing else of the composer", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('.pd-note-popover button')].map((b) => b.ariaLabel).filter(Boolean)",
    ),
    ROW.map((t) => t.label),
  );
  const [popover, field] = [await rect(page, ".pd-note-popover"), await rect(page, FIELD)];
  for (const { label } of ROW) {
    const at = await rect(page, tool(label));
    assert.ok(at.top >= field.bottom, `${label} is under the field`);
    assert.ok(at.left >= popover.left && at.right <= popover.right, `${label} is inside`);
    assert.ok(at.bottom <= popover.bottom, `${label} is above the popover's foot`);
    assert.equal(await page.style(tool(label), "cursor"), "pointer", label);
  }
  assert.equal(
    await page.eval(`document.querySelector('${FIELD}').dataset.placeholder`),
    "Why this thread exists, where you left off",
  );
  assert.equal(
    await page.eval(`document.querySelector('${FIELD}').getAttribute('aria-label')`),
    "Note text",
  );
  assert.equal(
    await page.eval(
      "((el) => el.scrollWidth <= el.clientWidth)(document.querySelector('.pd-note-popover'))",
    ),
    true,
  );
  assert.deepEqual(await problems(page), []);
});

test("the formatting row's drawings are lines, as the composer's: no shape of one is filled", async () => {
  await shown(new Talk());
  await openField();
  const fills = await page.eval<string[]>(
    "[...document.querySelectorAll('.pd-note-popover svg :is(path, circle, rect)')].map((shape) => getComputedStyle(shape).fill)",
  );
  assert.ok(fills.length > 0, "the row has drawings");
  assert.deepEqual([...new Set(fills)], ["none"]);
});

test("in a window too narrow for the row it wraps inside the popover", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.eval("void (document.querySelector('.pd-note-popover').style.width = '240px')");
  const popover = await rect(page, ".pd-note-popover");
  for (const { label } of ROW) {
    const at = await rect(page, tool(label));
    assert.ok(at.left >= popover.left && at.right <= popover.right, `${label} is inside`);
  }
  assert.ok(
    (await rect(page, tool("Code block"))).top > (await rect(page, tool("Bold (⌘B)"))).top,
    "on a second line",
  );
  assert.deepEqual(await problems(page), []);
});

test("Cmd+B formats what is typed and the note is saved as Markdown; Return is a new line", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.type("call ");
  await page.press("b", ["meta"]);
  await page.until(
    `document.querySelector('${tool("Bold (⌘B)")}').getAttribute('aria-pressed') === 'true'`,
  );
  await page.type("Anna");
  await page.until(`document.querySelector('${FIELD} strong')?.textContent === 'Anna'`);
  await clickOutside();
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "call **Anna**")]);
  assert.deepEqual(await problems(page), []);
});

test("Cmd+I and a press on a tool format the note too, and the press saves nothing", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.press("i", ["meta"]);
  await page.type("later");
  await page.click(tool("Bulleted list"));
  await page.until(`document.querySelector('${FIELD} li em')?.textContent === 'later'`);
  assert.equal(await page.eval(FOCUSED), true, "the caret stays in the field");
  assert.deepEqual(await sent(0), []);
  assert.equal(await page.eval(OPEN), true);
  await clickOutside();
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "- *later*")]);
  assert.deepEqual(await problems(page), []);
});

test("the paragraph menu opens in the popover and a style picked from it saves nothing", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.type("Plan");
  await page.click(tool("Paragraph style"));
  await page.until("document.querySelector('.pd-paragraph-menu').matches(':popover-open')");
  assert.equal(await page.eval(OPEN), true);
  const heading = PARAGRAPH_STYLES.findIndex((style) => style.id === "h2") + 1;
  await page.click(`.pd-paragraph-menu button:nth-child(${heading})`);
  await page.until(`document.querySelector('${FIELD} h2')?.textContent === 'Plan'`);
  assert.deepEqual(await sent(0), []);
  assert.equal(await page.eval(OPEN), true);
  assert.deepEqual(await problems(page), []);
});

/** Opens the Link tool's popover and waits for its address field to have the keyboard. */
async function openLink(): Promise<void> {
  await page.click(tool("Link"));
  await page.until("document.activeElement?.matches('.pd-link-pop .pd-link-address') === true");
}

test("a link is added through its popover, whose keyboard and presses are inside the note's", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.type("the PR");
  await page.selectAll();
  await frames(page);
  await openLink();
  assert.deepEqual(await sent(0), []);
  assert.equal(await page.eval(OPEN), true);
  await page.type("https://example.com/pull/3");
  await page.until(
    "document.querySelector('.pd-link-pop button[type=submit]')?.disabled === false",
  );
  await page.click(".pd-link-pop button[type=submit]");
  await page.until(`document.querySelector('${FIELD} a')?.textContent === 'the PR'`);
  assert.deepEqual(await sent(0), []);
  assert.equal(await page.eval(OPEN), true);
  await clickOutside();
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "[the PR](https://example.com/pull/3)")]);
  assert.deepEqual(await problems(page), []);
});

const MENU_UP = "document.querySelector('.pd-paragraph-menu')?.matches(':popover-open') === true";
const LINK_UP = "document.querySelector('.pd-link-pop')?.matches(':popover-open') === true";

for (const [what, up, open] of [
  [
    "the paragraph menu open",
    MENU_UP,
    async () => {
      await page.click(tool("Paragraph style"));
    },
  ],
  ["the keyboard in the link's address", LINK_UP, openLink],
  [
    "the link popover open and the keyboard in the field",
    LINK_UP,
    async () => {
      await openLink();
      await page.eval(`void document.querySelector('${FIELD}').focus()`);
    },
  ],
  [
    "the paragraph menu open and the keyboard on nothing",
    MENU_UP,
    async () => {
      await page.click(tool("Paragraph style"));
      await page.until(MENU_UP);
      await page.eval("void document.activeElement.blur()");
    },
  ],
] as const)
  test(`Escape with ${what} closes that alone: the note stays open as typed and the panel stays; the next Escape discards`, async () => {
    const talk = new Talk();
    await shown(talk);
    await openField();
    await page.type("Kept");
    await open();
    await page.until(up);
    await page.press("Escape");
    await page.until(`!(${up})`);
    await settle();
    assert.equal(await page.eval(OPEN), true);
    assert.equal(await fieldValue(), "Kept");
    assert.equal(await page.eval("globalThis.__parts.escaped"), 0);
    assert.deepEqual(await sent(0), []);
    await page.click(FIELD);
    await page.until(FOCUSED);
    await page.press("Escape");
    await page.until(CLOSED);
    assert.equal(await page.eval("globalThis.__parts.escaped"), 0);
    assert.deepEqual(await sent(0), []);
    assert.deepEqual(await problems(page), []);
  });

test("a note in Markdown opens formatted, and closing it untouched sends nothing", async () => {
  const talk = new Talk();
  note(talk, { note: "**done** today\n\n- deploy" });
  await shown(talk);
  await openField();
  assert.equal(await page.text(`${FIELD} strong`), "done");
  assert.equal(await page.text(`${FIELD} li`), "deploy");
  await clickOutside();
  await page.until(CLOSED);
  assert.deepEqual(await sent(0), []);
  assert.deepEqual(await problems(page), []);
});

for (const [what, text] of [
  ["ends in a blank after a mark", "**done** "],
  ["has carriage returns", "one\r\ntwo"],
  ["is a list number the field would write otherwise", "17. call Anna"],
] as const)
  test(`a note that ${what} is unchanged by being opened: closing it sends nothing`, async () => {
    const talk = new Talk();
    note(talk, { note: text });
    await shown(talk);
    await openField();
    await clickOutside();
    await page.until(CLOSED);
    assert.deepEqual(await sent(0), []);
    assert.deepEqual(await problems(page), []);
  });

test("text typed with no formatting is sent as typed, whatever it would read as", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.type("[PR]: https://example.com/pull/3");
  await clickOutside();
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "[PR]: https://example.com/pull/3")]);
  assert.deepEqual(await problems(page), []);
});

for (const [what, type, text] of [
  [
    "a trailing Return",
    async () => {
      await page.keys(ENTER);
    },
    "**done**",
  ],
  [
    "a trailing space",
    async () => {
      await page.type(" ");
    },
    "**done**",
  ],
  [
    "an empty line before the next",
    async () => {
      await page.keys(ENTER);
      await page.keys(ENTER);
      await page.press("b", ["meta"]);
      await page.type("next");
    },
    "**done**\nnext",
  ],
] as const)
  test(`a bold note with ${what} is sent as a text that reopens formatted`, async () => {
    const talk = new Talk();
    await shown(talk);
    await openField();
    await page.press("b", ["meta"]);
    await page.type("done");
    await type();
    await clickOutside();
    await page.until(CLOSED);
    assert.deepEqual(await sent(1), [message(talk, text)]);
    assert.deepEqual(await problems(page), []);
  });

test("the text waited for is the one sent: placed by the relay before the outbox listed it, a later refusal of its name is not the field's", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.press("b", ["meta"]);
  await page.type("done");
  await page.keys(ENTER);
  await clickOutside();
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "**done**")]);
  const from = talk.views.length;
  note(talk, { note: "**done**" });
  await more(page, talk, from, "true");
  await settle();
  const refused = queued(talk, NAME, "**done**", "refused");
  await page.emit("link:channels", channels([refused], [refused]));
  await acknowledgedOnce();
  assert.equal(await page.eval(CLOSED), true);
  assert.equal(await count(page, FAILED), 0);
  assert.deepEqual(await problems(page), []);
});

test("a composition that is the only edit is saved by the press outside that waited for its end", async () => {
  const talk = new Talk();
  await shown(talk);
  await openField();
  await page.cdp("Input.imeSetComposition", { text: "東京", selectionStart: 2, selectionEnd: 2 });
  await page.until(`document.querySelector('${tool("Quote")}').disabled === true`);
  await page.eval(
    "void document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))",
  );
  assert.deepEqual(await sent(0), []);
  assert.equal(await page.eval(OPEN), true);
  await page.cdp("Input.insertText", { text: "東京" });
  await page.until(CLOSED);
  assert.deepEqual(await sent(1), [message(talk, "東京")]);
  assert.deepEqual(await problems(page), []);
});

test("a render while the field is open leaves the caret where it was", async () => {
  const talk = new Talk();
  note(talk, { note: "Mine" });
  await shown(talk);
  await openField();
  await page.type("!");
  await caret(2);
  const from = talk.views.length;
  note(talk, { note: "Theirs" }, BOB);
  await more(page, talk, from, "document.querySelector('.pd-note-line') !== null");
  await page.type("X");
  assert.equal(await fieldValue(), "MiXne!");
  assert.deepEqual(await problems(page), []);
});

test("a failed note hidden with its link popover up takes the popover with it", async () => {
  const talk = new Talk();
  await failedUp(talk);
  await openLink();
  await page.eval(`void window.dispatchEvent(new FocusEvent('blur'))`);
  await page.until(CLOSED);
  await page.until("document.querySelector('.pd-link-pop') === null");
  await openField(FAILED);
  assert.equal(await page.eval(`(${LINK_UP})`), false);
  assert.equal(await fieldValue(), "Kept");
  assert.deepEqual(await problems(page), []);
});
