/**
 * The activity row and its task list in a real window: what it says, the clock of the
 * list and when it stops, the Escape of the list under the frame's own listener, and text nobody trusted. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { lineState } from "../../../app/pages/shared/reading/thread.ts";
import { Talk } from "../conversation/data.ts";
import { all, count, handlers, rect, redraw, texts } from "../rows/page.ts";
import { BOT } from "../rows/session.ts";
import { PICTURE } from "../settings/devices-page.ts";
import { computed } from "../window/components.ts";
import type { Page } from "../window/page-driver.ts";
import { GALLERY_HOSTILE } from "../window/pages/gallery-texts.ts";
import { calls, devices, frames } from "../window/shell.ts";
import { has, more, openParts, problems, profile, show, tell } from "./page.ts";

/** Every hostile text of the gallery, as one. */
const HOSTILE = GALLERY_HOSTILE.join(" ");

let page: Page;
// The Mac that runs the tests may say Reduce Motion, as a CI runner does: each case states which it wants.
before(async () => {
  page = await openParts(["--force-prefers-no-reduced-motion"]);
});
after(async () => {
  await page.close();
});

const WORDS = ".pd-activity-words";
const LIST = ".pd-tasks";
const OPEN = `document.querySelector('${LIST}')?.matches(':popover-open') === true`;
const CLOSED = `document.querySelector('${LIST}')?.matches(':popover-open') === false`;

const agent = (name: string, fields: object = {}) => ({
  task: true,
  agent: name,
  status: "in_progress",
  ...fields,
});

/** A talk whose bot runs two agents, the first for 65 seconds. */
function twoTasks() {
  const talk = new Talk();
  const first = talk.line("Agent", agent("look at the tests", { startedAt: Date.now() - 65_000 }));
  const second = talk.line("Run: make test", { task: true, status: "in_progress" });
  return { talk, first, second };
}

const intervals = () => page.eval<number[]>("__intervals()");
const asked = () => page.eval<{ tasks: string[]; escaped: number }>("globalThis.__parts");

async function openList() {
  await page.click(WORDS);
  await page.until(OPEN);
  // The state follows the `toggle`, a task of its own.
  await page.until("__intervals().includes(1000)");
}

// MARK: the row

test("the row's picture is the bot's as every other place draws it: a pending edit's too", async () => {
  const talk = new Talk();
  const list = {
    ...devices(),
    cards: { [BOT.toString(16).padStart(2, "0").repeat(32)]: { picture: PICTURE } },
  };
  await show(page, talk, { list });
  await tell(page, profile("mini"));
  await page.until(has(".pd-activity .pd-avatar img"));
});

test("the row says what the session does while it runs, with the bot and a live Stop", async () => {
  const talk = new Talk();
  await show(page, talk);
  assert.deepEqual(await texts(page, WORDS), ["Working…"]);
  assert.equal(await count(page, ".pd-activity button"), 1, "with no task the words are no button");
  assert.deepEqual(await texts(page, ".pd-activity-name"), [
    BOT.toString(16).padStart(2, "0").repeat(4),
  ]);
  assert.equal((await rect(page, ".pd-activity .pd-avatar")).width, 20);
  const stop = '[aria-label="Stop the session"]';
  assert.deepEqual(await texts(page, stop), ["Stop"]);
  assert.equal(await page.eval(`document.querySelector('${stop}').disabled`), false);
  assert.equal(await page.style(stop, "cursor"), "pointer");
  assert.equal((await rect(page, stop)).height, 28);
  // One press, one word of the daemon to the session's bot, in its thread.
  await page.click(stop);
  const sent = (await calls(page, "send")) as { message: { text: string; control: boolean } }[];
  assert.deepEqual(
    sent.map((call) => [call.message.text, call.message.control]),
    [["/stop", true]],
  );
  assert.equal(
    await page.style(WORDS, "color"),
    await computed(page, "color", "var(--color-muted)"),
  );
  assert.equal(await page.style(WORDS, "animation-name"), "pd-pulse", "the words pulse");
  assert.deepEqual(await intervals(), [], "no clock while the list is closed");
  const from = talk.views.length;
  talk.answer();
  await more(page, talk, from, "document.querySelector('.pd-activity') === null");
  assert.deepEqual(await problems(page), []);
});

test("while the bot is offline the row says so, still, with no task list and no Stop, and takes them back with the bot", async () => {
  const { talk } = twoTasks();
  await show(page, talk);
  assert.deepEqual(await texts(page, WORDS), ["Working · 2 tasks running"]);
  await page.emit("link:light", "connected");
  await page.emit("link:present", []);
  await page.until(`document.querySelector('${WORDS}').textContent === 'Bot offline'`);
  assert.equal(await count(page, ".pd-activity button"), 0, "no list and no Stop");
  assert.equal(await count(page, ".pd-task"), 0);
  assert.equal(await page.style(WORDS, "animation-name"), "none", "nothing is known to run");
  assert.equal(await count(page, ".pd-activity-name"), 1, "the words stand beside the bot's name");
  await page.emit("link:light", "reconnecting");
  await page.until(
    `document.querySelector('${WORDS}').textContent === 'Working · 2 tasks running'`,
  );
  assert.equal(await count(page, ".pd-activity-stop"), 1, "an unknown light changes nothing");
  await page.emit("link:light", "connected");
  await page.until(`document.querySelector('${WORDS}').textContent === 'Bot offline'`);
  await page.emit("link:present", [BOT.toString(16).padStart(2, "0").repeat(32)]);
  await page.until(
    `document.querySelector('${WORDS}').textContent === 'Working · 2 tasks running'`,
  );
  assert.equal(await count(page, ".pd-activity-stop"), 1);
  assert.deepEqual(await problems(page), []);
});

test("the words stand still under Reduce Motion", async (t) => {
  const still = await openParts(["--force-prefers-reduced-motion"]);
  t.after(() => still.close());
  await show(still, new Talk());
  assert.equal(await still.style(WORDS, "animation-name"), "none");
});

test("the row counts the tasks that run, and waiting for you wins over the count", async () => {
  const talk = new Talk();
  talk.line("Bash: ls", { status: "in_progress" });
  const first = talk.line("Agent", agent("one"));
  await show(page, talk);
  assert.deepEqual(await texts(page, WORDS), ["Working · 1 task running"], "a call is no task");
  let from = talk.views.length;
  talk.line("Agent", agent("two"));
  await more(
    page,
    talk,
    from,
    `document.querySelector('${WORDS}').textContent === 'Working · 2 tasks running'`,
  );
  from = talk.views.length;
  talk.put(9, BOT, { title: "Allow?", request: { type: "approval" } }, { inThread: true });
  await more(
    page,
    talk,
    from,
    `document.querySelector('${WORDS}').textContent === 'Waiting for you'`,
  );
  await openList();
  assert.deepEqual(await texts(page, ".pd-task-name"), ["one", "two"], "the list is still there");
  from = talk.views.length;
  talk.edit(first, "Agent", agent("one", { status: "complete" }));
  await more(page, talk, from, "document.querySelectorAll('.pd-task').length === 1");
});

test("in the narrowest panel a long bot name is cut and Stop stays in view", async () => {
  const talk = new Talk();
  talk.line("Agent", agent("one"));
  talk.line("Agent", agent("two"));
  await show(page, talk, { panel: 320 });
  await tell(page, profile("a-very-long-bot-name-".repeat(10)));
  await page.until("document.querySelector('.pd-activity-name').textContent.length > 100");
  assert.ok((await rect(page, ".pd-activity-stop")).right <= (await rect(page, "#pd-panel")).right);
  assert.equal((await rect(page, ".pd-activity-name")).height, 16);
});

// MARK: the list

test("the list names each task, oldest first, with the time it has run, over the words", async () => {
  const { talk } = twoTasks();
  await show(page, talk);
  assert.equal(await page.eval(CLOSED), true);
  await openList();
  assert.deepEqual(await texts(page, ".pd-task-name"), ["look at the tests", "Run: make test"]);
  const [timed, untimed] = await texts(page, ".pd-task-time");
  assert.match(timed as string, /^Running · 1m 0[5-9]s$/);
  assert.equal(untimed, "Running");
  assert.equal(await page.style(".pd-task-name", "font-weight"), "600");
  assert.equal(
    await page.style(".pd-task-time", "color"),
    await computed(page, "color", "var(--color-agent-text)"),
  );
  assert.equal(await page.style(".pd-task-time", "font-variant-numeric"), "tabular-nums");
  const [list, words] = [await rect(page, LIST), await rect(page, WORDS)];
  assert.equal(list.width, 320);
  assert.ok(list.bottom <= words.top, "over the words that opened it");
  assert.ok(Math.abs(list.left - words.left) < 40, "and beside them");
  assert.deepEqual(await problems(page), []);
});

test("a typed agent is listed by its type, with the task it was given under it", async () => {
  const talk = new Talk();
  talk.line("Agent", agent("look at the tests", { agentType: "critical-reviewer" }));
  await show(page, talk);
  await openList();
  assert.deepEqual(await texts(page, ".pd-task-name"), ["critical-reviewer"]);
  assert.deepEqual(await texts(page, ".pd-task-task"), ["look at the tests"]);
  const [name, task, time] = [
    await rect(page, ".pd-task-name"),
    await rect(page, ".pd-task-task"),
    await rect(page, ".pd-task-time"),
  ];
  assert.ok(name.bottom <= task.top && task.bottom <= time.top, "one under the other");
  assert.equal(await page.style(".pd-task-task", "font-weight"), "400");
});

test("a long list scrolls at 320, and a long name takes two lines", async () => {
  const talk = new Talk();
  for (let i = 0; i < 20; i++) talk.line("Agent", agent(`task ${i} ${"word ".repeat(60)}`));
  await show(page, talk);
  await openList();
  assert.equal((await rect(page, LIST)).height, 320);
  assert.ok(
    await page.eval(
      `(() => { const el = document.querySelector('${LIST}'); return el.scrollHeight > el.clientHeight; })()`,
    ),
  );
  assert.equal((await rect(page, ".pd-task-name")).height, 40);
});

test("the clock counts while the list is open and stops when it closes, by a click outside too", async () => {
  const { talk } = twoTasks();
  await show(page, talk);
  await openList();
  assert.deepEqual(await intervals(), [1000]);
  const before = (await texts(page, ".pd-task-time"))[0];
  await page.eval("__later(2000), __tick(1000)");
  assert.notEqual((await texts(page, ".pd-task-time"))[0], before);
  await page.mouse("down", 600, 300);
  await page.mouse("up", 600, 300);
  await page.until(CLOSED);
  await page.until("__intervals().length === 0");
  // A second open starts one clock again.
  await openList();
  assert.deepEqual(await intervals(), [1000]);
});

test("the last task's end takes the list and its clock away, and the next task finds it closed", async () => {
  const talk = new Talk();
  const only = talk.line("Agent", agent("one"));
  await show(page, talk);
  await openList();
  let from = talk.views.length;
  talk.edit(only, "Agent", agent("one", { status: "complete" }));
  await more(page, talk, from, `document.querySelector('${LIST}') === null`);
  assert.deepEqual(await intervals(), []);
  from = talk.views.length;
  talk.line("Agent", agent("two"));
  await more(page, talk, from, has(LIST));
  await frames(page);
  assert.equal(await page.eval(CLOSED), true);
  assert.deepEqual(await intervals(), []);
});

test("a panel closed with the list open leaves no clock", async () => {
  const { talk } = twoTasks();
  await show(page, talk);
  await openList();
  await page.eval("showParts(undefined)");
  assert.deepEqual(await intervals(), []);
  assert.equal(await count(page, LIST), 0);
});

test("a task chosen is reported and closes the list", async () => {
  const { talk, second } = twoTasks();
  await show(page, talk);
  await openList();
  await page.click(".pd-task:nth-child(2)");
  await page.until(CLOSED);
  assert.deepEqual((await asked()).tasks, [second[1].toString(16).padStart(2, "0").repeat(16)]);
});

// MARK: Escape

test("Escape closes the list alone, and then the panel", async () => {
  const { talk } = twoTasks();
  await show(page, talk);
  await openList();
  await page.press("Escape");
  await page.until(CLOSED);
  await frames(page);
  assert.equal((await asked()).escaped, 0, "the key was the list's");
  await page.press("Escape");
  await page.until("globalThis.__parts.escaped === 1");
});

test("a press on a spot of the list that takes no focus leaves Escape to the list", async () => {
  const { talk } = twoTasks();
  await show(page, talk);
  await openList();
  const list = await rect(page, LIST);
  const [x, y] = [Math.round(list.left + list.width / 2), Math.round(list.top + 2)];
  await page.mouse("down", x, y);
  await page.mouse("up", x, y);
  await page.until("document.activeElement === document.body");
  assert.equal(await page.eval(OPEN), true);
  await page.press("Escape");
  await page.until(CLOSED);
  await frames(page);
  assert.equal((await asked()).escaped, 0);
});

test("with the list closed, Escape closes the panel", async () => {
  const { talk } = twoTasks();
  await show(page, talk);
  await page.press("Escape");
  await page.until("globalThis.__parts.escaped === 1");
});

// MARK: hostile text and the line's clock

test("a task's name and a bot's name of markup are text", async () => {
  const talk = new Talk();
  talk.line("Agent", agent(`${HOSTILE} \u202Eexe`));
  await show(page, talk);
  await tell(page, profile(HOSTILE));
  await page.until("document.querySelector('.pd-activity-name').textContent.length > 100");
  await openList();
  const [name] = await texts(page, ".pd-task-name");
  assert.ok(name?.endsWith("[U+202E]exe"), "a direction override is written");
  assert.equal(await count(page, ".pd-activity :is(img, script, iframe, a)"), 0);
  assert.equal(await handlers(page), 0);
  assert.deepEqual(await page.eval("globalThis.__hits"), []);
  assert.deepEqual(await all(page, ".pd-task-name", "getComputedStyle(el).unicodeBidi"), [
    "isolate",
  ]);
  assert.deepEqual(await problems(page), []);
});

test("a running line's clock stops when the line closes", async () => {
  await page.load("rows.html");
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.eval(`(() => {
    const live = new Set(), set = setInterval.bind(window), clear = clearInterval.bind(window);
    window.setInterval = (run, ms) => { const id = set(run, ms); live.add(id); return id; };
    window.clearInterval = (id) => { live.delete(id); clear(id); };
    window.__live = live;
  })()`);
  const talk = new Talk();
  const ref = talk.line("Bash: make", { status: "in_progress", startedAt: Date.now() });
  const row = () => ({
    is: "line",
    line: talk.firstLine,
    state: lineState(talk.thread, talk.firstLine),
  });
  await redraw(page, [row()]);
  await page.until("window.__live.size === 1");
  talk.edit(ref, "Bash: make", { status: "complete" });
  await redraw(page, [row()]);
  await page.until("window.__live.size === 0");
});
