/**
 * `parse`, the piece builder: the cases of `MarkdownBlocksTests.swift` that do not need SwiftUI, with the same inputs and
 * the same expected trees, named after their Swift counterparts, then the rules the Swift tests cover only through
 * the view (the html paragraph, the links index, the caps). `pieces-structure.test.ts` holds the differential check
 * against the real Swift code.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { isKept } from "../../../desktop/pages/shared/markdown/links.ts";
import { parse } from "../../../desktop/pages/shared/markdown/parse.ts";
import { styled } from "../../../desktop/pages/shared/markdown/spans.ts";
import {
  DEEPEST,
  type Inline,
  MOST,
  MOST_CHARACTERS,
  type Piece,
  textOf,
} from "../../../desktop/pages/shared/markdown/tree.ts";

function read(text: string): { pieces: Piece[]; links: string[] } | null {
  const decision = parse(text);
  return decision.type === "read" ? { pieces: decision.pieces, links: decision.links } : null;
}

/** The pieces of a text that is read; the test fails when it is refused. */
function pieces(text: string): Piece[] {
  const got = read(text);
  assert.ok(got, `refused: ${text.slice(0, 80)}`);
  return got.pieces;
}

/** The text of a paragraph, heading or code piece; a table's or a rule's is empty. */
function text(piece: Piece): string {
  const { body } = piece;
  if (body.type === "paragraph" || body.type === "heading") return textOf(body.inlines);
  return body.type === "code" ? body.text : "";
}

function inlinesOf(piece: Piece): Inline[] {
  assert.ok(piece.body.type === "paragraph" || piece.body.type === "heading", piece.body.type);
  return piece.body.inlines;
}

function table(piece: Piece) {
  assert.equal(piece.body.type, "table");
  return piece.body.type === "table" ? piece.body.table : assert.fail("not a table");
}

const wide = `|${" - |".repeat(21)}`;
const STACKED = `e${"́".repeat(31)}`;
const WRITTEN = `e${"́".repeat(30)}[U+0301]`;

// MARK: bounds

test("testATextOverTheCapIsRefused", () => {
  assert.deepEqual(parse("a".repeat(MOST_CHARACTERS + 1)), { type: "refused" });
  assert.ok(read("a".repeat(MOST_CHARACTERS)));
});

test("the cap counts Characters, not UTF-16 units: 16,000 accented letters are read, 16,001 are not", () => {
  // Two code points, written as escapes so that no editor composes them: 16,000 of them are 32,000 UTF-16 units but 16,000 Characters.
  const accented = "e\u0301";
  assert.equal(accented.repeat(MOST_CHARACTERS).length, 2 * MOST_CHARACTERS);
  assert.ok(read(accented.repeat(MOST_CHARACTERS)));
  assert.deepEqual(parse(accented.repeat(MOST_CHARACTERS + 1)), { type: "refused" });
  // CR LF is one Character.
  assert.ok(read("\r\n".repeat(MOST_CHARACTERS)));
  assert.deepEqual(parse("\r\n".repeat(MOST_CHARACTERS + 1)), { type: "refused" });
});

test("testAWideDelimiterRowIsRefusedWhereverItStands", () => {
  const ok = `|${" - |".repeat(20)}`;
  assert.deepEqual(parse(`a\n${wide}\nb`), { type: "refused" });
  assert.deepEqual(parse(`> ${wide}`), { type: "refused" });
  assert.deepEqual(parse(`>>\t> ${wide}`), { type: "refused" });
  assert.deepEqual(parse(`a\r${wide}\rb`), { type: "refused" });
  assert.deepEqual(parse(`a\r\n${wide}\r\nb`), { type: "refused" });
  assert.ok(read(`a\n${ok}\nb`));
});

test("testAFormFeedAndAVerticalTabAreSpacesOfADelimiterRow", () => {
  assert.deepEqual(parse(`${wide}\u000c`), { type: "refused" });
  assert.deepEqual(parse(`\u000b${wide}\u000b`), { type: "refused" });
  assert.deepEqual(parse(`|${"-\u000b|".repeat(21)}`), { type: "refused" });
  assert.deepEqual(parse(`|${"-|".repeat(999)}\u000c`), { type: "refused" });
});

test("testCellsAreCountedAsGFMCountsThem", () => {
  assert.deepEqual(parse(Array(21).fill("-").join("|")), { type: "refused" });
  assert.ok(read(Array(20).fill("-").join("|")));
  assert.ok(read("|".repeat(40)));
  assert.ok(read("-".repeat(40)));
});

test("testMoreThanAThousandPiecesAreRefused", () => {
  assert.deepEqual(parse("a\n\n".repeat(MOST + 1)), { type: "refused" });
  assert.equal(read("a\n\n".repeat(MOST))?.pieces.length, MOST);
});

test("every kind of block counts as one piece toward the thousand", () => {
  for (const unit of ["- a\n", "> a\n>\n", "# a\n", "---\n\n", "```\nx\n```\n", "1. a\n"]) {
    assert.deepEqual(parse(unit.repeat(MOST + 1)), { type: "refused" }, JSON.stringify(unit));
    assert.equal(read(unit.repeat(MOST))?.pieces.length, MOST, JSON.stringify(unit));
  }
});

test("testATableCountsTheCellsItsGridDraws", () => {
  const header = `|${" a |".repeat(20)}\n|${"-|".repeat(20)}\n`;
  const empties = "||\n".repeat(60);
  assert.deepEqual(parse(`${header}${empties}|x|`), { type: "refused" });
  assert.ok(read(`${header}|x|`));
});

test("a table and the other pieces share one count: 20 columns and 49 rows are 1,000 cells", () => {
  const grid = (rows: number) => {
    const row = `|${" a |".repeat(20)}`;
    return [row, `|${"---|".repeat(20)}`, ...Array(rows).fill(row)].join("\n");
  };
  // The header and 49 body rows are 50 rows of 20 cells.
  assert.equal(read(grid(49))?.pieces.length, 1);
  assert.deepEqual(parse(grid(50)), { type: "refused" });
  assert.deepEqual(parse(`${grid(49)}\n\np`), { type: "refused" });
  assert.equal(read(`${"p\n\n".repeat(980)}${grid(0)}`)?.pieces.length, 981);
  assert.deepEqual(parse(`${"p\n\n".repeat(981)}${grid(0)}`), { type: "refused" });
});

test("a table of empty rows is cut at its last row with text, and the cut rows are not counted", () => {
  const head = `|${" a |".repeat(20)}\n|${"-|".repeat(20)}\n`;
  assert.equal(read(`${head}|x|\n${"||\n".repeat(60)}`)?.pieces.length, 1);
});

test("a paragraph or heading that draws no run is no piece and counts for nothing", () => {
  assert.deepEqual(read(""), { pieces: [], links: [] });
  assert.deepEqual(read("\n\n  \n"), { pieces: [], links: [] });
  assert.deepEqual(read("[a]: https://example.com\n[b]: https://example.org/b"), {
    pieces: [],
    links: [],
  });
  assert.equal(read(`${"[a]: https://example.com/a\n\n".repeat(500)}x`)?.pieces.length, 1);
});

test("a block whose runs are all empty (a link with no text) is no piece and counts for nothing", () => {
  // Foundation gives `[](address)` no run, so the block has none to draw.
  assert.deepEqual(read("[](https://example.com)"), { pieces: [], links: [] });
  assert.deepEqual(read("# [](https://example.com)"), { pieces: [], links: [] });
  assert.deepEqual(pieces("x\n\n[](https://example.com)\n\ny").map(text), ["x", "y"]);
  assert.equal(read(`${"[]()\n\n".repeat(1_000)}${"a\n\n".repeat(MOST)}`)?.pieces.length, MOST);
  assert.deepEqual(parse(`${"[]()\n\n".repeat(1_000)}${"a\n\n".repeat(MOST + 1)}`), {
    type: "refused",
  });
});

test("testDeepQuotesAreOnePieceAtDepthEightOpenedByAnEllipsis", () => {
  const deep = pieces(`${">".repeat(4_000)}x`);
  assert.equal(deep.length, 1);
  assert.equal(deep[0]?.depth, 8);
  assert.equal(deep[0]?.bars, 8);
  assert.equal(text(deep[0] as Piece), "…x");
  const shallow = pieces(">>>> x");
  assert.equal(shallow[0]?.bars, 4);
  assert.equal(text(shallow[0] as Piece), "x");
});

test("the ellipsis opens a heading and a paragraph past depth 8, not at 8, and not a code block, table or rule", () => {
  const open = (kind: string, depth: number) => pieces(`${"> ".repeat(depth)}${kind}`);
  assert.equal(text(open("x", DEEPEST)[0] as Piece), "x");
  assert.equal(text(open("x", DEEPEST + 1)[0] as Piece), "…x");
  assert.equal(text(open("# x", DEEPEST + 1)[0] as Piece), "…x");
  assert.equal(open("# x", DEEPEST + 1)[0]?.body.type, "heading");
  const code = pieces(
    `${"> ".repeat(12)}\`\`\`\n${"> ".repeat(12)}c\n${"> ".repeat(12)}\`\`\``,
  )[0] as Piece;
  assert.deepEqual([code.depth, code.bars, text(code)], [8, 8, "c"]);
  assert.equal(open("---", 12)[0]?.body.type, "rule");
  const deep = "> ".repeat(12);
  assert.equal(
    table(pieces(`${deep}| a |\n${deep}|---|\n${deep}| b |`)[0] as Piece).rows[0]?.[0]?.[0]?.text,
    "a",
  );
  // A list is as deep as a quote, and both count.
  const mixed = pieces(`${"> ".repeat(5)}${"- ".repeat(4)}x`);
  assert.equal(text(mixed[0] as Piece), "…x");
  assert.deepEqual([mixed[0]?.depth, mixed[0]?.bars], [8, 5]);
});

test("the ellipsis joins a plain first run and stands apart from a styled or linked one", () => {
  const deep = "> ".repeat(9);
  assert.deepEqual(inlinesOf(pieces(`${deep}a *b*`)[0] as Piece), [
    { text: "…a " },
    { text: "b", emphasis: true },
  ]);
  assert.deepEqual(inlinesOf(pieces(`${deep}*b* a`)[0] as Piece), [
    { text: "…" },
    { text: "b", emphasis: true },
    { text: " a" },
  ]);
  assert.deepEqual(inlinesOf(pieces(`${deep}[b](https://example.com/b)`)[0] as Piece), [
    { text: "…" },
    { text: "b", link: 0 },
  ]);
  assert.deepEqual(inlinesOf(pieces(`${deep}\`c\``)[0] as Piece), [
    { text: "…" },
    { text: "c", code: "ground" },
  ]);
});

// MARK: blocks

test("testParagraphsHeadingsAndRules", () => {
  const got = pieces("# One\n\nbody *it* **bo** ~~st~~\n\n---\n\n###### Six");
  assert.equal(got.length, 4);
  const [one, body, rule, six] = got as [Piece, Piece, Piece, Piece];
  assert.deepEqual(one.body, { type: "heading", level: 1, inlines: [{ text: "One" }] });
  assert.equal(text(body), "body it bo st");
  assert.deepEqual(rule.body, { type: "rule" });
  assert.equal(six.body.type === "heading" ? six.body.level : 0, 6);
  assert.deepEqual(
    inlinesOf(body).flatMap((one) => (one.emphasis ? ["emphasis"] : [])),
    ["emphasis"],
  );
  assert.deepEqual(inlinesOf(body), [
    { text: "body " },
    { text: "it", emphasis: true },
    { text: " " },
    { text: "bo", strong: true },
    { text: " " },
    { text: "st", strike: true },
  ]);
});

test("testTheProseOfAParagraphAndAHeadingWritesTheMarksAfterThe30th", () => {
  const got = pieces(`# H ${STACKED}\n\nbody ${STACKED} **${STACKED}** x‮y a‍b️`);
  assert.equal(text(got[0] as Piece), `H ${WRITTEN}`);
  assert.equal(text(got[1] as Piece), `body ${WRITTEN} ${WRITTEN} x[U+202E]y a‍b️`);
});

test("testAnImagesAltAndALinksTextAreProseToo", () => {
  const got = pieces(
    `![${STACKED}](https://example.com/a.png) [${STACKED}](https://example.com/b)`,
  );
  assert.equal(text(got[0] as Piece), `${WRITTEN} (https://example.com/a.png) ${WRITTEN}`);
});

test("testATableCellIsProseToo", () => {
  const got = pieces(`| a | ${STACKED} |\n|---|---|\n| ${STACKED} | b |`);
  const rows = table(got[0] as Piece).rows.map((row) => row.map(textOf));
  assert.deepEqual(rows, [
    ["a", WRITTEN],
    [WRITTEN, "b"],
  ]);
});

test("testACharacterTheDelimitersJoinIsNotCutIntoRuns", () => {
  const jamo = (n: number) => "ᄀ".repeat(n);
  const texts = [
    `${jamo(30)}\`${jamo(31)}\`${jamo(31)}`,
    `${jamo(30)}**${jamo(31)}**${jamo(31)}`,
    `${jamo(30)}[${jamo(31)}](https://example.com/a)${jamo(31)}`,
    jamo(30) + `\`${jamo(31)}\`${jamo(31)}`.repeat(4),
  ];
  for (const one of texts) {
    const body = text(pieces(one)[0] as Piece);
    const tallest = Math.max(
      ...Array.from(new Intl.Segmenter().segment(body), (part) => [...part.segment].length),
    );
    assert.ok(tallest <= 31, `${tallest} scalars in one Character`);
  }
});

test("testAListItemHasItsMarkerOnItsFirstPieceOnly", () => {
  const got = pieces("1. x\n\n   y\n2. z\n\n- a\n  - b");
  assert.deepEqual(
    got.map((one) => one.marker),
    ["1.", null, "2.", "•", "•"],
  );
  assert.deepEqual(
    got.map((one) => one.depth),
    [1, 1, 1, 1, 2],
  );
});

test("testAnOuterItemThatOpensWithANestedListIsNotMarkedAgain", () => {
  const got = pieces("1. - b\n\n   c\n2. d");
  assert.deepEqual(got.map(text), ["b", "c", "d"]);
  assert.deepEqual(
    got.map((one) => one.marker),
    ["•", null, "2."],
  );
});

test("an item whose first block draws nothing gives its marker to the next block that draws, of its own or of a nested item", () => {
  const markers = (input: string) => pieces(input).map((one) => one.marker);
  // The empty link is no run, so the paragraph is no piece (the fixture holds the same cases from Swift).
  assert.deepEqual(markers("- [](https://x)\n\n  second\n\n  third"), ["•", null]);
  assert.deepEqual(markers("3. [](https://x)\n\n   ```\n   code\n   ```"), ["3."]);
  assert.deepEqual(markers("- [](https://x)\n  > q"), ["•"]);
  // The outer item is still unused when only the inner one's block drew nothing.
  assert.deepEqual(markers("1. - [](https://x)\n\n   second\n\n   - third"), ["1.", "•"]);
  // A nested item's own marker is the one drawn, and it uses the item around it too.
  assert.deepEqual(markers("- [](https://x)\n\n  - sub\n\n  after"), ["•", null]);
  // An item that never draws a block gives its marker to no one else.
  assert.deepEqual(markers("- [](https://x)\n- b\n\nc"), ["•", null]);
});

test("a table with no run in its cells is no piece, and one ends at its last row with a run", () => {
  assert.deepEqual(pieces("| [](x) |\n| - |"), []);
  assert.deepEqual(pieces("- [](x)\n\n  | [](y) |\n  | - |\n\n  after").map(text), ["after"]);
  assert.deepEqual(table(pieces("| a |\n| - |\n| [](x) |")[0] as Piece).rows, [[[{ text: "a" }]]]);
  assert.equal(table(pieces("| a |\n| - |\n| [](x) |\n| b |")[0] as Piece).rows.length, 3);
  // Its grid is no cell drawn: 20 columns by 62 rows would pass the thousand if it were counted.
  const empty = `|${" [](x) |".repeat(20)}\n|${" - |".repeat(20)}\n${"| [](x) |\n".repeat(60)}`;
  assert.deepEqual(pieces(empty), []);
});

test("testAnOrderedListKeepsItsStartNumber", () => {
  assert.deepEqual(
    pieces("3. a\n4. b").map((one) => one.marker),
    ["3.", "4."],
  );
});

test("testATaskListKeepsItsBracketsAsText", () => {
  assert.deepEqual(pieces("- [ ] a\n- [x] b").map(text), ["[ ] a", "[x] b"]);
});

test("testASoftBreakAndAHardBreakAreLineBreaks", () => {
  assert.equal(text(pieces("a\nb  \nc")[0] as Piece), "a\nb\nc");
});

test("testBlockHTMLIsAParagraphAndInlineHTMLIsText", () => {
  assert.deepEqual(pieces("<div>hi</div>").map(text), ["<div>hi</div>"]);
  assert.deepEqual(pieces("x <b>y</b>").map(text), ["x <b>y</b>"]);
});

test("block HTML is drawn as written and never read as Markdown", () => {
  const got = read("<div>*a* [x](https://example.com/y) `c` &amp; ![i](u)</div>");
  assert.deepEqual(got?.pieces[0]?.body, {
    type: "paragraph",
    inlines: [{ text: "<div>*a* [x](https://example.com/y) `c` &amp; ![i](u)</div>" }],
  });
  assert.deepEqual(got?.links, []);
  assert.deepEqual(inlinesOf(pieces("<div>*a* [x](y)</div>")[0] as Piece), [
    { text: "<div>*a* [x](y)</div>" },
  ]);
  // Several lines of it, in a quote and in a list item, and after Markdown that is read.
  assert.equal(text(pieces("<pre>\n  *keep*  \n</pre>")[0] as Piece), "<pre>\n  *keep*  \n</pre>");
  assert.equal(text(pieces("> <div>*q*</div>")[0] as Piece), "<div>*q*</div>");
  assert.equal(text(pieces("- <div>*i* `c`</div>")[0] as Piece), "<div>*i* `c`</div>");
  const mixed = pieces("*a*\n\n<div>*a*</div>\n\n*a*");
  assert.deepEqual(mixed.map(text), ["a", "<div>*a*</div>", "a"]);
  // A link of its text beside a block of HTML is a link; the HTML's is not.
  assert.deepEqual(
    read("<div>[x](https://example.com/y)</div>\n\n[x](https://example.com/y)")?.links,
    ["https://example.com/y"],
  );
});

test("testAnImageIsItsAltAndItsAddress", () => {
  const got = read("see ![the *alt*](http://i.example/x.png) now ![](http://i.example/y.png)");
  assert.equal(
    text(got?.pieces[0] as Piece),
    "see the alt (http://i.example/x.png) now  (http://i.example/y.png)",
  );
  assert.deepEqual(got?.links, []);
});

// MARK: code

test("testACodeBlockHasItsLanguageAndNoFinalLineEnd", () => {
  assert.deepEqual(pieces("```swift extra\nlet a = 1\n\nlet b\n```")[0]?.body, {
    type: "code",
    language: "swift",
    text: "let a = 1\n\nlet b",
  });
  assert.deepEqual(pieces("```\nx\n```")[0]?.body, { type: "code", language: null, text: "x" });
});

test("testAnUnclosedFenceIsACodeBlockToTheEnd", () => {
  const got = pieces("a\n\n```\nx\ny");
  assert.equal(got.length, 2);
  assert.deepEqual(got[1]?.body, { type: "code", language: null, text: "x\ny" });
});

test("testAFenceNotClosedYetIsOneCodeBlockToTheEnd", () => {
  assert.equal(pieces("```swift\nlet x = 1\nlet y = 2").length, 1);
});

test("testMarksInACodeBlockAndInASpan", () => {
  assert.deepEqual(pieces("```\na\u0001b\u007fc￹d‮e​f\tg\n```")[0]?.body, {
    type: "code",
    language: null,
    text: "a[U+0001]b[U+007F]c[U+FFF9]d[U+202E]e[U+200B]f\tg",
  });
  assert.equal(text(pieces("`a\u0001b￹c‮d`")[0] as Piece), "a[U+0001]b[U+FFF9]c[U+202E]d");
});

test("testTheCopyButtonCopiesTheCodeAsDrawn", () => {
  const body = pieces("```ts\na​b\n```")[0]?.body;
  assert.deepEqual(body, { type: "code", language: "ts", text: "a[U+200B]b" });
});

test("testACodeBlockOfOneCharacterOf100000MarksIsShort", () => {
  const body = pieces(`\`\`\`\ne${"́".repeat(100_000)}\n\`\`\``)[0]?.body;
  assert.deepEqual(body, {
    type: "code",
    language: null,
    text: `e${"́".repeat(30)}[U+0301][+99969 more]`,
  });
});

test("testACodeSpanIsStyledAsCodeSpansStylesIt", () => {
  assert.deepEqual(inlinesOf(pieces("run `npm test` now")[0] as Piece), [
    { text: "run " },
    { text: "npm test", code: "ground" },
    { text: " now" },
  ]);
});

test("testACodeSpanInAListOrATableHasNoGround", () => {
  const got = pieces(
    "- `a1b2c3`: idle in `~/code/app`\n\nrun `npm test` now\n\n| id |\n|---|\n| `a1b2` |",
  );
  const item = inlinesOf(got[0] as Piece);
  const prose = inlinesOf(got[1] as Piece);
  const grid = table(got[2] as Piece);
  assert.deepEqual(
    item.map((one) => one.code),
    ["muted", undefined, "muted"],
  );
  assert.deepEqual(grid.rows[1]?.[0], [{ text: "a1b2", code: "muted" }]);
  assert.deepEqual(
    prose.map((one) => one.code),
    [undefined, "ground", undefined],
  );
});

test("a code span is ground in a quote and in a heading, muted in a list item and in a quote inside one", () => {
  const code = (markdown: string) =>
    inlinesOf(pieces(markdown)[0] as Piece).find((one) => one.code)?.code;
  assert.equal(code("> `a`"), "ground");
  assert.equal(code("# `a`"), "ground");
  assert.equal(code("- # `a`"), "muted");
  assert.equal(code("- > `a`"), "muted");
  assert.equal(code("> - `a`"), "muted");
});

test("testARefusedTextIsDrawnWithItsMarksAfterThe30thWritten", () => {
  const tower = `e${"́".repeat(100)}`;
  const grid = `|${"-|".repeat(21)}`;
  assert.deepEqual(parse(`${tower}\n${grid}`), { type: "refused" });
  const drawn = styled(`${tower}\n${grid}`);
  assert.ok(textOf(drawn).includes("[U+0301][+69 more]"));
  const long = tower + "a".repeat(MOST_CHARACTERS);
  assert.deepEqual(parse(long), { type: "refused" });
  assert.ok(textOf(styled(long)).includes("[+"));
});

// MARK: tables

test("testATablePlacesCellsAndRowsByIndex", () => {
  const got = table(pieces("| a | b |\n|---|---|\n| 1 |  |\n|  | |\n| x | y |")[0] as Piece);
  assert.equal(got.columns, 2);
  assert.deepEqual(
    got.rows.map((row) => row.map(textOf)),
    [
      ["a", "b"],
      ["1", ""],
      ["", ""],
      ["x", "y"],
    ],
  );
  assert.deepEqual(got.rows[1]?.[1], []);
});

test("a short row is padded with empty cells, a long one is cut at its columns", () => {
  const got = table(pieces("| a | b |\n|---|---|\n| 1 |\n| x | y | z |")[0] as Piece);
  assert.deepEqual(
    got.rows.map((row) => row.map(textOf)),
    [
      ["a", "b"],
      ["1", ""],
      ["x", "y"],
    ],
  );
});

test("a table whose cells all read as nothing is no piece", () => {
  assert.deepEqual(read("|  |\n|--|"), { pieces: [], links: [] });
});

// MARK: links (2.4)

function kept(url: string): boolean {
  return (read(`[t](${url})`)?.links.length ?? 0) > 0;
}

test("testALinkKeepsItsTextAndItsAddressIsAnIndex", () => {
  const got = read(
    "[https://a.example](https://b.example/p) and [again](https://b.example/p) and [c](http://c.example)",
  );
  assert.deepEqual(got?.links, ["https://b.example/p", "http://c.example"]);
  assert.equal(text(got?.pieces[0] as Piece), "https://a.example and again and c");
  assert.deepEqual(
    inlinesOf(got?.pieces[0] as Piece).flatMap((one) => (one.link === undefined ? [] : [one.link])),
    [0, 0, 1],
  );
});

test("testARefusedLinkIsItsTextWithNoLink", () => {
  const got = read("[a](javascript:alert(1)) [b](file:///etc/passwd)");
  assert.deepEqual(got?.links, []);
  assert.equal(text(got?.pieces[0] as Piece), "a b");
  assert.ok(inlinesOf(got?.pieces[0] as Piece).every((one) => one.link === undefined));
});

test("testHostsThatAreNotDomainNamesAreRefused", () => {
  const refused = [
    "http://127.0.0.1/",
    "http://0x7f.0x1/",
    "http://1.0xa/",
    "http://127.0.0.0x1/",
    "http://0x7f.1/",
    "http://3232235521/",
    "http://foo.localhost/",
    "http://localhost/",
    "http://example.com./",
    "http://u@example.com/",
    "http://u:p@example.com/",
    "http://127。0。0。1/",
    "http://１２７.０.０.１/",
    "http://𝟏𝟐𝟕.0.0.1/",
    "http://%30x1.0x1/",
    "http://0x1%2E/",
    "http://[::1]/",
    "http://example/",
    "http://a..com/",
    "http://example.c/",
    "ftp://example.com/",
    "mailto:a@example.com",
  ];
  for (const url of refused) assert.equal(kept(url), false, url);
});

test("testHostsThatAreDomainNamesAreKept", () => {
  const accepted = [
    "https://example.com",
    "HTTPS://Example.COM/a?b#c",
    "http://127.0.0.1%2Ecom/",
    "http://xn--bcher-kva.de/",
    "http://a-b.example.org:8080/x",
    "http://bücher.de/",
  ];
  for (const url of accepted) assert.equal(kept(url), true, url);
});

/** Every address a tree offers, as the view would open it: `links[link]` for each run that has one. */
function offered(got: { pieces: Piece[]; links: string[] }): string[] {
  const runs = got.pieces.flatMap((one) =>
    one.body.type === "table"
      ? one.body.table.rows.flat(2)
      : "inlines" in one.body
        ? one.body.inlines
        : [],
  );
  return runs.flatMap((run) => (run.link === undefined ? [] : [got.links[run.link] as string]));
}

test("every link a tree offers is an index into a list of addresses that pass isKept", () => {
  const got = read(
    [
      "[a](https://example.com/1) [b](http://127.0.0.1/) [c](https://example.com/1) [d](https://example.com/2)",
      "# [h](https://example.com/3)\n\n- [i](https://example.com/4)\n\n> [q](javascript:alert(1)) [r](https://example.com/5)",
      "| a | b |\n|---|---|\n| [t](https://example.com/6) | [u](http://u:p@example.com/) |",
      "[ref]\n\n[ref]: https://example.com/7\n\n<div>[x](https://example.com/8)</div>\n\n![i](https://example.com/9.png) <https://example.com/10> https://example.com/11 www.example.org\n\n[bad](http:example.com) [bad](http://a.com\\@evil.com)",
    ].join("\n\n"),
  );
  assert.ok(got);
  assert.deepEqual(got.links, [
    "https://example.com/1",
    "https://example.com/2",
    "https://example.com/3",
    "https://example.com/4",
    "https://example.com/5",
    "https://example.com/6",
    "https://example.com/7",
    "https://example.com/10",
    "https://example.com/11",
    "http://www.example.org",
  ]);
  assert.ok(offered(got).length > 0);
  for (const address of got.links) assert.ok(isKept(address), address);
  for (const run of got.pieces.flatMap((one) => ("inlines" in one.body ? one.body.inlines : [])))
    assert.ok(run.link === undefined || (run.link >= 0 && run.link < got.links.length));
});

test("one entry for each distinct address, in the order the tree meets them, shared by every piece and cell", () => {
  const got = read(
    "[a](https://example.com/x)\n\n| h |\n|---|\n| [b](https://example.com/y) [c](https://example.com/x) |\n\n- [d](https://example.com/y)",
  );
  assert.deepEqual(got?.links, ["https://example.com/x", "https://example.com/y"]);
  assert.deepEqual(offered(got as { pieces: Piece[]; links: string[] }), [
    "https://example.com/x",
    "https://example.com/y",
    "https://example.com/x",
    "https://example.com/y",
  ]);
  // Two spellings of one host are two addresses, as Swift's `URL` equality keeps them apart.
  assert.deepEqual(read("[a](https://EXAMPLE.com/1) [b](https://example.com/1)")?.links.length, 2);
});

test("a link of a piece that is refused as a whole leaves no list behind", () => {
  assert.deepEqual(parse(`[a](https://example.com/x)\n\n${"p\n\n".repeat(MOST)}`), {
    type: "refused",
  });
});

// MARK: whole texts

test("testAPersonsHeadingListAndFenceAreReadAsBlocks", () => {
  assert.equal(pieces("# Plan\n\n- one\n- two\n\n```swift\nlet x = 1\n```").length, 4);
});

test("testATextMarkdownReadsAsNothingShowsAsTypedAfterTheChip", () => {
  for (const one of [
    "[ref]: https://example.com",
    "[a]: https://example.com/a\n[b]: https://example.com/b",
  ])
    assert.deepEqual(pieces(one), []);
});

test("testASampleWithEveryBlockLaysOutInBothThemes", () => {
  const got = pieces(
    "# Title\n\nSome *emphasis*, `code` and a [link](https://example.com/x).\n\n- one\n  - nested\n> quoted\n\n```swift\nlet x = 1\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n---",
  );
  assert.deepEqual(
    got.map((one) => one.body.type),
    ["heading", "paragraph", "paragraph", "paragraph", "paragraph", "code", "table", "rule"],
  );
  assert.deepEqual(
    got.map((one) => [one.depth, one.bars, one.marker]),
    [
      [0, 0, null],
      [0, 0, null],
      [1, 0, "•"],
      [2, 0, "•"],
      [1, 1, null],
      [0, 0, null],
      [0, 0, null],
      [0, 0, null],
    ],
  );
});

test("testStrongAndEmphasisCombineAndStrikethroughIsKept", () => {
  assert.deepEqual(inlinesOf(pieces("***ab***")[0] as Piece), [
    { text: "ab", emphasis: true, strong: true },
  ]);
  assert.deepEqual(inlinesOf(pieces("~~ab~~")[0] as Piece), [{ text: "ab", strike: true }]);
  assert.deepEqual(inlinesOf(pieces("# **ab**")[0] as Piece), [{ text: "ab", strong: true }]);
});

test("testTheCacheReturnsTheSameDecisionForTheSameText", () => {
  // The cache is the view's; the function it caches is pure.
  const one = "a **b** [c](https://c.example)";
  assert.deepEqual(parse(one), parse(one));
  assert.notEqual(parse(one), parse(one));
  assert.deepEqual(parse(wide), { type: "refused" });
  assert.deepEqual(parse(wide), { type: "refused" });
  assert.deepEqual(parse("a".repeat(MOST_CHARACTERS + 1)), { type: "refused" });
});

test("a repeated call shares nothing: the links of one text do not reach the next", () => {
  assert.deepEqual(read("[a](https://example.com/x)")?.links, ["https://example.com/x"]);
  assert.deepEqual(read("[a](https://example.com/y)")?.links, ["https://example.com/y"]);
  assert.deepEqual(read("plain")?.links, []);
});

test("lone surrogates and NUL are drawn as U+FFFD in prose, a code block and a table cell", () => {
  const bad = "a\ud800b\u0000c";
  const good = "a�b�c";
  assert.equal(text(pieces(bad)[0] as Piece), good);
  assert.equal(text(pieces(`\`\`\`\n${bad}\n\`\`\``)[0] as Piece), good);
  assert.equal(
    textOf(table(pieces(`| h |\n|---|\n| ${bad} |`)[0] as Piece).rows[1]?.[0] ?? []),
    good,
  );
});
