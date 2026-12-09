/**
 * The writer: the model to Markdown, a line-by-line port of Swift's `ComposerMarkdown.markdown(from:)` and its `inline`
 * (`app/Sources/Screens/ComposerMarkdown.swift` of the frozen app; probe C's `c-serialize`). A Swift `Character` is a grapheme
 * cluster here (`Intl.Segmenter`), a `Unicode.Scalar` a code point. Swift is the reference wherever this differs.
 */

import type { Doc } from "./model.ts";
import { type Block, lengthOf, type Marks, type Run, textOf } from "./model.ts";
import { linkAddress } from "./ops.ts";

const GRAPHEMES = new Intl.Segmenter("en", { granularity: "grapheme" });
const chars = (s: string): string[] => Array.from(GRAPHEMES.segment(s), (x) => x.segment);
const firstScalar = (s: string): number | undefined => (s.length ? s.codePointAt(0) : undefined);
const lastScalar = (s: string): number | undefined => {
  const cps = [...s];
  return cps.length ? cps[cps.length - 1]?.codePointAt(0) : undefined;
};

/** What the reader counts as punctuation (macOS 27, 2026-11-27): the ASCII punctuation and the Unicode P categories; a symbol outside ASCII is a letter to it. */
function punctuation(cp: number): boolean {
  const ch = String.fromCodePoint(cp);
  if (/\p{P}/u.test(ch)) return true;
  return cp > 32 && cp < 127 && !/[A-Za-z]/.test(ch) && !(cp >= 48 && cp <= 57);
}

/** What the reader counts as a blank: a space, a tab, a line end or a Unicode space separator (U+2028 is a letter to it). */
function blank(ch: string): boolean {
  for (const c of ch)
    if (!(c === "\t" || c === "\n" || c === "\r" || c === "\f" || /^\p{Zs}$/u.test(c)))
      return false;
  return true;
}

/** Neither a blank nor punctuation; none (the paragraph's end) is a blank. */
const letter = (cp: number | undefined): boolean =>
  cp !== undefined && !blank(String.fromCodePoint(cp)) && !punctuation(cp);

/** The length of the longest run of backticks in `s`, counted by Characters: a backtick with a joiner after it is not one. */
function backticks(s: string): number {
  let longest = 0;
  let r = 0;
  for (const c of chars(s)) {
    r = c === "`" ? r + 1 : 0;
    longest = Math.max(longest, r);
  }
  return longest;
}

type Mark =
  | { k: "link"; url: string }
  | { k: "strike" }
  | { k: "strong" }
  | { k: "em" }
  | { k: "code"; fence: string };

const same = (a: Mark, b: Mark): boolean =>
  a.k === b.k &&
  (a.k === "link" ? a.url === (b as typeof a).url : true) &&
  (a.k === "code" ? a.fence === (b as typeof a).fence : true);

function open(m: Mark): string {
  switch (m.k) {
    case "link":
      return "[";
    case "strike":
      return "~~";
    case "strong":
      return "**";
    case "em":
      return "*";
    case "code":
      return m.fence;
  }
}

const close = (m: Mark): string =>
  m.k === "link" ? `](${m.url.replaceAll(")", "%29")})` : [...open(m)].reverse().join("");

/** Whether the delimiter reads as one only when it flanks the text (CommonMark): not a link's brackets or a code fence. */
const flanks = (m: Mark): boolean => m.k === "strike" || m.k === "strong" || m.k === "em";

/**
 * A link's destination as Swift writes it, `url.absoluteString`: what `linkAddress` gives (percent-encoded, a host in punycode),
 * which it leaves unchanged, so that an encoded address is not encoded twice. What is not a web address stays as it is.
 */
const destination = (url: string): string =>
  /^https?:\/\//i.test(url) ? (linkAddress(url) ?? url) : url;

/** A run's marks in the order they open, so that two runs with the same first marks keep them open between them. */
function marksOfRun(marks: Marks, text: string): Mark[] {
  const out: Mark[] = [];
  if (marks.link) out.push({ k: "link", url: destination(marks.link) });
  if (marks.strike) out.push({ k: "strike" });
  if (marks.code) {
    // A span holding backticks opens with one more than its longest run and a space inside each end; so does one with a space at
    // both ends, which a reader strips one of unless the span is all spaces.
    const longest = backticks(text);
    const cs = chars(text);
    const padded =
      longest > 0 || (cs[0] === " " && cs[cs.length - 1] === " " && cs.some((c) => c !== " "));
    out.push({ k: "code", fence: "`".repeat(longest + 1) + (padded ? " " : "") });
  } else {
    if (marks.strong) out.push({ k: "strong" });
    if (marks.em) out.push({ k: "em" });
  }
  return out;
}

interface Piece {
  readonly string: string;
  /** The Characters of `string`, cut once. */
  readonly cs: readonly string[];
  readonly marks: Mark[];
  readonly code: boolean;
  /** Nothing but blanks, in a run that is not code: it has no delimiter of its own. */
  readonly blanks: boolean;
}

/** The scalar a run puts at one end of its text in the Markdown, which is what the reader looks at: a code span's fence is a backtick. */
const edge = (r: Piece, last: boolean): number | undefined =>
  r.code ? 96 : last ? lastScalar(r.string) : firstScalar(r.string);

/** The marks two neighbours both carry, from the outermost. */
function shared(a: readonly Mark[], b: readonly Mark[]): Mark[] {
  let c = 0;
  while (c < Math.min(a.length, b.length) && same(a[c] as Mark, b[c] as Mark)) c++;
  return a.slice(0, c);
}

/** One paragraph's runs. A mark stays open across the runs that share it; the blanks at the ends of a run stay outside the marks the next run does not share. */
export function inline(blockRuns: readonly Run[]): string {
  const runs: Piece[] = blockRuns.map((r) => {
    const cs = chars(r.text);
    const code = !!r.marks.code;
    return {
      string: r.text,
      cs,
      marks: marksOfRun(r.marks, r.text),
      code,
      blanks: !code && cs.every(blank),
    };
  });
  let out = "";
  let opened: Mark[] = [];
  const move = (wanted: Mark[]): void => {
    const common = shared(opened, wanted).length;
    out +=
      opened.slice(common).reverse().map(close).join("") + wanted.slice(common).map(open).join("");
    opened = wanted;
  };
  /** For each run, the next one that has text (a run of blanks has no delimiter of its own), found once from the end. */
  const following: (number | undefined)[] = new Array(runs.length);
  for (let i = runs.length - 1; i >= 0; i--) {
    const next = runs[i + 1];
    following[i] = next === undefined ? undefined : next.blanks ? following[i + 1] : i + 1;
  }
  const nextText = (index: number): number | undefined => following[index];
  /**
   * The bounds of the part of run `index` that goes inside its marks, `op` being what is open before it. A delimiter next to
   * punctuation reads as one only when a blank or punctuation is on its other side: where a letter is, the punctuation at that
   * end of the run stays outside the mark, and a run of nothing else loses it, with the blank it leaves.
   */
  const bounds = (index: number, op: readonly Mark[]): [number, number] => {
    const r = runs[index] as Piece;
    const cs = r.cs;
    let start = 0;
    let end = cs.length;
    while (start < end && blank(cs[start] as string)) start++;
    while (end > start && blank(cs[end - 1] as string)) end--;
    if (!r.code && start < end) {
      const n = nextText(index);
      const next = n === undefined ? [] : (runs[n] as Piece).marks;
      const before =
        start > 0
          ? lastScalar(cs[start - 1] as string)
          : index > 0
            ? edge(runs[index - 1] as Piece, true)
            : undefined;
      const after =
        end < cs.length
          ? firstScalar(cs[end] as string)
          : index + 1 < runs.length
            ? edge(runs[index + 1] as Piece, false)
            : undefined;
      const opens = r.marks.slice(shared(op, r.marks).length).some(flanks);
      const closes = r.marks.slice(shared(r.marks, next).length).some(flanks);
      if (opens && punctuation(firstScalar(cs[start] as string) as number) && letter(before)) {
        start++;
        while (start < end && blank(cs[start] as string)) start++;
      }
      if (
        closes &&
        start < end &&
        punctuation(lastScalar(cs[end - 1] as string) as number) &&
        letter(after)
      ) {
        end--;
        while (end > start && blank(cs[end - 1] as string)) end--;
      }
    }
    return [start, end];
  };
  /**
   * The marks that stay open after run `index`, which has `op` open: those the next run with text carries. A run whose text all
   * goes outside its marks carries none, so the marks it would keep open for the run after it close before it, not after its
   * blank where they would not read as a closer.
   */
  const kept = (index: number, op: readonly Mark[]): Mark[] => {
    const n = nextText(index);
    if (n === undefined) return [];
    const stay = shared(op, (runs[n] as Piece).marks);
    if ((runs[n] as Piece).code) return stay;
    const [s, e] = bounds(n, stay);
    return s < e ? stay : kept(n, stay);
  };
  runs.forEach((r, index) => {
    const cs = r.cs;
    const [start, end] = bounds(index, opened);
    const lead = cs.slice(0, start).join("");
    const core = cs.slice(start, end).join("");
    const trail = cs.slice(end).join("");
    if (r.code) {
      move(r.marks);
      out += r.string;
    } else if (core === "") {
      move(kept(index, opened));
      out += r.string;
    } else {
      if (lead) move(shared(opened, r.marks));
      out += lead;
      move(r.marks);
      out += core;
      if (trail) move(kept(index, r.marks));
      out += trail;
    }
  });
  move([]);
  return out;
}

const PREFIX: Partial<Record<Block["type"], string>> = {
  h1: "# ",
  h2: "## ",
  h3: "### ",
  bullet: "- ",
  quote: "> ",
};

/**
 * The Markdown of a model: consecutive paragraphs of one block are one group, groups are separated by a blank line. An empty last
 * paragraph is plain, as Swift reads a block past the text's end as none.
 */
export function serialize(d: Doc): string {
  const groups: { type: Block["type"]; blocks: Block[] }[] = [];
  d.blocks.forEach((b, i) => {
    const type = i === d.blocks.length - 1 && lengthOf(b) === 0 ? "p" : b.type;
    const last = groups[groups.length - 1];
    if (last && last.type === type) last.blocks.push(b);
    else groups.push({ type, blocks: [b] });
  });
  return groups
    .map((g) => {
      if (g.type === "code") {
        const lines = g.blocks.map(textOf);
        const fence = "`".repeat(Math.max(3, backticks(lines.join("")) + 1));
        return [fence, ...lines, fence].join("\n");
      }
      return g.blocks
        .map(
          (b, i) => (g.type === "number" ? `${i + 1}. ` : (PREFIX[g.type] ?? "")) + inline(b.runs),
        )
        .join("\n");
    })
    .join("\n\n");
}
