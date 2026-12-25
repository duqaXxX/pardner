/**
 * The search's match (design 4.2): a text and a query are folded by code point (decomposed, marks dropped, lowercased) and compared with
 * `includes`. Swift's `localizedStandardContains` is not reproduced exactly (width, ligatures, locale rules); the differences are accepted (C27).
 */
import { LINE_END } from "./text.ts";

/** A snippet starts this many units before the match and holds at least this many (the Swift design's 40 and 160). */
const LEAD = 40;
const SPAN = 160;

const ASCII = /^\p{ASCII}*$/u;
const MARKS = /\p{M}/gu;
const LINE_ENDS = new RegExp(LINE_END, "g");

/** One code point folded; a mark folds to nothing. */
const foldPoint = (point: string): string =>
  point.normalize("NFD").replace(MARKS, "").toLowerCase();

/** `text` folded: what a cached message keeps beside its original, and what a query is compared as. */
export function fold(text: string): string {
  if (ASCII.test(text)) return text.toLowerCase();
  let out = "";
  for (const point of text) out += foldPoint(point);
  return out;
}

/** Whether the folded `text` holds the folded `query`; an empty query holds nothing. */
export const matches = (text: string, query: string): boolean =>
  query !== "" && text.includes(query);

/** Whether `words`, as typed, are found in `text`, as drawn: both folded here, for a single text asked once. */
export const says = (text: string, words: string): boolean => matches(fold(text), fold(words));

/**
 * The ranges of `text` (UTF-16 offsets into the original) that the folded `query` matches, one by one without overlap, or only the first. A lowercase can
 * lengthen a letter, so each folded unit remembers the code point it came from; a range takes in the marks that follow its last letter.
 */
function rangesOf(text: string, query: string, all: boolean): [number, number][] {
  const needle = fold(query);
  if (needle === "") return [];
  let folded = "";
  const starts: number[] = [];
  let at = 0;
  for (const point of text) {
    const piece = ASCII.test(point) ? point.toLowerCase() : foldPoint(point);
    for (let i = 0; i < piece.length; i++) starts.push(at);
    folded += piece;
    at += point.length;
  }
  const found: [number, number][] = [];
  for (let from = folded.indexOf(needle); from >= 0; from = folded.indexOf(needle, from)) {
    let end = from + needle.length;
    const last = starts[end - 1] as number;
    while (end < folded.length && starts[end] === last) end++;
    found.push([
      starts[from] as number,
      end < folded.length ? (starts[end] as number) : text.length,
    ]);
    if (!all) break;
    from = end;
  }
  return found;
}

/** Where `query` stands in `text`, for a row on screen: the ranges are made when a row is drawn, never for the whole list. */
export const highlights = (text: string, query: string): [number, number][] =>
  rangesOf(text, query, true);

const isLow = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;

/** A line of `text` around its first match, cut with `…` where it goes on, and never in the middle of a pair of units. */
export function snippetAround(text: string, query: string): string {
  const [from, to] = rangesOf(text, query, false)[0] ?? [0, 0];
  let start = Math.max(0, from - LEAD);
  if (start > 0 && isLow(text.charCodeAt(start))) start--;
  let end = Math.min(text.length, start + Math.max(SPAN, to - start));
  if (end < text.length && isLow(text.charCodeAt(end))) end++;
  const line = text.slice(start, end).replace(LINE_ENDS, " ");
  return (start > 0 ? "…" : "") + line + (end < text.length ? "…" : "");
}
