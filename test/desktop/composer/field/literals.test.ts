/**
 * The fixed strings of Swift's `ComposerMarkdownTests` (the writer) and `ComposerFieldTests` (the tools, Return, links, undo), run
 * on the model, the operations, the undo stack and the writer. 66 cases of the 114 probe C ported; the 48 that read Markdown
 * (`parse`, `restored`) are the reader's and wait for the next unit (see the ledger of U5a). A document that a Swift test builds
 * with `restored(from:)` is written here as the model it reads to.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Doc, Marks } from "../../../../desktop/pages/composer/field/model.ts";
import * as ops from "../../../../desktop/pages/composer/field/ops.ts";
import { serialize } from "../../../../desktop/pages/composer/field/serialize.ts";
import { History } from "../../../../desktop/pages/composer/field/undo.ts";
import {
  both,
  CODE,
  EM,
  emptyState,
  endOf,
  field,
  link,
  md,
  range,
  STRIKE,
  STRONG,
  selecting,
  state,
  string,
} from "./rig.ts";

const one = (text: string, marks = {}) => field([[null, [[text, marks]]]]);

// ComposerMarkdownTests: the writer

test("a plain run is written as typed, never escaped", () => {
  for (const typed of [
    "__init__.py",
    "2*3*4",
    "a_b_c",
    "# not a heading is still typed",
    "[x](y)",
  ]) {
    assert.equal(serialize(one(typed)), typed);
  }
});

test("the blanks at the ends of a run stay outside its marks", () => {
  assert.equal(serialize(field([[null, [["hello ", STRONG], ["world"]]]])), "**hello** world");
  assert.equal(serialize(one(" a b ", EM)), " *a b* ");
});

test("runs that share a mark share its delimiters", () => {
  assert.equal(
    serialize(
      field([
        [
          null,
          [
            ["a", STRONG],
            ["b", both(STRONG, EM)],
            ["c", STRONG],
          ],
        ],
      ]),
    ),
    "**a*b*c**",
  );
});

test("a code span holding backticks opens with more of them", () => {
  assert.equal(serialize(one("a`b", CODE)), "`` a`b ``");
  assert.equal(serialize(field([["code", [["```"]]]])), "````\n```\n````");
});

test("a blank of any kind at the ends of a run stays as it is", () => {
  for (const typed of ["　テスト", " abc", "abc　", "\t x 　"])
    assert.equal(serialize(one(typed)), typed);
  assert.equal(serialize(one(" abc　", STRONG)), " **abc**　");
});

test("a delimiter next to punctuation and a letter moves off the punctuation", () => {
  const cases: [(readonly [string, Marks?])[], string][] = [
    [[["foo.", STRONG], ["bar"]], "**foo**.bar"],
    [[["foo"], [".bar", STRONG]], "foo.**bar**"],
    [[["a"], [",", STRONG], ["b"]], "a,b"],
    [[["..", STRONG], ["init"]], "**.**.init"],
    [[["__"], ["init", STRONG], ["__.py"]], "__**init**__.py"],
    [[["foo.", STRONG], [" bar"]], "**foo.** bar"],
  ];
  for (const [runs, expected] of cases) assert.equal(serialize(field([[null, runs]])), expected);
});

test("a mark closes before a blank when the run after it loses its punctuation", () => {
  for (const [delim, mark] of [
    ["~~", STRIKE],
    ["**", STRONG],
    ["*", EM],
  ] as const) {
    assert.equal(
      serialize(field([[null, [["7", mark], [" "], [".", mark], ["x"]]]])),
      `${delim}7${delim} .x`,
    );
  }
  assert.equal(serialize(field([[null, [["7 .", STRIKE], ["x"]]]])), "~~7~~ .x");
  assert.equal(
    serialize(field([[null, [["7 ", both(STRIKE, EM)], [".", STRIKE], ["x"]]]])),
    "~~*7*~~ .x",
  );
});

test("a code span keeps a space at both ends", () => {
  assert.equal(serialize(one(" x ", CODE)), "`  x  `");
});

test("numbers count from one in each run", () => {
  const d = field([
    ["number", [["a"]]],
    ["number", [["b"]]],
    ["bullet", [["c"]]],
    ["number", [["d"]]],
  ]);
  assert.equal(serialize(d), "1. a\n2. b\n\n- c\n\n1. d");
});

test("a link address holding a parenthesis is encoded", () => {
  assert.equal(
    serialize(field([[null, [["x", link("https://example.com/a(b)")]]]])),
    "[x](https://example.com/a(b%29)",
  );
});

// ComposerFieldTests

test("typed text reaches the model as Markdown", () => {
  let st = ops.insertText(emptyState(), "__init__.py");
  const first = md(st);
  st = ops.toggleMark(range(st, 2, 4), "strong");
  assert.deepEqual([first, md(st)], ["__init__.py", "__**init**__.py"]);
});

test("a text dropped in a block takes the block", () => {
  const cases: [Doc, number, string, string][] = [
    [field([["bullet", [["item"]]]]), 0, "Hello", "- Helloitem"],
    [field([["code", [["abcd"]]]]), 2, "x\ny", "```\nabx\nycd\n```"],
    [field([["quote", [["quoted"]]]]), 3, "x", "> quoxted"],
    [field([["h1", [["Title"]]]]), 0, "A", "# ATitle"],
  ];
  for (const [start, character, dropped, expected] of cases) {
    assert.equal(md(ops.insertText(range(state(start), character), dropped)), expected);
  }
});

test("a text dropped at the end takes the last paragraph's block, not the caret's", () => {
  const st = endOf(
    state(
      field([
        ["bullet", [["item"]]],
        [null, [["plain"]]],
      ]),
    ),
  );
  assert.equal(md(ops.insertText(st, "x\ny")), "- item\n\nplainx\ny");
});

test("each inline tool marks the selection and takes it away again", () => {
  const start = state(one("one two three"));
  for (const [name, expected] of [
    ["strong", "one **two** three"],
    ["em", "one *two* three"],
    ["strike", "one ~~two~~ three"],
    ["code", "one `two` three"],
  ] as const) {
    const on = ops.toggleMark(selecting(start, "two"), name);
    const off = ops.toggleMark(on, name);
    assert.deepEqual(
      [md(on), ops.active(on).has(name), md(off), ops.active(off).has(name)],
      [expected, true, "one two three", false],
      name,
    );
  }
});

test("a tool on the caret marks what is typed next", () => {
  let st = ops.toggleMark(range(state(one("one")), 3), "strong");
  const activeOn = ops.active(st).has("strong");
  st = ops.insertText(st, " two");
  const first = md(st);
  st = ops.insertText(ops.toggleMark(st, "strong"), " three");
  assert.deepEqual([activeOn, first, md(st)], [true, "one **two**", "one **two** three"]);
});

test("a block tool sets the caret's paragraph and takes it away again", () => {
  const start = state(
    field([
      [null, [["one"]]],
      [null, [["two"]]],
      [null, [["three"]]],
    ]),
  );
  for (const [type, markdown] of [
    ["bullet", "- two"],
    ["number", "1. two"],
    ["quote", "> two"],
    ["code", "```\ntwo\n```"],
    ["h1", "# two"],
    ["h3", "### two"],
  ] as const) {
    const on = ops.setBlock(range(start, 5), type);
    const off = ops.setBlock(on, type);
    assert.deepEqual(
      [md(on), ops.active(on).has(`block:${type}`), md(off)],
      [`one\n\n${markdown}\n\nthree`, true, "one\ntwo\nthree"],
      type,
    );
  }
});

test("a block tool takes every paragraph the selection touches", () => {
  const start = state(
    field([
      [null, [["one"]]],
      [null, [["two"]]],
      [null, [["three"]]],
    ]),
  );
  const on = ops.setBlock(range(start, 2, 5), "number");
  assert.deepEqual(
    [md(on), md(ops.setBlock(on, "p"))],
    ["1. one\n2. two\n\nthree", "one\ntwo\nthree"],
  );
});

test("headings swap and Normal clears them", () => {
  const h2 = ops.setBlock(ops.setBlock(state(one("title")), "h1"), "h2");
  assert.deepEqual(
    [md(h2), ops.active(h2).has("block:h2"), md(ops.setBlock(h2, "p"))],
    ["## title", true, "title"],
  );
});

test("a block tool on an empty last paragraph sets the next typed line", () => {
  const st = ops.insertText(ops.setBlock(ops.newline(range(state(one("a")), 1)), "bullet"), "b");
  assert.equal(md(st), "a\n\n- b");
});

test("a link is set on the selection, taken away at the caret or typed as its own text", () => {
  const url = ops.linkAddress("example.com/a") as string;
  let st = ops.setLink(selecting(state(one("see the site now")), "the site"), url);
  const a = md(st);
  st = range(st, 6);
  const active = ops.active(st).has("link");
  st = ops.setLink(st, null);
  const b = md(st);
  st = ops.setLink(range(st, 3), url);
  assert.deepEqual(
    [url, a, active, b, md(st)],
    [
      "https://example.com/a",
      "see [the site](https://example.com/a) now",
      true,
      "see the site now",
      "see[https://example.com/a](https://example.com/a) the site now",
    ],
  );
});

test("only a web address makes a link", () => {
  for (const typed of ["", "not a link", "ftp://example.com", "javascript:alert(1)", "https://"]) {
    assert.equal(ops.linkAddress(typed), null, typed);
  }
  assert.notEqual(ops.linkAddress(" http://example.com/x "), null);
});

test("one undo takes a tool back", () => {
  const history = new History();
  const before = selecting(state(one("one two three")), "two");
  const after = ops.toggleMark(before, "strong");
  history.record("tool", { doc: before.doc, sel: before.sel }, { doc: after.doc, sel: after.sel });
  assert.deepEqual(
    [md(after), serialize(history.undo()?.doc as never)],
    ["one **two** three", "one two three"],
  );
});

test("Command-B and Command-I do bold and italic", () => {
  const st = ops.toggleMark(
    ops.toggleMark(selecting(state(one("one two three")), "two"), "strong"),
    "em",
  );
  assert.equal(md(st), "one ***two*** three");
});

test("Shift-Return in a list adds an item and on an empty item ends the list", () => {
  let st = ops.insertText(ops.newline(range(state(field([["bullet", [["a"]]]])), 1)), "b");
  const first = md(st);
  st = ops.insertText(ops.newline(ops.newline(st)), "c");
  assert.deepEqual([first, md(st)], ["- a\n- b", "- a\n- b\n\nc"]);
});

test("Shift-Return in a code block adds a line, and after a heading starts a paragraph", () => {
  const code = ops.insertText(ops.newline(range(state(field([["code", [["one"]]]])), 3)), "two");
  assert.equal(md(code), "```\none\ntwo\n```");
  const heading = ops.insertText(
    ops.newline(range(state(field([["h1", [["title"]]]])), 5)),
    "body",
  );
  assert.equal(md(heading), "# title\n\nbody");
});

test("Remove link works at the caret right after a link", () => {
  const url = "https://example.com/a";
  const st = range(state(field([[null, [["see "], ["the site", link(url)], [" now"]]]])), 12);
  assert.deepEqual(
    [ops.active(st).has("link"), md(ops.setLink(st, null))],
    [true, "see the site now"],
  );
});

test("Remove link takes a whole link off mixed styles", () => {
  const url = ops.linkAddress("example.com/a") as string;
  const start = state(field([[null, [["a "], ["b", STRONG], [" c"]]]]));
  const linked = ops.setLink(selecting(start, "a b c"), url);
  assert.deepEqual(
    [md(linked), md(ops.setLink(range(linked, 3), null))],
    ["[a **b** c](https://example.com/a)", "a **b** c"],
  );
});

test("a block tool turned on in an empty field turns off again", () => {
  const on = ops.setBlock(emptyState(), "bullet");
  const off = ops.setBlock(on, "bullet");
  assert.deepEqual(
    [
      ops.active(on).has("block:bullet"),
      ops.active(off).has("block:p"),
      md(ops.insertText(off, "x")),
    ],
    [true, true, "x"],
  );
});

test("a block tool over all of a list and its empty last line takes the list off", () => {
  const st = ops.setBlock(
    ops.selectAll(ops.newline(range(state(field([["bullet", [["a"]]]])), 1))),
    "bullet",
  );
  assert.deepEqual([st.doc.blocks[0]?.type, md(st).includes("- ")], ["p", false]);
});

test("a text typed after a link is not part of it", () => {
  const url = ops.linkAddress("example.com/a") as string;
  const linked = ops.setLink(selecting(state(one("see the site")), "the site"), url);
  assert.equal(
    md(ops.insertText(range(linked, 12), " now")),
    "see [the site](https://example.com/a) now",
  );
  const typed = ops.insertText(
    ops.setLink(range(state(one("a ")), 2), ops.linkAddress("example.com")),
    " more",
  );
  assert.equal(md(typed), "a [https://example.com](https://example.com) more");
});

test("Shift-Return after a heading with text below starts a plain paragraph", () => {
  const start = state(
    field([
      ["h1", [["title"]]],
      [null, [["body"]]],
    ]),
  );
  const st = ops.newline(range(start, 5));
  assert.deepEqual(
    [string(st), st.doc.blocks[0]?.type, st.doc.blocks[1]?.type, md(st).includes("# \n")],
    ["title\n\nbody", "h1", "p", false],
  );
});

test("a block tool takes only the paragraphs a selection reaches into", () => {
  const start = state(
    field([
      [null, [["a"]]],
      [null, [["b"]]],
    ]),
  );
  assert.equal(md(ops.setBlock(range(start, 1, 2), "bullet")), "a\n\n- b");
});

test("the row follows Shift-Return that ends a list", () => {
  const first = ops.newline(range(state(field([["bullet", [["a"]]]])), 1));
  const second = ops.newline(first);
  assert.deepEqual(
    [string(first), ops.active(first).has("block:bullet"), ops.active(second).has("block:p")],
    ["a\n", true, true],
  );
});

// ---- the writer's cost

test("1,600 alternating blank-only runs are written in linear time", () => {
  const runs: [string, Marks][] = Array.from({ length: 1600 }, (_, i) => [
    " ",
    i % 2 ? STRONG : EM,
  ]);
  const d = field([[null, runs]]);
  const start = performance.now();
  const out = serialize(d);
  const ms = performance.now() - start;
  // Measured before the fix: 1.4 s. The limit leaves room for a slow runner.
  assert.ok(ms < 300, `${ms} ms`);
  assert.equal(out, " ".repeat(1600));
});
