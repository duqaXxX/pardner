/**
 * The contract between the block parser (`block-parser.ts`), the inline parser and the piece builder: what
 * Foundation's `AttributedString(markdown:)` gives the Swift view as block structure, as plain data. The
 * blocks come flat, in document order, each already placed: the nesting of quotes and list items is
 * reduced to the three numbers `MarkdownBlocks.pieces` derives from it. Leaves carry the RAW source of
 * their inline content (backslash escapes, entities, `*`, `` ` `` and `[` are still unread): the inline
 * parser turns `text` into `Inline[]`, the builder caps `depth` and `bars` at `DEEPEST` and writes the `…`
 * of a deeper block.
 */

/** Where a block stands; uncapped (a text of 4,000 `>` has 64 or more). */
export interface Placed {
  /** Quotes and list items around the block. */
  depth: number;
  /** Quotes among them. */
  bars: number;
  /** The innermost list item around the block, the same object for every block inside it. */
  item: Item | null;
}

/** A list item: its marker, `•` or its ordinal and a dot (`3.`), and the item around it. */
export interface Item {
  marker: string;
  outer: Item | null;
}

/**
 * The marker `block.item` gives a block that is DRAWN, as `MarkdownBlocks.pieces` does: the first drawn block
 * of an item takes its marker, so a block that draws nothing (an empty link) leaves it to the next one.
 * `seen` holds the items a drawn block has used; every item around a used one is used too.
 */
export function claimMarker(seen: Set<Item>, item: Item | null): string | null {
  let marker: string | null = null;
  for (let at = item; at && !seen.has(at); at = at.outer) {
    marker ??= at.marker;
    seen.add(at);
  }
  return marker;
}

export type Block = Placed &
  /** Lines joined by `\n`, leading blanks of each line and trailing blanks of the last dropped; the inline parser reads `  \n` and `\\\n` as hard breaks. Block HTML is a paragraph with `html` set, its lines as written: Foundation draws it as the source text, so the inline parser must not read it. */
  (
    | { type: "paragraph"; text: string; html?: true }
    | { type: "heading"; level: number; text: string }
    /** `language` is the info string's first word, unescaped. `text` is the lines as written (no marks applied), the last line end dropped. */
    | { type: "code"; language: string | null; text: string }
    /**
     * `rows[0]` is the header. A row holds at most `columns` cells and may hold fewer (the rest are empty);
     * the trailing rows with no cell text are dropped. Cell text is raw inline source with `\|` read as `|`.
     */
    | { type: "table"; columns: number; rows: string[][] }
    | { type: "rule" }
  );

export interface Blocks {
  blocks: Block[];
  /** Link reference definitions, `normalizeLabel(label)` to the destination, unescaped; the first definition of a label wins. */
  definitions: Map<string, string>;
}
