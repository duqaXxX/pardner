/**
 * The inline reading over Foundation's `AttributedString(markdown:)`,
 * which is swift-cmark's cmark-gfm (CommonMark 0.29 with GFM's strikethrough and autolinks). A block's raw text
 * is read the way cmark reads it, as a flat list of tokens with the nodes (emphasis, strong, strike, link,
 * image) as ranges over them, so that no depth of nesting costs a stack; the ranges are then walked the way
 * Foundation's reader sets attributes (an attribute is switched off when its node ends, whatever outer node
 * of the same kind is still open: `*a *b* c*` leaves ` c` plain), and the runs that come out are drawn as the
 * pages draw them. Checked against Foundation over `fixtures/inline-structure.json`.
 */

import { shown, shownInProse } from "../../../../src/notification/marks.ts";
import { trimEnds } from "../../../../src/text.ts";
import { LINE_END } from "../text.ts";
import { autolinkReader } from "./autolinks.ts";
import { labelWeight, normalizeLabel } from "./block-parser.ts";
import { isPunctuation, isSpace } from "./char-classes.ts";
import { entityText } from "./entities.ts";
import { foundationUrl } from "./foundation-url.ts";
import { isKept } from "./links.ts";
import { pointyReader } from "./raw-html.ts";
import { spanText } from "./spans.ts";
import type { Inline } from "./tree.ts";

type Kind = "text" | "code" | "soft" | "hard" | "html";
interface Leaf {
  kind: Kind;
  text: string;
}
interface Node {
  type: "em" | "strong" | "strike" | "link" | "image";
  /** A link's or image's address as Foundation spells it, `null` when it reads none. */
  url: string | null;
  /** An inline link's or image's title, as read; only an image uses it: Foundation keeps two images of one address apart when their titles differ. */
  title?: string;
}
interface Delim {
  char: string;
  /** The length of the run as written, which the rule of 3 reads; `left` is what is not used yet. */
  length: number;
  left: number;
  open: boolean;
  close: boolean;
  token: number;
  /** The order the runs were found in: a lower bound on openers is a position, which outlives the delimiters between. */
  id: number;
  prev: Delim | null;
  next: Delim | null;
}
interface Bracket {
  token: number;
  image: boolean;
  /** Whether a bracket was opened after this one. */
  after: boolean;
  position: number;
  delim: Delim | null;
  prev: Bracket | null;
}

const SPECIAL = /[\r\n\\`&_*[\]<!~:w]/g;
const ESCAPABLE = /[!-/:-@[-`{-~]/;
const ENTITY = /&(?:#([0-9]{1,8})|#[xX]([0-9a-fA-F]{1,8})|([A-Za-z][A-Za-z0-9]{1,30}));/y;
const BLANK = " \t\v\f\r\n";
const NEWLINE = new RegExp(`^(?:${LINE_END.source})$`);

const BLANKS = { test: (character: string): boolean => BLANK.includes(character) };

/** `text` without the ASCII blanks at its start and end. */
const strip = (text: string): string => trimEnds(text, BLANKS);

/** `s[from..to)` without its trailing spaces and tabs; by hand, a regex backtracks quadratically on a long run. */
function withoutTrailingBlanks(s: string, from: number, to: number): string {
  let end = to;
  while (end > from && (s[end - 1] === " " || s[end - 1] === "\t")) end--;
  return s.slice(from, end);
}

/** The text of a character reference, `undefined` for a name that is none; zero, a surrogate and what is past U+10FFFF are U+FFFD. */
function entityOf(dec?: string, hex?: string, name?: string): string | undefined {
  if (name !== undefined) return entityText(name);
  const cp = dec === undefined ? Number.parseInt(hex ?? "", 16) : Number(dec);
  return cp === 0 || cp >= 0x110000 || (cp >= 0xd800 && cp < 0xe000)
    ? "�"
    : String.fromCodePoint(cp);
}

/** `text` with its character references read. */
function references(text: string): string {
  return text.replace(
    new RegExp(ENTITY.source, "g"),
    (all, dec?: string, hex?: string, name?: string) => entityOf(dec, hex, name) ?? all,
  );
}

// Each definition's address as Foundation spells it, spelled once for all the references to it: the address may be
// as long as the text, and so may the number of its references.
const spellings = new WeakMap<ReadonlyMap<string, string>, Map<string, string | null>>();

function spelledOnce(definitions: ReadonlyMap<string, string>, url: string): string | null {
  let known = spellings.get(definitions);
  if (!known) {
    known = new Map();
    spellings.set(definitions, known);
  }
  let spelled = known.get(url);
  if (spelled === undefined) {
    spelled = foundationUrl(url);
    known.set(url, spelled);
  }
  return spelled;
}

interface Read {
  tokens: Leaf[];
  enters: Map<number, Node[]>;
  exits: Map<number, Node[]>;
  /** The order the nodes were found in, inner before outer. */
  order: Map<Node, number>;
  /** Where a file's comment was left out: before the token of each index. */
  gaps: ReadonlySet<number>;
}

/**
 * cmark's inline pass over `s`: the tokens, and for each token index the nodes that start before it (inner first) and end at it (inner first).
 * In a `file` a comment is no token.
 */
function read(s: string, definitions: ReadonlyMap<string, string>, file = false): Read {
  const n = s.length;
  const tokens: Leaf[] = [];
  const enters = new Map<number, Node[]>();
  const exits = new Map<number, Node[]>();
  const order = new Map<Node, number>();
  let pos = 0;
  let lastDelim: Delim | null = null;
  let delims = 0;
  // Every run of delimiters: what is left of one after the pairs are made is its text, written once at the end (not at each pair).
  const all: Delim[] = [];
  let lastBracket: Bracket | null = null;
  let brackets = 0;
  // A link holds no link: a `[` opened before this token, where the last link opened, opens nothing.
  let linked = -1;

  // Where a `file`'s comment was left out: before the token of each index.
  const gaps = new Set<number>();
  const push = (kind: Kind, text: string): number => tokens.push({ kind, text }) - 1;
  const put = (map: Map<number, Node[]>, key: number, node: Node) => {
    const list = map.get(key);
    if (list) list.push(node);
    else map.set(key, [node]);
  };
  // `node` covers the tokens after `from` and before `to`; an outer node is found after the inner ones.
  const wrap = (node: Node, from: number, to: number) => {
    order.set(node, order.size);
    put(enters, from + 1, node);
    put(exits, to, node);
  };
  // The character on a side of a run, which Foundation reads through a run of tildes: `a~_a_` is no emphasis, ` ~_a_` is.
  const before = (): number => {
    let at = pos;
    while (at > 0 && s[at - 1] === "~") at--;
    if (at === 0) return 10;
    const low = s.charCodeAt(at - 1);
    const high = at >= 2 ? s.charCodeAt(at - 2) : 0;
    const pair = low >= 0xdc00 && low < 0xe000 && high >= 0xd800 && high < 0xdc00;
    return pair ? (s.codePointAt(at - 2) ?? 10) : low;
  };
  const after = (): number => {
    let at = pos;
    while (s[at] === "~") at++;
    return at >= n ? 10 : (s.codePointAt(at) ?? 10);
  };

  // The closing run of a code span, found as cmark 0.29 finds it (`scan_to_closing_backticks`, `inlines.c`) and not
  // as the spec says: a scan that reaches the end of the text sets a flag, and from then on a run of `length` ticks
  // has no closer when the last run of that length that any scan passed starts before it. A scan that ends at its
  // closer overwrites that position with the closer's, which is earlier than the last one: probed on macOS 27.2.1,
  // "``a `b` c `d`" is a span `b` and then the text "c `d`". Each character is scanned by one successful scan, or
  // by the one scan that reaches the end, so the cost is linear.
  const MOST_TICKS = 1_000;
  const lastRun = new Int32Array(MOST_TICKS + 1);
  let scanned = false;
  const closer = (length: number, from: number): number | undefined => {
    if (length > MOST_TICKS || (scanned && (lastRun[length] ?? 0) <= from)) return undefined;
    for (let at = s.indexOf("`", from); at >= 0; ) {
      let end = at;
      while (s[end] === "`") end++;
      if (end - at <= MOST_TICKS) lastRun[end - at] = at;
      if (end - at === length) return at;
      at = s.indexOf("`", end);
    }
    scanned = true;
    return undefined;
  };

  function remove(delim: Delim) {
    if (delim.next) delim.next.prev = delim.prev;
    else lastDelim = delim.prev;
    if (delim.prev) delim.prev.next = delim.next;
  }

  // A run of tildes is read in chunks, each with the same neighbours (the characters beyond the whole run).
  let tilde = { end: -1, before: 0, after: 0 };
  function delimiters(char: string, max: number) {
    const start = pos;
    const continued = char === "~" && start < tilde.end;
    const preceding = continued ? tilde.before : before();
    while (s[pos] === char && pos - start < max) pos++;
    const following = continued ? tilde.after : after();
    if (char === "~" && !continued) {
      let end = pos;
      while (s[end] === "~") end++;
      tilde = { end, before: preceding, after: following };
    }
    const left =
      !isSpace(following) &&
      (!isPunctuation(following) || isSpace(preceding) || isPunctuation(preceding));
    const right =
      !isSpace(preceding) &&
      (!isPunctuation(preceding) || isSpace(following) || isPunctuation(following));
    const length = pos - start;
    const token = push("text", char.repeat(length));
    const open = char === "_" ? left && (!right || isPunctuation(preceding)) : left;
    const close = char === "_" ? right && (!left || isPunctuation(following)) : right;
    // GFM keeps a run of one or two tildes only.
    if ((open || close) && (char !== "~" || length <= 2)) {
      const delim = {
        char,
        length,
        left: length,
        open,
        close,
        token,
        id: delims++,
        prev: lastDelim,
        next: null,
      };
      if (lastDelim) lastDelim.next = delim;
      lastDelim = delim;
      all.push(delim);
    }
  }

  function emphasis(opener: Delim, closing: Delim): Delim | null {
    // Strong when both runs have two left, as cmark-gfm 0.29 counts, so `***a***` is strong inside emphasis.
    const used = closing.left >= 2 && opener.left >= 2 ? 2 : 1;
    opener.left -= used;
    closing.left -= used;
    while (closing.prev !== opener) remove(closing.prev as Delim);
    wrap({ type: used === 1 ? "em" : "strong", url: null }, opener.token, closing.token);
    if (opener.left === 0) remove(opener);
    let next: Delim | null = closing;
    if (closing.left === 0) {
      next = closing.next;
      remove(closing);
    }
    return next;
  }

  function strike(opener: Delim, closing: Delim): Delim | null {
    const next = closing.next;
    if (opener.length === closing.length) {
      opener.left = 0;
      closing.left = 0;
      wrap({ type: "strike", url: null }, opener.token, closing.token);
    }
    // Runs of different lengths stay text; either way the delimiters from the closer back to the opener are dropped.
    for (let each: Delim | null = closing; each && each !== opener; ) {
      const previous: Delim | null = each.prev;
      remove(each);
      each = previous;
    }
    remove(opener);
    return next;
  }

  /** Matches the closers above `bottom` with the openers before them; the delimiters left are text. */
  function processEmphasis(bottom: Delim | null) {
    // No delimiter after `bottom`: the walk below would go through all those before it, once per link.
    if (lastDelim === bottom) return;
    // A closer that found no opener sets, for the closers of its kind, the position below which none is looked for.
    const floors = new Map<string, number>();
    let at = lastDelim;
    while (at && at.prev !== bottom) at = at.prev;
    while (at) {
      if (!at.close) {
        at = at.next;
        continue;
      }
      const key = `${at.char}${at.length % 3}`;
      const floor = floors.get(key) ?? (bottom ? bottom.id + 1 : 0);
      let opener = at.prev;
      let found = false;
      for (; opener && opener.id >= floor; opener = opener.prev) {
        // A run that can both open and close must not make a pair whose lengths add up to a multiple of 3.
        const odd =
          (at.open || opener.close) && at.length % 3 !== 0 && (opener.length + at.length) % 3 === 0;
        if (opener.open && opener.char === at.char && !odd) {
          found = true;
          break;
        }
      }
      const old: Delim = at;
      if (found)
        at = old.char === "~" ? strike(opener as Delim, old) : emphasis(opener as Delim, old);
      else {
        at = old.next;
        floors.set(key, old.id);
        // A closer that cannot open is dropped.
        if (!old.open) remove(old);
      }
    }
    while (lastDelim !== bottom) remove(lastDelim as Delim);
  }

  const spaces = (at: number): number => {
    while (at < n && BLANK.includes(s[at] as string)) at++;
    return at;
  };

  /** The length of the link title at `at`, 0 when there is none. */
  function title(at: number): number {
    const open = s[at];
    const close = open === "(" ? ")" : open;
    if (open !== '"' && open !== "'" && open !== "(") return 0;
    let fallback = 0;
    for (let i = at + 1; i < n; i++) {
      const char = s[i];
      if (char === "\\" && i + 1 < n && ESCAPABLE.test(s[i + 1] as string)) {
        // A backslash may also be the last character of the title: the longest reading wins.
        if (s[i + 1] === close) fallback = i + 2 - at;
        i++;
      } else if (char === close) return i + 1 - at;
      else if (open === "(" && char === "(") break;
    }
    return fallback;
  }

  /** The address of an inline link whose `(` is at `at`, and where it ends, or `undefined`. */
  function inlineLink(at: number): { url: string; title: string; end: number } | undefined {
    const from = spaces(at + 1);
    let end = from;
    let raw: string;
    if (s[from] === "<") {
      for (end++; end < n && s[end] !== ">"; end += s[end] === "\\" ? 2 : 1) {
        if (s[end] === "\n" || s[end] === "<") return undefined;
      }
      if (end >= n - 1) return undefined;
      raw = s.slice(from + 1, end);
      end++;
    } else {
      let depth = 0;
      while (end < n) {
        const char = s[end] as string;
        if (char === "\\" && end + 1 < n && ESCAPABLE.test(s[end + 1] as string)) end += 2;
        else if (char === "(" || char === ")") {
          if (char === ")" && depth === 0) break;
          depth += char === "(" ? 1 : -1;
          if (depth > 32) return undefined;
          end++;
        } else if (BLANK.includes(char)) {
          if (end === from) return undefined;
          break;
        } else end++;
      }
      if (end >= n) return undefined;
      raw = s.slice(from, end);
    }
    let after = spaces(end);
    const opener = after;
    if (after > end) after += title(after);
    const quoted = after > opener ? s.slice(opener + 1, after - 1) : "";
    after = spaces(after);
    if (s[after] !== ")") return undefined;
    const unescaped = (text: string) => references(text).replace(/\\([!-/:-@[-`{-~])/g, "$1");
    return { url: unescaped(strip(raw)), title: unescaped(quoted), end: after + 1 };
  }

  /** The label of a `[label]` at `at`, and where it ends, or `undefined`. */
  function label(at: number): { text: string; end: number } | undefined {
    if (s[at] !== "[") return undefined;
    let length = 0;
    let end = at + 1;
    while (end < n && s[end] !== "[" && s[end] !== "]") {
      const escaped = s[end] === "\\" && end + 1 < n && ESCAPABLE.test(s[end + 1] as string);
      length += escaped ? 2 : labelWeight(s.charCodeAt(end));
      end += escaped ? 2 : 1;
      if (length > 1000) return undefined;
    }
    return s[end] === "]" ? { text: strip(s.slice(at + 1, end)), end: end + 1 } : undefined;
  }

  function closeBracket() {
    pos++;
    const initial = pos;
    const opener = lastBracket;
    if (!opener) return void push("text", "]");
    let url: string | undefined;
    let title: string | undefined;
    let defined = false;
    if (opener.image || opener.token > linked) {
      const link = s[pos] === "(" ? inlineLink(pos) : undefined;
      if (link) {
        url = link.url;
        title = link.title;
        pos = link.end;
      } else {
        // A reference link: `[text][label]`, `[text][]` or `[text]`, the last two only when no bracket opened inside the text.
        const found = label(pos);
        let text = found?.text;
        if ((text === undefined || text === "") && !opener.after) {
          text = s.slice(opener.position, initial - 1);
        }
        if (text !== undefined && text !== "") {
          let size = 0;
          for (let at = 0; at < text.length && size <= 1000; at++)
            size += labelWeight(text.charCodeAt(at));
          if (size <= 1000) url = definitions.get(normalizeLabel(text));
          defined = url !== undefined;
        }
        pos = found?.end ?? initial;
      }
    }
    if (url === undefined) {
      lastBracket = opener.prev;
      brackets--;
      pos = initial;
      return void push("text", "]");
    }
    (tokens[opener.token] as Leaf).text = "";
    processEmphasis(opener.delim);
    wrap(
      {
        type: opener.image ? "image" : "link",
        url: defined ? spelledOnce(definitions, url) : foundationUrl(url),
        title,
      },
      opener.token,
      tokens.length,
    );
    lastBracket = opener.prev;
    brackets--;
    if (!opener.image) linked = opener.token;
  }

  function backslash() {
    pos++;
    const next = s[pos];
    if (next !== undefined && ESCAPABLE.test(next)) {
      push("text", next);
      pos++;
    } else if (next === "\n" || next === "\r") {
      pos += next === "\r" && s[pos + 1] === "\n" ? 2 : 1;
      push("hard", "\n");
    } else push("text", "\\");
  }

  function newline() {
    const at = pos;
    if (s[pos] === "\r") pos++;
    if (s[pos] === "\n") pos++;
    while (s[pos] === " " || s[pos] === "\t") pos++;
    // Foundation's soft break is a space (the view draws a line break for it), which can join the Character after it.
    if (at > 1 && s[at - 1] === " " && s[at - 2] === " ") push("hard", "\n");
    else push("soft", " ");
  }

  function entity() {
    ENTITY.lastIndex = pos;
    const found = ENTITY.exec(s);
    const text = found ? entityOf(found[1], found[2], found[3]) : undefined;
    push("text", text ?? "&");
    pos += text === undefined ? 1 : (found?.[0].length ?? 1);
  }

  function backticks() {
    let end = pos;
    while (s[end] === "`") end++;
    const close = closer(end - pos, end);
    if (close === undefined) push("text", s.slice(pos, end));
    else {
      push("code", spanText(s.slice(end, close)));
      end = close + (end - pos);
    }
    pos = end;
  }

  const autolinkAt = autolinkReader(s);
  const pointed = pointyReader(s);
  function pointy() {
    const found = pointed(pos);
    if (!found) {
      push("text", "<");
      pos++;
    } else if (found.url === undefined) {
      pos = found.end;
      if (!file || !found.text.startsWith("<!--")) push("html", found.text);
      else gaps.add(tokens.length);
    } else {
      const from = tokens.length - 1;
      // An autolink's text and address have their character references read, nothing else.
      push("text", references(found.text));
      wrap({ type: "link", url: foundationUrl(references(found.url)) }, from, tokens.length);
      pos = found.end;
    }
  }

  while (pos < n) {
    const char = s[pos] as string;
    switch (char) {
      case "\r":
      case "\n":
        newline();
        break;
      case "\\":
        backslash();
        break;
      case "`":
        backticks();
        break;
      case "&":
        entity();
        break;
      case "<":
        pointy();
        break;
      case "*":
      case "_":
        delimiters(char, Number.POSITIVE_INFINITY);
        break;
      case "~":
        delimiters(char, 100);
        break;
      case "[":
      case "!":
        if (char === "!" && s[pos + 1] !== "[") {
          push("text", "!");
          pos++;
          break;
        }
        pos += char === "!" ? 2 : 1;
        if (lastBracket) lastBracket.after = true;
        lastBracket = {
          token: push("text", char === "!" ? "![" : "["),
          image: char === "!",
          after: false,
          position: pos,
          delim: lastDelim,
          prev: lastBracket,
        };
        brackets++;
        break;
      case "]":
        closeBracket();
        break;
      default: {
        // An autolink is looked for where its text can begin, outside brackets.
        const link = brackets === 0 && (char === ":" || char === "w") ? autolinkAt(pos) : undefined;
        if (link) {
          // The letters before `://` were read as text already.
          for (let drop = pos - link.start, at = tokens.length - 1; drop > 0 && at >= 0; at--) {
            const token = tokens[at] as Leaf;
            const cut = Math.min(drop, token.text.length);
            token.text = token.text.slice(0, token.text.length - cut);
            drop -= cut;
          }
          const from = tokens.length - 1;
          push("text", s.slice(link.start, link.end));
          wrap({ type: "link", url: foundationUrl(link.url) }, from, tokens.length);
          pos = link.end;
          break;
        }
        SPECIAL.lastIndex = pos + 1;
        const end = SPECIAL.test(s) ? SPECIAL.lastIndex - 1 : n;
        // A text before a line ending loses its trailing spaces and tabs, not a vertical tab or a form feed (Foundation keeps those).
        push("text", s[end] === "\n" ? withoutTrailingBlanks(s, pos, end) : s.slice(pos, end));
        pos = end;
      }
    }
  }
  processEmphasis(null);
  for (const delim of all) (tokens[delim.token] as Leaf).text = delim.char.repeat(delim.left);
  return { tokens, enters, exits, order, gaps };
}

interface Run {
  kind: Kind;
  text: string;
  em: boolean;
  strong: boolean;
  strike: boolean;
  link: string | null;
  image: string | null;
  /** The title of the image the run is in (`""` for none or an empty one). */
  title: string;
}

/**
 * The runs Foundation's reader makes of `read`: attributes set when a node starts and cleared when it ends, an image's text flat. In a `file`
 * a link and an image keep their line breaks.
 */
function runsOf({ tokens, enters, exits, order, gaps }: Read, file = false): Run[] {
  const runs: Run[] = [];
  const state = {
    em: false,
    strong: false,
    strike: false,
    link: null as string | null,
    image: null as string | null,
    title: "",
  };
  let alt: Node | null = null;
  let empty = true;
  // Foundation drops the emphasis, strong, strikethrough and code of a link's text (probed: `[*a*](u)` is plain `a`
  // whatever `u` is), and what stands inside it neither starts nor ends a style of the text around the link.
  // An outer link keeps its address over the links inside it (`[a <http://x.com> b](http://y.com)` is one link).
  let inLink = 0;
  // A file's blanks are drawn as they are: where a comment was left out, and at a soft break, the blank that follows a drawn
  // one goes. It is judged on what is drawn, where an emptied marker is nothing and an image ends in its address, if it draws
  // one. A code span's own blank is part of its code.
  let blank = true;
  let trimming = false;
  /** Whether something of `text` is drawn. */
  const emit = (kind: Kind, text: string): boolean => {
    if (trimming && kind !== "code") text = text.replace(/^[ \t]+/, "");
    if (text === "") return false;
    trimming = false;
    blank = kind !== "code" && " \t\n".includes(text.slice(-1));
    if (inLink > 0 && kind === "code") kind = "text";
    const last = runs[runs.length - 1];
    const same =
      last?.kind === kind &&
      last.em === state.em &&
      last.strong === state.strong &&
      last.strike === state.strike &&
      last.link === state.link &&
      last.image === state.image &&
      last.title === state.title;
    if (last && same) last.text += text;
    else runs.push({ kind, text, ...state });
    return true;
  };
  const apply = (node: Node, on: boolean) => {
    if (node.type === "link") {
      inLink += on ? 1 : -1;
      if (on ? inLink === 1 : inLink === 0) state.link = on ? node.url : null;
    } else if (inLink > 0 && node.type !== "image") return;
    else if (node.type === "em") state.em = on;
    else if (node.type === "strong") state.strong = on;
    else if (node.type === "strike") state.strike = on;
    else if (on) {
      alt = node;
      empty = true;
      // An image inside a link keeps its text and loses its address.
      state.image = state.link === null ? node.url : null;
      state.title = node.title ?? "";
    } else {
      // An empty alt text is the object replacement character; Foundation has none inside a link.
      if (empty && inLink === 0) emit("text", "\ufffc");
      // What draws the image puts its address after it.
      if (state.image !== null) blank = trimming = false;
      alt = null;
      state.image = null;
      state.title = "";
    }
  };
  for (let at = 0; at <= tokens.length; at++) {
    // At a boundary: the nodes that ended before the ones that start (`<a><a>` is two links, then one run), then a
    // node with no token (an empty image) in full, then the nodes that start, outer first (they are listed inner
    // first), then what ends here after them. A node found after another that starts here is the outer one.
    const entering = enters.get(at) ?? [];
    const leaving = exits.get(at) ?? [];
    const ending = new Set(leaving);
    const bare = entering.filter((node) => ending.has(node));
    const bareSet = new Set(bare);
    const starting = entering.filter((node) => !ending.has(node));
    let first = Number.POSITIVE_INFINITY;
    for (const node of entering) first = Math.min(first, order.get(node) as number);
    const before = new Set(
      leaving.filter((node) => !bareSet.has(node) && (order.get(node) as number) < first),
    );
    for (const node of before) if (!alt || node === alt) apply(node, false);
    for (const node of bare) {
      if (!alt) {
        apply(node, true);
        apply(node, false);
      }
    }
    for (let each = starting.length - 1; each >= 0; each--) {
      if (!alt) apply(starting[each] as Node, true);
    }
    for (const node of leaving) {
      if (!before.has(node) && !bareSet.has(node) && (!alt || node === alt)) apply(node, false);
    }
    const token = tokens[at];
    if (!token) continue;
    if (file && blank && (gaps.has(at) || token.kind === "soft")) trimming = true;
    if (!alt) {
      // In a message a link's text has its line breaks dropped, as an image's alt text does.
      if (file || inLink === 0 || (token.kind !== "soft" && token.kind !== "hard"))
        emit(token.kind, token.text);
    } else if ((file || (token.kind !== "soft" && token.kind !== "hard")) && token.text !== "") {
      // An alt text whose blanks are all left out is an empty one.
      if (emit("text", token.kind === "hard" ? " " : token.text)) empty = false;
    }
  }
  return runs;
}

const CHARACTERS = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * `items` with each Character on one side of a boundary: an AttributedString's runs begin and end on Characters, and
 * one that straddles a boundary takes the attributes of the later run (probed: `*e*` then U+0301 is a plain `é`).
 * `keep` is for an item that stays when it is left empty; `same` tells whether two neighbours are one run.
 */
function aligned<T extends { text: string }>(
  items: T[],
  same: (a: T, b: T) => boolean,
  keep: (item: T) => boolean = () => false,
): T[] {
  if (items.length < 2) return items;
  const ends: number[] = [];
  let sum = 0;
  for (const item of items) {
    sum += item.text.length;
    ends.push(sum);
  }
  const owned = items.map((item) => ({ ...item, text: "" }));
  let owner = 0;
  for (const { segment, index } of CHARACTERS.segment(items.map((item) => item.text).join(""))) {
    while ((ends[owner] as number) <= index + segment.length - 1) owner++;
    (owned[owner] as T).text += segment;
  }
  const out: T[] = [];
  for (const item of owned) {
    const last = out[out.length - 1];
    if (item.text === "" && !keep(item)) continue;
    if (last && same(last, item)) last.text += item.text;
    else out.push(item);
  }
  return out;
}

const sameRun = (a: Run, b: Run): boolean =>
  a.kind === b.kind &&
  a.em === b.em &&
  a.strong === b.strong &&
  a.strike === b.strike &&
  a.link === b.link &&
  a.image === b.image &&
  a.title === b.title;
const sameInline = (a: Inline, b: Inline): boolean =>
  a.emphasis === b.emphasis &&
  a.strong === b.strong &&
  a.strike === b.strike &&
  a.code === b.code &&
  a.link === b.link;

/**
 * The words `text`, one block's raw inline source, reads: no style, the address of a link or an image dropped, a break as a line break, and
 * nothing marked, for a caller that cuts them before it marks them.
 */
export function inlineWords(text: string, definitions: ReadonlyMap<string, string>): string {
  return runsOf(read(text, definitions))
    .map((run) => {
      if (run.kind === "soft") return "\n";
      // Foundation gives an image with no alt text the object replacement character as its text.
      return run.image !== null && run.text === "\ufffc" ? "" : run.text;
    })
    .join("");
}

// Where each address of a `links` list stands, -1 for one its `keep` refused: a text of thousands of links neither
// searches its list nor judges one long address once per run. The calls that share a list share their `keep`.
const places = new WeakMap<readonly string[], Map<string, number>>();

/** The index of `address` in `links`, adding it when `keep` accepts it; -1 when it does not. */
function placeOf(links: string[], address: string, keep: (address: string) => boolean): number {
  let known = places.get(links);
  if (!known) {
    known = new Map(links.map((each, at) => [each, at]));
    places.set(links, known);
  }
  let index = known.get(address);
  if (index === undefined) {
    index = keep(address) ? links.push(address) - 1 : -1;
    known.set(address, index);
  }
  return index;
}

/**
 * `text`, one block's raw inline source, as the view draws it: emphasis, strong and strikethrough kept, a code span
 * as `ground` (`muted` in a list item or a table cell, which is `data`), a soft break as a line break, an image as its
 * text and ` (address)` (without it when `addresses` is false), a link by `keep` (`isKept`, the message's rule, unless a reader gives its own); the addresses of the links it keeps are added to `links` and a link is an
 * index into it. A paragraph loses its last Character when that is a line end (`Reader.trimmed`). `drawing.addresses` counts
 * down the characters of image addresses still to draw; below zero none is drawn, and the caller refuses the text.
 * `drawing.file` reads a Markdown file as GitHub shows it: a soft break is a blank and a comment is left out.
 * `code` writes a code span's text: the view marks what is hidden in it, a reader that writes Markdown back keeps it.
 */
export function inlines(
  text: string,
  definitions: ReadonlyMap<string, string>,
  links: string[],
  data: boolean,
  paragraph = false,
  addresses = true,
  keep: (address: string) => boolean = isKept,
  drawing?: { addresses: number; file?: boolean },
  code: (text: string) => string = shown,
): Inline[] {
  const out: Inline[] = [];
  const add = (piece: Inline) => {
    const last = out[out.length - 1];
    const same =
      last?.emphasis === piece.emphasis &&
      last?.strong === piece.strong &&
      last?.strike === piece.strike &&
      last?.code === piece.code &&
      last?.link === piece.link;
    if (last && same) last.text += piece.text;
    else out.push(piece);
  };
  let image: string | null = null;
  const closeImage = () => {
    if (image !== null && addresses) {
      if (drawing) drawing.addresses -= image.length;
      if (!drawing || drawing.addresses >= 0) add({ text: ` (${image})` });
    }
    image = null;
  };
  const file = drawing?.file;
  for (const run of aligned(
    runsOf(read(text, definitions, file), file),
    sameRun,
    (run) => run.kind === "soft",
  )) {
    if (run.image !== image) {
      closeImage();
      image = run.image;
    }
    // Foundation gives an image with no alt text the object replacement character as its text.
    let text = image !== null && run.text === "\ufffc" ? "" : run.text;
    // A message's soft break is drawn as a line break whatever is left of its text; a file's is the blank it reads as.
    if (run.kind === "soft" && !file) text = "\n";
    const piece: Inline =
      run.kind === "code"
        ? { text: code(text), code: data ? "muted" : "ground" }
        : { text: shownInProse(text) };
    if (run.kind !== "code") {
      if (run.em) piece.emphasis = true;
      if (run.strong) piece.strong = true;
      if (run.strike) piece.strike = true;
    }
    if (run.link !== null) {
      const index = placeOf(links, run.link, keep);
      if (index >= 0) piece.link = index;
    }
    if (piece.text !== "") add(piece);
  }
  closeImage();
  const drawn = aligned(out, sameInline);
  return paragraph ? trimmed(drawn) : drawn;
}

/** `out` without the last Character of its last piece when that is a line end (`Reader.trimmed`: a paragraph keeps no line end). */
function trimmed(out: Inline[]): Inline[] {
  const last = out[out.length - 1];
  if (!last) return out;
  const parts = [...CHARACTERS.segment(last.text)];
  const end = parts[parts.length - 1]?.segment ?? "";
  if (!NEWLINE.test(end)) return out;
  last.text = last.text.slice(0, last.text.length - end.length);
  if (last.text === "") out.pop();
  return out;
}

/** Block HTML as the view draws it: the source text as one run, read as nothing and with no line end taken off. */
export function htmlInlines(text: string): Inline[] {
  return text === "" ? [] : [{ text: shownInProse(text) }];
}
