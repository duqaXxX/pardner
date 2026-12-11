/**
 * GFM's autolink extension as Foundation's cmark reads it: `http://domain...`, `https://domain...` and
 * `www.domain...` in running text, outside brackets (an email address is not one: probed on macOS 27.2.1, `_x_@example.com`
 * is still emphasis). A match is the text as written, with nothing in it read as Markdown; whether it gets a link
 * is the address's (`foundationUrl`) and then `isKept`'s: `http://a.b` and `ftp://a.com` stay raw text.
 */

import { isPunctuation, isSpace } from "./char-classes.ts";

const ALNUM = /[A-Za-z0-9]/;
const ALPHA = /[A-Za-z]/;
const BLANK = /[ \t\v\f\r\n]/;
const NEXT_BLANK = /[ \t\v\f\r\n]/g;
const NEXT_ANGLE = /</g;

export interface Autolink {
  /** Where the link text starts in the source; before the position that was read when the letters of the scheme come first. */
  start: number;
  end: number;
  url: string;
}

/** A scan of the characters a domain may hold: what a start inside it needs to know without scanning them again. */
interface DomainRun {
  from: number;
  end: number;
  /** Its last dot, -1 for none. */
  dot: number;
  /** The last underscore of its last two labels, -1 for none. */
  underscore: number;
}

/** The run of domain characters of `s` after `from`: the first character is not examined. */
function domainRun(s: string, from: number): DomainRun {
  let dot = -1;
  let previous = -1;
  let underscore = -1;
  let at = 1;
  for (; from + at < s.length - 1; at++) {
    // A backslash is skipped and the character after it is read, an underscore included.
    if (s[from + at] === "\\" && from + at < s.length - 2) at++;
    const char = s[from + at] as string;
    if (char === "_") underscore = from + at;
    else if (char === ".") {
      previous = dot;
      dot = from + at;
    } else if (!ALNUM.test(char) && char !== "-") break;
  }
  return { from, end: from + at, dot, underscore: underscore > previous ? underscore : -1 };
}

/** The first position at or after a given one that holds a character `ends` accepts, or `s.length`; found once for all the positions before it. */
function nextOf(s: string, ends: RegExp): (pos: number) => number {
  let from = 0;
  let at = -1;
  return (pos) => {
    if (pos < from || pos > at) {
      from = pos;
      ends.lastIndex = pos;
      at = ends.exec(s)?.index ?? s.length;
    }
    return at;
  };
}

/** The end of a link whose text runs from `from` to `end`, with the punctuation, unbalanced `)` and `&entity;` that closes a sentence cut off. */
function trim(s: string, from: number, end: number): number {
  // Counted once and kept up to date: only a `)` is cut off from the end that holds a parenthesis, so a count made again for each cut is quadratic.
  let open = 0;
  let close = 0;
  for (let at = from; at < end; at++) {
    if (s[at] === "(") open++;
    else if (s[at] === ")") close++;
  }
  while (end > from) {
    const last = s[end - 1] as string;
    if ("?!.,:*_~'\"".includes(last)) end--;
    else if (last === ";") {
      let name = end - 2;
      while (name > from && ALPHA.test(s[name] as string)) name--;
      end = name < end - 2 && s[name] === "&" ? name : end - 1;
    } else if (last === ")") {
      if (close <= open) break;
      close--;
      end--;
    } else break;
  }
  return end;
}

/**
 * A function that reads the autolink the character at a position of `s` (`:` or `w`) starts or completes, if there is
 * one. What a scan finds out about the text ahead is kept, so that many starts in one run of text cost one pass.
 */
export function autolinkReader(s: string): (pos: number) => Autolink | undefined {
  const blank = nextOf(s, NEXT_BLANK);
  const angle = nextOf(s, NEXT_ANGLE);
  let run: DomainRun = { from: 0, end: 0, dot: -1, underscore: -1 };
  /** Whether the text at `from` reads as a domain, as cmark-gfm counts it: a dot is needed unless `short`, and an underscore in the last two labels makes it none. */
  const isDomain = (from: number, short: boolean): boolean => {
    // cmark reads bytes: the second byte of a first character past ASCII is not a domain character, so the domain ends there.
    if ((s.codePointAt(from) ?? 0) > 0x7f) return short;
    if (from < run.from || from >= run.end) run = domainRun(s, from);
    return run.underscore <= from && (short || run.dot > from);
  };
  const ending = (from: number): number => trim(s, from, Math.min(blank(from), angle(from)));
  return (pos) => {
    const char = s[pos];
    if (char === ":") {
      if (pos === 0 || s[pos + 1] !== "/" || s[pos + 2] !== "/" || s.length - pos < 4)
        return undefined;
      let start = pos;
      while (start > 0 && ALPHA.test(s[start - 1] as string)) start--;
      // cmark reads `http`, `https` and `ftp` (any case) as safe schemes; `ahttp://` is plain text.
      if (!/^(?:https?|ftp)$/i.test(s.slice(start, pos))) return undefined;
      // Foundation reads no domain that begins with an ASCII punctuation mark (a hyphen included), a Unicode one or a space.
      const first = s.codePointAt(pos + 3) ?? 0;
      if (
        !(
          ALNUM.test(String.fromCodePoint(first)) ||
          (first >= 0x80 && !isPunctuation(first) && !isSpace(first))
        )
      )
        return undefined;
      if (!isDomain(pos + 3, true)) return undefined;
      const end = ending(pos);
      if (end <= pos + 3) return undefined;
      return { start, end, url: s.slice(start, end) };
    }
    if (char === "w") {
      const previous = s[pos - 1];
      if (pos > 0 && !"*_~(".includes(previous as string) && !BLANK.test(previous as string))
        return undefined;
      if (!s.startsWith("www.", pos) || !isDomain(pos, false)) return undefined;
      const end = ending(pos);
      if (end === pos) return undefined;
      return { start: pos, end, url: `http://${s.slice(pos, end)}` };
    }
    return undefined;
  };
}
