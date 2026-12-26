/**
 * The block structure of CommonMark 0.30 and GFM tables (design 5.2, no library): the line-by-line
 * algorithm of cmark, which Foundation's parser is, with its tab columns and its order of block starts.
 * Linear in the text: a line costs its own length and at most `MAX_NEST` open containers, and the
 * unterminated cases (fence, title, row) are read once.
 */
import { trimEnds } from "../../../../src/text.ts";
import type { Block, Blocks, Placed } from "./blocks.ts";
import { entityText } from "./entities.ts";

/**
 * The most quotes and list items open at once. Deeper `>` are consumed and counted nowhere (the block is
 * drawn at `DEEPEST` anyway), a deeper list item is text: the cost of a line stays `MAX_NEST`, not its depth.
 */
const MAX_NEST = 64;

/** The list an item belongs to: its kind, and the ordinal the next item takes. */
interface List {
  ordered: boolean;
  mark: string;
  next: number;
}

/** An open quote or list item. */
interface Container {
  quote: boolean;
  depth: number;
  bars: number;
  /** The list item this container is or stands in, and the one around it, for the marker. */
  item: Container | null;
  outer: Container | null;
  /** Blocks opened in it: an item with none ends at a blank line. */
  children: number;
  /** The list its last item belongs to, until another kind of block is opened beside it. */
  list: List | null;
  /** An item's: the columns a line must be indented by to stay in it, and its marker. */
  indent: number;
  marker: string;
}

/** The block being read line by line: a paragraph, a fenced or indented code block, block HTML or a table. */
interface Leaf {
  kind: "paragraph" | "fence" | "indented" | "html" | "table";
  container: Container;
  lines: string[];
  /** A fence's character, length, indent in characters and info string. */
  char: string;
  length: number;
  offset: number;
  info: string;
  /** Block HTML: what ends it, or null for a blank line. */
  end: RegExp | null;
  /** A paragraph in which a delimiter row found no matching header: cmark-gfm then reads no table in it. */
  noTable: boolean;
  /** A table's column count and rows, the header first. */
  columns: number;
  rows: string[][];
}

function container(
  parent: Container | null,
  quote: boolean,
  extra: Partial<Container> = {},
): Container {
  const made: Container = {
    quote,
    depth: (parent?.depth ?? -1) + 1,
    bars: (parent?.bars ?? 0) + (quote ? 1 : 0),
    item: parent?.item ?? null,
    outer: null,
    children: 0,
    list: null,
    indent: 0,
    marker: "",
    ...extra,
  };
  if (parent && !quote) {
    made.item = made;
    made.outer = parent.item;
  }
  return made;
}

// NUL and a lone surrogate are U+FFFD: the spec says the first, and the second is no scalar value.
const UNSAFE = /\0|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const BLOCK_TAGS = new Set(
  "address article aside base basefont blockquote body caption center col colgroup dd details dialog dir div dl dt fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html iframe legend li link main menu menuitem nav noframes ol optgroup option p param section summary table tbody td tfoot th thead title tr track ul".split(
    " ",
  ),
);
const RAW_TAG = /^<(?:script|pre|style|textarea)(?:[ \t>]|$)/i;
const RAW_END = /<\/(?:script|pre|style|textarea)>/i;
const COMMENT_END = /-->/;
// A complete tag alone on its line. Each attribute starts with a blank and a name, so no two ways to split a run.
const TAG_LINE =
  /^(?:<[A-Za-z][A-Za-z0-9-]*(?:[ \t]+[A-Za-z_:][A-Za-z0-9_.:-]*(?:[ \t]*=[ \t]*(?:[^ \t"'=<>`]+|'[^']*'|"[^"]*"))?)*[ \t]*\/?>|<\/[A-Za-z][A-Za-z0-9-]*[ \t]*>)[ \t]*$/;
const REPLACEMENT = String.fromCodePoint(0xfffd);

function isBlank(ch: string | undefined): boolean {
  return ch === " " || ch === "\t";
}

const BLANKS = { test: isBlank };

/** `text` without the blanks (spaces and tabs) at its ends. */
const trim = (text: string): string => trimEnds(text, BLANKS);

/** A paragraph's text with the blanks that open a line and close the text dropped; a definition may not start on an indented line, so this comes after them. */
function unindent(text: string): string {
  return trim(text).replace(/\n[ \t]+/g, "\n");
}

/** Backslash escapes and character references read, as an info string and an address are. */
export function unescapeText(text: string): string {
  return text.replace(
    /\\([!-/:-@[-`{-~])|&(?:#([0-9]{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,30}));/g,
    (all, escaped?: string, dec?: string, hex?: string, name?: string) => {
      if (escaped) return escaped;
      if (name) return entityText(name) ?? all;
      const cp = dec ? Number(dec) : Number.parseInt(hex ?? "", 16);
      return cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)
        ? REPLACEMENT
        : String.fromCodePoint(cp);
    },
  );
}

/** The bytes of UTF-8 that cmark counts for a code unit against a label's limit of 1,000 (a surrogate pair is 4). */
export function labelWeight(unit: number): number {
  return unit < 0x80 ? 1 : unit < 0x800 || (unit >= 0xd800 && unit < 0xe000) ? 2 : 3;
}

/** The key a link reference's label is looked up by: blanks collapsed, case folded. Only a space, a tab and a line end are blanks, as cmark reads them (`trim()` would drop a no-break space too). */
export function normalizeLabel(label: string): string {
  return label
    .replace(/[ \t\n]+/g, " ")
    .replace(/^ | $/g, "")
    .toLowerCase()
    .toUpperCase();
}

/**
 * The cells of a table row (GFM): split on a `|` no backslash precedes, `\|` read as `|`, at most `limit`.
 * Only the end is trimmed: blanks that open a lazy line make a first, empty cell, as cmark-gfm reads them.
 */
function splitRow(line: string, limit = Number.POSITIVE_INFINITY): string[] {
  let end = line.length;
  while (end > 0 && isBlank(line[end - 1])) end--;
  const row = line.slice(0, end);
  const cells: string[] = [];
  let from = row[0] === "|" ? 1 : 0;
  for (let at = from; at < row.length && cells.length < limit; at++) {
    if (row[at] === "|" && row[at - 1] !== "\\") {
      cells.push(trim(row.slice(from, at)).replace(/\\\|/g, "|"));
      from = at + 1;
    }
  }
  if (from < row.length && cells.length < limit)
    cells.push(trim(row.slice(from)).replace(/\\\|/g, "|"));
  return cells;
}

/** The cell count of a table's delimiter row (`|:--|--:|`), or 0 when `line` is not one. */
function delimiterCells(line: string): number {
  if (!/^[|:\- \t]+$/.test(line)) return 0;
  const cells = splitRow(line);
  return cells.every((cell) => /^:?-+:?$/.test(cell)) ? cells.length : 0;
}

/**
 * The block structure of `input`: one pass over its lines, what no rule reads is a paragraph. Checked
 * against Foundation over `test/desktop/markdown/fixtures/block-structure.json`. Where it differs: a
 * quote or list item past `MAX_NEST` levels; the blanks that open the first line left after a definition,
 * which Foundation's text keeps and this drops; and the `\v` and `\f` family: only a space and a tab are
 * blanks here, where Foundation also reads a vertical tab or form feed as one in some places (a table row, a
 * definition), so those inputs differ. They are recorded as the `gaps` of `fixtures/pieces.json`. In a `file`, a comment that
 * opens a block and has no end is given one.
 */
export function parseBlocks(input: string, file = false): Blocks {
  const blocks: Block[] = [];
  const definitions = new Map<string, string>();
  const open: Container[] = [container(null, false)];
  let tip = null as Leaf | null;
  // The last piece, while it is block HTML: Foundation joins the runs of two HTML blocks with no block between.
  let tail = null as { block: Block; container: Container } | null;
  // The line's cursor, as cmark keeps it: offset, column, whether the offset stands in a tab, the first non-blank.
  let s = "";
  let i = 0;
  let col = 0;
  let tab = false;
  let ns = -1;
  let nsCol = 0;
  let m = 1;

  /** Moves `count` columns (`columns`; a tab may be left half read) or characters on. */
  function advance(count: number, columns: boolean): void {
    while (count > 0 && i < s.length) {
      const width = s[i] === "\t" ? 4 - (col % 4) : 1;
      tab = columns && width > count;
      col += columns ? Math.min(count, width) : width;
      if (!tab) i++;
      count -= columns ? width : 1;
    }
  }

  function refresh(): void {
    if (ns >= i) return;
    let at = i;
    let column = col;
    for (; at < s.length; at++) {
      if (s[at] === " ") column++;
      else if (s[at] === "\t") column += 4 - (column % 4);
      else break;
    }
    ns = at;
    nsCol = column;
  }

  /** What is left of the line, a tab the cursor stands in written as the spaces it still covers. */
  function rest(): string {
    return tab ? " ".repeat(4 - (col % 4)) + s.slice(i + 1) : s.slice(i);
  }

  function place(container: Container): Placed {
    return { depth: container.depth, bars: container.bars, item: container.item };
  }

  function put(container: Container, body: Record<string, unknown>, html = false): void {
    if (html && tail && tail.container === container) {
      (tail.block as { text: string }).text += `\n${body.text}`;
      return;
    }
    const block = { ...place(container), ...body } as Block;
    blocks.push(block);
    tail = html ? { block, container } : null;
  }

  function takeDefinitions(text: string): string {
    let at = 0;
    while (text[at] === "[") {
      const found = definition(text, at);
      if (!found) break;
      const key = normalizeLabel(found.label);
      if (!definitions.has(key)) definitions.set(key, found.destination);
      at = found.end;
    }
    return at === 0 ? text : text.slice(at);
  }

  function closeLeaf(): void {
    const leaf = tip;
    tip = null;
    if (!leaf) return;
    const { container, lines } = leaf;
    switch (leaf.kind) {
      case "paragraph": {
        const text = unindent(takeDefinitions(lines.join("\n")));
        if (text !== "") put(container, { type: "paragraph", text });
        break;
      }
      case "fence":
        if (lines.length > 0) {
          // The first word, cut at Unicode White_Space: a no-break space and an ideographic space included.
          const language =
            unescapeText(leaf.info)
              .split(/\p{White_Space}+/u)
              .find((word) => word !== "") ?? null;
          put(container, { type: "code", language, text: lines.join("\n") });
        }
        break;
      case "indented":
        while (lines.length > 0 && trim(lines[lines.length - 1] ?? "") === "") lines.pop();
        if (lines.length > 0)
          put(container, { type: "code", language: null, text: lines.join("\n") });
        break;
      case "html": {
        // HTML ends such a comment where its input ends, so in a file it hides the rest of its container. Ended here, it is
        // left out like any comment, also in a block joined to the HTML above.
        const unended =
          file && leaf.end === COMMENT_END && !lines.some((line) => COMMENT_END.test(line));
        const text = lines.join("\n") + (unended ? "-->" : "");
        put(container, { type: "paragraph", text, html: true }, true);
        break;
      }
      case "table": {
        let last = leaf.rows.length - 1;
        while (last >= 0 && leaf.rows[last]?.every((cell) => cell === "")) last--;
        if (last >= 0)
          put(container, {
            type: "table",
            columns: leaf.columns,
            rows: leaf.rows.slice(0, last + 1),
          });
        break;
      }
    }
  }

  /** Closes the open leaf and every container this line did not continue (the first `m`). */
  function settle(): void {
    closeLeaf();
    open.length = m;
  }

  function adopt(parent: Container, item = false): void {
    parent.children++;
    if (!item) parent.list = null;
  }

  function begin(kind: Leaf["kind"], lines: string[], extra: Partial<Leaf> = {}): void {
    const container = open[m - 1] as Container;
    adopt(container);
    tip = {
      kind,
      container,
      lines,
      char: "",
      length: 0,
      offset: 0,
      info: "",
      end: null,
      noTable: false,
      columns: 0,
      rows: [],
      ...extra,
    };
  }

  function push(quote: boolean, extra: Partial<Container> = {}): void {
    open.push(container(open[m - 1] as Container, quote, extra));
    m++;
  }

  /** The level and text of an ATX heading at the first non-blank, or null. */
  function atx(): { level: number; text: string } | null {
    let at = ns;
    while (s[at] === "#") at++;
    const level = at - ns;
    if (level > 6 || (at < s.length && !isBlank(s[at]))) return null;
    let end = s.length;
    while (end > at && isBlank(s[end - 1])) end--;
    let start = end;
    while (start > at && s[start - 1] === "#") start--;
    if (start < end && (start === at || isBlank(s[start - 1]))) end = start;
    return { level, text: trim(s.slice(at, end)) };
  }

  function isRule(): boolean {
    const mark = s[ns];
    let count = 0;
    for (let at = ns; at < s.length; at++) {
      if (s[at] === mark) count++;
      else if (!isBlank(s[at])) return false;
    }
    return count >= 3;
  }

  /** The setext level of a line of `=` or `-` and blanks only, else 0. */
  function underline(): number {
    const mark = s[ns];
    let at = ns;
    while (s[at] === mark) at++;
    while (isBlank(s[at])) at++;
    return at < s.length ? 0 : mark === "=" ? 1 : 2;
  }

  /** The list marker at the first non-blank (`interrupts`: a paragraph is open, so an empty item or a start other than 1 is no item). */
  function listMarker(
    interrupts: boolean,
  ): { ordered: boolean; mark: string; start: number; width: number } | null {
    let at = ns;
    let ordered = false;
    let start = 1;
    if (s[at] === "-" || s[at] === "+" || s[at] === "*") at++;
    else {
      while (at - ns < 10 && /[0-9]/.test(s[at] ?? "")) at++;
      if (at === ns || at - ns > 9 || (s[at] !== "." && s[at] !== ")")) return null;
      start = Number(s.slice(ns, at));
      ordered = true;
      at++;
    }
    if (at < s.length && !isBlank(s[at])) return null;
    if (interrupts && ((ordered && start !== 1) || trim(s.slice(at)) === "")) return null;
    return { ordered, mark: s[at - 1] as string, start, width: at - ns };
  }

  function startItem(marker: NonNullable<ReturnType<typeof listMarker>>): void {
    const markerIndent = nsCol - col;
    advance(ns - i, false);
    advance(marker.width, true);
    const [saveI, saveCol, saveTab] = [i, col, tab];
    while (col - saveCol <= 5 && isBlank(s[i])) advance(1, true);
    const gap = col - saveCol;
    let padding = marker.width + gap;
    if (gap >= 5 || gap < 1 || i >= s.length) {
      padding = marker.width + 1;
      [i, col, tab] = [saveI, saveCol, saveTab];
      if (gap > 0) advance(1, true);
    }
    const parent = open[m - 1] as Container;
    let list = parent.list;
    if (!(list && list.ordered === marker.ordered && list.mark === marker.mark)) {
      list = { ordered: marker.ordered, mark: marker.mark, next: marker.start };
      parent.list = list;
    }
    const ordinal = list.next++;
    adopt(parent, true);
    push(false, { indent: markerIndent + padding, marker: marker.ordered ? `${ordinal}.` : "•" });
  }

  /** Block HTML's start at the first non-blank: the regex that ends it (null: a blank line does), or undefined for no start. */
  function htmlStart(interrupts: boolean): RegExp | null | undefined {
    const line = s.slice(ns);
    if (RAW_TAG.test(line)) return RAW_END;
    if (line.startsWith("<!--")) return COMMENT_END;
    if (line.startsWith("<?")) return /\?>/;
    if (line.startsWith("<![CDATA[")) return /\]\]>/;
    if (/^<![A-Z]/.test(line)) return />/;
    const name = /^<\/?([A-Za-z][A-Za-z0-9-]*)(?=[ \t]|\/?>|$)/.exec(line)?.[1];
    if ((name && BLOCK_TAGS.has(name.toLowerCase())) || (!interrupts && TAG_LINE.test(line)))
      return null;
    return undefined;
  }

  const lines = input.replace(UNSAFE, REPLACEMENT).split(/\r\n|\r|\n/);
  // A last line end ends the last line; it does not open an empty one.
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  for (const line of lines) {
    s = line;
    i = col = 0;
    m = 1;
    tab = false;
    ns = -1;
    // The containers this line continues.
    for (; m < open.length; m++) {
      const container = open[m] as Container;
      refresh();
      if (container.quote) {
        if (nsCol - col > 3 || s[ns] !== ">") break;
        advance(ns + 1 - i, false);
        if (isBlank(s[i])) advance(1, true);
      } else if (nsCol - col >= container.indent) advance(container.indent, true);
      else if (ns >= s.length && container.children > 0) advance(ns - i, false);
      else break;
    }
    const whole = m === open.length;
    refresh();
    // The open leaf may take the line whole.
    if (whole && tip) {
      const leaf: Leaf = tip;
      const blank = ns >= s.length;
      const indent = nsCol - col;
      if (leaf.kind === "fence") {
        let at = ns;
        while (indent < 4 && s[at] === leaf.char) at++;
        if (at - ns >= leaf.length && trim(s.slice(at)) === "") closeLeaf();
        else {
          for (let skip = leaf.offset; skip > 0 && isBlank(s[i]); skip--) advance(1, true);
          leaf.lines.push(rest());
        }
        continue;
      }
      if (leaf.kind === "html") {
        if (blank && leaf.end === null) closeLeaf();
        else {
          leaf.lines.push(rest());
          if (leaf.end?.test(s.slice(ns))) closeLeaf();
        }
        continue;
      }
      if (leaf.kind === "indented") {
        if (indent >= 4 || blank) {
          if (indent >= 4) advance(4, true);
          else advance(ns - i, false);
          leaf.lines.push(rest());
          continue;
        }
        closeLeaf();
      } else if (blank) {
        closeLeaf();
        continue;
      }
    }
    // New blocks start here, containers first; a leaf ends the line.
    const grownFrom = m;
    let interrupts = whole && tip?.kind === "paragraph";
    let done = false;
    for (;;) {
      refresh();
      if (ns >= s.length) break;
      const indent = nsCol - col;
      const char = s[ns] as string;
      if (indent >= 4) {
        if (tip?.kind !== "paragraph") {
          settle();
          begin("indented", []);
          advance(4, true);
          (tip as Leaf | null)?.lines.push(rest());
          done = true;
        }
        break;
      }
      if (char === ">") {
        advance(ns + 1 - i, false);
        if (isBlank(s[i])) advance(1, true);
        if (m <= MAX_NEST) {
          settle();
          adopt(open[m - 1] as Container);
          push(true);
          interrupts = false;
        }
        continue;
      }
      const heading = char === "#" ? atx() : null;
      if (heading) {
        settle();
        adopt(open[m - 1] as Container);
        if (heading.text !== "") put(open[m - 1] as Container, { type: "heading", ...heading });
        done = true;
        break;
      }
      if (char === "`" || char === "~") {
        let at = ns;
        while (s[at] === char) at++;
        const info = trim(s.slice(at));
        if (at - ns >= 3 && !(char === "`" && info.includes("`"))) {
          settle();
          begin("fence", [], { char, length: at - ns, offset: ns - i, info });
          done = true;
          break;
        }
      }
      const end = char === "<" ? htmlStart(interrupts) : undefined;
      if (end !== undefined) {
        settle();
        begin("html", [rest()], { end });
        if (end?.test(s.slice(ns))) closeLeaf();
        done = true;
        break;
      }
      if (interrupts && (char === "=" || char === "-")) {
        const level = underline();
        const leaf = tip as Leaf | null;
        if (level && leaf) {
          const text = unindent(takeDefinitions(leaf.lines.join("\n")));
          tip = null;
          if (text !== "") put(leaf.container, { type: "heading", level, text });
          // Only definitions were there: cmark ends the search, and the line is text of a new paragraph.
          else begin("paragraph", [s.slice(ns)]);
          done = true;
          break;
        }
      }
      if ((char === "*" || char === "-" || char === "_") && isRule()) {
        settle();
        adopt(open[m - 1] as Container);
        put(open[m - 1] as Container, { type: "rule" });
        done = true;
        break;
      }
      const marker = m <= MAX_NEST ? listMarker(interrupts) : null;
      if (marker) {
        settle();
        startItem(marker);
        interrupts = false;
        continue;
      }
      const leaf = tip as Leaf | null;
      const columns =
        interrupts && leaf && !leaf.noTable && /[|:-]/.test(char) ? delimiterCells(s.slice(ns)) : 0;
      if (leaf && columns > 0) {
        const header = splitRow(leaf.lines[leaf.lines.length - 1] ?? "");
        if (header.length !== columns) leaf.noTable = true;
        else {
          leaf.lines.pop();
          tip = null;
          // The lines before the header stay a paragraph, its definitions unread, as cmark-gfm leaves it.
          const before = unindent(leaf.lines.join("\n"));
          if (before !== "") put(leaf.container, { type: "paragraph", text: before });
          begin("table", [], { columns, rows: [header] });
          done = true;
        }
      }
      break;
    }
    if (done) continue;
    if (ns >= s.length) {
      settle();
      continue;
    }
    const current = tip as Leaf | null;
    if (m === grownFrom && current && (m < open.length || whole)) {
      // A lazy continuation (a paragraph whose quote or item this line does not continue) or a row.
      const cells =
        current.kind === "table" && m === open.length
          ? splitRow(s.slice(ns), current.columns)
          : null;
      // A lazy line keeps its blanks, as cmark's does: a definition may not start on it.
      if (current.kind === "paragraph") current.lines.push(m < open.length ? rest() : s.slice(ns));
      else if (cells?.length) current.rows.push(cells);
      else {
        settle();
        begin("paragraph", [s.slice(ns)]);
      }
      continue;
    }
    settle();
    begin("paragraph", [s.slice(ns)]);
  }
  closeLeaf();
  return { blocks, definitions };
}

/**
 * A link reference definition at `at` (`[label]: destination "title"`, over lines): its label, its address
 * and where it ends, or null. A title that does not close, or has more on its line, is no title and the
 * definition ends with its address; the search for one is bounded by the next delimiter, so a text of
 * unterminated titles is read once.
 */
function definition(
  text: string,
  at: number,
): { label: string; destination: string; end: number } | null {
  const skip = (from: number, newline: boolean): number => {
    let p = from;
    while (isBlank(text[p])) p++;
    if (newline && text[p] === "\n") for (p++; isBlank(text[p]); ) p++;
    return p;
  };
  let close = at + 1;
  let size = 0;
  while (close < text.length && text[close] !== "]") {
    if (text[close] === "[") return null;
    const escaped = text[close] === "\\" && /[!-/:-@[-`{-~]/.test(text[close + 1] ?? "");
    size += escaped ? 2 : labelWeight(text.charCodeAt(close));
    if (size > 1000) return null;
    close += escaped ? 2 : 1;
  }
  const label = text.slice(at + 1, close);
  if (text[close] !== "]" || text[close + 1] !== ":" || trim(label.replace(/\n/g, " ")) === "")
    return null;
  let p = skip(close + 2, true);
  const start = p + (text[p] === "<" ? 1 : 0);
  if (start > p) {
    // `<address>`: no line end or `<` inside; a backslash hides the next character.
    for (p = start; p < text.length && !"<>\n".includes(text[p] as string); p++)
      if (text[p] === "\\") p++;
    if (text[p] !== ">") return null;
  } else {
    let depth = 0;
    for (; p < text.length; p++) {
      const ch = text[p] as string;
      if (ch === "\\" && /[!-/:-@[-`{-~]/.test(text[p + 1] ?? "")) p++;
      else if (ch === "(") {
        // Foundation takes a destination left open (`x(`), but not one nested deeper than 32.
        if (++depth > 32) return null;
      } else if (ch === ")" && depth-- === 0) break;
      // cmark ends the address at a space, a tab or a line end, not at another control character.
      else if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") break;
    }
    if (p === start) return null;
  }
  const destination = unescapeText(text.slice(start, p));
  if (start > 0 && text[start - 1] === "<") p++;
  const lineEnd = skip(p, false);
  const delimiter = text[skip(p, true)];
  if (skip(p, true) > p && (delimiter === '"' || delimiter === "'" || delimiter === "(")) {
    const ender = delimiter === "(" ? ")" : delimiter;
    let q = skip(p, true) + 1;
    while (q < text.length && text[q] !== ender && !(delimiter === "(" && text[q] === "("))
      q += text[q] === "\\" ? 2 : 1;
    const after = skip(q + 1, false);
    if (text[q] === ender && (after >= text.length || text[after] === "\n"))
      return { label, destination, end: after + 1 };
  }
  return lineEnd < text.length && text[lineEnd] !== "\n"
    ? null
    : { label, destination, end: lineEnd + 1 };
}
