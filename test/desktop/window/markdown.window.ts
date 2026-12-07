/**
 * The Markdown view in a real window (design 5.1, for P2b): what `MarkdownViewTests.swift` checks of what is drawn,
 * as page tests on the fake host. The cases that test SwiftUI's own layout (`ViewThatFits`, `TableFit`'s widths,
 * `NSHostingView` heights, AppKit's text view) are listed in the part's report with the reason each is not ported.
 * Each case draws one text with the test page's `show` and reads the page back; nothing waits a fixed time.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { parse } from "../../../desktop/pages/shared/markdown/parse.ts";
import { attribute, computed, problems } from "./components.ts";
import { literal, openPage, type Page } from "./page-driver.ts";
import { testPages } from "./pages.ts";
import { waitFor } from "./wait.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  // The first page of a window loads its fonts and styles: the first case is not the one that pays for it.
  await page.load("markdown.html", { writeClipboard: undefined, openLink: undefined });
  await page.until("document.documentElement.dataset.ready === 'true'");
});
after(() => page.close());

/** Loads a clean page in a theme and draws `text` (`foldKey` as the thread gives it, none by default). */
async function draw(
  text: string,
  options: { theme?: "light" | "dark"; foldKey?: string; width?: number } = {},
): Promise<void> {
  await page.load("markdown.html", { writeClipboard: undefined, openLink: undefined });
  await page.until("document.documentElement.dataset.ready === 'true'");
  if (options.theme === "dark") await page.eval("document.documentElement.dataset.theme = 'dark'");
  if (options.width !== undefined)
    await page.eval(`void (document.getElementById("root").style.width = "${options.width}px")`);
  await page.eval(`show(${literal(text)}, ${literal(options.foldKey)})`);
}

/** The result of `read` for every element `selector` names, in order. */
const all = <T>(selector: string, read: string): Promise<T[]> =>
  page.eval<T[]>(`[...document.querySelectorAll(${literal(selector)})].map((el) => ${read})`);
const style = (selector: string, property: string) => page.style(selector, property);
const rect = (selector: string) =>
  page.eval<{
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
  }>(
    `(() => { const r = document.querySelector(${literal(selector)}).getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })()`,
  );
const calls = async (method: string) =>
  (await page.calls()).filter((call) => call.method === method);
/** A real click at the centre of the `n`th element `selector` names (the driver's `click` takes the first). */
async function clickNth(selector: string, n: number): Promise<void> {
  const at = await page.eval<{ x: number; y: number }>(
    `(() => { const el = document.querySelectorAll(${literal(selector)})[${n}]; el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`,
  );
  await page.mouse("move", at.x, at.y);
  await page.mouse("down", at.x, at.y);
  await page.mouse("up", at.x, at.y);
}

/** Waits until the page has asked the host `count` times for `method`: a click reaches the host on a later turn. */
const asked = (method: string, count: number) =>
  waitFor(`${count} ${method} calls`, async () => (await calls(method)).length >= count);

const SAMPLE = [
  "# Title",
  "## Second",
  "Some *emphasis*, **strong**, ~~gone~~, `code` and a [link](https://example.com/x).",
  "- one\n  - nested\n\n1. first\n2. second",
  "> quoted",
  "```swift\nlet x = 1\n```",
  "| File | Lines |\n|---|---|\n| a.ts | 1,204 |",
  "---",
].join("\n\n");

test("every kind of piece is drawn as the element that says what it is", async () => {
  await draw(SAMPLE);
  const root = "document.getElementById('root')";
  const found = await page.eval<Record<string, unknown>>(
    `(() => { const q = (s) => [...${root}.querySelectorAll(s)];
      return {
        headings: q("h1,h2,h3,h4,h5,h6").map((el) => el.tagName + ":" + el.textContent),
        paragraphs: q("p").length, emphasis: q("em").map((el) => el.textContent),
        strong: q("strong").map((el) => el.textContent), strike: q("del").map((el) => el.textContent),
        code: q("code").map((el) => el.textContent), lists: q("ul").length,
        items: q("li").length, markers: q(".pd-md-marker").map((el) => el.textContent),
        bars: q(".pd-md-bar").length, pre: q("pre").map((el) => el.textContent),
        tables: q("table").length, heads: q("th").map((el) => el.textContent + ":" + el.scope),
        cells: q("td").map((el) => el.textContent), rules: q("hr").length,
        links: q("[role=link]").map((el) => el.tagName + ":" + el.textContent), anchors: q("a, [href]").length,
        language: q(".pd-md-code-lang").map((el) => el.textContent),
      }; })()`,
  );
  assert.deepEqual(found.headings, ["H1:Title", "H2:Second"]);
  assert.equal(found.paragraphs, 1 + 4 + 1, "the sentence, the four items' texts, the quote");
  assert.deepEqual(found.emphasis, ["emphasis"]);
  assert.deepEqual(found.strong, ["strong"]);
  assert.deepEqual(found.strike, ["gone"]);
  assert.deepEqual(found.code, ["code"], "a code span; a fenced block is a pre");
  assert.deepEqual(found.markers, ["•", "•", "1.", "2."]);
  assert.equal(found.items, 4, "a list item for each marker");
  assert.equal(found.bars, 1, "the quote's bar");
  assert.deepEqual(found.pre, ["let x = 1"]);
  assert.deepEqual(found.language, ["swift"]);
  assert.equal(found.tables, 1);
  assert.deepEqual(found.heads, ["File:col", "Lines:col"]);
  assert.deepEqual(found.cells, ["a.ts", "1,204"]);
  assert.equal(found.rules, 1);
  assert.deepEqual(found.links, ["SPAN:link"]);
  assert.equal(
    found.anchors,
    0,
    "no anchor and no element with an href: a link is a span with the link role",
  );
  assert.deepEqual(await problems(page), []);
});

test("the lists, the table, the headings and the buttons are named for a screen reader", async () => {
  await draw(SAMPLE);
  const named = await page.eval<Record<string, unknown>>(
    `(() => { const q = (s) => [...document.querySelectorAll(s)];
      return {
        listChildren: q("ul > *").map((el) => el.tagName),
        levels: q("h1,h2").map((el) => el.tagName),
        tableHead: q("table > thead > tr > th[scope=col]").length, tableBody: q("table > tbody > tr > td").length,
        copy: q("button").filter((el) => el.getAttribute("aria-label") === "Copy code").length,
        unnamed: q("button").filter((el) => !(el.getAttribute("aria-label") || el.textContent.trim())).length,
        hidden: q("[aria-hidden=true]").map((el) => el.className.baseVal ?? el.className),
      }; })()`,
  );
  assert.deepEqual(named.listChildren, ["LI", "LI", "LI", "LI"]);
  assert.deepEqual(named.levels, ["H1", "H2"]);
  assert.equal(named.tableHead, 2);
  assert.equal(named.tableBody, 2);
  assert.equal(named.copy, 1, "the copy button is named");
  assert.equal(named.unnamed, 0, "every button has a name");
  assert.deepEqual(
    (named.hidden as string[]).filter((name) => !name.startsWith("pd-md-bar") && name !== ""),
    [],
    "only the decorative bars and the button's icon are hidden from a screen reader",
  );
});

test("a heading is semibold, level 1 is 16 on 24 and the others 14 on 22", async () => {
  await draw("# one\n\n## two\n\n###### six\n\ntext");
  assert.deepEqual(await all("h1,h2,h3,h4,h5,h6", "getComputedStyle(el).fontSize"), [
    "16px",
    "14px",
    "14px",
  ]);
  assert.deepEqual(await all("h1,h2,h6", "getComputedStyle(el).lineHeight"), [
    "24px",
    "22px",
    "22px",
  ]);
  assert.deepEqual(await all("h1,h2,h6", "getComputedStyle(el).fontWeight"), ["600", "600", "600"]);
  assert.equal(await style("p", "font-size"), "14px");
  assert.equal(await style("p", "line-height"), "22px");
  assert.equal(await style("p", "font-weight"), "400");
  assert.match(await style("p", "font-family"), /^Inter,/);
});

test("strong is one step heavier, emphasis is italic, strikethrough is a line", async () => {
  await draw("a **b** *c* ~~d~~ ***e***\n\n# h **b**");
  assert.equal(await style("p strong", "font-weight"), "600", "a regular base goes to semibold");
  assert.equal(await style("h1 strong", "font-weight"), "700", "a semibold base goes to bold");
  assert.equal(await style("p em", "font-style"), "italic");
  assert.match(await style("p del", "text-decoration-line"), /line-through/);
  assert.equal(
    await page.eval(
      `(() => { const el = [...document.querySelectorAll("p strong")].find((e) => e.textContent === "e");
        return getComputedStyle(el).fontWeight + " " + getComputedStyle(el).fontStyle; })()`,
    ),
    "600 italic",
    "strong and emphasis combine",
  );
});

test("a code span is mono 12.5 on the code ground in a paragraph, and muted with no ground in a list and a cell", async () => {
  await draw("a `b` c\n\n- d `e`\n\n| f |\n|---|\n| `g` |");
  const spans = await all<string>("code", "el.textContent");
  assert.deepEqual(spans, ["b", "e", "g"]);
  assert.match(await style("p code", "font-family"), /^"JetBrains Mono",/);
  assert.equal(await style("p code", "font-size"), "12.5px");
  assert.equal(
    await style("p code", "background-color"),
    await computed(page, "background-color", "var(--color-code-inline)"),
  );
  assert.equal(await style("p code", "border-radius"), "4px", "the code radius token");
  assert.equal(
    await style("p code", "padding-left"),
    "5px",
    "the code pad and the edge, as InlineCodeText widens a span",
  );
  const quiet = (n: number) => `[...document.querySelectorAll("code")][${n}]`;
  const muted = await computed(page, "color", "var(--color-muted)");
  for (const n of [1, 2]) {
    assert.equal(
      await page.eval(`getComputedStyle(${quiet(n)}).backgroundColor`),
      "rgba(0, 0, 0, 0)",
      `span ${n} has no ground`,
    );
    assert.equal(
      await page.eval(`getComputedStyle(${quiet(n)}).color`),
      muted,
      `span ${n} is muted`,
    );
    assert.equal(await page.eval(`getComputedStyle(${quiet(n)}).paddingLeft`), "0px");
  }
});

test("the colours are the tokens, in the light theme and in the dark one", async () => {
  const text = "text\n\n```\ncode\n```\n\n| a |\n|---|\n| b |\n\n---\n\n[l](https://example.com/)";
  const seen: Record<string, string[]> = {};
  for (const theme of ["light", "dark"] as const) {
    await draw(text, { theme });
    const want = (token: string, property = "color") =>
      computed(page, property, `var(--color-${token})`);
    assert.equal(await style("p", "color"), await want("text"));
    assert.equal(
      await style(".pd-md-code", "background-color"),
      await want("code-bg", "background-color"),
    );
    assert.equal(
      await style(".pd-md-code", "border-top-color"),
      await want("line", "border-top-color"),
    );
    assert.equal(
      await style(".pd-md-table", "background-color"),
      await want("container", "background-color"),
    );
    assert.equal(
      await style("thead tr", "background-color"),
      await want("table-head", "background-color"),
    );
    assert.equal(await style("hr", "background-color"), await want("line", "background-color"));
    assert.equal(await style("[role=link]", "color"), await want("brand-text"));
    seen[theme] = [
      await style(".pd-md-code", "background-color"),
      await style("thead tr", "background-color"),
      await style("p", "color"),
    ];
  }
  for (const [at, what] of ["the code ground", "the table's header", "the text"].entries())
    assert.notEqual(seen.light?.[at], seen.dark?.[at], `${what} differs between the themes`);
});

test("the space above each piece is its gap token: 16 before a heading, 6 after, 4 between items, 12 around a block", async () => {
  await draw("a\n\n# h\n\nb\n\n- x\n- y\n\nz\n\n```\nc\n```");
  assert.deepEqual(await all(".pd-md-body", "getComputedStyle(el).marginTop"), [
    "0px",
    "16px",
    "6px",
    "10px",
    "4px",
    "10px",
    "12px",
  ]);
});

test("a quote has a 2 point bar and 12 of room, the bar runs through the gap and starts at the text of a new quote", async () => {
  await draw("> a\n>\n> b\n\nc\n\n> d");
  assert.equal(await style(".pd-md-bar", "width"), "2px");
  assert.equal(await style(".pd-md-bar", "margin-right"), "12px");
  assert.equal(
    await style(".pd-md-bar", "background-color"),
    await computed(page, "background-color", "var(--color-line)"),
  );
  assert.deepEqual(
    await all(".pd-md-bar", "getComputedStyle(el).marginTop"),
    ["0px", "0px", "12px"],
    "first, shared with the first, a new quote's",
  );
  assert.deepEqual(
    await all(".pd-md-row", "getComputedStyle(el.querySelector('.pd-md-body')).marginTop"),
    ["0px", "10px", "12px", "12px"],
  );
  const [first, second] = await all<{ bar: number; row: number }>(
    ".pd-md-row:nth-child(-n+2)",
    "({ bar: el.querySelector('.pd-md-bar').getBoundingClientRect().height, row: el.getBoundingClientRect().height })",
  );
  assert.equal(
    second?.bar,
    second?.row,
    "the second paragraph's bar covers the gap above its text",
  );
  assert.ok((first?.bar ?? 0) > 0);
});

test("a list is indented 20 a level with a hanging bullet, and a marker of three digits keeps its width and a gap", async () => {
  await draw("- a\n  - b\n    - c");
  const at = await all<number>(
    ".pd-md-body",
    "el.getBoundingClientRect().left - document.getElementById('root').getBoundingClientRect().left",
  );
  assert.deepEqual(at, [20, 40, 60], "the text starts one step in at each level");
  assert.deepEqual(
    await all(
      ".pd-md-marker",
      "el.getBoundingClientRect().left - document.getElementById('root').getBoundingClientRect().left",
    ),
    [0, 20, 40],
  );
  const hundred = Array.from({ length: 100 }, (_, n) => `${n + 1}. a`).join("\n");
  await draw(hundred);
  const last = await page.eval<{ marker: number; body: number; text: string }>(
    `(() => { const row = [...document.querySelectorAll(".pd-md-row")].pop();
      const marker = row.querySelector(".pd-md-marker"), body = row.querySelector(".pd-md-body");
      const range = document.createRange(); range.selectNodeContents(marker);
      return { marker: range.getBoundingClientRect().right, body: body.getBoundingClientRect().left, text: marker.textContent }; })()`,
  );
  assert.equal(last.text, "100.");
  assert.ok(
    last.body - last.marker >= 6 - 0.5,
    `the marker keeps a gap of 6 before its text: ${last.body - last.marker}`,
  );
  assert.ok(last.marker > 20, "wider than the 9. column: the marker is not cut");
  assert.ok(
    await page.eval(
      "[...document.querySelectorAll('.pd-md-marker')].pop().getBoundingClientRect().width > 20",
    ),
  );
});

test("a code block has a 28 point header with its language and a copy button, on the code ground with a hairline", async () => {
  await draw("```swift\nlet x = 1\n```");
  assert.equal(await style(".pd-md-code-head", "height"), "28px");
  assert.equal(await page.text(".pd-md-code-lang"), "swift");
  assert.equal(await style(".pd-md-code-lang", "font-size"), "12px");
  assert.equal(await style(".pd-md-code", "border-top-width"), "1px");
  assert.equal(await style(".pd-md-code", "border-radius"), "8px");
  assert.match(await style("pre", "font-family"), /^"JetBrains Mono",/);
  assert.equal(await style("pre", "font-size"), "12.5px");
  assert.equal(await style("pre", "line-height"), "20px");
  assert.deepEqual(
    [
      await style("pre", "padding-left"),
      await style("pre", "padding-right"),
      await style("pre", "padding-top"),
      await style("pre", "padding-bottom"),
    ],
    ["12px", "12px", "2px", "12px"],
  );
  const head = await rect(".pd-md-code-head");
  const button = await rect(".pd-md-code-head button");
  assert.ok(
    button.right <= head.right && button.top >= head.top && button.bottom <= head.bottom,
    "the button is in the header",
  );
});

test("a block with no language draws no header strip and keeps its copy button in the top right corner", async () => {
  for (const fence of ["```\n127.0.0.1 localhost\n```", "```   \nx\n```"]) {
    await draw(fence);
    assert.equal(await page.eval("document.querySelectorAll('.pd-md-code-head').length"), 0);
    assert.deepEqual(
      [
        await style("pre", "padding-top"),
        await style("pre", "padding-right"),
        await style("pre", "padding-left"),
      ],
      ["12px", "34px", "12px"],
    );
    const box = await rect(".pd-md-code");
    const button = await rect(".pd-md-code button");
    assert.ok(
      box.right - button.right <= 8 && button.top - box.top <= 8,
      `in the corner: ${JSON.stringify({ box, button })}`,
    );
    assert.ok(button.width <= 20 && button.height <= 20);
  }
  await draw("```swift\nx\n```");
  const named = await rect(".pd-md-code");
  await draw("```\nx\n```");
  assert.ok(
    named.height - (await rect(".pd-md-code")).height >= 16,
    "the 28 point header of a named block is not drawn on a block with none",
  );
});

test("the copy button asks the host to write the code as drawn, an invisible character named", async () => {
  await draw("```ts\na​b\n```");
  assert.equal(await page.text("pre"), "a[U+200B]b", "what is drawn names the invisible character");
  await page.click("button[aria-label='Copy code']");
  await asked("writeClipboard", 1);
  assert.deepEqual(await calls("writeClipboard"), [
    { method: "writeClipboard", argument: { text: "a[U+200B]b" } },
  ]);
  assert.deepEqual(await problems(page), []);
});

test("a long code line wraps inside the box, its continuation at the box's left edge", async () => {
  await draw(`\`\`\`\n${"abcdefghij".repeat(20)}\n\`\`\``, { width: 300 });
  const wrapped = await page.eval<{ fits: boolean; lines: number }>(
    `(() => { const pre = document.querySelector("pre");
      return { fits: pre.scrollWidth <= pre.clientWidth, lines: Math.round(pre.getBoundingClientRect().height / 20) }; })()`,
  );
  assert.equal(wrapped.fits, true, "no sideways scroll");
  assert.ok(
    wrapped.lines >= 3,
    `200 characters do not fit one line in 300 points: ${wrapped.lines}`,
  );
  assert.equal(
    await page.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth"),
    true,
  );
});

const LINES = (n: number) => Array.from({ length: n }, (_, at) => `line ${at}`).join("\n");

test("a block over 30 lines shows its first 24 and a footer that opens it, and the copy takes all of it", async () => {
  await draw(`\`\`\`\n${LINES(40)}\n\`\`\``, { foldKey: "m1" });
  const lines = async () => (await page.text("pre")).split("\n").length;
  assert.equal(await lines(), 24);
  assert.equal(await page.text(".pd-md-fold"), "Show all 40 lines");
  await page.click("button[aria-label='Copy code']");
  await asked("writeClipboard", 1);
  await page.click(".pd-md-fold");
  await page.until("document.querySelector('.pd-md-fold').textContent === 'Show less'");
  assert.equal(await lines(), 40);
  await page.click(".pd-md-fold");
  await page.until("document.querySelector('.pd-md-fold').textContent === 'Show all 40 lines'");
  assert.equal(await lines(), 24);
  assert.deepEqual(
    await calls("writeClipboard"),
    [{ method: "writeClipboard", argument: { text: LINES(40) } }],
    "the closed block copies every line",
  );
});

test("a block of 30 lines is whole, one of 31 is not, and without a key every block is drawn whole", async () => {
  await draw(`\`\`\`\n${LINES(30)}\n\`\`\``, { foldKey: "m1" });
  assert.equal(await page.eval("document.querySelectorAll('.pd-md-fold').length"), 0);
  await draw(`\`\`\`\n${LINES(31)}\n\`\`\``, { foldKey: "m1" });
  assert.equal(await page.text(".pd-md-fold"), "Show all 31 lines");
  await draw(`\`\`\`\n${LINES(500)}\n\`\`\``);
  assert.equal(await page.eval("document.querySelectorAll('.pd-md-fold').length"), 0);
  assert.equal((await page.text("pre")).split("\n").length, 500);
});

test("an opened block stays open when its row is drawn again, and one block does not open another", async () => {
  const text = `\`\`\`\n${LINES(40)}\n\`\`\`\n\n\`\`\`\n${LINES(40)}\n\`\`\``;
  await draw(text, { foldKey: "m1" });
  await page.click(".pd-md-fold");
  await page.until("document.querySelector('.pd-md-fold').textContent === 'Show less'");
  assert.deepEqual(await all(".pd-md-fold", "el.textContent"), ["Show less", "Show all 40 lines"]);
  // The thread draws a row again as it scrolls in: another text, then this one under its key.
  await page.eval(`show("elsewhere")`);
  await page.eval(`show(${literal(text)}, "m1")`);
  assert.deepEqual(await all(".pd-md-fold", "el.textContent"), ["Show less", "Show all 40 lines"]);
  await page.eval(`show(${literal(text)}, "m2")`);
  assert.deepEqual(
    await all(".pd-md-fold", "el.textContent"),
    ["Show all 40 lines", "Show all 40 lines"],
    "another message's blocks are closed",
  );
});

test("a table is a card with its header on a faint ground across it, a rule under each row but the last, and rows of at least 32", async () => {
  await draw("| File | Lines |\n|---|---|\n| a.ts | 1,204 |\n| b.ts | 88 |");
  const card = await rect(".pd-md-table");
  const head = await rect("thead tr");
  assert.ok(
    head.left - card.left <= 1 && card.right - head.right <= 1,
    `the header's ground reaches the card's edges: ${JSON.stringify({ card, head })}`,
  );
  assert.equal(await style(".pd-md-table", "border-top-width"), "1px");
  assert.equal(await style(".pd-md-table", "border-radius"), "8px");
  assert.deepEqual(
    await all("tr", "getComputedStyle(el).borderTopWidth"),
    ["0px", "1px", "1px"],
    "a rule above each row after the first",
  );
  assert.deepEqual(
    await all("tr", "getComputedStyle(el).borderBottomWidth"),
    ["0px", "0px", "0px"],
    "none under the last",
  );
  assert.equal(
    await style("tbody tr", "border-top-color"),
    await computed(page, "border-top-color", "var(--color-line)"),
  );
  for (const height of await all<number>("tr", "el.getBoundingClientRect().height"))
    assert.ok(height >= 32, `${height}`);
  assert.equal(await style("th", "font-size"), "12px");
  assert.equal(await style("th", "font-weight"), "600");
  assert.equal(await style("th", "color"), await computed(page, "color", "var(--color-muted)"));
  assert.equal(await style("td", "font-size"), "13px", "one point under the paragraph's");
  assert.equal(await style("td", "font-weight"), "400");
  assert.equal(await style("td", "color"), await computed(page, "color", "var(--color-text)"));
});

test("a column of numbers is aligned right and its digits have one width, a column of words neither", async () => {
  await draw(
    "| File | Lines | Note |\n|---|---|---|\n| a.ts | 1111 | 1111 words |\n| b.ts | 8888 | 8888 words |",
  );
  assert.deepEqual(
    await all("thead th", "getComputedStyle(el).textAlign"),
    ["left", "right", "left"],
    "the header follows its column",
  );
  assert.deepEqual(await all("tbody tr:last-child > *", "getComputedStyle(el).textAlign"), [
    "left",
    "right",
    "left",
  ]);
  const width = (row: number, column: number) =>
    page.eval<number>(
      `(() => { const cell = document.querySelectorAll("tbody tr")[${row}].children[${column}]; const range = document.createRange();
        range.selectNodeContents(cell.firstChild); return range.getBoundingClientRect().width; })()`,
    );
  assert.ok(
    Math.abs((await width(0, 1)) - (await width(1, 1))) < 0.5,
    "drawn, a column's figures are as wide as each other",
  );
  assert.equal(await style("tbody tr td:nth-child(2)", "font-variant-numeric"), "tabular-nums");
  assert.equal(await style("tbody tr td:nth-child(3)", "font-variant-numeric"), "normal");
  assert.ok(
    (await width(1, 2)) - (await width(0, 2)) > 1,
    "a column of words keeps the proportional digits",
  );
});

test("a table too wide for its column scrolls inside its card, and the page does not", async () => {
  const word = "supercalifragilistic";
  const cells = (cell: string) => `| ${[cell, cell, cell, cell].join(" | ")} |`;
  await draw([cells("h"), "|---|---|---|---|", cells(word), cells(word)].join("\n"), {
    width: 360,
  });
  const fits = await page.eval<{ card: boolean; page: boolean; scrolls: string }>(
    `(() => { const card = document.querySelector(".pd-md-table");
      return { card: card.scrollWidth > card.clientWidth, page: document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        scrolls: getComputedStyle(card).overflowX }; })()`,
  );
  assert.deepEqual(fits, { card: true, page: true, scrolls: "auto" });
  assert.equal(
    await page.eval("document.querySelector('.pd-md-table').classList.contains('scroll')"),
    true,
    "by the shared class",
  );
});

test("a text over the cap is drawn as written, all of it prose, in one element", async () => {
  const text = `# not a heading\n\nbefore \`code\` ${"a".repeat(16_100)}\n\n- not a list \`two\``;
  await draw(text);
  assert.equal(
    await page.eval("document.querySelectorAll('code, h1, li, .pd-md-row, button').length"),
    0,
  );
  assert.equal(await page.text("#root"), text, "the text as written, ticks and all");
  assert.match(await style(".pd-md-plain", "white-space"), /pre-wrap/);
});

test("a text refused by another bound is drawn as written with its code spans as code", async () => {
  const text = `# kept as typed\n\nbefore \`code\` after\n\n${"a\n\n".repeat(1_001)}- an item \`two\``;
  await draw(text);
  assert.deepEqual(await all("code", "el.textContent"), ["code", "two"]);
  assert.equal(
    await page.eval("document.querySelectorAll('h1, li, .pd-md-row, button').length"),
    0,
  );
  assert.equal(
    await page.text("#root"),
    text.replace(/`/g, ""),
    "the text as written, the code spans without their ticks",
  );
  assert.equal(
    await style("code", "background-color"),
    await computed(page, "background-color", "var(--color-code-inline)"),
  );
  assert.equal(await style("code", "font-size"), "12.5px");
});

test("a text of a megabyte is refused at once and drawn in a handful of nodes", async () => {
  await draw("seed");
  const drawn = await page.eval<{ ms: number; nodes: number }>(
    `(() => { const text = "word \\u0060code\\u0060 ".repeat(100000); const start = performance.now(); show(text);
      return { ms: performance.now() - start, nodes: document.getElementById("root").querySelectorAll("*").length }; })()`,
  );
  assert.ok(drawn.nodes < 10, `${drawn.nodes} elements`);
  assert.ok(drawn.ms < 5_000, `${drawn.ms} ms`);
});

const LINK = "[role=link]";
const DIALOG = "dialog[open]";
const PROMINENT = `${DIALOG} .pd-button-prominent`;
const PLAIN = `${DIALOG} .pd-button-plain`;
const shut = () => page.until(`document.querySelector(${literal(DIALOG)}) === null`);
/** Clicks the `n`th link and waits for the question the page asks before it opens anything. */
async function ask(n = 0): Promise<void> {
  await clickNth(LINK, n);
  await page.until(`document.querySelector(${literal(DIALOG)}) !== null`);
}
/** Answers the open question with Open. */
async function open(): Promise<void> {
  await page.click(PROMINENT);
  await shut();
}
const focusedLink = () => page.eval<boolean>(`document.activeElement?.matches(${literal(LINK)})`);

test("a link is a span with the link role that asks first, and Open sends the address of its place in the list, from a paragraph, a heading, an item and a cell", async () => {
  const text = [
    "[p](https://example.com/p) and [q](https://example.org/q)",
    "# [h](https://example.net/h)",
    "- [i](https://example.com/i)",
    "| [c](https://example.org/c) |\n|---|\n| [d](https://example.net/d) |",
  ].join("\n\n");
  await draw(text);
  const links = await all<string>(LINK, "el.tagName + ':' + el.tabIndex + ':' + el.textContent");
  assert.deepEqual(links, ["SPAN:0:p", "SPAN:0:q", "SPAN:0:h", "SPAN:0:i", "SPAN:0:c", "SPAN:0:d"]);
  const addresses = [
    "https://example.com/p",
    "https://example.org/q",
    "https://example.net/h",
    "https://example.com/i",
    "https://example.org/c",
    "https://example.net/d",
  ];
  for (const [n, address] of addresses.entries()) {
    await ask(n);
    assert.equal((await calls("openLink")).length, n, "the click opened nothing yet");
    await open();
    await asked("openLink", n + 1);
    const sent = await calls("openLink");
    assert.deepEqual(sent[n], { method: "openLink", argument: { url: address } }, `link ${n}`);
  }
  // The address is nowhere on the page but in what the host was asked: no attribute and no text holds it.
  const leaked = await page.eval<string[]>(
    `[...document.querySelectorAll("*")].flatMap((el) => el.getAttributeNames().map((name) => name + "=" + el.getAttribute(name)))
      .filter((pair) => /example|https?:/.test(pair))`,
  );
  assert.deepEqual(leaked, []);
  assert.equal(
    await page.eval("/https?:/.test(document.getElementById('root').textContent)"),
    false,
  );
});

test("the question names the address and its host, in the Swift alert's words", async () => {
  await draw("a [b](https://Example.COM/a?b=1) c");
  await ask();
  assert.equal(await page.text(`${DIALOG} h2`), "Open this link?");
  assert.equal(await attribute(page, DIALOG, "role"), "alertdialog");
  assert.deepEqual(await all(`${DIALOG} .pd-dialog-body > *`, "el.textContent"), [
    "https://Example.COM/a?b=1",
    "Host: example.com",
  ]);
  assert.deepEqual(
    await all(`${DIALOG} button`, "el.textContent"),
    ["Cancel", "Open"],
    "the two buttons of the alert",
  );
  assert.equal(await page.eval("document.activeElement.textContent"), "Open", "the default button");
});

test("Cancel and Escape open nothing and give the focus back to the link, and Open then opens once", async () => {
  await draw("a [b](https://example.com/b) c");
  await ask();
  assert.equal(
    await page.eval(`document.activeElement.closest(${literal(DIALOG)}) !== null`),
    true,
    "the focus is inside the question",
  );
  await page.click(PLAIN);
  await shut();
  assert.equal(await focusedLink(), true, "Cancel: the focus is on the link again");
  await ask();
  await page.press("Escape");
  await shut();
  assert.equal(await focusedLink(), true, "Escape: the focus is on the link again");
  assert.deepEqual(await calls("openLink"), [], "neither answer opened anything");
  await ask();
  await open();
  await asked("openLink", 1);
  assert.deepEqual(await calls("openLink"), [
    { method: "openLink", argument: { url: "https://example.com/b" } },
  ]);
  assert.equal(await focusedLink(), true, "Open: the focus is on the link again");
});

test("Enter and Space on a focused link ask the same question, and the key that asked does not answer it", async () => {
  await draw("a [b](https://example.com/b) c");
  for (const key of ["\r", " "]) {
    await page.eval("document.querySelector('[role=link]').focus()");
    await page.type(key);
    await page.until(`document.querySelector(${literal(DIALOG)}) !== null`);
    // The key's later events (its press, its release) reach the button the focus moved to: a click there would open the link.
    await page.press("Shift");
    assert.deepEqual(await calls("openLink"), [], `${JSON.stringify(key)} opened nothing`);
    await page.press("Escape");
    await shut();
  }
  assert.deepEqual(await calls("openLink"), []);
  assert.equal(
    await page.eval("document.documentElement.scrollTop"),
    0,
    "a Space on a link does not scroll the page",
  );
});

test("a key that is not Enter or Space opens no question", async () => {
  await draw("a [b](https://example.com/b) c");
  await page.eval("document.querySelector('[role=link]').focus()");
  await page.press("a");
  await page.press("Tab");
  await page.press("Shift");
  assert.equal(await page.eval(`document.querySelector(${literal(DIALOG)}) === null`), true);
  assert.deepEqual(await calls("openLink"), []);
});

test("a held Enter or Space on a link, and the repeats a held key makes, open nothing", async () => {
  for (const [name, keyCode] of [
    ["Enter", "\r"],
    ["Space", " "],
  ] as const) {
    await draw("a [b](https://example.com/b) c");
    await page.eval("document.querySelector('[role=link]').focus()");
    const press = (repeat: boolean) =>
      (["keyDown", "char"] as const).map((type) => ({
        type,
        keyCode,
        modifiers: repeat ? ["isAutoRepeat"] : [],
      }));
    await page.keys(press(false));
    await sleep(300); // the system's delay before the first repeat
    for (let n = 0; n < 6; n++) {
      await page.keys(press(true));
      await sleep(60);
    }
    await page.keys([{ type: "keyUp", keyCode }]);
    await sleep(300);
    assert.deepEqual(await calls("openLink"), [], `a held ${name} answered Open`);
    assert.equal(
      await page.eval(`document.querySelector(${literal(DIALOG)}) !== null`),
      true,
      name,
    );
  }
});

test("a repeated keydown of Enter on a link asks nothing", async () => {
  await draw("a [b](https://example.com/b) c");
  await page.eval("document.querySelector('[role=link]').focus()");
  await page.keys([{ type: "keyDown", keyCode: "\r", modifiers: ["isAutoRepeat"] }]);
  await sleep(200);
  assert.equal(await page.eval(`document.querySelector(${literal(DIALOG)}) === null`), true);
});

test("the question is drawn apart from the message: its clicks and keys reach no holder of the message, and the focus still returns to the link", async () => {
  await draw("a [b](https://example.com/b) c");
  await page.eval(
    `void ["click", "keydown", "keyup"].forEach((type) => document.getElementById("root").addEventListener(type, (e) => {
      if (e.target.closest("dialog")) __heard.push(type + ":native"); }))`,
  );
  await ask();
  assert.equal(
    await page.eval(
      `document.getElementById("root").contains(document.querySelector(${literal(DIALOG)}))`,
    ),
    false,
    "the dialog is not inside the element that holds the message",
  );
  assert.equal(
    await page.eval(
      `document.querySelector(${literal(DIALOG)}).parentElement.parentElement === document.body`,
    ),
    true,
  );
  await page.press("Tab");
  await page.click(PLAIN);
  await shut();
  assert.equal(await focusedLink(), true, "Cancel: the focus is on the link again");
  await ask();
  await page.press("Escape");
  await shut();
  assert.equal(await focusedLink(), true, "Escape: the focus is on the link again");
  await ask();
  await page.type("\r"); // Enter on Open
  await asked("openLink", 1);
  await shut();
  assert.deepEqual(await page.eval("__heard"), [], "nothing of the question reached a holder");
  // The sheet is the shared one: the page's tokens reach the portal's place, and the question is drawn as a sheet.
  await ask();
  assert.equal(await style(`${DIALOG}`, "width"), "420px");
  assert.equal(
    await style(DIALOG, "background-color"),
    await computed(page, "background-color", "var(--color-bg)"),
  );
  await page.press("Escape");
  await shut();
});

test("the question shows the address that opens, and one written with an invisible or direction character shows none of them", async () => {
  // The parser's reading of an address (the Foundation port) strips a direction control and percent-encodes the other
  // invisible characters, so what the list offers never holds one (`view-links.test.ts` checks every code point): the
  // owner reads the address that opens, and Open sends it as it is.
  for (const written of [
    "https://good.com/\u202eevil",
    "https://good.com/a\u200bb",
    "https://good.com/a\u2066b\u2069",
  ]) {
    const decision = parse(`[x](${written})`);
    assert.equal(decision.type, "read", literal(written));
    const offered = decision.type === "read" ? decision.links[0] : undefined;
    assert.equal(typeof offered, "string", literal(written));
    await draw(`[x](${written})`);
    await ask();
    const lines = await all<string>(`${DIALOG} .pd-dialog-body > *`, "el.textContent");
    assert.equal(lines[0], offered, literal(written));
    assert.doesNotMatch(lines.join(""), /[\u200b\u202e\u2066\u2069]/, literal(written));
    await open();
    await asked("openLink", 1);
    assert.deepEqual(
      (await calls("openLink")).at(-1)?.argument,
      { url: offered },
      literal(written),
    );
  }
});

test("a selection inside a link's label, made by a drag, does not ask; a plain click does", async () => {
  await draw("a [a label of some length](https://example.com/b) c");
  const box = await rect(LINK);
  const y = Math.round((box.top + box.bottom) / 2);
  const from = Math.round(box.left + 10);
  const to = Math.round(box.right - 4);
  // The question's own focus change clears a selection, so what the selection held is read at the click.
  await page.eval(
    `void document.addEventListener("click", () => (globalThis.__selected = String(getSelection())), true)`,
  );
  await page.mouse("move", from, y);
  await page.mouse("down", from, y);
  for (let x = from; x <= to; x += 20) await page.mouse("move", x, y, { button: "left" });
  await page.mouse("up", to, y);
  await page.until("globalThis.__selected !== undefined");
  assert.ok(
    (await page.eval<string>("globalThis.__selected")).length > 3,
    "the drag selected text",
  );
  await sleep(200);
  assert.equal(await page.eval(`document.querySelector(${literal(DIALOG)}) === null`), true);
  assert.deepEqual(await calls("openLink"), []);
  await page.eval("getSelection().removeAllRanges()");
  await ask(); // with no selection a click asks
  await page.press("Escape");
  await shut();
});

test("Enter or Space with Ctrl, Meta or Alt on a link asks nothing, and Shift still does", async () => {
  await draw("a [b](https://example.com/b) c");
  for (const key of ["\r", " "]) {
    for (const modifier of ["control", "meta", "alt"] as const) {
      await page.eval("document.querySelector('[role=link]').focus()");
      await page.press(key, [modifier]);
      await sleep(150);
      assert.equal(
        await page.eval(`document.querySelector(${literal(DIALOG)}) === null`),
        true,
        `${modifier}+${literal(key)} asked`,
      );
    }
  }
  await page.eval("document.querySelector('[role=link]').focus()");
  await page.press("\r", ["shift"]);
  await page.until(`document.querySelector(${literal(DIALOG)}) !== null`);
});

test("an attacker's address reaches the question as text alone, and nothing runs", async () => {
  // The parser keeps an address as its URL spells it (tags and quotes percent-encoded): what is shown is the list's address.
  const texts = [
    "[x](https://evil.example/<script>__pwn(2)</script>)",
    '[x](https://evil.example/a"><img src=x onerror=__pwn(3)>)',
    "[x](https://evil.example/?q='&r=&lt;b&gt;&amp;#x3C;i)",
  ];
  for (const text of texts) {
    const decision = parse(text);
    assert.equal(decision.type, "read");
    const address = decision.type === "read" ? decision.links[0] : undefined;
    assert.ok(address?.startsWith("https://evil.example/"), `${text} keeps an address`);
    await draw(text);
    await ask();
    const shown = await page.eval<{ lines: string[]; elements: string[]; attributes: string[] }>(
      `(() => { const d = document.querySelector(${literal(DIALOG)});
        return { lines: [...d.querySelectorAll(".pd-dialog-body > *")].map((el) => el.textContent),
          elements: [...d.querySelectorAll("*")].map((el) => el.tagName.toLowerCase()),
          attributes: [...d.querySelectorAll("*")].flatMap((el) => el.getAttributeNames()) }; })()`,
    );
    assert.deepEqual(shown.lines, [address, "Host: evil.example"], text);
    assert.deepEqual(
      shown.elements.filter((tag) => !["div", "h2", "button"].includes(tag)),
      [],
      `${text}: no element the address asked for`,
    );
    const allowed = [
      "class",
      "id",
      "type",
      "role",
      "aria-modal",
      "aria-labelledby",
      "aria-describedby",
    ];
    assert.deepEqual(
      shown.attributes.filter((name) => !allowed.includes(name)),
      [],
      text,
    );
    await page.press("Escape");
    await shut();
  }
  assert.deepEqual(await page.eval("globalThis.__hits"), []);
  assert.deepEqual(await problems(page), []);
  assert.deepEqual(await calls("openLink"), []);
});

test("a link the filter refuses is drawn as its text, and a link the host refuses does no harm", async () => {
  await draw("[x](javascript:alert(1)) [y](http://localhost/z) [z](file:///etc/passwd)");
  assert.equal(await page.eval("document.querySelectorAll('button, [role=link]').length"), 0);
  assert.equal(await page.text("p"), "x y z");
  const long = `https://example.com/${"a".repeat(3000)}`;
  await draw(`[long](${long})`);
  await ask();
  await open();
  await asked("openLink", 1);
  // The refusal comes back as a rejected promise, which the page reports if nothing handles it, some milliseconds later
  // and on no turn a test can name. So the test makes a refusal of its own that nothing handles (another request, so
  // that the two can be told apart) after the click's, and waits for that one: the reports come in order, and when
  // the control's is there the click's would have been.
  await page.eval(`void host.writeClipboard({ text: 5 })`);
  await waitFor("the control's report", async () =>
    (await problems(page)).some((problem) => problem.includes("clipboard:write")),
  );
  assert.deepEqual(
    (await problems(page)).filter((problem) => !problem.includes("clipboard:write")),
    [],
    "the host's refusal of the link is no unhandled rejection of the page",
  );
  assert.equal((await calls("openLink")).length, 1, "the router refused the address's length");
});

test("the pointing hand comes from the base sheet, and a link looks like one", async () => {
  await draw("[b](https://example.com/b) and\n\n```\nx\n```");
  assert.equal(await style(LINK, "cursor"), "pointer");
  assert.equal(await style(LINK, "text-decoration-line"), "underline");
  assert.equal(await style(LINK, "background-color"), "rgba(0, 0, 0, 0)");
  assert.equal(await style(LINK, "font-size"), "14px", "a link takes the text's type");
  assert.equal(await style("button[aria-label='Copy code']", "cursor"), "pointer");
});

test("a link as long as the paragraph flows on from the text before it, as inline text does", async () => {
  const measure = (text: string) =>
    page.eval<{ pRight: number; right: number; rects: number; top: number; pTop: number }>(
      `(() => { document.getElementById("root").style.width = "300px"; show(${literal(text)});
        const p = document.querySelector("#root p").getBoundingClientRect(); const link = document.querySelector(${literal(LINK)});
        const first = link.getClientRects()[0];
        return { pRight: p.right, right: link.getBoundingClientRect().right, rects: link.getClientRects().length, top: first.top, pTop: p.top }; })()`,
    );
  await draw("seed");
  const bare = await measure(`See https://example.com/${"segment/".repeat(20)}end for details`);
  assert.ok(bare.right <= bare.pRight + 0.5, "a long bare address stays inside its paragraph");
  const label = "[a label of many words that goes on and on across lines](https://example.com/x)";
  const flowing = await measure(`Before the link ${label} after.`);
  assert.ok(
    flowing.rects >= 2,
    `the label is split across lines, a box for each: ${flowing.rects}`,
  );
  assert.ok(
    flowing.top - flowing.pTop < 22,
    "and it starts on the line of the text before it, not on the next",
  );
});

test("a link whose runs differ in style is one link: one element, one tab stop, one address", async () => {
  // The Foundation reading drops the style inside a label and keeps one index for one address, so the runs of one link
  // come apart where the same address is written twice and one occurrence is styled: `*[a](u)**[b](u)**`.
  await draw(
    "[the **important** docs](https://example.com/d)\n\n*[a](https://example.com/g)**[b](https://example.com/g)** [c](https://example.com/h)",
  );
  assert.deepEqual(await all(LINK, "el.textContent"), ["the important docs", "ab", "c"]);
  assert.equal(
    await page.eval("document.querySelectorAll('#root [tabindex]').length"),
    3,
    "a tab stop for each link, not for each run",
  );
  assert.deepEqual(
    await all(`${LINK} strong`, "el.textContent"),
    ["b"],
    "the style stays in the link",
  );
  await ask(1);
  await open();
  await asked("openLink", 1);
  assert.deepEqual(
    (await calls("openLink")).map((call) => call.argument),
    [{ url: "https://example.com/g" }],
  );
});

test("the fold footer says whether its block is open and which block it opens", async () => {
  await draw(`\`\`\`\n${LINES(40)}\n\`\`\``, { foldKey: "m1" });
  const footer = () =>
    page.eval<{ expanded: string | null; controls: string | null; pre: string }>(
      `(() => { const f = document.querySelector(".pd-md-fold");
        return { expanded: f.getAttribute("aria-expanded"), controls: f.getAttribute("aria-controls"), pre: document.querySelector("pre").id }; })()`,
    );
  const closed = await footer();
  assert.equal(closed.expanded, "false");
  assert.ok(closed.pre !== "" && closed.controls === closed.pre, "it names the block's own pre");
  await page.click(".pd-md-fold");
  await page.until("document.querySelector('.pd-md-fold').textContent === 'Show less'");
  assert.deepEqual(await footer(), { ...closed, expanded: "true" });
});
