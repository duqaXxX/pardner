/**
 * The text of a card that is longer than what is drawn of it: a command's fold, the cut at `LIMIT`, the
 * one line of a command or a file, which the board's rows draw too. Each is linear in the text, which an agent wrote.
 */

import {
  codePoints,
  exceedsCharacters,
  STACK_LIMIT,
  shown,
  shownCommand,
} from "../../shared/markdown/marks.ts";
import { parseObject } from "../../shared/reading/ids.ts";
import { relativePath } from "../../shared/rows/tool-title.ts";

/** The most Characters of an input drawn until `Show all`, and the most scalars of a one line text. */
export const LIMIT = 4_000;

/** A command past this many Characters, or two lines, is drawn on two lines until the owner opens it. */
const FOLDED = 140;
const LINE_END = /\r\n|[\n\v\f\r\x85\u2028\u2029]/;
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** What the bot ends a request's title with when approving it turns bypass on: `PLAN_THEN_BYPASS` of the bot's texts. */
export const THEN_BYPASS = " · then bypass";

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

/** The code unit index one scalar after `at`. */
const after = (text: string, at: number) => at + ((text.codePointAt(at) ?? 0) > 0xffff ? 2 : 1);
/** The code unit index one scalar before `at`. */
const before = (text: string, at: number) =>
  at - ((text.codePointAt(at - 2) ?? 0) > 0xffff ? 2 : 1);

/**
 * `text` as one line is drawn, with the code marks: past `LIMIT` scalars its first and last half around `…`, since the end of a command is what
 * the owner must see. It is cut before it is marked, so no marker is split; a Character the cut would split is left out whole, unless it is a
 * stack of more than `STACK_LIMIT` scalars, which is cut on the scalar. `mark` is `shown`, or `shownCommand` for what a shell runs.
 */
export function shownLine(text: string, mark = shown): string {
  if (text.length <= LIMIT) return mark(text);
  let headCut = 0;
  let tailCut = text.length;
  for (let n = 0; n < LIMIT / 2; n++) {
    headCut = after(text, headCut);
    tailCut = before(text, tailCut);
  }
  if (headCut >= tailCut) return mark(text);
  const parts = GRAPHEMES.segment(text);
  let headEnd = parts.containing(headCut)?.index ?? headCut;
  const last = parts.containing(tailCut);
  let tailStart = !last || last.index === tailCut ? tailCut : last.index + last.segment.length;
  if (codePoints(text.slice(headEnd, headCut)).length > STACK_LIMIT) headEnd = headCut;
  if (codePoints(text.slice(tailCut, tailStart)).length > STACK_LIMIT) tailStart = tailCut;
  return `${mark(text.slice(0, headEnd))}…${mark(text.slice(tailStart))}`;
}

/** A command as one line: a shell breaks it at a line feed alone, written `↵`, and every other break is written as a number. */
export const commandLine = (command: string): string =>
  shownLine(command.replace(/\n/g, " \u21b5 "), shownCommand);

/** What a permission's `input` (its JSON text) runs or touches, unmarked: its command, else its file written from the channel's bound `folder`. */
export function toolSubject(input: string, folder: string | undefined): string | undefined {
  const fields = parseObject(input);
  if (typeof fields?.command === "string") return fields.command;
  return typeof fields?.file_path === "string" ? relativePath(fields.file_path, folder) : undefined;
}

// Blanks and line ends: Unicode's White_Space and U+200B, never U+FEFF. All of it is in the first plane.
const BLANK = /[\p{White_Space}\u200b]/u;

/** `text` without the blanks at its two ends, for what the owner types. */
export function trimmed(text: string): string {
  let from = 0;
  let to = text.length;
  while (from < to && BLANK.test(text.charAt(from))) from++;
  while (to > from && BLANK.test(text.charAt(to - 1))) to--;
  return text.slice(from, to);
}
