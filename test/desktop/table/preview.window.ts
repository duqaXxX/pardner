/**
 * A wide table in a message's column, in a real window (`TableCard`, `TableWindowTests`): the preview of the columns
 * that fit, its footer, and the click that opens the table's window. Synthetic content.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { enter, problems } from "../window/components.ts";
import { literal, openPage, type Page } from "../window/page-driver.ts";
import { testPages } from "../window/pages.ts";
import { calls, frames } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
});
after(() => page.close());

/** Draws `text` in a column `width` wide, in a window of `kind`. */
async function draw(text: string, width = 400, kind: "main" | "reply" = "main"): Promise<void> {
  await page.load(
    "markdown.html",
    { openWindow: { is: "opened" }, openLink: undefined, writeClipboard: undefined },
    { kind },
  );
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.eval("document.fonts.ready.then(() => true)");
  await widen(width);
  await page.eval(`show(${literal(text)})`);
  await frames(page);
}
const widen = (width: number) =>
  page.eval(`void (document.getElementById("root").style.width = "${width}px")`);

const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
/** A table of `columns` columns of `cell`, a header and `rows - 1` body rows. */
function grid(columns: number, cell: string, rows = 3): string {
  const header = Array.from({ length: columns }, (_, n) => `h${n}`);
  const body = Array.from({ length: rows - 1 }, () => row(Array(columns).fill(cell)));
  return [row(header), row(Array(columns).fill("---")), ...body].join("\n");
}
const WORD = "abcdefghijklmnopqrst";
const WIDE = grid(20, WORD);

const CARD = ".pd-md-table";
const OPEN = ".pd-md-table-open";

interface Drawn {
  fit: string;
  /** The columns whose header is drawn. */
  shown: number;
  card: { left: number; right: number; top: number; bottom: number; height: number };
  scrolls: boolean;
  pageScrolls: boolean;
  /** The right edge of the last drawn header cell. */
  last: number;
  rows: number[];
}
const drawn = (at = 0) =>
  page.eval<Drawn>(
    `(() => { const card = document.querySelectorAll("${CARD}")[${at}];
      const heads = [...card.querySelectorAll("th")].filter((el) => getComputedStyle(el).opacity !== "0");
      const r = card.getBoundingClientRect();
      return { fit: card.className.match(/pd-md-table-(preview|squeezed)/)?.[1] ?? "whole", shown: heads.length,
        card: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height },
        scrolls: card.scrollWidth > card.clientWidth && getComputedStyle(card).overflowX !== "clip",
        pageScrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        last: heads.at(-1).getBoundingClientRect().right,
        rows: [...card.querySelectorAll("tr")].map((el) => el.getBoundingClientRect().height) }; })()`,
  );

const opened = () => calls(page, "openWindow");
async function pressAt(x: number, y: number): Promise<void> {
  await page.mouse("move", x, y);
  await page.mouse("down", x, y);
  await page.mouse("up", x, y);
}

test("a table that fits is drawn whole, with no footer and nothing to open", async () => {
  await draw("| File | Lines |\n|---|---|\n| a.ts | 1,204 |\n| b.ts | 88 |");
  const found = await drawn();
  assert.equal(found.fit, "whole");
  assert.equal(found.shown, 2);
  assert.equal(await page.eval(`document.querySelectorAll("${OPEN}").length`), 0);
  assert.notEqual(await page.style(`${CARD} td`, "cursor"), "pointer");
  // Three rows of 32 and two rules of 1, in the card's two borders.
  assert.ok(Math.abs(found.card.height - 100) <= 1.5, `${found.card.height}`);
});

test("a table that does not fit is a preview of the columns that fit, with no side scroll and a footer", async () => {
  await draw(WIDE);
  const found = await drawn();
  assert.equal(found.fit, "preview");
  assert.equal(found.scrolls, false, "no sideways scroll, so no bar");
  assert.equal(found.pageScrolls, false);
  assert.ok(found.shown >= 1 && found.shown < 20, `${found.shown}`);
  const left = 20 - found.shown;
  assert.equal(await page.text(OPEN), `+${left} columns · Open table`);
  assert.ok(found.last <= found.card.right - 12, "a column is never drawn part way into the fade");
  assert.equal(found.rows.length, 3);
  for (const height of found.rows) assert.ok(height < 40, `every row is one line: ${height}`);
  assert.match(await page.style(".pd-md-table-view", "mask-image"), /linear-gradient/);
  // The header's ground and the rules run to the card's edge, past the last column drawn.
  const head = await page.eval<number>(
    "document.querySelector('thead tr').getBoundingClientRect().right",
  );
  assert.ok(head >= found.card.right - 1.5, `${head} in ${found.card.right}`);
  assert.deepEqual(await problems(page), []);
});

test("a preview shows every row of a tall table", async () => {
  await draw(grid(20, WORD, 3));
  const few = (await drawn()).card.height;
  await draw(grid(20, WORD, 30));
  const tall = (await drawn()).card.height;
  assert.ok(Math.abs(tall - few - 27 * 33) <= 2, `${tall - few}`);
});

test("a first column wider than the card is cut at its edge, and the footer counts the others", async () => {
  // Eight more columns whose floors do not fit beside it.
  const columns = ["w".repeat(300), ...Array(8).fill(WORD)];
  await draw([row(columns), row(Array(9).fill("---")), row(columns)].join("\n"));
  const found = await drawn();
  assert.equal(found.fit, "preview");
  assert.equal(found.shown, 1);
  assert.equal(found.scrolls, false);
  assert.equal(found.pageScrolls, false);
  assert.ok(found.card.right - found.card.left <= 400, "the card keeps the column's width");
  assert.equal(await page.text(OPEN), "+8 columns \u00B7 Open table");
});

test("a table that fits only by wrapping wraps, no column under its floor and nothing to scroll", async () => {
  // A column of words so long that sharing the width by what each holds would crush its neighbour.
  const long = "one two three four five six seven eight nine ten ".repeat(12).trim();
  await draw(`| Long | Mid | n |\n|---|---|---|\n| ${long} | ${WORD.slice(0, 16)} | 7 |`, 360);
  const found = await drawn();
  assert.equal(found.fit, "squeezed");
  assert.equal(found.shown, 3);
  assert.equal(found.scrolls, false);
  const widths = await page.eval<number[]>(
    `[...document.querySelectorAll("th")].map((el) => { const style = getComputedStyle(el);
      return el.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight); })`,
  );
  assert.ok((widths[0] ?? 0) >= 89.5 && (widths[1] ?? 0) >= 89.5, `${widths}`);
  assert.ok((widths[2] ?? 90) < 40, `a column of one figure keeps its own width: ${widths}`);
  const table = await page.eval<number>(
    "document.querySelector('table').getBoundingClientRect().width",
  );
  assert.ok(table <= 358.5, `${table}`);
});

test("a click anywhere on a preview opens the table's window with the text and the table's place", async () => {
  // A link in the first column, which a preview draws.
  const cells = [
    "[docs](https://example.com/a)",
    ...Array(18).fill(WORD),
    "[last](https://example.com/b)",
  ];
  const wide = [
    row(Array.from({ length: 20 }, (_, n) => `h${n}`)),
    row(Array(20).fill("---")),
    row(cells),
  ];
  const text = `Intro\n\n${wide.join("\n")}`;
  await draw(text);
  const card = (await drawn()).card;
  const link = await page.eval<{ x: number; y: number }>(
    `(() => { const el = document.querySelector("td .pd-md-link"); const r = el.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
  );
  const spots = [
    link,
    { x: Math.round(card.left) + 4, y: Math.round(card.top) + 4 },
    { x: Math.round(card.right) - 4, y: Math.round(card.top) + 16 },
    { x: Math.round(card.left) + 40, y: Math.round(card.bottom) - 12 },
    { x: Math.round(card.right) - 4, y: Math.round(card.bottom) - 4 },
  ];
  for (const [n, spot] of spots.entries()) {
    assert.equal(
      await page.eval(`getComputedStyle(document.elementFromPoint(${spot.x}, ${spot.y})).cursor`),
      "pointer",
      JSON.stringify(spot),
    );
    await pressAt(spot.x, spot.y);
    await waitFor(`call ${n + 1}`, async () => (await opened()).length === n + 1);
  }
  const content = { kind: "table", text, piece: 1, size: 14 };
  assert.deepEqual(
    await opened(),
    spots.map(() => ({ content })),
  );
  assert.equal(
    await page.eval("document.querySelectorAll('dialog[open]').length"),
    0,
    "no link is followed",
  );
  assert.equal(await page.eval("String(getSelection())"), "");
});

test("a preview is one stop of the keyboard, named by its footer, that Enter opens", async () => {
  const cells = ["[docs](https://example.com/a)", ...Array(19).fill(WORD)];
  const text = [row(Array(20).fill("h")), row(Array(20).fill("---")), row(cells)].join("\n");
  await draw(text);
  assert.equal(
    await page.eval("document.querySelectorAll('[tabindex], button, [role=link]').length"),
    1,
  );
  assert.equal(
    await page.eval(
      `document.getElementById(document.querySelector("${OPEN}").getAttribute("aria-describedby")).textContent`,
    ),
    "Opens the whole table in a window",
  );
  await page.press("Tab");
  assert.equal(await page.eval(`document.activeElement.matches("${OPEN}")`), true);
  await enter(page);
  await waitFor("the open", async () => (await opened()).length === 1);
});

test("a selection across a preview holds every column, those left out too, and not the footer", async () => {
  // The columns left out are told apart from the drawn ones by their last cell.
  const cells = [...Array(19).fill(WORD), "last-cell"];
  const text = [row(Array(20).fill("h")), row(Array(20).fill("---")), row(cells)].join("\n");
  await draw(`Before.\n\n${text}\n\nAfter.`);
  assert.equal((await drawn()).fit, "preview");
  await page.selectAll();
  await page.until("String(getSelection()).includes('After.')");
  const selected = await page.eval<string>("String(getSelection())");
  assert.ok(selected.includes("last-cell"), selected);
  assert.ok(!selected.includes("Open table"), selected);
});

test("each table of a text opens its own, one inside a quote too", async () => {
  const quoted = WIDE.split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  const text = `${WIDE}\n\nBetween.\n\n${quoted}`;
  await draw(text);
  assert.equal(await page.eval(`document.querySelectorAll("${OPEN}").length`), 2);
  await page.eval(`document.querySelectorAll("${OPEN}")[1].click()`);
  await waitFor("the open", async () => (await opened()).length === 1);
  assert.deepEqual(await opened(), [{ content: { kind: "table", text, piece: 2, size: 14 } }]);
});

test("the table follows its column's width: preview when narrow, whole again when wide", async () => {
  await draw(grid(6, WORD), 300);
  assert.equal((await drawn()).fit, "preview");
  const narrow = (await drawn()).shown;
  await widen(500);
  await page.until(
    `[...document.querySelectorAll("th")].filter((el) => getComputedStyle(el).opacity !== "0").length > ${narrow}`,
  );
  await widen(1200);
  await page.until(
    `!document.querySelector("${CARD}").matches(".pd-md-table-preview, .pd-md-table-squeezed")`,
  );
  assert.equal(await page.eval(`document.querySelectorAll("${OPEN}").length`), 0);
  await widen(300);
  await page.until(`document.querySelector("${CARD}").matches(".pd-md-table-preview")`);
  assert.equal((await drawn()).shown, narrow);
  assert.deepEqual(await problems(page), []);
});

test("a table drawn while its column is not displayed is measured when it is", async () => {
  await page.load("markdown.html", { openWindow: { is: "opened" } });
  await page.until("document.documentElement.dataset.ready === 'true'");
  await page.eval(`void (document.getElementById("root").style.display = "none")`);
  await page.eval(`show(${literal(WIDE)})`);
  await frames(page);
  await page.eval(
    `void Object.assign(document.getElementById("root").style, { display: "block", width: "400px" })`,
  );
  await page.until(`document.querySelector("${CARD}").matches(".pd-md-table-preview")`);
});

test("a text that changes is measured again", async () => {
  await draw(WIDE);
  await page.eval(`show(${literal("| a | b |\n|---|---|\n| 1 | 2 |")})`);
  assert.equal((await drawn()).fit, "whole");
  await page.eval(`show(${literal(grid(6, WORD))})`);
  assert.equal((await drawn()).fit, "preview");
});

test("in a window that opens no other, a wide table scrolls inside its card, as before", async () => {
  await draw(WIDE, 400, "reply");
  const found = await drawn();
  assert.equal(found.fit, "whole");
  assert.equal(found.shown, 20);
  assert.equal(found.scrolls, true);
  assert.equal(found.pageScrolls, false);
  assert.equal(await page.eval(`document.querySelectorAll("${OPEN}").length`), 0);
});
