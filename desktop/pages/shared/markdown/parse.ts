/**
 * Port of `MarkdownBlocks.parse` and its piece builder (design 2.2 to 2.4): a message's text read as
 * Markdown into the flat list of pieces the thread draws one row each, or refused when a bound fails.
 * The caller draws a refused text with `styled` (`spans.ts`). The result is plain data: a link is an
 * index into `links`, never an address a page could navigate.
 */

import { parseBlocks } from "./block-parser.ts";
import { type Block, claimMarker, type Item } from "./blocks.ts";
import { htmlInlines, inlines } from "./inline-parser.ts";
import { exceedsCharacters, shown } from "./marks.ts";
import { hasWideDelimiterRow } from "./prescan.ts";
import {
  type Body,
  DEEPEST,
  type Decision,
  type Inline,
  MOST,
  MOST_CHARACTERS,
  type Piece,
} from "./tree.ts";

/** `inlines` opened by `…`, the sign of a block nested deeper than `DEEPEST`. */
function opened(inlines: Inline[]): Inline[] {
  const first = inlines[0];
  // The same run as a plain first one: Foundation joins the runs that carry the same attributes.
  if (
    first &&
    !first.emphasis &&
    !first.strong &&
    !first.strike &&
    !first.code &&
    first.link === undefined
  )
    return [{ text: `…${first.text}` }, ...inlines.slice(1)];
  return [{ text: "…" }, ...inlines];
}

/**
 * What `block` is drawn as, or undefined when it draws nothing (a paragraph or heading with no run). A code
 * span is `muted` with no ground in a list item (more depth than bars) and in a table cell, `ground` elsewhere.
 */
function bodyOf(
  block: Block,
  definitions: ReadonlyMap<string, string>,
  links: string[],
): Body | undefined {
  const data = block.depth > block.bars;
  const deep = block.depth > DEEPEST;
  switch (block.type) {
    case "paragraph": {
      // Block HTML is drawn as written, never read as Markdown.
      const runs = block.html
        ? htmlInlines(block.text)
        : inlines(block.text, definitions, links, data, true);
      return runs.length === 0
        ? undefined
        : { type: "paragraph", inlines: deep ? opened(runs) : runs };
    }
    case "heading": {
      const runs = inlines(block.text, definitions, links, data);
      return runs.length === 0
        ? undefined
        : { type: "heading", level: block.level, inlines: deep ? opened(runs) : runs };
    }
    case "code":
      return { type: "code", language: block.language, text: shown(block.text) };
    case "table": {
      // A row with no cell text is a row of empty cells, as Foundation gives it.
      const rows = block.rows.map((row) =>
        Array.from({ length: block.columns }, (_, column) =>
          inlines(row[column] ?? "", definitions, links, true),
        ),
      );
      // Foundation ends a table at its last row with a run: a table with none is no piece.
      while (rows.length > 0 && rows[rows.length - 1]?.every((cell) => cell.length === 0))
        rows.pop();
      return rows.length === 0
        ? undefined
        : { type: "table", table: { columns: block.columns, rows } };
    }
    case "rule":
      return { type: "rule" };
  }
}

/**
 * `text` through the bounds in order (at most `MOST_CHARACTERS` Characters, no delimiter row of over
 * `WIDEST` cells, at most `MOST` drawn pieces, a table counting the cells of its grid), then read as blocks
 * and pieces; a bound that fails is `refused`. Linear in the text: the bounds end the work early.
 */
export function parse(text: string): Decision {
  if (exceedsCharacters(text, MOST_CHARACTERS) || hasWideDelimiterRow(text))
    return { type: "refused" };
  const { blocks, definitions } = parseBlocks(text);
  const links: string[] = [];
  const pieces: Piece[] = [];
  const used = new Set<Item>();
  let drawn = 0;
  for (const block of blocks) {
    const body = bodyOf(block, definitions, links);
    if (!body) continue;
    // A table counts the cells of its grid; the cost of building it is bounded by the text's size.
    drawn += body.type === "table" ? body.table.columns * body.table.rows.length : 1;
    if (drawn > MOST) return { type: "refused" };
    pieces.push({
      depth: Math.min(block.depth, DEEPEST),
      bars: Math.min(block.bars, DEEPEST),
      marker: claimMarker(used, block.item),
      body,
    });
  }
  return { type: "read", pieces, links };
}
