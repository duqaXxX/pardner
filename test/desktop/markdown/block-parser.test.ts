/**
 * The block parser (`block-parser.ts`): the block-structure cases of `MarkdownBlocksTests.swift`, each test
 * named after its Swift counterpart, then the rules of CommonMark and GFM that Foundation's parser reads and
 * the Swift tests do not name, and hostile input. What the drawing tests need of inline syntax, depth caps,
 * the piece bound and the link filter is in `blocks.test.ts` (the whole parser). The comparison with
 * Foundation over a fixture is in `block-structure.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  normalizeLabel,
  parseBlocks,
} from "../../../desktop/pages/shared/markdown/block-parser.ts";
import { claimMarker, type Item } from "../../../desktop/pages/shared/markdown/blocks.ts";
import { linear, within } from "../../support/linear-time.ts";

/** One line per block: `depth/bars marker type`, then its text. */
function show(text: string): string[] {
  // Every block counts as drawn here, so the marker is on the first block of its item.
  const used = new Set<Item>();
  return parseBlocks(text).blocks.map((block) => {
    const marker = claimMarker(used, block.item);
    const head = `${block.depth}/${block.bars}${marker ? ` ${marker}` : ""}`;
    if (block.type === "paragraph") return `${head} p ${JSON.stringify(block.text)}`;
    if (block.type === "heading") return `${head} h${block.level} ${JSON.stringify(block.text)}`;
    if (block.type === "code")
      return `${head} code ${block.language} ${JSON.stringify(block.text)}`;
    if (block.type === "table")
      return `${head} table ${block.columns} ${JSON.stringify(block.rows)}`;
    return `${head} rule`;
  });
}

// MARK: the cases of MarkdownBlocksTests.swift

test("testParagraphsHeadingsAndRules", () => {
  assert.deepEqual(show("# One\n\nbody *it* **bo** ~~st~~\n\n---\n\n###### Six"), [
    '0/0 h1 "One"',
    '0/0 p "body *it* **bo** ~~st~~"',
    "0/0 rule",
    '0/0 h6 "Six"',
  ]);
});

test("testAListItemHasItsMarkerOnItsFirstPieceOnly", () => {
  assert.deepEqual(show("1. x\n\n   y\n2. z\n\n- a\n  - b"), [
    '1/0 1. p "x"',
    '1/0 p "y"',
    '1/0 2. p "z"',
    '1/0 • p "a"',
    '2/0 • p "b"',
  ]);
});

test("testAnOuterItemThatOpensWithANestedListIsNotMarkedAgain", () => {
  assert.deepEqual(show("1. - b\n\n   c\n2. d"), ['2/0 • p "b"', '1/0 p "c"', '1/0 2. p "d"']);
});

test("testAnOrderedListKeepsItsStartNumber", () => {
  assert.deepEqual(show("3. a\n4. b"), ['1/0 3. p "a"', '1/0 4. p "b"']);
  // The numbers after the first are the list's own count, whatever is written.
  assert.deepEqual(show("3. a\n9. b\n1. c"), ['1/0 3. p "a"', '1/0 4. p "b"', '1/0 5. p "c"']);
});

test("testATaskListKeepsItsBracketsAsText", () => {
  assert.deepEqual(show("- [ ] a\n- [x] b"), ['1/0 • p "[ ] a"', '1/0 • p "[x] b"']);
});

test("testASoftBreakAndAHardBreakAreLineBreaks", () => {
  // The block parser keeps the break's spaces and the backslash for the inline parser, and drops the last line's.
  assert.deepEqual(show("a\nb  \nc"), ['0/0 p "a\\nb  \\nc"']);
  assert.deepEqual(show("a\\\nb  "), ['0/0 p "a\\\\\\nb"']);
});

test("testBlockHTMLIsAParagraphAndInlineHTMLIsText", () => {
  assert.deepEqual(show("<div>hi</div>"), ['0/0 p "<div>hi</div>"']);
  assert.deepEqual(show("x <b>y</b>"), ['0/0 p "x <b>y</b>"']);
});

test("testACodeBlockHasItsLanguageAndNoFinalLineEnd", () => {
  assert.deepEqual(show("```swift extra\nlet a = 1\n\nlet b\n```"), [
    '0/0 code swift "let a = 1\\n\\nlet b"',
  ]);
  assert.deepEqual(show("```\nx\n```"), ['0/0 code null "x"']);
});

test("testAnUnclosedFenceIsACodeBlockToTheEnd", () => {
  assert.deepEqual(show("a\n\n```\nx\ny"), ['0/0 p "a"', '0/0 code null "x\\ny"']);
});

test("testMarksInACodeBlockAndInASpan", () => {
  // The marks are the builder's: the block keeps the code point as written.
  const [block] = parseBlocks("```\na\u0001b\u200Fc\n```").blocks;
  assert.equal(block?.type === "code" && block.text, "a\u0001b\u200Fc");
});

test("testATablePlacesCellsAndRowsByIndex", () => {
  assert.deepEqual(show("| a | b |\n|---|---|\n| 1 |  |\n|  | |\n| x | y |"), [
    '0/0 table 2 [["a","b"],["1",""],["",""],["x","y"]]',
  ]);
});

test("testDeepQuotesAreOnePieceAtDepthEightOpenedByAnEllipsis", () => {
  // The ellipsis and the cap at 8 are the builder's: the block is one, deeper than 8, with its text bare.
  const [only, ...others] = parseBlocks(`${">".repeat(4_000)}x`).blocks;
  assert.equal(others.length, 0);
  assert.ok(only && only.depth > 8 && only.bars === only.depth);
  assert.equal(only?.type === "paragraph" && only.text, "x");
  assert.deepEqual(show(">>>> x"), ['4/4 p "x"']);
});

// MARK: headings, rules, paragraphs

test("an ATX heading has one to six marks, an optional closing run, and no empty text", () => {
  assert.deepEqual(show("# a #\n## b ##  ##\n### c # d\n#### e \\##\n##### f#"), [
    '0/0 h1 "a"',
    '0/0 h2 "b ##"',
    '0/0 h3 "c # d"',
    '0/0 h4 "e \\\\##"',
    '0/0 h5 "f#"',
  ]);
  assert.deepEqual(show("#\n# \n#  x\n# #\n\n####### x\n\n#hashtag\n\n    # code"), [
    '0/0 h1 "x"',
    '0/0 p "####### x"',
    '0/0 p "#hashtag"',
    '0/0 code null "# code"',
  ]);
});

test("a setext heading takes every line of the paragraph above its underline", () => {
  assert.deepEqual(show("Foo\nbar\n---\nbaz\n===\n"), ['0/0 h2 "Foo\\nbar"', '0/0 h1 "baz"']);
  assert.deepEqual(show("a\n=\n\nb\n-\n\nc\n==  \n\nd\n- -\n\ne\n    ==="), [
    '0/0 h1 "a"',
    '0/0 h2 "b"',
    '0/0 h1 "c"',
    '0/0 p "d"',
    '0/0 p "e\\n==="',
  ]);
  // An underline below a quote that it does not continue is a rule, or text, not the quote's heading.
  assert.deepEqual(show("> Foo\n---"), ['1/1 p "Foo"', "0/0 rule"]);
  assert.deepEqual(show("> Foo\n==="), ['1/1 p "Foo\\n==="']);
  assert.deepEqual(show("> a\n> b\n> ==="), ['1/1 h1 "a\\nb"']);
});

test("a thematic break is three of `-`, `*` or `_` with blanks between, and wins over a list item", () => {
  assert.deepEqual(show("***\n---\n___\n* * *\n - - - \n- - -  \n\n**\n\n--\n\n-*-"), [
    "0/0 rule",
    "0/0 rule",
    "0/0 rule",
    "0/0 rule",
    "0/0 rule",
    "0/0 rule",
    '0/0 p "**"',
    '0/0 p "--"',
    '0/0 p "-*-"',
  ]);
  assert.deepEqual(show("- ---\n- a\n- - -x"), [
    "0/0 rule",
    '1/0 • p "a"',
    '3/0 • p "x"'.replace("3/0", "2/0").replace('"x"', '"-x"'),
  ]);
});

test("a paragraph keeps lazy lines and drops the blanks that open its lines", () => {
  assert.deepEqual(show("a\n  b\n\t c\n\nd"), ['0/0 p "a\\nb\\nc"', '0/0 p "d"']);
  assert.deepEqual(show("> a\nb\n\nc"), ['1/1 p "a\\nb"', '0/0 p "c"']);
  assert.deepEqual(show("- a\nb\n\nc"), ['1/0 • p "a\\nb"', '0/0 p "c"']);
  assert.deepEqual(show("> > a\n> b\nc"), ['2/2 p "a\\nb\\nc"']);
  // A lazy line does not continue a heading, a fence or a rule.
  assert.deepEqual(show("> # a\nb"), ['1/1 h1 "a"', '0/0 p "b"']);
  assert.deepEqual(show("> ```\n> a\nb"), ['1/1 code null "a"', '0/0 p "b"']);
});

test("a form feed and a vertical tab are text, not blanks; a no-break space too", () => {
  assert.deepEqual(show("a\n\f\nb"), ['0/0 p "a\\n\\f\\nb"']);
  assert.deepEqual(show("a\n\u000B\nb"), ['0/0 p "a\\n\\u000b\\nb"']);
  assert.deepEqual(show("\u00A0# a"), [`0/0 p ${JSON.stringify("\u00A0# a")}`]);
});

// MARK: code

test("a fence closes on a line of its own character, at least as long, up to three blanks in", () => {
  assert.deepEqual(show("```\na\n``\n ```\nb\n```\n````"), ['0/0 code null "a\\n``"', '0/0 p "b"']);
  assert.deepEqual(show("~~~\n```\n~~~\n````\n```\n````"), [
    '0/0 code null "```"',
    '0/0 code null "```"',
  ]);
  assert.deepEqual(show("```\na\n    ```\n```"), ['0/0 code null "a\\n    ```"']);
});

test("a backtick fence has no backtick in its info string, a tilde fence may", () => {
  assert.deepEqual(show("``` a`b\nx"), ['0/0 p "``` a`b\\nx"']);
  assert.deepEqual(show("~~~ a`b\nx\n~~~"), ['0/0 code a`b "x"']);
});

test("the language is the first word of the info string, escapes and entities read", () => {
  assert.deepEqual(show("```  ruby on rails\nx\n```"), ['0/0 code ruby "x"']);
  assert.deepEqual(show("``` &amp;\\*\nx\n```"), ['0/0 code &* "x"']);
  assert.deepEqual(show("``` a&#35;b&#x23;&bogus;\nx\n```"), ['0/0 code a#b#&bogus; "x"']);
  assert.deepEqual(show("``` a&#0;\nx\n```"), ['0/0 code a\u{FFFD} "x"']);
});

test("a fence's indent is counted in characters, so a tab in it is read as cmark reads it", () => {
  assert.deepEqual(show(">\t~~~\n>\t\n>\ta\n~~~"), ['1/1 code null " \\n a"']);
  assert.deepEqual(show("  ~~~\n\t\ta\n~~~"), ['0/0 code null "  \\ta"']);
  assert.deepEqual(show(" ~~~\n\ta"), ['0/0 code null "   a"']);
});

test("an empty fence is no block, a fence of one blank line is a block of empty text", () => {
  assert.deepEqual(show("```\n```\n\n```\n\n```"), ['0/0 code null ""']);
  assert.deepEqual(show("```"), []);
});

test("the indent of a fence is taken off its lines, up to as many blanks", () => {
  assert.deepEqual(show("  ```\n  a\n   b\n c\n```"), ['0/0 code null "a\\n b\\nc"']);
  assert.deepEqual(show("   ```\n\ta\n   ```"), ['0/0 code null " a"']);
});

test("indented code takes four columns, keeps inner blank lines and drops the last ones", () => {
  assert.deepEqual(show("    a\n\n      b\n\n\n"), ['0/0 code null "a\\n\\n  b"']);
  assert.deepEqual(show("    a\n  b"), ['0/0 code null "a"', '0/0 p "b"']);
  assert.deepEqual(show("a\n    b"), ['0/0 p "a\\nb"']);
  assert.deepEqual(show("\ta\n\t\tb"), ['0/0 code null "a\\n\\tb"']);
  assert.deepEqual(show("  \ta"), ['0/0 code null "a"']);
  assert.deepEqual(
    show("    \n    a"),
    ['0/0 code null "a"'].map((x) => x),
  );
});

test("a tab counts to the next multiple of four, across a quote and a list marker", () => {
  assert.deepEqual(show(">\ta\n>\n>\t\tb"), ['1/1 p "a"', '1/1 code null "  b"']);
  assert.deepEqual(show("-\ta\n\n-\t\tb"), ['1/0 • p "a"', '1/0 • code null "  b"']);
  assert.deepEqual(show("-     a\n\n-      b\n\n       c"), [
    '1/0 • code null "a"',
    '1/0 • code null " b\\n\\n c"',
  ]);
});

// MARK: quotes and lists

test("a quote takes one optional blank after its marker and nests", () => {
  assert.deepEqual(show(">a\n> b\n>  c\n>\n>     d"), ['1/1 p "a\\nb\\nc"', '1/1 code null "d"']);
  assert.deepEqual(show("> a\n>> b\n> c"), ['1/1 p "a"', '2/2 p "b\\nc"']);
  assert.deepEqual(show(">\n>\n> a\n\n> b"), ['1/1 p "a"', '1/1 p "b"']);
});

test("a list item is a bullet or one to nine digits and a dot or a bracket, then a blank or the line end", () => {
  assert.deepEqual(show("-a\n\n1.a\n\n1 . a\n\n-1. a\n\n1234567890. a"), [
    '0/0 p "-a"',
    '0/0 p "1.a"',
    '0/0 p "1 . a"',
    '0/0 p "-1. a"',
    '0/0 p "1234567890. a"',
  ]);
  assert.deepEqual(show("123456789. a\n\nx\n\n0. b\n\ny\n\n00. c"), [
    '1/0 123456789. p "a"',
    '0/0 p "x"',
    '1/0 0. p "b"',
    '0/0 p "y"',
    '1/0 0. p "c"',
  ]);
});

test("a list ends when the kind of marker changes: the next one counts from its own number", () => {
  assert.deepEqual(show("1. a\n2) b\n3. c"), ['1/0 1. p "a"', '1/0 2. p "b"', '1/0 3. p "c"']);
  assert.deepEqual(show("1. a\n1) b\n1. c"), ['1/0 1. p "a"', '1/0 1. p "b"', '1/0 1. p "c"']);
  assert.deepEqual(show("1. a\n1) b\n- c\n+ d"), [
    '1/0 1. p "a"',
    '1/0 1. p "b"',
    '1/0 • p "c"',
    '1/0 • p "d"',
  ]);
  assert.deepEqual(show("1) a\n2) b"), ['1/0 1. p "a"', '1/0 2. p "b"']);
  // Blank lines, however many, do not end a list; another block beside it does.
  assert.deepEqual(show("1. a\n\n\n3. b\n\nx\n\n3. c"), [
    '1/0 1. p "a"',
    '1/0 2. p "b"',
    '0/0 p "x"',
    '1/0 3. p "c"',
  ]);
});

test("only a list that starts at 1, with something in it, may interrupt a paragraph", () => {
  assert.deepEqual(show("a\n1. b\n\nc\n2. d\n\ne\n-\nf\n\ng\n- h"), [
    '0/0 p "a"',
    '1/0 1. p "b"',
    '0/0 p "c\\n2. d"',
    '0/0 h2 "e"',
    '0/0 p "f"',
    '0/0 p "g"',
    '1/0 • p "h"',
  ]);
  // Not in the paragraph of a quote that the line does not continue: there it is a list.
  assert.deepEqual(show("> a\n2. b"), ['1/1 p "a"', '1/0 2. p "b"']);
});

test("an item's content is as far in as its marker and the blanks after it; five blanks make code", () => {
  assert.deepEqual(show("- a\n b\n  c\n\n  d\n e"), ['1/0 • p "a\\nb\\nc"', '1/0 p "d\\ne"']);
  assert.deepEqual(show("- a\n - b\n  - c\n   - d\n    - e"), [
    '1/0 • p "a"',
    '1/0 • p "b"',
    '1/0 • p "c"',
    '1/0 • p "d\\n- e"',
  ]);
  assert.deepEqual(show("10. a\n    b\n\n11.   c\n\n      d\n\n12.      e\n\n            f"), [
    '1/0 10. p "a\\nb"',
    '1/0 11. p "c"',
    '1/0 p "d"',
    '1/0 12. code null " e\\n\\n    f"',
  ]);
});

test("an empty item ends at a blank line, and holds nothing", () => {
  assert.deepEqual(show("-\n  foo\n-\n\n  bar\n\n-\n- a"), [
    '1/0 • p "foo"',
    '0/0 p "bar"',
    '1/0 • p "a"',
  ]);
  assert.deepEqual(show("- a\n-\n- b"), ['1/0 • p "a"', '1/0 • p "b"']);
});

test("quotes, lists and code nest in each other with their depth and bars", () => {
  assert.deepEqual(show("> - a\n>   > b\n> - c"), ['2/1 • p "a"', '3/2 p "b"', '2/1 • p "c"']);
  assert.deepEqual(show("- > a\n  > b\n- c"), ['2/1 • p "a\\nb"', '1/0 • p "c"']);
  assert.deepEqual(show("- ```\n  a\n\n  b\n  ```\n- c"), [
    '1/0 • code null "a\\n\\nb"',
    '1/0 • p "c"',
  ]);
  assert.deepEqual(show("- a\n  - b\n    - c\n  - d\n- e"), [
    '1/0 • p "a"',
    '2/0 • p "b"',
    '3/0 • p "c"',
    '2/0 • p "d"',
    '1/0 • p "e"',
  ]);
});

test("a list marker deeper than the nesting cap is text, a quote marker is dropped", () => {
  const deep = parseBlocks(`${"- ".repeat(100)}x`).blocks;
  assert.equal(deep.length, 1);
  assert.equal(deep[0]?.depth, 64);
  const quotes = parseBlocks(`${"> ".repeat(100)}x\n${"> ".repeat(100)}y`).blocks;
  assert.deepEqual(
    quotes.map((block) => [block.depth, block.type === "paragraph" && block.text]),
    [[64, "x\ny"]],
  );
});

// MARK: HTML

test("block HTML ends at a blank line, or at its own end marker", () => {
  assert.deepEqual(show("<div>\nhi\n</div>\n\nafter"), [
    '0/0 p "<div>\\nhi\\n</div>"',
    '0/0 p "after"',
  ]);
  assert.deepEqual(show("<!-- c\n\nd -->\nx"), ['0/0 p "<!-- c\\n\\nd -->"', '0/0 p "x"']);
  assert.deepEqual(show("<script>\na\n\nb</script>\nx"), [
    '0/0 p "<script>\\na\\n\\nb</script>"',
    '0/0 p "x"',
  ]);
  assert.deepEqual(show("<?php\n a ?>\nx\n\n<![CDATA[\n]]>\n<!DOCTYPE html>\ny"), [
    '0/0 p "<?php\\n a ?>"',
    '0/0 p "x"',
    '0/0 p "<![CDATA[\\n]]>\\n<!DOCTYPE html>"',
    '0/0 p "y"',
  ]);
});

test("a complete tag alone on a line is block HTML but cannot interrupt a paragraph", () => {
  assert.deepEqual(show("<a href=x>\nb\n\nc\n<span>d</span>\n\n<a b='c' d>"), [
    '0/0 p "<a href=x>\\nb"',
    '0/0 p "c\\n<span>d</span>"',
    "0/0 p \"<a b='c' d>\"",
  ]);
  assert.deepEqual(show("c\n<div>\nd"), ['0/0 p "c"', '0/0 p "<div>\\nd"']);
  assert.deepEqual(show("<div\n<a b>x"), ['0/0 p "<div\\n<a b>x"']);
});

test("block HTML keeps its lines as written, in a list item with that item's depth", () => {
  assert.deepEqual(show("  <div>\n    a\n  </div>"), ['0/0 p "  <div>\\n    a\\n  </div>"']);
  assert.deepEqual(show("- a\n\n  <div>\n  b\n  </div>\n- c"), [
    '1/0 • p "a"',
    '1/0 p "<div>\\nb\\n</div>"',
    '1/0 • p "c"',
  ]);
  assert.deepEqual(show("    <div>"), ['0/0 code null "<div>"']);
});

test("two HTML blocks with no block between are one piece, as Foundation's runs are", () => {
  assert.deepEqual(show("<table>\n<tr>\n\n</table>"), ['0/0 p "<table>\\n<tr>\\n</table>"']);
  assert.deepEqual(show("<hr>\n\n<br>\n\nx\n\n<br>"), [
    '0/0 p "<hr>\\n<br>"',
    '0/0 p "x"',
    '0/0 p "<br>"',
  ]);
  assert.deepEqual(show("- <div>\n\n- <div>"), ['1/0 • p "<div>"', '1/0 • p "<div>"']);
  assert.deepEqual(show("> <div>\n>\n> <p>\n\n> <p>"), ['1/1 p "<div>\\n<p>"', '1/1 p "<p>"']);
});

// MARK: tables

test("a table has a header, a delimiter row of as many cells, and rows until another block", () => {
  assert.deepEqual(show("|a|b|\n|---|:-:|\n|1|2|3|\n|1|\nfoo\n> q"), [
    '0/0 table 2 [["a","b"],["1","2"],["1"],["foo"]]',
    '1/1 p "q"',
  ]);
  assert.deepEqual(show("a|b\n-|-\n1|2"), ['0/0 table 2 [["a","b"],["1","2"]]']);
  assert.deepEqual(show("|a|b|\n|-|\n|1|2|\n\n|a|\n|-|-|"), [
    '0/0 p "|a|b|\\n|-|\\n|1|2|"',
    '0/0 p "|a|\\n|-|-|"',
  ]);
  assert.deepEqual(show("|a|\n|-|\n|b|\n\n|c|\n|-|\n|d|"), [
    '0/0 table 1 [["a"],["b"]]',
    '0/0 table 1 [["c"],["d"]]',
  ]);
});

test("a table interrupts a paragraph on its last line, and a row that is only a pipe ends it", () => {
  assert.deepEqual(show("x\ny\n|a|b|\n|-|-|\n|1|2|"), [
    '0/0 p "x\\ny"',
    '0/0 table 2 [["a","b"],["1","2"]]',
  ]);
  assert.deepEqual(show("|a|b|\n|-|-|\n|\n|1|2|"), [
    '0/0 table 2 [["a","b"]]',
    '0/0 p "|\\n|1|2|"',
  ]);
  // The lines above the header are a paragraph whose definitions stay text, as in cmark-gfm.
  assert.deepEqual(show("[a]: /u\n|a|\n|-|"), ['0/0 p "[a]: /u"', '0/0 table 1 [["a"]]']);
});

test("a delimiter row that found no header ends the paragraph's chance of a table", () => {
  assert.deepEqual(show("x\n|-|-|\n|a|b|\n|-|-|"), ['0/0 p "x\\n|-|-|\\n|a|b|\\n|-|-|"']);
  assert.deepEqual(show("|-|-|\n|a|b|\n|-|-|"), ['0/0 p "|-|-|"', '0/0 table 2 [["a","b"]]']);
});

test("cells are split on a pipe no backslash precedes, `\\|` read as `|`, and a code span does not shield one", () => {
  assert.deepEqual(show("|a|b|\n|-|-|\n|a\\|b|c|\n|a\\\\|b|\n|`a|b`|c|"), [
    '0/0 table 2 [["a","b"],["a|b","c"],["a\\\\|b"],["`a","b`"]]',
  ]);
  assert.deepEqual(show("||\n|-|\n|x|"), ['0/0 table 1 [[""],["x"]]']);
  assert.deepEqual(show("a||\n-|-"), ['0/0 table 2 [["a",""]]']);
});

test("a table of cells with no text is no block, and empty trailing rows are dropped", () => {
  assert.deepEqual(show("||\n|-|\n\n| |\n|-|\n| |"), []);
  assert.deepEqual(show("|a|b|\n|-|-|\n| | |\n|x|y|\n| | |\n| | |"), [
    '0/0 table 2 [["a","b"],["",""],["x","y"]]',
  ]);
  assert.deepEqual(show("| |b|\n|-|-|\n| | |"), ['0/0 table 2 [["","b"]]']);
});

test("a header must have as many cells as the delimiter row, and blanks that open a lazy line count as a cell", () => {
  assert.deepEqual(show("|a|b|\n|---|:|"), ['0/0 p "|a|b|\\n|---|:|"']);
  assert.deepEqual(show("|a|\n|-|-|\n|1|"), ['0/0 p "|a|\\n|-|-|\\n|1|"']);
  assert.deepEqual(show("a\n:-:\n\nb\n-|"), ['0/0 table 1 [["a"]]', '0/0 table 1 [["b"]]']);
  assert.deepEqual(show("10. x\n |a|b|\n    |-|-|"), ['1/0 10. p "x\\n|a|b|\\n|-|-|"']);
});

test("a table in a quote or an item has its depth, and a lazy line is not its row", () => {
  assert.deepEqual(show("> |a|b|\n> |-|-|\n> |1|2|"), ['1/1 table 2 [["a","b"],["1","2"]]']);
  assert.deepEqual(show("- |a|\n  |-|\n  |1|"), ['1/0 • table 1 [["a"],["1"]]']);
  assert.deepEqual(show("> |a|\n> |-|\n|1|"), ['1/1 table 1 [["a"]]', '0/0 p "|1|"']);
  assert.deepEqual(show("> a|b\n-|-"), ['1/1 p "a|b\\n-|-"']);
});

test("more cells than the header are dropped when read, with a limit on the cells kept", () => {
  const wide = `|a|\n|-|\n|${"x|".repeat(100_000)}`;
  assert.deepEqual(show(wide), ['0/0 table 1 [["a"],["x"]]']);
});

// MARK: link reference definitions

function definitions(text: string): [string, string][] {
  return [...parseBlocks(text).definitions];
}

test("a definition is read off the start of a paragraph and is no block", () => {
  assert.deepEqual(show("[a]: /u\n[b]: <x y> 't'\n  [c]:\n/z\n\"t\"\ntext"), ['0/0 p "text"']);
  assert.deepEqual(definitions("[a]: /u\n[b]: <x y> 't'\n  [c]:\n/z\n\"t\"\ntext"), [
    ["A", "/u"],
    ["B", "x y"],
    ["C", "/z"],
  ]);
  assert.deepEqual(show("x\n[a]: /u"), ['0/0 p "x\\n[a]: /u"']);
});

test("a definition needs a label, an address and nothing else on its line", () => {
  for (const text of [
    "[a]:",
    "[a]: ",
    "[ ]: /u",
    "[a[b]: /u",
    "[a]b: /u",
    "[a]: /u x",
    "[a]: /u (t\nx",
    "[a]: <b\nx",
    "[a]: /u)",
  ]) {
    assert.equal(definitions(text).length, 0, JSON.stringify(text));
  }
  assert.deepEqual(show('[a]: /u "t" x\nb'), ['0/0 p "[a]: /u \\"t\\" x\\nb"']);
  assert.deepEqual(show('[a]: /u\n"t" x\nb'), ['0/0 p "\\"t\\" x\\nb"']);
  assert.deepEqual(definitions('[a]: /u\n"t" x\nb'), [["A", "/u"]]);
});

test("a definition's address may be left open, and is nested at most 32 deep", () => {
  // Foundation (macOS 27.2.1) takes `[a]: /u(x` as a definition, though an inline link `[a](/u(x)` is none.
  assert.deepEqual(definitions("[a]: /u(x"), [["A", "/u(x"]]);
  assert.equal(definitions(`[a]: /u${"(".repeat(32)}`).length, 1);
  assert.equal(definitions(`[a]: /u${"(".repeat(33)}`).length, 0);
});

// Foundation resolves `[x][<1000 characters>]` against a definition of that label and not one of 1001, and counts bytes
// of UTF-8 (`\]` is two): cmark's limit of 1000 on the label (measured 2026-12-07, macOS 27.2.1).
test("a label holds at most 1000 bytes", () => {
  assert.equal(definitions(`[${"a".repeat(1_000)}]: /u`).length, 1);
  assert.equal(definitions(`[${"a".repeat(1_001)}]: /u`).length, 0);
  assert.equal(definitions(`[${"\u00e4".repeat(500)}]: /u`).length, 1);
  assert.equal(definitions(`[${"\u00e4".repeat(501)}]: /u`).length, 0);
  assert.equal(definitions(`[${"\u{1f600}".repeat(250)}]: /u`).length, 1);
  assert.equal(definitions(`[${"\u{1f600}".repeat(251)}]: /u`).length, 0);
  assert.equal(definitions(`[${"a".repeat(998)}\\]]: /u`).length, 1);
  assert.equal(definitions(`[${"a".repeat(999)}\\]]: /u`).length, 0);
});

test("a label may span lines", () => {
  assert.deepEqual(definitions("[a\n b]: /u\nx"), [["A B", "/u"]]);
});

test("the first definition of a label wins, and the label is folded", () => {
  assert.deepEqual(definitions("[Ab  c]: /1\n[ab C]: /2\n[ÄB]: /3"), [
    ["AB C", "/1"],
    ["ÄB", "/3"],
  ]);
  assert.equal(normalizeLabel(" a \n b\t"), "A B");
  assert.deepEqual(definitions("[a]: /u\\)x\\(\n[b]: /v&amp;w"), [
    ["A", "/u)x("],
    ["B", "/v&w"],
  ]);
});

// Probed on macOS 27.2.1, Swift 6.4.2 (2026-12-07): `[<definition>]: /x`, then a paragraph `[<reference>]`, and whether
// Foundation gave the reference a link. Only space, tab and a line end are blanks of a label, and only they are trimmed
// and collapsed (the Swift `.trim()` of Unicode whitespace is not what cmark does); the case fold is the full one.
test("a label is matched as Foundation matches it: only ASCII blanks collapse and trim", () => {
  const matches: [string, string][] = [
    ["a b", "a b"],
    ["a  b", "a b"],
    ["a\tb", "a b"],
    ["a\r\nb", "a b"],
    ["a\rb", "a b"],
    ["\ta\t", "a"],
    ["a\nb", "a b"],
    [" a b ", "a b"],
    ["a b", " a b "],
    ["a\u00a0b", "a\u00a0b"],
    ["Stra\u00dfe", "STRASSE"],
    ["\u1e9e", "SS"],
    ["\u00df", "ss"],
    ["\u01c5", "\u01c6"],
  ];
  const differs: [string, string][] = [
    ["a\u00a0b", "a b"],
    ["a b", "a\u00a0b"],
    ["a\u2003b", "a b"],
    ["a\u3000b", "a b"],
    ["a\u0085b", "a b"],
    ["a\u2028b", "a b"],
    ["a\u000bb", "a b"],
    ["a\u000cb", "a b"],
    ["a\u200bb", "a b"],
    ["a\u00a0\u00a0b", "a b"],
    ["a\u2003 b", "a b"],
    ["a\u2003\u2003b", "a\u2003b"],
    ["a\u00a0b", "a\u2003b"],
    ["\u00a0a", "a"],
    ["a", "\u00a0a\u00a0"],
    ["\ufeffa", "a"],
    ["a\u2028", "a"],
    ["\u000ba", "a"],
    ["a\u000c", "a"],
  ];
  for (const [label, reference] of matches) {
    const found = parseBlocks(`[${label}]: /x`).definitions;
    assert.equal(found.has(normalizeLabel(reference)), true, JSON.stringify([label, reference]));
  }
  for (const [label, reference] of differs) {
    const found = parseBlocks(`[${label}]: /x`).definitions;
    assert.equal(found.has(normalizeLabel(reference)), false, JSON.stringify([label, reference]));
  }
});

test("a paragraph of definitions only is no block, and its underline is text or a break", () => {
  assert.deepEqual(show("[a]: /u\n==="), ['0/0 p "==="']);
  assert.deepEqual(show("[a]: /u\n---"), ['0/0 p "---"']);
  assert.deepEqual(show("[a]: /u\nb\n==="), ['0/0 h1 "b"']);
});

test("a definition on a lazy line is text", () => {
  assert.deepEqual(show("- [a]: /u\n [b]: /v"), ['1/0 • p "[b]: /v"']);
  assert.deepEqual(definitions("- [a]: /u\n [b]: /v"), [["A", "/u"]]);
  assert.deepEqual(show("- [a]: /u\n  [b]: /v"), []);
});

// MARK: line ends and code points

test("CR, LF, CR LF and a line end at the end are the same lines", () => {
  const expected = ['0/0 p "a\\nb"', '0/0 p "c"'];
  for (const text of [
    "a\nb\n\nc",
    "a\rb\r\rc",
    "a\r\nb\r\n\r\nc",
    "a\nb\r\rc\n",
    "a\r\nb\n\rc\r",
  ]) {
    assert.deepEqual(show(text), expected, JSON.stringify(text));
  }
  assert.deepEqual(show("```\na\r\nb\r```"), ['0/0 code null "a\\nb"']);
  assert.deepEqual(show("```\na\n"), ['0/0 code null "a"']);
  assert.deepEqual(show("```\n\n"), ['0/0 code null ""']);
  assert.deepEqual(show(""), []);
  assert.deepEqual(show("\n\n \t\n"), []);
});

test("NUL and a lone surrogate are U+FFFD, a pair is kept", () => {
  assert.deepEqual(show("a\u0000b\n\n```\n\u0000\n```"), [
    '0/0 p "a\u{FFFD}b"',
    '0/0 code null "\u{FFFD}"',
  ]);
  assert.deepEqual(show("a\uD800b\uDC00c\uD83D\uDE00"), ['0/0 p "a\u{FFFD}b\u{FFFD}c\u{1F600}"']);
  assert.deepEqual(show("# \uDFFF"), ['0/0 h1 "\u{FFFD}"']);
});

test("a code point that is not a blank is kept in a block's text", () => {
  for (const text of ["a\u2028b\u0085c\u3000", "\u3000# a"]) {
    assert.deepEqual(show(text), [`0/0 p ${JSON.stringify(text)}`]);
  }
});

// MARK: hostile input, linear time (a limit and a growth check per case)

test("1 MB of one marker, of any kind, is read in linear time", () => {
  for (const unit of [
    ">",
    "> ",
    "-",
    "- ",
    "-\n",
    "[",
    "[a]: /u\n",
    "```\n",
    "~~~\n",
    "#",
    "# a\n",
    "***",
    "* ",
    "1. ",
    "1.\n",
    "\t",
    " ",
    "|",
    "|-|-|\n",
    "<",
    "<a a a ",
    "<!--\n",
  ]) {
    linear((n) => unit.repeat(Math.ceil(n / unit.length)), parseBlocks);
  }
});

test("1 MB of an unterminated fence, title, comment, tag or row is read once", () => {
  linear((n) => `\`\`\`\n${"x\n".repeat(n / 2)}`, parseBlocks);
  linear((n) => `\`\`\`${"a".repeat(n)}`, parseBlocks);
  linear((n) => '[a]: /u "\n'.repeat(n / 10), parseBlocks);
  linear((n) => "[a]: /u '\nx\n".repeat(n / 12), parseBlocks);
  linear((n) => "[a]: /u (\n".repeat(n / 10), parseBlocks);
  linear((n) => '[a]:\n/u\n"'.repeat(n / 8), parseBlocks);
  linear((n) => `[${"a".repeat(n)}]: /u`, parseBlocks);
  linear((n) => `[a]: <${"a".repeat(n)}`, parseBlocks);
  linear((n) => `[a]: ${"(".repeat(n)}`, parseBlocks);
  linear((n) => `<!--\n${"x\n".repeat(n / 2)}`, parseBlocks);
  linear((n) => `<a ${"a ".repeat(n / 2)}`, parseBlocks);
  linear((n) => "<a a>\n".repeat(n / 6), parseBlocks);
  linear((n) => `|a|\n|-|\n${"|x|\n".repeat(n / 4)}`, parseBlocks);
});

test("deep nesting costs a line its cap, not its depth", () => {
  const blocks = linear((n) => `${">".repeat(n)}x`, parseBlocks).blocks;
  assert.equal(blocks.length, 1);
  linear((n) => `${"- a ".repeat(n / 4)}`, parseBlocks);
  linear((n) => `${"- ".repeat(200)}x\n${"\n".repeat(n / 2)}`, parseBlocks);
  linear((n) => `${"- ".repeat(200)}x\n${" \n".repeat(n / 4)}`, parseBlocks);
  linear((n) => `${"> ".repeat(200)}x\n${"> ".repeat(200)}y\n`.repeat(n / 800), parseBlocks);
  linear((n) => `${("> ".repeat(100) + "x\n").repeat(n / 200)}`, parseBlocks);
  within(
    Array.from({ length: 1_000 }, (_, i) => `${" ".repeat(2 * i)}- x`).join("\n"),
    parseBlocks,
  );
  linear((n) => "> - 1. > - ".repeat(n / 11), parseBlocks);
  linear((n) => "-\t".repeat(n / 2), parseBlocks);
});

test("thousands of table cells, rows and header candidates are read in linear time", () => {
  linear((n) => `|${"a|".repeat(n / 2)}\n|${"-|".repeat(n / 2)}\n|x|`, parseBlocks);
  linear((n) => `|a|b|\n|-|-|\n${"|1|2|\n".repeat(n / 6)}`, parseBlocks);
  linear((n) => `x\n${"|-|-|\nx\n".repeat(n / 8)}`, parseBlocks);
  linear((n) => `|a|\n|-|\n${`|${"x|".repeat(1_000)}\n`.repeat(n / 2_000)}`, parseBlocks);
  const table = parseBlocks(`|a|b|\n|-|-|\n${"|1|2|\n".repeat(20_000)}`).blocks[0];
  assert.equal(table?.type === "table" && table.rows.length, 20_001);
});

test("a paragraph, a setext underline and a list of a million characters are read in linear time", () => {
  linear((n) => "a\n".repeat(n / 2), parseBlocks);
  linear((n) => `a\n${"=\n".repeat(n / 2)}`, parseBlocks);
  linear((n) => "a\r\n".repeat(n / 3), parseBlocks);
  linear((n) => "\0".repeat(n), parseBlocks);
  linear((n) => "\uD800".repeat(n / 2), parseBlocks);
  linear((n) => " ".repeat(n) + "x", parseBlocks);
  linear((n) => `${" ".repeat(1_000)}x\n`.repeat(n / 1_000), parseBlocks);
});

test("a definition's address ends at a space, a tab or a line end only: a control character stays in it (Foundation, found by P2a-4's differential)", () => {
  for (const control of ["\u0001", "\u001f", "\u007f", "\u000b", "\u000c"]) {
    const { blocks, definitions } = parseBlocks(`[a]: /u${control}b\n\n[a]`);
    assert.equal(definitions.get("A"), `/u${control}b`, JSON.stringify(control));
    assert.deepEqual(
      blocks.map((block) => (block.type === "paragraph" ? block.text : block.type)),
      ["[a]"],
    );
  }
  assert.equal(parseBlocks("[a]: /u b\n\n[a]").definitions.size, 0);
});

test("an info string reads every named entity and is cut at Unicode white space (Foundation, found by P2a-4's differential)", () => {
  const language = (info: string) => {
    const [block] = parseBlocks(`\`\`\`${info}\nx\n\`\`\``).blocks;
    return block?.type === "code" ? block.language : "not code";
  };
  assert.equal(language("&copy;"), "©");
  assert.equal(language("a&copy;b"), "a©b");
  assert.equal(language("&eacute; js"), "é");
  assert.equal(language("&nbsp;"), null);
  assert.equal(language("&bogus;"), "&bogus;");
  assert.equal(language("js x"), "js");
  assert.equal(language(" 　js"), "js");
  assert.equal(language(" "), null);
  assert.equal(language("　"), null);
  assert.equal(language("js x"), "js");
  // A byte-order mark is not white space for Swift.
  assert.equal(language("js﻿x"), "js﻿x");
  // The same table reads an address.
  assert.equal(parseBlocks("[a]: /&eacute;\n\n[a]").definitions.get("A"), "/é");
});
