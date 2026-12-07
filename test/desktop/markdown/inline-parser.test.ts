/**
 * The inline parser's rules by name: each named case of the first table is what Foundation gave on macOS 27.2.1
 * (Swift 6.4.2, 2026-12-07), written out so that a failure says which rule broke; the others hold the edges
 * of the brief (limits, empty and odd input, the `links` of several blocks) and the parity quirks Foundation has.
 * The 2,600 inputs of `fixtures/inline-structure.json` are the wide check, in `inline-structure.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { htmlInlines, inlines } from "../../../desktop/pages/shared/markdown/inline-parser.ts";
import type { Inline } from "../../../desktop/pages/shared/markdown/tree.ts";
import { drawn, type Piece } from "./drawn.ts";

const NAMED: { name: string; input: string; pieces: Piece[]; links: string[] }[] = [
  {
    name: "emphasis, strong, strike and their nesting",
    input: "*a* **b** ~~c~~ ***d*** *e **f** g*",
    pieces: [
      {
        kind: "paragraph",
        runs: [
          { text: "a", emphasis: true },
          { text: " " },
          { text: "b", strong: true },
          { text: " " },
          { text: "c", strike: true },
          { text: " " },
          { text: "d", emphasis: true, strong: true },
          { text: " " },
          { text: "e ", emphasis: true },
          { text: "f", emphasis: true, strong: true },
          { text: " g", emphasis: true },
        ],
      },
    ],
    links: [],
  },
  {
    name: "an underscore inside a word is no emphasis",
    input: "snake_case_name and _real_",
    pieces: [
      {
        kind: "paragraph",
        runs: [{ text: "snake_case_name and " }, { text: "real", emphasis: true }],
      },
    ],
    links: [],
  },
  {
    name: "emphasis closed by the odd-match rule of three",
    input: "*foo**bar**baz*",
    pieces: [
      {
        kind: "paragraph",
        runs: [
          { text: "foo", emphasis: true },
          { text: "bar", emphasis: true, strong: true },
          { text: "baz", emphasis: true },
        ],
      },
    ],
    links: [],
  },
  {
    name: "a code span is ground in a paragraph",
    input: "use `npm i` now",
    pieces: [
      {
        kind: "paragraph",
        runs: [{ text: "use " }, { text: "npm i", code: "ground" }, { text: " now" }],
      },
    ],
    links: [],
  },
  {
    name: "a code span is muted in a list item",
    input: "- use `npm i` now",
    pieces: [
      {
        kind: "paragraph",
        runs: [{ text: "use " }, { text: "npm i", code: "muted" }, { text: " now" }],
      },
    ],
    links: [],
  },
  {
    name: "a code span in a table cell is muted",
    input: "|a|\n|-|\n|`x`|",
    pieces: [{ kind: "table", rows: [[[{ text: "a" }]], [[{ text: "x", code: "muted" }]]] }],
    links: [],
  },
  {
    name: "a code span keeps emphasis marks as written",
    input: "`*a*` and *`b`*",
    pieces: [
      {
        kind: "paragraph",
        runs: [{ text: "*a*", code: "ground" }, { text: " and " }, { text: "b", code: "ground" }],
      },
    ],
    links: [],
  },
  {
    name: "an inline link with a title",
    input: '[a](http://x.com "t") and [b](<http://y.com/a b>)',
    pieces: [
      {
        kind: "paragraph",
        runs: [{ text: "a", link: 0 }, { text: " and " }, { text: "b", link: 1 }],
      },
    ],
    links: ["http://x.com", "http://y.com/a%20b"],
  },
  {
    name: "a reference link through a definition",
    input: "[a][r] [r] [r][]\n\n[r]: http://x.com/p",
    pieces: [
      {
        kind: "paragraph",
        runs: [
          { text: "a", link: 0 },
          { text: " " },
          { text: "r", link: 0 },
          { text: " " },
          { text: "r", link: 0 },
        ],
      },
    ],
    links: ["http://x.com/p"],
  },
  {
    name: "the same address is one entry",
    input: "[a](http://x.com) [b](http://x.com/) [c](http://x.com)",
    pieces: [
      {
        kind: "paragraph",
        runs: [
          { text: "a", link: 0 },
          { text: " " },
          { text: "b", link: 1 },
          { text: " " },
          { text: "c", link: 0 },
        ],
      },
    ],
    links: ["http://x.com", "http://x.com/"],
  },
  {
    name: "a link that isKept refuses is its text",
    input:
      "[a](javascript:x) [b](http://localhost/) [c](mailto:a@example.com) [d](http://a.b) [e](/rel)",
    pieces: [{ kind: "paragraph", runs: [{ text: "a b c d e" }] }],
    links: [],
  },
  {
    name: "an image is its text and its address",
    input: '![alt *x*](http://x.com/i.png "t") then ![](http://x.com/j.png)',
    pieces: [
      {
        kind: "paragraph",
        runs: [{ text: "alt x (http://x.com/i.png) then  (http://x.com/j.png)" }],
      },
    ],
    links: [],
  },
  {
    name: "an image inside a link keeps the link only",
    input: "[![alt](http://x.com/i.png)](http://y.com)",
    pieces: [{ kind: "paragraph", runs: [{ text: "alt", link: 0 }] }],
    links: ["http://y.com"],
  },
  {
    name: "autolinks: angle, bare and www",
    input: "<http://x.com/a> http://x.org/b. www.x.net/c, <a@example.com>",
    pieces: [
      {
        kind: "paragraph",
        runs: [
          { text: "http://x.com/a", link: 0 },
          { text: " " },
          { text: "http://x.org/b", link: 1 },
          { text: ". " },
          { text: "www.x.net/c", link: 2 },
          { text: ", a@example.com" },
        ],
      },
    ],
    links: ["http://x.com/a", "http://x.org/b", "http://www.x.net/c"],
  },
  {
    name: "character references and escapes",
    input: "&amp; &copy; &#35; &#x1F600; &bogus; \\* \\a",
    pieces: [{ kind: "paragraph", runs: [{ text: "& © # 😀 &bogus; * \\a" }] }],
    links: [],
  },
  {
    name: "breaks: soft, hard by spaces and by backslash",
    input: "a\nb  \nc\\\nd",
    pieces: [{ kind: "paragraph", runs: [{ text: "a\nb\nc\nd" }] }],
    links: [],
  },
  {
    name: "inline HTML stays as text",
    input: "a <b>x</b> <!-- c --> <?p?> y",
    pieces: [{ kind: "paragraph", runs: [{ text: "a <b>x</b> <!-- c --> <?p?> y" }] }],
    links: [],
  },
  {
    name: "a link inside a link is not nested",
    input: "[a [b](http://y.com)](http://x.com)",
    pieces: [
      {
        kind: "paragraph",
        runs: [
          { text: "[a " },
          { text: "b", link: 0 },
          { text: "](" },
          { text: "http://x.com", link: 1 },
          { text: ")" },
        ],
      },
    ],
    links: ["http://y.com", "http://x.com"],
  },
  {
    name: "emphasis inside a link is dropped",
    input: "[*a* **b** `c`](http://x.com)",
    pieces: [{ kind: "paragraph", runs: [{ text: "a b c", link: 0 }] }],
    links: ["http://x.com"],
  },
  {
    name: "a title with entities and escapes",
    input: '[a](http://x.com "&quot;\\"")',
    pieces: [{ kind: "paragraph", runs: [{ text: "a", link: 0 }] }],
    links: ["http://x.com"],
  },
  {
    name: "parentheses in an address: balanced and escaped",
    input: "[a](http://x.com/a(b)c) [d](http://x.com/a\\)b)",
    pieces: [
      { kind: "paragraph", runs: [{ text: "a", link: 0 }, { text: " " }, { text: "d", link: 1 }] },
    ],
    links: ["http://x.com/a(b)c", "http://x.com/a)b"],
  },
  {
    name: "tildes: two pair, one pairs, three do not",
    input: "~a~ ~~b~~ ~~~c~~~",
    pieces: [
      {
        kind: "paragraph",
        runs: [
          { text: "a", strike: true },
          { text: " " },
          { text: "b", strike: true },
          { text: " ~~~c~~~" },
        ],
      },
    ],
    links: [],
  },
  {
    name: "a NUL and a replacement character",
    input: "a\u0000b � c",
    pieces: [{ kind: "paragraph", runs: [{ text: "a�b � c" }] }],
    links: [],
  },
  {
    name: "a line separator ends a paragraph and is trimmed",
    input: "a ",
    pieces: [{ kind: "paragraph", runs: [{ text: "a" }] }],
    links: [],
  },
  {
    name: "a combining mark joins the run before it",
    input: "*e*́ and e*́*",
    pieces: [{ kind: "paragraph", runs: [{ text: "é and " }, { text: "é", emphasis: true }] }],
    links: [],
  },
  {
    name: "a ZWSP and a bidi mark are shown",
    input: "a​b ‮ c",
    pieces: [{ kind: "paragraph", runs: [{ text: "a​b [U+202E] c" }] }],
    links: [],
  },
  {
    name: "emphasis flanking by Unicode punctuation and space",
    input: "*“a”* a*—*b * x* “*x*”",
    pieces: [
      {
        kind: "paragraph",
        runs: [
          { text: "“a”", emphasis: true },
          { text: " a*—" },
          { text: "b * x", emphasis: true },
          { text: " “" },
          { text: "x", emphasis: true },
          { text: "”" },
        ],
      },
    ],
    links: [],
  },
  {
    name: "a tab and runs of blanks in prose",
    input: "a\tb   c",
    pieces: [{ kind: "paragraph", runs: [{ text: "a\tb   c" }] }],
    links: [],
  },
  {
    name: "a hard break at the end of a paragraph",
    input: "a\\",
    pieces: [{ kind: "paragraph", runs: [{ text: "a\\" }] }],
    links: [],
  },
  {
    name: "a heading's emphasis",
    input: "# a *b*",
    pieces: [{ kind: "heading", runs: [{ text: "a " }, { text: "b", emphasis: true }] }],
    links: [],
  },
  {
    name: "a list item's link",
    input: "- [a](http://x.com)",
    pieces: [{ kind: "paragraph", runs: [{ text: "a", link: 0 }] }],
    links: ["http://x.com"],
  },
  {
    name: "a quote's soft break",
    input: "> a\n> b",
    pieces: [{ kind: "paragraph", runs: [{ text: "a\nb" }] }],
    links: [],
  },
  {
    name: "a bare URL with trailing punctuation and parentheses",
    input: "(http://x.com/a_(b)) and http://x.com/a).",
    pieces: [
      {
        kind: "paragraph",
        runs: [
          { text: "(" },
          { text: "http://x.com/a_(b)", link: 0 },
          { text: ") and " },
          { text: "http://x.com/a", link: 1 },
          { text: ")." },
        ],
      },
    ],
    links: ["http://x.com/a_(b)", "http://x.com/a"],
  },
  {
    name: "a bare URL is cut at an angle bracket and a tilde run",
    input: "http://x.com/a<b http://x.com/a~~b",
    pieces: [
      {
        kind: "paragraph",
        runs: [
          { text: "http://x.com/a", link: 0 },
          { text: "<b " },
          { text: "http://x.com/a~~b", link: 1 },
        ],
      },
    ],
    links: ["http://x.com/a", "http://x.com/a~~b"],
  },
  {
    name: "an email in angle brackets and a bare one",
    input: "<a@example.com> a@example.com",
    pieces: [{ kind: "paragraph", runs: [{ text: "a@example.com a@example.com" }] }],
    links: [],
  },
  {
    name: "a URI autolink of any scheme is a link only when kept",
    input: "<irc://a.b/c> <mailto:a@example.com> <http://a.co>",
    pieces: [
      {
        kind: "paragraph",
        runs: [{ text: "irc://a.b/c mailto:a@example.com " }, { text: "http://a.co", link: 0 }],
      },
    ],
    links: ["http://a.co"],
  },
  {
    name: "raw HTML with a failed comment",
    input: "<!-- a <![CDATA[ b ]]> <!A b>",
    pieces: [{ kind: "paragraph", runs: [{ text: "<!-- a <![CDATA[ b ]]> <!A b>" }] }],
    links: [],
  },
  {
    name: "emphasis that spans a soft break",
    input: "*a\nb*",
    pieces: [{ kind: "paragraph", runs: [{ text: "a\nb", emphasis: true }] }],
    links: [],
  },
  {
    name: "an image whose alt is flat and has a break",
    input: "![a\nb](http://x.com)",
    pieces: [{ kind: "paragraph", runs: [{ text: "ab (http://x.com)" }] }],
    links: [],
  },
  {
    name: "a code span with a line end",
    input: "`a\nb`",
    pieces: [{ kind: "paragraph", runs: [{ text: "a b", code: "ground" }] }],
    links: [],
  },
  {
    name: "a link text with a break",
    input: "[a\nb](http://x.com) [c  \nd](http://x.com)",
    pieces: [
      {
        kind: "paragraph",
        runs: [{ text: "ab", link: 0 }, { text: " " }, { text: "cd", link: 0 }],
      },
    ],
    links: ["http://x.com"],
  },
];

test("each named rule is read as Foundation reads it", () => {
  for (const one of NAMED) {
    assert.deepEqual(drawn(one.input), { pieces: one.pieces, links: one.links }, one.name);
  }
});

const read = (
  text: string,
  links: string[] = [],
  data = false,
  definitions = new Map<string, string>(),
) => inlines(text, definitions, links, data);

test("an empty text and a text of blanks draw nothing and add no link", () => {
  const links: string[] = [];
  assert.deepEqual(read("", links), []);
  assert.deepEqual(read(" \t ", links), [{ text: " \t " }]);
  assert.deepEqual(links, []);
  assert.deepEqual(htmlInlines(""), []);
});

test("a lone surrogate is kept and never breaks the parse", () => {
  assert.deepEqual(read("*a\ud800b*"), [{ text: "a\ud800b", emphasis: true }]);
  assert.deepEqual(read("a\ud800"), [{ text: "a\ud800" }]);
  assert.deepEqual(read("\udc00*a*"), [{ text: "\udc00" }, { text: "a", emphasis: true }]);
});

test("a NUL is a replacement character, read before the inline syntax", () => {
  assert.deepEqual(drawn("*a\u0000*").pieces, [
    { kind: "paragraph", runs: [{ text: "a\ufffd", emphasis: true }] },
  ]);
});

test("the links of several blocks share one list, and a kept address is added once", () => {
  const links: string[] = [];
  assert.deepEqual(read("[a](http://x.com) [b](http://y.com)", links), [
    { text: "a", link: 0 },
    { text: " " },
    { text: "b", link: 1 },
  ]);
  assert.deepEqual(read("[c](http://y.com) [d](http://z.com)", links), [
    { text: "c", link: 1 },
    { text: " " },
    { text: "d", link: 2 },
  ]);
  assert.deepEqual(links, ["http://x.com", "http://y.com", "http://z.com"]);
});

test("a link that is not kept leaves the list as it was", () => {
  const links: string[] = [];
  assert.deepEqual(read("[a](javascript:x) [b](http://127.0.0.1/)", links), [{ text: "a b" }]);
  assert.deepEqual(links, []);
});

test("`data` makes a code span muted and `paragraph` trims one line end", () => {
  assert.deepEqual(read("`a`", [], false), [{ text: "a", code: "ground" }]);
  assert.deepEqual(read("`a`", [], true), [{ text: "a", code: "muted" }]);
  assert.deepEqual(inlines("a\n", new Map(), [], false, true), [{ text: "a" }]);
  assert.deepEqual(inlines("a\n", new Map(), [], false), [{ text: "a\n" }]);
  assert.deepEqual(inlines("a ", new Map(), [], false, true), [{ text: "a" }]);
  assert.deepEqual(inlines("\n", new Map(), [], false, true), []);
});

test("block HTML is drawn as written, with no inline syntax read and no line end taken", () => {
  assert.deepEqual(drawn("<div>\n*a*\n</div>"), {
    pieces: [{ kind: "paragraph", runs: [{ text: "<div>\n*a*\n</div>" }] }],
    links: [],
  });
});

test("a reference resolves through the definitions of the document, case and blanks folded", () => {
  assert.deepEqual(drawn("[A  b]\n\n[a b]: http://x.com"), {
    pieces: [{ kind: "paragraph", runs: [{ text: "A  b", link: 0 }] }],
    links: ["http://x.com"],
  });
  assert.deepEqual(read("[a][r]", [], false, new Map([["R", "http://x.com"]])), [
    { text: "a", link: 0 },
  ]);
});

test("an address of 32 nested parentheses is a link and one of 33 is not", () => {
  const link = (depth: number) =>
    read(`[a](http://x.com/${"(".repeat(depth)}${")".repeat(depth)})`);
  assert.deepEqual(link(32)[0], { text: "a", link: 0 });
  assert.equal(link(33)[0]?.text, "[a](");
});

test("a label of 1000 characters resolves and one of 1001 does not", () => {
  const first = (size: number) => {
    const name = "b".repeat(size);
    return drawn(`[x][${name}]\n\n[${name}]: http://x.com`).pieces[0] as Piece & { runs: Inline[] };
  };
  assert.deepEqual(first(1_000).runs[0], { text: "x", link: 0 });
  assert.equal(first(1_001).runs[0]?.text.startsWith("[x][bbb"), true);
});

test("a label is limited in bytes of UTF-8 and an escape counts two", () => {
  const resolved = (name: string) => {
    const first = drawn(`[x][${name}]\n\n[${name}]: http://x.com`).pieces[0];
    return first !== undefined && "runs" in first && first.runs[0]?.link === 0;
  };
  assert.equal(resolved("\u00e4".repeat(500)), true);
  assert.equal(resolved("\u00e4".repeat(501)), false);
  assert.equal(resolved("\u{1f600}".repeat(250)), true);
  assert.equal(resolved("\u{1f600}".repeat(251)), false);
  assert.equal(resolved(`${"y".repeat(998)}\\]`), true);
  assert.equal(resolved(`${"y".repeat(999)}\\]`), false);
});

test("a link title may end on an escaped delimiter, and a title of parentheses does not nest", () => {
  const link = (text: string) => read(text, [])[0];
  assert.deepEqual(link('[a](http://x.com "t\\")'), { text: "a", link: 0 });
  assert.deepEqual(link('[a](http://x.com "t\\"x")'), { text: "a", link: 0 });
  assert.deepEqual(link("[a](http://x.com (t\\)x))"), { text: "a", link: 0 });
  assert.equal(link("[a](http://x.com (t(x))")?.text, "[a](");
  assert.equal(link('[a](http://x.com "t" x)')?.text, "[a](");
});

test("a run of a hundred tildes is text, and two pair", () => {
  assert.deepEqual(read(`x ${"~".repeat(100)}a${"~".repeat(100)}`), [
    { text: `x ${"~".repeat(100)}a${"~".repeat(100)}` },
  ]);
  assert.deepEqual(read("~~a~~"), [{ text: "a", strike: true }]);
});

test("emphasis nested a thousand deep is read with no stack, and the text is all there", () => {
  const runs = read(`${"*a ".repeat(1_000)}b${" a*".repeat(1_000)}`);
  assert.equal(runs.map((run) => run.text).join(""), `${"a ".repeat(1_000)}b${" a".repeat(1_000)}`);
  const links = read(`${"[".repeat(1_000)}a${"](http://x.com)".repeat(1_000)}`);
  assert.equal(
    links
      .map((run) => run.text)
      .join("")
      .includes("a"),
    true,
  );
});

test("the escapes and entities of an address are read before the address is spelled", () => {
  assert.deepEqual(drawn("[a](http://x.com/a\\)b&amp;c)").links, ["http://x.com/a)b&c"]);
  assert.deepEqual(drawn("[a](http://x.com/&#x61;&bogus;)").links, ["http://x.com/a&bogus;"]);
});

test("a repeated call gives the same runs", () => {
  const text = "*a* [b](http://x.com) `c` ![d](http://y.com/i.png)";
  assert.deepEqual(read(text), read(text));
});

test("two images of one address are one run only when their titles are the same", () => {
  const text = (input: string) => read(input).map((run) => run.text);
  // Different titles (or one with none): two runs, so an empty alt is drawn as nothing and no U+FFFC stays.
  for (const input of [
    '![a](u "x")![](u)',
    '![](u)![a](u "x")',
    '![a](u "x")![](u "y")',
    "![a](u 'x')![](u \"y\")",
    "![a](u (x))![](u)",
    '![a](u)![](u "x")![](u)',
  ])
    assert.deepEqual(text(input), ["a (u)"], input);
  assert.deepEqual(text('![a](u "x")![b](u "y")'), ["ab (u)"]);
  assert.deepEqual(text('![](u "x")![](u "y")'), [" (u)"]);
  // The same title, however it is written, and no title or an empty one are the same run: the U+FFFC of an empty alt stays, as in Foundation.
  for (const input of [
    "![a](u)![](u)",
    '![a](u "")![](u)',
    '![a](u "x")![](u "x")',
    "![a](u 'x')![](u \"x\")",
    '![a](u "x")![](u "x")![](u)',
  ])
    assert.deepEqual(text(input), ["a￼ (u)"], input);
});

test("only spaces and tabs are trimmed before a line end: a vertical tab and a form feed stay (Foundation, found by P2a-4's differential)", () => {
  const text = (input: string) =>
    inlines(input, new Map(), [], false)
      .map((one) => one.text)
      .join("");
  assert.equal(text("a\u000b\nb"), "a\u000b\nb");
  assert.equal(text("a\f\nb"), "a\f\nb");
  assert.equal(text("a \u000b\nb"), "a \u000b\nb");
  assert.equal(text("a\u000b \t\nb"), "a\u000b\nb");
  assert.equal(text("a\n\u000b\nb"), "a\n\u000b\nb");
  assert.equal(text("*a*\u000b\nb"), "a\u000b\nb");
  assert.equal(text("a \t\nb"), "a\nb");
});
