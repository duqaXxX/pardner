/**
 * The field's operations (port of probe C's `c-ops`): each takes the state `{doc, sel, pending}` and gives a new one, by the
 * rules Swift's field follows (`ComposerFormatting.swift`, `doCommandBy` of `ComposerView.swift`, and NSTextView's own newline
 * and delete under them). Pure: the page decides which key or event calls which.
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
  type FieldState,
  lengthOf,
  type MarkName,
  type Marks,
  mapMarks,
  marksAt,
  marksOf,
  nextGrapheme,
  nextWord,
  ordered,
  type Pos,
  pos,
  prevGrapheme,
  prevWord,
  type Run,
  run,
  type Selection,
  sel,
  slice,
  textOf,
  withoutLink,
} from "./model.ts";

const NONE = marksOf({});
const LISTISH = new Set<BlockType>(["bullet", "number", "quote"]);
const HEADING = new Set<BlockType>(["h1", "h2", "h3"]);
const MARK_NAMES: readonly MarkName[] = ["strong", "em", "strike", "code"];

/** Blocks `from` to `to` of `d` replaced by `blocks`; the others stay the same objects. */
function replace(d: Doc, from: number, to: number, blocks: readonly Block[]): Doc {
  return doc([...d.blocks.slice(0, from), ...blocks, ...d.blocks.slice(to + 1)]);
}

const blockAt = (d: Doc, i: number): Block => d.blocks[i] as Block;

/**
 * `p` moved forward to the next grapheme boundary of its block. An edit can join a cluster to what stands next to it (typed text
 * before a combining mark or a joiner), and the caret then sits after the whole cluster, where typing goes on.
 */
function settled(d: Doc, p: Pos): Pos {
  const stops = boundaries(textOf(blockAt(d, p.b)));
  return stops.includes(p.o) ? p : pos(p.b, stops.find((x) => x > p.o) ?? p.o);
}

/**
 * What typed text carries: the tool's or the line end's choice, else the marks of the character before the caret (of the first
 * one at a line's start), never a link.
 */
export function typingMarks(st: FieldState): Marks {
  if (st.pending) return st.pending;
  const p = st.sel.f;
  const b = blockAt(st.doc, p.b);
  if (p.o > 0) return withoutLink(marksAt(b, p.o - 1) ?? NONE);
  if (lengthOf(b) > 0) return withoutLink(marksAt(b, 0) ?? NONE);
  return NONE;
}

/** What text or a chip that replaces a selection carries: the marks at the selection's start, never the pending ones nor a link. */
function replacedMarks(st: FieldState, S: Pos): Marks {
  return withoutLink(
    marksAt(blockAt(st.doc, S.b), S.o) ?? typingMarks({ ...st, sel: sel(S), pending: null }),
  );
}

/**
 * Deletes from S to E (S before E). The joined paragraph's block is the one Swift reads at its first character: the first block's
 * when text of it is left, else the last block's when text of it is left or its line end stays, else the first's. What follows is
 * typed with the marks of the first deleted character, as NSTextView keeps them (measured on macOS 27, 2026-12-09).
 */
export function deleteRange(st: FieldState, S: Pos, E: Pos): FieldState {
  const d = st.doc;
  const first = blockAt(d, S.b);
  const last = blockAt(d, E.b);
  const lastLen = lengthOf(last);
  const type =
    S.o > 0 ? first.type : E.o < lastLen || E.b < d.blocks.length - 1 ? last.type : first.type;
  const joined = block(type, [...slice(first, 0, S.o), ...slice(last, E.o, lastLen)]);
  const pending =
    S.o < lengthOf(first) && (S.b < E.b || S.o < E.o)
      ? withoutLink(marksAt(first, S.o) ?? NONE)
      : null;
  const out = replace(d, S.b, E.b, [joined]);
  return { doc: out, sel: sel(settled(out, pos(S.b, S.o))), pending };
}

function insertAt(d: Doc, p: Pos, runs: readonly Run[]): Doc {
  const b = blockAt(d, p.b);
  return replace(d, p.b, p.b, [
    block(b.type, [...slice(b, 0, p.o), ...runs, ...slice(b, p.o, lengthOf(b))]),
  ]);
}

function split(d: Doc, p: Pos, t1: BlockType, t2: BlockType): Doc {
  const b = blockAt(d, p.b);
  return replace(d, p.b, p.b, [block(t1, slice(b, 0, p.o)), block(t2, slice(b, p.o, lengthOf(b)))]);
}

/**
 * Text typed, pasted or dropped: a line end in it (LF, CR, CRLF) starts a paragraph of the same block (Swift's paste); U+2028,
 * U+2029, U+0085, a vertical tab and a form feed stay in the block, as NSTextView keeps them and Swift's paragraphs split on LF
 * alone (measured on macOS 27, 2026-12-09; a CR cannot stay in a run, and Markdown reads it as a line end). U+FFFC is dropped, so
 * that only a chip makes an atom. `opts.marks` overrides what the text carries.
 */
export function insertText(st: FieldState, text: string, opts: { marks?: Marks } = {}): FieldState {
  const clean = text.replace(/\r\n?/g, "\n").replaceAll(ATOM, "");
  if (clean === "" && collapsed(st.sel)) return st;
  let s = st;
  let marks: Marks;
  if (!collapsed(st.sel)) {
    const [S, E] = ordered(st.sel);
    marks = opts.marks ?? replacedMarks(st, S);
    s = deleteRange(st, S, E);
  } else marks = opts.marks ?? typingMarks(st);
  // Every block the text makes is built first and put in with one replace: a block at a time would copy the whole document for each
  // line (a paste of 20,000 lines took 7.3 s).
  const pieces = clean.split("\n");
  const last = pieces.length - 1;
  const at = s.sel.f;
  const line = blockAt(s.doc, at.b);
  const head = slice(line, 0, at.o);
  const tail = slice(line, at.o, lengthOf(line));
  const blocks = pieces.map((piece, i) =>
    block(line.type, [
      ...(i === 0 ? head : []),
      ...(piece ? [run(piece, marks)] : []),
      ...(i === last ? tail : []),
    ]),
  );
  const d = replace(s.doc, at.b, at.b, blocks);
  const p = pos(at.b + last, (last === 0 ? at.o : 0) + (pieces[last] as string).length);
  return { doc: d, sel: sel(settled(d, p)), pending: clean === "" ? s.pending : null };
}

/** A chip at the caret: one U+FFFC with its id, the typing marks on it; a selection is replaced. */
export function insertAtom(st: FieldState, id: string): FieldState {
  let s = st;
  let marks: Marks;
  if (!collapsed(st.sel)) {
    const [S, E] = ordered(st.sel);
    marks = replacedMarks(st, S);
    s = deleteRange(st, S, E);
  } else marks = typingMarks(st);
  const p = s.sel.f;
  const out = insertAt(s.doc, p, [run(ATOM, marks, id)]);
  return { doc: out, sel: sel(settled(out, pos(p.b, p.o + 1))), pending: null };
}

/** Return in the window, Shift-Return anywhere: `insertLineInBlock`, else the field's own newline, which carries the block on. */
export function newline(st: FieldState): FieldState {
  const d = st.doc;
  if (!collapsed(st.sel)) {
    const [S, E] = ordered(st.sel);
    const first = blockAt(d, S.b);
    const last = blockAt(d, E.b);
    const second = E.o < lengthOf(last) || E.b < d.blocks.length - 1 ? last.type : first.type;
    const pending =
      S.o < lengthOf(first)
        ? withoutLink(marksAt(first, S.o) ?? NONE)
        : typingMarks({ ...st, sel: sel(S), pending: null });
    const blocks = [
      block(first.type, slice(first, 0, S.o)),
      block(second, slice(last, E.o, lengthOf(last))),
    ];
    return { doc: replace(d, S.b, E.b, blocks), sel: sel(pos(S.b + 1, 0)), pending };
  }
  const p = st.sel.f;
  const b = blockAt(d, p.b);
  const len = lengthOf(b);
  if (LISTISH.has(b.type) && len === 0) {
    return { doc: replace(d, p.b, p.b, [block("p", b.runs)]), sel: st.sel, pending: st.pending };
  }
  if (HEADING.has(b.type) && p.o === len) {
    return { doc: split(d, p, b.type, "p"), sel: sel(pos(p.b + 1, 0)), pending: NONE };
  }
  return { doc: split(d, p, b.type, b.type), sel: sel(pos(p.b + 1, 0)), pending: typingMarks(st) };
}

/** Backspace by a character, a word or to the line's start; at a line's start it joins the line above. */
export function deleteBackward(
  st: FieldState,
  unit: "char" | "word" | "line" = "char",
): FieldState {
  if (!collapsed(st.sel)) return deleteRange(st, ...ordered(st.sel));
  const p = st.sel.f;
  const text = textOf(blockAt(st.doc, p.b));
  if (p.o > 0) {
    const from =
      unit === "char" ? prevGrapheme(text, p.o) : unit === "word" ? prevWord(text, p.o) : 0;
    return deleteRange(st, pos(p.b, from), p);
  }
  if (p.b > 0) return deleteRange(st, pos(p.b - 1, lengthOf(blockAt(st.doc, p.b - 1))), p);
  return st;
}

/** Delete by a character, a word or to the line's end; at a line's end it joins the next line. */
export function deleteForward(st: FieldState, unit: "char" | "word" | "line" = "char"): FieldState {
  if (!collapsed(st.sel)) return deleteRange(st, ...ordered(st.sel));
  const p = st.sel.f;
  const text = textOf(blockAt(st.doc, p.b));
  if (p.o < text.length) {
    const to =
      unit === "char"
        ? nextGrapheme(text, p.o)
        : unit === "word"
          ? nextWord(text, p.o)
          : text.length;
    return deleteRange(st, p, pos(p.b, to));
  }
  if (p.b < st.doc.blocks.length - 1) return deleteRange(st, p, pos(p.b + 1, 0));
  return st;
}

/** Each block's part of a selection, as [index, start, end]. */
function parts(d: Doc, S: Pos, E: Pos): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = S.b; i <= E.b; i++) {
    out.push([i, i === S.b ? S.o : 0, i === E.b ? E.o : lengthOf(blockAt(d, i))]);
  }
  return out;
}

function carriesAll(d: Doc, S: Pos, E: Pos, test: (m: Marks) => boolean): boolean {
  let any = false;
  for (const [i, s, e] of parts(d, S, E)) {
    for (const r of slice(blockAt(d, i), s, e)) {
      any = true;
      if (!test(r.marks)) return false;
    }
  }
  return any;
}

function carriesAny(d: Doc, S: Pos, E: Pos, test: (m: Marks) => boolean): boolean {
  for (const [i, s, e] of parts(d, S, E)) {
    for (const r of slice(blockAt(d, i), s, e)) if (test(r.marks)) return true;
  }
  return false;
}

/** Bold, italic, strike, code: on the selection, or on what is typed next at a caret. */
export function toggleMark(st: FieldState, name: MarkName): FieldState {
  if (collapsed(st.sel)) {
    const tm = typingMarks(st);
    return { ...st, pending: marksOf({ ...tm, [name]: !tm[name] }) };
  }
  const [S, E] = ordered(st.sel);
  const all = carriesAll(st.doc, S, E, (m) => !!m[name]);
  let d = st.doc;
  for (const [i, s, e] of parts(d, S, E)) {
    d = replace(d, i, i, [mapMarks(blockAt(d, i), s, e, (m) => marksOf({ ...m, [name]: !all }))]);
  }
  return { doc: d, sel: st.sel, pending: null };
}

/** The offset of `p` in the text with a line end after each block, as the `NSRange`s of Swift count. */
function globalOf(d: Doc, p: Pos): number {
  let g = 0;
  for (let i = 0; i < p.b; i++) g += lengthOf(blockAt(d, i)) + 1;
  return g + p.o;
}

/** The paragraphs a selection touches, as `ComposerTextView.touched()` counts them. */
export function touched(d: Doc, s: Selection): number[] {
  const [S, E] = ordered(s);
  const sG = globalOf(d, S);
  const eG = globalOf(d, E);
  const out: number[] = [];
  let loc = 0;
  d.blocks.forEach((b, i) => {
    const len = lengthOf(b);
    const upper = loc + len;
    const hit =
      sG === eG
        ? loc <= sG && sG <= upper
        : loc < eG && sG <= upper && !(len > 0 && sG === upper && eG - sG > 1);
    if (hit) out.push(i);
    loc = upper + 1;
  });
  return out;
}

/** A block tool: every touched paragraph takes `type`, or plain when all already have it ("p" is Normal). */
export function setBlock(st: FieldState, type: BlockType): FieldState {
  const list = touched(st.doc, st.sel);
  const target = list.every((i) => blockAt(st.doc, i).type === type) ? "p" : type;
  let d = st.doc;
  for (const i of list) d = replace(d, i, i, [block(target, blockAt(d, i).runs)]);
  return { doc: d, sel: st.sel, pending: st.pending };
}

/** Characters of an address's authority that Foundation's `URL(string:)` accepts: it refuses the rest (a backslash, `^`, `|`). */
const AUTHORITY = /^[A-Za-z0-9\-._~%!$&'()*+,;=:@[\]]*$/;
/** What it leaves as typed in the path, the query and the fragment, each on its own: a character outside this set, or a `%` not followed by two hex digits, makes it encode that part's every one, `%` included. */
const NOT_ALLOWED = /%(?![0-9A-Fa-f]{2})|[^A-Za-z0-9\-._~:/?@!$&'()*+,;=%]/u;
const ENCODED = /[^A-Za-z0-9\-._~:/?@!$&'()*+,;=]/gu;
const encoded = (part: string): string =>
  NOT_ALLOWED.test(part) ? part.replace(ENCODED, (c) => encodeURIComponent(c)) : part;

/** Foundation's `whitespacesAndNewlines`: the Z categories, U+0009 to U+000D and U+0085; not JS's `trim`, which keeps NEL and drops the BOM. */
const FOUNDATION_BLANKS = /^[\p{Z}\t\n\v\f\r\u0085]+|[\p{Z}\t\n\v\f\r\u0085]+$/gu;

/**
 * `ComposerFormat.address`: http or https with a host, nothing else (no `javascript:`, no `mailto:`); a bare host takes
 * `https://`. The address is given as Foundation's `URL(string:)` writes it, which is what Swift links: characters it does not
 * allow after the host are percent-encoded, a host that is not ASCII is punycode, and an authority with a backslash or none is
 * refused. Null when it is no link. Not as Swift: a port past 65535 is refused here, and a zero-width space after
 * the host is encoded where Swift drops it, and a BOM before the host is dropped by the URL parser where Foundation keeps it.
 */
export function linkAddress(typed: string): string | null {
  const t = typed.replace(FOUNDATION_BLANKS, "");
  const s = t.includes("://") ? t : `https://${t}`;
  // `new URL` drops a tab or a line end inside the scheme, which Foundation refuses: the typed text itself must start with it.
  if (!/^https?:\/\//i.test(s)) return null;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname) return null;
  const at = s.indexOf("://") + 3;
  const end = s.slice(at).search(/[/?#]/u);
  const authority = end < 0 ? s.slice(at) : s.slice(at, at + end);
  const rest = end < 0 ? "" : s.slice(at + end);
  if (authority === "" || /[\p{Cc} ]/u.test(authority)) return null;
  let host = authority;
  if (/\P{ASCII}/u.test(authority)) {
    const user = u.username ? `${u.username}${u.password ? `:${u.password}` : ""}@` : "";
    host = user + u.host;
  }
  if (!AUTHORITY.test(host)) return null;
  try {
    const hash = rest.indexOf("#");
    const beforeHash = hash < 0 ? rest : rest.slice(0, hash);
    const mark = beforeHash.indexOf("?");
    const path = mark < 0 ? beforeHash : beforeHash.slice(0, mark);
    const query = mark < 0 ? "" : `?${encoded(beforeHash.slice(mark + 1))}`;
    const fragment = hash < 0 ? "" : `#${encoded(rest.slice(hash + 1))}`;
    return s.slice(0, at) + host + encoded(path) + query + fragment;
  } catch {
    return null;
  }
}

/**
 * Links `url` (already through `linkAddress`) on the selection; at a caret the address is typed as its own link; a null `url`
 * takes the link away: on the selection, or at a caret the whole link that ends at it (the one the row shows).
 */
export function setLink(st: FieldState, url: string | null): FieldState {
  const d = st.doc;
  if (collapsed(st.sel)) {
    const p = st.sel.f;
    if (url) return insertText(st, url, { marks: marksOf({ ...typingMarks(st), link: url }) });
    const b = blockAt(d, p.b);
    const link = p.o > 0 ? marksAt(b, p.o - 1)?.link : undefined;
    if (!link) return st;
    let start = p.o - 1;
    while (start > 0 && marksAt(b, start - 1)?.link === link) start--;
    let end = p.o;
    while (marksAt(b, end)?.link === link) end++;
    return {
      doc: replace(d, p.b, p.b, [mapMarks(b, start, end, withoutLink)]),
      sel: st.sel,
      pending: st.pending,
    };
  }
  const [S, E] = ordered(st.sel);
  let out = d;
  for (const [i, s, e] of parts(d, S, E)) {
    out = replace(out, i, i, [
      mapMarks(blockAt(out, i), s, e, (m) => (url ? marksOf({ ...m, link: url }) : withoutLink(m))),
    ]);
  }
  return { doc: out, sel: st.sel, pending: null };
}

export function selectAll(st: FieldState): FieldState {
  const n = st.doc.blocks.length;
  return {
    ...st,
    sel: sel(pos(0, 0), pos(n - 1, lengthOf(blockAt(st.doc, n - 1)))),
    pending: null,
  };
}

/** What the row shows as on: the typing marks at a caret, the marks all through a selection, the caret's block. */
export function active(st: FieldState): Set<string> {
  const out = new Set<string>();
  if (collapsed(st.sel)) {
    const tm = typingMarks(st);
    for (const k of MARK_NAMES) if (tm[k]) out.add(k);
    const p = st.sel.f;
    if (p.o > 0 && marksAt(blockAt(st.doc, p.b), p.o - 1)?.link) out.add("link");
  } else {
    const [S, E] = ordered(st.sel);
    for (const k of MARK_NAMES) if (carriesAll(st.doc, S, E, (m) => !!m[k])) out.add(k);
    if (carriesAny(st.doc, S, E, (m) => !!m.link)) out.add("link");
  }
  out.add(`block:${blockAt(st.doc, ordered(st.sel)[0].b).type}`);
  return out;
}
