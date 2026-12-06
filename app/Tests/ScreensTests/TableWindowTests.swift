// A table that does not fit its column (wide-table preview, 2026-11-27): the pane shows the columns that fit and a footer, never a sideways
// scroll view, and the table window holds the whole table.
import AppKit
@testable import Conversation
import DesignSystem
import Foundation
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class TableWindowTests: XCTestCase {
    /// A table of `columns` columns of `cell`, a header and `rows - 1` body rows.
    private func grid(columns: Int, cell: String, rows: Int = 3) -> String {
        func row(_ cells: [String]) -> String { "| " + cells.joined(separator: " | ") + " |" }
        let header = row((0..<columns).map { "h\($0)" })
        let rule = row(Array(repeating: "---", count: columns))
        let body = (0..<rows - 1).map { _ in row(Array(repeating: cell, count: columns)) }
        return ([header, rule] + body).joined(separator: "\n")
    }

    /// The ideal size of `root` laid out `width` wide (nil: unconstrained) in an offscreen window, how many horizontal bars of the app's own it holds, and how many scroll
    /// views of any kind hold a document wider than their view (a sideways scroll with no bar of ours is one).
    private func measure<V: View>(_ root: V, width: CGFloat? = nil) -> (size: CGSize, bars: Int, sideways: Int) {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = ScrollHost.host(root.frame(width: width))
        defer { hosting.window?.orderOut(nil) }
        hosting.layoutSubtreeIfNeeded()
        func sideways(_ view: NSView) -> Int {
            let own = (view as? NSScrollView).map { ($0.documentView?.frame.width ?? 0) > $0.contentView.bounds.width + 1 ? 1 : 0 } ?? 0
            return own + view.subviews.reduce(0) { $0 + sideways($1) }
        }
        return (hosting.fittingSize, BarHost.bars(in: hosting).filter { $0.axis == .horizontal }.count, sideways(hosting))
    }

    // MARK: which columns are drawn

    func testTheColumnsThatFitWholeAreDrawnFromTheLeft() {
        XCTAssertEqual(TableFit.drawn(natural: [100, 80, 60], in: 400), 3)
        XCTAssertEqual(TableFit.drawn(natural: [100, 80, 60], in: 196), 2, "100, a gap of 16 and 80")
        XCTAssertEqual(TableFit.drawn(natural: [100, 80, 60], in: 195), 1, "a column is never drawn part way")
        XCTAssertEqual(TableFit.drawn(natural: [100, 80, 60], in: 200, reserve: 10), 1, "the room kept for the fade is not used")
    }

    func testTheFirstColumnIsDrawnEvenWhenItIsWiderThanTheTable() {
        XCTAssertEqual(TableFit.drawn(natural: [900, 80], in: 300), 1)
        XCTAssertEqual(TableFit.drawn(natural: [900, 80], in: 0), 1)
    }

    func testAColumnAfterOneThatDoesNotFitIsNotDrawnEvenIfItWould() {
        XCTAssertEqual(TableFit.drawn(natural: [100, 300, 20], in: 250), 1)
    }

    func testTheFooterCountsTheColumnsNotDrawn() {
        XCTAssertEqual(TableFit.footer(hidden: 5), "+5 columns \u{00B7} Open table")
        XCTAssertEqual(TableFit.footer(hidden: 1), "+1 column \u{00B7} Open table")
        XCTAssertEqual(TableFit.footer(hidden: 0), "Open table", "a single column cut by the fade")
    }

    // MARK: the pane

    func testATableThatFitsIsDrawnWholeWithNoFooter() {
        // Three rows of 32 points and two rules of 1: nothing under them.
        let fits = "| File | Lines |\n|---|---|\n| a.ts | 1,204 |\n| b.ts | 88 |"
        XCTAssertEqual(measure(MarkdownView(text: fits), width: 400).size.height, 98, accuracy: 0.5)
    }

    func testATableThatDoesNotFitHasNoSideScrollAndStandsOnItsRowsAndAFooter() {
        let wide = grid(columns: 20, cell: "abcdefghijklmnopqrst")
        let (size, bars, sideways) = measure(MarkdownView(text: wide), width: 400)
        XCTAssertEqual(bars, 0, "no sideways scroll view, so no bar")
        XCTAssertEqual(sideways, 0, "and no scroll view of another kind with a document wider than its view")
        let height = size.height
        XCTAssertGreaterThan(height, 98 + 12, "the rows and a footer under them")
        XCTAssertLessThan(height, 98 + 60, "the rows are not wrapped: every row is one line")
    }

    func testAPreviewShowsEveryRowOfATallTable() {
        let tall = grid(columns: 20, cell: "abcdefghijklmnopqrst", rows: 30)
        let few = grid(columns: 20, cell: "abcdefghijklmnopqrst", rows: 3)
        let gain = measure(MarkdownView(text: tall), width: 400).size.height - measure(MarkdownView(text: few), width: 400).size.height
        XCTAssertEqual(gain, 27 * 33, accuracy: 0.5, "27 more rows of 32 points and a rule each")
    }

    func testThePreviewKeepsTheRowRuleOfTheFittedTable() {
        // Cells of 29 points, taller than the 32 point row less its padding: a row is the cell and 6 points above and under, in both layouts.
        func height(_ text: String) -> CGFloat { measure(MarkdownView(text: text, size: 30), width: 400).size.height }
        let preview = height(grid(columns: 20, cell: "abcdefghijklmnopqrst"))
        let fitted = height(grid(columns: 1, cell: "abcdefghijklmnopqrst"))
        // The same three rows and what stands under them: the footer's line, the room above it and the room under it.
        let line = measure(Text(verbatim: "+19 columns \u{00B7} Open table").font(PardnerFont.ui(size: PardnerFont.toolSize, weight: .regular))).size.height
        XCTAssertEqual(preview - fitted, TableFit.footerAbove + line + TableFit.footerBelow, accuracy: 0.5)
    }

    // MARK: a click on the preview

    /// The view of `hosting` a click at `point` (in its own coordinates, from the top left) reaches.
    private func hit(_ hosting: NSView, x: CGFloat, y: CGFloat) -> NSView? {
        let point = NSPoint(x: x, y: hosting.isFlipped ? y : hosting.bounds.height - y)
        return hosting.hitTest(hosting.convert(point, to: hosting.superview))
    }

    /// Every view a click reaches over the 400 point card, cell and gap alike, on a 4 point grid.
    private func targets(_ text: String) -> [NSView] {
        let hosting = ScrollHost.host(MarkdownView(text: text).frame(width: 400).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading))
        defer { hosting.window?.orderOut(nil) }
        hosting.layoutSubtreeIfNeeded()
        let height = hosting.fittingSize.height
        return stride(from: CGFloat(2), to: 398, by: 4).flatMap { x in stride(from: CGFloat(2), to: height - 4, by: 4).compactMap { y in hit(hosting, x: x, y: y) } }
    }

    func testAClickOnAPreviewIsNeverTakenByAnAppKitTextView() {
        // A link in the first column, which a preview draws, and one in the last, which it hides.
        func row(_ cells: [String]) -> String { "| " + cells.joined(separator: " | ") + " |" }
        let cells = ["[docs](https://example.com/a)"] + Array(repeating: "abcdefghijklmnopqrst", count: 18) + ["[last](https://example.com/b)"]
        let wide = (0..<20).map { "h\($0)" }
        let text = [row(wide), row(Array(repeating: "---", count: 20)), row(cells)].joined(separator: "\n")
        let preview = targets(text)
        XCTAssertFalse(preview.isEmpty)
        XCTAssertFalse(preview.contains { $0 is NSTextView }, "the click reaches no text view, so none selects or follows a link before the button")
        // The same link in a table that fits is the text view's: the check above can fail.
        let fits = targets("| a | b |\n|---|---|\n| [docs](https://example.com/a) | x |")
        XCTAssertTrue(fits.contains { $0 is NSTextView })
    }

    // MARK: the window

    func testOpeningPassesTheWholeTable() throws {
        let text = "Intro\n\n" + grid(columns: 20, cell: "abcdefghijklmnopqrst", rows: 4)
        let content = TableContent(text: text, piece: 1)
        let table = try XCTUnwrap(content.table)
        XCTAssertEqual(table.columns, 20)
        XCTAssertEqual(table.rows.count, 4)
        XCTAssertNil(TableContent(text: text, piece: 0).table, "a paragraph is no table")
        XCTAssertNil(TableContent(text: text, piece: 7).table)
    }

    func testTheWindowIsTitledByTheFirstHeadersAndCopiesTheTableAsMarkdown() throws {
        let content = TableContent(text: "| File | Lines | Owner | Extra |\n|---|---|---|---|\n| a\\|b | 1 | x | y |", piece: 0)
        XCTAssertEqual(content.title, "File, Lines, Owner")
        XCTAssertEqual(content.markdown, "| File | Lines | Owner | Extra |\n|---|---|---|---|\n| a\\|b | 1 | x | y |")
        XCTAssertEqual(TableContent(text: "text", piece: 0).title, "Table")
    }

    func testTheCopyKeepsCodeSpansLinksAndEscapedPunctuation() throws {
        let source = "| File | Notes |\n|---|---|\n| a\\|b | see [docs](https://example.com/a) and `x` |\n| 1\\*2 | \\_u\\_ ``a`b`` and `p\\|q` |"
        let content = TableContent(text: source, piece: 0)
        XCTAssertEqual(content.markdown, source)
        // What the copy says reads back as the same table.
        let again = TableContent(text: content.markdown, piece: 0)
        XCTAssertEqual(again.table, content.table)
        XCTAssertNotNil(content.table)
    }

    func testTheWindowDrawsTheTableAtThePanesSize() {
        let text = grid(columns: 6, cell: "abcdefghijklmnopqrst")
        func width(_ size: CGFloat) -> CGFloat { measure(TableWindow(content: TableContent(text: text, piece: 0, size: size))).size.width }
        XCTAssertLessThan(width(13), width(14), "a system event's table (13) is narrower than a message's (14)")
        XCTAssertEqual(TableContent(text: text, piece: 0).size, 14)
    }

    func testTheWindowIsAsWideAsTheTableWithinTheScreenAndScrollsPastIt() {
        let wide = grid(columns: 20, cell: "abcdefghijklmnopqrst")
        let window = measure(TableWindow(content: TableContent(text: wide, piece: 0)))
        let screen = NSScreen.main?.visibleFrame.size ?? CGSize(width: 1440, height: 900)
        XCTAssertGreaterThan(window.size.width, 600, "wider than a pane")
        XCTAssertLessThanOrEqual(window.size.width, screen.width, "within the screen")
        // No cell wraps: the three rows are one line each.
        XCTAssertLessThan(window.size.height, 98 + 80)
        XCTAssertGreaterThan(window.bars, 0, "past the screen it scrolls with the app's bars (and this count sees a horizontal one)")
        XCTAssertGreaterThan(measure(MarkdownView(text: wide, only: 0)).size.width, 400, "the table is not fitted to the width it is offered")
    }

    func testTheWindowsBarsLieOverTheTableAndTakeNoRoomFromIt() throws {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = ScrollHost.host(TableWindow(content: TableContent(text: grid(columns: 20, cell: "abcdefghijklmnopqrst"), piece: 0)))
        defer { hosting.window?.orderOut(nil) }
        hosting.layoutSubtreeIfNeeded()
        let scroll = try XCTUnwrap(ScrollHost.scrollView(in: hosting))
        scroll.scrollerStyle = .legacy
        scroll.tile()
        scroll.layoutSubtreeIfNeeded()
        XCTAssertNotNil(BarHost.bar(.horizontal, in: hosting), "the app's own bar of each way the table scrolls")
        XCTAssertNotNil(BarHost.bar(.vertical, in: hosting))
        XCTAssertEqual(scroll.contentView.frame.size, scroll.frame.size, "the system's bars take no room, whatever the system setting says")
    }
}
