/**
 * The composer field's document (plan 12.6, port of probe C's `c-model`). A block is one
 * paragraph (what stands between two line ends) with its block type; its text is runs that carry marks. Everything is frozen and an edit makes new objects, so a snapshot for undo is the document
 * itself and the renderer tells a changed block by identity. Pure: no DOM, no Node API.
 */

export type BlockType = "p" | "h1" | "h2" | "h3" | "bullet" | "number" | "quote" | "code";
export type MarkName = "strong" | "em" | "strike" | "code";

/** The marks of a run: a flag is present only when it is on, and a link holds its address. */
export interface Marks {
  readonly strong?: true;
  readonly em?: true;
  readonly strike?: true;
  readonly code?: true;
  readonly link?: string;
}

export interface Run {
  readonly text: string;
  readonly marks: Marks;
}

export interface Block {
  readonly type: BlockType;
  readonly runs: readonly Run[];
}

export interface Doc {
  readonly blocks: readonly Block[];
}

/** A point of the text: block `b`, UTF-16 offset `o` in the block's text. */
export interface Pos {
  readonly b: number;
  readonly o: number;
}

/**
 * Where a mention is made: the caret's block, that block's text with every inline-code character written U+FFFC (one for each UTF-16 unit), and the caret's offset in it. A `@` in code is no mention, so the model never reads the code's own characters.
 */
export interface Caret {
  readonly block: number;
  readonly line: string;
  readonly offset: number;
}

/** `a` is where the selection began, `f` where its focus is. */
export interface Selection {
  readonly a: Pos;
  readonly f: Pos;
}

/**
 * What an operation takes and gives. `pending` is the typing attributes when a tool or a line end set them; null means
 * "read them at the caret".
 */
export interface FieldState {
  readonly doc: Doc;
  readonly sel: Selection;
  readonly pending: Marks | null;
}

/** The code point that stands for each character of an inline code in `Caret.line` (`neutralText`), so that the bot list reads no `@` inside a code. It is also the character the field drops from typed or pasted text (`insertText`, `pasted`). */
export const ATOM = "￼";

const NO_MARKS: Marks = Object.freeze({});

/** `m` as a frozen object with only the marks that are on. */
export function marksOf(
  m: Partial<Record<MarkName, boolean | undefined>> & { link?: string },
): Marks {
  const out: { strong?: true; em?: true; strike?: true; code?: true; link?: string } = {};
  if (m.strong) out.strong = true;
  if (m.em) out.em = true;
  if (m.strike) out.strike = true;
  if (m.code) out.code = true;
  if (m.link) out.link = m.link;
  return Object.keys(out).length === 0 ? NO_MARKS : Object.freeze(out);
}

export function sameMarks(a: Marks, b: Marks): boolean {
  return (
    !!a.strong === !!b.strong &&
    !!a.em === !!b.em &&
    !!a.strike === !!b.strike &&
    !!a.code === !!b.code &&
    (a.link ?? null) === (b.link ?? null)
  );
}

export function withoutLink(m: Marks): Marks {
  if (!m.link) return m;
  const { link: _link, ...rest } = m;
  return marksOf(rest);
}

export function run(text: string, marks: Marks = NO_MARKS): Run {
  return Object.freeze({ text, marks: marksOf(marks) });
}

/** A block with its runs normalised: no empty run, neighbours with the same marks joined. */
export function block(type: BlockType, runs: readonly Run[]): Block {
  const out: Run[] = [];
  for (const r of runs) {
    if (r.text === "") continue;
    const last = out[out.length - 1];
    if (last && sameMarks(last.marks, r.marks))
      out[out.length - 1] = run(last.text + r.text, last.marks);
    else out.push(run(r.text, r.marks));
  }
  return Object.freeze({ type, runs: Object.freeze(out) });
}

/** A document of at least one block: the empty field holds one empty plain paragraph. */
export function doc(blocks: readonly Block[]): Doc {
  return Object.freeze({ blocks: Object.freeze(blocks.length ? [...blocks] : [block("p", [])]) });
}

export const emptyDoc = (): Doc => doc([block("p", [])]);

export function textOf(b: Block): string {
  let s = "";
  for (const r of b.runs) s += r.text;
  return s;
}

/** The text of `b` with each character of an inline code written U+FFFC, one for each UTF-16 unit. */
export function neutralText(b: Block): string {
  let s = "";
  for (const r of b.runs) s += r.marks.code ? ATOM.repeat(r.text.length) : r.text;
  return s;
}

export function lengthOf(b: Block): number {
  let n = 0;
  for (const r of b.runs) n += r.text.length;
  return n;
}

/** The runs of `b` between two offsets (UTF-16 units). */
export function slice(b: Block, start: number, end: number): Run[] {
  const out: Run[] = [];
  let at = 0;
  for (const r of b.runs) {
    const s = at;
    const e = at + r.text.length;
    at = e;
    if (e <= start || s >= end) continue;
    out.push(run(r.text.slice(Math.max(0, start - s), Math.min(r.text.length, end - s)), r.marks));
  }
  return out;
}

/** The marks of the character at `i`, or undefined past the end. */
export function marksAt(b: Block, i: number): Marks | undefined {
  let at = 0;
  for (const r of b.runs) {
    if (i < at + r.text.length) return r.marks;
    at += r.text.length;
  }
  return undefined;
}

/** `b` with every run between two offsets given the marks `f` makes of its own. */
export function mapMarks(b: Block, start: number, end: number, f: (m: Marks) => Marks): Block {
  return block(b.type, [
    ...slice(b, 0, start),
    ...slice(b, start, end).map((r) => run(r.text, f(r.marks))),
    ...slice(b, end, lengthOf(b)),
  ]);
}

export const pos = (b: number, o: number): Pos => Object.freeze({ b, o });
export const samePos = (p: Pos, q: Pos): boolean => p.b === q.b && p.o === q.o;
export const sel = (a: Pos, f: Pos = a): Selection => Object.freeze({ a, f });
export const collapsed = (s: Selection): boolean => samePos(s.a, s.f);
export const sameSel = (s: Selection, t: Selection): boolean =>
  samePos(s.a, t.a) && samePos(s.f, t.f);

const cmp = (p: Pos, q: Pos): number => (p.b !== q.b ? p.b - q.b : p.o - q.o);

/** The two ends of a selection, the earlier first. */
export function ordered(s: Selection): [Pos, Pos] {
  return cmp(s.a, s.f) <= 0 ? [s.a, s.f] : [s.f, s.a];
}

const GRAPHEMES = new Intl.Segmenter("en", { granularity: "grapheme" });
const WORDS = new Intl.Segmenter("en", { granularity: "word" });

/** The grapheme boundaries of a text, 0 and its length included. */
export function boundaries(text: string): number[] {
  const out: number[] = [];
  for (const s of GRAPHEMES.segment(text)) out.push(s.index);
  out.push(text.length);
  return out;
}

/** `p` inside the document and moved back to a grapheme boundary of its block. */
export function clamp(d: Doc, p: Pos): Pos {
  const b = Math.max(0, Math.min(d.blocks.length - 1, p.b));
  const text = textOf(d.blocks[b] as Block);
  let o = Math.max(0, Math.min(text.length, p.b > b ? text.length : p.b < b ? 0 : p.o));
  const stops = boundaries(text);
  if (!stops.includes(o)) o = stops.filter((x) => x < o).pop() ?? 0;
  return pos(b, o);
}

export function prevGrapheme(text: string, o: number): number {
  return (
    boundaries(text)
      .filter((x) => x < o)
      .pop() ?? 0
  );
}

export function nextGrapheme(text: string, o: number): number {
  return boundaries(text).find((x) => x > o) ?? text.length;
}

/**
 * What a delete by word takes as a word: a word of the text, and a symbol (an emoji, `€`, `~`) on its own, which NSTextView
 * does too (measured on macOS 27 with `deleteWordBackward` and `deleteWordForward`, 2026-12-09); blanks and punctuation are only
 * skipped. The engine gives the range of a word delete when it can: this is the fallback.
 */
function isUnit(s: Intl.SegmentData): boolean {
  return !!s.isWordLike || /\p{S}/u.test(s.segment);
}

export function prevWord(text: string, o: number): number {
  let start = 0;
  for (const s of WORDS.segment(text)) if (isUnit(s) && s.index < o) start = s.index;
  return start;
}

export function nextWord(text: string, o: number): number {
  for (const s of WORDS.segment(text)) {
    if (isUnit(s) && s.index + s.segment.length > o) return s.index + s.segment.length;
  }
  return text.length;
}

export function sameBlock(x: Block, y: Block): boolean {
  if (x === y) return true;
  if (x.type !== y.type || x.runs.length !== y.runs.length) return false;
  return x.runs.every((r, i) => {
    const q = y.runs[i] as Run;
    return r.text === q.text && sameMarks(r.marks, q.marks);
  });
}

export function sameDoc(x: Doc, y: Doc): boolean {
  return (
    x.blocks.length === y.blocks.length &&
    x.blocks.every((b, i) => sameBlock(b, y.blocks[i] as Block))
  );
}
