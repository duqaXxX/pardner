/**
 * The block parser against Foundation: for each input of `fixtures/block-structure.json` (how it was made is
 * in the file), the blocks must have the pieces' depth, bars, marker, kind, level, language, code text and
 * table size, and their text where a comparison is meaningful. The tests read the fixture and never run Swift.
 *
 * Text is compared after what the inline parser would do: the blanks before a line end and at a line's start
 * are dropped from both sides, and a paragraph, heading or cell that holds inline syntax (a character of
 * `\*_`~[]<>&!`) is not compared, since Foundation's text has it read. Block HTML (`exact` in the fixture) and
 * code are compared as written.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parseBlocks } from "../../../desktop/pages/shared/markdown/block-parser.ts";
import {
  type Block,
  claimMarker,
  type Item,
} from "../../../desktop/pages/shared/markdown/blocks.ts";

interface Piece {
  depth: number;
  bars: number;
  marker: string | null;
  kind: "paragraph" | "heading" | "code" | "rule" | "table";
  level?: number;
  language?: string;
  text?: string;
  columns?: number;
  rows?: string[][];
}
interface Case {
  input: string;
  exact?: true;
  pieces: Piece[];
}

const { cases } = JSON.parse(
  readFileSync(new URL("fixtures/block-structure.json", import.meta.url), "utf8"),
) as { cases: Case[] };

const INLINE = /[\\*_`~[\]<>&!]/;
const flat = (text: string) => text.replace(/[ \t]+\n/g, "\n").replace(/(^|\n)[ \t]+/g, "$1");

/** What of `block` is compared with `piece`, or the first difference as text. */
function difference(
  block: Block,
  marker: string | null,
  piece: Piece,
  exact: boolean,
): string | null {
  // The cap past 8 and the ellipsis it opens are the builder's: a depth over 8 is compared as 9.
  const here = {
    depth: Math.min(block.depth, 9),
    bars: Math.min(block.bars, 9),
    marker,
    kind: block.type,
  };
  const there = {
    depth: Math.min(piece.depth, 9),
    bars: Math.min(piece.bars, 9),
    marker: piece.marker,
    kind: piece.kind,
  };
  if (JSON.stringify(here) !== JSON.stringify(there))
    return `${JSON.stringify(here)} vs ${JSON.stringify(there)}`;
  switch (block.type) {
    case "heading":
    case "paragraph":
      if (block.type === "heading" && block.level !== piece.level)
        return `level ${block.level} vs ${piece.level}`;
      if (
        exact
          ? block.text !== piece.text
          : !INLINE.test(block.text) && flat(block.text) !== flat(piece.text ?? "")
      )
        return `text ${JSON.stringify(block.text)} vs ${JSON.stringify(piece.text)}`;
      return null;
    case "code":
      return block.language === (piece.language ?? null) && block.text === piece.text
        ? null
        : `code ${block.language} ${JSON.stringify(block.text)} vs ${piece.language} ${JSON.stringify(piece.text)}`;
    case "table": {
      const rows = piece.rows ?? [];
      if (block.columns !== piece.columns || block.rows.length !== rows.length) return "table size";
      for (const [r, row] of rows.entries()) {
        for (const [c, cell] of row.entries()) {
          const own = block.rows[r]?.[c] ?? "";
          if (!INLINE.test(own) && flat(own) !== flat(cell))
            return `cell ${r},${c} ${JSON.stringify(own)} vs ${JSON.stringify(cell)}`;
        }
      }
      return null;
    }
    case "rule":
      return null;
  }
}

test("the fixture holds over 1,000 inputs, most of them with blocks", () => {
  assert.ok(cases.length >= 1_000, `${cases.length} cases`);
  assert.ok(cases.filter((one) => one.pieces.length > 0).length > 900);
  for (const kind of ["paragraph", "heading", "code", "rule", "table"]) {
    assert.ok(
      cases.some((one) => one.pieces.some((piece) => piece.kind === kind)),
      kind,
    );
  }
  assert.ok(cases.some((one) => one.pieces.some((piece) => piece.marker?.endsWith("."))));
  assert.ok(cases.some((one) => one.pieces.some((piece) => piece.bars > 1)));
});

test("every input has the structure Foundation gives it", () => {
  const failures: string[] = [];
  for (const one of cases) {
    const blocks = parseBlocks(one.input).blocks;
    let why: string | null =
      blocks.length === one.pieces.length
        ? null
        : `${blocks.length} blocks vs ${one.pieces.length} pieces`;
    // Every block is drawn in these cases, so the marker is on the first block of its item.
    const used = new Set<Item>();
    for (let at = 0; !why && at < blocks.length; at++) {
      const block = blocks[at] as Block;
      why = difference(
        block,
        claimMarker(used, block.item),
        one.pieces[at] as Piece,
        one.exact === true,
      );
    }
    if (why) failures.push(`${JSON.stringify(one.input)}: ${why}`);
  }
  assert.deepEqual(failures, []);
});

test("the text of most paragraphs and headings is really compared", () => {
  let compared = 0;
  let skipped = 0;
  for (const one of cases) {
    for (const block of parseBlocks(one.input).blocks) {
      if (block.type === "paragraph" || block.type === "heading")
        INLINE.test(block.text) ? skipped++ : compared++;
    }
  }
  assert.ok(compared > 800 && compared > skipped, `${compared} compared, ${skipped} skipped`);
});
