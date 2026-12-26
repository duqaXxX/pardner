/**
 * The strip of a thread window's host (#571, point 6, unit 3), on the app's own build and the fake host: the tabs it draws from the
 * main process's list, how the shown one, a marked one and a long title look in both themes, how it scrolls and answers the keyboard, what
 * a click and the `x` ask, and the drag of a tab. The test driver cannot drive an HTML5 drag (probed 2026-12-08, `sidebar/drag.ts`), so the
 * drag events are dispatched here, with a `DataTransfer` carried from `dragstart` to `dragend` as the system carries it; the real gesture is
 * the owner's hand test. Synthetic titles.
 */
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import {
  type Channel,
  MAX_LABEL,
  REQUESTS,
  senderMayCall,
  type TabList,
} from "../../../app/host-interface.ts";
import type { Fixtures } from "../fake-host.ts";
import { contrast, readChip } from "./chip-colours.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import { calls, frames } from "./shell.ts";
import { driveDrags, TYPE } from "./tab-drive.ts";
import { waitFor } from "./wait.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

const FIXTURES: Fixtures = {
  selectTab: undefined,
  closeTab: undefined,
  reorderTab: undefined,
  tearTab: undefined,
  joinTab: undefined,
  popMenu: null,
};
const channelOf = Object.fromEntries(
  Object.entries(REQUESTS).map(([channel, { as }]) => [as, channel as Channel]),
);

// Whatever a case does, the strip asks nothing a host's page may not.
afterEach(async () => {
  const refused = (await page.calls()).filter(
    ({ method, argument }) =>
      !senderMayCall("thread-frame", null, channelOf[method] as Channel, argument),
  );
  assert.deepEqual(refused, []);
});

const TITLES = [
  "Fix the relay test",
  "Review the composer",
  "Design the tabs",
  "Release notes",
  "Dev bot",
];
/** The tabs of ids 11, 12, ... with these titles, `shown` of them shown, the ones at `unread` marked unread and the ones at `waiting` waiting. */
const listOf = (
  n: number,
  shown: number,
  unread: number[] = [],
  waiting: number[] = [],
): TabList => ({
  tabs: Array.from({ length: n }, (_, at) => ({
    id: 11 + at,
    title: TITLES[at] ?? `Thread ${at + 1}`,
    ...(unread.includes(at) && { mark: "unread" as const }),
    ...(waiting.includes(at) && { mark: "waiting" as const }),
  })),
  shown: 11 + shown,
});

const TAB = '[role="tab"]';
const ITEM = ".pd-strip-item";
const TABS = '[role="tablist"]';

/** The strip loaded in a window of this width, with `list` told after the load, as the main process does. */
async function open(list: TabList, width = 800, theme = "light") {
  await page.load("index.html", FIXTURES, { kind: "thread-frame" });
  await page.eval(`document.documentElement.dataset.theme = ${literal(theme)}`);
  await page.resize(width, 400);
  await page.until(`innerWidth === ${width}`);
  await tell(list);
}
async function tell(list: TabList) {
  await page.emit("tabs:changed", list);
  await page.until(
    `document.querySelectorAll(${literal(TAB)}).length === ${list.tabs.length} && document.querySelector(${literal(`${ITEM}[data-shown] ${TAB}`)})?.dataset.id === ${literal(String(list.shown))}`,
  );
}

const asked = async (method: string) => calls(page, method);
const one = <T>(selector: string, read: string) =>
  page.eval<T>(`((el) => ${read})(document.querySelector(${literal(selector)}))`);
const all = <T>(selector: string, read: string) =>
  page.eval<T[]>(`[...document.querySelectorAll(${literal(selector)})].map((el) => ${read})`);
const nth = (n: number) => `${ITEM}:nth-child(${n + 1})`;

test("it draws a tab list of tabs, the shown one selected, with a name, a title and a button that closes", async () => {
  await open(listOf(3, 1));
  assert.equal(await one(TABS, "el.getAttribute('aria-label')"), "Threads");
  assert.deepEqual(await all(TAB, "el.textContent"), TITLES.slice(0, 3));
  assert.deepEqual(await all(TAB, "el.getAttribute('aria-selected')"), ["false", "true", "false"]);
  assert.deepEqual(
    await all(TAB, "el.tabIndex"),
    [-1, 0, -1],
    "the tab that is shown is the one the Tab key reaches",
  );
  assert.deepEqual(
    await all(`${ITEM} button`, "el.getAttribute('aria-label')"),
    TITLES.slice(0, 3).map((title) => `Close ${title}`),
  );
  assert.deepEqual(
    await all(`${TABS} > *`, "el.matches('.pd-strip-item')"),
    [true, true, true],
    "the list holds nothing but tabs",
  );
  assert.deepEqual(await all(ITEM, "el.hasAttribute('data-shown')"), [false, true, false]);
  // A list that changes is drawn again and holds no thread of its own.
  await tell(listOf(2, 0));
  assert.deepEqual(await all(TAB, "el.textContent"), TITLES.slice(0, 2));
});

test("a marked tab leads its title with a dot that is named, and an unmarked one has none", async () => {
  await open(listOf(3, 0, [1]));
  assert.deepEqual(await all(TAB, "el.querySelector('.pd-dot') !== null"), [false, true, false]);
  assert.equal(
    await one(`${nth(1)} ${TAB}`, "el.firstElementChild.className"),
    "pd-dot",
    "at the front",
  );
  assert.equal(
    await one(`${nth(1)} .pd-dot`, "el.getAttribute('role') + ':' + el.getAttribute('aria-label')"),
    "img:Needs your attention",
  );
  assert.equal(await one(`${nth(1)} .pd-dot`, "getComputedStyle(el).width"), "7px");
  assert.deepEqual(await all(ITEM, "el.getAttribute('data-marked')"), [null, "unread", null]);
  // The dot and the title are the tab's; the name of the tab does not repeat the close button's.
  assert.equal(await one(`${nth(1)} ${TAB}`, "el.textContent"), TITLES[1]);
});

/** What stands before each tab's title: nothing, or its one sign. */
const signs = () =>
  all<string>(
    TAB,
    `[...el.children].slice(0, -1).map((c) => c.getAttribute("data-state") ?? (c.classList.contains("pd-board-spin") ? (c.hasAttribute("data-still") ? "still" : "turning") : c.hasAttribute("data-waiting") ? "waiting" : "unread")).join(" ")`,
  );

/** Tabs of these signs, their ids 11 on. */
const signed = (...tabs: Omit<TabList["tabs"][number], "id" | "title">[]): TabList => ({
  tabs: tabs.map((tab, at) => ({ id: 11 + at, title: TITLES[at] ?? `Thread ${at + 1}`, ...tab })),
  shown: 11,
});

test("a tab says one sign, the first that applies: a request that waits, its work, a reply not read, its status", async () => {
  await open(
    signed(
      { mark: "waiting", status: "verify" },
      { work: "running", status: "done" },
      { work: "still" },
      { mark: "unread", status: "publish" },
      { status: "verify" },
      { status: "publish" },
      { status: "done" },
      {},
    ),
    1900,
  );
  assert.deepEqual(await signs(), [
    "waiting",
    "turning",
    "still",
    "unread",
    "verify",
    "publish",
    "done",
    "",
  ]);
  assert.deepEqual(
    await all(
      "svg.pd-state-glyph",
      "el.getAttribute('role') + ':' + el.getAttribute('aria-label')",
    ),
    ["img:To verify", "img:To publish", "img:Done"],
    "each icon is named by its word",
  );
  assert.deepEqual(
    await all(
      `${TAB} .pd-board-spin`,
      "el.getAttribute('role') + ':' + el.getAttribute('aria-label')",
    ),
    ["img:Running", "img:Queued or offline"],
    "each arc is named",
  );
  assert.deepEqual(
    await all(
      "svg.pd-state-glyph",
      "[el.getBoundingClientRect().width, el.getBoundingClientRect().height].join('x')",
    ),
    ["13x13", "13x13", "13x13"],
  );
});

test("a status icon has its state's colour and holds 3:1 on the strip and on the shown tab, and the arc has the board's colours, in both themes", async () => {
  const list = signed(
    { status: "verify" },
    { status: "publish" },
    { status: "done" },
    { work: "running" },
    { work: "still" },
  );
  for (const theme of ["light", "dark"]) {
    const colours = new Set<string>();
    for (const [at, state] of ["verify", "publish", "done"].entries()) {
      for (const shown of [11, 11 + at]) {
        await open({ ...list, shown }, 1300, theme);
        const drawn = await readChip(page, `${nth(at)} svg[data-state="${state}"]`);
        const ratio = contrast(drawn.text, drawn.ground);
        assert.ok(ratio >= 3, `${theme} ${state} ${ratio.toFixed(2)}:1`);
        colours.add(drawn.text.join(","));
      }
    }
    assert.equal(colours.size, 3, `${theme}: three colours`);
    const token = (name: string) =>
      page.eval<string>(
        `(() => { const d = document.createElement('i'); d.style.color = 'var(--color-${name})'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`,
      );
    assert.equal(
      await page.style(`${nth(3)} .pd-board-spin`, "border-right-color"),
      await token("mention-text"),
      theme,
    );
    assert.equal(
      await page.style(`${nth(4)} .pd-board-spin`, "border-right-color"),
      await token("brand-text"),
      theme,
    );
  }
});

test("a tab's tooltip adds its status word to the title, which the tab and its close button keep as it is", async () => {
  await open(signed({ status: "verify" }, {}));
  assert.deepEqual(await all(TAB, "el.title"), [`${TITLES[0]} · To verify`, TITLES[1]]);
  assert.deepEqual(await all(TAB, "el.textContent"), TITLES.slice(0, 2));
  assert.deepEqual(
    await all(`${ITEM} button`, "el.getAttribute('aria-label')"),
    TITLES.slice(0, 2).map((title) => `Close ${title}`),
  );
});

test("a title that does not fit is cut at its end and the dot stays", async () => {
  const list = listOf(2, 0, [1]);
  list.tabs[1] = { id: 12, title: "A very long title of a thread ".repeat(5), mark: "unread" };
  await open(list);
  const title = `${nth(1)} .pd-strip-title`;
  assert.equal(await one(title, "getComputedStyle(el).textOverflow"), "ellipsis");
  assert.equal(await one(title, "el.scrollWidth > el.clientWidth"), true, "cut");
  assert.equal(
    await one(`${nth(1)} .pd-dot`, "el.getBoundingClientRect().width"),
    7,
    "the dot keeps its size",
  );
  assert.equal(
    await one(
      `${nth(1)} .pd-dot`,
      "el.getBoundingClientRect().left < document.querySelector(" +
        literal(title) +
        ").getBoundingClientRect().left",
    ),
    true,
  );
  assert.equal(
    await one(`${nth(0)} .pd-strip-title`, "el.scrollWidth > el.clientWidth"),
    false,
    "a short one is whole",
  );
});

const LONG = "Issue 597, 586, 577, 609 · Security advisories opened";
const widths = () => all<number>(ITEM, "Math.round(el.getBoundingClientRect().width)");
const cut = () => all<boolean>(".pd-strip-title", "el.scrollWidth > el.clientWidth");

test("the strip holds the traffic lights' room and drags the window, 46 points high with tabs of 40", async () => {
  await open(listOf(2, 0), 640);
  assert.equal(await one(ITEM, "el.getBoundingClientRect().left >= 80"), true, "the lights' room");
  assert.equal(
    await one(".pd-strip", "getComputedStyle(el).getPropertyValue('-webkit-app-region')"),
    "drag",
  );
  assert.equal(await one(".pd-strip", "Math.round(el.getBoundingClientRect().height)"), 46);
  assert.equal(
    await one(ITEM, "Math.round(el.getBoundingClientRect().height)"),
    40,
    "the tab's own height",
  );
  for (const selector of [ITEM, TAB, `${ITEM} button`])
    assert.equal(
      await one(selector, "getComputedStyle(el).getPropertyValue('-webkit-app-region')"),
      "no-drag",
      selector,
    );
});

test("a tab is at most 250 points wide, however much room the strip has, and a short title is not cut", async () => {
  const list = listOf(2, 0);
  list.tabs[0] = { id: 11, title: LONG, mark: "unread" };
  await open(list, 1400);
  assert.deepEqual(await widths(), [250, 250], "the same width, long title or short");
  assert.deepEqual(await cut(), [true, false], "the long one is cut, the short one whole");
});

test("a full strip shrinks every tab alike down to 180 points and no further, and the tabs that do not fit scroll", async () => {
  await open(listOf(3, 0), 640);
  const [first = 0, second = 0, third = 0] = await widths();
  assert.ok(first < 250 && first >= 180, `shrunk (${first})`);
  assert.ok(Math.abs(first - second) <= 1 && Math.abs(second - third) <= 1, "alike");
  await open(listOf(8, 0), 640);
  assert.deepEqual(await widths(), Array(8).fill(180), "the least");
  assert.equal(await one(TABS, "el.scrollWidth > el.clientWidth"), true, "the strip scrolls");
});

test("no scrollbar is drawn, however many tabs do not fit, and the wheel and a trackpad's sideways turn move the tabs", async () => {
  await open(listOf(8, 0), 640);
  // The button takes its room from the tabs and the strip brings the shown one back into view once: the wheel comes after that.
  await settled();
  assert.equal(await one(TABS, "getComputedStyle(el).overflowX"), "hidden", "no bar to draw");
  assert.equal(await one(TABS, "el.scrollWidth > el.clientWidth"), true, "and tabs out of view");
  const turn = (deltaX: number, deltaY: number) =>
    page.eval(
      `document.querySelector(${literal(TABS)}).dispatchEvent(new WheelEvent("wheel", { deltaX: ${deltaX}, deltaY: ${deltaY}, bubbles: true }))`,
    );
  await turn(0, 60);
  await page.until(`document.querySelector(${literal(TABS)}).scrollLeft === 60`);
  await turn(-40, 3);
  await page.until(`document.querySelector(${literal(TABS)}).scrollLeft === 20`);
});

/** The count and the ids of the tabs that are not wholly in view, as the page's own list takes them. */
const outOfView = () =>
  page.eval<number[]>(`(() => {
    const box = document.querySelector(${literal(TABS)}).getBoundingClientRect();
    return [...document.querySelectorAll(${literal(ITEM)})].flatMap((el) => {
      const { left, right } = el.getBoundingClientRect();
      return left < box.left - 1 || right > box.right + 1 ? [Number(el.querySelector('[role="tab"]').dataset.id)] : [];
    });
  })()`);
const MORE = ".pd-strip-more";
/** The tabs out of view once the button has taken its room from the tabs and the count it shows has caught up. */
const settled = async () => {
  await waitFor("the count of the tabs out of view", async () => {
    const now = await outOfView();
    return (
      now.length > 0 &&
      (await one(MORE, "el.getAttribute('aria-label')")) ===
        `${now.length} more ${now.length === 1 ? "thread" : "threads"}`
    );
  });
  // The strip's resize observer, which brings the shown tab back into view, answers the button's room a frame after the count: a turn of
  // the wheel before it would be undone.
  await frames(page);
  return outOfView();
};

test("a button after the tabs appears only while some do not fit, and says how many", async () => {
  await open(listOf(2, 0), 1000);
  assert.equal(await page.eval(`document.querySelector(${literal(MORE)}) === null`), true);
  await open(listOf(8, 0), 640);
  // The button takes room from the tabs, which cuts one more: the count settles on what is out of view then.
  const hidden = await settled();
  assert.ok(hidden.length > 0 && hidden.length < 8, `some are cut (${hidden})`);
  assert.equal(await one(MORE, "el.getAttribute('aria-haspopup')"), "menu");
  assert.equal(
    await one(MORE, "getComputedStyle(el).getPropertyValue('-webkit-app-region')"),
    "no-drag",
  );
  // Scrolled to the end, the first ones are the hidden ones, and the shown tab no longer is.
  await tell(listOf(8, 7));
  await page.until(`document.querySelector(${literal(MORE)}) !== null`);
  assert.ok(!(await outOfView()).includes(18), "the shown tab is in view");
  // Room again: the button goes.
  await open(listOf(6, 0), 1300);
  await page.until(`document.querySelector(${literal(MORE)}) === null`);
});

test("the button's menu lists the tabs out of view, the ones that need the owner led by a dot, and a choice selects it", async () => {
  await open(listOf(8, 0, [6], [7]), 640);
  const hidden = await settled();
  await page.set({ popMenu: String(hidden[0]) });
  await page.click(MORE);
  await waitFor("the menu is asked for", async () => (await asked("popMenu")).length > 0);
  const [call] = await asked("popMenu");
  const { items, at } = call as {
    items: { is: string; id: string; label: string }[];
    at: { x: number; y: number };
  };
  assert.deepEqual(
    items.map(({ id }) => Number(id)),
    hidden,
    "the tabs out of view, in order",
  );
  const labelOf = (id: number) => items.find((item) => Number(item.id) === id)?.label;
  assert.equal(
    labelOf(hidden[0] as number),
    `${TITLES[(hidden[0] as number) - 11] ?? `Thread ${(hidden[0] as number) - 10}`}`,
  );
  for (const id of [17, 18])
    if (hidden.includes(id)) assert.match(labelOf(id) ?? "", /^● /, `tab ${id}`);
  const box = await one<{ x: number; y: number }>(
    MORE,
    "({ x: Math.round(el.getBoundingClientRect().left), y: Math.round(el.getBoundingClientRect().bottom) })",
  );
  assert.deepEqual(at, box, "under the button");
  await waitFor("the tab chosen is selected", async () => (await asked("selectTab")).length > 0);
  assert.deepEqual(await asked("selectTab"), [{ id: hidden[0] }], "the tab chosen is selected");
});

test("a menu entry adds the status word, and cuts the title so that the word stays within the limit", async () => {
  const list = listOf(8, 0);
  const long = "A very long title of a thread ".repeat(5);
  list.tabs[6] = { id: 17, title: long, status: "publish", work: "running" };
  list.tabs[7] = { id: 18, title: long, status: "verify", mark: "waiting" };
  list.tabs[5] = { id: 16, title: "Short", status: "done" };
  await open(list, 640);
  await settled();
  await page.click(MORE);
  await waitFor("the menu is asked for", async () => (await asked("popMenu")).length > 0);
  const [call] = await asked("popMenu");
  const { items } = call as { items: { id: string; label: string }[] };
  const labelOf = (id: number) => items.find((item) => Number(item.id) === id)?.label ?? "";
  assert.equal(labelOf(16), "Short · Done");
  for (const [id, lead, word] of [
    [17, "", " · To publish"],
    [18, "● ", " · To verify"],
  ] as const) {
    const label = labelOf(id);
    assert.ok(label.startsWith(`${lead}A very long`), label);
    assert.ok(label.endsWith(`…${word}`), label);
    // The dot's room is kept whether the entry has one or not.
    assert.equal([...label].length - lead.length, MAX_LABEL - 2, label);
  }
});

test("work and status put no dot on the button of the tabs out of view", async () => {
  const list = listOf(8, 0);
  list.tabs[6] = { id: 17, title: "Seven", work: "running" };
  list.tabs[7] = { id: 18, title: "Eight", status: "verify" };
  await open(list, 640);
  await settled();
  assert.equal(await page.eval(`document.querySelector(${literal(`${MORE} .pd-dot`)})`), null);
});

test("a menu that chooses nothing gives the keys back to the shown tab", async () => {
  await open(listOf(8, 2), 640);
  await settled();
  await page.set({ popMenu: null });
  await page.click(MORE);
  await waitFor("the shown tab is asked for", async () => (await asked("selectTab")).length > 0);
  assert.deepEqual(await asked("selectTab"), [{ id: 13 }]);
});

test("a menu that chooses nothing leaves the strip where the owner scrolled it", async () => {
  await open(listOf(8, 7), 640);
  await settled();
  await page.eval(
    `document.querySelector(${literal(TABS)}).dispatchEvent(new WheelEvent("wheel", { deltaY: -2000, bubbles: true }))`,
  );
  await page.until(`document.querySelector(${literal(TABS)}).scrollLeft === 0`);
  await page.set({ popMenu: null });
  await page.click(MORE);
  await waitFor("the shown tab is asked for", async () => (await asked("selectTab")).length > 0);
  await frames(page);
  assert.equal(await one(TABS, "el.scrollLeft"), 0, "the strip stays where it was scrolled");
});

test("a menu lists at most as many tabs as the system's menu allows, and cuts a long title to its limit", async () => {
  const many = listOf(40, 0);
  // Inside the first 20 tabs out of view, so that its entry is in the menu.
  many.tabs[17] = { id: 28, title: LONG.repeat(10), mark: "waiting" };
  await open(many, 640);
  await settled();
  await page.click(MORE);
  await waitFor("the menu is asked for", async () => (await asked("popMenu")).length > 0);
  const [call] = await asked("popMenu");
  const { items } = call as { items: { id: string; label: string }[] };
  assert.equal(items.length, 20, "the system's menu holds 20");
  assert.ok(items.every(({ label }) => [...label].length <= 80));
  const long = items.find(({ id }) => id === "28");
  assert.ok(long !== undefined, `the long title is among the entries ${items.map(({ id }) => id)}`);
  assert.equal([...long.label].length, 80, "cut to the limit");
  assert.match(long.label, /^● .*…$/, "led by the dot, ended by the cut");
});

/** The id of the tab shown is in view: the strip's own box holds it whole. */
const shownInView = () =>
  page.eval<boolean>(`(() => {
    const bar = document.querySelector(${literal(TABS)}).getBoundingClientRect();
    const tab = document.querySelector(${literal(`${ITEM}[data-shown]`)}).getBoundingClientRect();
    return tab.left >= bar.left - 1 && tab.right <= bar.right + 1;
  })()`);

test("the shown tab stays in view when the window narrows", async () => {
  await open(listOf(8, 7), 900);
  assert.equal(await shownInView(), true, "in view to begin with");
  await page.resize(600, 400);
  await page.until("innerWidth === 600");
  await page.until(
    `(() => { const bar = document.querySelector(${literal(TABS)}).getBoundingClientRect(); const tab = document.querySelector(${literal(`${ITEM}[data-shown]`)}).getBoundingClientRect(); return tab.left >= bar.left - 1 && tab.right <= bar.right + 1; })()`,
  );
});

test("choosing the shown tab from the menu brings it into view when the owner has scrolled away from it", async () => {
  await open(listOf(8, 7), 640);
  await settled();
  await page.eval(
    `document.querySelector(${literal(TABS)}).dispatchEvent(new WheelEvent("wheel", { deltaY: -2000, bubbles: true }))`,
  );
  await page.until(`document.querySelector(${literal(TABS)}).scrollLeft === 0`);
  assert.equal(await shownInView(), false, "scrolled away from the shown tab");
  await page.set({ popMenu: "18" });
  await page.click(MORE);
  await waitFor("the shown tab is chosen", async () => (await asked("selectTab")).length > 0);
  assert.deepEqual(await asked("selectTab"), [{ id: 18 }]);
  await page.until(
    `(() => { const bar = document.querySelector(${literal(TABS)}).getBoundingClientRect(); const tab = document.querySelector(${literal(`${ITEM}[data-shown]`)}).getBoundingClientRect(); return tab.left >= bar.left - 1 && tab.right <= bar.right + 1; })()`,
  );
});

test("the same tabs in the same window show the same button, whatever came before", async () => {
  // Five tabs fit at 180 points each in 1020, but not once the button has taken its 38.
  await open(listOf(5, 0), 1020);
  const fresh = {
    more: await page.eval<boolean>(`document.querySelector(${literal(MORE)}) !== null`),
    hidden: await outOfView(),
  };
  assert.deepEqual(fresh, { more: false, hidden: [] }, "five tabs fit");
  await open(listOf(6, 0), 1020);
  await settled();
  await tell(listOf(5, 0));
  await page.until(`document.querySelector(${literal(MORE)}) === null`);
  assert.deepEqual(await outOfView(), [], "no tab is cut that has room");
});

test("the more urgent of the tabs out of view puts its dot on the button, and a button with none out of view has no dot", async () => {
  const marks = (list: TabList) => tell(list);
  await open(listOf(8, 0, [7]), 640);
  assert.equal(
    await one(`${MORE} .pd-dot`, "el.hasAttribute('data-waiting')"),
    false,
    "unread: blue",
  );
  await marks(listOf(8, 0, [7], [6]));
  await page.until(`document.querySelector(${literal(`${MORE} .pd-dot[data-waiting]`)}) !== null`);
  await marks(listOf(8, 0));
  await page.until(`document.querySelector(${literal(`${MORE} .pd-dot`)}) === null`);
});

test("a dot is blue for a reply not read and red for a request that waits, as in the channel and on the board", async () => {
  await open(listOf(3, 0, [1], [2]));
  const colour = (n: number) =>
    one<string>(`${nth(n)} .pd-dot`, "getComputedStyle(el).backgroundColor");
  const brand = await one<string>(
    ":root",
    "getComputedStyle(el).getPropertyValue('--color-brand')",
  );
  const waits = await one<string>(
    ":root",
    "getComputedStyle(el).getPropertyValue('--color-wait-text')",
  );
  assert.notEqual(await colour(1), await colour(2));
  const swatch = async (value: string) =>
    page.eval<string>(
      `(() => { const d = document.createElement('i'); d.style.color = ${literal(value.trim())}; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`,
    );
  assert.equal(await colour(1), await swatch(brand));
  assert.equal(await colour(2), await swatch(waits));
});

test("the strip scrolls and keeps the shown tab in view", async () => {
  await open(listOf(8, 0), 640);
  const inView = `(() => { const bar = document.querySelector(${literal(TABS)}).getBoundingClientRect();
    const tab = document.querySelector(${literal(`${ITEM}[data-shown]`)}).getBoundingClientRect();
    return tab.left >= bar.left - 1 && tab.right <= bar.right + 1; })()`;
  assert.equal(await page.eval(inView), true);
  await tell(listOf(8, 7));
  await page.until(inView);
  assert.equal(await one(TABS, "el.scrollLeft > 0"), true, "scrolled to the last");
  await tell(listOf(8, 3));
  await page.until(inView);
  await tell(listOf(8, 0));
  await page.until(`(${inView}) && document.querySelector(${literal(TABS)}).scrollLeft === 0`);
});

test("a click on a tab selects it and the `x` closes it, and neither asks the other", async () => {
  await open(listOf(3, 0));
  await page.click(`${nth(2)} ${TAB}`);
  assert.deepEqual(await asked("selectTab"), [{ id: 13 }]);
  await page.click(`${nth(1)} button`);
  assert.deepEqual(await asked("closeTab"), [{ id: 12 }]);
  assert.deepEqual(await asked("selectTab"), [{ id: 13 }], "the `x` does not select");
  // A thread that was selected in the main process shows at once, and the page asks nothing for it.
  await tell(listOf(3, 2));
  assert.deepEqual([(await asked("selectTab")).length, (await asked("closeTab")).length], [1, 1]);
});

test("the `x` shows on the shown tab and on a tab under the pointer, and on no other", async () => {
  await open(listOf(3, 0));
  assert.deepEqual(await all(`${ITEM} button`, "getComputedStyle(el).opacity"), ["0.75", "0", "0"]);
  const at = await one<{ x: number; y: number }>(
    nth(2),
    "({ x: el.getBoundingClientRect().left + 20, y: 16 })",
  );
  await page.mouse("move", at.x, at.y, { button: "none" });
  await page.until(
    `getComputedStyle(document.querySelector(${literal(`${nth(2)} button`)})).opacity !== "0"`,
  );
  assert.deepEqual(await all(`${ITEM} button`, "getComputedStyle(el).opacity !== '0'"), [
    true,
    false,
    true,
  ]);
  await page.mouse("move", 700, 200, { button: "none" });
});

async function focusFirst() {
  await page.eval(`document.querySelector(${literal(TAB)}).focus()`);
}
const focused = () => page.eval<string>("document.activeElement?.textContent ?? ''");

test("the arrow keys, Home and End move between the tabs, wrapping, and Enter or Space selects the one focused", async () => {
  await open(listOf(4, 1), 1000);
  await page.eval(`document.querySelector(${literal(`${ITEM}[data-shown] ${TAB}`)}).focus()`);
  assert.equal(await focused(), TITLES[1]);
  await page.press("Right");
  assert.equal(await focused(), TITLES[2]);
  assert.deepEqual(
    await all(TAB, "el.tabIndex"),
    [-1, -1, 0, -1],
    "the focus carries the Tab key's stop",
  );
  assert.deepEqual(await asked("selectTab"), [], "an arrow only moves");
  await page.press("Enter");
  assert.deepEqual(await asked("selectTab"), [{ id: 13 }]);
  await page.press("End");
  assert.equal(await focused(), TITLES[3]);
  await page.press("Right");
  assert.equal(await focused(), TITLES[0], "past the last comes the first");
  await page.press("Left");
  assert.equal(await focused(), TITLES[3], "before the first comes the last");
  await page.press("Home");
  assert.equal(await focused(), TITLES[0]);
  await page.press(" ");
  assert.deepEqual(await asked("selectTab"), [{ id: 13 }, { id: 11 }]);
  // Away from the strip the stop goes back to the shown tab.
  await page.eval("document.activeElement.blur()");
  await page.until(
    `document.querySelector(${literal(`${ITEM}[data-shown] ${TAB}`)}).tabIndex === 0`,
  );
  assert.deepEqual(await all(TAB, "el.tabIndex"), [-1, 0, -1, -1]);
  await focusFirst();
});

test("a key the strip does not own is left to the page", async () => {
  await open(listOf(2, 0));
  await focusFirst();
  await page.press("a");
  await page.press("Down");
  assert.deepEqual(await asked("selectTab"), []);
  assert.equal(await focused(), TITLES[0]);
});

test("the Tab key always has one stop in the strip: the shown tab, else the first when the list names none or the focus is on a tab that left", async () => {
  await open(listOf(3, 1));
  // A list that shows no tab, or one that is not in it.
  for (const shown of [null, 999]) {
    await page.emit("tabs:changed", { ...listOf(3, 1), shown });
    await page.until(`document.querySelectorAll(${literal(TAB)}).length === 3`);
    assert.deepEqual(await all(TAB, "el.tabIndex"), [0, -1, -1], `shown ${shown}`);
  }
  // The focus is on a tab, and the tab leaves the list: no blur reaches it, and the stop goes to the shown tab.
  await tell(listOf(3, 0));
  await page.eval(`document.querySelectorAll(${literal(TAB)})[2].focus()`);
  assert.deepEqual(await all(TAB, "el.tabIndex"), [-1, -1, 0]);
  await tell({ tabs: listOf(3, 0).tabs.slice(0, 2), shown: 11 });
  assert.deepEqual(
    await all(TAB, "el.tabIndex"),
    [0, -1],
    "the shown tab, once the tab focused is gone",
  );
});

/** The x of a point on the left or the right half of tab `n`. */
const half = (n: number, side: "left" | "right") =>
  one<number>(
    nth(n),
    `Math.round(el.getBoundingClientRect().left + el.getBoundingClientRect().width * ${side === "left" ? 0.25 : 0.75})`,
  );
const marks = () => all(ITEM, "el.dataset.drop ?? ''");
const { install: drag, start, foreign, fire } = driveDrags(() => page);

test("a tab starts a drag that carries its id as the type the strips read, and looks dragged until it ends", async () => {
  await open(listOf(3, 0));
  await drag();
  assert.equal(await one(TAB, "el.draggable"), true);
  assert.equal(
    await one(`${ITEM} button`, "el.closest('[draggable=true]') === null"),
    true,
    "the `x` is no handle",
  );
  // The type of a tab and no other: the type that names a page a drag came from is a thread page's grip's alone.
  assert.deepEqual(await start(`${nth(1)} ${TAB}`), {
    data: "12",
    effect: "move",
    types: ["application/x-pardner-tab"],
    image: null,
  });
  await page.until(`document.querySelector(${literal(nth(1))}).hasAttribute("data-dragging")`);
  assert.deepEqual(await all(ITEM, "el.hasAttribute('data-dragging')"), [false, true, false]);
  assert.equal(await one(nth(1), "getComputedStyle(el).opacity !== '1'"), true, "dimmed");
  await fire("dragend", `${nth(1)} ${TAB}`, { effect: "move" });
  assert.deepEqual(await all(ITEM, "el.hasAttribute('data-dragging')"), [false, false, false]);
});

test("a tab dropped inside its strip is moved to where the line was, and nothing is torn", async () => {
  await open(listOf(4, 0), 1000);
  await drag();
  await start(`${nth(0)} ${TAB}`);
  const x = await half(2, "right");
  const over = await fire("dragover", nth(2), { x });
  assert.deepEqual(over, { prevented: true, effect: "move" }, "the strip accepts it");
  assert.deepEqual(
    await marks(),
    ["", "", "", "before"],
    "the line is where the tab would land: before the fourth",
  );
  await fire("drop", nth(2), { x });
  assert.deepEqual(
    await asked("reorderTab"),
    [{ id: 11, index: 2 }],
    "the tab at the first place goes to the third",
  );
  assert.deepEqual(await marks(), ["", "", "", ""], "the line is gone");
  await fire("dragend", `${nth(0)} ${TAB}`, { effect: "move" });
  assert.deepEqual(await asked("tearTab"), []);
  assert.deepEqual(await asked("joinTab"), []);
  // The other way: to the left half of the second place.
  await start(`${nth(3)} ${TAB}`);
  const left = await half(1, "left");
  await fire("dragover", nth(1), { x: left });
  assert.deepEqual(await marks(), ["", "before", "", ""]);
  await fire("drop", nth(1), { x: left });
  assert.deepEqual((await asked("reorderTab")).at(-1), { id: 14, index: 1 });
  await fire("dragend", `${nth(3)} ${TAB}`, { effect: "move" });
});

test("a drop where the tab already is changes nothing, and is not a tear either", async () => {
  await open(listOf(3, 0));
  await drag();
  await start(`${nth(1)} ${TAB}`);
  // Either side of its own place is its own place.
  for (const side of ["left", "right"] as const) {
    const x = await half(1, side);
    await fire("dragover", nth(1), { x });
    assert.deepEqual(await marks(), ["", "", ""], `${side}: no line for no move`);
    assert.equal(
      (await fire("drop", nth(1), { x })).prevented,
      true,
      "taken, so that it is no tear",
    );
  }
  await fire("dragend", `${nth(1)} ${TAB}`, { effect: "move" });
  assert.deepEqual(
    [
      (await asked("reorderTab")).length,
      (await asked("tearTab")).length,
      (await asked("joinTab")).length,
    ],
    [0, 0, 0],
  );
});

test("a drop in a gap of its own strip is a reorder, at the end or in the lights' room, and not a tear", async () => {
  await open(listOf(2, 0), 800);
  await drag();
  await start(`${nth(0)} ${TAB}`);
  // Past the last tab, where only the strip is.
  await fire("dragover", ".pd-strip", { x: 790 });
  assert.deepEqual(await marks(), ["", "after"], "the line ends the list");
  assert.equal((await fire("drop", ".pd-strip", { x: 790 })).prevented, true);
  assert.deepEqual(await asked("reorderTab"), [{ id: 11, index: 1 }]);
  await fire("dragend", `${nth(0)} ${TAB}`, { effect: "move" });
  await start(`${nth(1)} ${TAB}`);
  // Over the room of the traffic lights.
  await fire("dragover", ".pd-strip", { x: 20 });
  assert.deepEqual(await marks(), ["before", ""], "the line is before the first");
  await fire("drop", ".pd-strip", { x: 20 });
  assert.deepEqual((await asked("reorderTab")).at(-1), { id: 12, index: 0 });
  await fire("dragend", `${nth(1)} ${TAB}`, { effect: "move" });
  assert.deepEqual(await asked("tearTab"), []);
});

test("a tab of another window dropped on the strip, between tabs or past them, joins it at the end", async () => {
  await open(listOf(3, 0));
  await drag();
  await foreign(TYPE, "77");
  const x = await half(0, "right");
  assert.deepEqual(await fire("dragenter", nth(0), { x }), { prevented: true, effect: "move" });
  assert.deepEqual(await fire("dragover", nth(0), { x }), { prevented: true, effect: "move" });
  assert.deepEqual(
    await marks(),
    ["", "", "after"],
    "it will be the last tab, wherever it is dropped",
  );
  await fire("drop", nth(0), { x });
  assert.deepEqual(await asked("joinTab"), [{ id: 77 }]);
  assert.deepEqual(await marks(), ["", "", ""]);
  await foreign(TYPE, "78");
  await fire("dragover", ".pd-strip", { x: 790 });
  await fire("drop", ".pd-strip", { x: 790 });
  assert.deepEqual(await asked("joinTab"), [{ id: 77 }, { id: 78 }]);
  assert.deepEqual(await asked("reorderTab"), []);
});

test("a drag that carries another type, or no id, is not taken and is left alone", async () => {
  await open(listOf(3, 0));
  await drag();
  await foreign("text/plain", "11");
  assert.deepEqual(
    await fire("dragover", nth(1), { x: 300 }),
    { prevented: false, effect: "none" },
    "not accepted: the system shows it refused",
  );
  assert.deepEqual(await marks(), ["", "", ""]);
  assert.equal((await fire("drop", nth(1), { x: 300 })).prevented, false);
  for (const payload of ["", "abc", "0", "-3", "1.5", "11 12", "1e3", "99999999999"]) {
    await foreign(TYPE, payload);
    await fire("dragover", ".pd-strip", { x: 790 });
    await fire("drop", ".pd-strip", { x: 790 });
  }
  assert.deepEqual(
    [
      (await asked("joinTab")).length,
      (await asked("reorderTab")).length,
      (await asked("tearTab")).length,
    ],
    [0, 0, 0],
  );
});

test("a tab of this strip dropped after the strip lost the drag's state takes the place under the pointer, not the end", async () => {
  await open(listOf(3, 0));
  await drag();
  // The transfer names a tab the list holds, with no `dragstart` of this page before it (the state was lost, as when the page loaded again).
  await foreign(TYPE, "13");
  const x = await half(0, "left");
  await fire("drop", nth(0), { x });
  assert.deepEqual(await asked("reorderTab"), [{ id: 13, index: 0 }]);
  assert.deepEqual(await asked("joinTab"), []);
});

test("a drag that leaves the strip takes its line away", async () => {
  await open(listOf(3, 0));
  await drag();
  await foreign(TYPE, "77");
  await fire("dragover", ".pd-strip", { x: 790 });
  assert.deepEqual(await marks(), ["", "", "after"]);
  await fire("dragleave", ".pd-strip", { x: 790 });
  assert.deepEqual(await marks(), ["", "", ""]);
});

test("a tab released over nothing is torn out at the point it was released, and one that was taken is not", async () => {
  await open(listOf(3, 1));
  await drag();
  await start(`${nth(1)} ${TAB}`);
  await fire("dragend", `${nth(1)} ${TAB}`, { effect: "none", sx: 1500, sy: 300 });
  assert.deepEqual(await asked("tearTab"), [{ id: 12, x: 1500, y: 300 }]);
  assert.deepEqual(await all(ITEM, "el.hasAttribute('data-dragging')"), [false, false, false]);
  assert.deepEqual(await marks(), ["", "", ""]);
  // One a window took has `move`, and a copy or a link is no tear either.
  for (const effect of ["move", "copy", "link"]) {
    await start(`${nth(1)} ${TAB}`);
    await fire("dragend", `${nth(1)} ${TAB}`, { effect, sx: 1500, sy: 300 });
  }
  assert.equal((await asked("tearTab")).length, 1);
  // A point left of or above the screen's origin is a point of another display.
  await start(`${nth(0)} ${TAB}`);
  await fire("dragend", `${nth(0)} ${TAB}`, { effect: "none", sx: -300, sy: -40 });
  assert.deepEqual((await asked("tearTab")).at(-1), { id: 11, x: -300, y: -40 });
});

test("a drag that ends with no request of its own asks for the tab shown, so that the keys leave the strip; one that sent a request asks for nothing more", async () => {
  await open(listOf(3, 2));
  await drag();
  const tab = `${nth(0)} ${TAB}`;
  const shown = [{ id: 13 }];
  // Dropped back in its own place: the strip took the drop and asked for nothing.
  await start(tab);
  const x = await half(0, "left");
  await fire("dragover", nth(0), { x });
  await fire("drop", nth(0), { x });
  assert.deepEqual(await asked("reorderTab"), []);
  await fire("dragend", tab, { effect: "move" });
  assert.deepEqual(await asked("selectTab"), shown, "a drop in place");
  // A window's own page, a composer, took the drop: the effect is not "none" and the strip saw no drop.
  for (const effect of ["move", "copy", "link"]) {
    await start(tab);
    await fire("dragend", tab, { effect });
  }
  assert.equal((await asked("selectTab")).length, 4, "a drop a composer took, in each effect");
  assert.deepEqual((await asked("selectTab")).at(-1), shown[0]);
  assert.deepEqual(await asked("tearTab"), []);
  // A move asked for already focuses: nothing more is sent, for this drag or the next.
  await start(tab);
  const right = await half(1, "right");
  await fire("dragover", nth(1), { x: right });
  await fire("drop", nth(1), { x: right });
  assert.deepEqual(await asked("reorderTab"), [{ id: 11, index: 1 }]);
  await fire("dragend", tab, { effect: "move" });
  assert.equal((await asked("selectTab")).length, 4, "a reorder was the request");
  await start(tab);
  await fire("dragend", tab, { effect: "move" });
  assert.equal((await asked("selectTab")).length, 5, "the next drag is its own");
  // A tear is the request of a drag released over nothing, and asks for no select.
  await start(tab);
  await fire("dragend", tab, { effect: "none", sx: 1500, sy: 300 });
  assert.equal((await asked("tearTab")).length, 1);
  assert.equal((await asked("selectTab")).length, 5);
});

test("a tab that left the list during its drag does not stay the strip's own: a tab of another window is then a join, also once the tab is back", async () => {
  await open(listOf(3, 0));
  await drag();
  await start(`${nth(1)} ${TAB}`);
  // The main process moved it away (a join in another window): no `dragend` reaches a tab that is gone.
  await tell({ tabs: listOf(3, 0).tabs.filter((tab) => tab.id !== 12), shown: 11 });
  await foreign(TYPE, "12");
  await fire("dragover", ".pd-strip", { x: 100 });
  assert.deepEqual(await marks(), ["", "after"], "it comes back as a join, at the end");
  await fire("drop", ".pd-strip", { x: 100 });
  assert.deepEqual(await asked("joinTab"), [{ id: 12 }]);
  assert.deepEqual(await asked("reorderTab"), []);
  // It is in the list again, and the strip has forgotten the drag: another window's tab is a join at the end, not a move among the tabs.
  await tell(listOf(3, 0));
  await foreign(TYPE, "99");
  await fire("dragover", ".pd-strip", { x: 100 });
  assert.deepEqual(await marks(), ["", "", "after"]);
});

test("the wheel moves the tabs sideways when they do not fit", async () => {
  await open(listOf(8, 0), 640);
  // The button takes its room from the tabs and the strip brings the shown one back into view once: the wheel comes after that.
  await settled();
  assert.equal(await one(TABS, "el.scrollLeft"), 0);
  // The system's wheel: a negative `deltaY` turns the page down.
  await page.wheel(300, 16, -120);
  await page.until(`document.querySelector(${literal(TABS)}).scrollLeft > 0`);
  await page.wheel(300, 16, 600);
  await page.until(`document.querySelector(${literal(TABS)}).scrollLeft === 0`);
});

/** The value a property takes from tokens: the probe's style resolves `var()` as the page does. */
const token = (property: string, value: string) =>
  page.eval<string>(
    `(() => { const probe = document.body.appendChild(document.createElement("i"));
      probe.style.setProperty(${literal(property)}, ${literal(value)});
      const got = getComputedStyle(probe).getPropertyValue(${literal(property)}); probe.remove(); return got; })()`,
  );
const style = (selector: string, property: string) =>
  one<string>(selector, `getComputedStyle(el).getPropertyValue(${literal(property)})`);

for (const theme of ["light", "dark"]) {
  test(`${theme}: the shown tab has the page's colour under a bar, in the text colour and semibold, with two feet; the others are muted and plain, on the strip's own ground`, async () => {
    await open(listOf(3, 1, [0, 1]), 800, theme);
    const shown = `${nth(1)}`;
    const other = `${nth(2)}`;
    assert.equal(
      await style(shown, "background-color"),
      await token("background-color", "var(--color-panel)"),
      "joined to the page below",
    );
    assert.equal(
      await style(shown, "box-shadow"),
      await token("box-shadow", "inset 0 2px 0 var(--color-strip-bar)"),
      "a 2 point bar on the top edge",
    );
    assert.equal(
      await style(`${shown} ${TAB}`, "color"),
      await token("color", "var(--color-text)"),
    );
    assert.equal(await style(`${shown} ${TAB}`, "font-weight"), "600");
    assert.equal(await style(other, "background-color"), "rgba(0, 0, 0, 0)");
    assert.equal(await style(other, "box-shadow"), "none");
    assert.equal(
      await style(`${other} ${TAB}`, "color"),
      await token("color", "var(--color-muted)"),
    );
    assert.equal(await style(`${other} ${TAB}`, "font-weight"), "400");
    assert.equal(
      await style(`${nth(0)} .pd-dot`, "background-color"),
      await token("background-color", "var(--color-brand)"),
    );
    assert.deepEqual(
      await all(`${ITEM} .pd-strip-foot[data-side="left"]`, "getComputedStyle(el).display"),
      ["none", "block", "none"],
      "the feet are the shown tab's",
    );
    // The strip stands a step apart from the page, which is what tells the shown tab from the rest.
    const strip = await style(".pd-strip", "background-color");
    assert.equal(strip, await token("background-color", "var(--color-strip)"));
    assert.notEqual(strip, await token("background-color", "var(--color-panel)"));
    // The bar is the brand colour in the light theme and the colour of the bot's mention in the dark one.
    assert.equal(
      await token("background-color", "var(--color-strip-bar)"),
      await token(
        "background-color",
        theme === "light" ? "var(--color-brand)" : "var(--color-mention-text)",
      ),
    );
    // The tokens are the theme's: the dark ones are not the light ones.
    assert.equal(
      (await token("color", "var(--color-text)")) === "rgb(31, 37, 48)",
      theme === "light",
    );
  });
}

test("a tab under the pointer that is not the shown one takes the hover fill and keeps its muted title", async () => {
  await open(listOf(3, 0));
  const at = await one<{ x: number }>(nth(2), "({ x: el.getBoundingClientRect().left + 40 })");
  await page.mouse("move", at.x, 16, { button: "none" });
  await page.until(
    `getComputedStyle(document.querySelector(${literal(nth(2))})).backgroundColor !== "rgba(0, 0, 0, 0)"`,
  );
  assert.equal(
    await style(nth(2), "background-color"),
    await token("background-color", "var(--color-hover)"),
  );
  assert.equal(
    await style(`${nth(2)} ${TAB}`, "color"),
    await token("color", "var(--color-muted)"),
  );
  await page.mouse("move", 700, 200, { button: "none" });
  await frames(page);
});

test("the strip draws nothing for a window of fewer than two tabs: it is under the thread's view, and no reader of the page should meet it", async () => {
  await page.load("index.html", FIXTURES, { kind: "thread-frame" });
  for (const list of [{ tabs: [], shown: null }, listOf(1, 0)]) {
    await page.emit("tabs:changed", list);
    await frames(page);
    assert.equal(await page.eval("document.getElementById('root').childElementCount"), 0);
  }
  await tell(listOf(2, 0));
  await page.emit("tabs:changed", listOf(1, 0));
  await page.until("document.getElementById('root').childElementCount === 0");
});
