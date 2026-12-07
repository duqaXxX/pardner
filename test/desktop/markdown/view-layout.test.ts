/**
 * The rules the drawing of the pieces applies, as plain functions: the space between two pieces (the cases of
 * `MarkdownViewTests.swift` "the gaps between an answer's blocks"), and the fold of a long code block
 * (`LongBlock.swift`). The page tests (`../window/markdown.window.ts`) draw them.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  foldedText,
  foldLabel,
  gap,
  gaps,
  isLong,
  lineCount,
  SHOWN_LINES,
  WHOLE_LINES,
} from "../../../desktop/pages/shared/markdown/layout.ts";
import type { Body, Piece } from "../../../desktop/pages/shared/markdown/tree.ts";

const TOKENS = readFileSync(
  join(import.meta.dirname, "../../../desktop/pages/shared/tokens.css"),
  "utf8",
);
const token = (name: string): string =>
  new RegExp(`--space-${name}: (\\d+)px`).exec(TOKENS)?.[1] ?? "";

const paragraph: Body = { type: "paragraph", inlines: [{ text: "p" }] };
const heading: Body = { type: "heading", level: 2, inlines: [{ text: "h" }] };
const code: Body = { type: "code", language: null, text: "x" };
const table: Body = {
  type: "table",
  table: { columns: 1, rows: [[[{ text: "a" }]], [[{ text: "b" }]]] },
};
const piece = (
  body: Body = paragraph,
  depth = 0,
  bars = 0,
  marker: string | null = null,
): Piece => ({
  depth,
  bars,
  marker,
  body,
});
/** The pixels a gap is, from the tokens: what the page draws. */
const px = (from: Piece, to: Piece) => token(gap(from, to));

test("the gap before a heading is 16 and the one after it 6, the heading's own gap winning", () => {
  assert.equal(px(piece(), piece(heading)), "16");
  assert.equal(
    px(piece(heading), piece(heading)),
    "16",
    "a heading after a heading: the first rule wins",
  );
  assert.equal(px(piece(heading), piece()), "6");
  assert.equal(px(piece(heading), piece(paragraph, 1, 0, "•")), "6", "a list under a heading");
  assert.equal(px(piece(heading), piece(code)), "6", "a heading's own gap wins over a block's");
});

test("list items stand 4 apart and every other pair of pieces 10", () => {
  const item = piece(paragraph, 1, 0, "•");
  assert.equal(px(item, piece(paragraph, 1, 0, "•")), "4");
  assert.equal(px(item, piece(paragraph, 2, 0, "•")), "4", "a nested item");
  assert.equal(px(piece(paragraph, 2, 0, "•"), piece(paragraph, 1, 0, "•")), "4");
  assert.equal(px(piece(), piece()), "10", "two paragraphs");
  assert.equal(px(piece(), item), "10", "a list after a paragraph");
  assert.equal(px(item, piece()), "10", "a paragraph after a list");
  assert.equal(
    px(item, piece(paragraph, 1)),
    "10",
    "the second paragraph of an item has no marker",
  );
  assert.equal(px(piece(), piece({ type: "rule" })), "10");
  assert.equal(px(piece({ type: "rule" }), piece()), "10");
});

test("the gaps are the tokens: 10, 12 and 4, and 16 and 6 around a heading", () => {
  assert.deepEqual(
    ["paragraph-gap", "block-gap", "item-gap", "heading-before", "heading-after"].map(token),
    ["10", "12", "4", "16", "6"],
  );
});

test("a code block, a table and a quote stand 12 from what is before and after them", () => {
  for (const block of [code, table]) {
    assert.equal(px(piece(), piece(block)), "12", "before");
    assert.equal(px(piece(block), piece()), "12", "after");
    assert.equal(px(piece(block), piece(block)), "12", "two blocks");
  }
  assert.equal(px(piece(), piece(paragraph, 1, 1)), "12", "a quote starts");
  assert.equal(px(piece(paragraph, 1, 1), piece()), "12", "a quote ends");
  assert.equal(px(piece(paragraph, 1, 1), piece(paragraph, 2, 2)), "12", "a quote inside a quote");
});

test("a code block or a table in an item stands 12 from its neighbours", () => {
  const item = piece(paragraph, 1, 0, "•");
  assert.equal(px(item, piece(code, 1, 0, "•")), "12", "an item that starts with a code block");
  assert.equal(px(item, piece(table, 1)), "12");
  assert.equal(
    px(piece(code, 1, 0, "•"), piece(paragraph, 1, 0, "•")),
    "12",
    "the next item after a code block",
  );
  assert.equal(px(piece(table, 1, 0, "•"), piece(paragraph, 1, 0, "•")), "12");
});

test("a quote's paragraphs are 10 apart and its bar runs through the gap", () => {
  const quoted = piece(paragraph, 1, 1);
  assert.equal(px(quoted, quoted), "10");
  assert.deepEqual(gaps(quoted, quoted), { content: "paragraph-gap", bars: [null] });
  assert.equal(
    px(piece(paragraph, 2, 1, "•"), piece(paragraph, 2, 1, "•")),
    "4",
    "a list inside a quote",
  );
});

test("a quote that starts after a paragraph leaves its bar at the top of its text", () => {
  assert.deepEqual(gaps(piece(), piece(paragraph, 1, 1)), {
    content: "block-gap",
    bars: ["block-gap"],
  });
  assert.deepEqual(gaps(piece(paragraph, 1, 1), piece(paragraph, 2, 2)), {
    content: "block-gap",
    bars: [null, "block-gap"],
  });
  assert.deepEqual(gaps(undefined, piece(paragraph, 1, 1)), { content: null, bars: [null] });
});

test("a code block is long over 30 lines, and closed it shows its first 24", () => {
  assert.deepEqual([WHOLE_LINES, SHOWN_LINES], [30, 24]);
  const lines = (n: number) => Array.from({ length: n }, (_, at) => `l${at}`).join("\n");
  assert.equal(isLong(lineCount(lines(30))), false);
  assert.equal(isLong(lineCount(lines(31))), true);
  assert.equal(foldedText(lines(31)), lines(24));
  assert.equal(foldedText(lines(31)).split("\n").length, 24);
});

test("a final line end opens no line, and an empty text is one", () => {
  assert.equal(lineCount("a\nb\n"), 2);
  assert.equal(lineCount("a\nb"), 2);
  assert.equal(lineCount("\n"), 1, "a lone line end is one empty line");
  assert.equal(lineCount(""), 1);
  assert.equal(lineCount("a\r\nb\r\n"), 2, "a line may end in \\r");
  assert.equal(lineCount("\n\n"), 2);
});

test("the footer of a long block names its lines and offers less when it is open", () => {
  assert.equal(foldLabel(30, false), undefined);
  assert.equal(foldLabel(31, false), "Show all 31 lines");
  assert.equal(foldLabel(31, true), "Show less");
  assert.equal(foldLabel(5, true), undefined, "a short block has no footer, open or closed");
});
