// The app's scroll bar on the real panes, in a real window with real mouse events on the bar (design check 4, #397): the thread and the channel are long lazy stacks
// whose height is an estimate until their rows are built, so what is asserted is what the owner sees (the content is about where the knob says, rows are drawn there,
// the end shows) with a tolerance of a fifth of the travel, never an offset to a point. A long channel hosted a second time in one process is drawn blank
// (`ChannelRevealTests`), so the channel's class holds one test.
import AppKit
import Conversation
import Foundation
import ProtocolHost
@testable import Screens
import SwiftUI
import XCTest

/// What the two panes' bar tests share: the knob dragged along its track, and where the content stands.
@MainActor
enum PaneBar {
    /// The share of the content's travel the view has gone: 0 at the top, 1 at its end.
    static func share(_ hosting: NSView) throws -> CGFloat {
        let scroll = try XCTUnwrap(ScrollHost.scrollView(in: hosting))
        let travel = (scroll.documentView?.frame.height ?? 0) - scroll.documentVisibleRect.height
        return travel > 0 ? scroll.documentVisibleRect.origin.y / travel : 0
    }

    static func offset(_ hosting: NSView) throws -> CGFloat { try XCTUnwrap(ScrollHost.scrollView(in: hosting)).documentVisibleRect.origin.y }

    /// Takes the knob where it stands to `along` the bar (a point past its length is past the track's end), in steps of 30 points, with the pointer held on it.
    static func dragKnob(_ bar: ScrollBarView, to along: CGFloat, in window: NSWindow) {
        bar.scrolled()
        let from = BarHost.knobMiddle(of: bar)
        let steps = max(1, Int(abs(along - from) / 30))
        let points = (1...steps).map { BarHost.place(in: bar, along: from + (along - from) * CGFloat($0) / CGFloat(steps)) }
        BarHost.drag(from: BarHost.place(in: bar, along: from), through: points, in: window)
    }

    /// Rows are drawn in the view's area, as `ScrollHost.measure` counts them.
    static func assertDrawn(_ hosting: NSView, _ step: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let m = try XCTUnwrap(ScrollHost.measure(hosting), file: file, line: line)
        XCTAssertGreaterThan(m.drawn, 1000, "drawn rows, \(step): visible \(m.visible), document \(m.documentHeight), drawn \(m.drawn)", file: file, line: line)
    }

    /// The text view holding `word` is built and ends in the view's visible area, found by its text.
    static func assertRowEndsInView(_ hosting: NSView, holding word: String, _ step: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let scroll = try XCTUnwrap(ScrollHost.scrollView(in: hosting), file: file, line: line), document = try XCTUnwrap(scroll.documentView, file: file, line: line)
        func found(_ view: NSView) -> MessageTextView? {
            if let text = view as? MessageTextView, text.string.contains(word) { return text }
            return view.subviews.lazy.compactMap(found).first
        }
        let text = try XCTUnwrap(found(document), "the row (\"\(word)\") is built, \(step): visible \(scroll.documentVisibleRect), document \(document.frame.height)", file: file, line: line)
        let row = text.convert(text.bounds, to: document), visible = scroll.documentVisibleRect
        XCTAssertGreaterThanOrEqual(row.maxY, visible.minY, "the row ends below the top of the view, \(step): row \(row), visible \(visible)", file: file, line: line)
        XCTAssertLessThanOrEqual(row.maxY, visible.maxY, "the row ends in view, \(step): row \(row), visible \(visible)", file: file, line: line)
    }

    /// Waits for the content to stop moving.
    static func rest(_ hosting: NSView, _ what: String) {
        BarHost.rest(what, of: { (try? offset(hosting)) ?? 0 })
    }
}

@MainActor
final class ThreadBarTests: ThreadScrollCase {
    /// The thread at its end, hosted with the bar shown.
    private func hosted(_ s: ScrollFixture, _ root: MessageRef) throws -> (hosting: NSHostingView<ThreadPanel>, window: NSWindow, bar: ScrollBarView) {
        let hosting = ScrollHost.host(panel(s, root))
        addTeardownBlock { hosting.window?.contentView = nil; hosting.window?.close() }
        BarHost.wait("the thread's end row to be built", until: { self.newestRow(hosting, holding: "Section 99") != nil })
        PaneBar.rest(hosting, "the thread at its end")
        try assertAtEnd(hosting, "before the drag", newest: "Section 99")
        return (hosting, try XCTUnwrap(hosting.window), try XCTUnwrap(BarHost.showBar(.vertical, in: hosting)))
    }

    /// A drag of the knob to the middle of the track puts the content about in the middle of its travel with rows drawn there; a drag back to the end of the track shows the
    /// thread's end; a message sent after that is followed.
    func testAKnobDragToTheMiddleAndBackToTheEndShowsRowsThereAndAMessageIsFollowed() throws {
        var s = ScrollFixture()
        let root = longThread(&s)
        let (hosting, window, bar) = try hosted(s, root)

        PaneBar.dragKnob(bar, to: bar.bounds.height / 2, in: window)
        PaneBar.rest(hosting, "the content after the drag to the middle")
        let middle = try PaneBar.share(hosting), m = try XCTUnwrap(ScrollHost.measure(hosting))
        XCTAssertEqual(middle, 0.5, accuracy: 0.2, "the content is about in the middle of its travel: visible \(m.visible), document \(m.documentHeight)")
        try PaneBar.assertDrawn(hosting, "in the middle")

        PaneBar.dragKnob(bar, to: bar.bounds.height + 30, in: window)
        PaneBar.rest(hosting, "the content after the drag back to the end")
        try assertAtEnd(hosting, "after the drag back to the end of the track", newest: "Section 99")

        _ = send(&s, root, "a new question after the drag", answer: 0xEF)
        hosting.rootView = panel(s, root)
        BarHost.wait("the answer's row to be built", until: { self.newestRow(hosting, holding: "answer 239") != nil })
        PaneBar.rest(hosting, "the thread after the message")
        try assertAtEnd(hosting, "after a message sent at the end", newest: "answer 239")
        ScrollHost.spin(0.8)
        try assertAtEnd(hosting, "1 s after the message", newest: "answer 239")
    }
}

/// The channel, one test in a class of its own: a knob drag moves the content and rows are drawn; a click in the track moves a page; the end of the track shows the end.
@MainActor
final class ChannelBarTests: XCTestCase {
    private struct Host: View {
        let model: ReadingModel
        let channel: Data
        @State private var thread: String?
        var body: some View { ChannelView(model: model, icons: [:], channel: model.channels[channel]!, thread: $thread) }
    }

    func testAKnobDragAndATrackClickMoveTheChannelAndTheEndOfTheTrackShowsItsEnd() throws {
        var s = ScrollFixture()
        for i in 0..<80 {
            let prompt = s.put(2, s.alice, ["text": i % 4 == 0 ? ScrollFixture.markdown(i) : "question \(i): please explain more about the thing"], to: s.bot)
            s.put(3, s.bot, [:], re: prompt)
            s.put(5, s.bot, ["markdown": ScrollFixture.markdown(i)], re: prompt, name: Data(repeating: UInt8(i), count: 16))
        }
        let hosting = ScrollHost.host(Host(model: s.model, channel: s.channel))
        addTeardownBlock { hosting.window?.contentView = nil; hosting.window?.close() }
        let window = try XCTUnwrap(hosting.window)
        BarHost.wait("the channel at its end", until: { (ScrollHost.scrollView(in: hosting)?.documentView?.frame.height ?? 0) > 5000 })
        PaneBar.rest(hosting, "the channel at its end")
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: hosting))
        let end = try PaneBar.offset(hosting)
        try PaneBar.assertDrawn(hosting, "at the end, before the drag")

        PaneBar.dragKnob(bar, to: bar.bounds.height / 2, in: window)
        PaneBar.rest(hosting, "the content after the drag to the middle")
        let dragged = try PaneBar.offset(hosting), m = try XCTUnwrap(ScrollHost.measure(hosting))
        XCTAssertLessThan(dragged, end - 500, "the knob drag moved the content up: visible \(m.visible), document \(m.documentHeight), end was \(end)")
        XCTAssertEqual(try PaneBar.share(hosting), 0.5, accuracy: 0.2, "about the middle of the travel: visible \(m.visible), document \(m.documentHeight)")
        try PaneBar.assertDrawn(hosting, "after the drag")

        let page = bar.geometry.container
        bar.scrolled()
        bar.mouseEntered(with: BarHost.mouse(.mouseMoved, at: BarHost.place(in: bar, along: 10), in: window))
        BarHost.click(at: BarHost.place(in: bar, along: bar.bounds.height - 20), in: window)
        BarHost.wait("a page down", until: { ((try? PaneBar.offset(hosting)) ?? 0) > dragged + page * 0.5 })
        PaneBar.rest(hosting, "the content after the click")
        let clicked = try PaneBar.offset(hosting)
        XCTAssertEqual(clicked - dragged, page, accuracy: page * 0.2, "a click in the track below the knob moves one page: from \(dragged) to \(clicked), page \(page)")
        try PaneBar.assertDrawn(hosting, "after the click")

        PaneBar.dragKnob(bar, to: bar.bounds.height + 30, in: window)
        PaneBar.rest(hosting, "the content after the drag to the end")
        let finish = try XCTUnwrap(ScrollHost.measure(hosting))
        XCTAssertGreaterThan(finish.visible.maxY, finish.documentHeight - 120, "the end of the channel shows: visible \(finish.visible), document \(finish.documentHeight)")
        XCTAssertGreaterThan(try PaneBar.share(hosting), 0.95)
        try PaneBar.assertDrawn(hosting, "at the end after the drags")
        try PaneBar.assertRowEndsInView(hosting, holding: "question 79", "at the end of the channel")
    }
}
