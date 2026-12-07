/**
 * Code spans in a bot's text (CommonMark 0.31.2, 6.1): the cases of `CodeSpansTests.swift`, each test
 * named after its Swift counterpart. The three that need `MarkdownBlocks.parse` are in `blocks.test.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBlocks } from "../../../desktop/pages/shared/markdown/block-parser.ts";
import {
  exceedsLimit,
  STACK_LIMIT,
  shown,
  shownInProse,
} from "../../../desktop/pages/shared/markdown/marks.ts";
import { pieces, styled } from "../../../desktop/pages/shared/markdown/spans.ts";
import { MOST_CHARACTERS, textOf } from "../../../desktop/pages/shared/markdown/tree.ts";
import { linear } from "../../support/linear-time.ts";

const plain = (text: string) => ({ type: "plain", text });
const code = (text: string) => ({ type: "code", text });

test("testASpanIsCutOutOfTheText", () => {
  assert.deepEqual(pieces("Bound to `~/demo`. Next."), [
    plain("Bound to "),
    code("~/demo"),
    plain(". Next."),
  ]);
});

test("testATextWithoutBackticksIsOnePlainPiece", () => {
  assert.deepEqual(pieces("**bold** and __x__ and a\\b"), [plain("**bold** and __x__ and a\\b")]);
});

test("testAnUnclosedRunStaysAsWritten", () => {
  assert.deepEqual(pieces("a ` b"), [plain("a ` b")]);
  assert.deepEqual(pieces("``a`"), [plain("``a`")]);
});

test("testOnlyARunOfTheSameLengthCloses", () => {
  assert.deepEqual(pieces("``a ` b``"), [code("a ` b")]);
  assert.deepEqual(pieces("`a``b`"), [code("a``b")]);
});

test("testOneSpaceIsDroppedAtEachEndOnlyWhenBothHaveOne", () => {
  assert.deepEqual(pieces("`` `x` ``"), [code("`x`")]);
  assert.deepEqual(pieces("` a`"), [code(" a")]);
  assert.deepEqual(pieces("`  `"), [code("  ")]);
});

test("testALineEndingInsideASpanIsASpace", () => {
  assert.deepEqual(pieces("`a\nb`"), [code("a b")]);
});

test("testTheStyledTextKeepsEveryPlainCharacter", () => {
  const text = "Run `npm test` then *done*";
  assert.equal(textOf(styled(text)), "Run npm test then *done*");
  assert.deepEqual(styled(text), [
    { text: "Run " },
    { text: "npm test", code: "ground" },
    { text: " then *done*" },
  ]);
});

test("testAFencedBlockStaysAsWritten", () => {
  const text = "Run this:\n```sh\nnpm install\nnpm test\n```\nDone `x`.";
  assert.deepEqual(pieces(text), [
    plain("Run this:\n```sh\nnpm install\nnpm test\n```\nDone "),
    code("x"),
    plain("."),
  ]);
});

test("a backtick fence whose info string holds a backtick opens no fence", () => {
  // CommonMark 4.5; the Swift tests do not hold it.
  assert.deepEqual(pieces("```a`b\nc `x`"), [plain("```a"), code("b c "), plain("x`")]);
  assert.deepEqual(pieces("~~~a`b\n`x`"), [plain("~~~a`b\n`x`")]);
});

test("testAnUnclosedFenceRunsToTheEndAsWritten", () => {
  assert.deepEqual(pieces("a\n~~~\n`b`"), [plain("a\n~~~\n`b`")]);
});

test("testASpanDoesNotCrossABlankLine", () => {
  const text = "Don't use ` here.\n\nStep 3 uses `x`.";
  assert.deepEqual(pieces(text), [
    plain("Don't use ` here.\n\nStep 3 uses "),
    code("x"),
    plain("."),
  ]);
});

test("testAnEscapedBacktickOpensNoSpan", () => {
  assert.deepEqual(pieces("Use \\`a` and `b`"), [plain("Use \\`a"), code("and"), plain("b`")]);
});

test("testDirectionAndZeroWidthMarksShowInsideASpan", () => {
  assert.deepEqual(pieces("`rm \u{202E}cod\u{200B}.sh`"), [code("rm [U+202E]cod[U+200B].sh")]);
});

test("testALongTextIsNotRead", () => {
  const text = `${"a".repeat(MOST_CHARACTERS)} \`x\``;
  assert.equal(textOf(styled(text)), text);
  assert.equal(styled(text).length, 1);
});

test("testAnEscapedBackslashLetsTheBacktickOpenASpan", () => {
  assert.deepEqual(pieces("a \\\\`code` b"), [plain("a \\\\"), code("code"), plain(" b")]);
});

test("testEveryInvisibleCodePointShowsInsideASpan", () => {
  assert.deepEqual(pieces("`rm\u{00AD} -rf\u{E0041}\u{3164}`"), [
    code("rm[U+00AD] -rf[U+E0041][U+3164]"),
  ]);
});

test("testABacktickWithACombiningMarkStillCounts", () => {
  assert.deepEqual(pieces("`x`\u{0301} then `y`"), [code("x"), plain("\u{0301} then "), code("y")]);
});

test("testALoneCarriageReturnEndsALine", () => {
  assert.deepEqual(pieces("`a\r\rb`"), [plain("`a\r\rb`")]);
  assert.deepEqual(pieces("```\r`a`\r```\rafter `b`"), [plain("```\r`a`\r```\rafter "), code("b")]);
});

test("testACodeSpanWritesTheMarksOfACharacterAfterThe30th", () => {
  const stacked = `e${"\u{0301}".repeat(33)}`;
  const written = `e${"\u{0301}".repeat(30)}[U+0301][+2 more]`;
  assert.deepEqual(pieces(`\`${stacked}\``), [code(written)]);
});

/** The most scalars one Character of `text` draws. */
function tallest(text: string): number {
  let most = 0;
  for (const part of new Intl.Segmenter().segment(text)) {
    most = Math.max(most, Array.from(part.segment).length);
  }
  return most;
}

test("testADirectionControlOfARefusedTextIsWritten", () => {
  assert.equal(textOf(styled("a\u{202E}b `c\u{200B}`")), "a[U+202E]b c[U+200B]");
});

test("testTheMarksAreCountedAcrossThePlainPiecesAndTheCodeSpansOfARefusedText", () => {
  const m = "\u{0301}";
  const text = `e${m.repeat(30)}${`\`${m.repeat(31)}\`${m.repeat(31)}`.repeat(4)}`;
  const drawn = styled(text);
  assert.ok(drawn.length > 1);
  assert.ok(tallest(textOf(drawn)) <= STACK_LIMIT + 1);
});

test("testATextOverTheCapKeepsItsMarksAfterThe30thWritten", () => {
  // The long half of `testARefusedTextIsDrawnWithItsMarksAfterThe30thWritten`; its refusal half is in blocks.test.ts.
  const tower = `e${"\u{0301}".repeat(100)}`;
  const long = tower + "a".repeat(MOST_CHARACTERS);
  assert.ok(tallest(textOf(styled(long))) <= STACK_LIMIT + 1);
  assert.equal(textOf(styled(long)), shownInProse(long));
});

test("testACharacterIsPastTheLimitWhenMoreThan30ScalarsFollowItsFirst", () => {
  const mark = "\u{0301}";
  assert.equal(exceedsLimit(`e${mark.repeat(STACK_LIMIT)}`), false);
  assert.equal(exceedsLimit(`e${mark.repeat(STACK_LIMIT + 1)}`), true);
  // The first scalar of a Character is the base, whatever it is: a run of marks alone is counted the same way.
  assert.equal(exceedsLimit(mark.repeat(STACK_LIMIT + 1)), false);
  assert.equal(exceedsLimit(mark.repeat(STACK_LIMIT + 2)), true);
  assert.equal(
    exceedsLimit(`a b e${mark.repeat(31)} tail\nmore`),
    true,
    "one in the middle of other text",
  );
  assert.equal(
    exceedsLimit(`\u{00E9}${"\u{0E31}".repeat(31)}`),
    true,
    "a Thai vowel sign counts as an accent does",
  );
});

test("testOrdinaryTextIsNotPastTheLimit", () => {
  for (const text of [
    "",
    "plain text\nwith lines\r\n",
    "👍🏽 😀 🇮🇹",
    "👨‍👩‍👧‍👦 and 🏳️‍🌈",
    "สวัสดีครับ",
    "Ö̈́",
    "a".repeat(5_000),
  ]) {
    assert.equal(exceedsLimit(text), false, text);
  }
  // Two Characters of 30 marks each are two, not one of 60.
  const thirty = `e${"\u{0301}".repeat(30)}`;
  assert.equal(exceedsLimit(thirty + thirty), false);
});

test("testAHundredThousandMarksAreRefusedInLinearTime", () => {
  // The Swift bound was 15 s for a quadratic walk of 59 s or more.
  linear(
    (size) => `e${"\u{0301}".repeat(size)}`,
    (tower) => {
      assert.equal(exceedsLimit(tower), true);
      assert.equal(exceedsLimit(`${tower}${tower}\n${tower}`), true);
      assert.equal(exceedsLimit(`\`\`\`\n${tower}\n\`\`\`\n`), true);
    },
    100_000,
  );
});

// Hostile input, which the Swift tests do not hold: a parse of an input up to 1 MB is linear (`test/support/linear-time.ts`).

test("1 MB of backticks is one plain piece", () => {
  const ticks = (size: number) => "`".repeat(size);
  assert.deepEqual(linear(ticks, pieces), [plain(ticks(1_000_000))]);
});

test("backtick runs of every length, none closed, are read in linear time", () => {
  // 1,400 runs of 1 to 1,400 backticks (about 1 MB), each unmatched: a search to the end per run is quadratic.
  const runs = (size: number) => {
    let text = "";
    for (let length = 1; text.length < size; length++) text += `${"`".repeat(length)} `;
    return text;
  };
  assert.ok(linear(runs, pieces).length > 0);
});

test("250,000 one-character spans are read in linear time", () => {
  const read = linear((size) => "`a` ".repeat(size / 4), pieces);
  assert.equal(read.length, 500_000);
  assert.deepEqual(read[0], code("a"));
});

test("an unterminated fence of 1 MB runs to the end as written", () => {
  const fence = (size: number) => `\`\`\`\n${"`a`\n".repeat(size / 4)}`;
  assert.deepEqual(linear(fence, pieces), [plain(fence(1_000_000))]);
});

test("a million line ends, a million spaces and a 1 MB line of text are read in linear time", () => {
  assert.equal(linear((size) => "\n".repeat(size), pieces).length, 1);
  assert.equal(linear((size) => " ".repeat(size), pieces).length, 1);
  assert.equal(linear((size) => "a".repeat(size), pieces).length, 1);
  assert.equal(linear((size) => "\r\n".repeat(size / 2), pieces).length, 1);
});

test("a fence line of 1 MB with a non-ASCII letter is read in linear time", () => {
  linear((size) => `\`\`\`${"é".repeat(size * 0.3)}\n\`x\``, pieces);
  linear((size) => "é".repeat(size / 2), pieces);
  linear((size) => "\u{0301}".repeat(size / 2), pieces);
});

test("a null character is a marked code point, and a lone surrogate stays one scalar", () => {
  assert.deepEqual(pieces("`a\u{0}b`"), [code("a[U+0000]b")]);
  assert.deepEqual(pieces("x\uD800y `\uDC00`"), [plain("x\uD800y "), code("[U+DC00]")]);
  assert.equal(textOf(styled("\uD83D")), "\uD83D");
});

test("a lone surrogate in code is written as its number, a pair is one character", () => {
  assert.equal(shown("a\uD800b\uDFFFc"), "a[U+D800]b[U+DFFF]c");
  assert.equal(shown("\uD83D\uDE00"), "\u{1F600}");
  assert.equal(shown("\uDC00\uD800"), "[U+DC00][U+D800]");
});

// The two branches above read raw text (the composer's `exceedsLimit` and `marks`). A text that comes from the block parser has
// had every NUL and lone surrogate made U+FFFD, a visible character that `shown` leaves as it is: through the pipeline the
// number is never written, in prose, in a code span or in a code block.
test("through the block parser a NUL and a lone surrogate are drawn as U+FFFD, not as a number", () => {
  const prose = parseBlocks("a\0b \uD800c `x\0y\uDC00z`").blocks;
  assert.equal(prose.length, 1);
  const first = prose[0];
  assert.equal(first?.type, "paragraph");
  assert.deepEqual(first?.type === "paragraph" ? pieces(first.text) : [], [
    plain("a\u{FFFD}b \u{FFFD}c "),
    code("x\u{FFFD}y\u{FFFD}z"),
  ]);
  for (const text of ["```\na\0b\uD800c\n```", "    a\0b\uD800c"]) {
    const [block] = parseBlocks(text).blocks;
    assert.equal(block?.type, "code");
    assert.equal(block?.type === "code" ? shown(block.text) : "", "a\u{FFFD}b\u{FFFD}c");
  }
});

test("very long lines and many lines of spans are read in linear time", () => {
  linear((size) => "`a` ".repeat(size / 4), pieces);
  linear((size) => "`a`\n".repeat(size / 4), pieces);
  linear((size) => "> ".repeat(size / 2), pieces);
});

test("testCodeSpansShowAControlAndAFormatCodePoint", () => {
  // From MarkdownBlocksTests.swift: the same rule through `pieces`.
  assert.deepEqual(pieces("`a\u{1}b\u{FFF9}c`"), [code("a[U+0001]b[U+FFF9]c")]);
  assert.deepEqual(pieces("`a\tb`"), [code("a\tb")]);
});
