/**
 * The thread's note in the head, in a real window (thread fields design 7): added from the `…` menu, saved through `channels:send` and the app's
 * outbox, shown under the `ⓘ`, edited and removed; a refused send, a note that arrives while the field is open, and a newest note that does not
 * read here. The link's side is played by the fake host's answers and its `link:channels`. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { ChannelsState, OutboxItem } from "../../../desktop/host-interface.ts";
import { refOfKey } from "../../../desktop/pages/shared/reading/ids.ts";
import { CHANNEL_ID, Talk } from "../conversation/data.ts";
import { hexOf } from "../reading/fixtures.ts";
import { count } from "../rows/page.ts";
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
const FIELD = ".pd-note-field";
const SHOWN = "document.querySelector('.pd-note > .pd-note-text') !== null";
/** Return in the field: a new line. */
const ENTER = [
  { type: "keyDown" as const, keyCode: "Enter" },
  { type: "char" as const, keyCode: "\r" },
  { type: "keyUp" as const, keyCode: "Enter" },
];
const SAVE = '.pd-note-actions button[type="submit"]';
const OPEN = "document.querySelector('.pd-note-popover')?.matches(':popover-open') === true";
const CLOSED = "document.querySelector('.pd-note-popover')?.matches(':popover-open') !== true";

/** A note field message of `from`'s in the thread; `content` undefined is one this device cannot open. */
const note = (talk: Talk, content: object | undefined, from = ALICE) =>
  talk.put(11, from, content, {
    inThread: true,
    re: [from, 0xf0],
    field: { slot: "note", senderKind: "app" },
  });

/** A note of this device's outbox in the talk's thread. */
const queued = (talk: Talk, name: string, text: string, state: OutboxItem["state"] = "waiting") =>
  ({
    name,
    kind: 11,
    thread: refOfKey(keyOf(talk.prompt)),
    re: { device: hexOf(ALICE, 32), name: hexOf(0xf0, 16) },
    content: JSON.stringify({ note: text }),
    state,
    files: [],
  }) as OutboxItem;

/** `link:channels` with the channel's outbox and refused items. */
const channels = (outbox: OutboxItem[], undelivered: OutboxItem[] = []): ChannelsState => ({
  outboxes: outbox.length > 0 ? { [CHANNEL_ID]: outbox } : {},
  faulted: [],
  undelivered: undelivered.length > 0 ? { [CHANNEL_ID]: undelivered } : {},
});

const NAME = hexOf(0x51, 16);

/** The page on `talk`, its sends answered as queued under `NAME`. */
async function shown(talk: Talk, list = devices()): Promise<void> {
  await show(page, talk, { list });
  await page.set({ send: { is: "queued", name: NAME }, acknowledgeUndelivered: undefined });
}

/** Opens the `…` menu and picks `id`, after checking its labels. */
async function pick(labels: string[], id: string | null): Promise<void> {
  const before = await page.eval<number>("globalThis.__menus.length");
  await page.click(ACTIONS);
  await page.until(`globalThis.__menus.length === ${before + 1}`);
  const items = await page.eval<{ label: string }[]>(`globalThis.__menus[${before}].items`);
  assert.deepEqual(
    items.map((item) => item.label),
    labels,
  );
  await page.eval(`globalThis.__menus[${before}].answer(${literal(id)})`);
}

const sends = async () =>
  (await page.calls())
    .filter((call) => call.method === "send")
    .map((call) => (call.argument as { message: unknown }).message);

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

const fieldValue = () => page.eval<string>(`document.querySelector('${FIELD}').value`);
const noteText = () => page.eval<string>("document.querySelector('.pd-note-text')?.textContent");
const lines = () =>
  page.eval<string[]>(
    "[...document.querySelectorAll('.pd-note-line')].map((el) => el.textContent)",
  );

test("a note is added from the menu, sent as the thread's note, shown from the outbox until placed, then under the ⓘ", async () => {
  const talk = new Talk();
  await shown(talk);
  assert.equal(await count(page, INFO), 0, "no note, no ⓘ");
  await pick(["Add note", "Delete Thread…"], "note");
  await page.until(OPEN);
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  assert.equal(await fieldValue(), "");
  assert.equal(
    await page.eval(`document.querySelector('${SAVE}').disabled`),
    true,
    "nothing to save",
  );
  await page.type("Why it exists");
  await page.keys(ENTER);
  await page.type("and where I left off");
  assert.equal(await page.eval(`document.querySelector('${SAVE}').disabled`), false);
  assert.equal(await page.style(SAVE, "cursor"), "pointer");
  await page.click(SAVE);
  await page.until(`document.querySelector('${SAVE}')?.textContent === 'Saving…'`);
  assert.deepEqual(await sends(), [
    {
      is: "note",
      channel: CHANNEL_ID,
      thread: refOfKey(keyOf(talk.prompt)),
      text: "Why it exists\nand where I left off",
    },
  ]);
  assert.equal(await page.eval(`document.querySelector('${FIELD}').readOnly`), true);
  assert.equal(await page.style(SAVE, "cursor"), "default", "a disabled button keeps the arrow");
  // The outbox lists it, then the relay places it: the popover closes and the ⓘ shows it.
  await page.emit(
    "link:channels",
    channels([queued(talk, NAME, "Why it exists\nand where I left off")]),
  );
  // The ⓘ tells the page has read the outbox.
  await page.until(`document.querySelector('${INFO}') !== null`);
  assert.deepEqual(await lines(), [], "its own note on its way is not another one");
  assert.equal(await page.eval(OPEN), true, "on its way: the popover stays");
  await page.emit("link:channels", channels([]));
  await page.until(CLOSED);
  assert.equal(
    await count(page, INFO),
    0,
    "the outbox dropped it and the reading has not told it yet",
  );
  const from = talk.views.length;
  note(talk, { note: "Why it exists\nand where I left off" });
  await more(page, talk, from, `document.querySelector('${INFO}') !== null`);
  assert.equal(await page.style(INFO, "cursor"), "pointer");
  await page.click(INFO);
  await page.until(SHOWN);
  assert.equal(await noteText(), "Why it exists\nand where I left off");
  assert.equal(await page.style(".pd-note-text", "white-space"), "pre-wrap");
  const [info, actions, popover] = await Promise.all(
    [INFO, ACTIONS, ".pd-note-popover"].map((selector) =>
      page.eval<{ left: number; right: number; top: number; bottom: number }>(
        `(() => { const r = document.querySelector(${literal(selector)}).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`,
      ),
    ),
  );
  assert.ok(info && actions && popover);
  assert.ok(info.right <= actions.left, "the ⓘ stands left of the …");
  assert.ok(popover.top >= actions.bottom, "the popover stands under the …");
  // The ⓘ closes it again.
  await page.click(INFO);
  await page.until(CLOSED);
  assert.deepEqual(await problems(page), []);
});

test("Edit opens the note in the field, an empty Save removes it, and the menu says Edit note while there is one", async () => {
  const talk = new Talk();
  note(talk, { note: "Old note" });
  await shown(talk);
  await page.until(`document.querySelector('${INFO}') !== null`);
  await pick(["Edit note", "Delete Thread…"], null);
  await page.click(INFO);
  await page.until(SHOWN);
  await page.click(".pd-note-actions button");
  await page.until(`document.querySelector('${FIELD}') !== null`);
  assert.equal(await fieldValue(), "Old note");
  assert.equal(await page.eval(`document.querySelector('${SAVE}').disabled`), true, "unchanged");
  await page.selectAll();
  await page.press("Backspace");
  assert.equal(await fieldValue(), "");
  await page.click(SAVE);
  await page.until(`document.querySelector('${SAVE}')?.textContent === 'Saving…'`);
  const [removal] = await sends();
  assert.deepEqual(removal, {
    is: "note",
    channel: CHANNEL_ID,
    thread: refOfKey(keyOf(talk.prompt)),
    text: "",
  });
  // Read back before the page heard it listed: the thread's note is the empty one.
  const from = talk.views.length;
  note(talk, { note: "" });
  await more(page, talk, from, CLOSED);
  assert.equal(await count(page, INFO), 0, "no note, no ⓘ");
  await pick(["Add note", "Delete Thread…"], null);
  assert.deepEqual(await problems(page), []);
});

test("a removal on its way is not told as one made by another; refused after another note came, the field shows that note", async () => {
  const talk = new Talk();
  note(talk, { note: "Old note" });
  await shown(talk);
  await pick(["Edit note", "Delete Thread…"], "note");
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  await page.selectAll();
  await page.press("Backspace");
  await page.click(SAVE);
  await page.until(`document.querySelector('${SAVE}')?.textContent === 'Saving…'`);
  await page.emit("link:channels", channels([queued(talk, NAME, "")]));
  // The ⓘ going tells the page has read the outbox.
  await page.until(`document.querySelector('${INFO}') === null`);
  assert.deepEqual(await lines(), [], "its own removal on its way is not another's");
  assert.equal(await page.eval(OPEN), true);
  const from = talk.views.length;
  note(talk, { note: "Theirs" }, BOB);
  await more(page, talk, from, "true");
  await frames(page);
  assert.deepEqual(await lines(), [], "nothing about another note until the Save ends");
  const refused = queued(talk, NAME, "", "refused");
  await page.emit("link:channels", channels([refused], [refused]));
  await page.until("document.querySelectorAll('.pd-note-line').length === 2");
  assert.deepEqual(await lines(), ["Another note was saved while you were editing:", "Not saved."]);
  assert.equal(await noteText(), "Theirs");
  assert.equal(await fieldValue(), "");
  await acknowledgedOnce();
  assert.deepEqual(await problems(page), []);
});

test("a send the link refuses says Not saved. with the text still in the field", async () => {
  const talk = new Talk();
  await shown(talk);
  await page.set({ send: { is: "refused", why: "not-member" } });
  await pick(["Add note", "Delete Thread…"], "note");
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  await page.type("Kept");
  await page.click(SAVE);
  await page.until(`document.querySelector('.pd-note-line[data-failed]') !== null`);
  assert.deepEqual(await lines(), ["Not saved."]);
  assert.equal(await fieldValue(), "Kept");
  assert.equal(await page.eval(`document.querySelector('${SAVE}').disabled`), false);
  // The field has the keyboard back, and typing again clears the failure.
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  await page.type("!");
  await page.until("document.querySelector('.pd-note-line') === null");
  assert.deepEqual(await problems(page), []);
});

test("a note the relay refuses says Not saved. in the open field, and its refused item is acknowledged", async () => {
  const talk = new Talk();
  await shown(talk);
  await pick(["Add note", "Delete Thread…"], "note");
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  await page.type("Refused");
  await page.click(SAVE);
  await page.until(`document.querySelector('${SAVE}')?.textContent === 'Saving…'`);
  await page.emit("link:channels", channels([queued(talk, NAME, "Refused")]));
  const refused = queued(talk, NAME, "Refused", "refused");
  await page.emit("link:channels", channels([refused], [refused]));
  await page.until(`document.querySelector('.pd-note-line[data-failed]') !== null`);
  assert.deepEqual(await lines(), ["Not saved."]);
  assert.equal(await fieldValue(), "Refused");
  await acknowledgedOnce();
  assert.equal(await count(page, INFO), 0, "a refused note is no note");
  assert.deepEqual(await problems(page), []);
});

test("a note saved and closed before the relay placed it is shown from the outbox; refused later, it goes quietly", async () => {
  const talk = new Talk();
  note(talk, { note: "Placed" });
  await shown(talk);
  await pick(["Edit note", "Delete Thread…"], "note");
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  await page.selectAll();
  await page.type("Offline");
  await page.click(SAVE);
  await page.until(`document.querySelector('${SAVE}')?.textContent === 'Saving…'`);
  // Escape closes the popover, and the thread's panel stays.
  await page.press("Escape");
  await page.until(CLOSED);
  assert.equal(await page.eval("globalThis.__parts.escaped"), 0);
  await page.emit("link:channels", channels([queued(talk, NAME, "Offline")]));
  await page.click(INFO);
  await page.until(SHOWN);
  assert.equal(await noteText(), "Offline", "the outbox's note");
  await page.click(INFO);
  await page.until(CLOSED);
  const refused = queued(talk, NAME, "Offline", "refused");
  await page.emit("link:channels", channels([refused], [refused]));
  await acknowledgedOnce();
  await page.click(INFO);
  await page.until(SHOWN);
  assert.equal(await noteText(), "Placed", "the thread's own note again");
  assert.deepEqual(await problems(page), []);
});

test("another note that arrives while the field is open is shown before Save replaces it", async () => {
  const talk = new Talk();
  note(talk, { note: "Mine" });
  await shown(talk);
  await pick(["Edit note", "Delete Thread…"], "note");
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  await page.type(" and more");
  assert.deepEqual(await lines(), []);
  let from = talk.views.length;
  note(talk, { note: "Theirs\nsecond line" }, BOB);
  await more(page, talk, from, "document.querySelector('.pd-note-line') !== null");
  assert.deepEqual(await lines(), ["Another note was saved while you were editing:"]);
  assert.equal(await noteText(), "Theirs\nsecond line");
  assert.equal(await fieldValue(), "Mine and more", "the field keeps what was typed");
  // A removal is said as one.
  from = talk.views.length;
  note(talk, { note: "" }, BOB);
  await more(
    page,
    talk,
    from,
    "document.querySelector('.pd-note-line')?.textContent === 'The note was removed while you were editing.'",
  );
  await page.click(SAVE);
  await page.until(`document.querySelector('${SAVE}')?.textContent === 'Saving…'`);
  assert.equal(((await sends())[0] as { text: string }).text, "Mine and more");
  assert.deepEqual(await problems(page), []);
});

test("a newest note that does not read here offers neither the ⓘ nor a note, and locks an open field", async () => {
  const talk = new Talk();
  note(talk, { note: "Readable" });
  await shown(talk);
  await pick(["Edit note", "Delete Thread…"], "note");
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  await page.type(" changed");
  const from = talk.views.length;
  note(talk, undefined, BOB);
  await more(page, talk, from, `document.querySelector('${INFO}') === null`);
  assert.deepEqual(await lines(), ["A newer note cannot be read on this device."]);
  assert.equal(await page.eval(`document.querySelector('${SAVE}').disabled`), true);
  await page.click(".pd-note-actions button");
  await page.until(CLOSED);
  await pick(["Delete Thread…"], null);
  assert.deepEqual(await sends(), []);
  // With no deletion to offer either, the thread has no menu.
  const list = devices();
  await shown(talk, { ...list, rows: list.rows.filter((r) => r.kind === "bot") });
  assert.equal(await count(page, ".pd-thread-head"), 1);
  assert.equal(await count(page, ACTIONS), 0);
  assert.equal(await count(page, INFO), 0);
  assert.deepEqual(await problems(page), []);
});

/** A real click on the page away from the head and its popover, then the frames its toggle would take. */
async function clickOutside(): Promise<void> {
  assert.equal(
    await page.eval("document.elementFromPoint(600, 600)?.closest('.pd-note-popover') == null"),
    true,
  );
  await page.mouse("down", 600, 600);
  await page.mouse("up", 600, 600);
  for (let tries = 0; tries < 3; tries++) await frames(page);
}

test("what is typed in the field survives a click outside, on the ⓘ and on the …, and Cancel discards it", async () => {
  const talk = new Talk();
  note(talk, { note: "Old note" });
  await shown(talk);
  await page.until(`document.querySelector('${INFO}') !== null`);
  await page.click(INFO);
  await page.until(SHOWN);
  await page.click(".pd-note-actions button");
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  assert.equal(await page.eval(OPEN), true, "Edit keeps the popover open");
  await page.type(" and more");
  await clickOutside();
  assert.equal(await page.eval(OPEN), true, "a click outside");
  assert.equal(await fieldValue(), "Old note and more");
  await page.click(INFO);
  for (let tries = 0; tries < 3; tries++) await frames(page);
  assert.equal(await page.eval(OPEN), true, "a click on the ⓘ");
  assert.equal(await fieldValue(), "Old note and more");
  await pick(["Edit note", "Delete Thread…"], "note");
  for (let tries = 0; tries < 3; tries++) await frames(page);
  assert.equal(await page.eval(OPEN), true, "a click on the …");
  assert.equal(await fieldValue(), "Old note and more", "Edit note keeps what was typed");
  await page.click(".pd-note-actions button");
  await page.until(CLOSED);
  await pick(["Edit note", "Delete Thread…"], "note");
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  assert.equal(await fieldValue(), "Old note");
  assert.deepEqual(await problems(page), []);
});

test("a save on its way keeps the field through a click outside, even with the text it opened with", async () => {
  const talk = new Talk();
  note(talk, { note: "Mine" });
  await shown(talk);
  await pick(["Edit note", "Delete Thread…"], "note");
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  // Another note makes the unchanged text one to save.
  const from = talk.views.length;
  note(talk, { note: "Theirs" }, BOB);
  await more(page, talk, from, "document.querySelector('.pd-note-line') !== null");
  await page.click(SAVE);
  await page.until(`document.querySelector('${SAVE}')?.textContent === 'Saving…'`);
  await clickOutside();
  assert.equal(await page.eval(OPEN), true);
  assert.equal(await fieldValue(), "Mine");
  assert.deepEqual(await problems(page), []);
});

test("an unchanged field, one typed back to what it opened with, and the shown note close on a click outside", async () => {
  const talk = new Talk();
  note(talk, { note: "Old note" });
  await shown(talk);
  await page.until(`document.querySelector('${INFO}') !== null`);
  await page.click(INFO);
  await page.until(SHOWN);
  await clickOutside();
  assert.equal(await page.eval(CLOSED), true, "the shown note");
  await pick(["Edit note", "Delete Thread…"], "note");
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  await clickOutside();
  assert.equal(await page.eval(CLOSED), true, "an unchanged field");
  await pick(["Edit note", "Delete Thread…"], "note");
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  await page.type("!");
  await clickOutside();
  assert.equal(await page.eval(OPEN), true, "changed");
  await page.click(FIELD);
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  await page.eval(
    `(() => { const f = document.querySelector('${FIELD}'); f.setSelectionRange(f.value.length, f.value.length); })()`,
  );
  await page.press("Backspace");
  assert.equal(await fieldValue(), "Old note");
  await clickOutside();
  assert.equal(await page.eval(CLOSED), true, "typed back");
  // The ⓘ still closes an unchanged field by itself.
  await page.click(INFO);
  await page.until(SHOWN);
  await page.click(".pd-note-actions button");
  await page.until(`document.querySelector('${FIELD}') !== null`);
  await page.click(INFO);
  await page.until(CLOSED);
  assert.deepEqual(await problems(page), []);
});

test("a note holds 500 characters, counted as code points: one more turns Save off and says why", async () => {
  const talk = new Talk();
  await shown(talk);
  await pick(["Add note", "Delete Thread…"], "note");
  await page.until(`document.activeElement?.matches('${FIELD}') === true`);
  await page.type("😀".repeat(500));
  assert.deepEqual(await lines(), []);
  assert.equal(await page.eval(`document.querySelector('${SAVE}').disabled`), false);
  await page.type("x");
  await page.until("document.querySelector('.pd-note-line[data-failed]') !== null");
  assert.deepEqual(await lines(), ["A note holds at most 500 characters."]);
  assert.equal(await page.eval(`document.querySelector('${SAVE}').disabled`), true);
  await page.press("Backspace");
  await page.until("document.querySelector('.pd-note-line') === null");
  await page.click(SAVE);
  await page.until(`document.querySelector('${SAVE}')?.textContent === 'Saving…'`);
  assert.equal([...((await sends())[0] as { text: string }).text].length, 500);
  assert.deepEqual(await problems(page), []);
});

test("a note's text is the owner's: markup stays text, hidden code points are written as numbers", async () => {
  const talk = new Talk();
  note(talk, { note: "<b>bold</b> \u202E reversed" });
  await shown(talk);
  await page.click(INFO);
  await page.until(SHOWN);
  assert.equal(await noteText(), "<b>bold</b> [U+202E] reversed");
  assert.equal(await count(page, ".pd-note-text b"), 0);
  assert.deepEqual(await problems(page), []);
});
