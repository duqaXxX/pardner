/**
 * The tools' effect on the field (U6; `ComposerFormatting.swift`, `FormattingRow`, `performKeyEquivalent`): which operation each tool
 * runs, which tools the row shows as on, when the row is off, and which keys are shortcuts. The operations themselves are `ops.test.ts`
 * and `literals.test.ts`; here is what the row decides about them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Editor } from "../../../../desktop/pages/composer/field/editor.ts";
import {
  block,
  doc,
  emptyDoc,
  type FieldState,
  pos,
  run,
  sel,
} from "../../../../desktop/pages/composer/field/model.ts";
import * as ops from "../../../../desktop/pages/composer/field/ops.ts";
import {
  applyTool,
  formatShortcut,
  isOn,
  PARAGRAPH_STYLES,
  ROW,
  type ToolId,
  toolOff,
} from "../../../../desktop/pages/composer/field/tools.ts";
import { md, range, selecting, state } from "./rig.ts";

const ALL: readonly ToolId[] = [
  "strong",
  "em",
  "strike",
  "code",
  "link",
  "p",
  "h1",
  "h2",
  "h3",
  "bullet",
  "number",
  "quote",
  "codeblock",
];
const text = (...lines: string[]): FieldState =>
  state(doc(lines.map((l) => block("p", l ? [run(l)] : []))));
/** What the field reports as on in `st`, as the card reads it. */
const flags = (st: FieldState): string[] => [...ops.active(st)];
const done = (st: FieldState | null): FieldState => {
  assert.notEqual(st, null);
  return st as FieldState;
};

test("the row is Swift's: its tools in order, with its words, and the paragraph menu fourth", () => {
  assert.deepEqual(
    ROW.map((t) => [t.id, t.label]),
    [
      ["strong", "Bold (⌘B)"],
      ["em", "Italic (⌘I)"],
      ["strike", "Strikethrough"],
      ["paragraph", "Paragraph style"],
      ["link", "Link"],
      ["number", "Numbered list"],
      ["bullet", "Bulleted list"],
      ["quote", "Quote"],
      ["code", "Code"],
      ["codeblock", "Code block"],
    ],
  );
  assert.deepEqual(
    PARAGRAPH_STYLES.map((s) => [s.id, s.label]),
    [
      ["p", "Normal"],
      ["h1", "Heading 1"],
      ["h2", "Heading 2"],
      ["h3", "Heading 3"],
    ],
  );
});

test("an inline tool toggles its mark on a selection and, at a caret, on what is typed next", () => {
  const marked = {
    strong: "one **two** three",
    em: "one *two* three",
    strike: "one ~~two~~ three",
    code: "one `two` three",
  };
  for (const id of ["strong", "em", "strike", "code"] as const) {
    const on = done(applyTool(selecting(text("one two three"), "two"), id));
    assert.deepEqual([md(on), isOn(flags(on), id)], [marked[id], true], id);
    const off = done(applyTool(on, id));
    assert.deepEqual([md(off), isOn(flags(off), id)], ["one two three", false], id);
    const before = text("one");
    const caret = done(applyTool(range(before, 3), id));
    assert.equal(isOn(flags(caret), id), true, `${id}: at a caret the next text carries it`);
    assert.equal(caret.doc, before.doc, `${id}: and no character changed`);
  }
});

test("the code block tool is not the inline code tool: each reads its own flag", () => {
  const fenced = done(applyTool(range(text("one"), 1), "codeblock"));
  assert.equal(md(fenced), "```\none\n```");
  assert.deepEqual(
    [isOn(flags(fenced), "codeblock"), isOn(flags(fenced), "code"), isOn(flags(fenced), "p")],
    [true, false, false],
  );
  const inline = done(applyTool(selecting(text("one"), "one"), "code"));
  assert.deepEqual([isOn(flags(inline), "codeblock"), isOn(flags(inline), "code")], [false, true]);
  assert.equal(
    md(done(applyTool(fenced, "codeblock"))),
    "one",
    "the same tool again takes it away",
  );
});

test("a mark inside a code block is allowed, as Swift allows it: the row shows it and the Markdown has no sign for it", () => {
  const fenced = done(applyTool(range(text("two"), 0, 3), "codeblock"));
  const bold = done(applyTool(fenced, "strong"));
  assert.equal(isOn(flags(bold), "strong"), true);
  assert.equal(md(bold), "```\ntwo\n```");
});

test("each block tool sets the caret's paragraph and takes it away again; Normal clears any", () => {
  const written = {
    bullet: "- two",
    number: "1. two",
    quote: "> two",
    codeblock: "```\ntwo\n```",
    h1: "# two",
    h2: "## two",
    h3: "### two",
  };
  for (const [name, markdown] of Object.entries(written)) {
    const id = name as ToolId;
    const on = done(applyTool(range(text("one", "two", "three"), 5), id));
    assert.equal(md(on), `one\n\n${markdown}\n\nthree`, id);
    assert.equal(isOn(flags(on), id), true, id);
    assert.equal(isOn(flags(on), "p"), false, `${id} is no longer Normal`);
    assert.equal(md(done(applyTool(on, id))), "one\ntwo\nthree", id);
    assert.equal(md(done(applyTool(on, "p"))), "one\ntwo\nthree", `${id} then Normal`);
  }
});

test("a heading swaps for another, and Normal is the menu's check on a plain paragraph", () => {
  const h2 = done(applyTool(done(applyTool(text("title"), "h1")), "h2"));
  assert.deepEqual(
    [md(h2), isOn(flags(h2), "h1"), isOn(flags(h2), "h2")],
    ["## title", false, true],
  );
  assert.equal(md(done(applyTool(text("title"), "p"))), "title");
  assert.equal(isOn(flags(text("title")), "p"), true);
});

test("a block tool on a selection takes the paragraphs it reaches, and the first one's block is what the menu checks", () => {
  const list = done(applyTool(range(text("one", "two", "three"), 2, 5), "number"));
  assert.equal(md(list), "1. one\n2. two\n\nthree");
  const mixed = done(applyTool(range(list, 0, 7), "h1"));
  assert.equal(isOn(flags(mixed), "h1"), true);
  const from = done(applyTool(range(text("one", "two"), 0, 7), "quote"));
  assert.equal(isOn(flags(range(from, 4, 3)), "quote"), true, "a selection from the second line");
});

test("a link tool sets the address on the selection, takes it away at a caret in it, and types it with no selection", () => {
  const linked = done(
    applyTool(selecting(text("see the site now"), "the site"), "link", "example.com/a"),
  );
  assert.equal(md(linked), "see [the site](https://example.com/a) now");
  const inside = range(linked, 6);
  assert.equal(isOn(flags(inside), "link"), true);
  assert.equal(md(done(applyTool(inside, "link", null))), "see the site now");
  assert.equal(md(done(applyTool(inside, "link"))), "see the site now", "no address is a removal");
  const typed = done(applyTool(range(text("see the site now"), 3), "link", "example.com/a"));
  assert.equal(md(typed), "see[https://example.com/a](https://example.com/a) the site now");
});

test("a refused address changes nothing and is told so; only a web address is a link", () => {
  const st = selecting(text("see the site now"), "the site");
  for (const typed of ["", "not a link", "ftp://example.com", "javascript:alert(1)", "https://"])
    assert.equal(applyTool(st, "link", typed), null, JSON.stringify(typed));
  assert.notEqual(applyTool(st, "link", " http://example.com/x "), null);
});

test("the link tool at a caret outside any link takes nothing away", () => {
  const st = range(text("plain"), 2);
  assert.equal(applyTool(st, "link", null), st);
});

test("the editor's own tools do what applyTool does to the same state: the wiring changes no behaviour", () => {
  const base = selecting(text("one two three", "four"), "two");
  const names: ToolId[] = [
    "strong",
    "em",
    "strike",
    "code",
    "h1",
    "h2",
    "h3",
    "bullet",
    "number",
    "quote",
    "p",
    "codeblock",
  ];
  for (const name of names) {
    const editor = new Editor({ draw() {}, changed() {}, invalidate() {}, composing() {} });
    editor.state = base;
    assert.equal(editor.tool(name), true);
    const expected = done(applyTool(base, name));
    assert.equal(md(editor.state), md(expected), name);
    assert.deepEqual(editor.active(), flags(expected), name);
  }
});

test("a tool keeps the chips: a mark over a chip keeps its id, a block keeps it in its line", () => {
  const withChip = state(
    doc([block("p", [run("a"), { text: "￼", marks: {}, atom: "x" }, run("b")])]),
  );
  const all: FieldState = { ...withChip, sel: sel(pos(0, 0), pos(0, 3)) };
  for (const id of ALL.filter((i) => i !== "link")) {
    const out = done(applyTool(all, id));
    const ids = out.doc.blocks.flatMap((b) => b.runs.flatMap((r) => (r.atom ? [r.atom] : [])));
    assert.deepEqual(ids, ["x"], id);
  }
});

test("on the empty field every tool answers, and isOn reads only what the field reported", () => {
  const empty: FieldState = { doc: emptyDoc(), sel: sel(pos(0, 0)), pending: null };
  for (const id of ALL.filter((i) => i !== "link")) assert.notEqual(applyTool(empty, id), null, id);
  assert.deepEqual(
    ALL.filter((id) => isOn([], id)),
    [],
  );
  assert.deepEqual(
    ALL.filter((id) => isOn(["block:p"], id)),
    ["p"],
  );
  assert.deepEqual(
    ALL.filter((id) => isOn(flags(empty), id)),
    ["p"],
  );
});

test("the row is off, with no reason to give, while the composer cannot take edits, and on otherwise", () => {
  assert.equal(toolOff(true), undefined);
  assert.equal(toolOff(false), "");
});

const key = (k: string, more: object = {}) => ({
  key: k,
  metaKey: true,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...more,
});

test("Command-B and Command-I are the shortcuts, in either case, and no other key is", () => {
  assert.equal(formatShortcut(key("b")), "strong");
  assert.equal(formatShortcut(key("i")), "em");
  assert.equal(
    formatShortcut(key("B")),
    "strong",
    "Caps Lock changes the letter, not the shortcut",
  );
  assert.equal(formatShortcut(key("I")), "em");
  // Swift binds no Command-K for the link, and Command-U is no underline.
  for (const other of ["k", "u", "z", "e", "x", "Enter", "1", "bb", ""])
    assert.equal(formatShortcut(key(other)), undefined, other);
});

test("the shortcut asks for Command alone: Shift, Control or Option with it, or no Command, is another key", () => {
  for (const more of [{ shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: false }])
    for (const k of ["b", "i"])
      assert.equal(formatShortcut(key(k, more)), undefined, `${k} ${JSON.stringify(more)}`);
});
