/**
 * The thread's own search (#110, W4) on the app's own page: the magnifier in the Thread tab's head opens a field row under it, the field is a field of one scope over the same store
 * as the top bar's, its list is drawn in the panel, the top bar's field and this one never both hold a search, the search ends with its thread, and a result opened from its list
 * reveals the row in the panel it is in. A synthetic input does not go through drag regions: the regions are asserted by computed value. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fromHex, type Hex } from "../../../desktop/pages/shared/reading/ids.ts";
import type { Fixtures } from "../fake-host.ts";
import { delivered as deliver, row as viewOf } from "../reading/history-rig.ts";
import { linkEvents } from "../reading/sidebar-link.ts";
import { A, ALICE, B, cand, done, found, nameOf } from "../search/rig.ts";
import { focusOn } from "./components.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import { barInput } from "./search-ids.ts";
import { calls, devices, frames, names, open, openedOn, paired, tell } from "./shell.ts";
import { waitFor } from "./wait.ts";

let page: Page;
before(async () => {
  page = await openPage({ switches: ["--force-prefers-reduced-motion"] });
});
after(() => page.close());

const BOT = 3;
/** Two threads of the channel A, rooted at 2 and at 90. */
const ROOT = { device: ALICE, name: nameOf(2) };
const ROOT_KEY = `${ALICE}${nameOf(2)}`;
const SECOND_KEY = `${ALICE}${nameOf(90)}`;
const REPLIES = Array.from({ length: 57 }, (_, at) => at + 4);

/** A message of a thread as the link delivers it, named as the candidate of its position names it. */
const threaded = (position: number, over: Parameters<typeof viewOf>[2], channel: Hex = A) => ({
  ...viewOf(channel, position, over),
  name: fromHex(nameOf(position)),
});
const views = () => [
  threaded(2, { kind: 2, to: BOT, content: { text: "begin work" } }),
  threaded(3, { kind: 3, sender: BOT, re: ROOT, thread: ROOT, content: {} }),
  ...REPLIES.map((p) =>
    threaded(p, { kind: 2, to: BOT, thread: ROOT, content: { text: `alpha reply ${p}` } }),
  ),
  threaded(90, { kind: 2, to: BOT, content: { text: "another session" } }),
  threaded(91, {
    kind: 3,
    sender: BOT,
    re: { device: ALICE, name: nameOf(90) },
    thread: { device: ALICE, name: nameOf(90) },
    content: {},
  }),
];
const SEARCH: Fixtures = {
  searchCandidates: {
    is: "candidates",
    list: REPLIES.toReversed().map((p) => cand(p, { channel: A, kind: 2, thread: ROOT })),
  },
  searchOpen: { is: "asked" },
  searchStop: undefined,
};

const THREAD = '#pd-panel [data-side="thread"]';
const MAGNIFIER = `${THREAD} [aria-label="Search in this thread"]`;
const ROW = `${THREAD} .pd-thread-search`;
const INPUT = `${ROW} input[role=combobox]`;
const DROP = `${ROW} .pd-search-drop`;
const BAR_DROP = ".pd-bar .pd-search-drop";
const LIST = `${THREAD} .pd-list`;
/** The thread's rows on screen: while the search list shows they are kept, with no height. */
const ROWS_SHOWN = `${LIST}:not(.pd-list-kept)`;
const RESULTS = `${THREAD} .pd-results`;
const TOP_FIELD = ".pd-bar input[role=combobox]";

let event: ReturnType<typeof linkEvents>;

/** The page paired and drawn, the channel A shown with the thread rooted at 2 open in the side column. */
async function ready(width = 1440, height = 900) {
  told = 0;
  await open(page, { ...SEARCH, ...openedOn(A) });
  await page.resize(width, height);
  await paired(page, devices());
  event = linkEvents();
  await tell(
    page,
    event({ is: "add", channel: A }),
    event({ is: "add", channel: B }),
    names([
      [A, "dev"],
      [B, "ops"],
    ]),
    event({ is: "startEnded" }),
    deliver(...views()),
  );
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await reopen({ channel: A, thread: ROOT_KEY });
  await page.until(`document.querySelector(${literal(LIST)}) !== null`);
}

/** The window opened again on `content`: the page reads it once the main process says it changed. */
async function reopen(content: { channel: string; thread?: string }) {
  const before = (await calls(page, "windowContent")).length;
  await page.set({ windowContent: { kind: "main", ...content } });
  await page.emit("window:content-changed", undefined);
  await waitFor(
    "the content read",
    async () => (await calls(page, "windowContent")).length > before,
  );
  await frames(page);
}

const has = (selector: string) =>
  page.eval<boolean>(`document.querySelector(${literal(selector)}) !== null`);
const text = (selector: string) =>
  page.eval<string>(`document.querySelector(${literal(selector)})?.textContent ?? ""`);
const count = (selector: string) =>
  page.eval<number>(`document.querySelectorAll(${literal(selector)}).length`);
const lists = async () => (await calls(page, "searchCandidates")) as { scope: { is: string } }[];
const opens = async () =>
  (await calls(page, "searchOpen")) as { run: number; positions: number[] }[];
const stops = async () => (await calls(page, "searchStop")).length;

/** Opens the field row with the magnifier and waits for the keyboard to be in its input. */
async function openRow() {
  await page.click(MAGNIFIER);
  await page.until(`document.querySelector(${literal(INPUT)}) === document.activeElement`);
}

/** The batches of the link the test has answered. */
let told = 0;

/** Tells the batch the last run asked for: each message holds `words`, and the run ends. */
async function answer(finish = true) {
  const { run, positions } = (await opens()).at(-1) as { run: number; positions: number[] };
  told = (await opens()).length;
  await tell(
    page,
    ...positions.map(
      (p) =>
        ({
          is: "found",
          value: found(run, p, JSON.stringify({ text: `alpha beta gamma reply ${p}` })),
        }) as const,
    ),
    ...(finish ? [{ is: "found", value: done(run) } as const] : []),
  );
}

/**
 * Types in the focused field and lets the link answer what the run asks, until the dropdown holds matches. A run after the first finds the texts in the cache and asks nothing,
 * so what is waited for is the matches.
 */
async function ask(words = "alpha", drop = DROP, finish = true) {
  await page.type(words);
  await waitFor("the run's matches", async () => {
    if ((await opens()).length > told) await answer(finish);
    return page.eval<boolean>(
      `document.querySelector(${literal(`${drop} [data-result]`)}) !== null`,
    );
  });
}

/** The list of the thread's results is drawn in the panel. */
async function list(words = "alpha") {
  await openRow();
  await ask(words);
  await page.press("Return");
  await page.until(`document.querySelector(${literal(RESULTS)}) !== null`);
}

test("a magnifier in the Thread tab's head opens a field row with the keyboard in it, its chip `in this thread` and no ⌘F hint", async () => {
  await ready();
  assert.equal(await page.text(MAGNIFIER), "");
  assert.equal(
    await page.eval(`document.querySelector(${literal(MAGNIFIER)}).getAttribute("aria-pressed")`),
    "false",
  );
  assert.equal(await has(ROW), false, "no row until the magnifier is pressed");
  await openRow();
  assert.equal(await text(`${ROW} .pd-search-chip`), "in this thread");
  assert.equal(
    await count(`${ROW} .pd-search-chip button`),
    0,
    "a field of one scope has no cross to widen",
  );
  assert.equal(await count(`${ROW} .pd-search-hint`), 0);
  assert.equal(await page.eval(`document.querySelector(${literal(INPUT)}).placeholder`), "Search");
  assert.equal(
    await page.eval(`document.querySelector(${literal(INPUT)}).getAttribute("aria-label")`),
    "Search in this thread",
  );
  const zone = await page.eval<{ width: number }>(
    `document.querySelector(${literal(`${ROW} .pd-search-zone`)}).getBoundingClientRect().toJSON()`,
  );
  assert.ok(
    zone.width > 150,
    `the field takes the row's width beside the close button (${zone.width})`,
  );
  assert.equal(
    await page.eval(`document.querySelector(${literal(MAGNIFIER)}).getAttribute("aria-pressed")`),
    "true",
  );
  assert.equal(await has(`${THREAD} .pd-list`), true, "the thread's rows stay under the row");
  assert.equal(
    await page.eval(`document.querySelector(${literal(TOP_FIELD)}) === document.activeElement`),
    false,
  );
});

test("the magnifier is of the Thread tab alone: the Files tab has none, and ends the thread's search", async () => {
  await ready();
  await list();
  await page.click('.pd-channel-header [aria-label="Files on the bot machine"]');
  await page.until(`document.querySelector('#pd-panel [data-side="files"]') !== null`);
  assert.equal(
    await count(`#pd-panel [data-side="files"] [aria-label="Search in this thread"]`),
    0,
  );
  assert.equal(await has(ROW), false, "the row went with the tab over it");
  assert.equal(await has(RESULTS), false);
  await waitFor("the run stopped", async () => (await stops()) > 0);
  await page.click('#pd-panel .pd-selector button[aria-pressed="false"]');
});

test("a run of the thread's field is scoped to the thread, its dropdown has no scope row, and Return draws the list in the panel", async () => {
  await ready();
  await openRow();
  await ask();
  assert.equal((await lists()).at(-1)?.scope.is, "thread");
  assert.equal(
    await count(`${DROP} [role=option]:not([data-result]):not([data-all])`),
    0,
    "no scope row to pick",
  );
  assert.match(await text(`${DROP} [data-all]`), /^Show all 57 results in this thread/);
  await page.press("Return");
  await page.until(`document.querySelector(${literal(RESULTS)}) !== null`);
  assert.equal(await count(`${THREAD} .pd-result`), 57);
  assert.equal(await text(`${RESULTS} [role=status]`), "57 results in this thread");
  assert.equal(await has(ROWS_SHOWN), false, "the thread's rows give way to the list");
  assert.equal(await has(LIST), true, "and are kept for the way back");
  assert.equal(
    await has("#pd-conversation .pd-results"),
    false,
    "and the centre column keeps its messages",
  );
  assert.equal(await has(ROW), true, "the field row stays");
  assert.equal(
    await has(`${THREAD} .pd-composer-field`),
    true,
    "so does the composer under the list",
  );
});

test("the top bar's field leaves when the thread's field starts a run, and the row closes when the top bar starts one", async () => {
  await ready();
  await page.emit("window:find", undefined);
  await focusOn(page, await barInput(page));
  await ask("alpha", BAR_DROP);
  assert.equal(await page.eval(`document.querySelector(${literal(TOP_FIELD)}).value`), "alpha");
  await openRow();
  await ask("beta");
  assert.equal(
    await page.eval(`document.querySelector(${literal(TOP_FIELD)}).value`),
    "",
    "the top bar shows no text nothing searches",
  );
  assert.equal(await has(".pd-bar .pd-search-drop"), false);
  await page.press("Escape");
  await page.press("Escape");
  await page.until(`document.querySelector(${literal(ROW)}) === null`);
  // The top bar's run closes the thread's row.
  await openRow();
  await page.emit("window:find", undefined);
  await focusOn(page, await barInput(page));
  await ask("gamma", BAR_DROP);
  assert.equal(await has(ROW), false, "the thread's row went when the top bar searched");
  assert.equal(
    await has(".pd-bar .pd-search-drop"),
    true,
    "and the top bar's dropdown is the one open",
  );
});

test("⌘F goes to the top bar's field alone, with the thread's row open", async () => {
  await ready();
  await openRow();
  await page.emit("window:find", undefined);
  await focusOn(page, await barInput(page));
  assert.equal(await has(ROW), true, "the row stays: no run of the top bar has started");
});

test("no id is on the page twice with both fields mounted, and each input names its own list", async () => {
  await ready();
  await openRow();
  await ask();
  const ids = await page.eval<string[]>(`[...document.querySelectorAll("[id]")].map((e) => e.id)`);
  assert.equal(new Set(ids).size, ids.length, "ids repeat");
  const inputs = await page.eval<{ id: string; controls: string }[]>(
    `[...document.querySelectorAll("input[role=combobox]")].map((e) => ({ id: e.id, controls: e.getAttribute("aria-controls") }))`,
  );
  assert.equal(inputs.length, 2);
  assert.notEqual(inputs[0]?.id, inputs[1]?.id);
  assert.notEqual(inputs[0]?.controls, inputs[1]?.controls);
  assert.equal(
    await page.eval(`document.getElementById(${literal(inputs[1]?.controls)}) !== null`),
    true,
    "the thread's list is the one its input controls",
  );
  const rows = await page.eval<string[]>(
    `[...document.querySelectorAll("[role=option]")].map((e) => e.id)`,
  );
  assert.equal(new Set(rows).size, rows.length);
  assert.ok(rows.length > 0);
  assert.ok(
    rows.every((id) => id.startsWith(inputs[1]?.id ?? "?")),
    "the rows of a field's list are named from the field's own id",
  );
});

test("the dropdown is over the thread's rows, takes the pointer, and the bar and the header are no drag region while it is open", async () => {
  await ready();
  await openRow();
  await ask();
  assert.equal(await page.style(DROP, "app-region"), "no-drag");
  const covered = await page.eval<boolean>(`(() => {
    const row = document.querySelector(${literal(`${DROP} [data-result]`)});
    const box = row.getBoundingClientRect();
    return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest("[data-result]") === row;
  })()`);
  assert.equal(covered, true, "the row is what the pointer finds");
  assert.equal(await page.style("#pd-bar", "app-region"), "no-drag");
  assert.equal(await page.style("#pd-header", "app-region"), "no-drag");
  await page.press("Escape");
  await page.until(`document.querySelector(${literal(DROP)}) === null`);
  assert.equal(await page.style("#pd-bar", "app-region"), "drag", "the bar moves the window again");
});

test("another thread opening ends the thread's search: its row, its list and its run", async () => {
  await ready();
  await list();
  const before = await stops();
  await reopen({ channel: A, thread: SECOND_KEY });
  await page.until(`document.querySelector(${literal(ROW)}) === null`);
  assert.equal(await has(RESULTS), false);
  await waitFor("the run stopped", async () => (await stops()) > before);
  await openRow();
  assert.equal(await text(`${ROW} .pd-search-chip`), "in this thread");
  assert.equal(
    await page.eval(`document.querySelector(${literal(INPUT)}).value`),
    "",
    "the second thread's field starts empty",
  );
});

test("closing the panel ends the thread's search", async () => {
  await ready();
  await list();
  const before = await stops();
  await page.click('#pd-panel [aria-label="Close the panel"]');
  await page.until(
    `document.querySelector("#pd-panel") === null || document.querySelector(${literal(THREAD)}) === null`,
  );
  await waitFor("the run stopped", async () => (await stops()) > before);
});

test("the top bar's `in this thread` row draws the list in the panel", async () => {
  await ready();
  await page.emit("window:find", undefined);
  await focusOn(page, await barInput(page));
  await ask("alpha", BAR_DROP);
  await page.until(`document.querySelectorAll(".pd-bar .pd-search-row").length > 2`);
  await page.eval(
    `[...document.querySelectorAll(".pd-bar .pd-search-row")].find((r) => r.textContent.startsWith("Search in this thread")).click()`,
  );
  await page.until(`document.querySelector(${literal(RESULTS)}) !== null`);
  assert.equal(await has("#pd-conversation .pd-results"), false);
});

test("a result opened from the thread's list reveals its row in the panel it is in, marked, with the field row kept", async () => {
  // A low window: the rows after the hit fill more than the list, so that it can stand at the top.
  await ready(1440, 600);
  await list();
  await page.eval(
    `document.querySelector(${literal(`${THREAD} .pd-result[data-position="12"]`)}).click()`,
  );
  await page.until(`document.querySelector(${literal(RESULTS)}) === null`);
  await waitFor(
    "row m12 at the top of the thread's list and marked",
    async () =>
      page.eval<boolean>(`(() => {
        const list = document.querySelector(${literal(LIST)});
        const row = list?.querySelector('[data-row="m12"]');
        return row !== null && row !== undefined && row.classList.contains("pd-found") &&
          Math.abs(row.getBoundingClientRect().top - list.getBoundingClientRect().top) <= 1;
      })()`),
    15_000,
  );
  assert.equal(await has(ROW), true, "the row stays");
  assert.equal(await page.eval(`document.querySelector(${literal(INPUT)}).value`), "alpha");
  assert.equal(
    await has(".pd-results-back"),
    false,
    "no `← Results`: Return in the field shows the list again",
  );
  assert.equal(await page.text("#pd-header h1"), "#dev");
  // Return in the field shows the list again.
  await page.eval(`document.querySelector(${literal(INPUT)}).focus()`);
  await page.press("Return");
  await page.until(`document.querySelector(${literal(RESULTS)}) !== null`);
});

test("the row's close button ends the thread's search: the row, the list and the run", async () => {
  await ready();
  await list();
  const before = await stops();
  await page.click(`${ROW} [aria-label="Close the search"]`);
  await page.until(`document.querySelector(${literal(ROW)}) === null`);
  assert.equal(await has(RESULTS), false);
  assert.equal(await has(ROWS_SHOWN), true, "the thread's rows are back");
  await waitFor("the run stopped", async () => (await stops()) > before);
  assert.equal(
    await page.eval(`document.querySelector(${literal(MAGNIFIER)}).getAttribute("aria-pressed")`),
    "false",
  );
});

test("while the run goes the list counts what it has found in this thread, above the line that says it goes on", async () => {
  await ready();
  await openRow();
  await ask("alpha", DROP, false);
  await page.press("Return");
  await page.until(`document.querySelector(${literal(RESULTS)}) !== null`);
  const lines = await page.eval<string[]>(
    `[...document.querySelectorAll(${literal(`${RESULTS} [role=status] p`)})].map((p) => p.textContent)`,
  );
  assert.deepEqual(lines, ["57 results in this thread", "Searching older messages…"]);
});

test("the top bar offers no `in this thread` row while Files covers the thread", async () => {
  await ready();
  await page.click('.pd-channel-header [aria-label="Files on the bot machine"]');
  await page.until(`document.querySelector('#pd-panel [data-side="files"]') !== null`);
  await page.emit("window:find", undefined);
  await focusOn(page, await barInput(page));
  await page.type("alpha");
  await page.until(`document.querySelectorAll(".pd-bar .pd-search-row").length > 0`);
  const rows = await page.eval<string[]>(
    `[...document.querySelectorAll(".pd-bar .pd-search-row")].map((r) => r.textContent)`,
  );
  assert.equal(
    rows.some((row) => row.startsWith("Search in this thread")),
    false,
  );
  assert.equal(
    rows.some((row) => row.startsWith("Search in #dev")),
    true,
    "the channel's row stays",
  );
});

/** The top bar's run `in this thread`, picked from its dropdown: the list is drawn in the panel, the thread's own row stays closed. */
async function barThreadList() {
  await page.emit("window:find", undefined);
  await focusOn(page, await barInput(page));
  await ask("alpha", BAR_DROP);
  await page.until(`document.querySelectorAll(".pd-bar .pd-search-row").length > 2`);
  await page.eval(
    `[...document.querySelectorAll(".pd-bar .pd-search-row")].find((r) => r.textContent.startsWith("Search in this thread")).click()`,
  );
  await page.until(`document.querySelector(${literal(RESULTS)}) !== null`);
}

const barValue = () => page.eval<string>(`document.querySelector(${literal(TOP_FIELD)}).value`);

test("W4 fix 1: a top bar run of the thread ends with the thread: another thread opens, Return in the top bar draws nothing in its panel", async () => {
  await ready();
  await barThreadList();
  await reopen({ channel: A, thread: SECOND_KEY });
  await page.until(`document.querySelector(${literal(RESULTS)}) === null`);
  assert.equal(await barValue(), "", "the top bar's search closed with the thread");
  await page.eval(`document.querySelector(${literal(TOP_FIELD)}).focus()`);
  await page.press("Return");
  await frames(page);
  await frames(page);
  assert.equal(await has(RESULTS), false, "thread 1's results are not drawn in thread 2's panel");
  assert.equal(await has(".pd-results"), false, "nor anywhere else");
});

test("W4 fix 1: a top bar run of the thread ends under Files too: Return in the top bar draws nothing in the hidden panel", async () => {
  await ready();
  await barThreadList();
  await page.click('.pd-channel-header [aria-label="Files on the bot machine"]');
  await page.until(`document.querySelector('#pd-panel [data-side="files"]') !== null`);
  assert.equal(await barValue(), "");
  await page.eval(`document.querySelector(${literal(TOP_FIELD)}).focus()`);
  await page.press("Return");
  await frames(page);
  await frames(page);
  assert.equal(await has(".pd-results"), false, "no list in a panel nobody sees");
  await page.click('#pd-panel .pd-selector button[aria-pressed="false"]');
  await page.until(`document.querySelector(${literal(ROWS_SHOWN)}) !== null`);
  assert.equal(await has(RESULTS), false, "and none when the thread comes back");
});

test("W4 fix 2: another thread opening with the row open does not move the keyboard into a field it then removes", async () => {
  await ready();
  await openRow();
  // The owner's keyboard is elsewhere (a control of the page), as after a click in the sidebar.
  await page.eval(`(() => {
    const keeper = document.createElement("button");
    keeper.id = "keeper";
    keeper.textContent = "keeper";
    document.body.append(keeper);
    keeper.focus();
    window.__focusins = [];
    document.addEventListener("focusin", (e) => window.__focusins.push(e.target.closest(".pd-thread-search") ? "thread-input" : (e.target.id || e.target.tagName)), true);
  })()`);
  await reopen({ channel: A, thread: SECOND_KEY });
  await page.until(`document.querySelector(${literal(ROW)}) === null`);
  await frames(page);
  assert.deepEqual(
    await page.eval<string[]>(`window.__focusins`),
    [],
    "no field took the keyboard",
  );
  assert.equal(await page.eval<string>(`document.activeElement.id`), "keeper");
  await page.eval(`document.getElementById("keeper").remove()`);
});

test("W4 fix 3: the row's close button over a top bar run's list in the panel takes the list and the run away", async () => {
  await ready();
  await barThreadList();
  await page.click(MAGNIFIER);
  await page.until(`document.querySelector(${literal(INPUT)}) === document.activeElement`);
  assert.equal(await has(RESULTS), true, "the top bar's list stands under the row");
  await page.click(`${ROW} [aria-label="Close the search"]`);
  await page.until(`document.querySelector(${literal(ROW)}) === null`);
  assert.equal(await has(RESULTS), false, "no list without its row");
  assert.equal(await has(ROWS_SHOWN), true, "the thread's rows are back");
  assert.equal(await barValue(), "", "the top bar's run of this thread ended with it");
});

test("W4 fix 3: Escape in the thread's field over a top bar run's list in the panel takes the list away", async () => {
  await ready();
  await barThreadList();
  await openRow();
  assert.equal(await has(RESULTS), true);
  await page.press("Escape");
  await page.until(`document.querySelector(${literal(ROW)}) === null`);
  assert.equal(await has(RESULTS), false, "no list without its row");
  assert.equal(await has(ROWS_SHOWN), true, "the thread's rows are back");
});

test("W4 fix 4: the thread's rows keep their place under the search list: closing the search leaves them where they were scrolled", async () => {
  await ready(1440, 600);
  // The reader scrolls up in two moves, as a wheel does: the list takes the first for the reader leaving its end, and follows it no more after the second.
  await page.eval(
    `(() => { const l = document.querySelector(${literal(LIST)}); l.scrollTop -= 20; })()`,
  );
  await frames(page);
  await page.eval(
    `(() => { const l = document.querySelector(${literal(LIST)}); l.scrollTop = Math.max(0, (l.scrollHeight - l.clientHeight) / 2); })()`,
  );
  await frames(page);
  const place = () =>
    page.eval<{ top: number; row: string; scrolled: number }>(`(() => {
      const list = document.querySelector(${literal(LIST)});
      const edge = list.getBoundingClientRect().top;
      const row = [...list.querySelectorAll("[data-row]")].find((r) => r.getBoundingClientRect().top >= edge);
      return { top: Math.round(row.getBoundingClientRect().top - edge), row: row.dataset.row, scrolled: Math.round(list.scrollTop) };
    })()`);
  await frames(page);
  const before = await place();
  assert.ok(before.scrolled > 100, `the reader is up in the thread (${before.scrolled})`);
  await list();
  const kept = await page.eval<{
    height: number;
    visibility: string;
    ids: number;
    distinct: number;
  }>(`(() => {
    const list = document.querySelector(${literal(LIST)});
    const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
    return { height: list.getBoundingClientRect().height, visibility: getComputedStyle(list).visibility, ids: ids.length, distinct: new Set(ids).size };
  })()`);
  assert.deepEqual(
    [kept.height, kept.visibility, kept.ids === kept.distinct],
    [0, "hidden", true],
    "kept with no height, out of the accessibility tree, and no id on the page twice",
  );
  await page.click(`${ROW} [aria-label="Close the search"]`);
  await page.until(`document.querySelector(${literal(ROWS_SHOWN)}) !== null`);
  await frames(page);
  await frames(page);
  assert.deepEqual(await place(), before, "the row the reader was at is where it was");
});
