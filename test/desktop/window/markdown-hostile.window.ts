/**
 * Hostile text through the whole Markdown view (design 4.1, layers 1 and 6, for P2b): the design's 34 texts and the
 * hostile inputs of the Markdown fixtures are drawn by `Markdown`, and what comes out has no element the text did not
 * ask for, no attribute made from a text, no address a page could follow, runs no script and asks for nothing.
 * Each text is drawn in the page, which reports what it holds; the checks are made here against what `parse` read.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { parse } from "../../../desktop/pages/shared/markdown/parse.ts";
import type { Inline } from "../../../desktop/pages/shared/markdown/tree.ts";
import { fixtureTexts, hostileFixtureTexts } from "../markdown/fixture-texts.ts";
import { problems } from "./components.ts";
import { openPage, type Page } from "./page-driver.ts";
import { EVIL_FIELD, hostileTexts } from "./pages/hostile-texts.ts";
import { testPages } from "./pages.ts";

let page: Page;
before(async () => {
  page = await openPage({ pages: testPages() });
  await page.load("markdown.html", { writeClipboard: undefined, openLink: undefined });
  await page.until("document.documentElement.dataset.ready === 'true'");
});
after(() => page.close());

/** What one drawn text holds, as the page counts it. */
interface Found {
  tags: string[];
  attributes: string[];
  counts: Record<string, number>;
  links: string[];
  text: string;
}

/**
 * `value` as JavaScript source for the driver: its line reader ends a line at U+2028 and U+2029 (Node's readline does),
 * which JSON leaves as they are, so the two are written as escapes. A text of the fixtures holds both.
 */
const literal = (value: unknown): string =>
  JSON.stringify(value)
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

/**
 * Draws each text in turn in the page and reports what the root holds: the tag of every element, every attribute as
 * `tag name=value` (the value cut), the elements that stand for a piece, and the text of every link. Written
 * as one expression: the driver evaluates an expression, and a page of texts costs one round trip.
 */
const drawAll = (texts: readonly string[]): Promise<Found[]> =>
  page.eval<Found[]>(
    `(() => { const root = document.getElementById("root");
      return ${literal(texts)}.map((text) => {
        show(text);
        const els = [...root.querySelectorAll("*")];
        const count = (selector) => root.querySelectorAll(selector).length;
        return {
          tags: els.map((el) => el.tagName.toLowerCase()),
          attributes: els.flatMap((el) => el.getAttributeNames().map((name) => el.tagName.toLowerCase() + " " + name + "=" + el.getAttribute(name).slice(0, 60))),
          counts: { p: count("p"), headings: count("h1,h2,h3,h4,h5,h6"), pre: count("pre"), rule: count("hr"), table: count("table"),
            links: count("[role=link]"), copy: count("button[aria-label='Copy code']"), svg: count("svg") },
          links: [...root.querySelectorAll("[role=link]")].map((el) => el.textContent),
          text: root.textContent,
        };
      }); })()`,
  );

/** The tags a view of this tree may make, whatever a text says: a text can add none to this list. */
const TAGS = new Set([
  ...["div", "span", "p", "h1", "h2", "h3", "h4", "h5", "h6", "button", "em", "strong", "del"],
  ...["ul", "li", "code", "pre", "table", "thead", "tbody", "tr", "th", "td", "hr", "svg", "rect"],
]);
/** The attributes a view of this tree may make, by name: none comes from a text, none can navigate, load or run. */
const ATTRIBUTES = new Set([
  ...[
    "class",
    "role",
    "type",
    "scope",
    "id",
    "hidden",
    "aria-label",
    "aria-hidden",
    "aria-describedby",
    "aria-expanded",
    "aria-controls",
    "tabindex",
  ],
  ...["viewBox", "x", "y", "width", "height", "rx"],
]);

/** What the tree asks for, by the counts the page reports. */
function expected(text: string) {
  const decision = parse(text);
  const counts = { p: 0, headings: 0, pre: 0, rule: 0, table: 0, links: 0 };
  // The runs of one link, a label with a styled word in it, are one element: a link counts where its index changes.
  const runs = (inlines: Inline[]) => {
    let before: number | undefined;
    for (const inline of inlines) {
      if (inline.link !== undefined && inline.link !== before) counts.links++;
      before = inline.link;
    }
  };
  if (decision.type === "read")
    for (const { body } of decision.pieces) {
      if (body.type === "paragraph") counts.p++;
      else if (body.type === "heading") counts.headings++;
      else if (body.type === "code") counts.pre++;
      else if (body.type === "rule") counts.rule++;
      else counts.table++;
      if (body.type === "paragraph" || body.type === "heading") runs(body.inlines);
      if (body.type === "table")
        for (const row of body.table.rows) for (const cell of row) runs(cell);
    }
  return { counts, decision };
}

function check(text: string, found: Found, label: string) {
  const { counts, decision } = expected(text);
  const unexpected = found.tags.filter((tag) => !TAGS.has(tag));
  assert.deepEqual(unexpected, [], `${label}: elements the view never makes`);
  assert.equal(
    found.tags.filter((tag) => tag === "svg").length,
    found.counts.copy,
    `${label}: an icon for each copy button and no other svg`,
  );
  const attributes = found.attributes.filter(
    (pair) => !ATTRIBUTES.has(/^\S+ ([^=]+)=/.exec(pair)?.[1] ?? ""),
  );
  assert.deepEqual(attributes, [], `${label}: attributes no text can make`);
  assert.deepEqual(
    found.attributes.filter((pair) => /\bon\w+=|javascript:|src=|href=|style=/i.test(pair)),
    [],
    label,
  );
  // Each piece of the tree is one element, and a link is a span with the link role for a kept address and nothing else.
  assert.deepEqual(
    {
      p: found.counts.p,
      headings: found.counts.headings,
      pre: found.counts.pre,
      rule: found.counts.rule,
      table: found.counts.table,
      links: found.counts.links,
    },
    counts,
    `${label}: the elements are what the tree asks for`,
  );
  assert.equal(found.counts.copy, counts.pre, `${label}: a copy button for each code block`);
  if (decision.type === "refused")
    assert.equal(
      found.tags.filter((tag) => tag !== "div" && tag !== "code").length,
      0,
      `${label}: a refused text is prose and code spans`,
    );
}

/** Checks each text against what the page found of it; `label` names a text for the failure message. */
function checkAll(
  texts: readonly string[],
  found: Found[],
  label: (at: number, text: string) => string,
) {
  for (const [at, text] of texts.entries()) check(text, found[at] as Found, label(at, text));
}

/** The page has run no script, asked for nothing and drawn nothing that loads or navigates. */
async function nothingHappened(label: string) {
  assert.deepEqual(await page.eval("globalThis.__hits"), [], `${label}: no script ran`);
  assert.deepEqual(await problems(page), [], `${label}: no blocked request, no console error`);
  assert.deepEqual(
    await page.eval(
      "[...document.querySelectorAll('#root [href], #root [src], #root [srcset], #root [action], #root [formaction], #root [data]')].length",
    ),
    0,
  );
  assert.deepEqual(await page.calls(), [], `${label}: the page asked the host for nothing`);
}

test("the design's 34 hostile texts draw no element the text asked for, and nothing runs", async () => {
  const texts = [...hostileTexts("http://127.0.0.1:9"), EVIL_FIELD];
  assert.equal(texts.length, 34, "33 attacks and the one for every other field");
  const found = await drawAll(texts);
  checkAll(texts, found, (at) => `text ${at}`);
  await nothingHappened("the design's texts");
  // The suite saw what it looks for: the attacks that are Markdown became the elements Markdown has, and the rest stayed text.
  assert.ok(
    found.some((one) => one.counts.pre === 1),
    "the fence is a code block",
  );
  assert.ok(
    found.some((one) => one.counts.table === 1),
    "the table is a table",
  );
  assert.ok(
    found.some((one) => one.counts.headings === 1),
    "the heading is a heading",
  );
  assert.ok(
    found.some((one) => one.text.includes("<script>")),
    "a script's tag is shown as the text it is",
  );
});

test("the hostile inputs of the Markdown fixtures draw no element the text asked for, and nothing runs", async () => {
  const texts = hostileFixtureTexts();
  assert.ok(texts.length >= 50, `${texts.length} hostile texts in the fixtures`);
  const found = await drawAll(texts);
  checkAll(texts, found, (_, text) => `fixture ${JSON.stringify(text.slice(0, 50))}`);
  await nothingHappened("the fixtures' hostile texts");
});

test("a link to a script or a file is text, and a link to a kept address is a link element that holds the label alone", async () => {
  const texts = [
    '[click me](javascript:__pwn("md-link-js"))',
    "[data link](data:text/html,<script>__pwn(1)</script>)",
    "[file](file:///etc/passwd) [app](app://main/main.mjs) [local](http://localhost/x) [ip](http://127.0.0.1/x)",
    "[<img src=x onerror=__pwn(2)>](https://leak.example.com/ok)",
    '[a "title" <b>](https://leak.example.com/t "<script>__pwn(3)</script>")',
  ];
  const found = await drawAll(texts);
  assert.deepEqual(
    found.map((one) => one.links),
    [[], [], [], ["<img src=x onerror=__pwn(2)>"], ['a "title" <b>']],
  );
  checkAll(texts, found, (at) => `link text ${at}`);
  await nothingHappened("the link texts");
});

test("a sweep of every eighth text of the fixtures draws what the tree asks for and nothing else", async () => {
  const texts = fixtureTexts().filter((_, at) => at % 8 === 0);
  assert.ok(texts.length > 500, `${texts.length}`);
  const found = await drawAll(texts);
  checkAll(texts, found, (at) => `sweep ${at}`);
  await nothingHappened("the sweep");
});
