/**
 * The parser and its piece builder (design 2.2 to 2.4): a message's text read as
 * Markdown into the flat list of pieces the thread draws one row each, or refused when a bound fails.
 * The caller draws a refused text with `styled` (`spans.ts`). The result is plain data: a link is an
 * index into `links`, never an address a page could navigate.
 */

import { exceedsCharacters, shown } from "../../../../src/notification/marks.ts";
import { parseBlocks } from "./block-parser.ts";
import { type Block, claimMarker, type Item } from "./blocks.ts";
import { htmlInlines, inlines } from "./inline-parser.ts";
import { isKept } from "./links.ts";
import { hasWideDelimiterRow } from "./prescan.ts";
import { uncommented } from "./raw-html.ts";
import {
  type Body,
  type Bounds,
  DEEPEST,
  type Decision,
  type Inline,
  type Piece,
  TEXT_BOUNDS,
} from "./tree.ts";

/** How a reading draws: the characters of image addresses still to draw, and whether it reads a Markdown file, as GitHub shows it. */
interface Drawing {
  addresses: number;
  file: boolean;
}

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
 * A table's rows as drawn, ending at the last one with a run, as Foundation ends it; `over` once their cells are more
 * than `room`. A row with no run is only counted until a later one has one: a file's table holds millions of such cells.
 */
function rowsOf(
  block: Extract<Block, { type: "table" }>,
  definitions: ReadonlyMap<string, string>,
  links: string[],
  room: number,
  drawing: Drawing,
): Inline[][][] | "over" {
  const rows: Inline[][][] = [];
  let empty = 0;
  /** A row with no cell text is a row of empty cells, as Foundation gives it. */
  const cellsOf = (row: readonly string[]) =>
    Array.from({ length: block.columns }, (_, column) =>
      row[column]
        ? inlines(row[column], definitions, links, true, false, true, isKept, drawing)
        : [],
    );
  for (const row of block.rows) {
    const cells = row.some((cell) => cell !== "") ? cellsOf(row) : undefined;
    if (!cells?.some((cell) => cell.length > 0)) {
      empty++;
      continue;
    }
    if ((rows.length + empty + 1) * block.columns > room) return "over";
    for (; empty > 0; empty--) rows.push(cellsOf([]));
    rows.push(cells);
  }
  return rows;
}

/** Whether `block` stands in the list item `item`, or in one inside it. */
function within(block: Block, item: Item): boolean {
  for (let at = block.item; at; at = at.outer) if (at === item) return true;
  return false;
}

/**
 * What `block` is drawn as, or undefined when it draws nothing (a paragraph or heading with no run). A code
 * span is `muted` with no ground in a list item (more depth than bars) and in a table cell, `ground` elsewhere.
 * `room` is how many pieces are left: `over` for a table of more cells. `drawing` is what `inlines` counts down.
 */
function bodyOf(
  block: Block,
  definitions: ReadonlyMap<string, string>,
  links: string[],
  room: number,
  drawing: Drawing,
): Body | "over" | undefined {
  const data = block.depth > block.bars;
  const deep = block.depth > DEEPEST;
  switch (block.type) {
    case "paragraph": {
      // Block HTML is drawn as written, never read as Markdown; a file's without its comments.
      const runs = block.html
        ? htmlInlines(drawing.file ? uncommented(block.text) : block.text)
        : inlines(block.text, definitions, links, data, true, true, isKept, drawing);
      return runs.length === 0
        ? undefined
        : { type: "paragraph", inlines: deep ? opened(runs) : runs };
    }
    case "heading": {
      const runs = inlines(block.text, definitions, links, data, false, true, isKept, drawing);
      return runs.length === 0
        ? undefined
        : { type: "heading", level: block.level, inlines: deep ? opened(runs) : runs };
    }
    case "code":
      return { type: "code", language: block.language, text: shown(block.text) };
    case "table": {
      const rows = rowsOf(block, definitions, links, room, drawing);
      if (rows === "over") return "over";
      return rows.length === 0
        ? undefined
        : { type: "table", table: { columns: block.columns, rows } };
    }
    case "rule":
      return { type: "rule" };
  }
}

/**
 * `text` through the bounds in order (at most `bounds.characters` Characters, no delimiter row of over
 * `WIDEST` cells, at most `bounds.pieces` drawn pieces, a table counting the cells of its grid, and at most
 * `bounds.addresses` characters of image addresses), then read as blocks and pieces; a bound that fails is `refused`.
 * Linear in the text: the bounds end the work early. A `file` is a Markdown file's preview, read as GitHub shows it:
 * a single line break is a blank, an HTML comment is not drawn, and a list item of comments alone stays, empty.
 */
export function parse(text: string, bounds: Bounds = TEXT_BOUNDS, file = false): Decision {
  if (exceedsCharacters(text, bounds.characters) || hasWideDelimiterRow(text))
    return { type: "refused" };
  const { blocks, definitions } = parseBlocks(text, file);
  const links: string[] = [];
  const pieces: Piece[] = [];
  const used = new Set<Item>();
  const drawing = { addresses: bounds.addresses ?? Number.POSITIVE_INFINITY, file };
  let drawn = 0;
  /** Adds the piece of `block`; false once the pieces are over their bound. */
  const add = (block: Block, body: Body): boolean => {
    // A table counts the cells of its grid; the cost of building it is bounded by the text's size.
    drawn += body.type === "table" ? body.table.columns * body.table.rows.length : 1;
    pieces.push({
      depth: Math.min(block.depth, DEEPEST),
      bars: Math.min(block.bars, DEEPEST),
      marker: claimMarker(used, block.item),
      body,
    });
    return drawn <= bounds.pieces;
  };
  // A file's comment in a list item that has drawn nothing yet: a later block of the item takes the marker, and with none
  // the item is drawn empty, as GitHub keeps it.
  let comment: Block | undefined;
  /** Draws the item `comment` waits in, when no block of it was drawn. */
  const keepItem = (): boolean => {
    const held = comment;
    comment = undefined;
    return !held?.item || used.has(held.item) || add(held, { type: "paragraph", inlines: [] });
  };
  for (const block of blocks) {
    if (comment?.item && !within(block, comment.item) && !keepItem()) return { type: "refused" };
    const body = bodyOf(block, definitions, links, bounds.pieces - drawn, drawing);
    if (body === "over" || drawing.addresses < 0) return { type: "refused" };
    if (body) {
      if (!add(block, body)) return { type: "refused" };
    } else if (file && "text" in block && block.text.includes("<!--")) comment = block;
  }
  if (!keepItem()) return { type: "refused" };
  return { type: "read", pieces, links, ...(file && { file }) };
}
