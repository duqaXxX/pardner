/**
 * The thread's note in the main window's side column, on the app's own shell: a field kept under Files, GitHub and a card over the window and shown again after them,
 * a send that fails while they are over the thread, and the field of a thread that is changed for another. The panels are stand-ins
 * (`window/pages/side.tsx`); the field's own rules are `note.window.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { DraftState } from "../../../desktop/host-interface.ts";
import { CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import { keyOf, type Ref } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { calls, FIXTURES, frames, openedOn, PREFS, paired, tell } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(1400, 900);
});
after(() => page.close());

const CELL = "#pd-panel [data-side]:not([inert])";
const THREAD = '#pd-panel [data-side="thread"]';
const INFO = `${THREAD} [aria-label="Note"]`;
const FIELD = `${THREAD} .pd-note-field`;
const POPOVER = `${THREAD} .pd-note-popover`;
const OPEN = `document.querySelector(${literal(POPOVER)})?.matches(':popover-open') === true`;
const CLOSED = `document.querySelector(${literal(POPOVER)})?.matches(':popover-open') === false`;
const FOCUSED = `document.activeElement?.matches(${literal(FIELD)}) === true`;
const FILES = '.pd-channel-header [aria-label="Files on the bot machine"]';

const DRAFT: DraftState = {
  text: "",
  markers: [],
  files: [],
  generation: 1,
  entries: [],
  window: false,
};

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const block = (ref: Ref) => `.pd-block[data-message="${keyOf(ref)}"]`;

/** Waits for the column to draw `side`. */
const showing = (side: string) =>
  page.until(`document.querySelector(${literal(CELL)})?.dataset.side === ${literal(side)}`);

/** Clicks the selector's entry `title` of the cell drawn. */
async function pick(title: string) {
  await page.eval(
    `void [...document.querySelectorAll(${literal(`${CELL} .pd-selector button`)})].forEach((b) => b.dataset.pick = b.textContent)`,
  );
  await page.click(`${CELL} .pd-selector [data-pick="${title}"]`);
}

async function settle(): Promise<void> {
  for (let tries = 0; tries < 3; tries++) await frames(page);
}

const sends = () => calls(page, "send");

/** The window on the talk's channel, its first thread open and the note's field with the keyboard. */
async function openField(talk: Talk) {
  await page.load("side.html", {
    ...FIXTURES,
    ...openedOn(CHANNEL_ID),
    prefs: { ...PREFS, read: { floor: 0, marks: {} } },
    send: { is: "queued", name: "ab".repeat(16) },
    acknowledgeUndelivered: undefined,
    draft: DRAFT,
    setDraft: { kept: true, generation: 1 },
    settled: undefined,
  });
  await page.until("document.querySelector('#root > *') !== null");
  await paired(page);
  await tell(page, { is: "loaded" }, delivered(talk), { is: "unreached" });
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await page.eval("document.fonts.ready.then(() => true)");
  await page.click(`${block(talk.prompt)} .pd-summary`);
  await showing("thread");
  await page.until(has(INFO));
  await frames(page);
  await page.click(INFO);
  await page.until(OPEN);
  await page.until(FOCUSED);
}

const fieldValue = () => page.eval<string>(`document.querySelector(${literal(FIELD)}).textContent`);

test("a field that could not be saved is hidden under Files with its text, and shown again with the thread, without the keyboard", async () => {
  const talk = new Talk();
  await openField(talk);
  await page.type("x".repeat(501));
  await page.until(has(`${THREAD} .pd-note-line[data-failed]`));
  await pick("Files");
  await showing("files");
  await page.until(CLOSED);
  await settle();
  assert.equal(await page.eval(CLOSED), true, "never shown while the thread is inert");
  await pick("Thread");
  await showing("thread");
  await page.until(OPEN);
  assert.equal(await fieldValue(), "x".repeat(501));
  await settle();
  assert.equal(await page.eval(FOCUSED), false);
  assert.deepEqual(await sends(), []);
});

test("a field that could not be saved is hidden under a card over the window, and shown again when the card goes, without the keyboard", async () => {
  const talk = new Talk();
  await openField(talk);
  await page.type("x".repeat(501));
  await page.until(has(`${THREAD} .pd-note-line[data-failed]`));
  await page.eval("void dispatchEvent(new CustomEvent('stand-card', { detail: true }))");
  await page.until(has(".pd-window[inert]"));
  await page.until(CLOSED);
  await settle();
  assert.equal(await page.eval(CLOSED), true, "never shown while the window is inert");
  await page.eval("void dispatchEvent(new CustomEvent('stand-card', { detail: false }))");
  await page.until(OPEN);
  assert.equal(await fieldValue(), "x".repeat(501));
  await settle();
  assert.equal(await page.eval(FOCUSED), false);
  assert.deepEqual(await sends(), []);
});

test("a field hidden by a panel opened with no press keeps what was typed and sends nothing", async () => {
  const talk = new Talk();
  await openField(talk);
  await page.type("Half a no");
  await page.eval(`void document.querySelector(${literal(FILES)}).click()`);
  await showing("files");
  await page.until(CLOSED);
  await settle();
  assert.deepEqual(await sends(), []);
  await pick("Thread");
  await showing("thread");
  await page.until(OPEN);
  assert.equal(await fieldValue(), "Half a no");
  assert.deepEqual(await sends(), []);
});

test("a send that fails while Files is over the thread waits behind a marked ⓘ, and comes back with the thread, without the keyboard", async () => {
  const talk = new Talk();
  await openField(talk);
  await page.type("Kept");
  // The answer is taken when the call is made and given at the release, with Files over the thread by then.
  await page.set({ send: { is: "refused", why: "not-member" } });
  await page.hold("send");
  await page.press("Enter", ["meta"]);
  await page.until(CLOSED);
  await pick("Files");
  await showing("files");
  await page.release("send");
  await page.until(has(`${THREAD} [aria-label="Note, not saved"]`));
  await settle();
  assert.equal(await page.eval(CLOSED), true, "not shown over Files");
  await pick("Thread");
  await showing("thread");
  await page.until(OPEN);
  assert.equal(
    await page.text(`${THREAD} .pd-note-line`),
    "Not saved.",
    "back with the thread, saying why",
  );
  assert.equal(await fieldValue(), "Kept");
  await settle();
  assert.equal(await page.eval(FOCUSED), false);
  assert.equal((await sends()).length, 1);
});

test("another thread shown in this one's place saves the field to the thread it was typed in", async () => {
  const talk = new Talk();
  const other = talk.prompted("again");
  talk.put(5, 3, { markdown: "Done." }, { re: other, thread: other });
  await openField(talk);
  await page.type("For the first");
  // As a notification's click does: no press and no move of the keyboard saves it first.
  await page.set({
    windowContent: { kind: "main", channel: CHANNEL_ID, thread: keyOf(other) },
  });
  await page.emit("window:content-changed", undefined);
  await waitFor("the send", async () => (await sends()).length > 0);
  await settle();
  const first = keyOf(talk.prompt);
  assert.deepEqual(await sends(), [
    {
      message: {
        is: "note",
        channel: CHANNEL_ID,
        thread: { device: first.slice(0, 64), name: first.slice(64) },
        text: "For the first",
      },
    },
  ]);
  assert.equal(await page.eval(OPEN), false, "the other thread's note is closed");
});
