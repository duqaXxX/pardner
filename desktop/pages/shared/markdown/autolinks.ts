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

export interface Autolink {
  /** Where the link text starts in the source; before the position that was read when the letters of the scheme come first. */
  start: number;
  end: number;
  url: string;
}

/** How much of the start of `s` (from `from`) reads as a domain, as cmark-gfm counts it: the first character is not examined, a dot or a hyphen is one, and an underscore in the last two labels makes it none. */
function domain(s: string, from: number, short: boolean): number {
  let dots = 0;
  let before = 0;
  let after = 0;
  let at = 1;
  // cmark reads bytes: the second byte of a first character past ASCII is not a domain character, so the domain ends there.
  if ((s.codePointAt(from) ?? 0) > 0x7f) return short ? 1 : 0;
  for (; from + at < s.length - 1; at++) {
    // A backslash is skipped and the character after it is read, an underscore included.
    if (s[from + at] === "\\" && from + at < s.length - 2) at++;
    const char = s[from + at] as string;
    if (char === "_") after++;
    else if (char === ".") {
      before = after;
      after = 0;
      dots++;
    } else if (!ALNUM.test(char) && char !== "-") break;
  }
  if (before > 0 || after > 0) return 0;
  return short || dots > 0 ? at : 0;
}

/** The end of a link whose text runs from `from` to `end`, with the punctuation, unbalanced `)` and `&entity;` that closes a sentence cut off. */
function trim(s: string, from: number, end: number): number {
  const cut = s.indexOf("<", from);
  if (cut >= 0 && cut < end) end = cut;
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

/** The autolink that the character at `pos` (`:` or `w`) starts or completes, if there is one. */
export function autolinkAt(s: string, pos: number): Autolink | undefined {
  const char = s[pos];
  const stretch = (from: number): number => {
    let end = from;
    while (end < s.length && !BLANK.test(s[end] as string)) end++;
    return end;
  };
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
    if (domain(s, pos + 3, true) === 0) return undefined;
    const end = trim(s, pos, stretch(pos));
    if (end <= pos + 3) return undefined;
    return { start, end, url: s.slice(start, end) };
  }
  if (char === "w") {
    const previous = s[pos - 1];
    if (pos > 0 && !"*_~(".includes(previous as string) && !BLANK.test(previous as string))
      return undefined;
    if (!s.startsWith("www.", pos) || domain(s, pos, false) === 0) return undefined;
    const end = trim(s, pos, stretch(pos));
    if (end === pos) return undefined;
    return { start: pos, end, url: `http://${s.slice(pos, end)}` };
  }
  return undefined;
}
