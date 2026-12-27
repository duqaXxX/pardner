/**
 * The composer's own window in a real window (plan 5.5): the page the main process serves at `app://composer/`, on the
 * fake host and with a composer's kind and content. What a unit test cannot see: the card filling the window, the hint of the key that sends,
 * the missing window button, the title, the keys (Return is a line, Command-Return sends), the held line, and a window with no place closing.
 * The logic is `window.test.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Content, DraftState } from "../../../app/host-interface.ts";
import { CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { calls, devices, FIXTURES, frames } from "../window/shell.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(900, 700);
});
after(() => page.close());

const DRAFT: DraftState = {
  text: "",
  files: [],
  generation: 1,
  entries: [],
  window: true,
};
const OWN: Content = { kind: "composer", channel: CHANNEL_ID, panel: false };
const FIELD = ".pd-composer-field [contenteditable]";

const texts = (selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`,
  );
const exists = (selector: string) =>
  page.eval<boolean>(`document.querySelector(${literal(selector)}) !== null`);

/** Loads the window's page for `content`, tells it the conversation and the devices, and waits for its card. */
async function opened(content: Content = OWN, answers: Fixtures = {}) {
  const talk = new Talk();
  await page.load(
    "composer-window.html",
    {
      ...FIXTURES,
      draft: DRAFT,
      setDraft: { kept: true, generation: 1 },
      sendDraft: { is: "sent", entry: "e1", generation: 2 },
      windowContent: content,
      closeWindow: undefined,
      ...answers,
    },
    { kind: "composer", content },
  );
  await page.emit("link:reading", delivered(talk));
  await page.emit("link:devices", devices());
  await page.until(`document.querySelector(".pd-composer-card") !== null`);
  await page.until(`document.querySelector(${literal(FIELD)}) !== null`);
  await page.eval("document.fonts.ready.then(() => true)");
  await frames(page);
  return talk;
}

test("the card fills the window, in the window's place the stub never shows, and the draft is read for the place", async () => {
  await opened();
  assert.equal(
    await exists(".pd-composer-stub"),
    false,
    "the window is the one that has the draft",
  );
  const [outer, card] = await page.eval<
    number[][]
  >(`[".pd-composer-window", ".pd-composer-card"].map((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return [r.top, r.bottom];
  })`);
  assert.ok((outer?.[1] ?? 0) - (card?.[1] ?? 0) <= 21, "the card ends at the window's margin");
  assert.ok(
    (card?.[1] ?? 0) - (card?.[0] ?? 0) > 400,
    "a card that fills a window is not the small one",
  );
  assert.deepEqual(await calls(page, "draft"), [{ place: { channel: CHANNEL_ID } }]);
});

test("the window opens with the caret in the field, so that the owner types at once", async () => {
  await opened();
  await page.until(`document.activeElement === document.querySelector(${literal(FIELD)})`);
});

test("Command-Return is the key that sends: the hint says so and the window button is not there", async () => {
  await opened();
  assert.equal(await page.text(".pd-composer-hint"), "⌘Return to send");
  assert.equal(await exists('[aria-label="Write in a window (⌃G)"]'), false);
});

test("in the window the card leaves `+`'s menu no room above or under it: it opens over its button, whole", async () => {
  await opened();
  await page.click('.pd-composer-tools [aria-label="Add"]');
  await page.until(`document.querySelector(".pd-add-menu").matches(":popover-open")`);
  const [menu, add] = await page.eval<
    { left: number; right: number; top: number; bottom: number }[]
  >(
    `[".pd-add-menu", '.pd-composer-tools [aria-label="Add"]'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })`,
  );
  assert.ok((menu?.top ?? -1) >= 0, `whole, from ${menu?.top}`);
  assert.equal(menu?.bottom, (add?.top ?? 0) - 6, "right over its button");
  assert.equal(menu?.left, add?.left, "from its left side");
});

test("the title is the channel's, and a thread's is the thread's", async () => {
  await opened();
  assert.match(await page.eval<string>("document.title"), /^Message #/);
  await opened({ kind: "composer", channel: CHANNEL_ID, thread: "t".repeat(48), panel: false });
  assert.equal(await page.eval("document.title"), "Message in thread");
});

test("Return makes a line and Command-Return sends, once", async () => {
  await opened();
  await page.click(FIELD);
  await page.type("hello");
  // `press` sends the key's down and up only; the new line is made by the character event Return carries in the browser (a `beforeinput` of
  // `insertParagraph`), so the whole of the key is sent, and the field's own DOM tells that the line is there.
  await page.keys([
    { type: "keyDown", keyCode: "Enter" },
    { type: "char", keyCode: "\r" },
    { type: "keyUp", keyCode: "Enter" },
  ]);
  await page.type("again");
  await frames(page);
  assert.equal(await texts(`${FIELD} > div`).then((lines) => lines.join("|")), "hello|again");
  assert.deepEqual(await calls(page, "sendDraft"), [], "Return sends nothing in the window");
  await page.press("Enter", ["meta"]);
  const stop = Date.now() + 30_000;
  while ((await calls(page, "sendDraft")).length === 0 && Date.now() < stop)
    await new Promise((done) => setTimeout(done, 20));
  const sent = (await calls(page, "sendDraft")) as { message: { text: string } }[];
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.message.text, "hello\nagain");
});

test("Edit > Undo and Redo move the composer's own history, and never another field's", async () => {
  await opened();
  // A native field of the page, whose history is the page's, as a name field's or a search's.
  await page.eval(
    `const other = document.body.appendChild(document.createElement("input")); other.id = "other"; other.focus(); true`,
  );
  await page.type("kept");
  await page.click(FIELD);
  await page.type("one");
  const other = () => page.eval<string>(`document.querySelector("#other").value`);
  const field = () => page.eval<string>(`document.querySelector(${literal(FIELD)}).textContent`);
  /** What the main process does for the menu's item: the page's own history, then `window:edit`. */
  const edit = async (to: "undo" | "redo") => {
    await page.history(to);
    await page.emit("window:edit", to);
    await frames(page);
  };
  await edit("undo");
  assert.deepEqual([await field(), await other()], ["", "kept"]);
  await edit("redo");
  assert.deepEqual([await field(), await other()], ["one", "kept"]);
  // With another field in front its history is the page's, and the composer's stays.
  await page.eval(`void document.querySelector("#other").focus()`);
  await edit("undo");
  await page.until(`document.querySelector("#other").value === ""`);
  assert.equal(await field(), "one");
  await edit("redo");
  await page.until(`document.querySelector("#other").value === "kept"`);
  assert.equal(await field(), "one");

  // An input method's text is the engine's edit, with a native step on the composer's field itself: one press still takes one step.
  await page.click(FIELD);
  await page.press("End");
  await page.cdp("Input.imeSetComposition", { text: "かな", selectionStart: 2, selectionEnd: 2 });
  await page.cdp("Input.insertText", { text: "かな" });
  await page.until(`document.querySelector(${literal(FIELD)}).textContent === "oneかな"`);
  await edit("undo");
  assert.equal(await field(), "one");
});

test("Edit > Undo with the caret in another field takes no step of the composer's", async () => {
  await opened();
  await page.click(FIELD);
  await page.type("one");
  // An input method's text is the one edit of the composer's field that the page's native history holds.
  await page.cdp("Input.imeSetComposition", { text: "かな", selectionStart: 2, selectionEnd: 2 });
  await page.cdp("Input.insertText", { text: "かな" });
  await page.until(`document.querySelector(${literal(FIELD)}).textContent === "oneかな"`);
  await page.eval(
    `const other = document.body.appendChild(document.createElement("input")); other.id = "other"; other.focus(); true`,
  );
  const field = () => page.eval<string>(`document.querySelector(${literal(FIELD)}).textContent`);
  for (const to of ["undo", "redo"] as const) {
    // As the main process does for the menu's item.
    await page.history(to);
    await page.emit("window:edit", to);
    await frames(page);
    assert.equal(await page.eval("document.activeElement.id"), "other", to);
    assert.equal(await field(), "oneかな", to);
  }
});

test("a held first mention says it waits for the set-up, in the window as in the small composer", async () => {
  await opened(OWN, { draft: { ...DRAFT, held: true } });
  assert.deepEqual(await texts(".pd-composer-line"), [
    "Your message will be sent when the set-up is done.",
  ]);
});

test("a window opened with another kind's content has no place to draw and closes itself", async () => {
  await page.load(
    "composer-window.html",
    { ...FIXTURES, windowContent: { kind: "main", channel: CHANNEL_ID }, closeWindow: undefined },
    { kind: "composer", content: OWN },
  );
  const stop = Date.now() + 30_000;
  while ((await calls(page, "closeWindow")).length === 0 && Date.now() < stop)
    await new Promise((done) => setTimeout(done, 20));
  assert.equal((await calls(page, "closeWindow")).length, 1);
  assert.equal(await exists(".pd-composer-card"), false);
  assert.deepEqual(await page.eval("globalThis.__problems"), []);
});

test("the page makes no style attribute and no problem the policy would block", async () => {
  await opened();
  assert.equal(await exists("[style]"), false);
  assert.deepEqual(await page.eval("globalThis.__problems"), []);
});
