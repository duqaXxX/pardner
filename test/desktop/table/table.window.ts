/**
 * The table window's page in a real window (`TableWindow.swift`, `TableWindowTests`): the whole table at its
 * natural widths, its title, `Copy`, the height the window takes, Escape and hostile text. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Content } from "../../../desktop/host-interface.ts";
import type { Fixtures } from "../fake-host.ts";
import { count, rect } from "../rows/page.ts";
import { problems } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { hostileTexts } from "../window/pages/hostile-texts.ts";
import { testPages } from "../window/pages.ts";
import { calls, frames, PREFS } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

const SCROLL = ".pd-table-scroll";
const COPY = ".pd-table-foot button";

const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
function grid(columns: number, cell: string, rows = 3): string {
  const header = Array.from({ length: columns }, (_, n) => `h${n}`);
  const body = Array.from({ length: rows - 1 }, () => row(Array(columns).fill(cell)));
  return [row(header), row(Array(columns).fill("---")), ...body].join("\n");
}
const WORD = "abcdefghijklmnopqrst";

/** The window of `content`, with its page run up to its drawing. */
async function load(content: Content | null, fixtures: Fixtures = {}) {
  await page.load(
    "table.html",
    {
      windowContent: content,
      closeWindow: undefined,
      writeClipboard: undefined,
      openLink: undefined,
      fitWindow: undefined,
      prefs: PREFS,
      ...fixtures,
    },
    { kind: "table", ...(content && { content }) },
  );
}

async function table(text: string, piece = 0, size = 14) {
  await load({ kind: "table", text, piece, size });
  await page.until("document.querySelector('table') !== null");
  await page.eval("document.fonts.ready.then(() => true)");
  await frames(page);
}

const closes = async () => (await calls(page, "closeWindow")).length;
const heights = async () =>
  ((await calls(page, "fitWindow")) as { height: number }[]).map((call) => call.height);

test("the window takes the first headers as its title and holds the whole table, no cell wrapped", async () => {
  await table(`Intro\n\n${grid(20, WORD, 4)}`, 1);
  assert.equal(await page.eval("document.title"), "h0, h1, h2");
  assert.equal(await count(page, "th"), 20);
  assert.equal(await count(page, "tr"), 4);
  assert.equal(await count(page, ".pd-md-table-open"), 0, "no preview in its own window");
  for (const height of await page.eval<number[]>(
    "[...document.querySelectorAll('tr')].map((el) => el.getBoundingClientRect().height)",
  ))
    assert.ok(height < 40, `${height}`);
  assert.deepEqual(await problems(page), []);
});

test("a table past the window scrolls both ways over a Copy that stays in view", async () => {
  await table(grid(20, WORD, 30));
  const sizes = await page.eval<Record<string, boolean>>(
    `((s) => ({ across: s.scrollWidth > s.clientWidth, down: s.scrollHeight > s.clientHeight,
      page: document.documentElement.scrollHeight > innerHeight || document.documentElement.scrollWidth > innerWidth }))(document.querySelector("${SCROLL}"))`,
  );
  assert.deepEqual(sizes, { across: true, down: true, page: false });
  const button = await rect(page, COPY);
  assert.ok(button.bottom <= (await page.eval<number>("innerHeight")));
  assert.ok(button.right > (await page.eval<number>("innerWidth")) - 24, "at the right");
  // Scrolled to its end, the last column is there to read.
  await page.eval(`void (document.querySelector("${SCROLL}").scrollLeft = 1e6)`);
  assert.ok((await rect(page, "th:last-child")).right <= (await page.eval<number>("innerWidth")));
});

test("a table narrower than the window stands in its middle", async () => {
  await table("| a | b |\n|---|---|\n| 1 | 2 |");
  const card = await rect(page, ".pd-md-table");
  const width = await page.eval<number>("innerWidth");
  assert.ok(card.right - card.left < 200);
  assert.ok(Math.abs(card.left - (width - card.right)) <= 1.5);
});

test("the window draws the table at the pane's size", async () => {
  await table(grid(2, "x"), 0, 14);
  assert.equal(await page.style("td", "font-size"), "13px");
  assert.equal(await page.style("th", "font-size"), "12px");
  await table(grid(2, "x"), 0, 13);
  assert.equal(await page.style("td", "font-size"), "12px");
  assert.equal(await page.style("th", "font-size"), "12px");
});

test("the window takes the height of the table and its Copy", async () => {
  await table(grid(3, "x", 10));
  await waitFor("the fit", async () => (await heights()).length > 0);
  const wanted = await page.eval<number>(
    `Math.ceil(document.querySelector(".pd-table-pad").getBoundingClientRect().height
      + document.querySelector(".pd-table-end").getBoundingClientRect().height)`,
  );
  await waitFor("the height", async () => (await heights()).at(-1) === wanted);
  assert.ok(wanted > 330 && wanted < 480, `${wanted}`);
});

test("a window of a table of one row keeps the least height, and a tall one stops at the screen's", async () => {
  await table("| a |\n|---|");
  await waitFor("the fit", async () => (await heights()).length > 0);
  assert.ok(((await heights()).at(-1) ?? 0) >= 100);
  await table(grid(2, "x", 400));
  await waitFor("the fit", async () => (await heights()).length > 0);
  // The screen's height is set here: the real one can change between the page's read and the test's.
  await page.eval(`(() => {
    Object.defineProperty(screen, "availHeight", { get: () => 500, configurable: true });
    // A taller content box is what the page's observer hears: padding alone is not part of it.
    document.querySelector(".pd-table-pad").appendChild(document.createElement("div")).style.height = "1px";
    return true;
  })()`);
  await waitFor("the screen's limit", async () => (await heights()).at(-1) === 460);
});

test("a window resized sideways keeps the height its owner gave it: one height is sent once", async () => {
  await table(grid(3, "x", 10));
  await waitFor("the fit", async () => (await heights()).length > 0);
  await frames(page);
  const sent = await heights();
  const before = await page.eval<{ width: number; height: number }>(
    "({ width: innerWidth, height: innerHeight })",
  );
  await page.resize(before.width + 100, before.height + 150);
  await page.until(`innerWidth === ${before.width + 100}`);
  await frames(page);
  assert.deepEqual(await heights(), sent);
  await page.resize(before.width, before.height);
});

test("Copy puts the table on the clipboard as Markdown", async () => {
  const source =
    "| File | Notes |\n|---|---|\n| a\\|b | see [docs](https://example.com/a) and `x` |";
  await table(`Before.\n\n${source}`, 1);
  assert.equal(await page.text(COPY), "Copy");
  await page.click(COPY);
  await waitFor("the copy", async () => (await calls(page, "writeClipboard")).length === 1);
  assert.deepEqual(await calls(page, "writeClipboard"), [{ text: source }]);
});

test("the cells are selected as text, without the button", async () => {
  await table(grid(3, "word"));
  await page.selectAll();
  await page.until("getSelection().toString().includes('word')");
  assert.equal(await page.eval("getSelection().toString().includes('Copy')"), false);
});

test("a link in a cell asks before it opens, and Escape then closes the question alone", async () => {
  await table("| a |\n|---|\n| [docs](https://example.com/a) |");
  await page.click("td [role=link]");
  await page.until("document.querySelector('dialog[open]') !== null");
  await page.press("Escape");
  await page.until("document.querySelector('dialog[open]') === null");
  await frames(page);
  assert.equal(await closes(), 0);
  await page.press("Escape");
  await waitFor("the close", async () => (await closes()) === 1);
});

test("a window with no table to show closes", async () => {
  for (const content of [
    null,
    { kind: "table", text: "a paragraph", piece: 0, size: 14 },
    { kind: "table", text: grid(2, "x"), piece: 7, size: 14 },
  ] as const) {
    await load(content);
    await waitFor("the close", async () => (await closes()) === 1);
    assert.equal(await count(page, "table"), 0);
  }
});

test("the window follows this Mac's appearance", async () => {
  await load(
    { kind: "table", text: grid(2, "x"), piece: 0, size: 14 },
    { prefs: { ...PREFS, appearance: "Dark" } },
  );
  await page.until("document.documentElement.dataset.theme === 'dark'");
  await page.emit("prefs:changed", { ...PREFS, appearance: "Light" });
  await page.until("document.documentElement.dataset.theme === 'light'");
});

test("hostile text in the cells makes no element that runs or loads", async () => {
  const cells = hostileTexts("http://127.0.0.1:1").map((text) =>
    text.replaceAll(/\r?\n/g, " ").replaceAll("|", "\\|"),
  );
  const text = [
    row(["<img src=x onerror=__pwn(1)>"]),
    row(["---"]),
    ...cells.map((c) => row([c])),
  ].join("\n");
  await load({ kind: "table", text: text.slice(0, 15_000), piece: 0, size: 14 });
  await page.until("document.querySelector('table') !== null");
  await frames(page);
  assert.equal(
    await page.eval(
      `document.querySelectorAll("img, script:not([src^='./assets'], [src^='../assets']), iframe, object, embed, form, input, [onerror], [onload], a[href]").length`,
    ),
    0,
  );
  assert.deepEqual(await page.eval("globalThis.__hits"), []);
  assert.deepEqual(await problems(page), []);
  assert.ok(
    (await page.eval<string>(`document.querySelector(${literal(SCROLL)}).textContent`)).length >
      100,
  );
});
