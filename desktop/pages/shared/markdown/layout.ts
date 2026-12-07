/**
 * What the drawing of the pieces decides before any element exists, with no DOM and no React so that Node tests it:
 * the space between two pieces (`MarkdownView.gap`, FA 3.4) and the fold of a long code block (`LongBlock`).
 */

import type { Piece } from "./tree.ts";

/** The spacing tokens of `tokens.css` (`--space-<name>`) a gap is. */
export type Gap = "heading-before" | "heading-after" | "block-gap" | "item-gap" | "paragraph-gap";

/**
 * The space above piece `to` after piece `from`, the first rule that holds: before a heading 16, after one 6,
 * around a code block, a table and a quote 12, between two list items 4, any other pair 10.
 */
export function gap(from: Piece, to: Piece): Gap {
  const isBlock = (piece: Piece) => piece.body.type === "code" || piece.body.type === "table";
  if (to.body.type === "heading") return "heading-before";
  if (from.body.type === "heading") return "heading-after";
  // A quote begins where `to` has a bar `from` has not, and ends where `from` has one `to` has not.
  if (isBlock(from) || isBlock(to) || from.bars !== to.bars) return "block-gap";
  if (to.marker !== null && from.depth > from.bars) return "item-gap";
  return "paragraph-gap";
}

/**
 * The gap as the row draws it: above `to`'s marker and text together (so a marker stays on its text's first line),
 * and above each bar of `to` that `from` has not (a quote starting at `to`); a bar both have runs through the gap.
 * The first piece has none (`null`).
 */
export function gaps(
  from: Piece | undefined,
  to: Piece,
): { content: Gap | null; bars: (Gap | null)[] } {
  if (from === undefined)
    return { content: null, bars: Array.from({ length: to.bars }, () => null) };
  const content = gap(from, to);
  return {
    content,
    bars: Array.from({ length: to.bars }, (_, bar) => (bar < from.bars ? null : content)),
  };
}

/** A block of up to this many lines is drawn whole (`LongBlock.wholeLines`). */
export const WHOLE_LINES = 30;
/** A longer block shows this many lines closed, six under `WHOLE_LINES` so that the cut is plainly a cut. */
export const SHOWN_LINES = 24;

/** The lines of `text`: split on "\n" alone (a line may end in "\r"), a final line end opening none. */
export function lineCount(text: string): number {
  const lines = text.split("\n").length;
  return text.endsWith("\n") && lines > 1 ? lines - 1 : lines;
}

export const isLong = (lines: number): boolean => lines > WHOLE_LINES;

/** The first `SHOWN_LINES` lines of `text`. */
export const foldedText = (text: string): string =>
  text.split("\n").slice(0, SHOWN_LINES).join("\n");

/** The footer's words for a block of `lines` lines, or undefined when it is drawn whole. */
export function foldLabel(lines: number, open: boolean): string | undefined {
  if (!isLong(lines)) return undefined;
  return open ? "Show less" : `Show all ${lines} lines`;
}
