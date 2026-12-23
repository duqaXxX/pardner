/**
 * The field's decisions that need no DOM (U5c): which key the card is asked about, what Return does when the card does not take it,
 * which part of a clipboard wins, where a drop lands, the composition's rule driven by a fake event source, and the model's change for
 * each `beforeinput` type with its undo step. The page's events and the real engine are the window tests'.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  beforeInputVerdict,
  Editor,
  type FieldKey,
  type Hooks,
  isBlank,
  type KeyInfo,
  keyAsked,
  pasted,
  selectedText,
  shortcutOf,
  withNeighbours,
} from "../../../../app/pages/composer/field/editor.ts";
import {
  block,
  collapsed,
  doc,
  emptyDoc,
  type FieldState,
  pos,
  run,
  sel,
} from "../../../../app/pages/composer/field/model.ts";
import { restored } from "../../../../app/pages/composer/field/parse.ts";
import { STACK_NOTICE, stackRefused } from "../../../../app/pages/composer/model/notice.ts";
import { STACK_LIMIT } from "../../../../app/pages/shared/markdown/marks.ts";
import { md, state } from "./rig.ts";

const key = (name: string, more: Partial<KeyInfo> = {}): KeyInfo => ({
  key: name,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  repeat: false,
  ...more,
});
const at = (d: ReturnType<typeof doc>, a: number, o: number, f = a, p = o): FieldState => ({
  doc: d,
  sel: sel(pos(a, o), pos(f, p)),
  pending: null,
});
const plain = (...lines: string[]) => doc(lines.map((l) => block("p", l ? [run(l)] : [])));

test("the card is asked about Return, with Shift and with Command, and about nothing with Control or Option", () => {
  const st = state(plain("a"));
  assert.equal(keyAsked(key("Enter"), st)?.key, "Enter");
  assert.equal(keyAsked(key("Enter", { shiftKey: true }), st)?.shift, true);
  assert.equal(keyAsked(key("Enter", { metaKey: true }), st)?.meta, true);
  assert.equal(keyAsked(key("Enter", { repeat: true }), st)?.repeat, true);
  assert.equal(keyAsked(key("Enter", { ctrlKey: true }), st), undefined);
  assert.equal(keyAsked(key("Enter", { altKey: true }), st), undefined);
});

test("Tab, Escape and the up and down arrows go to the card, a Tab with a modifier does not", () => {
  const st = state(plain("a"));
  for (const k of ["Tab", "Escape", "ArrowUp", "ArrowDown"]) {
    assert.equal(keyAsked(key(k), st)?.key, k);
    assert.equal(keyAsked(key(k, { shiftKey: true }), st)?.shift, true);
    assert.equal(keyAsked(key(k, { metaKey: true }), st), undefined);
    assert.equal(keyAsked(key(k, { altKey: true }), st), undefined);
  }
  assert.equal(keyAsked(key("ArrowLeft"), st), undefined);
  assert.equal(keyAsked(key("a"), st), undefined);
});

test("the right arrow is the card's only in an empty field, and without Shift", () => {
  assert.equal(keyAsked(key("ArrowRight"), state(emptyDoc()))?.empty, true);
  assert.equal(keyAsked(key("ArrowRight"), state(plain("a"))), undefined);
  assert.equal(keyAsked(key("ArrowRight", { shiftKey: true }), state(emptyDoc())), undefined);
  assert.equal(keyAsked(key("ArrowRight", { altKey: true }), state(emptyDoc())), undefined);
  // An empty first line of a longer text is not an empty field.
  assert.equal(keyAsked(key("ArrowRight"), state(plain("", "x"))), undefined);
});

test("Backspace is the card's only with the caret at the very start of the text", () => {
  const d = plain("ab", "cd");
  assert.equal(keyAsked(key("Backspace"), at(d, 0, 0))?.key, "Backspace");
  assert.equal(keyAsked(key("Backspace"), at(d, 0, 1)), undefined);
  assert.equal(keyAsked(key("Backspace"), at(d, 1, 0)), undefined);
  // A selection from the start is a delete of the field's own.
  assert.equal(keyAsked(key("Backspace"), at(d, 0, 0, 0, 1)), undefined);
  assert.equal(keyAsked(key("Backspace", { altKey: true }), at(d, 0, 0)), undefined);
  assert.equal(keyAsked(key("Backspace", { metaKey: true }), at(d, 0, 0)), undefined);
});

test("Backspace at an item's start, and Tab in a list, are the field's own and not asked as list keys", () => {
  const list = doc([block("bullet", [run("a")]), block("bullet", [run("b")])]);
  assert.equal(keyAsked(key("Backspace"), at(list, 1, 0)), undefined);
  // Tab reaches the card (the bot list and the suggestion are its own); with nothing to take it the field adds no tab.
  assert.equal(keyAsked(key("Tab"), at(list, 1, 0))?.key, "Tab");
});

test("Control-G is the window's key, and only with Control alone", () => {
  const st = state(plain("a"));
  assert.equal(keyAsked(key("g", { ctrlKey: true }), st)?.key, "g");
  assert.equal(keyAsked(key("G", { ctrlKey: true }), st)?.key, "g");
  assert.equal(keyAsked(key("g", { ctrlKey: true, metaKey: true }), st), undefined);
  assert.equal(keyAsked(key("g"), st), undefined);
});

test("the shortcuts are Command's, and Command-U does nothing", () => {
  const cmd = (k: string, more: Partial<KeyInfo> = {}) =>
    shortcutOf(key(k, { metaKey: true, ...more }));
  assert.equal(cmd("b"), "strong");
  assert.equal(cmd("B"), "strong");
  assert.equal(cmd("i"), "em");
  assert.equal(cmd("z"), "undo");
  assert.equal(cmd("Z", { shiftKey: true }), "redo");
  assert.equal(cmd("u"), "swallow");
  assert.equal(cmd("k"), undefined);
  assert.equal(cmd("b", { altKey: true }), undefined);
  assert.equal(cmd("b", { ctrlKey: true }), undefined);
  assert.equal(shortcutOf(key("b")), undefined);
});

test("a beforeinput is applied outside a composition and left alone in one, except a new line", () => {
  const e = (inputType: string, more = {}) => ({
    inputType,
    isComposing: false,
    cancelable: true,
    ...more,
  });
  assert.equal(beforeInputVerdict(false, e("insertText")), "apply");
  assert.equal(beforeInputVerdict(false, e("deleteContentBackward")), "apply");
  assert.equal(beforeInputVerdict(false, e("insertFromPaste")), "cancel");
  assert.equal(beforeInputVerdict(false, e("insertFromDrop")), "cancel");
  assert.equal(
    beforeInputVerdict(true, e("insertCompositionText", { isComposing: true, cancelable: false })),
    "leave",
  );
  assert.equal(beforeInputVerdict(true, e("insertText")), "leave");
  assert.equal(beforeInputVerdict(true, e("insertParagraph")), "cancel");
  assert.equal(beforeInputVerdict(true, e("insertLineBreak")), "cancel");
  assert.equal(beforeInputVerdict(false, e("insertParagraph", { isComposing: true })), "cancel");
  // A new line the engine does not let be cancelled is left, not applied.
  assert.equal(beforeInputVerdict(true, e("insertParagraph", { cancelable: false })), "leave");
});

test("a file that is no picture, or a picture with no text, is a file; a picture with text beside it is the text", () => {
  const png = { type: "image/png" };
  const pdf = { type: "application/pdf" };
  assert.deepEqual(pasted([pdf], "report.pdf"), { is: "files" });
  assert.deepEqual(pasted([png], ""), { is: "files" });
  assert.deepEqual(pasted([png], "a cell"), { is: "text", text: "a cell" });
  assert.deepEqual(pasted([png, pdf], "x"), { is: "files" });
  assert.deepEqual(pasted([], "hello"), { is: "text", text: "hello" });
  assert.deepEqual(pasted([], ""), { is: "none" });
});

test("a pasted text loses its U+FFFC (another app's inline image), and one that is only that and blanks is nothing", () => {
  assert.deepEqual(pasted([], "a￼b"), { is: "text", text: "ab" });
  assert.deepEqual(pasted([], "￼ ￼\n"), { is: "none" });
  assert.deepEqual(pasted([], "￼"), { is: "none" });
  assert.deepEqual(pasted([], "  "), { is: "text", text: "  " });
  assert.deepEqual(pasted([], ""), { is: "none" });
});

test("a U+FFFC typed or pasted into the field never reaches its text", () => {
  const entrances: [string, (editor: Editor) => void][] = [
    ["typed", (editor) => editor.input("insertText", "a\uFFFCb\uFFFCc")],
    ["pasted", (editor) => editor.paste("a\uFFFCb\uFFFCc")],
  ];
  for (const [how, enter] of entrances) {
    const { editor } = rig();
    enter(editor);
    assert.equal(editor.draft().text, "abc", how);
  }
});

test("a pasted or dropped text has its hidden code points written as numbers, which are then the text sent", () => {
  assert.deepEqual(pasted([], "a\u{E0041}b\u200Bc"), {
    is: "text",
    text: "a[U+E0041]b[U+200B]c",
  });
  assert.deepEqual(pasted([], "x\u202Ey\u2060\uFEFF\u0000"), {
    is: "text",
    text: "x[U+202E]y[U+2060][U+FEFF][U+0000]",
  });
  // A text of nothing else is a text, not nothing: the owner sees what was in it.
  assert.deepEqual(pasted([], "\u{E0041}"), { is: "text", text: "[U+E0041]" });
  // A picture's text beside it is judged the same way.
  assert.deepEqual(pasted([{ type: "image/png" }], "a\u200Bb"), { is: "text", text: "a[U+200B]b" });
  // Written once, written for good.
  const once = pasted([], "a\u{E0041}b");
  assert.deepEqual(once.is === "text" && pasted([], once.text), once);
});

test("a pasted text keeps what emoji, scripts, blanks and line ends need, and the line ends of a pasted CR LF or CR", () => {
  for (const text of [
    "\u{1F468}\u200D\u{1F469} \u2764\uFE0F 1\uFE0F\u20E3",
    "\u0645\u06CC\u200C\u062E \u05E9\u05DC\u05D5\u05DD",
    "a\u00A0b\u3000c\td\ne",
  ])
    assert.deepEqual(pasted([], text), { is: "text", text }, JSON.stringify(text));
  assert.deepEqual(pasted([], "a\r\nb\rc"), { is: "text", text: "a\nb\nc" });
});

test("a pasted text with a stack of marks past the limit is left for the card to refuse, not written over", () => {
  const stack = `e${"\u0301".repeat(STACK_LIMIT + 1)}\u200B`;
  assert.deepEqual(pasted([], stack), { is: "text", text: stack });
  assert.equal(stackRefused(stack), STACK_NOTICE);
});

test("a paste is judged with the Characters it would join, and not across a line end", () => {
  const d = plain("ab", "cd");
  assert.equal(withNeighbours(d, sel(pos(0, 1)), "X"), "aXb");
  assert.equal(withNeighbours(d, sel(pos(0, 1), pos(1, 1)), "X"), "aXd");
  assert.equal(withNeighbours(d, sel(pos(0, 0)), "X"), "Xa");
  assert.equal(withNeighbours(d, sel(pos(0, 2)), "X"), "bX");
  assert.equal(withNeighbours(plain(""), sel(pos(0, 0)), "X"), "X");
  // The Character before is a whole one: a letter with its combining mark.
  assert.equal(withNeighbours(plain("éx"), sel(pos(0, 2)), "Y"), "éYx");
});

test("a copy writes the lines of the selection, and never a word for an image", () => {
  const d = doc([
    block("p", [run("one "), run("two")]),
    block("bullet", [run("three")]),
    block("p", [run("end")]),
  ]);
  assert.equal(selectedText(d, sel(pos(0, 0), pos(2, 3))), "one two\nthree\nend");
  assert.equal(selectedText(d, sel(pos(1, 0), pos(1, 5))), "three");
  assert.equal(selectedText(d, sel(pos(1, 5), pos(1, 0))), "three");
  assert.equal(selectedText(d, sel(pos(0, 1), pos(0, 3))), "ne");
  assert.equal(selectedText(d, sel(pos(0, 2))), "");
  assert.doesNotMatch(selectedText(d, sel(pos(0, 0), pos(2, 3))), /\[Image/);
});

test("an empty field is blank", () => {
  assert.equal(isBlank(emptyDoc()), true);
  assert.equal(isBlank(plain("")), true);
  assert.equal(isBlank(plain("", "")), false);
  assert.equal(isBlank(doc([block("bullet", [])])), false);
});

/** An editor with a fake event source: what it was told to draw, and how often the card heard it. */
function rig() {
  const log = {
    draws: 0,
    changes: 0,
    invalid: [] as [number, number][],
    composing: [] as boolean[],
  };
  const hooks: Hooks = {
    draw: () => void log.draws++,
    changed: () => void log.changes++,
    invalidate: (a, b) => void log.invalid.push([a, b]),
    composing: (on) => void log.composing.push(on),
  };
  return { editor: new Editor(hooks), log };
}
const type = (editor: Editor, text: string) => editor.input("insertText", text);

test("typing is one undo step until the caret moves, and undo gives the text before it", () => {
  const { editor, log } = rig();
  for (const c of "abc") type(editor, c);
  assert.equal(md(editor.state), "abc");
  assert.equal(log.changes, 3);
  editor.sync(sel(pos(0, 1)));
  type(editor, "X");
  assert.equal(md(editor.state), "aXbc");
  assert.equal(editor.undo(), true);
  assert.equal(md(editor.state), "abc");
  assert.equal(editor.undo(), true);
  assert.equal(md(editor.state), "");
  assert.equal(editor.undo(), false);
  assert.equal(editor.redo(), true);
  assert.equal(md(editor.state), "abc");
});

test("Return is a step of its own, and a bullet's empty item ends the list", () => {
  const { editor } = rig();
  editor.load(restored("- a"));
  editor.input("insertParagraph", null);
  assert.equal(editor.state.doc.blocks.length, 2);
  assert.equal(editor.state.doc.blocks[1]?.type, "bullet");
  editor.input("insertParagraph", null);
  assert.equal(editor.state.doc.blocks[1]?.type, "p");
  editor.undo();
  assert.equal(editor.state.doc.blocks[1]?.type, "bullet");
});

test("a delete by a word takes the engine's range when it gave one, else the model's word", () => {
  const { editor } = rig();
  editor.load(plain("one two three"));
  editor.input("deleteWordBackward", null);
  assert.equal(md(editor.state), "one two ");
  editor.input("deleteWordBackward", null, [pos(0, 0), pos(0, 8)]);
  assert.equal(md(editor.state), "");
  editor.load(plain("abc"));
  editor.input("deleteContentBackward", null, [pos(0, 0), pos(0, 3)]);
  assert.equal(md(editor.state), "ab");
});

test("a spelling correction replaces the engine's range as a step of its own", () => {
  const { editor } = rig();
  editor.load(plain("helo world"));
  editor.input("insertReplacementText", "hello", [pos(0, 0), pos(0, 4)]);
  assert.equal(md(editor.state), "hello world");
  editor.undo();
  assert.equal(md(editor.state), "helo world");
});

test("a paste after typing is its own step, and a cut gives the text and removes it", () => {
  const { editor } = rig();
  type(editor, "ab");
  editor.paste("CD");
  assert.equal(md(editor.state), "abCD");
  editor.undo();
  assert.equal(md(editor.state), "ab");
  editor.sync(sel(pos(0, 0), pos(0, 1)));
  assert.equal(editor.cut(), "a");
  assert.equal(md(editor.state), "b");
  editor.undo();
  assert.equal(md(editor.state), "ab");
  editor.sync(sel(pos(0, 1)));
  assert.equal(editor.cut(), null);
});

test("a drop point moves the caret first and ends the typing step", () => {
  const { editor } = rig();
  type(editor, "abc");
  editor.moveTo(pos(0, 1));
  editor.paste("X");
  assert.equal(md(editor.state), "aXbc");
  editor.undo();
  assert.equal(md(editor.state), "abc");
});

test("a tool is a step of its own; a refused link address changes nothing", () => {
  const { editor } = rig();
  type(editor, "hello");
  editor.sync(sel(pos(0, 0), pos(0, 5)));
  assert.equal(editor.tool("link", "javascript:alert(1)"), false);
  assert.equal(md(editor.state), "hello");
  assert.equal(editor.tool("link", "example.com"), true);
  assert.equal(md(editor.state), "[hello](https://example.com)");
  assert.equal(editor.tool("strong"), true);
  editor.undo();
  assert.equal(md(editor.state), "[hello](https://example.com)");
  editor.tool("h1");
  assert.equal(editor.state.doc.blocks[0]?.type, "h1");
});

test("the formatting types of beforeinput are the tools", () => {
  const { editor } = rig();
  type(editor, "ab");
  editor.sync(sel(pos(0, 0), pos(0, 2)));
  editor.input("formatBold", null);
  assert.equal(md(editor.state), "**ab**");
  editor.input("historyUndo", null);
  assert.equal(md(editor.state), "ab");
  editor.input("historyRedo", null);
  assert.equal(md(editor.state), "**ab**");
  // A type the field does not know changes nothing.
  const before = editor.state;
  editor.input("formatUnderline", null);
  editor.input("insertFromYank", "z");
  assert.equal(editor.state, before);
});

test("during a composition nothing is rewritten, and its end takes the engine's text in one step", () => {
  const { editor, log } = rig();
  type(editor, "ab");
  editor.sync(sel(pos(0, 1)));
  const drawn = log.draws;
  editor.compositionStart();
  assert.equal(editor.composing, true);
  assert.deepEqual(log.composing, [true]);
  // The engine's own updates, the card's calls and a selection read leave the model and the screen alone.
  editor.input("insertText", "X");
  editor.paste("Y");
  assert.equal(editor.tool("strong"), false);
  assert.equal(editor.cut(), null);
  assert.equal(editor.undo(), false);
  assert.equal(editor.sync(sel(pos(0, 2))), false);
  editor.moveTo(pos(0, 0));
  assert.equal(log.draws, drawn);
  assert.equal(md(editor.state), "ab");
  editor.compositionEnd("日本");
  assert.equal(md(editor.state), "a日本b");
  assert.deepEqual(log.composing, [true, false]);
  assert.deepEqual(log.invalid, [[0, 0]]);
  // The caret the composition began at was kept, so that the text went where it began.
  assert.deepEqual(editor.state.sel, sel(pos(0, 3)));
  editor.undo();
  assert.equal(md(editor.state), "ab");
});

test("a composition over a selection replaces it, and one cancelled with no text over a caret changes nothing", () => {
  const { editor, log } = rig();
  type(editor, "abc");
  editor.sync(sel(pos(0, 0), pos(0, 2)));
  editor.compositionStart();
  editor.compositionEnd("日");
  assert.equal(md(editor.state), "日c");
  editor.sync(sel(pos(0, 1)));
  const changes = log.changes;
  editor.compositionStart();
  editor.compositionEnd("");
  assert.equal(md(editor.state), "日c");
  assert.equal(log.changes, changes);
});

test("an end with no start does nothing, and two compositions are two steps", () => {
  const { editor, log } = rig();
  editor.compositionEnd("x");
  assert.equal(md(editor.state), "");
  assert.deepEqual(log.composing, []);
  for (const t of ["か", "下"]) {
    editor.compositionStart();
    editor.compositionEnd(t);
  }
  assert.equal(md(editor.state), "か下");
  editor.undo();
  assert.equal(md(editor.state), "か");
});

test("a draft given during a composition waits for its end and then wins over the engine's text", () => {
  const { editor } = rig();
  editor.compositionStart();
  editor.load(plain("from the card"));
  assert.equal(md(editor.state), "");
  editor.compositionEnd("日本");
  assert.equal(md(editor.state), "from the card");
  assert.equal(editor.history.undos.length, 0);
});

test("a draft given sets the caret at its end and drops the history", () => {
  const { editor } = rig();
  type(editor, "old");
  editor.load(plain("first", "second"));
  assert.deepEqual(editor.state.sel, sel(pos(1, 6)));
  assert.equal(collapsed(editor.state.sel), true);
  assert.equal(editor.undo(), false);
});

test("the draft is its Markdown, as the writer gives it, and block 0's line", () => {
  const { editor } = rig();
  type(editor, "see ");
  type(editor, "x");
  assert.deepEqual(editor.draft(), { text: "see x", first: "see x" });
});

test("the key shapes of the card's port are what the rules build", () => {
  const asked: FieldKey | undefined = keyAsked(key("Enter", { shiftKey: true }), state(emptyDoc()));
  assert.deepEqual(asked, {
    key: "Enter",
    shift: true,
    meta: false,
    ctrl: false,
    repeat: false,
    empty: true,
  });
});

// MARK: the Space the card is asked about, where a mention is made, and the @name taken out of the text

test("Space: the card is asked about every bare one and about none with Shift, Command, Control or Option", () => {
  const st = state(plain("fix @mini"));
  assert.equal(keyAsked(key(" "), st)?.key, " ");
  assert.equal(keyAsked(key(" ", { repeat: true }), st)?.repeat, true);
  for (const more of [{ shiftKey: true }, { metaKey: true }, { ctrlKey: true }, { altKey: true }])
    assert.equal(keyAsked(key(" ", more), st), undefined, JSON.stringify(more));
  // The field knows nothing about `@`: a Space in an empty field and one far from any `@` are asked about too.
  assert.equal(keyAsked(key(" "), state(emptyDoc()))?.key, " ");
});

test("block 0's line is its text with each inline-code character written U+FFFC, and a line break when a block follows", () => {
  const { editor } = rig();
  editor.load(doc([block("p", [run("run "), run("@mini", { code: true })])]));
  assert.equal(editor.draft().first, "run \uFFFC\uFFFC\uFFFC\uFFFC\uFFFC");
  editor.load(doc([block("p", [run("@mini")]), block("p", [run("fix")])]));
  assert.equal(editor.draft().first, "@mini\n", "a block follows");
  editor.load(doc([block("bullet", [run("@mini")])]));
  assert.equal(editor.draft().first, "@mini", "the block's own text, not its Markdown `- `");
  editor.load(doc([block("p", [run("a")]), block("p", [run("@b")])]));
  assert.equal(editor.draft().first, "a\n", "only block 0");
});

test("the caret of a mention is its block, the text of the block with code as U+FFFC, and the offset; a selection, a code block, code and a composition have none", () => {
  const { editor } = rig();
  editor.load(
    doc([
      block("p", [run("one")]),
      block("p", [run("fix @st it")]),
      block("code", [run("x @a")]),
      block("p", [run("use "), run("@b", { code: true })]),
      block("p", [run("a\u{1F600}"), run("b", { code: true })]),
    ]),
  );
  editor.sync(sel(pos(1, 7)));
  assert.deepEqual(editor.caret(), { block: 1, line: "fix @st it", offset: 7 });
  editor.sync(sel(pos(0, 0), pos(1, 3)));
  assert.equal(editor.caret(), null, "a selection");
  editor.sync(sel(pos(2, 3)));
  assert.equal(editor.caret(), null, "a code block");
  editor.sync(sel(pos(3, 6)));
  assert.equal(editor.caret(), null, "right after code");
  editor.sync(sel(pos(3, 3)));
  assert.deepEqual(
    editor.caret(),
    { block: 3, line: "use \uFFFC\uFFFC", offset: 3 },
    "code is one U+FFFC for each UTF-16 unit",
  );
  editor.sync(sel(pos(4, 2)));
  assert.deepEqual(
    editor.caret(),
    { block: 4, line: "a\u{1F600}\uFFFC", offset: 2 },
    "the line keeps its length",
  );
  editor.sync(sel(pos(1, 7)));
  editor.compositionStart();
  assert.equal(editor.caret(), null, "an input method holds text");
});

test("the @name goes out as a step of its own, the caret stays among the words and an undo gives it back", () => {
  const changes: string[] = [];
  const editor = new Editor({
    draw: () => {},
    changed: (c) => changes.push(c.read().text),
    invalidate: () => {},
    composing: () => {},
  });
  editor.load(restored("fix **@st it** now"));
  editor.sync(sel(pos(0, 7)));
  assert.equal(editor.remove(pos(0, 4), pos(0, 8)), true);
  assert.equal(md(editor.state), "fix **it** now");
  assert.deepEqual(editor.state.sel, sel(pos(0, 4)), "where the name stood");
  assert.equal(changes.at(-1), "fix **it** now");
  editor.undo();
  assert.equal(md(editor.state), "fix **@st it** now");
  assert.equal(changes.at(-1), "fix **@st it** now");
  // A caret after what went moves back by its length.
  editor.sync(sel(pos(0, 12)));
  editor.remove(pos(0, 4), pos(0, 8));
  assert.deepEqual(editor.state.sel, sel(pos(0, 8)));
  assert.equal(md(editor.state), "fix **it** now");
  // A caret before it stays.
  editor.undo();
  editor.sync(sel(pos(0, 2)));
  editor.remove(pos(0, 4), pos(0, 8));
  assert.deepEqual(editor.state.sel, sel(pos(0, 2)));
});

test("a cut between two blocks joins them, and a caret after it keeps its distance from the end of the cut", () => {
  const { editor } = rig();
  editor.load(plain("@mini", "fix", "more"));
  editor.sync(sel(pos(2, 2)));
  assert.equal(editor.remove(pos(0, 0), pos(1, 0)), true, "the line break goes");
  assert.equal(md(editor.state), "fix\nmore");
  assert.deepEqual(editor.state.sel, sel(pos(1, 2)), "one block up, the same offset");
  editor.undo();
  assert.equal(md(editor.state), "@mini\nfix\nmore");
  editor.sync(sel(pos(1, 2)));
  editor.remove(pos(0, 0), pos(1, 0));
  assert.deepEqual(
    editor.state.sel,
    sel(pos(0, 2)),
    "a caret in the next block, in the joined one",
  );
  editor.undo();
  editor.sync(sel(pos(0, 3)));
  editor.remove(pos(0, 1), pos(0, 5));
  assert.deepEqual(editor.state.sel, sel(pos(0, 1)), "a caret inside the cut goes to its start");
});

test("the @name is one undo step apart from the typing of it", () => {
  const { editor } = rig();
  type(editor, "see  @st");
  assert.equal(editor.remove(pos(0, 5), pos(0, 8)), true);
  assert.equal(md(editor.state), "see  ");
  editor.undo();
  assert.equal(md(editor.state), "see  @st", "the typing is still there");
  editor.undo();
  assert.equal(md(editor.state), "", "typing it is the step before");
});

test("nothing is taken out while an input method composes", () => {
  const { editor } = rig();
  type(editor, "a @b");
  editor.compositionStart();
  assert.equal(editor.remove(pos(0, 2), pos(0, 4)), false);
  assert.equal(md(editor.state), "a @b");
});

test("a range the document does not hold takes nothing out", () => {
  const { editor } = rig();
  type(editor, "a @b");
  for (const [from, to] of [
    [pos(0, 2), pos(0, 9)],
    [pos(0, 3), pos(0, 3)],
    [pos(0, 4), pos(0, 2)],
    [pos(0, -1), pos(0, 2)],
    [pos(0, 2), pos(1, 0)],
    [pos(1, 0), pos(1, 2)],
    [pos(0, 9), pos(0, 10)],
    [pos(1, 0), pos(0, 2)],
  ] as const)
    assert.equal(editor.remove(from, to), false, `${JSON.stringify([from, to])}`);
  assert.equal(md(editor.state), "a @b");
});
