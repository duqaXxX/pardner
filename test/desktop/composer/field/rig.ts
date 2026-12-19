/**
 * What the field's tests share: models written as data, the helpers
 * (`field`, `range`, `selecting`), the seeded generator of the writer oracle, and `wellFormed`, the invariant every step of the
 * fuzz holds (what the renderer of the next unit counts on).
 */
import {
  ATOM,
  type Block,
  type BlockType,
  block,
  boundaries,
  collapsed,
  type Doc,
  doc,
  emptyDoc,
  type FieldState,
  lengthOf,
  type Marks,
  type Pos,
  pos,
  type Run,
  run,
  sel,
  textOf,
} from "../../../../desktop/pages/composer/field/model.ts";
import { serialize } from "../../../../desktop/pages/composer/field/serialize.ts";

export const STRONG: Marks = { strong: true };
export const EM: Marks = { em: true };
export const STRIKE: Marks = { strike: true };
export const CODE: Marks = { code: true };
export const link = (url: string): Marks => ({ link: url });
export const both = (...m: Marks[]): Marks => Object.assign({}, ...m);

export type Piece = readonly [text: string, marks?: Marks];
export type Paragraph = readonly [type: BlockType | null, runs: readonly Piece[]];

/** Each paragraph's block (null is plain) and its runs. */
export function field(paragraphs: readonly Paragraph[]): Doc {
  return doc(
    paragraphs.map(([type, runs]) =>
      block(
        type ?? "p",
        runs.map(([t, m]) => run(t, m)),
      ),
    ),
  );
}

export const textOfDoc = (d: Doc): string => d.blocks.map(textOf).join("\n");
export const md = (st: { doc: Doc }): string => serialize(st.doc);
export const string = (st: { doc: Doc }): string => textOfDoc(st.doc);

export const state = (d: Doc): FieldState => ({ doc: d, sel: sel(pos(0, 0)), pending: null });
export const emptyState = (): FieldState => state(emptyDoc());

/** The position of a global UTF-16 offset of the text (line ends count one), as an `NSRange` location. */
export function at(d: Doc, offset: number): Pos {
  let g = offset;
  for (let b = 0; b < d.blocks.length; b++) {
    const len = lengthOf(d.blocks[b] as Block);
    if (g <= len) return pos(b, g);
    g -= len + 1;
  }
  const last = d.blocks.length - 1;
  return pos(last, lengthOf(d.blocks[last] as Block));
}

export function range(st: FieldState, location: number, length = 0): FieldState {
  return { ...st, sel: sel(at(st.doc, location), at(st.doc, location + length)), pending: null };
}

/** The selection of the first occurrence of `sub` in the text. */
export function selecting(st: FieldState, sub: string): FieldState {
  return range(st, textOfDoc(st.doc).indexOf(sub), sub.length);
}

export function endOf(st: FieldState): FieldState {
  const last = st.doc.blocks.length - 1;
  return { ...st, sel: sel(pos(last, lengthOf(st.doc.blocks[last] as Block))), pending: null };
}

/** The generator of the writer oracle: 64-bit, taking the bits above the 33rd. */
export function lcg(start: bigint): (count: number) => number {
  let seed = start;
  const MASK = (1n << 64n) - 1n;
  return (count) => {
    seed = (seed * 6364136223846793005n + 1442695040888963407n) & MASK;
    return Number((seed >> 33n) % BigInt(count));
  };
}

/**
 * What every model of the field is, after any step: at least one block, a known type, runs with text (an atom's is one U+FFFC and
 * only an atom's), no line end in a run, neighbouring runs with other marks, marks with no false value and a link that is not
 * empty, and a selection on grapheme boundaries inside the document. The list is empty when it holds.
 */
export function wellFormed(st: FieldState): string[] {
  const out: string[] = [];
  const types = new Set(["p", "h1", "h2", "h3", "bullet", "number", "quote", "code"]);
  if (st.doc.blocks.length === 0) out.push("no block");
  st.doc.blocks.forEach((b, i) => {
    if (!types.has(b.type)) out.push(`block ${i}: type ${b.type}`);
    let previous: Run | undefined;
    for (const r of b.runs) {
      if (r.text === "") out.push(`block ${i}: an empty run`);
      if (r.text.includes("\n") || r.text.includes("\r"))
        out.push(`block ${i}: a line end in a run`);
      if (r.atom !== undefined) {
        if (r.text !== ATOM) out.push(`block ${i}: an atom with text ${JSON.stringify(r.text)}`);
      } else if (r.text.includes(ATOM)) out.push(`block ${i}: U+FFFC outside an atom`);
      for (const [k, v] of Object.entries(r.marks)) {
        if (v === false || v === undefined || v === "")
          out.push(`block ${i}: mark ${k}=${String(v)}`);
      }
      if (
        previous &&
        previous.atom === undefined &&
        r.atom === undefined &&
        JSON.stringify(previous.marks) === JSON.stringify(r.marks)
      ) {
        out.push(`block ${i}: two neighbours with the same marks`);
      }
      previous = r;
    }
  });
  for (const p of [st.sel.a, st.sel.f]) {
    const b = st.doc.blocks[p.b];
    if (!b) {
      out.push(`selection in block ${p.b}`);
      continue;
    }
    if (!boundaries(textOf(b)).includes(p.o))
      out.push(`selection at ${p.b}:${p.o} is not a boundary`);
  }
  return out;
}

export { collapsed };

/** `text` with each `[U+XXXX]` the message view writes in code back as the code point it stands for. No piece of a test holds those words. */
export const unmarked = (text: string): string =>
  text.replace(/\[U\+([0-9A-F]{4,6})\]/g, (_, hex) =>
    String.fromCodePoint(Number.parseInt(hex, 16)),
  );
