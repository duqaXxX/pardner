/** What the app draws for a message, read as the Swift view reads it, for the tests of the inline parser. */
import { parseBlocks } from "../../../desktop/pages/shared/markdown/block-parser.ts";
import { htmlInlines, inlines } from "../../../desktop/pages/shared/markdown/inline-parser.ts";
import type { Inline } from "../../../desktop/pages/shared/markdown/tree.ts";

export type Piece =
  | { kind: "paragraph" | "heading"; runs: Inline[] }
  | { kind: "table"; rows: Inline[][][] }
  | { kind: "code" | "rule" };

/** What the app draws for `input`: the pieces with their runs, and the addresses kept (Foundation draws no paragraph with no run). */
export function drawn(input: string): { pieces: Piece[]; links: string[] } {
  const { blocks, definitions } = parseBlocks(input);
  const links: string[] = [];
  const pieces: Piece[] = [];
  for (const block of blocks) {
    if (block.type === "paragraph") {
      const runs = block.html
        ? htmlInlines(block.text)
        : inlines(block.text, definitions, links, block.depth > block.bars, true);
      if (runs.length > 0) pieces.push({ kind: "paragraph", runs });
    } else if (block.type === "heading") {
      const runs = inlines(block.text, definitions, links, block.depth > block.bars);
      if (runs.length > 0) pieces.push({ kind: "heading", runs });
    } else if (block.type === "table") {
      const rows = block.rows.map((row) =>
        Array.from({ length: block.columns }, (_, at) =>
          inlines(row[at] ?? "", definitions, links, true),
        ),
      );
      pieces.push({ kind: "table", rows });
    } else {
      pieces.push({ kind: block.type });
    }
  }
  return { pieces, links };
}
