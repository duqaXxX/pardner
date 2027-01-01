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
const TIME = ".pd-activity-time";
/** The count of the tasks that run, which opens their list. */
const OPENER = ".pd-activity-open";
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
  await page.click(OPENER);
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
  // With no call running, the time since the turn began (#618, decision 15).
  assert.match((await texts(page, TIME))[0] as string, /^· (\d+h \d\dm|\d+m \d\ds|\d+s)$/);
  assert.equal(await count(page, ".pd-activity button"), 1, "with no task, Stop alone");
  assert.deepEqual(await texts(page, ".pd-activity-name"), [
    BOT.toString(16).padStart(2, "0").repeat(4),
  ]);
  assert.equal((await rect(page, ".pd-activity .pd-avatar")).width, 20);
  const stop = '[aria-label="Stop the session"]';
  assert.deepEqual(await texts(page, stop), ["Stop"]);
  assert.equal(await page.eval(`document.querySelector('${stop}').disabled`), false);
  assert.equal(await page.style(stop, "cursor"), "pointer");
  assert.equal((await rect(page, stop)).height, 28);
  // One press, one stop to the session's bot, in its thread.
  await page.click(stop);
  const sent = (await calls(page, "send")) as { message: { is: string; do?: string } }[];
  assert.deepEqual(
    sent.map((call) => [call.message.is, call.message.do]),
    [["control", "stop"]],
  );
  assert.equal(
    await page.style(WORDS, "color"),
    await computed(page, "color", "var(--color-muted)"),
  );
  assert.equal(await page.style(WORDS, "animation-name"), "pd-pulse", "the words pulse");
  assert.deepEqual(await intervals(), [1000], "the elapsed time counts");
  // Stop is at the row's right end.
  const [row, button] = [await rect(page, ".pd-activity"), await rect(page, stop)];
  assert.equal(Math.round(row.right - button.right), 20);
  const from = talk.views.length;
  talk.answer();
  await more(page, talk, from, "document.querySelector('.pd-activity') === null");
  assert.deepEqual(await problems(page), []);
});

test("while the bot is offline the row says so, still, with no task list and no Stop, and takes them back with the bot", async () => {
  const { talk } = twoTasks();
  await show(page, talk);
  // A task is no step of the bot's own: the words are the turn's, and the list's button counts the tasks.
  assert.deepEqual(await texts(page, WORDS), ["Working…"]);
  assert.deepEqual(await texts(page, OPENER), ["2 tasks ▾"]);
  await page.emit("link:light", "connected");
  await page.emit("link:present", []);
  await page.until(`document.querySelector('${WORDS}').textContent === 'Bot offline'`);
  assert.equal(await count(page, ".pd-activity button"), 0, "no list and no Stop");
  assert.equal(await count(page, ".pd-task"), 0);
  assert.equal(await count(page, TIME), 0, "no time of a session nothing is known of");
  assert.deepEqual(await intervals(), []);
  assert.equal(await page.style(WORDS, "animation-name"), "none", "nothing is known to run");
  assert.equal(await count(page, ".pd-activity-name"), 1, "the words stand beside the bot's name");
  await page.emit("link:light", "reconnecting");
  await page.until(`document.querySelector('${WORDS}').textContent === 'Working…'`);
  assert.equal(await count(page, ".pd-activity-stop"), 1, "an unknown light changes nothing");
  await page.emit("link:light", "connected");
  await page.until(`document.querySelector('${WORDS}').textContent === 'Bot offline'`);
  await page.emit("link:present", [BOT.toString(16).padStart(2, "0").repeat(32)]);
  await page.until(`document.querySelector('${WORDS}').textContent === 'Working…'`);
  assert.equal(await count(page, ".pd-activity-stop"), 1);
  assert.deepEqual(await problems(page), []);
});

/** The contrast of the step's words against what they stand on, at the low point of their pulse. */
const PULSE_LOW = `(() => {
  const words = document.querySelector("${WORDS}");
  const [pulse] = words.getAnimations();
  pulse.pause();
  // The end of one way of the pulse, which then alternates back.
  pulse.currentTime = 1200;
  const rgb = (value) => value.match(/[\\d.]+/g).map(Number);
  let under = words;
  while (getComputedStyle(under).backgroundColor === "rgba(0, 0, 0, 0)") under = under.parentElement;
  const ground = rgb(getComputedStyle(under).backgroundColor);
  const alpha = Number(getComputedStyle(words).opacity);
  const ink = rgb(getComputedStyle(words).color).slice(0, 3).map((c, i) => c * alpha + ground[i] * (1 - alpha));
  const light = (colour) => {
    const [r, g, b] = colour.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [low, high] = [light(ink), light(ground.slice(0, 3))].sort((a, b) => a - b);
  pulse.play();
  return { alpha, ratio: (high + 0.05) / (low + 0.05) };
})()`;

test("the step's words pulse without going under 4.5:1, in either theme", async () => {
  await show(page, new Talk());
  for (const theme of ["light", "dark"]) {
    await page.eval(`void (document.documentElement.dataset.theme = "${theme}")`);
    const low = await page.eval<{ alpha: number; ratio: number }>(PULSE_LOW);
    assert.ok(low.alpha < 1, `${theme}: it pulses`);
    assert.ok(low.ratio >= 4.5, `${theme}: ${low.ratio}`);
  }
});

test("the words stand still under Reduce Motion", async (t) => {
  const still = await openParts(["--force-prefers-reduced-motion"]);
  t.after(() => still.close());
  await show(still, new Talk());
  assert.equal(await still.style(WORDS, "animation-name"), "none");
});

test("`Working…` counts from the start of the turn that runs, not from an older prompt whose task still runs", async () => {
  const talk = new Talk();
  talk.line("Agent", agent("an older prompt's task"));
  talk.answer();
  await show(page, talk);
  // The turn has ended and the task alone runs: no turn has a start to count from.
  assert.deepEqual(await texts(page, WORDS), ["Working…"]);
  assert.equal(await count(page, TIME), 0);
  const from = talk.views.length;
  const next = talk.typed("and now this");
  talk.put("started", BOT, {}, { re: next, inThread: true, time: Date.now() - 65_000 });
  await more(page, talk, from, has(TIME));
  assert.match((await texts(page, TIME))[0] as string, /^· 1m 0[5-9]s$/);
  assert.deepEqual(await problems(page), []);
});

test("the row names the step that runs and counts its time, with the whole words in its tooltip", async () => {
  const talk = new Talk();
  await show(page, talk);
  let from = talk.views.length;
  const read = talk.line("Read: /w/src/message.ts", {
    status: "in_progress",
    kind: "read",
    path: "/w/src/message.ts",
  });
  await more(
    page,
    talk,
    from,
    `document.querySelector('${WORDS}').textContent === 'Reading message.ts'`,
  );
  assert.equal(await page.eval(`document.querySelector('${WORDS}').title`), "Reading message.ts");
  // A command with a time of its own counts from it, and the clock moves it.
  from = talk.views.length;
  talk.edit(read, "Read: /w/src/message.ts", { status: "complete" });
  talk.line("Run the tests", {
    status: "in_progress",
    kind: "shell",
    startedAt: Date.now() - 65_000,
  });
  await more(
    page,
    talk,
    from,
    `document.querySelector('${WORDS}').textContent === 'Run the tests'`,
  );
  const before = (await texts(page, TIME))[0] as string;
  assert.match(before, /^· 1m 0[5-9]s$/);
  await page.eval("__later(2000), __tick(1000)");
  assert.notEqual((await texts(page, TIME))[0], before);
  assert.deepEqual(await problems(page), []);
});

test("the row names the file the bot's state says it writes, counting from the state's time, until a state says none", async () => {
  const talk = new Talk();
  await show(page, talk);
  let from = talk.views.length;
  talk.channelState({ path: "/w/src/message.ts", at: Date.now() - 65_000 });
  await more(
    page,
    talk,
    from,
    `document.querySelector('${WORDS}').textContent === 'Writing message.ts'`,
  );
  assert.match((await texts(page, TIME))[0] as string, /^· 1m 0[5-9]s$/);
  from = talk.views.length;
  talk.channelState();
  await more(page, talk, from, `document.querySelector('${WORDS}').textContent === 'Working…'`);
  assert.deepEqual(await problems(page), []);
});

test("the row counts the tasks that run beside the step, and waiting for you wins over the step, with no time", async () => {
  const talk = new Talk();
  talk.line("Bash: ls", { status: "in_progress" });
  const first = talk.line("Agent", agent("one"));
  await show(page, talk);
  assert.deepEqual(await texts(page, WORDS), ["Bash(ls)"], "a call is the step, and no task");
  assert.deepEqual(await texts(page, OPENER), ["1 task ▾"]);
  let from = talk.views.length;
  talk.line("Agent", agent("two"));
  await more(page, talk, from, `document.querySelector('${OPENER}').textContent === '2 tasks ▾'`);
  from = talk.views.length;
  talk.put(
    "request",
    BOT,
    { at: 0, title: "Allow?", request: { type: "approval" } },
    { inThread: true },
  );
  await more(
    page,
    talk,
    from,
    `document.querySelector('${WORDS}').textContent === 'Waiting for you'`,
  );
  assert.equal(await count(page, TIME), 0);
  assert.equal(await count(page, ".pd-activity-stop"), 1, "Stop stays");
  assert.deepEqual(await intervals(), [], "nothing counts while it waits for you");
  await openList();
  assert.deepEqual(await texts(page, ".pd-task-name"), ["one", "two"], "the list is still there");
  // The list's clock alone, which its closing stops.
  await page.press("Escape");
  await page.until(CLOSED);
  await page.until("__intervals().length === 0");
  await openList();
  from = talk.views.length;
  talk.edit(first, "Agent", agent("one", { status: "complete" }));
  await more(page, talk, from, "document.querySelectorAll('.pd-task').length === 1");
});

/** The parts of a running desktop row with tasks, in the order they are read. */
const PARTS = [".pd-activity-name", WORDS, TIME, OPENER, ".pd-activity-stop"];
const box = (part: string) => rect(page, `.pd-activity ${part}`);
const cut = (part: string) =>
  page.eval<boolean>(
    `((el) => el.scrollWidth > el.clientWidth)(document.querySelector('.pd-activity ${part}'))`,
  );
/** No two parts of the row share a pixel, and none leaves the panel. */
async function apart(): Promise<void> {
  const panel = await rect(page, "#pd-panel");
  const boxes = await Promise.all(PARTS.map(box));
  for (const [i, one] of boxes.entries()) {
    assert.ok(
      one.left >= panel.left - 0.5 && one.right <= panel.right + 0.5,
      `${PARTS[i]} leaves the panel`,
    );
    for (const [j, other] of boxes.entries()) {
      if (j <= i) continue;
      const shared =
        Math.min(one.right, other.right) - Math.max(one.left, other.left) > 0.5 &&
        Math.min(one.bottom, other.bottom) - Math.max(one.top, other.top) > 0.5;
      assert.equal(shared, false, `${PARTS[i]} overlaps ${PARTS[j]}`);
    }
  }
}

/** A long step that has run for an hour, with two tasks, in a panel `width` wide. */
async function longStep(width: number): Promise<void> {
  const talk = new Talk();
  talk.line("Check that a failed delivery keeps its first timestamp across a relay restart", {
    status: "in_progress",
    kind: "shell",
    startedAt: Date.now() - 3_720_000,
  });
  talk.line("Agent", agent("one"));
  talk.line("Agent", agent("two"));
  await show(page, talk, { panel: width });
  await tell(page, profile("Nova"));
  await page.until("document.querySelector('.pd-activity-name').textContent === 'Nova'");
}

test("in the narrowest panel the row takes two lines: the name and Stop, then the step, its time and the tasks, all readable", async () => {
  await longStep(320);
  await apart();
  const [name, words, time, tasks, stop] = await Promise.all(PARTS.map(box));
  assert.ok(name && words && time && tasks && stop);
  for (const part of PARTS) assert.equal(await cut(part), part === WORDS, `only the step: ${part}`);
  assert.ok(words.width >= 80, `the step has ${words.width} px`);
  assert.ok(name.bottom <= words.top && stop.bottom <= words.top, "the name and Stop are above");
  const middle = (part: { top: number; bottom: number }) =>
    Math.round((part.top + part.bottom) / 2);
  assert.equal(middle(name), middle(stop));
  assert.equal(middle(words), middle(time));
  assert.equal(middle(words), middle(tasks));
  assert.equal(Math.round(words.left), Math.round(name.left), "the step stands under the name");
  assert.equal(Math.round((await rect(page, "#pd-panel")).right - stop.right), 20);
  assert.equal((await rect(page, ".pd-activity")).height, 56);
  // The list still opens from the count, on the second line.
  await openList();
  assert.ok((await rect(page, LIST)).bottom <= tasks.top);
  assert.deepEqual(await problems(page), []);
});

test("the row is one line from 400 px on, and two under it", async () => {
  for (const [width, height] of [
    [640, 38],
    [400, 38],
    [399, 56],
  ] as const) {
    await longStep(width);
    assert.equal((await rect(page, ".pd-activity")).width, width);
    assert.equal((await rect(page, ".pd-activity")).height, height, `at ${width}`);
    await apart();
  }
});

test("in the narrowest panel a long bot name is cut and Stop stays in view", async () => {
  const talk = new Talk();
  talk.line("Agent", agent("one"));
  talk.line("Agent", agent("two"));
  await show(page, talk, { panel: 320 });
  await tell(page, profile("a-very-long-bot-name-".repeat(10)));
  await page.until("document.querySelector('.pd-activity-name').textContent.length > 100");
  await apart();
  assert.equal(await cut(".pd-activity-name"), true);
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
  const [list, button] = [await rect(page, LIST), await rect(page, OPENER)];
  assert.equal(list.width, 320);
  assert.ok(list.bottom <= button.top, "over the count that opened it");
  assert.ok(
    list.left <= button.left + 1 && list.right >= button.right - 1,
    "and over it, to the side that has room",
  );
  assert.deepEqual(await problems(page), []);
});

test("the open list stands over the whole row, inside its column, whatever the width", async () => {
  for (const width of [320, 399, 400, 640]) {
    await longStep(width);
    await openList();
    const [list, box] = [await rect(page, LIST), await rect(page, ".pd-activity-box")];
    assert.ok(list.bottom <= box.top, `over the row, not over its name or Stop, at ${width}`);
    assert.equal(list.width, Math.min(320, width - 24), `its width at ${width}`);
    assert.ok(list.left >= box.left, `not past the column's left edge at ${width}`);
    assert.ok(list.right <= box.right - 20, `not past the row's margin at ${width}`);
  }
  assert.deepEqual(await problems(page), []);
});

test("where the column has the room the open list starts at its count", async () => {
  const { talk } = twoTasks();
  await show(page, talk, { panel: 640 });
  await openList();
  const [list, button] = [await rect(page, LIST), await rect(page, OPENER)];
  assert.equal(list.left, button.left);
});

test("a list too long for what is over the row scrolls there, and does not turn under it", async () => {
  const talk = new Talk();
  for (let i = 0; i < 12; i++) talk.line("Agent", agent(`task ${i}`));
  await show(page, talk, { panel: 320 });
  await page.resize(1400, 320);
  await frames(page);
  await openList();
  const [list, box] = [await rect(page, LIST), await rect(page, ".pd-activity-box")];
  assert.ok(box.top < 320, "the row has less over it than the list's most");
  assert.ok(list.top >= 0 && list.bottom <= box.top, `${list.top} to ${list.bottom}, ${box.top}`);
  assert.equal(
    await page.eval(`((l) => l.scrollHeight > l.clientHeight)(document.querySelector("${LIST}"))`),
    true,
  );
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

test("the clock counts the list's times while it is open, one clock with the row's, and a click outside closes it", async () => {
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
  // The row's own time goes on.
  assert.deepEqual(await intervals(), [1000]);
  // A second open starts no second clock.
  await openList();
  assert.deepEqual(await intervals(), [1000]);
});

test("the last task's end takes the list away, and the next task finds it closed", async () => {
  const talk = new Talk();
  const only = talk.line("Agent", agent("one"));
  await show(page, talk);
  await openList();
  let from = talk.views.length;
  talk.edit(only, "Agent", agent("one", { status: "complete" }));
  await more(page, talk, from, `document.querySelector('${LIST}') === null`);
  assert.deepEqual(await intervals(), [1000], "the row's own time goes on");
  from = talk.views.length;
  talk.line("Agent", agent("two"));
  await more(page, talk, from, has(LIST));
  await frames(page);
  assert.equal(await page.eval(CLOSED), true);
  assert.deepEqual(await intervals(), [1000]);
});

test("a list that goes while open is no longer open: the next task's starts no clock", async () => {
  const talk = new Talk();
  const only = talk.line("Agent", agent("one"));
  talk.put(
    "request",
    BOT,
    { at: 0, title: "Allow?", request: { type: "approval" } },
    { inThread: true },
  );
  await show(page, talk);
  assert.deepEqual(await intervals(), [], "nothing counts while it waits for you");
  await openList();
  let from = talk.views.length;
  talk.edit(only, "Agent", agent("one", { status: "complete" }));
  await more(page, talk, from, `document.querySelector('${LIST}') === null`);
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
