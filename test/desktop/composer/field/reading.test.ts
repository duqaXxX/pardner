/**
 * 48 fixed strings that need the reader (`parse`, `restored`),
 * owed by U5a's ledger, and the rules of the reader and of the identity check: the markers of a chip
 * go back on its U+FFFC, a draft over the bound comes back as typed, an unsafe link is never read as a link.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ATOM,
  type Doc,
  type Marks,
  ordered,
  textOf,
} from "../../../../desktop/pages/composer/field/model.ts";
import * as ops from "../../../../desktop/pages/composer/field/ops.ts";
import {
  parse,
  plain,
  restored,
  TOO_LONG,
} from "../../../../desktop/pages/composer/field/parse.ts";
import { serialize } from "../../../../desktop/pages/composer/field/serialize.ts";
import { CODE, EM, endOf, field, link, md, STRIKE, STRONG, string } from "./rig.ts";

/** Each paragraph's block and its runs' text and marks. */
function shape(d: Doc): string[] {
  return d.blocks.map((b) => {
    const runs = b.runs.map((r) => {
      const m: string[] = [];
      if (r.marks.strong) m.push("strong");
      if (r.marks.em) m.push("emphasis");
      if (r.marks.code) m.push("code");
      if (r.marks.strike) m.push("strike");
      if (r.marks.link) m.push(`link:${r.marks.link}`);
      return `${r.text}[${m.join(",")}]`;
    });
    return `${b.type === "p" ? "plain" : b.type}: ${runs.join("")}`;
  });
}
const text = (d: Doc): string => d.blocks.map(textOf).join("\n");
const state = (markdown: string) => ({
  doc: restored(markdown),
  sel: { a: { b: 0, o: 0 }, f: { b: 0, o: 0 } },
  pending: null,
});

// the writer

test("every construct of the subset keeps its Markdown", () => {
  for (const markdown of [
    "**bold**",
    "*italic*",
    "~~gone~~",
    "`code`",
    "***both***",
    "[text](https://example.com/a)",
    "# One",
    "## Two",
    "### Three",
    "- a\n- b",
    "1. a\n2. b\n3. c",
    "> quoted",
    "```\nlet x = 1\n\nlet y = 2\n```",
    "plain\nsecond line",
    "a **b *c* d** e",
    "- **b** item",
    "# **x** heading",
    "- one\n\ntext after",
    "> q\n\ntext after",
    "# T\n\ntext\n\n- a\n- b\n\n> q\n\n```\ncode\n```",
  ]) {
    assert.equal(serialize(parse(markdown)), markdown, JSON.stringify(markdown));
  }
});

test("a Markdown reads as the field's attributes", () => {
  assert.deepEqual(shape(parse("a **b *c*** ~~d~~ `e` [f](https://example.com)")), [
    "plain: a []b [strong]c[strong,emphasis] []d[strike] []e[code] []f[link:https://example.com]",
  ]);
  assert.deepEqual(shape(parse("# H\n\n- a\n- b\n\n1. c\n\n> q\n\n```\nx\ny\n```")), [
    "h1: H[]",
    "bullet: a[]",
    "bullet: b[]",
    "number: c[]",
    "quote: q[]",
    "code: x[]",
    "code: y[]",
  ]);
});

test("a heading deeper than three reads as the third", () => {
  assert.deepEqual(shape(parse("###### Deep")), ["h3: Deep[]"]);
});

test("what is outside the subset reads as plain text", () => {
  const table = parse("| a | b |\n|---|---|\n| 1 | 2 |");
  assert.ok(table.blocks.some((b) => textOf(b).length > 0));
  assert.ok(shape(table).every((s) => s.startsWith("plain:")));
});

test("every construct of the field keeps its text", () => {
  for (const paragraphs of [
    [[null, [["a "], ["bold", STRONG], [" b"]]]],
    [[null, [["both", { ...STRONG, ...EM }]]]],
    [
      [
        null,
        [
          ["x", STRIKE],
          ["y", CODE],
        ],
      ],
    ],
    [
      [null, [["one"]]],
      [null, [["two"]]],
    ],
    [
      ["h2", [["Head"]]],
      [null, [["body"]]],
    ],
    [
      ["bullet", [["a"]]],
      ["bullet", [["b", EM]]],
      ["number", [["c"]]],
    ],
    [
      ["quote", [["q"]]],
      ["code", [["one"]]],
      ["code", [["two"]]],
    ],
    [[null, [["see "], ["site", link("https://example.com/a?b=1")]]]],
  ] as const) {
    const doc = field(paragraphs);
    const markdown = serialize(doc);
    assert.deepEqual(shape(parse(markdown)), shape(doc), markdown);
  }
});

test("a code span holding backticks opens with more of them and reads back", () => {
  assert.equal(serialize(parse("`` a`b ``")), "`` a`b ``");
});

test("a mark closes before a blank when the run after it loses its punctuation: the text of the read", () => {
  for (const delim of ["~~", "**", "*"]) {
    assert.equal(text(parse(`${delim}7${delim} .x`)), "7 .x", delim);
  }
});

test("a code span keeps a space at both ends: the text of the read", () => {
  for (const [marks, expected] of [
    [" x ", " x "],
    ["  ", "  "],
    [" a`b ", " a`b "],
  ] as const) {
    const markdown = serialize(field([[null, [[marks, CODE]]]]));
    assert.equal(text(parse(markdown)), expected, JSON.stringify(marks));
  }
});

// the field

test("a text a failed send gives back reads as rich text", () => {
  const st = state("a **b**");
  assert.equal(string(st), "a b");
  assert.equal(st.doc.blocks[0]?.runs[1]?.marks.strong, true);
  assert.equal(md(st), "a **b**");
});

test("a text that does not read back as it was is given back as typed", () => {
  for (const typed of [
    "fix __init__.py",
    "a\n\nb",
    "  x",
    " /cmd",
    "* item",
    "3. third",
    "x &amp; y",
    "a\\_b",
  ]) {
    const st = state(typed);
    const after = ops.insertText(endOf(st), "!");
    assert.equal(string(st), typed, JSON.stringify(typed));
    assert.ok(
      st.doc.blocks.every((b) => b.type === "p" && b.runs.every((r) => !r.marks.strong)),
      typed,
    );
    assert.equal(md(st), typed);
    assert.equal(md(after), `${typed}!`);
  }
});

// The rules of the reader and of the identity check

test("the markers of a draft go back on its U+FFFC, in order", () => {
  const d = restored(`a${ATOM}b ${ATOM}`, ["x", "y"]);
  const atoms = d.blocks.flatMap((b) => b.runs.filter((r) => r.atom !== undefined));
  assert.deepEqual(
    atoms.map((r) => r.atom),
    ["x", "y"],
  );
  assert.equal(text(d), `a${ATOM}b ${ATOM}`);
  // The same through the typed path, which keeps the markers as well.
  const typed = restored(`fix __init__.py ${ATOM}`, ["x"]);
  assert.deepEqual(
    typed.blocks.flatMap((b) => b.runs.map((r) => r.atom)).filter((a) => a !== undefined),
    ["x"],
  );
});

test("a U+FFFC with no marker is an atom of its own, bare, never plain text", () => {
  const d = parse(`a${ATOM}`);
  const atom = d.blocks[0]?.runs.find((r) => r.atom !== undefined);
  assert.ok(atom?.atom, "an atom with an id");
  assert.equal(text(d), `a${ATOM}`);
});

test("a marked chip keeps the marks around it", () => {
  const d = restored(`**a${ATOM}b**`, ["x"]);
  assert.deepEqual(
    d.blocks[0]?.runs.map((r) => [r.text, r.atom, !!r.marks.strong]),
    [
      ["a", undefined, true],
      [ATOM, "x", true],
      ["b", undefined, true],
    ],
  );
});

test("plain keeps every line as a plain paragraph and reads nothing", () => {
  const d = plain("# a\n\n- b\n**c**");
  assert.deepEqual(shape(d), ["plain: # a[]", "plain: ", "plain: - b[]", "plain: **c**[]"]);
});

test("the empty text is the empty field", () => {
  for (const d of [parse(""), restored(""), plain("")]) {
    assert.equal(d.blocks.length, 1);
    assert.equal(d.blocks[0]?.type, "p");
    assert.equal(d.blocks[0]?.runs.length, 0);
  }
});

test("a text over the bound is given back as typed, and reads in a bounded time", () => {
  const long = `**a** ${"word ".repeat(Math.ceil(TOO_LONG / 5))}`.trimEnd();
  // It would read back whole if it were read: only the bound gives it back as typed.
  const started = performance.now();
  const d = restored(long);
  assert.ok(performance.now() - started < 5000);
  assert.ok(d.blocks.every((b) => b.type === "p" && b.runs.every((r) => !r.marks.strong)));
  assert.equal(text(d), long);
  // At the bound it still reads.
  assert.equal(restored(`**${"a".repeat(TOO_LONG - 4)}**`).blocks[0]?.runs[0]?.marks.strong, true);
});

test("a link that is not a web address is not read as a link", () => {
  // The writer writes the address as the field holds it; a reader that kept `javascript:` would put it back in the field.
  const d = parse("[x](javascript:alert(1))");
  assert.ok(d.blocks.every((b) => b.runs.every((r) => r.marks.link === undefined)));
  assert.equal(restored("[x](javascript:alert(1))").blocks[0]?.runs[0]?.marks.link, undefined);
});

test("an image reads as its alt text, with no address", () => {
  assert.equal(text(parse("see ![a cat](https://example.com/c.png)")), "see a cat");
});

test("a line end of every kind splits a paragraph, and no run holds one", () => {
  for (const markdown of ["a\nb", "a\r\nb", "a\rb", "a  \nb", "a\\\nb"]) {
    const d = parse(markdown);
    assert.deepEqual(d.blocks.map(textOf), ["a", "b"], JSON.stringify(markdown));
    assert.ok(d.blocks.every((b) => b.runs.every((r) => !/[\r\n]/.test(r.text))));
  }
});

test("a quote and a list item around one text read as the list item, and the draft is given back as typed", () => {
  // The innermost of the two would win; the reader does not say which is, so the item wins (accepted: neither writes back as it was).
  assert.deepEqual(shape(parse("- > a")), ["bullet: a[]"]);
  assert.deepEqual(shape(parse("> - a")), ["bullet: a[]"]);
  assert.equal(text(restored("> - a")), "> - a");
  assert.equal(restored("> - a").blocks[0]?.type, "p");
});

test("a thematic break and an empty list item read as nothing, an empty fence as one empty code line", () => {
  assert.deepEqual(shape(parse("a\n\n---\n\nb")), ["plain: a[]", "plain: b[]"]);
  assert.deepEqual(shape(parse("-")), ["plain: "]);
  assert.equal(parse("").blocks.length, 1);
  assert.deepEqual(shape(parse("```\n\n```")), ["code: "]);
});

test("the selection helpers of the model accept what the reader gives", () => {
  const d = parse("a **b**");
  assert.deepEqual(ordered({ a: { b: 0, o: 1 }, f: { b: 0, o: 0 } })[0], { b: 0, o: 0 });
  assert.equal(textOf(d.blocks[0] as Doc["blocks"][number]), "a b");
});

test("marks of a read are on the runs, with no false value", () => {
  const marks: Marks | undefined = parse("**x**").blocks[0]?.runs[0]?.marks;
  assert.deepEqual({ ...marks }, { strong: true });
});

test("code that holds a blank or a hidden code point is read back as code, with its own letters", () => {
  // The message view writes these as `[U+XXXX]`; the field holds what was typed, or the draft would not read back.
  for (const blank of ["\u00a0", "\u3000", "\u202f", "\u200d", "\u200b"]) {
    const markdown = `run \`a${blank}b\` now`;
    const d = restored(markdown);
    assert.deepEqual(shape(d), [`plain: run []a${blank}b[code] now[]`], markdown);
    assert.equal(serialize(d), markdown);
  }
});
