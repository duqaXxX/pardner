/**
 * The one line preview of an answer, which an ended row of the sessions board says: the first paragraph
 * with a word, read as Markdown, its block and inline marks dropped. It is linear in the text, which a bot wrote, and what is parsed of a
 * paragraph is bounded by `PARAGRAPH_BYTES` (`shared/paragraphs.ts`).
 */
import { parseBlocks } from "../../shared/markdown/block-parser.ts";
import type { Block } from "../../shared/markdown/blocks.ts";
import { inlineWords } from "../../shared/markdown/inline-parser.ts";
import { joinedLines, paragraphs } from "../../shared/paragraphs.ts";

const WORD = /[\p{L}\p{N}]/u;

function wordsOf(block: Block, definitions: ReadonlyMap<string, string>): readonly string[] {
  switch (block.type) {
    case "paragraph":
      // Block HTML is read as written.
      return [block.html ? block.text : inlineWords(block.text, definitions)];
    case "heading":
      return [inlineWords(block.text, definitions)];
    case "code":
      return [block.text];
    case "table":
      return block.rows.flatMap((row) => row.map((cell) => inlineWords(cell, definitions)));
    case "rule":
      return [];
  }
}

/**
 * The first paragraph of `markdown` with a letter or a digit in it, as one line, its blocks (the items of a list) joined by a space; none when
 * no paragraph has a word. Nothing is marked: the caller cuts it first.
 */
export function preview(markdown: string): string | undefined {
  for (const paragraph of paragraphs(markdown)) {
    const { blocks, definitions } = parseBlocks(paragraph);
    const said = joinedLines(blocks.flatMap((block) => wordsOf(block, definitions)).join("\n"));
    if (WORD.test(said)) return said;
  }
  return undefined;
}
