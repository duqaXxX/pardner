// The channel's reveal (the board's `#channel` click brings a thread's first message into view) ends when the owner moves the view, and a knob drag or a track click of the
// app's bar is such a move that sends no scroll phase (design check 3, #397): the channel passes `onBarMove`. While a reveal is pending, every change of the content's
// height asks the stack for the root again.
//
// The root here is taller than four viewports, so it never reaches the quarter of its height in view that ends a reveal by itself (the case the comment of `ChannelView`
// names): only the bar move can end it. The test moves the view with the bar, delivers a message (which changes the content's height) and asserts the view stays where
// the owner left it. Without `onBarMove` both tests fail (measured 2026-12-06, twice each): the view goes back to the root, offset 16, as the stack builds rows after the
// drag or the click, before the message arrives.
//
// One class for each test: a long channel hosted a second time in one process is drawn blank and does not reach a revealed row (the view at its end with no row built,
// measured 2026-12-06 on `main` as well: `ChannelScrollTests` fails when another test hosts a channel before it), and a parallel run starts a process for each class.
// The channel is hosted in `ScrollHost`'s window, which stays drawn; in a `BarHost` window a hosted channel is sometimes drawn blank. The events go through `BarHost`.
import AppKit
import Conversation
import Foundation
import ProtocolHost
@testable import Screens
import SwiftUI
import XCTest

/// What a test changes while the channel is hosted: the key of a thread to bring into view, as the board's `#channel` click gives it.
@Observable @MainActor final class ChannelRevealPane { var reveal: String? }

struct ChannelRevealHost: View {
    let model: ReadingModel
    let channel: Data
    let pane: ChannelRevealPane
    @State private var thread: String?
    var body: some View {
        ChannelView(model: model, icons: [:], channel: model.channels[channel]!, thread: $thread, reveal: Binding(get: { pane.reveal }, set: { pane.reveal = $0 }))
    }
}

@MainActor
class ChannelRevealTestCase: XCTestCase {
    var fixture = ScrollFixture()
    let pane = ChannelRevealPane()

    /// A channel whose first message is a root of 100 paragraphs, many times the height of the 400 pt window, over a dozen short ones; the bot answers in a thread of its own, so
    /// the root opens a session and not a word. Returns the thread's key.
    private func channelWithATallRoot() -> String {
        var s = fixture
        let tall = "A tall root prompt\n\n" + (0..<100).map { "Pasted log line \($0) with some words to fill it." }.joined(separator: "\n\n")
        let root = s.put(2, s.alice, ["text": tall], to: s.bot)
        s.put(3, s.bot, [:], re: root)
        s.put(5, s.bot, ["thread": root.hex, "markdown": "The answer in the thread."], re: root, name: Data(repeating: 0xB0, count: 16))
        for i in 0..<12 {
            let prompt = s.put(2, s.alice, ["text": "question \(i): please explain more about the thing"], to: s.bot)
            s.put(3, s.bot, [:], re: prompt)
            s.put(5, s.bot, ["markdown": "answer \(i) with a few words"], re: prompt, name: Data(repeating: UInt8(0xA0 + i), count: 16))
        }
        fixture = s
        return s.model.channels[s.channel]!.threads[root.hex]!.key
    }

    func offset(_ hosting: NSView) throws -> CGFloat { try XCTUnwrap(ScrollHost.scrollView(in: hosting)).documentVisibleRect.origin.y }

    func height(_ hosting: NSView) -> CGFloat { ScrollHost.scrollView(in: hosting)?.documentView?.frame.height ?? 0 }

    /// Hosts the channel at its end, asks for the tall root and waits for the reveal to be taken and the view to rest, with the bar shown. The reveal stays pending: the root
    /// is too tall to be a quarter in view.
    func revealedChannel() throws -> (hosting: NSHostingView<ChannelRevealHost>, bar: ScrollBarView, window: NSWindow) {
        let key = channelWithATallRoot()
        let hosting = ScrollHost.host(ChannelRevealHost(model: fixture.model, channel: fixture.channel, pane: pane))
        hosting.window?.setContentSize(NSSize(width: 950, height: 400))
        addTeardownBlock { hosting.window?.contentView = nil; hosting.window?.close() }
        BarHost.wait("the channel at its end", until: { self.height(hosting) > 2500 })
        BarHost.rest("the channel at its end", of: { (try? self.offset(hosting)) ?? 0 })
        pane.reveal = key
        BarHost.wait("the reveal to be taken", until: { self.pane.reveal == nil })
        BarHost.rest("the view after the reveal", of: { (try? self.offset(hosting)) ?? 0 })
        let bar = try XCTUnwrap(BarHost.showBar(.vertical, in: hosting))
        return (hosting, bar, try XCTUnwrap(hosting.window))
    }

    /// A message arrives, which changes the content's height, and the view is left to rest: long enough for a reveal still pending to have asked for the root again.
    func deliverAMessage(_ hosting: NSHostingView<ChannelRevealHost>) {
        let before = height(hosting)
        let prompt = fixture.put(2, fixture.alice, ["text": "a late message"], to: fixture.bot)
        fixture.put(3, fixture.bot, [:], re: prompt)
        hosting.rootView = ChannelRevealHost(model: fixture.model, channel: fixture.channel, pane: pane)
        BarHost.wait("the content to grow with the message", until: { self.height(hosting) > before })
        BarHost.rest("the view after the message", turns: 30, of: { (try? self.offset(hosting)) ?? 0 })
    }

    /// The view is where the owner left it, give or take what the estimates of the rows below move it, and not back at the root.
    func assertStayed(_ hosting: NSView, at moved: CGFloat, from start: CGFloat, _ move: String) throws {
        let now = try offset(hosting), travel = height(hosting) - 400
        XCTAssertGreaterThan(abs(moved - start), 150, "\(move) moved the view and it stayed (a reveal still pending takes it back to the root as rows are built): from \(start) to \(moved)")
        XCTAssertLessThan(abs(now - moved), travel * 0.2, "the pending reveal did not pull the view back to the root after \(move): from \(start) to \(moved), then \(now) after a message")
    }
}

@MainActor
final class ChannelKnobRevealTests: ChannelRevealTestCase {
    /// A drag of the knob while a reveal is pending ends it: the message that arrives after leaves the view where the drag put it.
    func testAKnobDragEndsAPendingReveal() throws {
        let (hosting, bar, window) = try revealedChannel()
        let start = try offset(hosting)
        PaneBar.dragKnob(bar, to: BarHost.knobMiddle(of: bar) > bar.bounds.height / 2 ? bar.bounds.height / 4 : bar.bounds.height * 3 / 4, in: window)
        PaneBar.rest(hosting, "the content after the drag")
        let dragged = try offset(hosting)
        deliverAMessage(hosting)
        try assertStayed(hosting, at: dragged, from: start, "the knob drag")
    }
}

@MainActor
final class ChannelTrackRevealTests: ChannelRevealTestCase {
    /// A click in the track while a reveal is pending ends it as well: a page towards the middle, from the side the knob is not on.
    func testATrackClickEndsAPendingReveal() throws {
        let (hosting, bar, window) = try revealedChannel()
        let start = try offset(hosting), above = BarHost.knobMiddle(of: bar) > bar.bounds.height / 2
        bar.mouseEntered(with: BarHost.mouse(.mouseMoved, at: BarHost.place(in: bar, along: 10), in: window))
        BarHost.click(at: BarHost.place(in: bar, along: above ? 20 : bar.bounds.height - 20), in: window)
        BarHost.wait("a page", until: { abs(((try? self.offset(hosting)) ?? start) - start) > 150 })
        PaneBar.rest(hosting, "the content after the click")
        let clicked = try offset(hosting)
        deliverAMessage(hosting)
        try assertStayed(hosting, at: clicked, from: start, "the track click")
    }
}
