/**
 * The full list of the message search (#110, W3a) on the app's own page: Return replaces the channel's messages and composer with the cards of the run, the header holds the
 * query, the scope chip, the From and Date chips and the close button, a click on a card leaves the list behind `← Results`, which brings back the same run, filters, results
 * and scroll. Opening the message itself is `opening.window.ts`'s. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Fixtures } from "../fake-host.ts";
import { linkEvents } from "../reading/sidebar-link.ts";
import { A, ALICE, B, cand, done, found, nameOf, say, stopped, unread } from "../search/rig.ts";
import { computed, focusOn } from "./components.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import { barInput } from "./search-ids.ts";
import { calls, choose, devices, frames, names, open, paired, tell } from "./shell.ts";
import { waitFor } from "./wait.ts";

let page: Page;
before(async () => {
  page = await openPage();
});
after(() => page.close());

/** Thirty candidates of channel A: more cards than the list shows at once. */
const COUNT = 30;
const SEARCH: Fixtures = {
  searchCandidates: {
    is: "candidates",
    list: Array.from({ length: COUNT }, (_, at) => cand(COUNT - at, { channel: A })),
  },
  searchOpen: { is: "asked" },
  searchStop: undefined,
};
/** The person's own app, which the device list names (`devices()` of the shell's helpers). */
const OWN = "02".repeat(32);
const FIELD = "input[role=combobox]";
const FROM = `.pd-results-header [data-chip="from"]`;
const DATE = `.pd-results-header [data-chip="date"]`;
const BACK = ".pd-results-back";

/** The channel changes of this page's link: `ready` makes it with the page. */
let event: ReturnType<typeof linkEvents>;

async function ready(
  width = 1440,
  height = 900,
  devices?: Parameters<typeof paired>[1],
  fixtures: Fixtures = SEARCH,
) {
  await open(page, fixtures);
  await page.resize(width, height);
  await paired(page, devices);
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
  );
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await choose(page, A);
}

const find = () => page.emit("window:find", undefined);
const lists = async () =>
  (await calls(page, "searchCandidates")) as {
    scope: { is: string };
    from: string[];
    since?: number;
  }[];
const opens = async () =>
  (await calls(page, "searchOpen")) as { run: number; positions: number[] }[];

interface Answer {
  /** The run does not end. */
  end?: boolean;
  /** How many of the messages the link could not open. */
  unread?: number;
  /** Each message runs on for several lines: the cards wrap to two lines in the least window. */
  wrap?: boolean;
}

const LONG = "a longer sentence with several words ".repeat(8);

/** Tells the batch the last run asked for: each message holds `words`, except the first `unread`, and the run ends. */
async function answer(words: string, over: Answer = {}) {
  const { run, positions } = (await opens()).at(-1) as { run: number; positions: number[] };
  await tell(
    page,
    ...positions.map(
      (p, at) =>
        ({
          is: "found",
          value:
            at < (over.unread ?? 0)
              ? unread(run, p)
              : found(run, p, say(`${words} ${over.wrap ? LONG : ""}number ${p}`)),
        }) as const,
    ),
    ...(over.end === false ? [] : [{ is: "found", value: done(run) } as const]),
  );
}

/** Types `text`, lets its run answer with messages that hold `words`, and presses Return: the list is on screen. */
async function list(text = "alpha", words = text, over: Answer & { empty?: boolean } = {}) {
  await find();
  await focusOn(page, await barInput(page));
  // Read before the text: on a slow runner the run starts, 250 ms after the last key, before `type` has answered.
  const before = (await opens()).length;
  await page.type(text);
  await waitFor("the run's batch", async () => (await opens()).length > before);
  await answer(words, over);
  await page.until(
    over.empty
      ? `document.querySelector(".pd-search-status")?.textContent.startsWith("No message")`
      : `document.querySelectorAll(".pd-search-row[data-result]").length > 0`,
  );
  await page.press("Return");
  await page.until(`document.querySelector(".pd-results") !== null`);
}

/** The channel's own list: types `query` over the channel window, lets the run of everywhere answer and picks the dropdown's channel row (`Search in #dev for: …`). */
async function channelList(query = "alpha", words = query) {
  await find();
  await focusOn(page, await barInput(page));
  await page.type(query);
  await waitFor("the run of everywhere", async () => (await opens()).length === 1);
  await answer(words);
  await page.until(`document.querySelectorAll(".pd-search-row[data-result]").length > 0`);
  assert.equal(
    await text(".pd-search-row:nth-of-type(2) .pd-search-line"),
    `Search in #dev for: ${query}`,
  );
  await page.click(".pd-search-row:nth-of-type(2)");
  // The messages the run of everywhere opened are in the cache: the channel's run needs no batch of its own.
  await page.until(`document.querySelectorAll(".pd-result").length > 0`);
}

const text = (selector: string) =>
  page.eval<string>(`document.querySelector(${literal(selector)})?.textContent ?? ""`);
const count = (selector: string) =>
  page.eval<number>(`document.querySelectorAll(${literal(selector)}).length`);
const isListed = () => page.eval<boolean>(`document.querySelector(".pd-results") !== null`);
const cards = () =>
  page.eval<number[]>(
    `[...document.querySelectorAll(".pd-result")].map((c) => Number(c.dataset.position))`,
  );
/** The position of the card at the top of the list, and how far the list is scrolled. */
const top = () =>
  page.eval<{ card: number; scrolled: number }>(`(() => {
    const list = document.querySelector(".pd-results-list");
    const t = list.getBoundingClientRect().top;
    const card = [...list.querySelectorAll(".pd-result")].find((c) => c.getBoundingClientRect().bottom > t + 0.5);
    return { card: Number(card.dataset.position), scrolled: list.scrollTop };
  })()`);
const clickCard = (position: number) =>
  page.eval(`document.querySelector('.pd-result[data-position="${position}"]').click()`);
const scrollTo = (at: number) =>
  page.eval(`(() => { document.querySelector(".pd-results-list").scrollTop = ${at}; })()`);
const menuItems = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll('[role="menuitemradio"]')].map((i) => i.lastChild.textContent)`,
  );
const menuOpen = () =>
  page.eval<boolean>(`document.querySelector(".pd-results-chip-menu") !== null`);

/** Opens the menu of a chip and chooses the entry that says `entry`. */
async function pick(chip: string, entry: string) {
  await page.click(chip);
  await page.until(`document.querySelector(".pd-results-chip-menu") !== null`);
  await page.click(
    `[role="menuitemradio"]:nth-of-type(${(await menuItems()).findIndex((item) => item.endsWith(entry)) + 1})`,
  );
  await page.until(`document.querySelector(".pd-results-chip-menu") === null`);
}

test("Return replaces the messages and the composer with the cards of the run, newest first, under a header with the query and the chips", async () => {
  await ready();
  assert.equal(await count("#pd-conversation .pd-composer"), 1);
  await list();
  assert.equal(await count("#pd-conversation .pd-composer"), 0, "the composer is gone");
  assert.equal(await count("#pd-conversation .pd-list"), 0, "so are the messages");
  assert.equal(await text("#pd-header h1"), "Results for: alpha");
  assert.deepEqual(
    await cards(),
    Array.from({ length: COUNT }, (_, at) => COUNT - at),
  );
  assert.equal(await text(".pd-results-status"), `Searched all messages · ${COUNT} results`);
  assert.equal(await text(FROM), "From: Anyone");
  assert.equal(await text(DATE), "Date: Any");
  assert.equal(await count(".pd-results-chip-scope"), 0, "everywhere has no scope chip");
  assert.ok(
    (await count("#pd-header .pd-results-chip")) >= 2,
    "the From and Date chips carry their own class",
  );
  assert.equal(
    await page.eval(
      `document.querySelector('#pd-header [aria-label="Close the search"]') !== null`,
    ),
    true,
  );
  assert.equal(await count(".pd-result-snippet mark"), COUNT);
  assert.equal(
    await page.eval(
      `[...document.querySelectorAll(".pd-result-snippet mark")].every((m) => m.textContent === "alpha")`,
    ),
    true,
  );
  const first = await page.eval<string[]>(
    `[...document.querySelector(".pd-result").querySelectorAll(".pd-result-meta span")].map((s) => s.textContent)`,
  );
  assert.deepEqual(first.slice(0, 2), ["02020202", "#dev"]);
  assert.equal(
    first[2],
    await page.eval<string>(
      `new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(${1_700_000_000_000 + COUNT * 1000})`,
    ),
  );
  assert.equal(await page.style("#pd-header", "app-region"), "drag", "the strip moves the window");
  for (const control of [FROM, DATE, '#pd-header [aria-label="Close the search"]'])
    assert.equal(await page.style(control, "app-region"), "no-drag", control);
});

test("while the run goes the list says so with a bar of the share opened, then how many it found and how many it could not search", async () => {
  await ready();
  await list("alpha", "alpha", { end: false });
  assert.equal(await text(".pd-results-status p"), "Searching older messages…");
  assert.equal(await count('.pd-results-status [role="progressbar"]'), 1);
  const share = await page.eval<number>(
    `Number(document.querySelector('[role="progressbar"]').getAttribute("aria-valuenow"))`,
  );
  assert.ok(share >= 0 && share <= 100, "a share of the candidates");
  assert.equal(await count(".pd-result"), COUNT, "the cards fill while the run goes");
  const { run } = (await opens()).at(-1) as { run: number };
  await tell(page, { is: "found", value: done(run) });
  await page.until(
    `document.querySelector(".pd-results-status").textContent.startsWith("Searched")`,
  );
  assert.equal(await count('[role="progressbar"]'), 0);
  await ready();
  await list("alpha", "alpha", { unread: 3 });
  assert.deepEqual(
    await page.eval<string[]>(
      `[...document.querySelectorAll(".pd-results-status p")].map((p) => p.textContent)`,
    ),
    [`Searched all messages · ${COUNT - 3} results`, "3 messages could not be searched"],
  );
});

test("a channel the link could not read is counted beside the messages it could not search, also when no message is listed", async () => {
  const withList = (
    found: Extract<Fixtures["searchCandidates"], { is: "candidates" }>,
  ): Fixtures => ({
    ...SEARCH,
    searchCandidates: found,
  });
  const statusLines = () =>
    page.eval<string[]>(
      `[...document.querySelectorAll(".pd-results-status p")].map((p) => p.textContent)`,
    );
  await ready(
    1440,
    900,
    undefined,
    withList({
      ...(SEARCH.searchCandidates as { is: "candidates"; list: never[] }),
      unreadable: 2,
    }),
  );
  await list("alpha", "alpha", { unread: 3 });
  assert.deepEqual(await statusLines(), [
    `Searched all messages · ${COUNT - 3} results`,
    "3 messages could not be searched",
    "2 channels could not be searched",
  ]);
  // No candidate at all: the run has no batch, and the line is still said.
  await ready(1440, 900, undefined, withList({ is: "candidates", list: [], unreadable: 1 }));
  await find();
  await focusOn(page, await barInput(page));
  await page.type("zzz");
  await page.until(
    `document.querySelector(".pd-search-status")?.textContent.startsWith("No message")`,
  );
  await page.press("Return");
  await page.until(`document.querySelector(".pd-results") !== null`);
  assert.deepEqual(await statusLines(), [
    "Searched all messages · 0 results",
    "1 channel could not be searched",
    "No message says “zzz” everywhere.",
  ]);
});

test("a run that finds nothing says so, and one the history stopped says to search again", async () => {
  await ready();
  await list("zzz", "beta", { empty: true });
  assert.equal(await count(".pd-result"), 0);
  assert.equal(await text(".pd-results-empty"), "No message says “zzz” everywhere.");
  assert.equal(await text(".pd-results-status p"), "Searched all messages · 0 results");
  await ready();
  await list("alpha", "alpha", { end: false });
  const { run } = (await opens()).at(-1) as { run: number };
  await tell(page, { is: "found", value: stopped(run) });
  await page.until(
    `document.querySelector(".pd-results-status")?.textContent.startsWith("The search stopped")`,
  );
  assert.equal(
    await text(".pd-results-status"),
    "The search stopped because the history changed. Search again.",
  );
});

test("the From and Date menus are clickable, say which choice is checked, and a choice starts the run again with it", async () => {
  await ready();
  await list();
  await page.click(FROM);
  await page.until(`document.querySelector(".pd-results-chip-menu") !== null`);
  assert.deepEqual(await menuItems(), ["Anyone", "You", "03030303"]);
  assert.deepEqual(
    await page.eval<string[]>(
      `[...document.querySelectorAll('[role="menuitemradio"]')].map((i) => i.ariaChecked)`,
    ),
    ["true", "false", "false"],
  );
  // The menu's surface and the highlight of the entry that has the keyboard (`base.css`, `menu.css`).
  for (const [selector, property, value] of [
    [".pd-results-chip-menu", "background-color", "var(--color-surface)"],
    [".pd-results-chip-menu", "border-top-color", "var(--color-line)"],
    ['[role="menuitemradio"]:focus', "background-color", "var(--color-select)"],
  ] as const)
    assert.equal(
      await page.style(selector, property),
      await computed(page, property, value),
      value,
    );
  // Over the columns, out of the region that moves the window; the bar and the strip are not one while it is open.
  assert.equal(await page.style(".pd-results-chip-menu", "app-region"), "no-drag");
  assert.equal(await page.style("#pd-header", "app-region"), "no-drag");
  assert.equal(await page.style("#pd-bar", "app-region"), "no-drag");
  assert.equal(
    await page.eval(`(() => { const r = document.querySelector('[role="menuitemradio"]:nth-of-type(2)').getBoundingClientRect();
      return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('[role="menuitemradio"]') !== null; })()`),
    true,
    "the entry is what is under its own centre",
  );
  await page.click(`[role="menuitemradio"]:nth-of-type(2)`);
  await waitFor("the run with the person's devices", async () => (await lists()).length === 2);
  assert.deepEqual((await lists())[1], { scope: { is: "everywhere" }, from: [OWN] });
  assert.equal(await text(FROM), "From: You");
  assert.equal(
    await page.style("#pd-header", "app-region"),
    "drag",
    "the strip moves the window again",
  );
  await pick(DATE, "Last 7 days");
  await waitFor("the run of the week", async () => (await lists()).length === 3);
  const week = (await lists())[2] as { from: string[]; since: number };
  assert.deepEqual(week.from, [OWN], "the senders stay");
  assert.ok(Math.abs(Date.now() - 7 * 86_400_000 - week.since) < 60_000);
  assert.equal(await text(DATE), "Date: Last 7 days");
  await pick(FROM, "Anyone");
  await waitFor("the run of anyone", async () => (await lists()).length === 4);
  assert.deepEqual(((await lists())[3] as { from: string[]; since: number }).from, []);
  assert.equal(((await lists())[3] as { since: number }).since, week.since, "the date stays");
});

test("bots with the same name, or named like a choice of the menu, are each their own entry, and the checked one is the sender of the run", async () => {
  const base = devices();
  const bot = base.rows[1] as (typeof base.rows)[number];
  const named = [
    ["03", "twin"],
    ["04", "twin"],
    ["05", "You"],
    ["06", "Anyone"],
  ] as const;
  await ready(1440, 900, {
    ...base,
    rows: [
      base.rows[0] as typeof bot,
      ...named.map(([id], at) => ({
        ...bot,
        id: id.repeat(32),
        shortForm: `d${at + 3}`,
        position: at + 3,
      })),
    ],
    notes: Object.fromEntries(named.map(([id, name]) => [id.repeat(32), { name }])),
  });
  await list();
  const checked = () =>
    page.eval<string[]>(
      `[...document.querySelectorAll('[role="menuitemradio"]')].map((i) => i.ariaChecked)`,
    );
  await page.click(FROM);
  await page.until(`document.querySelector(".pd-results-chip-menu") !== null`);
  assert.deepEqual(await menuItems(), ["Anyone", "You", "Anyone", "twin", "twin", "You"]);
  await page.click(`[role="menuitemradio"]:nth-of-type(5)`);
  await waitFor("the run of the second twin", async () => (await lists()).length === 2);
  assert.deepEqual((await lists())[1]?.from, ["04".repeat(32)]);
  assert.equal(await text(FROM), "From: twin");
  await page.click(FROM);
  await page.until(`document.querySelector(".pd-results-chip-menu") !== null`);
  assert.deepEqual(await checked(), ["false", "false", "false", "false", "true", "false"]);
  await page.click(`[role="menuitemradio"]:nth-of-type(6)`);
  await waitFor("the run of the bot named You", async () => (await lists()).length === 3);
  assert.deepEqual((await lists())[2]?.from, ["05".repeat(32)]);
  await page.click(FROM);
  await page.until(`document.querySelector(".pd-results-chip-menu") !== null`);
  assert.deepEqual(
    await checked(),
    ["false", "false", "false", "false", "false", "true"],
    "the bot named You is checked, not the person's own devices",
  );
});

test("a menu closes on Escape with the chip given the keyboard back, and on a press outside it", async () => {
  await ready();
  await list();
  await page.click(DATE);
  await page.until(`document.querySelector(".pd-results-chip-menu") !== null`);
  assert.equal(
    await page.eval(`document.activeElement?.getAttribute("aria-checked")`),
    "true",
    "the keyboard is on the checked choice",
  );
  await page.press("Down");
  assert.equal(await page.eval(`document.activeElement?.lastChild.textContent`), "Last 7 days");
  await page.press("Escape");
  await page.until(`document.querySelector(".pd-results-chip-menu") === null`);
  assert.equal(
    await page.eval(`document.activeElement === document.querySelector(${literal(DATE)})`),
    true,
  );
  assert.equal(await isListed(), true, "Escape was the menu's");
  for (const outside of ["#pd-sidebar", "#pd-bar", "#pd-header", "#pd-conversation"]) {
    await page.click(DATE);
    await page.until(`document.querySelector(".pd-results-chip-menu") !== null`);
    const at = await page.eval<{ x: number; y: number }>(
      `(() => { const r = document.querySelector(${literal(outside)}).getBoundingClientRect(); return { x: Math.round(r.left + 2), y: Math.round(r.top + 2) }; })()`,
    );
    await page.mouse("down", at.x, at.y);
    await page.mouse("up", at.x, at.y);
    await waitFor(`the menu to close for a press on ${outside}`, async () => !(await menuOpen()));
  }
  assert.equal((await lists()).length, 1, "no choice, no new run");
});

test("picking the checked Date choice again starts nothing", async () => {
  await ready();
  await list();
  await pick(DATE, "Last 7 days");
  await waitFor("the run of the week", async () => (await lists()).length === 2);
  await pick(DATE, "Last 7 days");
  await frames(page);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await lists()).length, 2, "the choice was already made");
  assert.equal(await text(DATE), "Date: Last 7 days");
  await pick(DATE, "Any");
  await waitFor("the run of any date", async () => (await lists()).length === 3);
  assert.equal("since" in ((await lists())[2] as object), false);
});

test("typing while the list is shown keeps its filters", async () => {
  await ready();
  await list();
  await pick(DATE, "Last 7 days");
  await waitFor("the run of the week", async () => (await lists()).length === 2);
  const since = ((await lists())[1] as { since: number }).since;
  await page.click(FIELD);
  await page.type("x");
  await waitFor("the run of the new text", async () => (await lists()).length === 3);
  const last = (await lists())[2] as { since: number };
  assert.equal(last.since, since, "the date filter is kept");
  assert.equal(await isListed(), true, "the list stays while the owner refines the search");
  assert.equal(await text(DATE), "Date: Last 7 days");
});

test("the channel's row of the dropdown shows the channel's list with its scope chip, and the channel's header has no search button", async () => {
  await ready();
  assert.equal(await count('.pd-channel-header [aria-label="Search in this channel"]'), 0);
  await channelList();
  assert.equal(await text(".pd-results-chip-scope"), "in: #dev");
  assert.equal(await text("#pd-header h1"), "Results for: alpha");
  assert.equal(await count(".pd-result"), COUNT, "the channel's run answered");
  assert.equal(await count(".pd-search-chip"), 0, "the top bar's field holds no chip");
  assert.deepEqual((await lists()).at(-1), { scope: { is: "channel", channel: A }, from: [] });
});

test("the scope chip's cross widens the list to everywhere with the same filters, and the chip goes", async () => {
  await ready();
  await channelList();
  assert.equal(await text(".pd-results-chip-scope"), "in: #dev");
  assert.equal(await text("#pd-header h1"), "Results for: alpha");
  await page.click(`.pd-results-chip-scope button`);
  await page.until(`document.querySelector(".pd-results-chip-scope") === null`);
  await waitFor("the run everywhere", async () => (await lists()).length === 3);
  assert.deepEqual((await lists())[2], { scope: { is: "everywhere" }, from: [] });
  assert.equal(await isListed(), true);
});

test("the close button ends the search: the list goes, the field empties and the run stops", async () => {
  await ready();
  await list();
  await page.click(`#pd-header [aria-label="Close the search"]`);
  await page.until(`document.querySelector(".pd-results") === null`);
  assert.equal(await page.eval(`document.querySelector(${literal(FIELD)}).value`), "");
  assert.equal(await count("#pd-conversation .pd-composer"), 1, "the channel is back");
  assert.equal(await count(BACK), 0, "no `← Results` after a closed search");
  assert.equal((await calls(page, "searchStop")).length > 0, true);
});

test("a click on a card leaves the list behind `← Results`, which brings back the same run, filters, results and scroll", async () => {
  await ready();
  await list();
  await pick(DATE, "Last 7 days");
  await waitFor("the run of the week", async () => (await lists()).length === 2);
  // The cache holds the texts: the run of the week matches them at once.
  await page.until(`document.querySelectorAll(".pd-result").length === ${COUNT}`);
  await scrollTo(700);
  const was = await top();
  assert.ok(was.scrolled > 0 && was.card < COUNT - 5, "the list is scrolled");
  const length = (await calls(page, "searchOpen")).length;
  // A click of the page's own: a real one scrolls its card to the middle of the list first, and the list would be left somewhere else.
  await clickCard(was.card - 3);
  await page.until(`document.querySelector(".pd-results") === null`);
  assert.equal(await count("#pd-conversation .pd-composer"), 1, "the channel's own column is back");
  assert.equal(await text("#pd-header h1"), "#dev");
  assert.equal(await text(BACK), "← Results");
  assert.equal(await count(".pd-search-drop"), 0, "the dropdown stays closed");
  await page.click(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  assert.equal(await count(BACK), 0, "the list is back: nothing to go back to");
  assert.equal((await top()).card, was.card, "the same card at the top");
  assert.equal(await count(".pd-result"), COUNT, "the same results");
  assert.equal(await text(DATE), "Date: Last 7 days", "the same filters");
  assert.equal((await lists()).length, 2, "no new run");
  assert.equal((await calls(page, "searchOpen")).length, length, "no new batch");
  assert.equal(await text("#pd-header h1"), "Results for: alpha");
});

test("`← Results` on a list left at its very top shows the status line again, not the first card flush with the edge", async () => {
  await ready();
  await list();
  assert.equal(await page.eval<number>(`document.querySelector(".pd-results-list").scrollTop`), 0);
  await clickCard(COUNT);
  await page.until(`document.querySelector(".pd-results") === null`);
  await page.click(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  await waitFor(
    "the list at its top",
    async () =>
      (await page.eval<number>(`document.querySelector(".pd-results-list").scrollTop`)) === 0,
  );
  assert.equal(await text(".pd-results-status"), `Searched all messages · ${COUNT} results`);
});

test("the live region holds the words of the status and not the bar of progress", async () => {
  await ready();
  await list("alpha", "alpha", { end: false });
  assert.equal(await count('[role="status"] [role="progressbar"]'), 0);
  assert.equal(await text('.pd-results-status [role="status"]'), "Searching older messages…");
  assert.equal(await count('.pd-results-status > [role="progressbar"]'), 1);
});

/** The card at the top of the list and how far its top is from the list's, read each frame until nine frames in a row agree: what is laid out late has been laid out. */
const settledTop = () =>
  page.eval<{ card: number; offset: number }>(`new Promise((resolve) => {
    const read = () => {
      const list = document.querySelector(".pd-results-list");
      const t = list.getBoundingClientRect().top;
      const card = [...list.querySelectorAll(".pd-result")].find((c) => c.getBoundingClientRect().bottom > t + 0.5);
      return { card: Number(card.dataset.position), offset: Math.round(card.getBoundingClientRect().top - t) };
    };
    let last = JSON.stringify(read()), same = 0, frames = 0;
    const next = () => {
      const now = JSON.stringify(read());
      same = now === last ? same + 1 : 0;
      last = now;
      if (same >= 9 || ++frames > 300) resolve(JSON.parse(now));
      else requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  })`);

test("`← Results` keeps the card where it was when the cards around it are taller than the placeholder of a card out of view", async () => {
  await ready(942, 560);
  await list("alpha", "alpha", { wrap: true });
  await frames(page);
  const heights = await page.eval<number[]>(
    `[...document.querySelectorAll(".pd-result")].slice(0, 3).map((c) => Math.round(c.getBoundingClientRect().height))`,
  );
  assert.ok(
    heights.every((height) => height >= 80),
    `the snippets wrap to two lines, taller than the 63 px placeholder: ${heights}`,
  );
  await scrollTo(1500);
  const was = await settledTop();
  assert.ok(was.card < COUNT - 10, "the list is scrolled well down");
  await clickCard(was.card - 3);
  await page.until(`document.querySelector(".pd-results") === null`);
  await page.click(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  const now = await settledTop();
  assert.equal(
    now.card,
    was.card,
    "the same card at the top, once the cards around it are laid out",
  );
  assert.ok(
    Math.abs(now.offset) <= 1,
    `the card is aligned with the top of the list (${now.offset} px)`,
  );
});

test("the hold on the card ends with the reader's own input: a card above that grows later moves it then", async () => {
  await ready(942, 560);
  await list("alpha", "alpha", { wrap: true });
  await scrollTo(1500);
  const was = await settledTop();
  await clickCard(was.card - 3);
  await page.until(`document.querySelector(".pd-results") === null`);
  await page.click(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  await settledTop();
  // A card above the kept one grows the way a late layout does it; the browser's own anchoring is off, so that the hold alone answers.
  await page.eval(
    `(() => { document.querySelector(".pd-results-list").style.overflowAnchor = "none"; })()`,
  );
  const grow = (px: number) =>
    page.eval(
      `(() => { document.querySelector('.pd-result[data-position="${was.card + 2}"]').style.height = "${px}px"; })()`,
    );
  await grow(200);
  assert.equal(
    (await settledTop()).offset,
    0,
    "the card is held while the reader has done nothing",
  );
  await page.eval(`window.dispatchEvent(new WheelEvent("wheel"))`);
  await grow(300);
  assert.ok((await settledTop()).offset !== 0, "the reader's wheel let it go");
});

const focused = () =>
  page.eval<string>(
    `(() => { const a = document.activeElement; return a?.dataset.position ? "card " + a.dataset.position : a?.tagName ?? "none"; })()`,
  );

test("`← Results` gives the keyboard to the card at the top of the list, and a list shown fresh does not take it from the field", async () => {
  await ready();
  await list();
  assert.equal(await focused(), "INPUT", "a fresh list leaves the field where it was");
  await scrollTo(700);
  const was = await top();
  await clickCard(was.card - 3);
  await page.until(`document.querySelector(".pd-results") === null`);
  await page.click(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  assert.equal(await focused(), `card ${was.card}`);
  assert.equal((await top()).card, was.card, "focusing it scrolls nothing");
  await page.press("Tab");
  assert.equal(await focused(), `card ${was.card - 1}`, "the keyboard goes on down the list");
});

test("a new list starts at its top, not where the last one was left", async () => {
  await ready();
  await list();
  await scrollTo(900);
  const was = await top();
  assert.ok(was.card < COUNT - 5);
  await clickCard(was.card - 3);
  await page.until(`document.querySelector(".pd-results") === null`);
  // The owner refines the search from the field and shows its list again: the messages that run holds include the one the old list was left at.
  await page.click(FIELD);
  await page.type(" n");
  await page.until(`document.querySelectorAll(".pd-search-row[data-result]").length > 0`);
  await page.press("Return");
  await page.until(`document.querySelector(".pd-results") !== null`);
  assert.equal(await text("#pd-header h1"), "Results for: alpha n");
  assert.deepEqual(await top(), { card: COUNT, scrolled: 0 });
});

test("a new filter under the list starts the new list at its top", async () => {
  await ready();
  await list();
  await scrollTo(700);
  assert.ok((await top()).scrolled > 0, "the list is scrolled");
  await pick(FROM, "You");
  await waitFor("the run of the person's devices", async () => (await lists()).length === 2);
  await page.until(`document.querySelectorAll(".pd-result").length === ${COUNT}`);
  assert.deepEqual(await top(), { card: COUNT, scrolled: 0 });
});

test("a refinement typed under the list starts the new list at its top", async () => {
  await ready();
  await list();
  await scrollTo(700);
  assert.ok((await top()).scrolled > 0, "the list is scrolled");
  await page.click(FIELD);
  await page.type(" n");
  await waitFor("the second run", async () => (await lists()).length === 2);
  await page.until(`document.querySelectorAll(".pd-result").length === ${COUNT}`);
  assert.deepEqual(await top(), { card: COUNT, scrolled: 0 });
});

test("a run that does not start leaves the list where the reader scrolled it: the checked Date choice again", async () => {
  await ready();
  await list();
  await scrollTo(700);
  await pick(DATE, "Any");
  await frames(page);
  assert.equal((await lists()).length, 1, "no new run");
  assert.ok((await top()).scrolled > 0, "the list stays scrolled");
});

test("a channel of the sidebar leaves the list behind `← Results`, and the sessions board leaves it with no way back", async () => {
  await ready();
  await list();
  await choose(page, B);
  await page.until(`document.querySelector(".pd-results") === null`);
  assert.equal(await text("#pd-header h1"), "#ops");
  assert.equal(await text(BACK), "← Results");
  await page.click(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  assert.equal(await count(".pd-result"), COUNT);
  // The board has no channel header to hold `← Results` (accepted): the list waits, and going to a channel shows the way back.
  await page.click(".pd-board-entry");
  await page.until(`document.querySelector(".pd-results") === null`);
  assert.equal(await count(BACK), 0);
  await choose(page, A);
  assert.equal(await text(BACK), "← Results");
});

test("a click on the channel already shown leaves the list too, and the second Escape in the field takes the list away", async () => {
  await ready();
  await list();
  await page.click(`[data-channel="${A}"] .pd-row-main`);
  await page.until(`document.querySelector(".pd-results") === null`);
  assert.equal(await text("#pd-header h1"), "#dev");
  assert.equal(await text(BACK), "← Results");
  await page.click(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  await find();
  await focusOn(page, await barInput(page));
  await page.press("Escape");
  await page.press("Escape");
  await page.until(`document.querySelector(".pd-results") === null`);
  assert.equal(await page.eval(`document.querySelector(${literal(FIELD)}).value`), "");
  assert.equal(await count(BACK), 0);
});

test("a result chosen in the dropdown opens at once: no list, and `← Results` brings the list of the run", async () => {
  await ready();
  await find();
  await focusOn(page, await barInput(page));
  await page.type("alpha");
  await waitFor("the run's batch", async () => (await opens()).length === 1);
  await answer("alpha");
  await page.until(`document.querySelectorAll(".pd-search-row[data-result]").length === 5`);
  await page.click(`.pd-search-row[data-result]`);
  await page.until(`document.querySelector(".pd-search-drop") === null`);
  assert.equal(await isListed(), false);
  assert.equal(await text(BACK), "← Results");
  await page.click(BACK);
  await page.until(`document.querySelector(".pd-results") !== null`);
  assert.equal(await count(".pd-result"), COUNT);
});

test("a channel that goes under the list takes the list away behind `← Results`", async () => {
  await ready();
  await list();
  await tell(page, event({ is: "remove", channel: A }));
  await page.until(`document.querySelector(".pd-results") === null`);
  assert.equal(await text("#pd-header h1"), "#ops");
  assert.equal(await text(BACK), "← Results");
});

/** The window opened again on `content`, as the menu bar panel or a notification does: the page reads it once the main process says it changed. */
async function reopen(content: { channel: string; thread?: string; inChannel?: true }) {
  const before = (await calls(page, "windowContent")).length;
  await page.set({ windowContent: { kind: "main", ...content } });
  await page.emit("window:content-changed", undefined);
  await waitFor(
    "the content read",
    async () => (await calls(page, "windowContent")).length > before,
  );
  await frames(page);
}

test("the window opened again on the channel under the list (the menu bar panel's #channel) leaves the list behind `← Results`", async () => {
  await ready();
  await list();
  await reopen({ channel: A, inChannel: true });
  assert.equal(await isListed(), false);
  assert.equal(await text("#pd-header h1"), "#dev");
  assert.equal(await text(BACK), "← Results");
});

test("a notification's click on a thread of the channel under the list leaves the list too", async () => {
  await ready();
  await list();
  await reopen({ channel: A, thread: `${ALICE}${nameOf(1)}` });
  assert.equal(await isListed(), false);
  assert.equal(await text(BACK), "← Results");
});

test("the window opened again on another channel leaves the list behind `← Results`", async () => {
  await ready();
  await list();
  await reopen({ channel: B, inChannel: true });
  assert.equal(await isListed(), false);
  assert.equal(await text("#pd-header h1"), "#ops");
});

test("a list over the sessions board goes when the board's entry is pressed again", async () => {
  await ready();
  await page.click(".pd-board-entry");
  await page.until(`document.querySelector(".pd-board-entry[aria-current]") !== null`);
  await list();
  assert.equal(await text("#pd-header h1"), "Results for: alpha");
  await page.click(".pd-board-entry");
  await page.until(`document.querySelector(".pd-results") === null`);
  assert.equal(await count(BACK), 0, "the board has no channel header to hold it (accepted)");
});

test("in the least window the header holds its chips and the close button, and the cards stay inside the list", async () => {
  await ready(942, 560);
  // A long query: the title is cut, and everything else stays where it is.
  await channelList(`alpha${" word".repeat(30)}`);
  const m = await page.eval<Record<string, number | boolean>>(`(() => {
    const header = document.querySelector(".pd-results-header");
    const h = header.getBoundingClientRect();
    const close = document.querySelector('#pd-header [aria-label="Close the search"]').getBoundingClientRect();
    const list = document.querySelector(".pd-results-list");
    const l = list.getBoundingClientRect();
    const card = document.querySelector(".pd-result").getBoundingClientRect();
    const chips = [...header.querySelectorAll(".pd-results-chip")].map((c) => c.getBoundingClientRect());
    return {
      titleCut: header.querySelector("h1").scrollWidth > header.querySelector("h1").clientWidth,
      headerFits: header.scrollWidth <= header.clientWidth,
      closeInside: close.right <= h.right + 0.5 && close.left >= h.left,
      chipsInside: chips.every((c) => c.right <= close.left + 0.5),
      listFits: list.scrollWidth <= list.clientWidth,
      cardInside: card.left >= l.left && card.right <= l.right,
      pageFits: document.documentElement.scrollWidth <= innerWidth,
    };
  })()`);
  assert.deepEqual(m, {
    titleCut: true,
    headerFits: true,
    closeInside: true,
    chipsInside: true,
    listFits: true,
    cardInside: true,
    pageFits: true,
  });
});
