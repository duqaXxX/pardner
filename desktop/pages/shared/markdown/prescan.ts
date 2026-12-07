/**
 * Port of `MarkdownBlocks.hasWideDelimiterRow`: the bound that keeps a hostile table from costing more
 * than the parser's cost, which follows a delimiter row's cells.
 */
import { WIDEST } from "./tree.ts";

const BLANK = new Set([" ", "\t", "\u000b", "\u000c"]);
const ALLOWED = new Set(["|", "-", ":", ...BLANK]);

/**
 * The number of cells of `line` when it is a delimiter row (only `|`, `-`, `:`, spaces and tabs, with a
 * `-` and a `|`), counted as GFM counts them: split on `|`, an empty first and last cell dropped. A
 * leading run of `>` and blanks is dropped, so that a quote's `>` hides no row.
 */
function cellsOfDelimiterRow(line: string): number | undefined {
  let start = 0;
  let end = line.length;
  while (start < end && (line[start] === ">" || BLANK.has(line[start] ?? ""))) start++;
  while (end > start && BLANK.has(line[end - 1] ?? "")) end--;
  let pipes = 0;
  let dash = false;
  for (let at = start; at < end; at++) {
    const char = line[at] ?? "";
    if (!ALLOWED.has(char)) return undefined;
    if (char === "|") pipes++;
    if (char === "-") dash = true;
  }
  if (!dash || pipes === 0) return undefined;
  // The parts between pipes, minus an empty first and an empty last one.
  return pipes + 1 - (line[start] === "|" ? 1 : 0) - (line[end - 1] === "|" ? 1 : 0);
}

/**
 * Whether some line is a table's delimiter row of more than `WIDEST` cells, wherever it stands: a quote's
 * `>` and a lone `\r` line end do not hide one, and a line inside a fence counts too (the text is then
 * drawn as written, an accepted case).
 */
export function hasWideDelimiterRow(text: string): boolean {
  let start = 0;
  for (let at = 0; at <= text.length; at++) {
    const char = text[at];
    if (char !== "\n" && char !== "\r" && at < text.length) continue;
    const cells = cellsOfDelimiterRow(text.slice(start, at));
    if (cells !== undefined && cells > WIDEST) return true;
    start = at + 1;
  }
  return false;
}
