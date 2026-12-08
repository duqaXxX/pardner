/**
 * The two alerts of a deletion in a real window (`DeletionAlerts`): the question with Cancel and Delete, which no Return answers with a
 * deletion, and the one that says it was not taken, with one OK. One of the two shows at a time.
 */
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { enter, focusOn, problems, tabTo } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());
beforeEach(async () => {
  await page.load("deletion.html", {});
  await page.until("document.documentElement.dataset.ready === 'true'");
});

/** The dialogs on the page, as their title, text and buttons. */
const shown = () =>
  page.eval<{ title: string; text: string; buttons: string[]; modal: boolean }[]>(
    `[...document.querySelectorAll("dialog")].map((d) => ({
      title: d.querySelector("h2")?.textContent,
      text: d.querySelector(".pd-dialog-body")?.textContent,
      buttons: [...d.querySelectorAll("button")].map((b) => b.textContent),
      modal: d.matches(":modal"),
    }))`,
  );
const titled = (title: string) =>
  page.until(`document.querySelector("dialog:modal h2")?.textContent === ${literal(title)}`);
const gone = () => page.until("document.querySelector('dialog') === null");
const asked = () => page.eval<string[]>("asked()");
const holdsFocus = (words: string) =>
  page.until(
    `document.activeElement.closest("dialog") !== null && document.activeElement.textContent === ${literal(words)}`,
  );

const CANCEL = "dialog button:not(.pd-button-prominent)";
const CONFIRM = "dialog .pd-button-prominent";

async function open() {
  await page.click("#opener");
  await titled("Delete this message?");
  await holdsFocus("Cancel");
}

/** Opens the question, answers `Delete` with a refusal and waits for the second alert. */
async function refused(sent: object = { is: "refused", why: "not-ready" }) {
  await page.eval(`answerWith(${literal(sent)})`);
  await open();
  await page.click(CONFIRM);
  await page.until(
    "document.querySelector('dialog:modal h2')?.textContent !== 'Delete this message?'",
  );
  await page.until("document.querySelector('dialog:modal') !== null");
}

test("the question is an alert with Cancel and Delete, drawn for a deletion, with the focus on Cancel", async () => {
  await open();
  assert.deepEqual(await shown(), [
    {
      title: "Delete this message?",
      text: "It is removed from all your devices and from the relay. This cannot be undone.",
      buttons: ["Cancel", "Delete"],
      modal: true,
    },
  ]);
  assert.equal(
    await page.eval("document.querySelector('dialog').getAttribute('role')"),
    "alertdialog",
  );
  assert.ok(await page.eval("document.querySelector('dialog.pd-dialog-destructive') !== null"));
  assert.deepEqual(await problems(page), []);
});

test("Return right after the question opens cancels it: nothing is deleted", async () => {
  await open();
  await enter(page);
  await gone();
  await focusOn(page, "opener");
  assert.deepEqual(await asked(), []);
});

test("Return after a click on the words answers nothing", async () => {
  await open();
  await page.eval(
    "document.addEventListener('keydown', (e) => { if (e.key === 'Enter') globalThis.__entered = true; })",
  );
  await page.click("dialog h2");
  await page.until("document.activeElement.tagName === 'DIALOG'");
  await enter(page);
  await page.until("globalThis.__entered === true");
  assert.equal((await shown()).length, 1);
  assert.deepEqual(await asked(), []);
});

test("Escape and Cancel delete nothing", async () => {
  await open();
  await page.press("Escape");
  await gone();
  await open();
  await page.click(CANCEL);
  await gone();
  assert.deepEqual(await asked(), []);
});

test("Delete sends the question's message once, and a deletion that is taken says nothing", async () => {
  await open();
  await page.click(CONFIRM);
  await gone();
  await page.until("asked().length === 1");
  assert.deepEqual(await asked(), ["first"]);
  await focusOn(page, "opener");
  assert.deepEqual(await shown(), []);
  assert.deepEqual(await problems(page), []);
});

test("Return on a Delete reached by Tab deletes nothing; Space presses it", async () => {
  await open();
  await tabTo(page, CONFIRM);
  await page.eval(
    "document.addEventListener('keydown', (e) => { if (e.key === 'Enter') globalThis.__tabbed = true; })",
  );
  await enter(page);
  await page.until("globalThis.__tabbed === true");
  assert.equal((await shown()).length, 1);
  assert.deepEqual(await asked(), []);
  await page.press(" ");
  await gone();
  await page.until("asked().length === 1");
});

test("a question that replaces another starts on Cancel, wherever the focus was", async () => {
  await open();
  await tabTo(page, CONFIRM);
  await page.eval("askAbout('second')");
  await holdsFocus("Cancel");
  assert.equal((await shown()).length, 1);
  assert.deepEqual(await asked(), []);
});

test("a deletion that was not taken says so with one OK, which Return, Escape and a click answer", async () => {
  for (const answer of ["return", "escape", "click"]) {
    await refused();
    await titled("Could not delete");
    assert.deepEqual(await shown(), [
      {
        title: "Could not delete",
        text: "Pardner could not delete it. Try again in a moment.",
        buttons: ["OK"],
        modal: true,
      },
    ]);
    await holdsFocus("OK");
    assert.equal(await page.eval("document.querySelector('dialog.pd-dialog-destructive')"), null);
    if (answer === "return") await enter(page);
    else if (answer === "escape") await page.press("Escape");
    else await page.click(CONFIRM);
    await gone();
    await focusOn(page, "opener", answer);
  }
  assert.deepEqual(await problems(page), []);
});

test("a deletion the link could not keep says it may come back", async () => {
  await refused({ is: "not-saved" });
  await titled("Deletion not saved");
  assert.deepEqual(
    (await shown()).map((d) => d.text),
    ["It is gone from this Mac for now, but may come back after Pardner restarts."],
  );
});

test("a failure that arrives while a question is open waits for its answer", async () => {
  await page.eval(`answerWith(${literal({ is: "refused", why: "fault" })})`);
  // A deletion answered after the next question opened, as a thread that takes long to load is.
  await page.eval("(deleteUnseen('slow'), askAbout('second'))");
  await titled("Delete this message?");
  await page.until("asked().length === 1");
  // The model holds the refusal, and the question is still the one alert.
  await page.until("failure() === 'never'");
  assert.deepEqual(
    (await shown()).map((d) => d.title),
    ["Delete this message?"],
  );
  await holdsFocus("Cancel");
  await page.eval(`answerWith(${literal({ is: "queued", name: "00".repeat(16) })})`);
  await page.click(CONFIRM);
  await titled("Could not delete");
  await holdsFocus("OK");
  assert.deepEqual(await asked(), ["slow", "second"], "Delete sent what its question showed");
});

test("a question asked over a failure takes its place with the focus on Cancel, and the failure comes back", async () => {
  await refused();
  await titled("Could not delete");
  await page.eval("askAbout('second')");
  await titled("Delete this message?");
  await holdsFocus("Cancel");
  assert.equal((await shown()).length, 1);
  await enter(page);
  await titled("Could not delete");
  await holdsFocus("OK");
  assert.deepEqual(await asked(), ["first"], "Return cancelled the second question");
  await enter(page);
  await gone();
  assert.deepEqual(await problems(page), []);
});
