// The thread panel after a send, while the answer grows and when another thread opens: a lazy stack counts the rows it has not built with an estimated height, so rows added at the bottom of a
// long thread must not leave the view over a region with no row built.
import Conversation
import DesignSystem
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

/// What the thread tests share: the panel as the window builds it, a long thread and what is measured of it.
@MainActor
class ThreadScrollCase: XCTestCase {
    /// Whether the panel is built as the main window builds it, with the selector in its header (`ThreadScrollMainWindowTests`), or as the file viewer does, with the title row.
    var mainWindow: Bool { false }

    /// The thread's panel, with its composer when given, in the branch under test.
    func build(_ s: ScrollFixture, _ root: MessageRef, composer: ComposerModel? = nil) -> ThreadPanel {
        let selector: (options: [SidePanel.Pick], selection: Binding<SidePanel.Pick>)? = mainWindow ? ([.thread, .files, .github], .constant(.thread)) : nil
        return ThreadPanel(model: s.model, icons: [:], thread: s.model.channels[s.channel]!.threads[root.hex]!, close: {}, composer: composer, channel: composer == nil ? nil : s.channel, selector: selector)
    }

    /// A thread of ten questions with long answers, the last one still running; `tag` makes its names differ from another thread's.
    /// With `task`, an agent's line that stays open sits under the first question.
    func longThread(_ s: inout ScrollFixture, tag: UInt8 = 0, task: Bool = false) -> MessageRef {
        let root = s.put(2, s.alice, ["text": "start the work \(tag)"], to: s.bot)
        s.put(3, s.bot, [:], re: root)
        for i in 0..<10 {
            let prompt = s.put(2, s.alice, ["text": "question \(i): please explain more about the thing", "thread": root.hex], to: s.bot)
            s.put(3, s.bot, [:], re: prompt)
            if task, i == 0 {
                s.put(1, s.bot, ["thread": root.hex, "say": "task", "task": ["title": "Agent(look)", "status": "in_progress", "task": true, "agent": "look at the tests"] as [String: Any]], re: prompt)
            }
            s.put(5, s.bot, ["thread": root.hex, "markdown": ScrollFixture.markdown(i)], re: prompt, name: Data(repeating: UInt8(0xA0 + i), count: 16))
        }
        let running = MessageRef(device: s.bot, name: Data(repeating: 0xEE &- tag, count: 16))
        s.put(4, s.bot, ["thread": root.hex, "markdown": ScrollFixture.markdown(99)], re: running)
        return root
    }

    func panel(_ s: ScrollFixture, _ root: MessageRef) -> ThreadPanel { build(s, root) }

    func send(_ s: inout ScrollFixture, _ root: MessageRef, _ text: String, answer: UInt8) -> MessageRef {
        let prompt = s.put(2, s.alice, ["text": text, "thread": root.hex], to: s.bot)
        s.put(3, s.bot, [:], re: prompt)
        let running = MessageRef(device: s.bot, name: Data(repeating: answer, count: 16))
        s.put(4, s.bot, ["thread": root.hex, "markdown": "Starting on answer \(answer). "], re: running)
        return running
    }

    /// The frame, in the scroll view's document, of the text view of the newest row, found by a word of its text; nil while that row is not built.
    func newestRow(_ hosting: NSView, holding word: String) -> (frame: CGRect, visible: CGRect, documentHeight: CGFloat)? {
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
    func assertAtEnd(_ hosting: NSView, _ step: String, newest: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let m = try XCTUnwrap(ScrollHost.measure(hosting), file: file, line: line)
        let note = "\(step): visible \(m.visible), document \(m.documentHeight), drawn \(m.drawn)"
        XCTAssertGreaterThan(m.drawn, 1000, "drawn rows, \(note)", file: file, line: line)
        let row = try XCTUnwrap(newestRow(hosting, holding: newest), "the newest row (\"\(newest)\") is built, \(note)", file: file, line: line)
        XCTAssertGreaterThanOrEqual(row.frame.maxY, row.visible.minY, "the newest row ends below the top of the view, row \(row.frame), \(note)", file: file, line: line)
        XCTAssertLessThanOrEqual(row.frame.maxY, row.visible.maxY, "the newest row ends in view, row \(row.frame), \(note)", file: file, line: line)
    }

    func wheelUp(_ scroll: NSScrollView, turns: Int) throws {
        for _ in 0..<turns {
            let wheel = try XCTUnwrap(CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: 400, wheel2: 0, wheel3: 0))
            scroll.scrollWheel(with: try XCTUnwrap(NSEvent(cgEvent: wheel)))
            ScrollHost.spin(0.1)
        }
        ScrollHost.spin(0.5)
    }
}

@MainActor
class ThreadScrollTests: ThreadScrollCase {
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

    /// The owner sends from the composer, a message of Markdown that holds a list and a table: the pending row stands at the end, and when the relay
    /// delivers the message the row is swapped for the sent message's. The end of the thread holds at each step (the swap is where #179's fix failed on CI),
    /// and again when the bot's answer begins.
    func testTheEndHoldsWhenAComposerSendBecomesTheSentMessage() async throws {
        var s = ScrollFixture()
        let root = longThread(&s)
        let conversation = ConversationModel(reading: s.model)
        let sentName = Data(repeating: 0xD1, count: 16)
        let composer = ComposerModel(channel: s.channel, thread: root.hex, conversation: conversation, devices: s.devices()) { _, _ in .queued(name: sentName) }
        func panel(_ s: ScrollFixture) -> ThreadPanel { build(s, root, composer: composer) }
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
        conversation.apply(.delivered([try XCTUnwrap(s.lastView)]))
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
    private func composed(_ s: ScrollFixture, _ root: MessageRef, _ composer: ComposerModel) -> ThreadPanel { build(s, root, composer: composer) }

    private func composer(_ s: ScrollFixture, _ root: MessageRef) -> ComposerModel {
        ComposerModel(channel: s.channel, thread: root.hex, conversation: ConversationModel(reading: s.model), devices: s.devices()) { _, _ in .queued(name: Data(repeating: 0xD1, count: 16)) }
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

    /// The frame of the composer's field in the hosting view's own coordinates, from the top.
    private func composerField(_ hosting: NSView) -> CGRect? {
        func found(_ view: NSView) -> ComposerTextView? { view as? ComposerTextView ?? view.subviews.lazy.compactMap(found).first }
        guard let field = found(hosting) else { return nil }
        var frame = field.convert(field.bounds, to: hosting)
        if !hosting.isFlipped { frame.origin.y = hosting.bounds.height - frame.maxY }
        return frame
    }

    /// The composer stays pinned at the panel's bottom, under the thread's scroll view, whole in view: when the thread opens, while it grows and after the owner scrolled up.
    func testTheComposerStaysPinnedAtTheBottom() throws {
        var s = ScrollFixture()
        let root = longThread(&s)
        let model = composer(s, root)
        let hosting = ScrollHost.host(composed(s, root, model))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        func assertPinned(_ step: String, file: StaticString = #filePath, line: UInt = #line) throws {
            let field = try XCTUnwrap(composerField(hosting), "\(step): the field is in the window", file: file, line: line)
            let scroll = try XCTUnwrap(ScrollHost.scrollView(in: hosting), file: file, line: line)
            var area = scroll.convert(scroll.bounds, to: hosting)
            if !hosting.isFlipped { area.origin.y = hosting.bounds.height - area.maxY }
            let note = "\(step): field \(field), thread's scroll view \(area), window \(hosting.bounds)"
            XCTAssertGreaterThanOrEqual(field.minY, area.maxY - 1, "the field is under the thread's scroll view, \(note)", file: file, line: line)
            XCTAssertLessThanOrEqual(field.maxY, hosting.bounds.height - PardnerMetrics.margin + 1, "the field ends above the panel's bottom margin, \(note)", file: file, line: line)
            XCTAssertGreaterThan(field.maxY, hosting.bounds.height - 120, "the field is at the bottom, not floating over the thread, \(note)", file: file, line: line)
        }
        try assertPinned("the opening")
        let running = MessageRef(device: s.bot, name: Data(repeating: 0xEE, count: 16))
        try wheelUp(try XCTUnwrap(ScrollHost.scrollView(in: hosting)), turns: 5)
        try assertPinned("scrolled up")
        for part in 1...2 {
            s.put(4, s.bot, ["thread": root.hex, "markdown": String(repeating: "More words arrive in the answer. ", count: 30 * part)], re: running)
            hosting.rootView = composed(s, root, model)
            ScrollHost.spin(0.5)
            try assertPinned("after part \(part)")
        }
    }

    /// The frame and the visible area of the row of the first question, found by its text; nil while that row is not built.
    private func firstQuestion(_ hosting: NSView) -> (frame: CGRect, visible: CGRect)? {
        newestRow(hosting, holding: "question 0:").map { ($0.frame, $0.visible) }
    }

    /// A thread hosted at its end: the newest row is built and the view has stopped moving.
    private func atEnd(_ hosting: NSView) {
        BarHost.wait("the thread's end row to be built", until: { self.newestRow(hosting, holding: "Section 99") != nil })
        PaneBar.rest(hosting, "the thread at its end")
    }

    /// A click on a task of the list brings the task's line into view: the panel's `reveal`, which the click calls, moves the view from the end of a long thread to the
    /// line under the first question. The popover of an offscreen window takes no event, so the function is called as the click calls it.
    func testATaskClickBringsItsLineIntoView() throws {
        var s = ScrollFixture()
        let root = longThread(&s, task: true)
        let thread = s.model.channels[s.channel]!.threads[root.hex]!
        let open = try XCTUnwrap(thread.openLines.first)
        let view = panel(s, root)
        let hosting = ScrollHost.host(view)
        defer { hosting.window?.orderOut(nil) }
        atEnd(hosting)
        try assertAtEnd(hosting, "the opening", newest: "Section 99")
        XCTAssertNil(firstQuestion(hosting), "the first question is far above the view")

        view.reveal(open)
        BarHost.wait("the first question to be built", until: { self.firstQuestion(hosting) != nil })
        PaneBar.rest(hosting, "the view after the click")
        let question = try XCTUnwrap(firstQuestion(hosting), "the first question is built after the click")
        XCTAssertTrue(question.visible.contains(question.frame), "the line's row is in view, with the first question above it: question \(question.frame), visible \(question.visible)")
    }

    /// A click on a task in one thread, then another thread opened: the other opens at its end, and the click the panel keeps does not move it.
    func testAnotherThreadOpensAtItsEndAfterATaskClick() throws {
        var s = ScrollFixture()
        let a = longThread(&s, task: true)
        let b = longThread(&s, tag: 1, task: true)
        let open = try XCTUnwrap(s.model.channels[s.channel]!.threads[a.hex]!.openLines.first)
        let view = panel(s, a)
        let hosting = ScrollHost.host(view)
        defer { hosting.window?.orderOut(nil) }
        atEnd(hosting)
        view.reveal(open)
        BarHost.wait("the first question to be built", until: { self.firstQuestion(hosting) != nil })
        PaneBar.rest(hosting, "the view after the click")
        XCTAssertNotNil(firstQuestion(hosting), "the click moved the first thread up")

        hosting.rootView = panel(s, b)
        BarHost.wait("the other thread's end row to be built", until: { self.firstQuestion(hosting) == nil && self.newestRow(hosting, holding: "Section 99") != nil })
        PaneBar.rest(hosting, "the other thread at its end")
        try assertAtEnd(hosting, "the other thread", newest: "Section 99")
    }

    /// The id a click on a task of the list gives the scroll position (C2 3.3) is the id of that line's row, early in a long thread. The click
    /// itself is not driven (a popover of an offscreen window takes no event here); the panel's `reveal`, which the click calls, is driven by
    /// `testATaskClickBringsItsLineIntoView`, which moves the view from the end of the thread to that row.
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

/// The same cases with the thread's panel built as the main window builds it (the selector in its header, one frame with the Files and GitHub panels).
@MainActor
class ThreadScrollMainWindowTests: ThreadScrollTests {
    override var mainWindow: Bool { true }
}
