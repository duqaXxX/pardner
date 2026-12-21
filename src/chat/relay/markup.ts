/** How the relay chat writes a name or a text of someone else's into the Markdown the app draws. */

import type { Markup } from "../seam.ts";

const CONTROLS = /[\p{Cc}\u2028\u2029]/gu;
const VISIBLE: Record<string, string> = { "\n": "\\n", "\r": "\\r", "\t": "\\t" };

/** What the app's reader acts on anywhere in a line: emphasis, code, links, images, HTML, character references, tables, headings and quotes. */
const INLINE = /[\\`&<>*_~[\]!|#]/g;
/** What it acts on only at the start of a line: a list item (`-`, `+`, a number and its dot or bracket) and a setext underline. */
const LINE_START = /(^|[\n\r\u0085\u2028\u2029])([ \t]*)(?:([-+=])|(\d+)(?=[.)]))/g;

/**
 * The first blank of a line's indentation, where the line follows a line break (or starts the text), has
 * something after the indentation (a line of blanks is blank, and starts no block) and the indentation draws a code
 * block: four spaces, or a tab anywhere in it. A character reference in its place is not
 * indentation to CommonMark (spec 2.5: references are not structural), so the line is drawn as the paragraph it was,
 * with the blank it had.
 */
// Linear: the two lookaheads are disjoint, so a long run of tabs with nothing visible after it does not backtrack.
const INDENT = /(^|[\n\r\u0085\u2028\u2029])(?= {4}| {0,3}\t)(?=[ \t]*[^ \t\r\n])([ \t])/g;

/** Where the reader would make a link of plain text (GFM's autolink): the colon of `http://` and the dot of `www.`. */
const AUTOLINK = /:(?=\/\/)|(?<=www)\./gi;

/**
 * `text` made safe to stand inside a line of `markup`, where the app draws it as written. A
 * `notice` and a `reference` get a backslash before each character the reader acts on, so that a
 * character reference such as `&#39;` is drawn as typed and a backtick closes nothing; a line
 * break stays, with the block marker after it escaped and an indentation that would draw a code block written
 * with a character reference for its first blank. `words` is drawn with its formatting live,
 * and only its character references and tags are written as the memory chat writes them;
 * `written` is the owner's or the agent's Markdown and goes as it is.
 */
export function markupSafe(text: string, markup: Markup): string {
  if (markup === "written") return text;
  if (markup === "words")
    return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return text
    .replace(INLINE, "\\$&")
    .replace(AUTOLINK, "\\$&")
    .replace(LINE_START, (_all, start: string, blanks: string, marker?: string, digits?: string) =>
      marker === undefined ? `${start}${blanks}${digits}\\` : `${start}${blanks}\\${marker}`,
    )
    .replace(
      INDENT,
      (_all, start: string, blank: string) => `${start}${blank === "\t" ? "&#9;" : "&#32;"}`,
    );
}

/**
 * `text` as one inline code span of Markdown that nothing in it can end or break across lines: a
 * control character or a line break is written out (`\n`, `\u{85}`), and the fence is longer than
 * any run of backticks in it, padded with a blank where the text starts or ends with a backtick, or with a blank at both ends.
 * An empty text is one blank span: a bare run of two backticks would pair with the next one in the paragraph.
 */
export function codeSpan(text: string): string {
  const visible = text.replace(
    CONTROLS,
    (char) => VISIBLE[char] ?? `\\u{${(char.codePointAt(0) as number).toString(16)}}`,
  );
  if (visible === "") return "` `";
  // A loop, not a spread: a text with some 120,000 runs would overflow the stack of `Math.max(...runs)`.
  let longest = 0;
  for (const run of visible.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  const fence = "`".repeat(longest + 1);
  // CommonMark strips one blank from each end of a span that has one at both ends and is not all U+0020.
  const edge = visible.startsWith("`") || visible.endsWith("`");
  const blanked = visible.startsWith(" ") && visible.endsWith(" ") && /[^ ]/.test(visible);
  const pad = edge || blanked ? " " : "";
  return `${fence}${pad}${visible}${pad}${fence}`;
}
