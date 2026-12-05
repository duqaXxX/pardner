/**
 * A reader of the subset of YAML that issue templates use (issue templates design 3). Node has no
 * YAML parser and the project takes no dependency: block maps and sequences (a sequence may sit at
 * its key's indentation), plain, single and double quoted scalars, `|` and `>` block scalars with a
 * chomping indicator, flow sequences of scalars on one line, comments, one leading `---`. A plain
 * scalar resolves as YAML 1.1 does in Ruby's Psych, which is what GitHub reads templates with
 * (`resolve` below): `yes`, `on`, `no`, `off` and the like are Booleans, `012` and `0x1f` integers,
 * `1.50` a float; quoted and block scalars are text. A number keeps its source text. Anything it
 * does not read (anchors, aliases, tags, flow maps, multi-line plain or quoted scalars, several
 * documents, tabs, an indentation indicator, quoted or complex keys, a merge key, a plain scalar
 * Psych makes an object of) is a refusal of the whole text, never a guess. With no aliases nothing
 * expands; size and depth are capped.
 */

/** A number as the file wrote it: `text` is the source (`12.10`), `value` what YAML 1.1 reads from it. */
export class YamlNumber {
  readonly text: string;
  readonly value: number;
  constructor(text: string, value: number) {
    this.text = text;
    this.value = value;
  }
}

export type Yaml = null | boolean | YamlNumber | string | Yaml[] | { [key: string]: Yaml };

/** The most bytes of a text, and the deepest nesting, the reader takes. */
export const YAML_MAX_BYTES = 64 * 1024;
const MAX_DEPTH = 16;

class Refusal extends Error {}
const refuse = (): never => {
  throw new Refusal();
};

interface Line {
  /** The spaces before the text. */
  indent: number;
  text: string;
  /** The line with its indentation, for a block scalar's content. */
  raw: string;
}

const ESCAPES: Record<string, string> = {
  "0": "\0",
  a: "\x07",
  b: "\b",
  t: "\t",
  n: "\n",
  v: "\v",
  f: "\f",
  r: "\r",
  e: "\x1b",
  " ": " ",
  '"': '"',
  "/": "/",
  "\\": "\\",
  N: "\u0085",
  _: " ",
  L: " ",
  P: " ",
};
const HEX = { x: 2, u: 4, U: 8 } as const;

// The patterns of Psych's `ScalarScanner` (`lib/psych/scalar_scanner.rb`, last changed at commit
// b374869c on 2026-07-02, read on GitHub 2026-12-05; `tokenize` is the order below). Ruby's `\s` is
// ASCII white space, hence the explicit classes.
const WORD = /^[^\d.:-]?[\p{Alphabetic}_ \t\r\n\f\v!@#$%^&*(){}<>|/\\~;=]/u;
const TIME =
  /^-?\d{4}-\d{1,2}-\d{1,2}(?:[Tt]|[ \t]+)\d{1,2}:\d\d:\d\d(?:\.\d*)?(?:[ \t]*(?:Z|[-+]\d{1,2}:?(?:\d\d)?))?$/;
const DATE = /^\d{4}-(?:1[012]|0\d|\d)-(?:[12]\d|3[01]|0\d|\d)$/;
const SEXAGESIMAL = /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9]){1,2}(?:\.[0-9_]*)?$/;
const FLOAT = /^[-+]?(?:[0-9][0-9_,]*)?\.[0-9]*(?:[eE][-+][0-9]+)?$/;
// Psych's legacy integer pattern, the one `YAML.safe_load` uses: it allows commas.
const INTEGER =
  /^(?:[-+]?0b[_,]*[01][01_,]*|[-+]?0[_,]*[0-7][0-7_,]*|[-+]?(?:0|[1-9](?:[0-9]|,[0-9]|_[0-9])*)|[-+]?0x[_,]*[0-9a-fA-F][0-9a-fA-F_,]*)$/;

/** The value of an integer in Psych's notations (`0b` binary, a leading `0` octal, `0x` hex). */
function integerOf(text: string): number {
  const digits = text.replace(/[,_]/g, "");
  const sign = digits.startsWith("-") ? -1 : 1;
  const body = digits.replace(/^[-+]/, "");
  const magnitude = /^0b/.test(body)
    ? Number.parseInt(body.slice(2), 2)
    : /^0x/.test(body)
      ? Number.parseInt(body.slice(2), 16)
      : /^0\d/.test(body)
        ? Number.parseInt(body, 8)
        : Number(body);
  return sign * magnitude || 0;
}

/**
 * A plain scalar's value as Psych resolves it (YAML 1.1): null, a Boolean (`yes`, `true`, `on`,
 * `no`, `false`, `off` in any case; `y` and `n` are text, as in Psych), a number with its source
 * text, else the text itself. A scalar Psych turns into a Time, a Date or a Symbol is a refusal, as
 * `safe_load` with no permitted class refuses it; so is a base 60 number, whose source text is not
 * its value, and a float Ruby cannot read.
 */
function resolve(text: string): Yaml {
  if (text === "") return null;
  if (WORD.test(text)) {
    if (text.length > 5) return text;
    // Upper case, since Ruby's case-insensitive match also takes `ſ` for s and `ﬀ` for ff.
    const word = text.toUpperCase();
    if (word === "~" || word === "NULL") return null;
    if (word === "YES" || word === "TRUE" || word === "ON") return true;
    return word === "NO" || word === "FALSE" || word === "OFF" ? false : text;
  }
  if (TIME.test(text) || DATE.test(text) || /^:./.test(text) || SEXAGESIMAL.test(text)) {
    return refuse();
  }
  if (/^\+?\.inf$/i.test(text)) return new YamlNumber(text, Number.POSITIVE_INFINITY);
  if (/^-\.inf$/i.test(text)) return new YamlNumber(text, Number.NEGATIVE_INFINITY);
  if (/^\.nan$/i.test(text)) return new YamlNumber(text, Number.NaN);
  if (FLOAT.test(text)) {
    if (/^[-+]?\.$/.test(text)) return text;
    const value = Number(text.replace(/[,_]/g, "").replace(/\.([Ee]|$)/, "$1"));
    return Number.isNaN(value) ? refuse() : new YamlNumber(text, value);
  }
  return INTEGER.test(text) ? new YamlNumber(text, integerOf(text)) : text;
}

const isBlank = (char: string | undefined): boolean => char === " " || char === "\t";

/** `text` without the spaces and tabs at its start or end: YAML's white space is those two, never Unicode's (`String.trim`). */
function trimStartWhite(text: string): string {
  let from = 0;
  while (from < text.length && isBlank(text[from])) from += 1;
  return text.slice(from);
}
function trimEndWhite(text: string): string {
  let to = text.length;
  while (to > 0 && isBlank(text[to - 1])) to -= 1;
  return text.slice(0, to);
}
const trimWhite = (text: string): string => trimEndWhite(trimStartWhite(text));

/** The quoted scalar that starts `text` and the index after its closing quote. */
function quoted(text: string): [string, number] {
  const quote = text[0];
  let value = "";
  for (let i = 1; i < text.length; i += 1) {
    const char = text[i] ?? "";
    if (char === quote) {
      if (quote === "'" && text[i + 1] === "'") {
        value += "'";
        i += 1;
      } else return [value, i + 1];
    } else if (char === "\\" && quote === '"') {
      const next = text[i + 1] ?? "";
      const width = HEX[next as keyof typeof HEX];
      if (width !== undefined) {
        const digits = text.slice(i + 2, i + 2 + width);
        if (!/^[0-9A-Fa-f]+$/.test(digits) || digits.length !== width) refuse();
        const code = Number.parseInt(digits, 16);
        if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) refuse(); // libyaml refuses a surrogate
        value += String.fromCodePoint(code);
        i += 1 + width;
      } else {
        value += ESCAPES[next] ?? refuse();
        i += 1;
      }
    } else value += char;
  }
  return refuse(); // no closing quote on the line: a multi-line scalar
}

/** Nothing but a comment may follow a value on its line. */
const endOfLine = (rest: string): void => {
  if (trimWhite(rest) !== "" && !/^[ \t]+#/.test(rest)) refuse();
};

/** A plain scalar's text: up to a comment, which needs a space before its `#`. */
function plain(text: string): string {
  const comment = text.search(/[ \t]#/);
  const value = trimWhite(comment < 0 ? text : text.slice(0, comment));
  if (
    /^[&*!@`%{|>?,\]}]/.test(value) ||
    /^[-:](?:[ \t]|$)/.test(value) ||
    /:(?:[ \t]|$)/.test(value)
  ) {
    refuse();
  }
  return value;
}

/** A flow sequence on one line: scalars only. */
function flow(text: string): Yaml[] {
  const items: Yaml[] = [];
  let i = 1;
  for (;;) {
    while (text[i] === " ") i += 1;
    if (text[i] === "]") break;
    if (text[i] === '"' || text[i] === "'") {
      const [value, end] = quoted(text.slice(i));
      items.push(value);
      i += end;
    } else {
      const end = text.slice(i).search(/[,\]]/);
      if (end < 0) refuse();
      const item = trimWhite(text.slice(i, i + end));
      // An indicator opens no plain item, and a colon makes a pair, which this reader does not read.
      if (item === "" || /[[{}]|:(?:[ \t]|$)|[ \t]#|^[&*!@`%|>#?:]|^-(?:[ \t]|$)/.test(item)) {
        refuse();
      }
      items.push(resolve(item));
      i += end;
    }
    while (text[i] === " ") i += 1;
    if (text[i] === ",") i += 1;
    else if (text[i] !== "]") refuse();
  }
  endOfLine(text.slice(i + 1));
  return items;
}

const isDash = (text: string): boolean => text === "-" || text.startsWith("- ");

/**
 * The key of a line `key: rest` or `key:`, or null when the line is no mapping entry. The key ends at
 * the first colon that is followed by a space or the end; it holds no `#`. Written without a
 * backtracking pattern, so that a line of 64 KiB takes a linear time.
 */
function entry(text: string): { key: string; rest: string } | null {
  if (isDash(text) || /^["'{[&*!|>%@`?#]/.test(text)) return null;
  let at = text.indexOf(":");
  while (at >= 0 && at + 1 < text.length && text[at + 1] !== " " && text[at + 1] !== "\t") {
    at = text.indexOf(":", at + 1);
  }
  const key = at < 0 ? "" : trimEndWhite(text.slice(0, at));
  if (key === "" || key.includes("#")) return null;
  return { key, rest: trimWhite(text.slice(at + 1)) };
}

class Reader {
  readonly #lines: Line[];
  #at = 0;

  constructor(source: string) {
    const raws = source.split("\n");
    if (raws.at(-1) === "") raws.pop(); // the empty piece after the last newline is no line
    this.#lines = raws.map((raw) => {
      const indent = /^ */.exec(raw)?.[0].length ?? 0;
      return { indent, text: trimEndWhite(raw.slice(indent)), raw };
    });
  }

  /** The next line with something in it, left in place; a tab in its indentation is a refusal. */
  #next(): Line | undefined {
    while (this.#at < this.#lines.length) {
      const line = this.#lines[this.#at] as Line;
      if (line.text === "" || line.text.startsWith("#")) this.#at += 1;
      else if (line.text.startsWith("\t")) return refuse();
      else if (line.indent === 0 && /^(?:---|\.\.\.)(?:[ \t]|$)/.test(line.text)) return refuse();
      else return line;
    }
    return undefined;
  }

  document(): Yaml {
    if (this.#lines[0]?.indent === 0 && this.#lines[0].text === "---") this.#at = 1;
    const first = this.#next();
    if (first === undefined) return null;
    if (first.indent === 0 && !isDash(first.text) && entry(first.text) === null) {
      this.#at += 1;
      const value = this.#scalar(first.text, -1);
      if (this.#next() !== undefined) refuse();
      return value;
    }
    const value = this.#node(first.indent, 0);
    if (this.#next() !== undefined) refuse();
    return value;
  }

  /** The block that starts at the next line, when that line is indented at least `indent`. */
  #node(indent: number, depth: number): Yaml {
    if (depth >= MAX_DEPTH) refuse();
    const line = this.#next();
    if (line === undefined || line.indent < indent) return null;
    if (isDash(line.text)) return this.#sequence(line.indent, depth);
    return entry(line.text) === null ? this.#lone(line, indent) : this.#map(line.indent, depth);
  }

  /** A scalar alone on the line under its key or dash; a second line under the key is a multi-line scalar, a refusal. */
  #lone(line: Line, indent: number): Yaml {
    if (line.text.startsWith("|") || line.text.startsWith(">")) refuse();
    this.#at += 1;
    const value = this.#scalar(line.text, line.indent);
    const next = this.#next();
    if (next !== undefined && next.indent >= indent) refuse();
    return value;
  }

  #sequence(indent: number, depth: number): Yaml[] {
    const items: Yaml[] = [];
    for (let line = this.#next(); line !== undefined; line = this.#next()) {
      if (line.indent < indent || (line.indent === indent && !isDash(line.text))) break;
      if (line.indent > indent) refuse();
      const after = line.text.slice(1);
      const content = trimStartWhite(after);
      const contentIndent = indent + 1 + (after.length - content.length);
      if (content === "" || content.startsWith("#")) {
        this.#at += 1;
        const nested = this.#next();
        items.push(
          nested !== undefined && nested.indent > indent ? this.#node(indent + 1, depth + 1) : null,
        );
      } else if (isDash(content)) {
        refuse();
      } else if (entry(content) !== null) {
        // The item's map starts on the dash's line: read it as a line of its own at `contentIndent`.
        this.#lines[this.#at] = {
          indent: contentIndent,
          text: content,
          raw: " ".repeat(contentIndent) + content,
        };
        items.push(this.#map(contentIndent, depth + 1));
      } else {
        this.#at += 1;
        items.push(this.#scalar(content, indent));
      }
    }
    return items;
  }

  #map(indent: number, depth: number): { [key: string]: Yaml } {
    if (depth >= MAX_DEPTH) refuse();
    const map: { [key: string]: Yaml } = {};
    for (let line = this.#next(); line !== undefined; line = this.#next()) {
      if (line.indent < indent) break;
      if (line.indent > indent) refuse();
      const pair = entry(line.text) ?? refuse();
      if (pair.key === "__proto__" || pair.key === "<<") refuse(); // `<<` merges in Psych
      this.#at += 1;
      if (pair.rest === "" || pair.rest.startsWith("#")) {
        const next = this.#next();
        if (next !== undefined && next.indent > indent)
          map[pair.key] = this.#node(indent + 1, depth + 1);
        else if (next?.indent === indent && isDash(next.text))
          map[pair.key] = this.#sequence(indent, depth + 1);
        else map[pair.key] = null;
      } else {
        map[pair.key] = this.#scalar(pair.rest, indent);
      }
    }
    return map;
  }

  /** A value written after its key or dash: its line is already passed; a block scalar takes the lines under it. */
  #scalar(text: string, parentIndent: number): Yaml {
    const first = text[0];
    if (first === "|" || first === ">") return this.#block(text, parentIndent);
    if (first === '"' || first === "'") {
      const [value, end] = quoted(text);
      endOfLine(text.slice(end));
      return value;
    }
    if (first === "[") return flow(text);
    return resolve(plain(text));
  }

  #block(header: string, parentIndent: number): string {
    const match = /^([|>])([+-]?)[ \t]*(?:#.*)?$/.exec(header) ?? refuse();
    const folded = match?.[1] === ">";
    const chomp = match?.[2];
    const content: string[] = [];
    let width = -1;
    let deepestBlank = 0; // before the first text line: it may be no deeper than that line
    while (this.#at < this.#lines.length) {
      const line = this.#lines[this.#at] as Line;
      if (line.text === "") {
        if (width < 0) deepestBlank = Math.max(deepestBlank, line.indent);
        // A space-only line deeper than the block keeps the spaces past its indentation.
        content.push(width >= 0 && line.indent > width ? line.raw.slice(width) : "");
      } else {
        if (width < 0) {
          if (line.indent <= parentIndent) break;
          width = line.indent;
          if (deepestBlank > width) refuse();
        }
        if (line.indent < width) break;
        content.push(line.raw.slice(width));
      }
      this.#at += 1;
    }
    let trailing = 0;
    while (trailing < content.length && content[content.length - 1 - trailing] === "")
      trailing += 1;
    const lines = content.slice(0, content.length - trailing);
    const body = folded ? fold(lines) : lines.join("\n");
    if (lines.length === 0) return chomp === "+" ? "\n".repeat(trailing) : "";
    if (chomp === "-") return body;
    return chomp === "+" ? `${body}\n${"\n".repeat(trailing)}` : `${body}\n`;
  }
}

/** A folded scalar's lines joined as YAML folds them: a line break between two text lines is a space. */
function fold(lines: readonly string[]): string {
  const more = (line: string) => line.startsWith(" ") || line.startsWith("\t");
  let out = "";
  let previous: string | undefined;
  let blanks = 0;
  for (const line of lines) {
    if (line === "") {
      blanks += 1;
      continue;
    }
    if (previous === undefined) out += "\n".repeat(blanks);
    else if (blanks > 0) out += "\n".repeat(blanks + (more(previous) || more(line) ? 1 : 0));
    else out += more(previous) || more(line) ? "\n" : " ";
    out += line;
    previous = line;
    blanks = 0;
  }
  return out;
}

/** Reads `source`; undefined when it is over the cap or uses syntax this reader does not read. */
export function readYaml(source: string): Yaml | undefined {
  if (Buffer.byteLength(source) > YAML_MAX_BYTES) return undefined;
  try {
    // One `...` closing the text is a document end, not a second document.
    const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    return new Reader(text.replace(/\n\.\.\.[ \t]*\n?$/, "\n")).document();
  } catch (error) {
    if (error instanceof Refusal) return undefined;
    throw error;
  }
}

/** A Markdown file's front matter between its first two `---` lines, and the text after them. */
export function readFrontMatter(source: string): { data: Yaml; body: string } | undefined {
  const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const match = /^---[ \t]*\n(?:([\s\S]*?)\n)?---[ \t]*(?:\n|$)/.exec(text);
  if (match === null) return undefined;
  const data = readYaml(match[1] ?? "");
  return data === undefined
    ? undefined
    : { data, body: text.slice(match[0].length).replace(/^(?:[ \t]*\n)+/, "") };
}
