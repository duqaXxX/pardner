/**
 * The one line preview of an answer (`Markup.preview` of the Swift app), which an ended row of the sessions board says: the first paragraph
 * with a word, read as Markdown, its block and inline marks dropped. It is linear in the text, which a bot wrote, and what is parsed of a
 * paragraph is bounded by `PARAGRAPH_BYTES`.
 */
import { parseBlocks } from "../../shared/markdown/block-parser.ts";
import type { Block } from "../../shared/markdown/blocks.ts";
import { inlineWords } from "../../shared/markdown/inline-parser.ts";

/** The UTF-8 bytes a paragraph keeps. */
export const PARAGRAPH_BYTES = 2_000;

const LINE_END = /\r\n|[\n\v\f\r\x85\u2028\u2029]/g;
const SOLID = /\P{White_Space}/u;
const WORD = /[\p{L}\p{N}]/u;
const BLANK = /[\p{Zs}\t]/u;
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const UTF8 = new TextEncoder();

/** The start of `line` that fits in `room` bytes, cut on a Character. */
function fitting(line: string, room: number): string {
  // A code unit is three bytes at most.
  if (line.length * 3 <= room) return line;
  let bytes = 0;
  let end = 0;
  // A code unit is one byte at least: what lies past `room + 1` of them cannot fit, and a Character that reaches there does not either.
  for (const { segment, index } of GRAPHEMES.segment(line.slice(0, Math.max(room, 0) + 1))) {
    bytes += UTF8.encode(segment).length;
    if (bytes > room) break;
    end = index + segment.length;
  }
  return line.slice(0, end);
}

function* lines(text: string): Generator<string> {
  const ends = new RegExp(LINE_END);
  let from = 0;
  for (let end = ends.exec(text); end; end = ends.exec(text)) {
    yield text.slice(from, end.index);
    from = ends.lastIndex;
  }
  yield text.slice(from);
}

/** The paragraphs of `markdown`: the lines between two blank ones joined by a line feed, each cut to `PARAGRAPH_BYTES`. Read lazily. */
export function* paragraphs(markdown: string): Generator<string> {
  let paragraph = "";
  let bytes = 0;
  // A line of the open paragraph was cut short: a later one joined after the words left out would read as if it followed them.
  let cut = false;
  for (const line of lines(markdown)) {
    if (!SOLID.test(line)) {
      if (paragraph) yield paragraph;
      paragraph = "";
      bytes = 0;
      cut = false;
    } else if (!cut && bytes < PARAGRAPH_BYTES) {
      const joint = paragraph ? "\n" : "";
      const kept = fitting(line, PARAGRAPH_BYTES - bytes - joint.length);
      paragraph += joint + kept;
      bytes += joint.length + UTF8.encode(kept).length;
      cut = kept.length < line.length;
    }
  }
  if (paragraph) yield paragraph;
}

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

/** `line` without the spaces and tabs at its ends, by hand: a regex that trims a long run of them backtracks. */
function trimmed(line: string): string {
  let from = 0;
  let to = line.length;
  while (from < to && BLANK.test(line.charAt(from))) from++;
  while (to > from && BLANK.test(line.charAt(to - 1))) to--;
  return line.slice(from, to);
}

/**
 * The first paragraph of `markdown` with a letter or a digit in it, as one line, its blocks (the items of a list) joined by a space; none when
 * no paragraph has a word. Nothing is marked: the caller cuts it first.
 */
export function preview(markdown: string): string | undefined {
  for (const paragraph of paragraphs(markdown)) {
    const { blocks, definitions } = parseBlocks(paragraph);
    const said = blocks
      .flatMap((block) => wordsOf(block, definitions))
      .join("\n")
      .split(LINE_END)
      .map(trimmed)
      .filter(Boolean)
      .join(" ");
    if (WORD.test(said)) return said;
  }
  return undefined;
}
