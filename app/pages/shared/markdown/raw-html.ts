/**
 * What a `<` starts in cmark's inline reading: an autolink (`<scheme:address>`, `<name@domain>`), a raw HTML tag, comment,
 * processing instruction, declaration or CDATA section (all drawn as the text they are), or nothing. The scans
 * run at most once over the text for a kind that has no end in it.
 */

import { trimEnds } from "../../../../src/text.ts";
import { SPACES } from "../text.ts";

/** Marks where a comment stood: no text the block parser hands on holds a NUL. */
const GONE = "\0";

/**
 * Block HTML without its comments, as a browser shows it: a comment ends where HTML ends it, one with no end stays as written, and a
 * line that held nothing else goes with it. Linear: the search stops at the first comment with no end.
 * `pointyReader` ends a comment mid-sentence by another rule, as GFM 0.29 does: a block's ends at the first `-->` (4.6), while an
 * inline one's text may neither start with `>` or `->` nor end with `-` (6.10).
 */
export function uncommented(html: string): string {
  let out = "";
  let from = 0;
  for (let open = html.indexOf("<!--"); open >= 0; open = html.indexOf("<!--", from)) {
    // `<!-->` and `<!--->` are whole comments.
    const text = open + 4;
    const short = html.startsWith(">", text) ? 1 : html.startsWith("->", text) ? 2 : 0;
    const close = short ? -1 : html.indexOf("-->", text);
    if (!short && close < 0) break;
    out += html.slice(from, open) + GONE;
    from = short ? text + short : close + 3;
  }
  return (out + html.slice(from))
    .split("\n")
    .flatMap((line) => {
      if (!line.includes(GONE)) return [line];
      const kept = line.replaceAll(GONE, "");
      if (trimEnds(kept, SPACES) === "") return [];
      // What followed a comment that opened the line starts it.
      return [line.startsWith(GONE) ? kept.replace(/^[ \t]+/, "") : kept];
    })
    .join("\n");
}

const SPACE = "[ \\t\\v\\f\\r\\n]";
const NAME = "[A-Za-z][A-Za-z0-9-]*";
const VALUE = `(?:[^ \\t\\v\\f\\r\\n"'=<>\`]+|'[^']*'|"[^"]*")`;
const ATTRIBUTE = `${SPACE}+[A-Za-z_:][A-Za-z0-9_.:-]*(?:${SPACE}*=${SPACE}*${VALUE})?`;
const TAGS = [
  new RegExp(`<${NAME}(?:${ATTRIBUTE})*${SPACE}*/?>`, "y"),
  new RegExp(`</${NAME}${SPACE}*>`, "y"),
];
// biome-ignore lint/suspicious/noControlCharactersInRegex: an address holds no control character and no space
const URI = /<([A-Za-z][A-Za-z0-9.+-]{1,31}:[^\x00-\x20<>]*)>/y;
const LABEL = "[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?";
const EMAIL = new RegExp(`<([A-Za-z0-9.!#$%&'*+/=?^_\`{|}~-]+@${LABEL}(?:\\.${LABEL})*)>`, "y");

export interface Pointy {
  /** The text drawn; for an autolink, the address as written between the brackets. */
  text: string;
  end: number;
  /** The address of an autolink; none for raw HTML. */
  url?: string;
}

/** A function that reads what `<` starts at a position of `s`. */
export function pointyReader(s: string): (pos: number) => Pointy | undefined {
  const n = s.length;
  // Where a construct that is read an element at a time ends, from an element boundary (`-1`: nowhere), kept for
  // every boundary on the way so that many starts in one text cost one pass.
  const chain = (memo: Map<number, number>, from: number, step: (at: number) => number): number => {
    const path: number[] = [];
    let at = from;
    let end = -1;
    while (at < n) {
      const known = memo.get(at);
      if (known !== undefined) {
        end = known;
        break;
      }
      path.push(at);
      const next = step(at);
      if (next < 0) break;
      // A step that closes returns the end as its negative minus one.
      if (next > n) {
        end = next - n - 1;
        break;
      }
      at = next;
    }
    for (const done of path) memo.set(done, end);
    return end;
  };
  const closes = (end: number) => n + 1 + end;
  // `<?` `([^?>] | ?[^>] | >)*` `?>`: a `?` takes the character after it, unless that is `>`.
  const instruction = new Map<number, number>();
  const pi = (at: number): number => {
    if (s[at] !== "?") return at + 1;
    if (s[at + 1] === ">") return closes(at + 2);
    return at + 1 < n ? at + 2 : -1;
  };
  // `<![CDATA[` `([^\]] | \][^\]] | \]\][^>])*` `]]>`, in any case.
  const data = new Map<number, number>();
  const cdata = (at: number): number => {
    if (s[at] !== "]") return at + 1;
    if (s[at + 1] === "]") {
      if (s[at + 2] === ">") return closes(at + 3);
      return at + 2 < n ? at + 3 : -1;
    }
    return at + 1 < n ? at + 2 : -1;
  };
  // A comment's text may hold `--` but neither starts with `>` or `->` nor ends with `-`: the ends are the `-->` that follow a character other than `-`.
  let ends: number[] | undefined;
  const commentEnd = (from: number): number => {
    if (s.startsWith("-->", from)) return from + 3;
    if (s.startsWith(">", from) || s.startsWith("->", from)) return -1;
    if (!ends) {
      ends = [];
      for (let at = s.indexOf("-->"); at >= 0; at = s.indexOf("-->", at + 1))
        if (s[at - 1] !== "-") ends.push(at);
    }
    let low = 0;
    let high = ends.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if ((ends[mid] as number) < from) low = mid + 1;
      else high = mid;
    }
    const found = ends[low];
    return found === undefined ? -1 : found + 3;
  };
  const gt = new Map<string, number>();
  // The first `>` at or after `from`; the last one is found once, so a text with none costs one scan.
  const greater = (from: number): number => {
    const last = gt.get(">") ?? s.lastIndexOf(">");
    gt.set(">", last);
    return last < from ? -1 : s.indexOf(">", from);
  };
  // Where the first `<!--` that has no end stands: a position answers by where it is, never by which positions were asked before.
  let unended = Number.POSITIVE_INFINITY;
  return (pos) => {
    URI.lastIndex = pos;
    const uri = URI.exec(s);
    if (uri) return { text: uri[1] as string, end: pos + uri[0].length, url: uri[1] };
    EMAIL.lastIndex = pos;
    const email = EMAIL.exec(s);
    if (email)
      return { text: email[1] as string, end: pos + email[0].length, url: `mailto:${email[1]}` };
    for (const tag of TAGS) {
      tag.lastIndex = pos;
      const found = tag.exec(s);
      if (found) return { text: found[0], end: pos + found[0].length };
    }
    let end = -1;
    if (s.startsWith("<!--", pos)) {
      end = commentEnd(pos + 4);
      // Probed on macOS 27.2.1: once a `<!--` has found no end, no later CDATA section or declaration is raw HTML (a processing instruction still is).
      if (end < 0) unended = Math.min(unended, pos);
    } else if (s.startsWith("<?", pos)) end = chain(instruction, pos + 2, pi);
    else if (pos > unended) return undefined;
    else if (/^<!\[CDATA\[/i.test(s.slice(pos, pos + 9))) end = chain(data, pos + 9, cdata);
    else {
      // A declaration: `<!`, capital letters, a space, then up to the next `>`.
      const head = /<![A-Z]+[ \t\v\f\r\n]+/y;
      head.lastIndex = pos;
      const found = head.exec(s);
      const close = found ? greater(pos + found[0].length) : -1;
      end = close < 0 ? -1 : close + 1;
    }
    return end < 0 ? undefined : { text: s.slice(pos, end), end };
  };
}
