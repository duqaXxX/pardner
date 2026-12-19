/**
 * Invisible and control code points written as their numbers, and the
 * combining marks of a Character past the 30th written as one marker and a count, so that what is
 * drawn is what a selection copies and one Character cannot be a tower of 100,000 marks.
 */

/** The most scalars one Character draws after its first (UAX #15, the Stream-Safe Text Format). */
export const STACK_LIMIT = 30;

/** `command` is `code` for a text a shell runs: there every carriage return is written, the one before a line feed too, and U+202F. */
export type Rule = "command" | "code" | "prose";

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const HIDDEN = /^[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]$/u;
const MARK = /^\p{M}$/u;
// The blanks a shell does not split words on, so that a `#` after one opens no comment: every space separator, the line and paragraph
// separators and the empty braille pattern. The space itself is ASCII and never asked about.
const OTHER_BLANK = /^[\p{Zs}\p{Zl}\p{Zp}\u2800]$/u;

/** `text` as code points; a lone surrogate is one element, as a scalar the walk cannot split. */
export function codePoints(text: string): number[] {
  return Array.from(text, (character) => character.codePointAt(0) ?? 0);
}

/** `cps[start..end)` as a string, in chunks that stay under the engine's argument limit. */
export function fromCodePoints(cps: readonly number[], start = 0, end = cps.length): string {
  const parts: string[] = [];
  for (let at = start; at < end; at += 8192) {
    parts.push(String.fromCodePoint(...cps.slice(at, Math.min(at + 8192, end))));
  }
  return parts.join("");
}

/** The Characters (grapheme clusters, UAX #29) of `text`; ASCII is its own Characters but CR LF. */
export function characters(text: string): string[] {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the test is for ASCII
  if (/^[\x00-\x7f]*$/.test(text) && !text.includes("\r\n")) return text.split("");
  return Array.from(GRAPHEMES.segment(text), (part) => part.segment);
}

/** Whether `text` holds more than `limit` Characters; stops counting at the first one past it. */
export function exceedsCharacters(text: string, limit: number): boolean {
  if (text.length <= limit) return false;
  const walk = GRAPHEMES.segment(text)[Symbol.iterator]();
  for (let count = 0; !walk.next().done; ) if (++count > limit) return true;
  return false;
}

function isHidden(cp: number): boolean {
  // A lone surrogate is drawn as U+FFFD but copied as written: the number is both. Raw text only: the block parser has already made
  // every one U+FFFD (`code-spans.test.ts` runs the two together).
  if (cp >= 0xd800 && cp <= 0xdfff) return true;
  if (cp < 0x80) return (cp < 0x20 && cp !== 9 && cp !== 10 && cp !== 13) || cp === 0x7f;
  const character = String.fromCodePoint(cp);
  return cp === 0x3164 || cp === 0xffa0 || HIDDEN.test(character) || OTHER_BLANK.test(character);
}

function isDirection(cp: number): boolean {
  return (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069);
}

/** `next` is the scalar after `cp`: a carriage return is a line's end before a line feed, or at the end of a text cut at its line feeds. */
function hides(rule: Rule, cp: number, next?: number): boolean {
  if (rule === "prose") return isDirection(cp);
  // macOS puts a narrow no-break space in the names of its own files, before `AM` and `PM`: only a shell is told of it.
  if (cp === 0x202f) return rule === "command";
  if (cp === 13) return rule === "command" || (next !== undefined && next !== 10);
  return isHidden(cp);
}

function isMark(cp: number): boolean {
  return cp >= 0x300 && MARK.test(String.fromCodePoint(cp));
}

function write(cp: number, marked: boolean): string {
  if (!marked) return String.fromCodePoint(cp);
  return `[U+${cp.toString(16).toUpperCase().padStart(4, "0")}]`;
}

/** Both ASCII and not CR LF: UAX #29 always ends a Character there, so no Character crosses it. */
function endsCharacter(previous: number, next: number): boolean {
  return previous < 0x80 && next < 0x80 && !(previous === 13 && next === 10);
}

/** Whether `cps` holds a stretch of more than `STACK_LIMIT + 1` scalars that `endsCharacter` does not cut. */
function hasLongStretch(cps: readonly number[]): boolean {
  let length = 0;
  let previous = 0x80;
  for (const cp of cps) {
    length = endsCharacter(previous, cp) ? 1 : length + 1;
    if (length > STACK_LIMIT + 1) return true;
    previous = cp;
  }
  return false;
}

/**
 * The positions, in scalars and in order, of the scalars past the `STACK_LIMIT`th after the first of
 * their Character, as `[start, end)`. Only a stretch that `endsCharacter` does not cut and that is long
 * enough is walked by Character, so Latin text never pays for the walk and the cost is linear.
 */
function excessRanges(cps: readonly number[]): [number, number][] {
  const ranges: [number, number][] = [];
  if (!hasLongStretch(cps)) return ranges;
  let start = 0;
  while (start < cps.length) {
    let end = start + 1;
    while (end < cps.length && !endsCharacter(cps[end - 1] ?? 0, cps[end] ?? 0)) end++;
    if (end - start > STACK_LIMIT + 1) {
      let position = start;
      for (const part of GRAPHEMES.segment(fromCodePoints(cps, start, end))) {
        const count = codePoints(part.segment).length;
        if (count > STACK_LIMIT + 1) ranges.push([position + STACK_LIMIT + 1, position + count]);
        position += count;
      }
    }
    start = end;
  }
  return ranges;
}

/** Whether a Character of `text` has more than `STACK_LIMIT` scalars after its first. */
export function exceedsLimit(text: string): boolean {
  return excessRanges(codePoints(text)).length > 0;
}

/**
 * `pieces` marked as one text: each by its own rule, the count past `STACK_LIMIT` by the Characters of
 * the pieces joined, since a run that begins with marks continues the Character the run before it ended
 * with. A run of marks past the limit that spans pieces is written in the piece that holds its first
 * scalar, as `[U+XXXX][+N more]`, and the pieces after it write nothing for it.
 */
export function marked(pieces: readonly { text: string; rule: Rule }[]): string[] {
  const all = pieces.map((piece) => codePoints(piece.text));
  const excess = excessRanges(all.length === 1 ? (all[0] ?? []) : all.flat());
  // Only a text with an excess pays for the run lookahead: whether each scalar is a mark that collapses.
  const collapses =
    excess.length === 0
      ? []
      : all.flatMap((cps, index) => {
          const rule = pieces[index]?.rule ?? "prose";
          return cps.map((cp) => isMark(cp) && !hides(rule, cp));
        });
  let offset = 0;
  let next = 0;
  let runEnd = 0;
  return all.map((cps, index) => {
    const rule = pieces[index]?.rule ?? "prose";
    const out: string[] = [];
    for (const [at, cp] of cps.entries()) {
      while (next < excess.length && (excess[next]?.[1] ?? 0) <= offset) next++;
      const range = excess[next];
      if (offset < runEnd) {
        // The rest of a run whose first scalar and count are written.
      } else if (range && range[0] <= offset && offset < range[1]) {
        out.push(write(cp, true));
        if (collapses[offset]) {
          runEnd = offset + 1;
          while (runEnd < range[1] && collapses[runEnd]) runEnd++;
          if (runEnd - offset > 1) out.push(`[+${runEnd - offset - 1} more]`);
        }
      } else {
        // Only a carriage return looks ahead, into the next piece when it ends its own.
        const after =
          cp === 13 ? (cps[at + 1] ?? all.slice(index + 1).find((p) => p.length)?.[0]) : 0;
        out.push(write(cp, hides(rule, cp, after)));
      }
      offset++;
    }
    return out.join("");
  });
}

// What may have something to write: all but printable ASCII, the tab and the line ends.
const BEYOND_PLAIN = /[^\t\n\r\x20-\x7e]|\r(?!\n|$)/;

/** `code` with the hidden and control code points written as numbers, and the marks past the 30th counted. */
export function shown(code: string): string {
  // Most files and commands are plain: a text of megabytes is not taken apart into its code points for nothing.
  if (!BEYOND_PLAIN.test(code)) return code;
  return marked([{ text: code, rule: "code" }])[0] ?? "";
}

/** `command` as `shown` writes it, with every carriage return and U+202F written too: a shell takes each for a letter of a word. */
export function shownCommand(command: string): string {
  return marked([{ text: command, rule: "command" }])[0] ?? "";
}

/** `text` with only the direction controls written as numbers, and the marks past the 30th counted. */
export function shownInProse(text: string): string {
  return marked([{ text, rule: "prose" }])[0] ?? "";
}
