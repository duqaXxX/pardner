/**
 * The field's reader (plan 12.6): a Markdown read into the model,
 * and the identity check that gives a draft back as typed text when its Markdown does not read back to itself. It is built on the
 * message view's reader (`shared/markdown`, a port of Foundation's, which passed the writer oracle) instead of a reader of its own:
 * that one gives the blocks and the inlines, and this file only turns them into the model's blocks.
 * Pure: no DOM.
 */

import { exceedsCharacters } from "../../../../src/notification/marks.ts";
import { parseBlocks } from "../../shared/markdown/block-parser.ts";
import type { Block as Read } from "../../shared/markdown/blocks.ts";
import { htmlInlines, inlines } from "../../shared/markdown/inline-parser.ts";
import { MOST_CHARACTERS } from "../../shared/markdown/tree.ts";
import {
  type Block,
  type BlockType,
  block,
  type Doc,
  doc,
  emptyDoc,
  marksOf,
  type Run,
  run,
} from "./model.ts";
import { linkAddress } from "./ops.ts";
import { serialize } from "./serialize.ts";

/**
 * The longest draft read as Markdown, in Characters: the message view's bound, which keeps the reader's cost linear. There is
 * no other bound; a longer draft comes back as typed.
 */
export const TOO_LONG = MOST_CHARACTERS;

/**
 * Which written destinations are links: the field's own rule (`linkAddress`, `http` or `https`), not the message view's `isKept`,
 * which refuses `localhost`, a host with one label, an IP address and user info that the Link tool accepts. The scheme is tested
 * as written, since `linkAddress` makes a link of a typed address with none. A destination the field would not make is no link.
 */
const kept = (address: string): boolean =>
  /^https?:\/\//i.test(address) && linkAddress(address) !== null;

const HEADINGS: readonly BlockType[] = ["h1", "h2", "h3"];

/**
 * The block a read block is: a code block or a heading first, then a list item, then a quote: the innermost of
 * the intent. The reader does not say which of an item and a quote is the inner when both are around, so the item wins; such a
 * text does not write back as it was and `restored` gives it back as typed.
 */
function typeOf(b: Read): BlockType {
  if (b.type === "code") return "code";
  if (b.type === "heading") return HEADINGS[Math.min(Math.max(b.level, 1), 3) - 1] as BlockType;
  if (b.item) return /^\d/.test(b.item.marker) ? "number" : "bullet";
  return b.bars > 0 ? "quote" : "p";
}

/** The field holds a code span's own letters: a number written in place of one would not be written back as typed. */
const asTyped = (text: string): string => text;

/** The lines of one read block, each a model block: a soft or hard break in a paragraph starts the next one. */
function linesOf(
  type: BlockType,
  texts: readonly { text: string; marks: Run["marks"] }[],
): Block[] {
  const out: Block[] = [];
  let line: Run[] = [];
  for (const piece of texts) {
    piece.text.split("\n").forEach((part, k) => {
      if (k > 0) {
        out.push(block(type, line));
        line = [];
      }
      if (part) line.push(run(part, piece.marks));
    });
  }
  out.push(block(type, line));
  return out;
}

/** The model a Markdown reads as, before the identity check. */
export function parse(markdown: string): Doc {
  if (exceedsCharacters(markdown, TOO_LONG)) return plain(markdown);
  const { blocks, definitions } = parseBlocks(markdown);
  const links: string[] = [];
  const out: Block[] = [];
  for (const b of blocks) {
    if (b.type === "rule") continue;
    if (b.type === "code") {
      // The fence's last line end is no line of the block; an empty fence is one empty line, as the writer writes an empty one.
      for (const line of b.text.split("\n")) out.push(block("code", line ? [run(line)] : []));
      continue;
    }
    const type = typeOf(b);
    // A table is read as the plain lines of its cells, as Foundation gives it: Markdown the writer cannot write back.
    const cells = b.type === "table" ? b.rows.flat() : [b.text];
    for (const cell of cells) {
      const read =
        b.type === "paragraph" && b.html
          ? htmlInlines(cell)
          : inlines(
              cell,
              definitions,
              links,
              false,
              b.type === "paragraph",
              false,
              kept,
              undefined,
              asTyped,
            );
      if (read.every((x) => x.text === "")) continue;
      out.push(
        ...linesOf(
          type,
          read.map((x) => ({
            text: x.text,
            marks: marksOf({
              strong: x.strong,
              em: x.emphasis,
              strike: x.strike,
              code: x.code !== undefined,
              link: x.link === undefined ? undefined : links[x.link],
            }),
          })),
        ),
      );
    }
  }
  return out.length ? doc(out) : emptyDoc();
}

/** The text as typed: each line a plain paragraph, no Markdown read. */
export function plain(markdown: string): Doc {
  return doc(markdown.split(/\r\n|\r|\n/).map((l) => block("p", l ? [run(l)] : [])));
}

/** Read as Markdown when writing it again gives the same text, else as typed. */
export function restored(markdown: string): Doc {
  const read = parse(markdown);
  return serialize(read) === markdown ? read : plain(markdown);
}
