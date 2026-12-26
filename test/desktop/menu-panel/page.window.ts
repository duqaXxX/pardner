/**
 * The menu bar panel's page (P10 design 4.8, reference 2), as the app builds it, in a real window of its kind on the fake host, 290 wide:
 * the status screen outside `paired`, the header and the two groups of the board's compact rows, what each press asks of the main process,
 * the answers, the whole request opened in the row, the rows at that width, the usage boxes, the height it asks for, what it tells the menu bar item and the
 * notifications it asks for. The rows' words and order are the board's own and tested there, and when a notification is raised in
 * `notifier.test.ts`. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Json } from "../../../app/host-interface.ts";
import type { Fixtures } from "../fake-host.ts";
import { filled } from "../reading/fixtures.ts";
import {
  ALICE,
  at,
  BOT,
  BOT_ID,
  bash,
  Deck,
  keyOf,
  ONE,
  ONE_ID,
  question,
  shell,
  TWO,
  TWO_ID,
} from "../requests/deck.ts";
import { task } from "../rows/session.ts";
import { contrast, LEAST_CONTRAST, readChip, THEMES } from "../window/chip-colours.ts";
import { computed } from "../window/components.ts";
import { freeze, pressAt, release } from "../window/held-timer.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { arrived, calls, devices, frames, names, PREFS, tell } from "../window/shell.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(290, 800);
});
after(() => page.close());

const QUEUED = "ab".repeat(16);
const FIXTURES: Fixtures = {
  sync: undefined,
  prefs: { appearance: "Light" } as never,
  panelState: undefined,
  fitWindow: undefined,
  showMain: undefined,
  openWindow: undefined,
  closeWindow: undefined,
  send: { is: "queued", name: QUEUED },
};

const PANEL = ".pd-panel";
const ROW = ".pd-board-row";
const ITEM = ".pd-board-item";
const DETAIL = ".pd-board-line button.pd-board-detail";
// The third line itself, button or not: `DETAIL` is only the approval button.
const DETAIL_LINE = ".pd-board-detail";
/** The command's words: the rest of its line is the row's, and a press there opens the thread. */
const WORDS = `${DETAIL} .pd-board-subject bdi`;
const OPEN_CARD = ".pd-board-open .pd-card";
const STOP = ".pd-board-stop";
const ANSWERS = ".pd-board-buttons .pd-board-act:not(.pd-board-stop)";

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const exists = (selector: string) => page.eval<boolean>(has(selector));
const texts = (selector: string): Promise<string[]> =>
  page.eval(`[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`);
const disabled = (selector: string) =>
  page.eval<boolean>(`document.querySelector(${literal(selector)}).disabled`);
/** The text of the footer's button, clicked. */
const footer = async (words: "Open Pardner" | "Settings…") => {
  const at = words === "Open Pardner" ? 1 : 2;
  await page.click(`.pd-panel-footer button:nth-child(${at})`);
};
/** The calls of a press: what was asked of the main process since `from`, but for the height and the icon. */
const asked = async (from: number): Promise<[string, unknown][]> =>
  (await page.calls())
    .slice(from)
    .filter(({ method }) => !["fitWindow", "panelState"].includes(method))
    .map(({ method, argument }) => [method, argument]);
const mark = async () => (await page.calls()).length;
/** The message of the first `send` among `done`. */
const message = (done: [string, unknown][]) => {
  const [, argument] = done.find(([method]) => method === "send") as [string, unknown];
  return (argument as { message: Record<string, unknown> }).message;
};
const states = () => calls(page, "panelState");
/** A card that closed left the rows standing: a page that threw would have lost them with it. */
const stillDrawn = async () => {
  assert.equal(await exists(ROW), true, "the rows are drawn");
  assert.deepEqual(await page.eval("globalThis.__problems"), []);
};

/** The panel's page, loaded, with nothing told yet. */
async function load(fixtures: Fixtures = {}): Promise<void> {
  await page.load("menu-panel.html", { ...FIXTURES, ...fixtures }, { kind: "menu-panel" });
  await page.until(has(PANEL));
}

/** The page, paired, with its devices and `deck`'s messages in the channels `alpha` and `beta`. */
async function paired(deck: Deck = new Deck(), fixtures: Fixtures = {}): Promise<void> {
  await load(fixtures);
  await page.emit("link:phase", { is: "paired" });
  await page.emit("link:light", "connected");
  await page.emit("link:devices", devices());
  await deliver(deck);
  await tell(page, arrived);
  await page.until(has(".pd-panel-header"));
  await page.eval("document.fonts.ready.then(() => true)");
  await released();
  await frames(page);
}

/** Waits until the rows' answers are on again after a change of the waiting rows. */
const released = () => page.until("document.querySelector('[data-held]') === null");

const deliver = (deck: Deck) =>
  tell(
    page,
    { is: "delivered", views: deck.views as never },
    names([
      [ONE_ID, "alpha"],
      [TWO_ID, "beta"],
    ]),
  );

/** One session waiting on `request`, titled `title`. */
const waiting = (request: object, title = "fix the build"): Deck => {
  const deck = new Deck();
  deck.waiting(title, request, ONE, 0, 5);
  return deck;
};

/** Two waiting sessions, the older request first, and one running. */
function busy(): Deck {
  const deck = new Deck();
  deck.waiting("run the script", shell("make deploy"), TWO, 20, 40);
  deck.waiting("fix the build", bash("ls -la"), ONE, 0, 10);
  const root = deck.prompt("write the docs", ONE, 30);
  deck.start(root, ONE, 31);
  return deck;
}

// MARK: the status screen

test("outside the paired screen it says why, with the footer alone and `Settings…` off", async () => {
  await load();
  assert.equal(await page.text(".pd-panel-status h1"), "Pardner");
  assert.equal(await page.text(".pd-panel-status p"), "Pardner is starting.");
  assert.deepEqual(await texts(".pd-panel-footer button"), ["Open Pardner", "Settings…"]);
  assert.equal(await disabled(".pd-panel-footer button:nth-child(2)"), true);

  await page.emit("link:phase", { is: "unpaired" });
  await page.until(
    `document.querySelector(".pd-panel-status p").textContent.includes("not ready")`,
  );
  assert.equal(
    await page.text(".pd-panel-status p"),
    "Pardner is not ready on this Mac. Open Pardner to see why.",
  );
  // What the reading holds is not shown there.
  await deliver(busy());
  await frames(page);
  assert.equal(await exists(ROW), false);
  assert.equal(await exists(".pd-panel-header"), false);
  assert.equal(await exists(".pd-panel-usage"), false);

  const from = await mark();
  await footer("Open Pardner");
  await page.until("true");
  assert.deepEqual(await asked(from), [
    ["showMain", {}],
    ["closeWindow", undefined],
  ]);
});

// MARK: the header and the rows

test("it asks the link for what it missed and draws the waiting group, then the running one, with the summary", async () => {
  await paired(busy());
  assert.equal((await calls(page, "sync")).length, 1);
  assert.equal(await page.text(".pd-panel-header h1"), "Pardner");
  assert.equal(
    await page.text(".pd-panel-header span"),
    "2 waiting for you · 1 running · across 2 channels",
  );
  assert.deepEqual(await texts(".pd-board-heading"), ["Waiting for you2", "Running1"]);
  assert.deepEqual(await texts(".pd-board-title"), [
    "fix the build",
    "run the script",
    "write the docs",
  ]);
  // The compact row: Stop is its square alone, with its words as the tooltip and the name.
  assert.equal(await page.eval(`document.querySelectorAll("${ITEM}[data-compact]").length`), 3);
  assert.equal(await page.style(".pd-board-stop-word", "display"), "none");
  assert.deepEqual(await texts(ANSWERS), ["Allow", "Deny", "Run", "Don’t run"]);
  assert.equal(await page.eval("document.querySelectorAll('.pd-board-stop').length"), 3);
});

test("with nothing waiting or running there is no list, and an empty group is hidden", async () => {
  await paired();
  assert.equal(await page.text(".pd-panel-header span"), "Nothing waiting, nothing running");
  assert.equal(await exists(".pd-panel-list"), false);

  const deck = new Deck();
  const root = deck.prompt("write the docs", ONE, 0);
  deck.start(root, ONE, 1);
  await deliver(deck);
  await page.until(has(ROW));
  assert.deepEqual(await texts(".pd-board-heading"), ["Running1"]);
});

test("a running row keeps its three lines when its session has no step, and so does the next step's", async () => {
  const deck = new Deck();
  const root = deck.prompt("write the docs", ONE, 0);
  deck.start(root, ONE, 1);
  await paired(deck);
  const height = () =>
    page.eval<number>(`document.querySelector(${literal(ROW)}).getBoundingClientRect().height`);
  assert.equal(await page.text(DETAIL_LINE), "", "the line is there, empty");
  const bare = await height();
  deck.line(task("Run the tests", { status: "in_progress", startedAt: at(2) }), root, ONE, 2);
  await deliver(deck);
  await page.until(`document.querySelector(${literal(DETAIL_LINE)}).textContent !== ""`);
  assert.equal(await height(), bare, "the step fills the line and moves nothing");
});

test("the list takes its height up to 440 and then scrolls, and the window follows the page", async () => {
  await paired(busy());
  const height = () =>
    page.eval<number>(
      `Math.ceil(document.querySelector("${PANEL}").getBoundingClientRect().height)`,
    );
  const fitted = async () => (await calls(page, "fitWindow")).at(-1);
  await page.until("true");
  await frames(page);
  assert.deepEqual(await fitted(), { height: await height() });
  const short = await height();

  const deck = new Deck();
  for (let i = 0; i < 12; i++) deck.waiting(`session ${i}`, question("Which?"), ONE, i, i + 1);
  await paired(deck);
  const list = await page.eval<{ client: number; scroll: number }>(
    `((e) => ({ client: e.clientHeight, scroll: e.scrollHeight }))(document.querySelector(".pd-panel-list"))`,
  );
  assert.equal(list.client, 440);
  assert.ok(list.scroll > 440);
  await frames(page);
  assert.deepEqual(await fitted(), { height: await height() });
  assert.ok((await height()) > short);
  assert.equal(
    await page.eval(`document.querySelector("${PANEL}").getBoundingClientRect().width`),
    290,
  );
});

// MARK: the width

/** What of the panel is wider than its room. */
const overflowing = () =>
  page.eval<string[]>(
    `[...document.querySelectorAll("html, .pd-panel, .pd-panel-list, .pd-board-item, .pd-board-line, .pd-card, .pd-card-mono, .pd-usage, .pd-usage-line")]
      .filter((e) => e.scrollWidth > e.clientWidth)
      .map((e) => (e.className || e.tagName) + " " + e.scrollWidth + " in " + e.clientWidth)`,
  );

/**
 * The words of the elements of `selector` that are not inside the panel or not what a press at their middle hits, and unless they
 * may be `cut`, those that do not stand whole.
 */
const unusable = (selector: string, cut = false) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})]
      .filter((b) => {
        b.scrollIntoView({ block: "nearest" });
        const r = b.getBoundingClientRect();
        const p = document.querySelector(".pd-panel").getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return r.width === 0 || r.left < p.left || r.right > p.right || (!${cut} && b.scrollWidth > b.clientWidth) || !b.contains(hit);
      })
      .map((b) => b.textContent || b.className)`,
  );

test("the summary stands whole on a line of its own under the title", async () => {
  for (const [deck, words] of [
    [new Deck(), "Nothing waiting, nothing running"],
    [busy(), "2 waiting for you · 1 running · across 2 channels"],
  ] as const) {
    await paired(deck);
    assert.equal(await page.text(".pd-panel-header span"), words);
    const at = await page.eval<{ under: boolean; whole: boolean }>(
      `(() => {
        const title = document.querySelector(".pd-panel-header h1").getBoundingClientRect();
        const e = document.querySelector(".pd-panel-header span");
        const r = e.getBoundingClientRect();
        const p = document.querySelector(".pd-panel").getBoundingClientRect();
        return {
          under: r.top >= title.bottom && r.left === title.left,
          whole: e.scrollWidth <= e.clientWidth && r.right <= p.right && getComputedStyle(e).textOverflow !== "ellipsis",
        };
      })()`,
    );
    assert.deepEqual(at, { under: true, whole: true }, words);
  }
});

const LONG = `find /a-folder-with-a-long-name/${"nested-".repeat(20)}end -name '*.ts' | xargs grep -n TODO`;

for (const [kind, request, words] of [
  ["permission", bash(LONG), ["Allow", "Deny"]],
  ["shell command", shell(LONG), ["Run", "Don’t run"]],
] as const)
  test(`a pending ${kind}: the row's buttons and the opened card's are whole and pressable`, async () => {
    await paired(waiting(request, "a session with a title far longer than the row has room for"));
    assert.deepEqual(await texts(ANSWERS), [...words]);
    assert.deepEqual(await overflowing(), [], "closed");
    assert.deepEqual(await unusable(".pd-board-act"), [], "the row's buttons");
    assert.deepEqual(
      await unusable(`${DETAIL} .pd-board-subject`, true),
      [],
      "the command's words",
    );
    await page.click(WORDS);
    await page.until(has(OPEN_CARD));
    await frames(page);
    assert.deepEqual(await texts(`${OPEN_CARD} .pd-card-actions button`), [...words]);
    assert.deepEqual(await overflowing(), [], "open");
    assert.deepEqual(await unusable(`${OPEN_CARD} .pd-card-actions button`), [], "the card's");
    assert.deepEqual(await unusable(".pd-board-act"), [], "the row's, with the card open");
  });

test("a pending question's row and a running one fit, with their Stop whole", async () => {
  const deck = waiting(question(`Which of ${"these-".repeat(30)} do you want?`));
  const root = deck.prompt("write the docs for everything that changed this week", TWO, 30);
  deck.start(root, TWO, 31);
  await paired(deck);
  assert.equal((await texts(STOP)).length, 2);
  assert.deepEqual(await overflowing(), []);
  assert.deepEqual(await unusable(STOP), []);
  assert.deepEqual(await unusable(".pd-board-title bdi", true), []);
});

// MARK: the lines of a row

/** The paired page with `deck`'s rows in `#<channel>`, their bot named `bot`. */
async function drawn(deck: Deck, channel = "demo", bot = "Carol (DEV)"): Promise<void> {
  await paired(deck);
  await tell(page, names([[ONE_ID, channel]]), {
    is: "profile",
    value: { do: "profile", bot: filled(BOT, 32), profile: { name: bot } } as unknown as Json,
  });
  await page.until(
    `document.querySelector(".pd-board-bot bdi")?.textContent === ${literal(bot)} && document.querySelector(".pd-board-channel").textContent.includes(${literal(channel)})`,
  );
  await frames(page);
}

/** A running session titled `title`, with a running tool line saying `activity` when given. */
function running(title: string, activity?: string): Deck {
  const deck = new Deck();
  const root = deck.prompt(title, ONE, 0);
  deck.start(root, ONE, 1);
  if (activity !== undefined)
    deck.line({ id: "x", title: activity, status: "in_progress" }, root, ONE, 2);
  return deck;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
/** Where the first element of each selector stands. */
const boxes = <const T extends readonly string[]>(...selectors: T) =>
  page.eval(
    `${literal(selectors)}.map((s) => ((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }))(document.querySelector(s).getBoundingClientRect()))`,
  ) as Promise<{ [K in keyof T]: Box }>;
/** Whether the two boxes stand on one line: the middle of each is within the other. */
const level = (a: Box, b: Box): boolean => {
  const within = (x: Box, y: Box) =>
    (x.top + x.bottom) / 2 > y.top && (x.top + x.bottom) / 2 < y.bottom;
  return within(a, b) && within(b, a);
};
const near = (a: number, b: number): boolean => Math.abs(a - b) <= 1;

test("a running row is three lines: the title and the time, the channel and the bot with Stop, the activity whole across", async () => {
  await drawn(running("Sleep di 180 secondi", "Wait 60 seconds"));
  assert.equal(await page.text(".pd-board-subject"), "Wait 60 seconds");
  const [icon, title, time, channel, bot, stop, detail] = await boxes(
    ".pd-board-spin",
    ".pd-board-title",
    ".pd-board-time",
    ".pd-board-channel",
    ".pd-board-bot",
    STOP,
    DETAIL_LINE,
  );
  assert.ok(level(icon, title), "the icon is on the title's line");
  assert.ok(level(time, title), "the time is on the title's line");
  assert.ok(time.left >= title.right, "the time is at the right");
  assert.ok(title.left >= icon.right, "the words are indented past the icon");
  assert.ok(channel.top >= title.bottom - 1, "the channel is under the title");
  assert.ok(near(channel.left, title.left), "the channel is under the title's words");
  assert.ok(level(bot, channel), "the bot is on the channel's line");
  assert.ok(level(stop, channel), "Stop is on the channel's line");
  assert.ok(stop.left >= bot.right, "Stop is after the bot");
  assert.ok(near(stop.right, time.right), "Stop is at the right, as the time is");
  assert.ok(detail.top >= channel.bottom - 1, "the activity is under the channel");
  assert.ok(detail.top >= stop.bottom - 1, "the activity is under Stop");
  assert.ok(near(detail.left, title.left), "the activity is under the title's words");
  assert.ok(near(detail.right, time.right), "the activity has the line's whole width");
  assert.equal(await page.text(".pd-board-channel"), "#demo");
  assert.equal(await page.text(".pd-board-bot bdi"), "Carol (DEV)");
  assert.deepEqual(await unusable(".pd-board-channel"), []);
  assert.deepEqual(
    await page.eval(
      `[...document.querySelectorAll(".pd-board-channel, .pd-board-bot, .pd-board-bot bdi, .pd-board-subject")].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent)`,
    ),
    [],
    "nothing is cut",
  );
  assert.deepEqual(await unusable(STOP), []);
  assert.deepEqual(await overflowing(), []);
});

test("a row's font is a point smaller than the board's: the title 13, the lines under it 11", async () => {
  await drawn(running("Sleep di 180 secondi", "Wait 60 seconds"));
  for (const [selector, size] of [
    [".pd-board-title", "13px"],
    [".pd-board-time", "11px"],
    [".pd-board-channel", "11px"],
    [".pd-board-bot bdi", "11px"],
    [".pd-board-subject bdi", "11px"],
  ] as const)
    assert.equal(await page.style(selector, "font-size"), size, selector);
  await drawn(waiting(bash("ls")));
  assert.equal(await page.style(".pd-board-act[data-primary]", "font-size"), "11px");
});

for (const [kind, request, words] of [
  ["permission", bash("npm run deploy"), ["Allow", "Deny"]],
  ["shell command", shell("npm run deploy"), ["Run", "Don’t run"]],
] as const)
  test(`a row with a pending ${kind} has its command on the third line and its buttons on a fourth`, async () => {
    await drawn(waiting(request, "Deploy della demo"));
    assert.deepEqual(await texts(ANSWERS), [...words]);
    await page.eval(
      `void document.querySelectorAll(${literal(ANSWERS)}).forEach((b, i) => { b.dataset.nth = String(i); })`,
    );
    const [title, time, channel, detail, first, second, stop] = await boxes(
      ".pd-board-title",
      ".pd-board-time",
      ".pd-board-channel",
      DETAIL,
      '[data-nth="0"]',
      '[data-nth="1"]',
      STOP,
    );
    assert.ok(level(time, title), "the time is on the title's line");
    assert.ok(channel.top >= title.bottom - 1, "the channel is under the title");
    assert.ok(near(channel.left, title.left));
    assert.ok(detail.top >= channel.bottom - 1, "the command is under the channel");
    assert.ok(near(detail.left, title.left));
    assert.ok(near(detail.right, time.right), "the command has the line's whole width");
    assert.ok(first.top >= detail.bottom, "the buttons are under the command");
    assert.ok(near(first.left, title.left), "the buttons start under the title's words");
    assert.ok(level(first, second) && level(first, stop), "the three buttons are on one line");
    assert.ok(first.right <= second.left && second.right <= stop.left, "in their order");
    assert.equal(await page.text(".pd-board-bot bdi"), "Carol (DEV)");
    assert.deepEqual(
      await page.eval(
        `[...document.querySelectorAll(".pd-board-channel, .pd-board-bot, .pd-board-bot bdi, .pd-board-subject")].filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent)`,
      ),
      [],
      "nothing is cut",
    );
    assert.deepEqual(await unusable(".pd-board-act"), [], "the buttons");
    assert.deepEqual(await overflowing(), []);
  });

test("a row with no detail keeps its third line, empty and under the channel's, with Stop on the channel's line", async () => {
  await drawn(running("write the docs"));
  assert.equal(await page.text(DETAIL_LINE), "");
  const [line, channel, stop, detail] = await boxes(
    ".pd-board-line",
    ".pd-board-channel",
    STOP,
    DETAIL_LINE,
  );
  assert.ok(level(stop, channel), "Stop is on the channel's line");
  assert.ok(near(detail.top, Math.max(channel.bottom, stop.bottom)), "the line is under them");
  assert.ok(near(line.bottom, detail.bottom), "and ends the row");
});

test("a channel and a bot with long names are cut before Stop", async () => {
  await drawn(
    running("write the docs", "Read"),
    `a-channel-${"with-a-long-name-".repeat(6)}`,
    `a bot ${"with a long name ".repeat(6)}`.trim(),
  );
  const [channel, bot, stop, time] = await boxes(
    ".pd-board-channel",
    ".pd-board-bot",
    STOP,
    ".pd-board-time",
  );
  assert.ok(channel.right <= stop.left && bot.right <= stop.left, "the words stop before Stop");
  assert.ok(near(stop.right, time.right));
  assert.deepEqual(await unusable(STOP), []);
  assert.deepEqual(await overflowing(), []);
});

// MARK: presses

test("a press on a row, its title or `#channel` shows the main window there and hides the panel", async () => {
  const deck = new Deck();
  const root = deck.waiting("fix the build", bash("ls"), ONE, 0, 5);
  await paired(deck);
  const place = await page.eval<string>(`document.querySelector("${ROW}").dataset.place`);
  for (const [selector, target] of [
    [".pd-board-title", {}],
    [".pd-board-time", {}],
    [".pd-board-channel", { inChannel: true }],
  ] as const) {
    const from = await mark();
    await page.click(selector);
    const [show, close] = await asked(from);
    assert.equal(show?.[0], "showMain", selector);
    const {
      channel,
      thread: key,
      ...rest
    } = (show as [string, unknown])[1] as Record<string, unknown>;
    assert.equal(channel, ONE_ID);
    assert.equal(key, keyOf(root), "the row's thread");
    assert.ok(place.includes(key));
    assert.deepEqual(rest, target);
    assert.deepEqual(close, ["closeWindow", undefined]);
  }
});

test("`Open Pardner` and `Settings…` ask for their window and hide the panel", async () => {
  await paired();
  let from = await mark();
  await footer("Open Pardner");
  assert.deepEqual(await asked(from), [
    ["showMain", {}],
    ["closeWindow", undefined],
  ]);
  from = await mark();
  await footer("Settings…");
  assert.deepEqual(await asked(from), [
    ["openWindow", { content: { kind: "settings", pane: "General" } }],
    ["closeWindow", undefined],
  ]);
});

test("Escape hides the panel, on the status screen too", async () => {
  await load();
  let from = await mark();
  await page.press("Escape");
  assert.deepEqual(await asked(from), [["closeWindow", undefined]]);
  await paired(busy());
  from = await mark();
  await page.press("Escape");
  assert.deepEqual(await asked(from), [["closeWindow", undefined]]);
});

test("a footer button does not keep the keyboard after its press, so no Return presses it again", async () => {
  await paired();
  for (const words of ["Open Pardner", "Settings…"] as const) {
    await footer(words);
    await page.until("true");
    const from = await mark();
    await page.keys([
      { type: "keyDown", keyCode: "Enter" },
      { type: "char", keyCode: "\r" },
      { type: "keyUp", keyCode: "Enter" },
    ]);
    assert.deepEqual(await asked(from), [], words);
    assert.equal(await page.eval("document.activeElement === document.body"), true, words);
  }
});

test("a held Escape's repeats do not hide the panel", async () => {
  await paired();
  const from = await mark();
  const repeat = { type: "keyDown", keyCode: "Escape", modifiers: ["isAutoRepeat"] } as const;
  await page.keys([
    { ...repeat, modifiers: [...repeat.modifiers] },
    { ...repeat, modifiers: [...repeat.modifiers] },
    { type: "keyUp", keyCode: "Escape" },
  ]);
  assert.deepEqual(await asked(from), []);
});

// MARK: answers

for (const [request, word, answer] of [
  [bash("ls"), "Allow", { type: "permission", allow: true }],
  [bash("ls"), "Deny", { type: "permission", allow: false }],
  [shell("make"), "Run", { type: "shell", run: true }],
  [shell("make"), "Don’t run", { type: "shell", run: false }],
] as const)
  test(`\`${word}\` on a row sends the answer and the panel stays`, async () => {
    await paired(waiting(request));
    const from = await mark();
    const index = (await texts(ANSWERS)).indexOf(word);
    await page.eval(`document.querySelectorAll(${literal(ANSWERS)})[${index}].dataset.press = ""`);
    await page.click("[data-press]");
    await page.until(`document.querySelector(${literal(ANSWERS)}).disabled`);
    const done = await asked(from);
    assert.equal(done.length, 1, JSON.stringify(done));
    assert.equal(done[0]?.[0], "send");
    const { is, channel, answer: given } = message(done);
    assert.deepEqual({ is, channel, given }, { is: "reply", channel: ONE_ID, given: answer });
  });

test("a row's Stop sends `/stop` to the session's bot and the panel stays; it is off once the bot is gone", async () => {
  await paired(busy());
  const from = await mark();
  await page.click(STOP);
  const done = await asked(from);
  assert.equal(done.length, 1, JSON.stringify(done));
  const { is, channel, bot, text, control } = message(done);
  assert.deepEqual(
    { is, channel, bot, text, control },
    { is: "prompt", channel: ONE_ID, bot: BOT_ID, text: "/stop", control: true },
  );

  await page.emit("link:devices", devices({ bot: false }));
  await page.until(`document.querySelector("${STOP}").disabled`);
});

test("the answers of a pairing that ended are forgotten, and not those of a link that starts again", async () => {
  await paired(waiting(bash("ls")));
  await page.click(ANSWERS);
  await page.until(`document.querySelector(${literal(ANSWERS)}).disabled`);
  /** The pairing's screen goes and comes back through `phase`. */
  const through = async (phase: "starting" | "unpaired") => {
    await page.emit("link:phase", { is: phase });
    await page.until(has(".pd-panel-status"));
    await page.emit("link:phase", { is: "paired" });
    await page.until(has(ANSWERS));
    await released();
  };
  await through("starting");
  assert.equal(await disabled(ANSWERS), true, "the answer is still on its way");
  await through("unpaired");
  assert.equal(await disabled(ANSWERS), false);
});

// MARK: the whole request

/** Clicks the open card's heading and waits until the card's click has given it the keyboard. */
async function focusOpenCard(): Promise<void> {
  await page.click(`${OPEN_CARD} .pd-card-heading`);
  // The card lets go of the keyboard and takes it again on timers of that press: one set after them runs after them. Until then
  // the focus its `mousedown` gave stands, and a next press would be overtaken by the card's own.
  await page.eval("new Promise((resolve) => setTimeout(resolve))");
  await page.until(`document.activeElement?.matches(".pd-card")`);
}

test("a press on a command opens the whole card in the row, and another closes it", async () => {
  await paired(waiting(bash("ls -la /somewhere")));
  assert.equal(await exists(OPEN_CARD), false);
  const from = await mark();
  await page.click(WORDS);
  await page.until(has(OPEN_CARD));
  assert.equal(await exists(".pd-board-whole"), false, "no popover");
  assert.equal(
    await page.eval(`document.querySelector(".pd-board-open").closest("${ITEM}") !== null`),
    true,
  );
  assert.equal(
    await page.eval(`document.querySelector("${DETAIL}").getAttribute("aria-expanded")`),
    "true",
  );
  assert.match(await page.text(OPEN_CARD), /ls -la \/somewhere/);
  assert.equal(await page.style(OPEN_CARD, "border-top-style"), "solid", "the request's own frame");
  await page.click(WORDS);
  await page.until(`!(${has(OPEN_CARD)})`);
  await stillDrawn();
  assert.deepEqual(await asked(from), [], "neither press opens a window or hides the panel");
});

test("the card closes when the row's request becomes another, so that no answer in it reaches the next one", async () => {
  const deck = new Deck();
  const root = deck.prompt("fix the build", ONE, 0);
  deck.start(root, ONE, 1);
  const first = deck.request(bash("ls"), root, ONE, 2);
  await paired(deck);
  await page.click(WORDS);
  await page.until(has(OPEN_CARD));
  // A second request behind it changes nothing: the row is of the oldest open one.
  deck.request(bash("rm -rf build"), root, ONE, 3);
  await deliver(deck);
  await frames(page);
  assert.match(await page.text(OPEN_CARD), /ls/);
  const answer = { type: "permission", allow: true };
  deck.send(10, ONE, ALICE, { answer }, 4, { re: first, thread: root, to: BOT });
  await deliver(deck);
  await page.until(`document.querySelector("${DETAIL}").textContent.includes("rm -rf build")`);
  assert.equal(await exists(OPEN_CARD), false);
  await stillDrawn();
});

test("the card in the row closes when the panel loses the focus, as a popover over it did", async () => {
  await paired(waiting(bash("ls")));
  await page.click(WORDS);
  await page.until(has(OPEN_CARD));
  await page.eval("void window.dispatchEvent(new Event('blur'))");
  await page.until(`!(${has(OPEN_CARD)})`);
  await stillDrawn();
});

test("with the card focused Escape is its second button's and the panel stays", async () => {
  await paired(waiting(bash("ls")));
  await page.click(WORDS);
  await page.until(has(OPEN_CARD));
  await focusOpenCard();
  const from = await mark();
  await page.press("Escape");
  await page.until(`document.querySelector(${literal(ANSWERS)}).disabled`);
  const done = await asked(from);
  assert.deepEqual(
    done.map(([method]) => method),
    ["send"],
  );
  assert.deepEqual(message(done).answer, { type: "permission", allow: false });
});

test("a press on a row's button takes the keyboard from the open card, so that no Return answers it", async () => {
  await paired(busy());
  await page.click(WORDS);
  await page.until(has(OPEN_CARD));
  await focusOpenCard();
  await page.click(STOP);
  assert.equal(await page.eval("document.activeElement === document.body"), true);
});

test("a card that moved up in its row answers nothing until the pause ends, nor on a double click's second press", async () => {
  const deck = new Deck();
  const first = deck.prompt("first", ONE, 0);
  deck.start(first, ONE, 1);
  const asked = deck.request(bash("ls"), first, ONE, 2);
  deck.waiting("second", bash("rm -rf build"), ONE, 10, 12);
  await paired(deck);
  await page.click(WORDS);
  await page.click(`${ITEM}:nth-child(2) ${WORDS}`);
  await page.until(`document.querySelectorAll(${literal(OPEN_CARD)}).length === 2`);
  await released();
  const allow = `${OPEN_CARD} .pd-button-prominent`;
  const sends = async () => (await calls(page, "send")).length;
  await freeze(page);
  await pressAt(page, allow);
  await page.until(`document.querySelector(${literal(allow)}).matches(":disabled")`);
  assert.equal(await sends(), 1);
  const answer = { type: "permission", allow: true };
  deck.send(10, ONE, ALICE, { answer }, 20, { re: asked, thread: first, to: BOT });
  await deliver(deck);
  await page.until(`document.querySelectorAll(${literal(OPEN_CARD)}).length === 1`);
  await page.until(`document.querySelector("[data-held]") !== null`);
  // One press, no double click: only the pause holds it.
  await pressAt(page, allow);
  await frames(page);
  assert.equal(await sends(), 1, "the card's button is held");
  assert.equal(
    await page.eval(`document.activeElement?.matches(".pd-card") ?? false`),
    false,
    "and gives the card no keyboard for a Return",
  );
  await release(page);
  await released();
  await page.until(`!document.querySelector(${literal(allow)}).matches(":disabled")`);
  await pressAt(page, allow, 2);
  await frames(page);
  assert.equal(await sends(), 1, "the second press of a double click");
  await pressAt(page, allow);
  await frames(page);
  assert.equal(await sends(), 2);
});

const WIDE_COMMAND = `npm test ${"--all ".repeat(40)}`;
const FIELDS = { run_in_background: true, a_long_field_name: 1, another_long_field_name: 2 };
for (const [what, toolName] of [
  ["Bash", "Bash"],
  ["a tool with a long name", "mcp__remote_machines__execute_command"],
] as const)
  test(`at this width the command of ${what} has a whole line under what the row leaves out`, async () => {
    await paired(
      waiting({ type: "permission", toolName, input: { command: WIDE_COMMAND, ...FIELDS } }),
    );
    const [notice, subject, detail] = await page.eval<
      { y: number; bottom: number; width: number; cut: boolean }[]
    >(
      `[".pd-board-notice", ".pd-board-subject", ".pd-board-detail"].map((s) => { const e = document.querySelector(s);
        const r = e.getBoundingClientRect(); return { y: r.y, bottom: r.bottom, width: r.width, cut: e.scrollWidth > e.clientWidth }; })`,
    );
    assert.ok(notice && subject && detail);
    assert.equal(notice.cut, false, "what is left out is said whole");
    assert.ok(subject.y >= notice.bottom - 0.5, `under it: ${subject.y} ${notice.bottom}`);
    assert.ok(subject.width >= detail.width - 0.5, `${subject.width} of ${detail.width}`);
    assert.deepEqual(await overflowing(), []);
  });

// MARK: the colours on the sidebar's ground

test("the waiting red and the running amber read at 4.5:1 on the panel's ground, in both themes", async () => {
  // Three lines, so that the open card folds them and says so in the waiting red.
  const deck = waiting(bash("echo 1\necho 2\necho 3"));
  const root = deck.prompt("write the docs", ONE, 30);
  deck.start(root, ONE, 31);
  await paired(deck);
  await page.click(WORDS);
  await page.until(has(OPEN_CARD));
  for (const theme of THEMES) {
    await page.eval(`void (document.documentElement.dataset.theme = "${theme}")`);
    const red = await computed(page, "color", "var(--color-side-del-text)");
    const amber = await computed(page, "color", "var(--color-side-light-wait)");
    for (const selector of [
      `${ROW}[data-group="waiting"] .pd-board-pill`,
      `${OPEN_CARD} .pd-card-more`,
    ]) {
      assert.equal(await page.style(selector, "color"), red, `${theme}: ${selector}`);
      const chip = await readChip(page, selector);
      const ratio = contrast(chip.text, chip.ground);
      assert.ok(ratio >= LEAST_CONTRAST, `${theme}: ${selector} ${ratio.toFixed(2)}:1`);
    }
    assert.equal(
      await page.style(`${ROW}[data-group="waiting"] .pd-board-icon`, "color"),
      red,
      theme,
    );
    assert.equal(
      await page.style(`${ROW}[data-group="running"] .pd-board-spin`, "border-right-color"),
      amber,
      theme,
    );
  }
  await page.eval(`void delete document.documentElement.dataset.theme`);
});

// MARK: usage

test("a box for each account on the sidebar's ground, and no strip with none", async () => {
  await paired(busy());
  assert.equal(await page.style(".pd-panel-usage", "display"), "none");
  const bot = filled(BOT, 32);
  await tell(
    page,
    {
      is: "profile",
      value: {
        do: "profile",
        bot,
        profile: { name: "mini", account: { name: "alice@example.com", plan: "Max" } },
      } as unknown as Json,
    },
    {
      is: "usage",
      value: {
        do: "usage",
        bot,
        usage: { at: at(1), session: { percent: 41, resetsAt: null }, week: null },
      } as unknown as Json,
    },
  );
  await page.until(has(".pd-panel-usage .pd-usage"));
  assert.match(await page.text(".pd-usage-account"), /alice.*Max/);
  assert.match(await page.text(".pd-usage-line"), /5 hours · 41%/);
  assert.deepEqual(await overflowing(), []);
  assert.equal(
    await page.eval("document.querySelectorAll('.pd-usage button, .pd-usage-donut').length"),
    0,
    "the panel's box is open and has no chevron",
  );
  assert.equal(await page.eval("document.querySelector('.pd-panel').dataset.ground"), "side");
  // The whole panel is on the sidebar's ground, the header and the foot as the boxes, and its words are the sidebar's.
  assert.deepEqual(
    await page.eval(
      "[getComputedStyle(document.body).backgroundColor, getComputedStyle(document.querySelector('.pd-panel h1')).color]",
    ),
    ["rgb(31, 51, 87)", "rgb(244, 246, 250)"],
  );
});

test("the panel's box names a bot with no valid login", async () => {
  await paired(busy());
  const bot = filled(BOT, 32);
  await tell(page, {
    is: "profile",
    value: {
      do: "profile",
      bot,
      profile: {
        name: "mini",
        account: { name: "alice@example.com", plan: "Max", login: "signed-out" },
      },
    } as unknown as Json,
  });
  await page.until(has(".pd-panel-usage .pd-usage-warning"));
  assert.equal(await page.text(".pd-usage-warning"), "Not signed in");
  assert.equal(
    await page.eval<string>("document.querySelector('.pd-usage-warning').title"),
    "Claude Code is not signed in on \u2068mini\u2069. Run claude and /login on the bot's machine.",
  );
});

// MARK: what the menu bar item is told

test("the menu bar item is told the face, the count and whether a channel can be made, once for each change", async () => {
  await load();
  await tell(page, arrived);
  await frames(page);
  assert.deepEqual(await states(), [], "nothing before the gate is known");
  const told = async (state: object) => {
    await page.until("true");
    await frames(page);
    assert.deepEqual((await states()).at(-1), state);
  };
  await page.emit("link:phase", { is: "unpaired" });
  await told({ face: "offline", waiting: 0, canCreate: false });
  await page.emit("link:phase", { is: "paired" });
  await told({ face: "idle", waiting: 0, canCreate: false });
  await page.emit("link:devices", devices());
  await told({ face: "idle", waiting: 0, canCreate: true });
  const deck = new Deck();
  const root = deck.prompt("write the docs", ONE, 0);
  deck.start(root, ONE, 1);
  await deliver(deck);
  await told({ face: "working", waiting: 0, canCreate: true });
  deck.waiting("fix the build", bash("ls"), ONE, 2, 5);
  await deliver(deck);
  await told({ face: "waiting", waiting: 1, canCreate: true });

  const count = (await states()).length;
  deck.line({ id: "x", title: "Read", status: "in_progress" }, root, ONE, 6);
  await deliver(deck);
  await frames(page);
  assert.equal((await states()).length, count, "nothing changed for the icon");

  // While a thread is on its way the item keeps what it last said, and the panel counts nothing.
  await tell(page, { is: "coming", value: { do: "coming", all: true, channels: [] } });
  deck.waiting("and this", bash("ls"), ONE, 7, 9);
  await deliver(deck);
  await frames(page);
  assert.equal((await states()).length, count, "kept while a thread is on its way");
  assert.equal(await page.text(".pd-panel-header span"), "");
  assert.equal(await exists(".pd-panel-header .pd-spinner"), true);
  await tell(page, arrived);
  await told({ face: "waiting", waiting: 2, canCreate: true });
  assert.equal(await exists(".pd-panel-header .pd-spinner"), false);

  await page.emit("link:light", "unreached");
  await told({ face: "offline", waiting: 0, canCreate: true });
});

// MARK: notifications

const NOTES: Fixtures = {
  prefs: PREFS as never,
  showNotification: undefined,
  removeNotifications: undefined,
  deliveredNotifications: [],
};
const raised = async () =>
  (await calls(page, "showNotification")) as { id: string; buttons?: string }[];
/** The paired page with its start set read, so that what comes next is live. */
const listening = async (fixtures: Fixtures) => {
  await paired(new Deck(), fixtures);
  await tell(page, { is: "loaded" });
  await frames(page);
};

test("a request that reaches the hidden page is raised, and a press the main process sends answers it", async () => {
  await listening(NOTES);
  await deliver(waiting(bash("ls")));
  await page.until("true");
  await frames(page);
  const [note, ...more] = await raised();
  assert.equal(more.length, 0);
  assert.equal(note?.buttons, "permission");

  const from = await mark();
  await page.emit("notify:press", { id: note?.id as string, button: "second" });
  await page.until(`document.querySelector(${literal(ANSWERS)}).disabled`);
  const done = await asked(from);
  assert.deepEqual(
    done.map(([method]) => method),
    ["send"],
    "nothing is shown or opened",
  );
  assert.deepEqual(message(done).answer, { type: "permission", allow: false });
});

test("with the switch off, and until the settings are read, nothing is raised", async () => {
  await listening({ ...NOTES, prefs: { ...PREFS, notifications: false } as never });
  await deliver(waiting(bash("ls")));
  await frames(page);
  assert.deepEqual(await raised(), []);

  // The settings not answered: the page does not take them for on.
  await listening({ ...NOTES, prefs: undefined as never });
  await deliver(waiting(bash("ls")));
  await frames(page);
  assert.deepEqual(await raised(), []);

  // Switched on while it runs: the next request is raised.
  await page.emit("prefs:changed", PREFS);
  const deck = waiting(bash("ls"));
  deck.waiting("run the script", shell("make deploy"), TWO, 20, 40);
  await deliver(deck);
  await page.until("true");
  await frames(page);
  assert.deepEqual(
    (await raised()).map(({ buttons }) => buttons),
    ["shell"],
  );
});

test("the page keeps the Mac's appearance, and does nothing a page must not", async () => {
  await paired(busy(), { prefs: { appearance: "Dark" } as never });
  await page.until("document.documentElement.dataset.theme === 'dark'");
  await page.emit("prefs:changed", { appearance: "Light" } as never);
  await page.until("document.documentElement.dataset.theme === 'light'");
  assert.deepEqual(await page.eval("globalThis.__problems"), []);
});

test("a presence change alone draws a running row again: Bot offline, then Running with its Stop", async () => {
  await paired(busy());
  const PILL = `${ROW}[data-group="running"] .pd-board-pill`;
  const RUNNING_STOP = `${ROW}[data-group="running"] ${STOP}`;
  assert.equal(await exists(PILL), false);
  assert.equal(await exists(RUNNING_STOP), true);
  await page.emit("link:present", []);
  await page.until(has(PILL));
  assert.deepEqual(await texts(PILL), ["Bot offline"]);
  assert.equal(await exists(RUNNING_STOP), false);
  assert.equal(
    await exists(`${ROW}[data-group="waiting"] ${STOP}`),
    true,
    "a waiting row is as it was",
  );
  await page.emit("link:present", [BOT_ID]);
  await page.until(`!(${has(PILL)})`);
  assert.equal(await exists(RUNNING_STOP), true);
});
