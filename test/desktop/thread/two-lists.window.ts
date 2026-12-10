/**
 * The shared column code with two lists on one page, as the conversation and the thread panel stand, in a real window with real presses,
 * drags and the Edit menu's Select All: one selection that never runs from a list into the other, and each list's own rows, found by their
 * key, for its menu, its scroll and its older row. A copy is a `copy` event of the test's own: the system's pasteboard is never touched.
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { CHANNEL_ID, delivered } from "../conversation/data.ts";
import {
  at,
  body,
  column,
  copy,
  drag,
  emptied,
  inside,
  type Point,
  press,
  selected,
  shiftClick,
} from "../conversation/pointing.ts";
import { ALICE, keyOf, type Ref } from "../rows/session.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { calls, frames } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(async () => {
  await page.close();
});

/** The panel's row of the message `ref`, and its text. */
const reply = (ref: Ref) => `.pd-reply[data-row="${keyOf(ref)}"]`;
const replyBody = (ref: Ref) => `${reply(ref)} .pd-msg-body`;
/** The panel's list, the second on the page. */
const PANEL = "section + section .pd-list";

/** The column and the panel, both with the same two messages; the panel's texts start with `panel`. */
async function two() {
  const talk = emptied();
  const one = talk.said("alpha one two three.", ALICE);
  const next = talk.said("charlie next message.", 7);
  await column(page, talk, { panel: { thread: keyOf(one) } });
  return { talk, one, next };
}

/** The texts that can be selected now. */
const marked = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll("[data-selects]")].map((unit) => unit.textContent)`,
  );

const copied = async () => (await copy(page)).text;

// MARK: one selection

test("a drag from one list into the other stays in its text, either way", async () => {
  const { one, next } = await two();
  await drag(page, await at(page, body(one), "one"), await at(page, replyBody(next), "next", true));
  assert.equal(await copied(), "one two three.");
  assert.deepEqual(await marked(), ["alpha one two three."]);

  await drag(page, await at(page, replyBody(next), "next"), await at(page, body(one), "alpha"));
  assert.equal(await copied(), "panel charlie ");
  assert.deepEqual(await marked(), ["panel charlie next message."]);
});

for (const [way, from, to] of [
  ["from the column to the panel", body, replyBody],
  ["from the panel to the column", replyBody, body],
] as const)
  test(`a Shift-click ${way} takes the selection with it, and Select All takes the text pressed`, async () => {
    const { one, next } = await two();
    await drag(page, await at(page, from(one), "one"), await at(page, from(one), "two", true));
    assert.equal(await copied(), "one two");
    await shiftClick(page, await at(page, to(next), "message", true));
    const there = await page.eval<string>(
      `document.querySelector(${literal(to(next))}).textContent`,
    );
    assert.deepEqual(await marked(), [there]);
    // Nothing is selected, and so nothing of either list or of the panel's head is copied.
    assert.equal(await selected(page), "");
    assert.deepEqual(await copy(page), { taken: false, types: [], text: "" });
    await page.selectAll();
    await page.until(`getSelection().toString() === ${literal(there)}`);
    assert.equal(await copied(), there);
  });

test("a press on no text of the other list takes the selection, with Shift and with the right button too", async () => {
  for (const how of ["plain", "shift", "right"] as const) {
    // A page of its own for each: the Select All below takes nothing, after which the engine ignores one drag.
    const { one, next } = await two();
    const head = `${reply(next)} .pd-reply-head`;
    await drag(page, await at(page, body(one), "one"), await at(page, body(one), "two", true));
    assert.equal(await copied(), "one two", how);
    const point = await inside(page, head);
    if (how === "shift") await shiftClick(page, point);
    else await press(page, point, how === "right" ? "right" : "left");
    assert.equal(await selected(page), "", how);
    assert.deepEqual(await marked(), [], how);
    assert.deepEqual(await copy(page), { taken: false, types: [], text: "" }, how);
    await page.selectAll();
    await frames(page);
    assert.equal(await selected(page), "", how);
  }
});

test("a Shift-click on neither list leaves the selection as it is", async () => {
  const { one } = await two();
  await drag(
    page,
    await at(page, replyBody(one), "one"),
    await at(page, replyBody(one), "two", true),
  );
  await shiftClick(page, await inside(page, ".pd-panel-head"));
  assert.equal(await copied(), "one two");
});

test("a press on the other list's scroll bar leaves the selection", async () => {
  const talk = emptied();
  const refs = Array.from({ length: 30 }, (_, n) =>
    talk.said(`line ${n} of the list`, n % 2 ? ALICE : 7),
  );
  await column(page, talk, { panel: { thread: keyOf(refs[0] as Ref) } });
  const last = refs.at(-1) as Ref;
  await drag(page, await at(page, body(last), "line"), await at(page, body(last), "list", true));
  const kept = await selected(page);
  assert.notEqual(kept, "");
  const list = await page.eval<{ right: number; top: number; height: number }>(
    `(({ right, top, height }) => ({ right, top, height }))(document.querySelector(${literal(PANEL)}).getBoundingClientRect())`,
  );
  const top = () => page.eval<number>(`document.querySelector(${literal(PANEL)}).scrollTop`);
  // A wheel shows the system's bar, whose thumb is then at the list's lower part.
  await page.wheel(Math.round(list.right - 200), 200, 100);
  const x = Math.round(list.right - 4);
  const y = Math.round(list.top + list.height - 60);
  const before = await top();
  await page.mouse("move", x, y, { button: "none" });
  await page.mouse("down", x, y);
  await page.mouse("move", x, y - 40, { scrollBar: true });
  await page.mouse("up", x, y - 40);
  await waitFor("the bar's drag", async () => (await top()) < before - 20);
  assert.equal(await selected(page), kept);
});

// MARK: each list's rows

test("a right click on a row of the second list gives that row's menu, on its own words", async () => {
  const { one } = await two();
  await drag(page, await at(page, body(one), "one"), await at(page, body(one), "two", true));
  const point: Point = await at(page, replyBody(one), "three");
  await press(page, point, "right");
  await page.until("__menus.length === 1");
  assert.deepEqual(await page.eval("__menus[0].items.map((item) => item.label ?? '-')"), [
    "Copy",
    "Copy as Markdown",
    "-",
    "Delete…",
  ]);
  assert.equal(await selected(page), "three");
  await page.eval(
    `void __menus[0].answer(__menus[0].items.find((item) => item.label === "Copy").id)`,
  );
  await waitFor(
    "the clipboard's text",
    async () => (await calls(page, "writeClipboard")).length > 0,
  );
  assert.deepEqual(await calls(page, "writeClipboard"), [{ text: "three" }]);
});

test("older rows that arrive above leave the second list's row in view where it was", async () => {
  const talk = emptied(100);
  const first = talk.said("the oldest message held", ALICE);
  for (let n = 0; n < 30; n++) talk.said(`line ${n} of the list`, n % 2 ? ALICE : 7);
  await column(page, talk, { panel: { thread: keyOf(first) } });
  // At the very top, where Chromium's own anchoring does nothing.
  await page.eval(`void (document.querySelector(${literal(PANEL)}).scrollTop = 0)`);
  await frames(page);
  const top = () =>
    page.eval<number>(
      `document.querySelector(${literal(replyBody(first))}).getBoundingClientRect().top`,
    );
  const before = await top();
  const older = emptied(10);
  const added = Array.from({ length: 20 }, (_, n) => older.said(`older ${n}`, n % 2 ? ALICE : 7));
  await page.emit("link:reading", delivered(older));
  await page.until(`document.querySelector(${literal(reply(added[0] as Ref))}) !== null`);
  await frames(page);
  const moved = (await top()) - before;
  assert.ok(Math.abs(moved) < 1, `the row moved ${moved}`);
});

test("a reveal brings a row of the second list to its top", async () => {
  const talk = emptied();
  const refs = Array.from({ length: 30 }, (_, n) =>
    talk.said(`line ${n} of the list`, n % 2 ? ALICE : 7),
  );
  await column(page, talk, { panel: { thread: keyOf(refs[0] as Ref) } });
  const wanted = refs[10] as Ref;
  await page.eval(`void __revealReply(${literal({ channel: CHANNEL_ID, root: keyOf(wanted) })})`);
  await frames(page);
  const under = await page.eval<number>(
    `document.querySelector(${literal(reply(wanted))}).getBoundingClientRect().top -
      document.querySelector(${literal(PANEL)}).getBoundingClientRect().top`,
  );
  assert.ok(Math.abs(under) < 1, `the row is ${under} under the top`);
});

test("the older row tells the history its channel and its thread, and a change of thread watches anew", async () => {
  const { one, next } = await two();
  const given = { channel: CHANNEL_ID, paged: true };
  const tops = (thread: string) =>
    page.eval<string[]>(
      `__tops.filter((told) => told[2] === ${literal(thread)}).map(([what, channel]) => what + " " + channel)`,
    );
  await page.eval(`void showColumn(${literal({ ...given, panel: { thread: keyOf(one) } })})`);
  await waitFor("the thread's top", async () => (await tops(keyOf(one))).length > 0);
  assert.deepEqual(await tops(keyOf(one)), [`shown ${CHANNEL_ID}`]);
  await page.eval(`void showColumn(${literal({ ...given, panel: { thread: keyOf(next) } })})`);
  await waitFor("the next thread's top", async () => (await tops(keyOf(next))).length > 0);
  assert.deepEqual(await tops(keyOf(one)), [`shown ${CHANNEL_ID}`, `left ${CHANNEL_ID}`]);
  assert.deepEqual(await tops(keyOf(next)), [`shown ${CHANNEL_ID}`]);
  // The column's own row names no thread.
  assert.equal(await page.eval("__tops.some((told) => told.length === 2)"), true);
});
