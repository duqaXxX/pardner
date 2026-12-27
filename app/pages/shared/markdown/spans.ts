/**
 * Code spans (CommonMark 0.31.2): a text cut into plain pieces and code spans, the one
 * reading a text that the block parser refuses gets. Only code spans are read; the rest stays as written.
 */

import {
  characters,
  codePoints,
  exceedsCharacters,
  fromCodePoints,
  marked,
  type Rule,
  shownInProse,
} from "../../../../src/notification/marks.ts";
import type { Inline } from "./tree.ts";
import { MOST_CHARACTERS } from "./tree.ts";

export interface SpanPiece {
  type: "plain" | "code";
  text: string;
}

const PUNCTUATION = new Set(codePoints("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"));
const BACKTICK = 96;

interface Fence {
  mark: string;
  length: number;
}

/** The fence a line opens: up to three spaces, then three or more backticks or tildes; a backtick fence's info has no backtick. */
function opening(line: string): Fence | undefined {
  // The cheap test first: the walk by Character is only for a line that can be a fence.
  if (!/^ {0,3}(?:`{3}|~{3})/.test(line)) return undefined;
  const chars = characters(line);
  let at = 0;
  while (chars[at] === " ") at++;
  const mark = chars[at];
  if (at > 3 || (mark !== "`" && mark !== "~")) return undefined;
  let length = 0;
  while (chars[at + length] === mark) length++;
  if (length < 3) return undefined;
  if (mark === "`" && chars.indexOf("`", at + length) >= 0) return undefined;
  return { mark, length };
}

/** Whether `line` closes `fence`: up to three spaces, at least as many of its marks, then only spaces. */
function closes(line: string, fence: Fence): boolean {
  if (!/^ {0,3}[`~]/.test(line)) return false;
  const chars = characters(line);
  let at = 0;
  while (chars[at] === " ") at++;
  if (at > 3) return false;
  let length = 0;
  while (chars[at + length] === fence.mark) length++;
  if (length < fence.length) return false;
  return chars.slice(at + length).every((char) => char === " " || char === "\t");
}

/** `text`'s lines, each without and with its own ending ("\r\n", "\n" or a lone "\r"), so that the endings join back into the text. */
function lines(text: string): [string, string][] {
  const out: [string, string][] = [];
  const ending = /\r\n|\n|\r/g;
  let start = 0;
  for (let found = ending.exec(text); found; found = ending.exec(text)) {
    out.push([text.slice(start, found.index), text.slice(start, found.index + found[0].length)]);
    start = found.index + found[0].length;
  }
  if (start < text.length || out.length === 0) out.push([text.slice(start), text.slice(start)]);
  return out;
}

/** Whether `line` is nothing but spaces and tabs (compared by code unit: a mark after a space makes it no space). */
function isBlank(line: string): boolean {
  for (let at = 0; at < line.length; at++) {
    const char = line.charCodeAt(at);
    if (char !== 32 && char !== 9) return false;
  }
  return true;
}

/**
 * The text of a code span from what lies between its backtick strings: a line ending, "\r\n" counted once,
 * becomes a space, and one space is dropped at each end when both have one and the inside is not only spaces.
 */
export function spanText(raw: string): string {
  const inside = raw.replace(/\r\n|[\n\r]/g, " ");
  const padded = inside.length >= 2 && inside.startsWith(" ") && inside.endsWith(" ");
  return padded && /[^ ]/.test(inside) ? inside.slice(1, -1) : inside;
}

/**
 * The spans of one run of text that holds no blank line and no fence, scanned by code point: a backtick
 * that a combining mark follows still counts as one. The closing string of a span is the next string of
 * exactly as many backticks, found from a table of the runs so that a text of unmatched runs of
 * different lengths is read in linear time.
 */
function inline(text: string): SpanPiece[] {
  const chars = codePoints(text);
  const starts = new Map<number, number[]>();
  for (let at = 0; at < chars.length; ) {
    if (chars[at] !== BACKTICK) {
      at++;
      continue;
    }
    let end = at;
    while (chars[end] === BACKTICK) end++;
    const list = starts.get(end - at) ?? [];
    list.push(at);
    starts.set(end - at, list);
    at = end;
  }
  const cursor = new Map<number, number>();
  const closer = (length: number, from: number): number | undefined => {
    const list = starts.get(length) ?? [];
    let at = cursor.get(length) ?? 0;
    while (at < list.length && (list[at] ?? 0) < from) at++;
    cursor.set(length, at);
    return list[at];
  };
  const pieces: SpanPiece[] = [];
  let plain: number[] = [];
  const flush = () => {
    if (plain.length > 0) pieces.push({ type: "plain", text: fromCodePoints(plain) });
    plain = [];
  };
  let i = 0;
  while (i < chars.length) {
    const char = chars[i] ?? 0;
    const after = chars[i + 1];
    // A backslash and the ASCII punctuation it escapes are text, so `\\` lets a backtick after it open a span.
    if (char === 92 && after !== undefined && PUNCTUATION.has(after)) {
      plain.push(char, after);
      i += 2;
      continue;
    }
    if (char !== BACKTICK) {
      plain.push(char);
      i++;
      continue;
    }
    let length = 0;
    while (chars[i + length] === BACKTICK) length++;
    const close = closer(length, i + length);
    if (close === undefined) {
      for (let k = 0; k < length; k++) plain.push(BACKTICK);
      i += length;
      continue;
    }
    flush();
    pieces.push({ type: "code", text: spanText(fromCodePoints(chars, i + length, close)) });
    i = close + length;
  }
  flush();
  return pieces;
}

/** `pieces` as the text is cut, with no mark written. */
function unmarkedPieces(text: string): SpanPiece[] {
  const pieces: SpanPiece[] = [];
  const add = (piece: SpanPiece) => {
    const last = pieces[pieces.length - 1];
    if (piece.type === "plain" && last?.type === "plain") last.text += piece.text;
    else pieces.push(piece);
  };
  let paragraph = "";
  let block = "";
  let fence: Fence | undefined;
  const endParagraph = () => {
    for (const piece of inline(paragraph)) add(piece);
    paragraph = "";
  };
  for (const [line, whole] of lines(text)) {
    const open = fence ? undefined : opening(line);
    if (fence) {
      block += whole;
      if (closes(line, fence)) {
        add({ type: "plain", text: block });
        block = "";
        fence = undefined;
      }
    } else if (open) {
      endParagraph();
      fence = open;
      block = whole;
    } else if (isBlank(line)) {
      endParagraph();
      add({ type: "plain", text: whole });
    } else {
      paragraph += whole;
    }
  }
  endParagraph();
  if (block !== "") add({ type: "plain", text: block }); // a fence never closed runs to the end
  return pieces;
}

/**
 * `text` cut into plain pieces and code spans by CommonMark's rules: fenced code blocks and blank lines
 * end the runs spans are looked for in, a backslash before ASCII punctuation makes it text, and a string
 * of backticks opens a span that the next string of the same length closes. Inside a span a line ending
 * is a space, one space is dropped at each end when both have one and the inside is not only spaces, and
 * the marks are written as `marks.ts` does, counted across the pieces.
 */
export function pieces(text: string): SpanPiece[] {
  const cut = unmarkedPieces(text);
  const rules = cut.map((piece): { text: string; rule: Rule } => ({
    text: piece.text,
    rule: piece.type === "code" ? "code" : "prose",
  }));
  return marked(rules).map((written, index) => ({
    type: cut[index]?.type ?? "plain",
    text: written,
  }));
}

/** `text` as the view draws a text the block parser refuses: its code spans as code, the rest as prose; over the cap, all prose. */
export function styled(text: string): Inline[] {
  if (exceedsCharacters(text, MOST_CHARACTERS)) return [{ text: shownInProse(text) }];
  return pieces(text).map((piece) =>
    piece.type === "code" ? { text: piece.text, code: "ground" } : { text: piece.text },
  );
}
