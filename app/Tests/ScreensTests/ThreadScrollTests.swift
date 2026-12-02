// The thread panel after a send, while the answer grows and when another thread opens: a lazy stack counts the rows it has not built with an estimated height, so rows added at the bottom of a
// long thread must not leave the view over a region with no row built.
import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class ThreadScrollTests: XCTestCase {
    /// A thread of ten questions with long answers, the last one still running; `tag` makes its names differ from another thread's.
    /// With `task`, an agent's line that stays open sits under the first question.
    private func longThread(_ s: inout ScrollFixture, tag: UInt8 = 0, task: Bool = false, copies: Int = 1) -> MessageRef {
        let root = s.put(2, s.alice, ["text": "start the work \(tag)"], to: s.bot)
        s.put(3, s.bot, [:], re: root)
        for i in 0..<10 {
            let prompt = s.put(2, s.alice, ["text": "question \(i): please explain more about the thing", "thread": root.hex], to: s.bot)
            s.put(3, s.bot, [:], re: prompt)
            if task, i == 0 {
                s.put(1, s.bot, ["thread": root.hex, "say": "task", "task": ["title": "Agent(look)", "status": "in_progress", "task": true, "agent": "look at the tests"] as [String: Any]], re: prompt)
            }
            s.put(5, s.bot, ["thread": root.hex, "markdown": (0..<copies).map { ScrollFixture.markdown(i + 100 * $0) }.joined()], re: prompt, name: Data(repeating: UInt8(0xA0 + i), count: 16))
        }
        let running = MessageRef(device: s.bot, name: Data(repeating: 0xEE &- tag, count: 16))
        s.put(4, s.bot, ["thread": root.hex, "markdown": ScrollFixture.markdown(99)], re: running)
        return root
    }

    private func panel(_ s: ScrollFixture, _ root: MessageRef) -> ThreadPanel {
        ThreadPanel(model: s.model, icons: [:], thread: s.model.channels[s.channel]!.threads[root.hex]!, close: {})
    }

    private func send(_ s: inout ScrollFixture, _ root: MessageRef, _ text: String, answer: UInt8) -> MessageRef {
        let prompt = s.put(2, s.alice, ["text": text, "thread": root.hex], to: s.bot)
        s.put(3, s.bot, [:], re: prompt)
        let running = MessageRef(device: s.bot, name: Data(repeating: answer, count: 16))
        s.put(4, s.bot, ["thread": root.hex, "markdown": "Starting on answer \(answer). "], re: running)
        return running
    }

    /// The frame, in the scroll view's document, of the text view of the newest row, found by a word of its text; nil while that row is not built.
    private func newestRow(_ hosting: NSView, holding word: String) -> (frame: CGRect, visible: CGRect, documentHeight: CGFloat)? {
        guard let scroll = ScrollHost.scrollView(in: hosting), let document = scroll.documentView else { return nil }
        func found(_ view: NSView) -> MessageTextView? {
            if let text = view as? MessageTextView, text.string.contains(word) { return text }
            return view.subviews.lazy.compactMap(found).first
        }
        guard let text = found(document) else { return nil }
        return (text.convert(text.bounds, to: document), scroll.documentVisibleRect, document.frame.height)
    }

    /// Asserts that the newest row (the text view holding `newest`) is in view at its bottom, and that rows are drawn. The owner sees the newest
    /// reply; the offset of the visible area to the end of the document is SwiftUI's and differs between macOS releases.
    private func assertAtEnd(_ hosting: NSView, _ step: String, newest: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let m = try XCTUnwrap(ScrollHost.measure(hosting), file: file, line: line)
        let note = "\(step): visible \(m.visible), document \(m.documentHeight), drawn \(m.drawn)"
        XCTAssertGreaterThan(m.drawn, 1000, "drawn rows, \(note)", file: file, line: line)
        let row = try XCTUnwrap(newestRow(hosting, holding: newest), "the newest row (\"\(newest)\") is built, \(note)", file: file, line: line)
        XCTAssertGreaterThanOrEqual(row.frame.maxY, row.visible.minY, "the newest row ends below the top of the view, row \(row.frame), \(note)", file: file, line: line)
        XCTAssertLessThanOrEqual(row.frame.maxY, row.visible.maxY, "the newest row ends in view, row \(row.frame), \(note)", file: file, line: line)
    }

    private func wheelUp(_ scroll: NSScrollView, turns: Int, by pixels: Int32 = 400) throws {
        for _ in 0..<turns {
            let wheel = try XCTUnwrap(CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: pixels, wheel2: 0, wheel3: 0))
            scroll.scrollWheel(with: try XCTUnwrap(NSEvent(cgEvent: wheel)))
            ScrollHost.spin(0.1)
        }
        ScrollHost.spin(0.5)
    }

    /// The visible area of the thread panel holds drawn rows at the end of the thread after a send, at 0.2 s and 1 s, after a second send and
    /// while the running answer grows.
    func testPanelShowsRowsAfterASend() throws {
        var s = ScrollFixture()
        let root = longThread(&s)
        let hosting = ScrollHost.host(panel(s, root))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        try assertAtEnd(hosting, "before the send", newest: "Section 99")

        var running = send(&s, root, "a new question after launch", answer: 0xEF)
        hosting.rootView = panel(s, root)
        ScrollHost.spin(0.2)
        try assertAtEnd(hosting, "0.2 s after the send", newest: "answer 239")
        ScrollHost.spin(0.8)
        try assertAtEnd(hosting, "1 s after the send", newest: "answer 239")

        running = send(&s, root, "and a second one", answer: 0xF0)
        hosting.rootView = panel(s, root)
        ScrollHost.spin(0.5)
        try assertAtEnd(hosting, "after the second send", newest: "answer 240")
        for part in 1...3 {
            s.put(4, s.bot, ["thread": root.hex, "markdown": String(repeating: "More words arrive in the answer, with a [link](https://example.com). ", count: 20 * part)], re: running)
            hosting.rootView = panel(s, root)
            ScrollHost.spin(0.5)
            try assertAtEnd(hosting, "after part \(part)", newest: "More words arrive")
        }
    }

    /// The person's devices as the composer needs them: this Mac, and the thread's bot active.
    private func devices(_ s: ScrollFixture) -> DevicesModel {
        func row(_ id: Data, _ kind: DeviceKind, _ position: Int) -> DeviceRow {
            DeviceRow(id: id, kind: kind, label: nil, shortForm: "", adder: .none, position: position, active: true, isThisMac: kind == .app, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        var state = DevicesState()
        state.rows = [row(s.alice, .app, 1), row(s.bot, .bot, 2)]
        return DevicesModel(state: state)
    }

    /// The owner sends from the composer, a message of Markdown that holds a list and a table: the pending row stands at the end, and when the relay
    /// delivers the message the row is swapped for the sent message's. The end of the thread holds at each step (the swap is where #179's fix failed on CI),
    /// and again when the bot's answer begins.
    func testTheEndHoldsWhenAComposerSendBecomesTheSentMessage() async throws {
        var s = ScrollFixture()
        let root = longThread(&s)
        let conversation = ConversationModel(reading: s.model)
        let sentName = Data(repeating: 0xD1, count: 16)
        let composer = ComposerModel(channel: s.channel, thread: root.hex, conversation: conversation, devices: devices(s)) { _, _ in .queued(name: sentName) }
        func panel(_ s: ScrollFixture) -> ThreadPanel {
            ThreadPanel(model: s.model, icons: [:], thread: s.model.channels[s.channel]!.threads[root.hex]!, close: {}, composer: composer, channel: s.channel)
        }
        let hosting = ScrollHost.host(panel(s))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        try assertAtEnd(hosting, "before the send", newest: "Section 99")

        let text = "A question with a list\n\n- first\n- second\n\n| Name | Size |\n|---|---|\n| a.txt | 12 |\n\nand a last paragraph that goes on for a while, long enough to wrap in the narrow panel of the thread."
        composer.edited(text)
        await composer.submit()?.value
        XCTAssertEqual(composer.rows().count, 1, "the message stands on its way")
        hosting.rootView = panel(s)
        for (label, wait) in [("0.2 s", 0.2), ("1 s", 0.8)] {
            ScrollHost.spin(wait)
            try assertAtEnd(hosting, "the pending row, \(label)", newest: "and a last paragraph")
        }

        let prompt = s.put(2, s.alice, ["text": text, "thread": root.hex], to: s.bot, name: sentName)
        conversation.apply(.delivered(try XCTUnwrap(s.lastView)))
        XCTAssertTrue(composer.rows().isEmpty, "the reading holds the message: the pending row is gone")
        hosting.rootView = panel(s)
        for (label, wait) in [("0.2 s", 0.2), ("1 s", 0.8)] {
            ScrollHost.spin(wait)
            try assertAtEnd(hosting, "the sent message, \(label)", newest: "and a last paragraph")
        }

        s.put(3, s.bot, [:], re: prompt)
        s.put(4, s.bot, ["thread": root.hex, "markdown": "Starting on it. "], re: MessageRef(device: s.bot, name: Data(repeating: 0xD2, count: 16)))
        hosting.rootView = panel(s)
        ScrollHost.spin(0.5)
        try assertAtEnd(hosting, "the bot's answer begins", newest: "Starting on it.")
    }

    /// An owner who scrolled up to read is not taken to the bottom by a send.
    func testPanelStaysWhereTheOwnerReadsAfterASend() throws {
        var s = ScrollFixture()
        let root = longThread(&s)
        let hosting = ScrollHost.host(panel(s, root))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        let scroll = try XCTUnwrap(ScrollHost.scrollView(in: hosting))
        try wheelUp(scroll, turns: 10)
        let reading = scroll.documentVisibleRect.origin.y
        let before = try XCTUnwrap(ScrollHost.measure(hosting))
        XCTAssertLessThan(reading, before.documentHeight - before.visible.height - 1000, "the wheel moved the view up: \(before.visible), document \(before.documentHeight)")

        _ = send(&s, root, "a new question after launch", answer: 0xEF)
        hosting.rootView = panel(s, root)
        ScrollHost.spin(1.0)
        let after = try XCTUnwrap(ScrollHost.measure(hosting))
        let note = "visible \(after.visible), document \(after.documentHeight), drawn \(after.drawn), before the send y \(reading)"
        XCTAssertEqual(after.visible.origin.y, reading, accuracy: 20, "the view stays where the owner reads: \(note)")
        XCTAssertGreaterThan(after.drawn, 1000, note)
    }

    /// The panel with the thread's own composer, as the window builds it.
    private func composed(_ s: ScrollFixture, _ root: MessageRef, _ composer: ComposerModel) -> ThreadPanel {
        ThreadPanel(model: s.model, icons: [:], thread: s.model.channels[s.channel]!.threads[root.hex]!, close: {}, composer: composer, channel: s.channel)
    }

    private func composer(_ s: ScrollFixture, _ root: MessageRef) -> ComposerModel {
        ComposerModel(channel: s.channel, thread: root.hex, conversation: ConversationModel(reading: s.model), devices: devices(s)) { _, _ in .queued(name: Data(repeating: 0xD1, count: 16)) }
    }

    /// A final answer to the thread's opening prompt, posted as an answer of its own beside the one `longThread` leaves running: the thread then
    /// reads as idle, and a prompt after it starts the work.
    private func settle(_ s: inout ScrollFixture, _ root: MessageRef) {
        s.put(5, s.bot, ["thread": root.hex, "markdown": "Done."], re: root, name: Data(repeating: 0xDD, count: 16))
    }

    /// The owner reads up the thread by hand and comes back to its end: the scroll position is then the owner's, not the initial one.
    private func readUpAndBack(_ hosting: NSView) throws {
        let scroll = try XCTUnwrap(ScrollHost.scrollView(in: hosting))
        try wheelUp(scroll, turns: 10)
        try wheelUp(scroll, turns: 20, by: -400)
        ScrollHost.spin(1.0)
    }

    /// The `Working…` row takes room from the scroll view when a send starts the work: the new prompt is in view above it with no scroll by hand,
    /// whether or not the owner scrolled by hand before (the position is then the owner's), and the answer that ends the work, which takes the row
    /// away, leaves the newest reply in view (#172).
    private func checkThePromptAfterASendIsInViewAboveTheWorkingRow(scrolledByHand: Bool) throws {
        var s = ScrollFixture()
        let root = longThread(&s)
        settle(&s, root)
        let model = composer(s, root)
        let hosting = ScrollHost.host(composed(s, root, model))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        XCTAssertEqual(s.model.channels[s.channel]!.threads[root.hex]!.state, .idle)
        if scrolledByHand { try readUpAndBack(hosting) }
        try assertAtEnd(hosting, "before the send", newest: "Done.")

        let prompt = s.put(2, s.alice, ["text": "a new question after launch", "thread": root.hex], to: s.bot)
        hosting.rootView = composed(s, root, model)
        ScrollHost.spin(0.5)
        try assertAtEnd(hosting, "the prompt delivered", newest: "a new question after launch")
        let tall = try XCTUnwrap(ScrollHost.scrollView(in: hosting)).frame.height
        s.put(3, s.bot, [:], re: prompt)
        XCTAssertEqual(s.model.channels[s.channel]!.threads[root.hex]!.state, .running)
        hosting.rootView = composed(s, root, model)
        ScrollHost.spin(0.2)
        XCTAssertLessThan(try XCTUnwrap(ScrollHost.scrollView(in: hosting)).frame.height, tall, "the Working row took room from the scroll view")
        try assertAtEnd(hosting, "0.2 s after the work starts, the Working row shown", newest: "a new question after launch")
        ScrollHost.spin(0.8)
        try assertAtEnd(hosting, "1 s after the work starts", newest: "a new question after launch")

        s.put(5, s.bot, ["thread": root.hex, "markdown": "Done again."], re: prompt, name: Data(repeating: 0xDE, count: 16))
        hosting.rootView = composed(s, root, model)
        ScrollHost.spin(0.5)
        XCTAssertEqual(try XCTUnwrap(ScrollHost.scrollView(in: hosting)).frame.height, tall, "the Working row is gone")
        try assertAtEnd(hosting, "the answer landed, the Working row gone", newest: "Done again.")
    }

    func testThePromptAfterASendIsInViewAboveTheWorkingRow() throws {
        try checkThePromptAfterASendIsInViewAboveTheWorkingRow(scrolledByHand: false)
    }

    func testThePromptAfterASendIsInViewAboveTheWorkingRowAfterTheOwnerScrolledByHand() throws {
        try checkThePromptAfterASendIsInViewAboveTheWorkingRow(scrolledByHand: true)
    }

    /// A prompt of several lines grows the composer, which takes room from the scroll view as the Working row does: a view at the end stays at it.
    func testAViewAtTheEndStaysThereWhileTheComposerGrows() throws {
        var s = ScrollFixture()
        let root = longThread(&s)
        settle(&s, root)
        let model = composer(s, root)
        let hosting = ScrollHost.host(composed(s, root, model))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        try readUpAndBack(hosting)
        let tall = try XCTUnwrap(ScrollHost.scrollView(in: hosting)).frame.height
        model.edited((1...8).map { "line \($0)" }.joined(separator: "\n"))
        hosting.rootView = composed(s, root, model)
        ScrollHost.spin(0.5)
        XCTAssertLessThan(try XCTUnwrap(ScrollHost.scrollView(in: hosting)).frame.height, tall, "the composer took room from the scroll view")
        try assertAtEnd(hosting, "the composer grown to eight lines", newest: "Done.")
    }

    /// The formatting bar opens above the composer by a click on `Aa` and takes room from the scroll view at once (#172, found by hand in a thread of two
    /// answers of 1,500 words): the view at the end of a long thread, whose answers are rows of thousands of points, stays at it with its rows drawn, and
    /// again when the bar closes. A jump to the end row from there leaves the view over rows never built, the whole panel blank; four copies of the
    /// fixture's answer make each row about 4,000 points, read up and back so that the stack has built the rows it estimates.
    func testAViewAtTheEndOfALongThreadStaysThereWhenTheFormattingBarOpens() throws {
        var s = ScrollFixture()
        let root = longThread(&s, copies: 4)
        settle(&s, root)
        let model = composer(s, root)
        let hosting = ScrollHost.host(composed(s, root, model))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        try readUpAndBack(hosting)
        try assertAtEnd(hosting, "before the bar", newest: "Done.")
        let tall = try XCTUnwrap(ScrollHost.scrollView(in: hosting)).frame.height

        model.formatting = true
        hosting.rootView = composed(s, root, model)
        ScrollHost.spin(0.2)
        XCTAssertLessThan(try XCTUnwrap(ScrollHost.scrollView(in: hosting)).frame.height, tall, "the bar took room from the scroll view")
        try assertAtEnd(hosting, "0.2 s after the bar opens", newest: "Done.")
        ScrollHost.spin(0.8)
        try assertAtEnd(hosting, "1 s after the bar opens", newest: "Done.")

        model.formatting = false
        hosting.rootView = composed(s, root, model)
        ScrollHost.spin(0.5)
        XCTAssertEqual(try XCTUnwrap(ScrollHost.scrollView(in: hosting)).frame.height, tall, "the bar is gone")
        try assertAtEnd(hosting, "the bar closed", newest: "Done.")
    }

    /// The hand test of 2026-12-02: a view at the end of a long thread, the owner sends a prompt (the `Working…` row shows), and the answer then
    /// arrives in parts that grow it by several screens, and lands. The view follows the answer to its end at each part: it is not left above, with the
    /// scroller still movable down (#172). The `Working…` row's shrink moves the view by an offset, which must not stop it following growth below.
    func testTheViewFollowsAnAnswerThatGrowsAfterASend() throws {
        var s = ScrollFixture()
        let root = longThread(&s)
        settle(&s, root)
        let model = composer(s, root)
        let hosting = ScrollHost.host(composed(s, root, model))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        try readUpAndBack(hosting)
        try assertAtEnd(hosting, "before the send", newest: "Done.")
        let tall = try XCTUnwrap(ScrollHost.scrollView(in: hosting)).frame.height

        let prompt = s.put(2, s.alice, ["text": "a new question after launch", "thread": root.hex], to: s.bot)
        s.put(3, s.bot, [:], re: prompt)
        XCTAssertEqual(s.model.channels[s.channel]!.threads[root.hex]!.state, .running)
        hosting.rootView = composed(s, root, model)
        ScrollHost.spin(0.5)
        XCTAssertLessThan(try XCTUnwrap(ScrollHost.scrollView(in: hosting)).frame.height, tall, "the Working row took room from the scroll view")
        try assertAtEnd(hosting, "the prompt sent, the Working row shown", newest: "a new question after launch")
        let before = try XCTUnwrap(ScrollHost.measure(hosting)).documentHeight

        let running = MessageRef(device: s.bot, name: Data(repeating: 0xEF, count: 16))
        for part in 1...6 {
            // A part is appended to the answer's text: six parts of about 300 points each, a row of some 2,000 points in all.
            let text = "Part \(part): " + String(repeating: "More words arrive in the answer, with a [link](https://example.com). ", count: 30) + "\n\n"
            s.put(4, s.bot, ["thread": root.hex, "markdown": text], re: running)
            hosting.rootView = composed(s, root, model)
            ScrollHost.spin(0.3)
            try assertAtEnd(hosting, "part \(part) of the answer", newest: "Part \(part):")
        }
        let grown = try XCTUnwrap(ScrollHost.measure(hosting))
        XCTAssertGreaterThan(grown.documentHeight, before + 2 * grown.visible.height, "the answer grew the thread by more than two screens: \(before) to \(grown.documentHeight)")

        s.put(5, s.bot, ["thread": root.hex, "markdown": "The answer ends here."], re: prompt, name: Data(repeating: 0xDE, count: 16))
        hosting.rootView = composed(s, root, model)
        ScrollHost.spin(0.5)
        XCTAssertEqual(try XCTUnwrap(ScrollHost.scrollView(in: hosting)).frame.height, tall, "the Working row is gone")
        try assertAtEnd(hosting, "the answer landed", newest: "The answer ends here.")
    }

    /// An owner who scrolled up to read stays where they read when a send starts the work and the `Working…` row shows, and when it goes.
    func testPanelStaysWhereTheOwnerReadsWhenTheWorkingRowShows() throws {
        var s = ScrollFixture()
        let root = longThread(&s)
        settle(&s, root)
        let model = composer(s, root)
        let hosting = ScrollHost.host(composed(s, root, model))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        try wheelUp(try XCTUnwrap(ScrollHost.scrollView(in: hosting)), turns: 10)
        let reading = try XCTUnwrap(ScrollHost.measure(hosting)).visible.origin.y

        let tall = try XCTUnwrap(ScrollHost.scrollView(in: hosting)).frame.height
        let prompt = s.put(2, s.alice, ["text": "a new question after launch", "thread": root.hex], to: s.bot)
        s.put(3, s.bot, [:], re: prompt)
        XCTAssertEqual(s.model.channels[s.channel]!.threads[root.hex]!.state, .running)
        hosting.rootView = composed(s, root, model)
        ScrollHost.spin(1.0)
        XCTAssertLessThan(try XCTUnwrap(ScrollHost.scrollView(in: hosting)).frame.height, tall, "the Working row took room from the scroll view")
        let working = try XCTUnwrap(ScrollHost.measure(hosting))
        XCTAssertEqual(working.visible.origin.y, reading, accuracy: 20, "the view stays where the owner reads, the Working row shown: \(working.visible), document \(working.documentHeight)")

        // The answer that ends the work is posted in reply to the prompt, as the bot does; an answer to the running answer's ref leaves the row.
        s.put(5, s.bot, ["thread": root.hex, "markdown": "Done again."], re: prompt, name: Data(repeating: 0xEF, count: 16))
        hosting.rootView = composed(s, root, model)
        ScrollHost.spin(1.0)
        XCTAssertEqual(try XCTUnwrap(ScrollHost.scrollView(in: hosting)).frame.height, tall, "the Working row is gone")
        let done = try XCTUnwrap(ScrollHost.measure(hosting))
        XCTAssertEqual(done.visible.origin.y, reading, accuracy: 20, "the view stays where the owner reads, the Working row gone: \(done.visible), document \(done.documentHeight)")
    }

    /// An owner who scrolled up to read, in a thread with its composer, stays in place when a reply arrives.
    func testPanelWithItsComposerStaysWhereTheOwnerReadsAfterAReply() throws {
        var s = ScrollFixture()
        let root = longThread(&s)
        let model = composer(s, root)
        let hosting = ScrollHost.host(composed(s, root, model))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        try assertAtEnd(hosting, "the opening", newest: "Section 99")
        let scroll = try XCTUnwrap(ScrollHost.scrollView(in: hosting))
        try wheelUp(scroll, turns: 10)
        let reading = scroll.documentVisibleRect.origin.y
        let before = try XCTUnwrap(ScrollHost.measure(hosting))
        XCTAssertLessThan(reading, before.documentHeight - before.visible.height - 1000, "the wheel moved the view up: \(before.visible), document \(before.documentHeight)")

        let running = MessageRef(device: s.bot, name: Data(repeating: 0xEE, count: 16))
        for part in 1...3 {
            s.put(4, s.bot, ["thread": root.hex, "markdown": String(repeating: "More words arrive in the answer. ", count: 30 * part)], re: running)
            hosting.rootView = composed(s, root, model)
            ScrollHost.spin(0.5)
            let after = try XCTUnwrap(ScrollHost.measure(hosting))
            XCTAssertEqual(after.visible.origin.y, reading, accuracy: 20, "the view stays where the owner reads, part \(part): visible \(after.visible), document \(after.documentHeight)")
        }
    }

    /// An owner at the end of a thread with its composer below the scroll view follows a reply and then a request card: the view stays at the end.
    func testPanelFollowsAReplyAndARequestCard() throws {
        var s = ScrollFixture()
        let root = longThread(&s)
        let model = composer(s, root)
        let hosting = ScrollHost.host(composed(s, root, model))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        try assertAtEnd(hosting, "the opening", newest: "Section 99")

        let running = MessageRef(device: s.bot, name: Data(repeating: 0xEE, count: 16))
        s.put(4, s.bot, ["thread": root.hex, "markdown": String(repeating: "More words arrive in the answer. ", count: 60)], re: running)
        hosting.rootView = composed(s, root, model)
        ScrollHost.spin(0.7)
        try assertAtEnd(hosting, "after the reply", newest: "More words arrive")
        let documentBefore = try XCTUnwrap(ScrollHost.measure(hosting)).documentHeight

        let permission: [String: Any] = ["type": "permission", "toolName": "Edit", "input": ["file_path": "a.md"], "title": NSNull(), "description": NSNull(), "plan": NSNull()]
        s.put(9, s.bot, ["thread": root.hex, "request": permission, "title": "Allow Edit?"], re: root)
        hosting.rootView = composed(s, root, model)
        ScrollHost.spin(0.7)
        XCTAssertGreaterThan(try XCTUnwrap(ScrollHost.measure(hosting)).documentHeight, documentBefore + 50, "the card is a row")
        // The card is not a text view: the newest text stands above it, and the view reaches past that text over more than half of what lies below it.
        try assertAtEnd(hosting, "after the request card", newest: "More words arrive")
        let reply = try XCTUnwrap(newestRow(hosting, holding: "More words arrive"))
        XCTAssertGreaterThanOrEqual(reply.visible.maxY, reply.frame.maxY + (reply.documentHeight - reply.frame.maxY) / 2, "the card is in view: reply \(reply.frame), visible \(reply.visible), document \(reply.documentHeight)")
    }

    /// A thread opened after the owner scrolled up in another shows its end.
    func testAnotherThreadOpensAtItsEnd() throws {
        var s = ScrollFixture()
        let a = longThread(&s)
        let b = longThread(&s, tag: 1)
        let hosting = ScrollHost.host(panel(s, a))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        try wheelUp(try XCTUnwrap(ScrollHost.scrollView(in: hosting)), turns: 10)
        let up = try XCTUnwrap(ScrollHost.measure(hosting))
        XCTAssertLessThan(up.visible.origin.y, up.documentHeight - up.visible.height - 1000, "the wheel moved the view up: \(up.visible), document \(up.documentHeight)")

        hosting.rootView = panel(s, b)
        ScrollHost.spin(1.0)
        try assertAtEnd(hosting, "the other thread", newest: "Section 99")
    }

    /// The id a click on a task of the list gives the scroll position (C2 3.3) is the id of that line's row, early in a long thread. The click
    /// itself is not driven (a popover of an offscreen window takes no event here); the position's reaction to a later jump to an id was
    /// measured once with a delayed assignment to the earlier id binding (the view went from the end to the top of a 10,750-point thread).
    func testTheIdOfATasksLineNamesItsRowInTheLazyStack() throws {
        var s = ScrollFixture()
        let root = longThread(&s, task: true)
        let thread = s.model.channels[s.channel]!.threads[root.hex]!
        let open = try XCTUnwrap(thread.openLines.first)
        XCTAssertEqual(open.fields.title, "Agent(look)")
        let rows = ThreadRows.build(thread, isSystem: { _ in false }, isOpen: { _ in true })
        let index = try XCTUnwrap(rows.firstIndex { $0.id == ThreadRows.id(of: open) })
        guard case .line(let drawn) = rows[index].content else { return XCTFail("the row is the line's") }
        XCTAssertEqual(drawn.ref, open.ref)
        XCTAssertLessThan(index, 5, "early in the thread: the first question's line")
        XCTAssertEqual(Set(rows.map(\.id)).count, rows.count, "one row each")
    }
}
