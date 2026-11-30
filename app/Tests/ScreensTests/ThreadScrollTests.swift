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
    private func longThread(_ s: inout ScrollFixture, tag: UInt8 = 0, task: Bool = false) -> MessageRef {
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

    private func panel(_ s: ScrollFixture, _ root: MessageRef) -> ThreadPanel {
        ThreadPanel(model: s.model, icons: [:], thread: s.model.channels[s.channel]!.threads[root.hex]!, close: {})
    }

    private func send(_ s: inout ScrollFixture, _ root: MessageRef, _ text: String, answer: UInt8) -> MessageRef {
        let prompt = s.put(2, s.alice, ["text": text, "thread": root.hex], to: s.bot)
        s.put(3, s.bot, [:], re: prompt)
        let running = MessageRef(device: s.bot, name: Data(repeating: answer, count: 16))
        s.put(4, s.bot, ["thread": root.hex, "markdown": "Starting on it. "], re: running)
        return running
    }

    /// Asserts that the visible area reaches the end of the document (within a point) and holds drawn rows.
    private func assertAtEnd(_ hosting: NSView, _ step: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let m = try XCTUnwrap(ScrollHost.measure(hosting), file: file, line: line)
        let note = "\(step): visible \(m.visible), document \(m.documentHeight), drawn \(m.drawn)"
        XCTAssertGreaterThan(m.drawn, 1000, "drawn rows, \(note)", file: file, line: line)
        XCTAssertEqual(m.visible.maxY, m.documentHeight, accuracy: 1, "the end, \(note)", file: file, line: line)
    }

    private func wheelUp(_ scroll: NSScrollView, turns: Int) throws {
        for _ in 0..<turns {
            let wheel = try XCTUnwrap(CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: 400, wheel2: 0, wheel3: 0))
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
        try assertAtEnd(hosting, "before the send")

        var running = send(&s, root, "a new question after launch", answer: 0xEF)
        hosting.rootView = panel(s, root)
        ScrollHost.spin(0.2)
        try assertAtEnd(hosting, "0.2 s after the send")
        ScrollHost.spin(0.8)
        try assertAtEnd(hosting, "1 s after the send")

        running = send(&s, root, "and a second one", answer: 0xF0)
        hosting.rootView = panel(s, root)
        ScrollHost.spin(0.5)
        try assertAtEnd(hosting, "after the second send")
        for part in 1...3 {
            s.put(4, s.bot, ["thread": root.hex, "markdown": String(repeating: "More words arrive in the answer, with a [link](https://example.com). ", count: 20 * part)], re: running)
            hosting.rootView = panel(s, root)
            ScrollHost.spin(0.5)
            try assertAtEnd(hosting, "after part \(part)")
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
        try assertAtEnd(hosting, "before the send")

        let text = "A question with a list\n\n- first\n- second\n\n| Name | Size |\n|---|---|\n| a.txt | 12 |\n\nand a last paragraph that goes on for a while, long enough to wrap in the narrow panel of the thread."
        composer.edited(text)
        await composer.submit()?.value
        XCTAssertEqual(composer.rows().count, 1, "the message stands on its way")
        hosting.rootView = panel(s)
        for (label, wait) in [("0.2 s", 0.2), ("1 s", 0.8)] {
            ScrollHost.spin(wait)
            try assertAtEnd(hosting, "the pending row, \(label)")
        }

        let prompt = s.put(2, s.alice, ["text": text, "thread": root.hex], to: s.bot, name: sentName)
        conversation.apply(.delivered(try XCTUnwrap(s.lastView)))
        XCTAssertTrue(composer.rows().isEmpty, "the reading holds the message: the pending row is gone")
        hosting.rootView = panel(s)
        for (label, wait) in [("0.2 s", 0.2), ("1 s", 0.8)] {
            ScrollHost.spin(wait)
            try assertAtEnd(hosting, "the sent message, \(label)")
        }

        s.put(3, s.bot, [:], re: prompt)
        s.put(4, s.bot, ["thread": root.hex, "markdown": "Starting on it. "], re: MessageRef(device: s.bot, name: Data(repeating: 0xD2, count: 16)))
        hosting.rootView = panel(s)
        ScrollHost.spin(0.5)
        try assertAtEnd(hosting, "the bot's answer begins")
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

    /// An owner who scrolled up to read, in a thread with its composer, stays in place when a reply arrives.
    func testPanelWithItsComposerStaysWhereTheOwnerReadsAfterAReply() throws {
        var s = ScrollFixture()
        let root = longThread(&s)
        let model = composer(s, root)
        let hosting = ScrollHost.host(composed(s, root, model))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        try assertAtEnd(hosting, "the opening")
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
        try assertAtEnd(hosting, "the opening")

        let running = MessageRef(device: s.bot, name: Data(repeating: 0xEE, count: 16))
        s.put(4, s.bot, ["thread": root.hex, "markdown": String(repeating: "More words arrive in the answer. ", count: 60)], re: running)
        hosting.rootView = composed(s, root, model)
        ScrollHost.spin(0.7)
        try assertAtEnd(hosting, "after the reply")
        let documentBefore = try XCTUnwrap(ScrollHost.measure(hosting)).documentHeight

        let permission: [String: Any] = ["type": "permission", "toolName": "Edit", "input": ["file_path": "a.md"], "title": NSNull(), "description": NSNull(), "plan": NSNull()]
        s.put(9, s.bot, ["thread": root.hex, "request": permission, "title": "Allow Edit?"], re: root)
        hosting.rootView = composed(s, root, model)
        ScrollHost.spin(0.7)
        XCTAssertGreaterThan(try XCTUnwrap(ScrollHost.measure(hosting)).documentHeight, documentBefore + 50, "the card is a row")
        try assertAtEnd(hosting, "after the request card")
    }

    /// The answers' text views under `view`: the ones the lazy stack has built.
    private func answerViews(in view: NSView) -> [MessageTextView] {
        (view as? MessageTextView).map { [$0] } ?? view.subviews.flatMap { answerViews(in: $0) }
    }

    /// The answer an owner who scrolled up to the middle of a thread was reading stays in view when the panel gets narrower and the rows above it wrap
    /// onto more lines (the scroll position is an offset, which a rewrap above moves under the reader).
    func testTheRowTheOwnerReadsStaysInViewWhenThePanelGetsNarrower() throws {
        var s = ScrollFixture()
        let root = longThread(&s)
        let model = composer(s, root)
        let hosting = ScrollHost.host(composed(s, root, model))
        defer { hosting.window?.orderOut(nil) }
        ScrollHost.spin(1.0)
        let scroll = try XCTUnwrap(ScrollHost.scrollView(in: hosting))
        try wheelUp(scroll, turns: 12)
        let reading = try XCTUnwrap(answerViews(in: hosting).first { scroll.documentVisibleRect.intersects(scroll.documentView!.convert($0.bounds, from: $0)) }, "an answer is in view")
        let text = String(reading.string.prefix(80))
        let documentBefore = scroll.documentView!.frame.height
        let offsetBefore = scroll.documentView!.convert(reading.bounds, from: reading).minY - scroll.documentVisibleRect.minY

        let window = try XCTUnwrap(hosting.window)
        window.setContentSize(NSSize(width: 520, height: ScrollHost.size.height))
        ScrollHost.spin(1.5)
        let after = try XCTUnwrap(answerViews(in: hosting).first { $0.string.hasPrefix(text) }, "the answer is still built")
        let rect = scroll.documentView!.convert(after.bounds, from: after)
        XCTAssertGreaterThan(scroll.documentView!.frame.height, documentBefore + 500, "the narrower panel rewrapped the rows: \(documentBefore) to \(scroll.documentView!.frame.height)")
        XCTAssertEqual(rect.minY - scroll.documentVisibleRect.minY, offsetBefore, accuracy: 150, "the answer stays where the owner saw it: rect \(rect), visible \(scroll.documentVisibleRect)")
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
        try assertAtEnd(hosting, "the other thread")
    }

    /// The id a click on a task of the list gives the scroll position (C2 3.3) is the id of that line's row, early in a long thread. The click
    /// itself is not driven (a popover of an offscreen window takes no event here); the position's reaction to a later change of `scrolledID` was
    /// measured once with a delayed assignment (the view went from the end to the top of a 10,750-point thread).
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
