/**
 * The popover of the menu bar panel's rows (#607), on the real panel page in a real window, with a real pointer: it opens after a
 * moment's hover on a row that cuts its title and shows the title whole and nothing else, never on a row whose title is whole, takes
 * no pointer, stands over the title and inside the window the panel is, and closes with the pointer, a press, another row and the panel's blur.
 * Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Fixtures } from "../fake-host.ts";
import { bash, Deck, ONE, ONE_ID, TWO, TWO_ID } from "../requests/deck.ts";
import { freeze, release } from "../window/held-timer.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { arrived, calls, devices, frames, names, tell } from "../window/shell.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.resize(290, 800);
});
after(() => page.close());

const FIXTURES: Fixtures = {
  sync: undefined,
  prefs: { appearance: "Light" } as never,
  panelState: undefined,
  fitWindow: undefined,
  showMain: undefined,
  openWindow: undefined,
  closeWindow: undefined,
  send: { is: "queued", name: "ab".repeat(16) },
};

/** `PEEK_DELAY` of `peek.tsx`, which a test run cannot import (it is a page's module). */
const PEEK_DELAY = 400;
const PEEK = ".pd-peek";
const ROW = ".pd-board-row";
const DETAIL = ".pd-board-line button.pd-board-detail";
const WORDS = `${DETAIL} .pd-board-subject bdi`;
const ANSWERS = ".pd-board-buttons .pd-board-act:not(.pd-board-stop)";

const SHORT = "fix the build";
const LONG_TITLE =
  "refactor the parser of the configuration loader and then rewrite all of its tests";
/** A title that takes the popover's three lines, so that it is as tall as it gets. */
const THREE_LINES = `${LONG_TITLE}, ${LONG_TITLE}, ${LONG_TITLE}, ${LONG_TITLE}`;
const LONG_COMMAND = `find /a-folder-with-a-long-name/${"nested-".repeat(20)}end -name '*.ts' | xargs grep -n TODO`;

const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
const exists = (selector: string) => page.eval<boolean>(has(selector));
const texts = (selector: string): Promise<string[]> =>
  page.eval(`[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`);

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}
/** Where the `at`th element of `selector` stands. */
const box = (selector: string, at = 0): Promise<Box> =>
  page.eval(
    `((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }))(document.querySelectorAll(${literal(selector)})[${at}].getBoundingClientRect())`,
  );
const meets = (a: Box, b: Box): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** The pointer at the middle of the `at`th element of `selector`, the way a hand moves it: one real move. */
async function over(selector: string, at = 0): Promise<void> {
  const { left, right, top, bottom } = await box(selector, at);
  await page.mouse("move", Math.round((left + right) / 2), Math.round((top + bottom) / 2));
}
/** The pointer far from the rows, on the header. */
const away = () => page.mouse("move", 5, 5);

async function paired(deck: Deck, channel = "alpha"): Promise<void> {
  await page.load("menu-panel.html", FIXTURES, { kind: "menu-panel" });
  await page.until(has(".pd-panel"));
  await page.emit("link:phase", { is: "paired" });
  await page.emit("link:light", "connected");
  await page.emit("link:devices", devices());
  await tell(
    page,
    { is: "delivered", views: deck.views as never },
    names([
      [ONE_ID, channel],
      [TWO_ID, "beta"],
    ]),
  );
  await tell(page, arrived);
  await page.until(has(".pd-panel-header"));
  await page.eval("document.fonts.ready.then(() => true)");
  await page.until("document.querySelector('[data-held]') === null");
  await frames(page);
  // The delay is the test's: a timer of its length runs only when `release` says.
  await freeze(page, PEEK_DELAY);
}

/** What the popover opens after: the pointer rests on the row, and the delay passes. */
async function rest(selector: string, at = 0): Promise<void> {
  await over(selector, at);
  await release(page);
}

/** One waiting session titled `title`, asking to run `command`. */
const waiting = (title: string, command = "ls -la", channel = ONE): Deck => {
  const deck = new Deck();
  deck.waiting(title, bash(command), channel, 0, 5);
  return deck;
};

/** One running session, with the line of its step when `step` is given. */
function running(title: string, step?: string, channel = ONE): Deck {
  const deck = new Deck();
  const root = deck.prompt(title, channel, 0);
  deck.start(root, channel, 1);
  if (step !== undefined)
    deck.line({ id: "x", title: step, status: "in_progress" }, root, channel, 2);
  return deck;
}

test("a row that cuts its title shows only the title, whole, after the delay", async () => {
  await paired(waiting(LONG_TITLE, LONG_COMMAND));
  await over(".pd-board-hit");
  assert.equal(await exists(PEEK), false, "not before the delay");
  await release(page);
  await page.until(has(PEEK));
  assert.deepEqual(await texts(`${PEEK} *`), [LONG_TITLE]);
  assert.equal(await page.eval(`document.querySelector(${literal(PEEK)}).textContent`), LONG_TITLE);
  assert.equal(await exists(".pd-peek-place"), false, "no place line");
  assert.equal(await exists(".pd-peek-step"), false, "no step");
  assert.equal(
    await page.eval(`document.querySelector(${literal(PEEK)}).matches(":popover-open")`),
    true,
  );
});

test("the delay is real: a hover with nothing held opens the popover by itself", async () => {
  await paired(waiting(LONG_TITLE));
  // The delay's own timer, given back to the page.
  await page.eval("void (window.setTimeout = globalThis.__timeout)");
  await over(".pd-board-hit");
  await page.until(has(PEEK));
});

test("a row that cuts nothing opens no popover", async () => {
  await paired(running(SHORT, "ls", ONE));
  assert.equal(
    await page.eval(
      `[...document.querySelectorAll("${ROW} *")].some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow === "ellipsis")`,
    ),
    false,
    "nothing is cut",
  );
  await rest(".pd-board-hit");
  assert.equal(await exists(PEEK), false);
});

test("a row that cuts only its place or its step opens no popover: its title is whole", async () => {
  for (const [deck, channel] of [
    [running(SHORT, LONG_COMMAND), "alpha"],
    [running(SHORT, "ls"), `alpha-${"channel-".repeat(30)}`],
  ] as const) {
    await paired(deck, channel);
    const cut = await page.eval<string[]>(
      `[...document.querySelectorAll("${ROW} *")].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow === "ellipsis").map((e) => e.className)`,
    );
    assert.ok(cut.length > 0, "something of the row is cut");
    assert.equal(
      await page.eval(
        `[...document.querySelectorAll(".pd-board-title bdi")].some((e) => e.scrollWidth > e.clientWidth + 1)`,
      ),
      false,
      "the title is whole",
    );
    await rest(".pd-board-hit");
    assert.equal(await exists(PEEK), false);
  }
});

test("a pointer that leaves before the delay opens nothing", async () => {
  await paired(waiting(LONG_TITLE));
  await over(".pd-board-hit");
  assert.equal(await page.eval("globalThis.__held.size"), 1, "the delay is running");
  await away();
  assert.equal(await page.eval("globalThis.__held.size"), 0, "and leaving ends it");
  await release(page);
  assert.equal(await exists(PEEK), false);
});

test("a press before the delay ends it, and the panel's blur does too", async () => {
  await paired(waiting(LONG_TITLE));
  const { left, top } = await box(".pd-board-time");
  await over(".pd-board-time");
  assert.equal(await page.eval("globalThis.__held.size"), 1);
  await page.mouse("down", Math.round(left) + 2, Math.round(top) + 2);
  await page.mouse("up", Math.round(left) + 2, Math.round(top) + 2);
  assert.equal(await page.eval("globalThis.__held.size"), 0, "a press");
  await paired(waiting(LONG_TITLE));
  await over(".pd-board-hit");
  assert.equal(await page.eval("globalThis.__held.size"), 1);
  await page.eval("void window.dispatchEvent(new Event('blur'))");
  assert.equal(await page.eval("globalThis.__held.size"), 0, "blur");
  await release(page);
  assert.equal(await exists(PEEK), false);
});

test("it closes with the pointer, a press, the panel's blur and another row's pointerenter", async () => {
  const deck = waiting(LONG_TITLE);
  deck.waiting("second", bash("ls"), TWO, 10, 15);
  await paired(deck);
  const open = async () => {
    await rest(".pd-board-hit");
    await page.until(has(PEEK));
  };
  await open();
  await away();
  assert.equal(await exists(PEEK), false, "the pointer leaves");

  await open();
  const { left, top } = await box(".pd-board-time");
  await page.mouse("down", Math.round(left) + 2, Math.round(top) + 2);
  assert.equal(await exists(PEEK), false, "a press");
  await page.mouse("up", Math.round(left) + 2, Math.round(top) + 2);
  await paired(deck);

  await open();
  await page.eval("void window.dispatchEvent(new Event('blur'))");
  assert.equal(await exists(PEEK), false, "blur");

  await away();
  await open();
  // Another row is entered while the pointer has not left this one: only the other row's own event can close it.
  await page.eval(
    `void document.querySelectorAll(${literal(ROW)})[1].dispatchEvent(new PointerEvent("pointerenter"))`,
  );
  assert.equal(await exists(PEEK), false, "another row's pointerenter");
});

/** The popover's border and padding, which it is moved out by so that its text stands where the row's title text does (`peek.css`). */
const OUT = { x: 11, y: 9 };
const TITLE = ".pd-board-title";
const TEXT = `${TITLE} bdi`;

test("it stands over the title: its text starts where the title's does and its right edge is the title's, so no end of the cut title shows beside it", async () => {
  await paired(waiting(LONG_TITLE, LONG_COMMAND));
  await rest(".pd-board-hit");
  await page.until(has(PEEK));
  const peek = await box(PEEK);
  const title = await box(TITLE);
  const near = (a: number, b: number) => Math.abs(a - b) <= 2;
  assert.ok(near(peek.left, title.left - OUT.x), `left: ${JSON.stringify({ peek, title })}`);
  assert.ok(near(peek.top, title.top - OUT.y), `top: ${JSON.stringify({ peek, title })}`);
  // Moved out on the left by its border and padding, it reaches the title's right edge: the ellipsis of the cut title is under it, and
  // nothing of the title shows beside it.
  assert.ok(near(peek.right, title.right), `right: ${JSON.stringify({ peek, title })}`);
  assert.ok(
    peek.right <= title.right + 1,
    `never right of the title: ${JSON.stringify({ peek, title })}`,
  );
  const text = await box(TEXT);
  const shown = await box(".pd-peek-title");
  assert.ok(near(shown.left, text.left), `text left: ${JSON.stringify({ shown, text })}`);
  assert.ok(near(shown.top, text.top), `text top: ${JSON.stringify({ shown, text })}`);
  const [wide, high] = await page.eval<[number, number]>("[innerWidth, innerHeight]");
  assert.ok(
    peek.left >= 0 && peek.top >= 0 && peek.right <= wide && peek.bottom <= high,
    `inside the window: ${JSON.stringify({ peek, wide, high })}`,
  );
  const time = await box(".pd-board-time");
  assert.equal(meets(peek, time), false, "clear of the time");
});

test("a row with an empty detail stands the popover over its title too", async () => {
  await paired(running(LONG_TITLE));
  assert.equal(await page.text(".pd-board-detail"), "");
  await rest(".pd-board-hit");
  await page.until(has(PEEK));
  const peek = await box(PEEK);
  const title = await box(TITLE);
  assert.ok(Math.abs(peek.top - (title.top - OUT.y)) <= 2, JSON.stringify({ peek, title }));
  assert.ok(Math.abs(peek.left - (title.left - OUT.x)) <= 2, JSON.stringify({ peek, title }));
});

test("a very long title is cut after three lines", async () => {
  await paired(running("title ".repeat(80)));
  await rest(".pd-board-hit");
  await page.until(has(PEEK));
  const lines = await page.eval<number>(
    `(() => { const e = document.querySelector(".pd-peek-title"); return Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)); })()`,
  );
  assert.equal(lines, 3);
});

test("a press on the same row's Allow, under the open popover, reaches the button", async () => {
  await paired(waiting(THREE_LINES, LONG_COMMAND));
  await rest(".pd-board-hit");
  await page.until(has(PEEK));
  assert.ok(meets(await box(PEEK), await box(ANSWERS, 0)), "the popover is over the row's Allow");
  const before = (await page.calls()).length;
  const { left, right, top, bottom } = await box(ANSWERS, 0);
  const [x, y] = [Math.round((left + right) / 2), Math.round((top + bottom) / 2)];
  await page.mouse("move", x, y);
  await page.mouse("down", x, y);
  await page.mouse("up", x, y);
  await page.until(`1`);
  const sent = (await page.calls()).slice(before).filter(({ method }) => method === "send");
  assert.equal(sent.length, 1, "the answer was sent");
});

test("a press on the hovered row opens the thread, as it does without the popover", async () => {
  await paired(waiting(LONG_TITLE));
  await rest(".pd-board-time");
  await page.until(has(PEEK));
  const from = (await page.calls()).length;
  const { left, right, top, bottom } = await box(".pd-board-time");
  const [x, y] = [Math.round((left + right) / 2), Math.round((top + bottom) / 2)];
  await page.mouse("down", x, y);
  await page.mouse("up", x, y);
  const asked = (await page.calls()).slice(from).map(({ method }) => method);
  assert.deepEqual(
    asked.filter((method) => method === "showMain"),
    ["showMain"],
  );
  assert.equal(await exists(PEEK), false);
});

test("it does not open while the row's own request card is open", async () => {
  await paired(waiting(LONG_TITLE, LONG_COMMAND));
  await page.click(WORDS);
  await page.until(has(".pd-board-open .pd-card"));
  await away();
  await rest(".pd-board-hit");
  assert.equal(await exists(PEEK), false);
});

test("a card opened without a press while the popover shows takes it away", async () => {
  await paired(waiting(LONG_TITLE, LONG_COMMAND));
  await rest(".pd-board-hit");
  await page.until(has(PEEK));
  // Not by a press (which would close it by itself): what a keyboard or a screen reader's activation does.
  await page.eval(`void document.querySelector(${literal(DETAIL)}).click()`);
  await page.until(has(".pd-board-open .pd-card"));
  assert.equal(await exists(PEEK), false);
});

/** The window as the main process makes it: as tall as the page asks, its top where it was. */
async function follow(): Promise<{ asked: number; high: number }> {
  const fitted = async () =>
    ((await calls(page, "fitWindow")).at(-1) as { height: number } | undefined)?.height as number;
  const asked = await fitted();
  await page.resize(290, asked);
  return { asked, high: await page.eval<number>("innerHeight") };
}

test("with the one row of the least page the popover is inside the window and the page is not grown", async () => {
  await paired(waiting(THREE_LINES, LONG_COMMAND));
  // With no header the row stands at the top of the page, so the popover has the least room.
  await page.eval(
    `void document.querySelector(".pd-panel-header").style.setProperty("display", "none")`,
  );
  await frames(page);
  const least = await follow();
  await rest(".pd-board-hit");
  await page.until(has(PEEK));
  await frames(page);
  assert.equal(await page.eval(`document.querySelector(".pd-panel").style.minHeight`), "");
  assert.equal((await follow()).asked, least.asked, "the page asks for no more height");
  const peek = await box(PEEK);
  assert.ok(peek.top >= 0 && peek.bottom <= least.high, JSON.stringify({ peek, least }));
});

test("at the foot of a tall page it opens over the row's own title, inside the window", async () => {
  const deck = new Deck();
  for (let i = 0; i < 10; i++) deck.waiting(`${LONG_TITLE} ${i}`, bash("ls"), ONE, i, i + 20);
  await paired(deck);
  const { high } = await follow();
  const list = ".pd-panel-list";
  await page.eval(`void (document.querySelector(${literal(list)}).scrollTop = 1e6)`);
  await frames(page);
  const last = 9;
  await over(".pd-board-hit", last);
  await release(page);
  await page.until(has(PEEK));
  const peek = await box(PEEK);
  const title = await box(TITLE, last);
  assert.ok(Math.abs(peek.top - (title.top - OUT.y)) <= 2, JSON.stringify({ peek, title }));
  assert.ok(peek.top >= 0 && peek.bottom <= high, JSON.stringify({ peek, high }));
});
