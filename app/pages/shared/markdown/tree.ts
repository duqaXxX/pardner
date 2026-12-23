/**
 * The tree a message's text is read into (design 5.1): plain
 * data the view draws, with no DOM and no React. A link is a number into `Decision.links`, never an
 * address a page could navigate (design 4.1, layer 6).
 */

/** A run of text with the one style it carries; a style that is off is absent, not `false`. */
export interface Inline {
  text: string;
  emphasis?: true;
  strong?: true;
  strike?: true;
  /** A code span: `ground` on a paragraph or heading, `muted` (no ground) in a list item or a table cell. */
  code?: "ground" | "muted";
  /** An index into `Decision.links`. */
  link?: number;
}

export interface Table {
  columns: number;
  /** `rows[0]` is the header; every row has `columns` cells, an empty cell is `[]`. */
  rows: Inline[][][];
}

export type Body =
  | { type: "paragraph"; inlines: Inline[] }
  | { type: "heading"; level: number; inlines: Inline[] }
  /** The info string's first word, and the text as drawn: marks written, the fence's last line end dropped. */
  | { type: "code"; language: string | null; text: string }
  | { type: "table"; table: Table }
  | { type: "rule" };

/** One row of the thread; `depth` counts lists' items and quotes (`bars` of them), both capped at `DEEPEST`. */
export interface Piece {
  depth: number;
  bars: number;
  /** On the first piece of a list item: `•` or its ordinal and a dot. */
  marker: string | null;
  body: Body;
}

export type Decision = { type: "refused" } | { type: "read"; pieces: Piece[]; links: string[] };

/** The deepest nesting drawn; the same for lists and quotes. */
export const DEEPEST = 8;
/** The most drawn pieces a message or column text may hold; a table counts its grid's cells. */
export const MOST = 1_000;
/** The most columns a table may have. */
export const WIDEST = 20;
/** The longest message or column text read for blocks or spans, in Characters; a longer one is drawn as written. */
export const MOST_CHARACTERS = 16_000;
/** The most characters of image addresses a text draws, a message or a file: one address written once can be drawn at every reference to it. */
export const MOST_ADDRESSES = 256_000;

/** What a reading of Markdown takes: the longest text in Characters, and the most drawn pieces. */
export interface Bounds {
  characters: number;
  pieces: number;
  /** The most characters of image addresses drawn, none where absent: an address written once is drawn at every reference to it. */
  addresses?: number;
}
/** A message's text, and every other text drawn in a column. */
export const TEXT_BOUNDS: Bounds = {
  characters: MOST_CHARACTERS,
  pieces: MOST,
  addresses: MOST_ADDRESSES,
};
/**
 * A file in the viewer, read once and drawn alone. `characters` is also the viewer's bound in bytes:
 * a text has no more Characters than bytes.
 */
export const FILE_BOUNDS: Bounds = {
  characters: 256_000,
  pieces: 5_000,
  addresses: MOST_ADDRESSES,
};

/** A piece's text as drawn, a table's rows one to a line; a rule has none. */
export function bodyText(body: Body): string {
  switch (body.type) {
    case "paragraph":
    case "heading":
      return textOf(body.inlines);
    case "code":
      return body.text;
    case "table":
      return body.table.rows.map((row) => row.map(textOf).join(" ")).join("\n");
    case "rule":
      return "";
  }
}

/** The text of a cell, a paragraph or a heading. */
export function textOf(inlines: readonly Inline[]): string {
  return inlines.map((inline) => inline.text).join("");
}

const BLANK = /[\p{Zs}\t]/u;

function trimmed(text: string): string {
  let start = 0;
  let end = text.length;
  // By hand: a regex that trims a long run of spaces backtracks quadratically.
  while (start < end && BLANK.test(text.charAt(start))) start++;
  while (end > start && BLANK.test(text.charAt(end - 1))) end--;
  return text.slice(start, end);
}

const NUMBER = /^[+\-−]?[$€£]?\p{Nd}[\p{Nd},._]*\s?[%A-Za-z]{0,3}$/u;

/**
 * Whether the column's body cells all read as a number, with a sign, separators and a short unit
 * (`1,204`, `12.5%`, `2.4 MB`), a cell of nothing or of dashes being no objection: it is aligned right
 * by what it holds, not by its header's word.
 */
export function isNumeric(table: Table, column: number): boolean {
  const cells = table.rows.slice(1).map((row) => trimmed(textOf(row[column] ?? [])));
  const filled = cells.filter((cell) => cell !== "" && !/^[-–—]+$/.test(cell));
  return filled.length > 0 && filled.every((cell) => NUMBER.test(cell));
}
