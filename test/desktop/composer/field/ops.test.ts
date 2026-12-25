/**
 * The field's operations, by the rules of a macOS text field (what
 * NSTextView does): what typed text carries, the deletes, Return and Shift-Return, the tools, the links, the chips.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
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
  marksOf,
  ordered,
  type Pos,
  pos,
  run,
  sel,
  slice,
  textOf,
  withoutLink,
} from "../../../../app/pages/composer/field/model.ts";
import * as ops from "../../../../app/pages/composer/field/ops.ts";
import { lcg } from "../../../support/lcg.ts";
import { linear } from "../../../support/linear-time.ts";
import {
  both,
  emptyState,
  endOf,
  field,
  link,
  md,
  range,
  STRONG,
  selectAll,
  selecting,
  state,
  string,
  wellFormed,
} from "./rig.ts";

const caret = (st: FieldState, b: number, o: number): FieldState => ({
  ...st,
  sel: sel(pos(b, o)),
  pending: null,
});
const types = (st: FieldState): string => st.doc.blocks.map((b) => b.type).join(",");

// ---- what typed text carries

test("typed text carries the marks of the character before the caret, and never a link", () => {
  const start = state(
    field([[null, [["a "], ["bold", both(STRONG, link("https://example.com"))]]]]),
  );
  const st = ops.insertText(endOf(start), "x");
  const last = st.doc.blocks[0]?.runs.at(-1);
  assert.deepEqual([last?.text, last?.marks], ["x", { strong: true }]);
  assert.deepEqual(wellFormed(st), []);
});

test("at the start of a line typed text takes the first character's marks, and in an empty line none", () => {
  const start = state(
    field([
      [null, [["bold", STRONG]]],
      [null, []],
    ]),
  );
  assert.equal(md(ops.insertText(caret(start, 0, 0), "x")), "**xbold**\n");
  assert.equal(md(ops.insertText(caret(start, 1, 0), "x")), "**bold**\nx");
});

test("a typed text replaces the selection and takes the marks of its first character", () => {
  const start = state(field([[null, [["one "], ["two", STRONG], [" three"]]]]));
  assert.equal(md(ops.insertText(selecting(start, "two"), "2")), "one **2** three");
});

test("a line end in typed text starts a paragraph of the same block, and CRLF is one line end", () => {
  const st = ops.insertText(caret(state(field([["bullet", [["ab"]]]])), 0, 1), "x\r\ny\rz");
  assert.deepEqual([string(st), types(st)], ["ax\ny\nzb", "bullet,bullet,bullet"]);
});

test("an empty text at a caret changes nothing, and the state is the same object", () => {
  const st = emptyState();
  assert.equal(ops.insertText(st, ""), st);
});

test("an empty text over a selection deletes it", () => {
  const st = ops.insertText(selecting(state(field([[null, [["one two"]]]])), "one "), "");
  assert.equal(string(st), "two");
});

// ---- deletes

test("Backspace deletes a whole grapheme: a family emoji, a letter with its accent, a flag", () => {
  for (const text of ["a👨‍👩‍👧", "aé", "a🇮🇹"]) {
    const st = ops.deleteBackward(endOf(state(field([[null, [[text]]]]))));
    assert.equal(string(st), "a", JSON.stringify(text));
  }
});

test("Delete deletes a whole grapheme forward", () => {
  const st = ops.deleteForward(caret(state(field([[null, [["👨‍👩‍👧b"]]]])), 0, 0));
  assert.equal(string(st), "b");
});

test("Backspace at the start of the document and Delete at its end change nothing", () => {
  const st = state(field([[null, [["a"]]]]));
  assert.equal(ops.deleteBackward(st), st);
  const end = endOf(st);
  assert.equal(ops.deleteForward(end), end);
});

test("Backspace at a line's start joins it to the line above, Delete at a line's end joins the next", () => {
  const st = state(
    field([
      [null, [["one"]]],
      [null, [["two"]]],
    ]),
  );
  assert.equal(string(ops.deleteBackward(caret(st, 1, 0))), "onetwo");
  assert.equal(string(ops.deleteForward(caret(st, 0, 3))), "onetwo");
});

test("a delete by word, to the line's start and to its end", () => {
  const st = state(field([[null, [["one two three"]]]]));
  assert.equal(string(ops.deleteBackward(caret(st, 0, 7), "word")), "one  three");
  assert.equal(string(ops.deleteBackward(caret(st, 0, 7), "line")), " three");
  assert.equal(string(ops.deleteForward(caret(st, 0, 4), "word")), "one  three");
  assert.equal(string(ops.deleteForward(caret(st, 0, 4), "line")), "one ");
});

test("a delete with a selection takes the selection, whatever the unit", () => {
  const st = selecting(state(field([[null, [["one two three"]]]])), "two");
  for (const unit of ["char", "word", "line"] as const) {
    assert.equal(string(ops.deleteBackward(st, unit)), "one  three");
    assert.equal(string(ops.deleteForward(st, unit)), "one  three");
  }
});

test("a delete across blocks joins the two ends", () => {
  const st = range(
    state(
      field([
        [null, [["one"]]],
        [null, [["two"]]],
        [null, [["three"]]],
      ]),
    ),
    2,
    8,
  );
  assert.deepEqual(
    [string(ops.deleteBackward(st)), ops.deleteBackward(st).doc.blocks.length],
    ["onree", 1],
  );
});

test("what is deleted leaves its marks for what is typed next, as NSTextView keeps them", () => {
  const st = ops.deleteBackward(
    selecting(state(field([[null, [["a "], ["bc", STRONG], [" d"]]]])), "bc"),
  );
  assert.equal(md(ops.insertText(st, "x")), "a **x** d");
});

// ---- Return and Shift-Return

test("Return in a list carries the item on, and on an empty item ends the list", () => {
  for (const type of ["bullet", "number", "quote"] as const) {
    const one = ops.newline(endOf(state(field([[type, [["a"]]]]))));
    assert.equal(types(one), `${type},${type}`);
    const two = ops.newline(one);
    assert.equal(types(two), `${type},p`);
    assert.deepEqual([two.sel.f.b, two.sel.f.o], [1, 0]);
  }
});

test("Return in a code block adds a line and never leaves it, also on an empty line", () => {
  let st = ops.newline(endOf(state(field([["code", [["a"]]]]))));
  st = ops.newline(st);
  st = ops.insertText(st, "out");
  assert.equal(md(st), "```\na\n\nout\n```");
});

test("Return at the end of a heading starts a plain line, in its middle splits it in two headings", () => {
  const end = ops.insertText(ops.newline(endOf(state(field([["h2", [["Title"]]]])))), "x");
  assert.equal(md(end), "## Title\n\nx");
  const middle = ops.newline(caret(state(field([["h2", [["Title"]]]])), 0, 2));
  assert.equal(md(middle), "## Ti\n## tle");
});

test("Return after a heading does not carry the heading's marks to the plain line", () => {
  const st = ops.insertText(ops.newline(endOf(state(field([["h1", [["T", STRONG]]]])))), "x");
  assert.equal(md(st), "# **T**\n\nx");
});

test("Return carries the typing marks to the next line, a mark toggled at the caret before it included", () => {
  const st = ops.insertText(
    ops.newline(ops.toggleMark(endOf(state(field([[null, [["a"]]]]))), "strong")),
    "b",
  );
  assert.equal(md(st), "a\n**b**");
});

test("Return over a selection replaces it with a line end", () => {
  const st = ops.newline(selecting(state(field([[null, [["one two three"]]]])), "two"));
  assert.deepEqual([string(st), types(st)], ["one \n three", "p,p"]);
  assert.deepEqual(wellFormed(st), []);
});

test("Return in an empty plain line adds a line", () => {
  assert.equal(string(ops.newline(emptyState())), "\n");
});

// ---- marks

test("a mark on a selection that crosses lines is judged by all its characters", () => {
  const start = state(
    field([
      [null, [["one", STRONG]]],
      [null, [["two", STRONG]]],
    ]),
  );
  const all = range(start, 0, 7);
  assert.equal(md(ops.toggleMark(all, "strong")), "one\ntwo");
  const mixed = range(
    state(
      field([
        [null, [["one", STRONG]]],
        [null, [["two"]]],
      ]),
    ),
    0,
    7,
  );
  assert.equal(md(ops.toggleMark(mixed, "strong")), "**one**\n**two**");
});

test("a mark toggled over an empty selection in an empty line is the typing mark", () => {
  const st = ops.toggleMark(emptyState(), "em");
  assert.deepEqual([ops.active(st).has("em"), md(ops.insertText(st, "x"))], [true, "*x*"]);
});

test("the row shows a mark only when all of the selection carries it, and a link when any does", () => {
  const st = selecting(state(field([[null, [["a "], ["b", STRONG], [" c"]]]])), "a b");
  assert.deepEqual([ops.active(st).has("strong"), ops.active(st).has("link")], [false, false]);
  const linked = selecting(
    state(field([[null, [["a "], ["b", link("https://example.com")], [" c"]]]])),
    "a b c",
  );
  assert.equal(ops.active(linked).has("link"), true);
});

// ---- block tools

test("the paragraphs a selection touches, as `touched` counts them", () => {
  const d = field([
    [null, [["ab"]]],
    [null, [["cd"]]],
    [null, [["ef"]]],
  ]);
  const touched = (a: [number, number], f: [number, number]) =>
    ops.touched(d, sel(pos(...a), pos(...f)));
  assert.deepEqual(touched([1, 1], [1, 1]), [1]);
  assert.deepEqual(touched([0, 1], [1, 1]), [0, 1]);
  // A selection that only ends at the start of a paragraph does not reach into it.
  assert.deepEqual(touched([0, 0], [1, 0]), [0]);
  // A selection that starts at a line's end (more than one character) does not touch that line.
  assert.deepEqual(touched([0, 2], [1, 2]), [1]);
});

test("a block tool keeps the marks of the paragraph", () => {
  const st = ops.setBlock(state(field([[null, [["a "], ["b", STRONG]]]])), "quote");
  assert.equal(md(st), "> a **b**");
});

test("a block tool leaves the paragraphs it does not touch the same objects", () => {
  const start = state(
    field([
      [null, [["one"]]],
      [null, [["two"]]],
      [null, [["three"]]],
    ]),
  );
  const st = ops.setBlock(range(start, 5), "bullet");
  assert.equal(st.doc.blocks[0], start.doc.blocks[0]);
  assert.equal(st.doc.blocks[2], start.doc.blocks[2]);
  assert.notEqual(st.doc.blocks[1], start.doc.blocks[1]);
});

// ---- a tool over many lines

const TYPES: readonly BlockType[] = ["p", "h1", "h2", "h3", "bullet", "number", "quote", "code"];
const PIECES = ["a", "b c", " ", "\u{1f468}\u200d\u{1f469}", "e\u0301", "\u00e9", "x-y."];
const MARKINGS: readonly Marks[] = [{}, STRONG, { em: true }, both(STRONG, { code: true })];
const URL_A = "https://a.example/";

/** A document of up to 7 blocks of every type, empty ones among them, and a selection on grapheme boundaries, in either direction. */
function random(pick: (count: number) => number): FieldState {
  const of = <T>(list: readonly T[]): T => list[pick(list.length)] as T;
  const d = doc(
    Array.from({ length: 1 + pick(7) }, () =>
      block(
        of(TYPES),
        Array.from({ length: pick(4) }, () =>
          run(of(PIECES), pick(4) === 0 ? link(URL_A) : of(MARKINGS)),
        ),
      ),
    ),
  );
  const point = (): Pos => {
    const b = pick(d.blocks.length);
    return pos(b, of(boundaries(textOf(d.blocks[b] as Block))));
  };
  const a = point();
  return { doc: d, sel: sel(a, pick(5) === 0 ? a : point()), pending: null };
}

/** The oracle of a mark tool: `f` over each block's part of the selection, one block at a time. */
function markedOneByOne(d: Doc, S: Pos, E: Pos, f: (m: Marks) => Marks): Block[] {
  const blocks = [...d.blocks];
  for (let i = S.b; i <= E.b; i++) {
    const b = blocks[i] as Block;
    blocks[i] = mapMarks(b, i === S.b ? S.o : 0, i === E.b ? E.o : lengthOf(b), f);
  }
  return blocks;
}

/** What `out` is against the blocks the oracle made: the same values, and the same blocks left as the objects they were. */
function same(out: FieldState, from: FieldState, blocks: readonly Block[], what: string): void {
  const kept = (list: readonly Block[]) => list.map((b, i) => b === from.doc.blocks[i]);
  assert.deepEqual(out.doc.blocks, blocks, what);
  assert.deepEqual(kept(out.doc.blocks), kept(blocks), what);
  assert.equal(out.sel, from.sel, what);
}

test("a tool over generated documents and selections gives what one block at a time gives", () => {
  const pick = lcg(701n);
  for (let round = 0; round < 500; round++) {
    const st = random(pick);
    const what = `round ${round}: ${JSON.stringify(st)}`;
    const type = TYPES[pick(TYPES.length)] as BlockType;
    const list = ops.touched(st.doc, st.sel);
    const target = list.every((i) => st.doc.blocks[i]?.type === type) ? "p" : type;
    same(
      ops.setBlock(st, type),
      st,
      st.doc.blocks.map((b, i) => (list.includes(i) ? block(target, b.runs) : b)),
      what,
    );
    if (collapsed(st.sel)) continue;
    const [S, E] = ordered(st.sel);
    const name = (["strong", "em", "strike", "code"] as const)[pick(4)] as MarkName;
    const runs = st.doc.blocks.flatMap((b, i) =>
      i < S.b || i > E.b ? [] : slice(b, i === S.b ? S.o : 0, i === E.b ? E.o : lengthOf(b)),
    );
    const all = runs.length > 0 && runs.every((r) => r.marks[name]);
    same(
      ops.toggleMark(st, name),
      st,
      markedOneByOne(st.doc, S, E, (m) => marksOf({ ...m, [name]: !all })),
      what,
    );
    same(
      ops.setLink(st, URL_A),
      st,
      markedOneByOne(st.doc, S, E, (m) => marksOf({ ...m, link: URL_A })),
      what,
    );
    same(ops.setLink(st, null), st, markedOneByOne(st.doc, S, E, withoutLink), what);
  }
});

for (const [tool, apply] of [
  ["a block tool", (st: FieldState) => ops.setBlock(st, "bullet")],
  ["a mark", (st: FieldState) => ops.toggleMark(st, "strong")],
  ["a link", (st: FieldState) => ops.setLink(st, URL_A)],
] as const)
  test(`${tool} over every line costs in proportion to the lines`, () => {
    const out = linear(
      (lines) =>
        selectAll(state(doc(Array.from({ length: lines }, () => block("p", [run("line")]))))),
      apply,
      4_000,
    );
    assert.equal(out.doc.blocks.length, 4_000);
  });

// ---- links

test("a link address is a web address: http or https with a host, a bare host takes https", () => {
  assert.equal(ops.linkAddress("example.com"), "https://example.com");
  assert.equal(ops.linkAddress("  http://example.com/x?y=1  "), "http://example.com/x?y=1");
  assert.equal(ops.linkAddress("HTTPS://Example.com"), "HTTPS://Example.com");
  // Foundation's whitespacesAndNewlines is the Z categories, U+0009 to U+000D and U+0085: a NEL is trimmed. (A BOM before the host is dropped by the URL parser here and kept by Foundation: an accepted difference.)
  assert.equal(ops.linkAddress("a.com\u0085"), "https://a.com");
  assert.equal(ops.linkAddress("\u2029a.com\u00a0"), "https://a.com");
  for (const typed of [
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "data:text/html,x",
    "file:///etc/passwd",
    "ftp://example.com",
    "https://",
    "http://",
    "ex ample.com",
    "https://exa mple.com",
    "\n",
    "",
  ]) {
    assert.equal(ops.linkAddress(typed), null, JSON.stringify(typed));
  }
});

test("a mailto address is no link: it reads as a host with a user, as Swift's address does", () => {
  assert.equal(ops.linkAddress("mailto:a@example.com"), "https://mailto:a@example.com");
});

test("typed text that joins a cluster ends the caret after the cluster, on a boundary", () => {
  const st = ops.insertText(state(field([[null, [["\u200d\u0301x"]]]])), "👨");
  assert.deepEqual(wellFormed(st), []);
  assert.equal(st.sel.f.o, 4);
});

test("a delete that joins a cluster ends the caret on a boundary", () => {
  const st = ops.deleteForward(caret(state(field([[null, [["axe\u0301"]]]])), 0, 1));
  assert.deepEqual(wellFormed(st), []);
});

test("a link at a caret types the address as its own link, and the caret ends after it", () => {
  const st = ops.setLink(caret(state(field([[null, [["ab"]]]])), 0, 1), "https://example.com");
  assert.deepEqual([md(st), st.sel.f.o], ["a[https://example.com](https://example.com)b", 20]);
});

test("a link on a selection that crosses lines links each line's part", () => {
  const st = ops.setLink(
    range(
      state(
        field([
          [null, [["one"]]],
          [null, [["two"]]],
        ]),
      ),
      1,
      5,
    ),
    "https://example.com",
  );
  assert.equal(md(st), "o[ne](https://example.com)\n[tw](https://example.com)o");
});

test("unlink at a caret takes away the link on its left, and not one that starts at the caret", () => {
  const url = "https://example.com";
  const start = state(field([[null, [["a "], ["b", link(url)], [" c"]]]]));
  assert.equal(md(ops.setLink(caret(start, 0, 3), null)), "a b c");
  assert.equal(md(ops.setLink(caret(start, 0, 2), null)), `a [b](${url}) c`);
  const end = caret(start, 0, 5);
  assert.equal(ops.setLink(end, null), end);
});

test("unlink at a caret outside any link changes nothing", () => {
  const st = caret(state(field([[null, [["abc"]]]])), 0, 2);
  assert.equal(ops.setLink(st, null), st);
});

test("unlink takes only the link that is at the caret, not the next link with another address", () => {
  const a = link("https://a.example");
  const b = link("https://b.example");
  const st = caret(
    state(
      field([
        [
          null,
          [
            ["x", a],
            ["y", b],
          ],
        ],
      ]),
    ),
    0,
    1,
  );
  assert.equal(md(ops.setLink(st, null)), "x[y](https://b.example)");
});

// ---- select all, state

test("select all spans the document, and takes a pending mark away", () => {
  const st = selectAll(
    ops.toggleMark(
      state(
        field([
          [null, [["a"]]],
          [null, [["bc"]]],
        ]),
      ),
      "strong",
    ),
  );
  assert.deepEqual([st.sel.a, st.sel.f, st.pending], [pos(0, 0), pos(1, 2), null]);
});

test("every operation leaves a well formed state", () => {
  let st = emptyState();
  for (const step of [
    (s: FieldState) => ops.insertText(s, "a😀 b"),
    (s: FieldState) => ops.toggleMark(selectAll(s), "code"),
    (s: FieldState) => ops.newline(endOf(s)),
    (s: FieldState) => ops.setBlock(s, "code"),
    (s: FieldState) => ops.deleteBackward(s, "word"),
  ]) {
    st = step(st);
    assert.deepEqual(wellFormed(st), []);
  }
  assert.ok(collapsed(st.sel));
});

// ---- review round 1

test("a link address needs a real http or https prefix in the typed text: a line end or a tab in the scheme is no link", () => {
  assert.equal(ops.linkAddress("https\n://a.com/x"), null);
  assert.equal(ops.linkAddress("ht\ttps://a.com"), null);
  assert.equal(ops.linkAddress("HtTp://a.com"), "HtTp://a.com");
});

test("the row shows Link only when a run of the selection carries one: a line end alone or empty blocks do not", () => {
  const lineEnd = range(
    state(
      field([
        [null, [["a", link("https://example.com")]]],
        [null, [["b"]]],
      ]),
    ),
    1,
    1,
  );
  assert.equal(ops.active(lineEnd).has("link"), false);
  const empty = selectAll(
    state(
      field([
        [null, []],
        [null, []],
      ]),
    ),
  );
  assert.equal(ops.active(empty).has("link"), false);
  const plain = selecting(state(field([[null, [["ab"]]]])), "ab");
  assert.equal(ops.active(plain).has("link"), false);
});

test("a text over a selection takes the marks at the selection's start and ignores the pending ones", () => {
  const start = state(field([[null, [["a"], ["b", STRONG]]]]));
  const over: FieldState = { ...range(start, 0, 2), pending: marksOf({ em: true }) };
  const typed = ops.insertText(over, "x");
  assert.deepEqual(typed.doc.blocks[0]?.runs[0]?.marks, {});
});

test("empty text over a selection is a delete: it keeps the pending marks the delete set", () => {
  const start = range(state(field([[null, [["a", STRONG], ["b"]]]])), 0, 1);
  const deleted = ops.deleteBackward(start);
  assert.deepEqual(deleted.pending, { strong: true });
  assert.deepEqual(ops.insertText(start, "").pending, deleted.pending);
});
