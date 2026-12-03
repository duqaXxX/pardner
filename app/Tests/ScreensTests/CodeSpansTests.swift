// Code spans in a bot's text (CommonMark 0.31.2, 6.1): what is read as code and what stays exactly as written.
@testable import Screens
import XCTest

final class CodeSpansTests: XCTestCase {
    func testASpanIsCutOutOfTheText() {
        XCTAssertEqual(CodeSpans.pieces("Bound to `~/demo`. Next."), [.plain("Bound to "), .code("~/demo"), .plain(". Next.")])
    }

    func testATextWithoutBackticksIsOnePlainPiece() {
        XCTAssertEqual(CodeSpans.pieces("**bold** and __x__ and a\\b"), [.plain("**bold** and __x__ and a\\b")])
    }

    func testAnUnclosedRunStaysAsWritten() {
        XCTAssertEqual(CodeSpans.pieces("a ` b"), [.plain("a ` b")])
        XCTAssertEqual(CodeSpans.pieces("``a`"), [.plain("``a`")])
    }

    func testOnlyARunOfTheSameLengthCloses() {
        XCTAssertEqual(CodeSpans.pieces("``a ` b``"), [.code("a ` b")])
        XCTAssertEqual(CodeSpans.pieces("`a``b`"), [.code("a``b")])
    }

    func testOneSpaceIsDroppedAtEachEndOnlyWhenBothHaveOne() {
        XCTAssertEqual(CodeSpans.pieces("`` `x` ``"), [.code("`x`")])
        XCTAssertEqual(CodeSpans.pieces("` a`"), [.code(" a")])
        XCTAssertEqual(CodeSpans.pieces("`  `"), [.code("  ")])
    }

    func testALineEndingInsideASpanIsASpace() {
        XCTAssertEqual(CodeSpans.pieces("`a\nb`"), [.code("a b")])
    }

    func testTheStyledTextKeepsEveryPlainCharacter() {
        let text = "Run `npm test` then *done*"
        XCTAssertEqual(String(CodeSpans.styled(text).characters), "Run npm test then *done*")
    }

    func testAFencedBlockStaysAsWritten() {
        let text = "Run this:\n```sh\nnpm install\nnpm test\n```\nDone `x`."
        XCTAssertEqual(CodeSpans.pieces(text), [.plain("Run this:\n```sh\nnpm install\nnpm test\n```\nDone "), .code("x"), .plain(".")])
    }

    func testAnUnclosedFenceRunsToTheEndAsWritten() {
        XCTAssertEqual(CodeSpans.pieces("a\n~~~\n`b`"), [.plain("a\n~~~\n`b`")])
    }

    func testASpanDoesNotCrossABlankLine() {
        let text = "Don't use ` here.\n\nStep 3 uses `x`."
        XCTAssertEqual(CodeSpans.pieces(text), [.plain("Don't use ` here.\n\nStep 3 uses "), .code("x"), .plain(".")])
    }

    func testAnEscapedBacktickOpensNoSpan() {
        XCTAssertEqual(CodeSpans.pieces("Use \\`a` and `b`"), [.plain("Use \\`a"), .code("and"), .plain("b`")])
    }

    func testDirectionAndZeroWidthMarksShowInsideASpan() {
        XCTAssertEqual(CodeSpans.pieces("`rm \u{202E}cod\u{200B}.sh`"), [.code("rm [U+202E]cod[U+200B].sh")])
    }

    func testALongTextIsNotRead() {
        let text = String(repeating: "a", count: CodeSpans.most) + " `x`"
        XCTAssertEqual(String(CodeSpans.styled(text).characters), text)
    }

    func testAnEscapedBackslashLetsTheBacktickOpenASpan() {
        XCTAssertEqual(CodeSpans.pieces("a \\\\`code` b"), [.plain("a \\\\"), .code("code"), .plain(" b")])
    }

    func testEveryInvisibleCodePointShowsInsideASpan() {
        XCTAssertEqual(CodeSpans.pieces("`rm\u{00AD} -rf\u{E0041}\u{3164}`"), [.code("rm[U+00AD] -rf[U+E0041][U+3164]")])
    }

    func testABacktickWithACombiningMarkStillCounts() {
        XCTAssertEqual(CodeSpans.pieces("`x`\u{0301} then `y`"), [.code("x"), .plain("\u{0301} then "), .code("y")])
    }

    func testALoneCarriageReturnEndsALine() {
        XCTAssertEqual(CodeSpans.pieces("`a\r\rb`"), [.plain("`a\r\rb`")])
        XCTAssertEqual(CodeSpans.pieces("```\r`a`\r```\rafter `b`"), [.plain("```\r`a`\r```\rafter "), .code("b")])
    }

    /// #280: a code span holds at most 30 marks after the first scalar of a Character, as an approval card does (#178).
    func testACodeSpanWritesTheMarksOfACharacterAfterThe30th() {
        let stacked = "e" + String(repeating: "\u{0301}", count: 33)
        let written = "e" + String(repeating: "\u{0301}", count: 30) + "[U+0301][+2 more]"
        XCTAssertEqual(CodeSpans.pieces("`\(stacked)`"), [.code(written)])
    }

    private func tallest(_ text: AttributedString) -> Int { String(text.characters).map { $0.unicodeScalars.count }.max() ?? 0 }

    /// #298, round 1: a text `MarkdownBlocks` refuses is drawn by `styled`, and its plain pieces and its text over `most` go through `CodeMarks.shownInProse` as a
    /// paragraph's prose does, the count of marks carried across the plain pieces and the code spans.
    func testARefusedTextIsDrawnWithItsMarksAfterThe30thWritten() {
        let tower = "e" + String(repeating: "\u{0301}", count: 100)
        let wide = "|" + String(repeating: "-|", count: 21)
        XCTAssertEqual(MarkdownBlocks.parse("\(tower)\n\(wide)"), .refused)
        let drawn = CodeSpans.styled("\(tower)\n\(wide)")
        XCTAssertLessThanOrEqual(tallest(drawn), CodeMarks.stackLimit + 1)
        XCTAssertEqual(String(drawn.characters), CodeMarks.shownInProse("\(tower)\n\(wide)"))
        let long = tower + String(repeating: "a", count: CodeSpans.most)
        XCTAssertLessThanOrEqual(tallest(CodeSpans.styled(long)), CodeMarks.stackLimit + 1)
    }

    func testTheMarksAreCountedAcrossThePlainPiecesAndTheCodeSpansOfARefusedText() {
        let m = "\u{0301}"
        let text = "e" + String(repeating: m, count: 30) + String(repeating: "`" + String(repeating: m, count: 31) + "`" + String(repeating: m, count: 31), count: 4)
        let drawn = CodeSpans.styled(text)
        XCTAssertGreaterThan(drawn.runs.count, 1)
        XCTAssertLessThanOrEqual(tallest(drawn), CodeMarks.stackLimit + 1)
    }

    func testADirectionControlOfARefusedTextIsWritten() {
        XCTAssertEqual(String(CodeSpans.styled("a\u{202E}b `c\u{200B}`").characters), "a[U+202E]b c[U+200B]")
    }

    // MARK: a text with a Character past the limit (#307)

    func testACharacterIsPastTheLimitWhenMoreThan30ScalarsFollowItsFirst() {
        let mark = "\u{0301}"
        XCTAssertFalse(CodeMarks.exceedsLimit("e" + String(repeating: mark, count: CodeMarks.stackLimit)))
        XCTAssertTrue(CodeMarks.exceedsLimit("e" + String(repeating: mark, count: CodeMarks.stackLimit + 1)))
        // The first scalar of a Character is the base, whatever it is: a run of marks alone is counted the same way.
        XCTAssertFalse(CodeMarks.exceedsLimit(String(repeating: mark, count: CodeMarks.stackLimit + 1)))
        XCTAssertTrue(CodeMarks.exceedsLimit(String(repeating: mark, count: CodeMarks.stackLimit + 2)))
        XCTAssertTrue(CodeMarks.exceedsLimit("a b " + "e" + String(repeating: mark, count: 31) + " tail\nmore"), "one in the middle of other text")
        XCTAssertTrue(CodeMarks.exceedsLimit("é" + String(repeating: "\u{0E31}", count: 31)), "a Thai vowel sign counts as an accent does")
    }

    func testOrdinaryTextIsNotPastTheLimit() {
        for text in ["", "plain text\nwith lines\r\n", "👍🏽 😀 🇮🇹", "👨‍👩‍👧‍👦 and 🏳️‍🌈", "สวัสดีครับ", "Ö̈́", String(repeating: "a", count: 5_000)] {
            XCTAssertFalse(CodeMarks.exceedsLimit(text), text)
        }
        // Two Characters of 30 marks each are two, not one of 60.
        let thirty = "e" + String(repeating: "\u{0301}", count: 30)
        XCTAssertFalse(CodeMarks.exceedsLimit(thirty + thirty))
    }

    func testAHundredThousandMarksAreRefusedInLinearTime() {
        let tower = "e" + String(repeating: "\u{0301}", count: 100_000)
        let start = Date()
        XCTAssertTrue(CodeMarks.exceedsLimit(tower))
        XCTAssertTrue(CodeMarks.exceedsLimit(tower + tower + "\n" + tower))
        XCTAssertTrue(CodeMarks.exceedsLimit("```\n" + tower + "\n```\n"))
        // A wide bound for a slow runner that still fails the quadratic walk (59 s or more at 100,000 marks).
        XCTAssertLessThan(Date().timeIntervalSince(start), 15, "the walk is linear in the marks")
    }
}
