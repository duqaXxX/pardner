/**
 * The text of a card that is longer than what is drawn of it: a command's fold and the cut at `LIMIT`. Each is linear in the text,
 * which an agent wrote.
 */

import { exceedsCharacters, LIMIT } from "../../../../src/notification/marks.ts";
import { trimEnds } from "../../../../src/text.ts";
import { LINE_END } from "../../shared/text.ts";

/** A command past this many Characters, or two lines, is drawn on two lines until the owner opens it. */
const FOLDED = 140;
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Whether a command, as marked, folds: the marked text counts, since a hidden code point is drawn as eight characters or more. */
export function foldsCommand(command: string): boolean {
  return exceedsCharacters(command, FOLDED) || command.split(LINE_END).filter(Boolean).length > 2;
}

/**
 * `marked` cut at `LIMIT` Characters, before a `[U+XXXX]` or a `[+N more]` the limit would split, and before the `[U+XXXX]` that a `[+N more]`
 * follows when the cut would leave it without its count; `undefined` when it is within the limit.
 */
export function cutMarked(marked: string): string | undefined {
  if (marked.length <= LIMIT) return undefined;
  let count = 0;
  for (const { index } of GRAPHEMES.segment(marked)) {
    if (count++ < LIMIT) continue;
    let stop = index;
    const open = marked.lastIndexOf("[", index - 1);
    if (marked.startsWith("[U+", open) || marked.startsWith("[+", open)) {
      // `[+`, up to 15 digits and ` more]` are at most 23 code units.
      const close = marked.slice(open, open + 24).indexOf("]");
      if (open + close >= index) stop = open;
    }
    if (marked.startsWith("[+", stop) && marked[stop - 1] === "]") {
      const pair = marked.lastIndexOf("[", stop - 1);
      if (marked.startsWith("[U+", pair)) stop = pair;
    }
    return marked.slice(0, stop);
  }
  return undefined;
}

// Blanks and line ends: Unicode's White_Space and U+200B, never U+FEFF. All of it is in the first plane.
const BLANK = /[\p{White_Space}\u200b]/u;

/** `text` without the blanks at its two ends, for what the owner types. */
export const trimmed = (text: string): string => trimEnds(text, BLANK);
