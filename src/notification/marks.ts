/**
 * Invisible and control code points written as their numbers, and the
 * combining marks of a Character past the 30th written as one marker and a count, so that what is
 * drawn is what a selection copies and one Character cannot be a tower of 100,000 marks. And the one line of a command or a file
 * marked so, which a card, a row and a notification draw. No Node and no browser: an iPhone extension runs it too.
 */

/** The most scalars one Character draws after its first (UAX #15, the Stream-Safe Text Format). */
export const STACK_LIMIT = 30;

/**
 * `command` is `code` for a text a shell runs: there every carriage return is written, the one before a line feed too, and U+202F.
 * `sent` is for a text that goes to the agent as the owner's own words: every hidden code point is written, blanks stay, and so do
 * the joiners and variation selectors where an emoji or a script needs them (`sentWritten`, which `marked` asks instead of `hides`).
 */
export type Rule = "command" | "code" | "prose" | "sent";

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

/** Whether the first Character of `text` is `char` alone: a mark on it makes another Character. */
export const startsWithAlone = (text: string, char: string): boolean =>
  text.startsWith(char) &&
  GRAPHEMES.segment(text.slice(0, 64))[Symbol.iterator]().next().value?.segment === char;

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

/** Whether `cp` draws as nothing or as a control, in a text the owner sends: `isHidden` without the blanks. */
function isUnseen(cp: number): boolean {
  if (cp < 0x80 || (cp >= 0xd800 && cp <= 0xdfff)) return isHidden(cp);
  return cp === 0x3164 || cp === 0xffa0 || HIDDEN.test(String.fromCodePoint(cp));
}

const isSelector = (cp: number): boolean => cp >= 0xfe00 && cp <= 0xfe0f;
const isJoiner = (cp: number): boolean => cp === 0x200c || cp === 0x200d;
// The classes that decide a joiner or a selector, from the engine's own tables (`\p{...}`: Unicode 17.0 on Node 26.15.1, ICU 78.3, read with
// `process.versions.unicode` on 2026-12-21). `Emoji` is a superset of the bases in Unicode's emoji-variation-sequences.txt, the exact table.
const EMOJI = /^\p{Emoji}$/u;
const KEYCAP_BASE = /^[0-9#*]$/;
const PICTOGRAPH = /^\p{Extended_Pictographic}$/u;
// What a joiner may follow in an emoji sequence: a pictograph, or the skin tone that comes after one.
const BEFORE_JOINER = /^[\p{Extended_Pictographic}\p{Emoji_Modifier}]$/u;
// The scripts whose words need a joiner or a non-joiner: Arabic and Syriac, and the Indic scripts. `Script_Extensions`, not `Script`, so that
// the marks these scripts share (a Persian vowel sign is `Inherited`) count; a letter, or a mark that follows one, is asked.
const NEEDS_JOINER = new RegExp(
  `^[${[
    "Arab",
    "Syrc",
    "Deva",
    "Beng",
    "Guru",
    "Gujr",
    "Orya",
    "Taml",
    "Telu",
    "Knda",
    "Mlym",
    "Sinh",
  ]
    .map((script) => `\\p{scx=${script}}`)
    .join("")}]$`,
  "u",
);
const LETTER = /^\p{L}$/u;
const LETTER_OR_MARK = /^[\p{L}\p{M}]$/u;

/**
 * Which scalars of `cps` a text that is sent writes as numbers (`Rule` `sent`). Every hidden one, but a few that emoji and scripts cannot
 * do without, and those only where they do their job, since a run of them draws as nothing and can carry bytes:
 * - a text or emoji selector (U+FE0E, U+FE0F), once, right after a character with the `Emoji` property (a digit, `#` or `*` only when
 *   U+20E3 follows: a keycap), or between that and a zero width joiner (a heart on fire, a rainbow flag);
 * - a zero width joiner between two pictographs (the second after the first's selector, or the first's skin tone), and a zero width joiner
 *   or non-joiner between two letters of a script that needs one (Arabic, Syriac, the Indic scripts), once in a row.
 * Anything else is written: the other selectors (U+FE00 to U+FE0D, U+E0100 to U+E01EF, the Mongolian ones), the marks of a right to left
 * text, the tags, a joiner between two Latin letters.
 * Accepted: a joiner between two letters of those scripts is one bit a gap that no test can tell from the real use, since a Persian word
 * needs it; a few hidden bits in a word of that script are the price, and a text with a long run of them is no word the owner sent.
 */
function sentWritten(cps: readonly number[]): boolean[] {
  const out = cps.map(
    (cp, at) => isDirection(cp) || isUnseen(cp) || (cp === 13 && cps[at + 1] !== 10),
  );
  const is = (pattern: RegExp, at: number): boolean => {
    const cp = cps[at];
    return cp !== undefined && pattern.test(String.fromCodePoint(cp));
  };
  const scriptLetter = (at: number, pattern: RegExp): boolean =>
    is(pattern, at) && is(NEEDS_JOINER, at);
  for (let at = 0; at < cps.length; ) {
    const first = cps[at] as number;
    if (!isSelector(first) && !isJoiner(first)) {
      at++;
      continue;
    }
    let end = at + 1;
    while (end < cps.length && (isSelector(cps[end] as number) || isJoiner(cps[end] as number)))
      end++;
    const emojiSelector = first === 0xfe0e || first === 0xfe0f;
    let fits = false;
    if (end - at === 2) {
      // A selector, then a joiner.
      fits =
        emojiSelector && cps[at + 1] === 0x200d && is(PICTOGRAPH, at - 1) && is(PICTOGRAPH, end);
    } else if (end - at === 1 && emojiSelector) {
      fits = is(EMOJI, at - 1) && (!is(KEYCAP_BASE, at - 1) || cps[end] === 0x20e3);
    } else if (end - at === 1 && isJoiner(first)) {
      fits =
        (first === 0x200d && is(BEFORE_JOINER, at - 1) && is(PICTOGRAPH, end)) ||
        (scriptLetter(at - 1, LETTER_OR_MARK) && scriptLetter(end, LETTER));
    }
    if (fits) out.fill(false, at, end);
    at = end;
  }
  return out;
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
  const sent = pieces.map((piece, index) =>
    piece.rule === "sent" ? sentWritten(all[index] ?? []) : undefined,
  );
  const excess = excessRanges(all.length === 1 ? (all[0] ?? []) : all.flat());
  // Only a text with an excess pays for the run lookahead: whether each scalar is a mark that collapses.
  const collapses =
    excess.length === 0
      ? []
      : all.flatMap((cps, index) => {
          const rule = pieces[index]?.rule ?? "prose";
          return cps.map((cp, at) => isMark(cp) && !(sent[index]?.[at] ?? hides(rule, cp)));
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
        out.push(write(cp, sent[index]?.[at] ?? hides(rule, cp, after)));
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

/**
 * `text` with every hidden code point written as its number, as it goes to the agent: the joiners and variation selectors that emoji and
 * scripts need stay, and so do blanks, tabs and line ends. What is drawn is what is sent, so the owner sees what a stranger wrote.
 */
export function showHidden(text: string): string {
  if (!BEYOND_PLAIN.test(text)) return text;
  return marked([{ text, rule: "sent" }])[0] ?? "";
}

/** Whether `text` holds a code point that `showHidden` writes as a number (a text with a stack of marks past the limit is not asked). */
export function holdsHidden(text: string): boolean {
  if (!BEYOND_PLAIN.test(text)) return false;
  return sentWritten(codePoints(text)).some(Boolean);
}

/** The most Characters of an input drawn until `Show all`, and the most scalars of a one line text. */
export const LIMIT = 4_000;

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
