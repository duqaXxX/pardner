// What the owner sees and does in the Files panel's content (files and GitHub panels design, section 5; D3): the tree drawn from the bot's list, the filter that
// narrows it, a click on a name that opens the file, a ticked file that reaches the composer's message. A real window over the stand-in link of
// `FilesPanelFixture`; the rules themselves are in FilesTreeTests and FilesPanelModelTests.
import AppKit
@testable import Conversation
import DesignSystem
import Foundation
import Observation
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class FilesPanelWindowTests: XCTestCase {
    private static let size = CGSize(width: 560, height: 900)
    /// Where the list's rows are: under the filter, over the composer. Nothing there but rows is clicked.
    private static let rows = CGRect(x: 0, y: 70, width: 560, height: 400)

    private func make(_ r: FilesPanelFixture, composer: ComposerModel, composers: Composers) -> (NSHostingView<AnyView>, NSWindow) {
        _ = NSApplication.shared
        PardnerFonts.register()
        // The panel's content over its foot, as `SidePanelFrame` stacks them.
        let content = VStack(spacing: 0) {
            FilesContent(files: r.model, composer: composer).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
            PanelComposer(composer: composer, composers: composers, targets: [], bot: r.mini, folder: r.model.list?.folder, target: Bindable(r.model).target)
        }
        let hosting = NSHostingView(rootView: AnyView(content.frame(width: Self.size.width, height: Self.size.height).background(PardnerColor.panel)
            .font(PardnerFont.ui(size: 14, weight: .regular)).foregroundStyle(PardnerColor.text)))
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: Self.size), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        addTeardownBlock { window.close() }
        hosting.layoutSubtreeIfNeeded()
        return (hosting, window)
    }

    /// The panel's list read, on the run loop the window turns: a test that is not `async` lets the main actor's tasks run while it waits.
    private func rig(entries: String = #"{"path":"README.md","size":412,"changed":true},{"path":"cli.js","size":187,"changed":false}"#) throws -> (FilesPanelFixture, ComposerModel, Composers) {
        let r = FilesPanelFixture()
        r.model.follow(r.place())
        r.log.blobs = [FilesPanelFixture.blob(entries)]
        r.answer()
        XCTAssertTrue(wait { r.model.answered != nil }, "the answer is read from the panel's store")
        Task { await r.model.settleAnswered() }
        XCTAssertTrue(wait { r.model.list != nil }, "and its list is fetched")
        let composers = Composers(conversation: r.conversation, devices: r.opener.devices) { [log = r.log] to, draft in
            log.sent.append((to, draft))
            return .queued(name: Data(repeating: 0xC0, count: 16))
        }
        return (r, composers.composer(channel: r.channel, panel: true), composers)
    }

    private func picture(_ hosting: NSView) throws -> Data {
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        hosting.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        return try XCTUnwrap(rep.tiffRepresentation)
    }

    private var events = 0

    /// A real click at `point` (the view's own coordinates, y down) through the window's event path; no run loop turns.
    private func click(_ hosting: NSView, at point: CGPoint) throws {
        let window = try XCTUnwrap(hosting.window)
        let location = hosting.convert(NSPoint(x: point.x, y: hosting.isFlipped ? point.y : hosting.bounds.height - point.y), to: nil)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            events += 1
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                         windowNumber: window.windowNumber, context: nil, eventNumber: events, clickCount: 1, pressure: 1))
            window.sendEvent(event)
        }
    }

    /// Runs the main loop until `done`, for at most `seconds`; true when it held.
    @discardableResult
    private func wait(_ seconds: Double = 5, until done: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while !done() {
            if Date() >= end { return false }
            RunLoop.main.run(until: Date().addingTimeInterval(0.02))
        }
        return true
    }

    /// The Files panel's spacing, in points on the panel drawn on its own (`PanelPixels`): the rows of the tree are 36 apart (32 high, 4 between: they were 33), the hint stands
    /// 4 points lower under the filter field than the prototype's 8 (the first of its ink is 13 under the field's border, it was 9) and the first row 6 points lower under the hint
    /// (25 under the hint's ink, it was 19). The prototype's own values were the old ones, so these are raised on the owner's word after the hand test.
    func testTheTreeRowsAndTheFilterFieldHaveRoomBetweenThem() throws {
        let (r, composer, _) = try rig(entries: (1...4).map { #"{"path":"C\#($0).ts","size":412,"changed":false}"# }.joined(separator: ","))
        let size = CGSize(width: 560, height: 400)
        let rep = try PanelPixels.bitmap(of: FilesContent(files: r.model, composer: composer).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top), size: size)
        // The middle of the panel holds the field's two border lines and the hint; the checkbox column holds the field, the hint's first letters, then one checkbox a row.
        let middle = try PanelPixels.bands(in: rep, size: size, x: 200...260)
        XCTAssertEqual(middle.count, 3, "the field's top and bottom borders and the hint: \(middle)")
        let boxes = try PanelPixels.bands(in: rep, size: size, x: 20...40).filter { abs($0.height - 14) < 1 && $0.top > middle[2].bottom }
        XCTAssertEqual(boxes.count, 4, "one checkbox a row: \(boxes)")
        XCTAssertEqual(middle[2].top - middle[1].bottom, 13, accuracy: 0.5, "the hint under the field")
        XCTAssertEqual(boxes[0].top - middle[2].bottom, 25, accuracy: 0.5, "the first row under the hint")
        for (above, below) in zip(boxes, boxes.dropFirst()) { XCTAssertEqual(below.top - above.top, 36, accuracy: 0.5, "the rows' pitch") }
    }

    func testTheListIsDrawnAndTheFilterNarrowsIt() throws {
        let (r, composer, composers) = try rig()
        let (hosting, _) = make(r, composer: composer, composers: composers)
        let all = try picture(hosting)
        XCTAssertEqual(r.model.rows.count, 2, "the tree the panel draws: two files")
        r.model.filter = "readme"
        let narrowed = try picture(hosting)
        XCTAssertEqual(r.model.rows.count, 1)
        XCTAssertNotEqual(all, narrowed, "the filter takes a row off the screen")
        r.model.filter = ""
        XCTAssertEqual(all, try picture(hosting), "and clearing it brings the same rows back")
    }

    func testAListIsDrawnWhereNothingWasRead() throws {
        let (r, composer, composers) = try rig()
        let (hosting, _) = make(r, composer: composer, composers: composers)
        let listed = try picture(hosting)
        let empty = FilesPanelFixture()
        let (blank, _) = make(empty, composer: composers.composer(channel: r.channel, thread: "x", panel: true), composers: composers)
        XCTAssertNotEqual(listed, try picture(blank), "no list: the empty line, no filter field and no rows")
    }

    func testAClickOnANameOpensTheFileInItsWindowAboutTheThread() throws {
        let (r, composer, composers) = try rig(entries: #"{"path":"README.md","size":412,"changed":false}"#)
        let (hosting, _) = make(r, composer: composer, composers: composers)
        _ = try picture(hosting)
        for y in stride(from: Self.rows.minY, to: Self.rows.maxY, by: 8) { try click(hosting, at: CGPoint(x: 200, y: y)) }
        XCTAssertTrue(wait { r.opener.shown != nil }, "a click on the name opens the viewer")
        let shown = try XCTUnwrap(r.opener.shown)
        XCTAssertEqual(shown.source, .path("/work/demo/README.md"))
        XCTAssertEqual(shown.about, PanelAbout(channel: r.channel, thread: "ab12"))
        XCTAssertEqual(shown.channel, r.panels, "through the Panels channel")
        XCTAssertTrue(wait { r.log.sent.contains { $0.1.content.contains("/open /work/demo/README.md") } }, "and the request for the file goes to the bot")
    }

    func testATickedFileReachesTheComposersMessageWithItsAbsolutePath() throws {
        let (r, composer, composers) = try rig(entries: #"{"path":"README.md","size":412,"changed":false}"#)
        let (hosting, _) = make(r, composer: composer, composers: composers)
        let unticked = try picture(hosting)
        // The checkbox of the one row.
        var ticked: CGPoint?
        for y in stride(from: Self.rows.minY, to: Self.rows.maxY, by: 4) where composer.references.isEmpty {
            try click(hosting, at: CGPoint(x: 28, y: y))
            if !composer.references.isEmpty { ticked = CGPoint(x: 28, y: y) }
        }
        let point = try XCTUnwrap(ticked, "a click on a checkbox ticks the file")
        XCTAssertEqual(composer.references.count, 1)
        XCTAssertEqual(composer.references.first.map { if case .path(let path) = $0 { path.hasPrefix("/work/demo/") } else { false } }, true, "the absolute path, not the one the list shows")
        let withTick = try picture(hosting)
        XCTAssertNotEqual(unticked, withTick, "a ticked row is drawn apart")
        // The scan went down in steps of 4 and stopped at the row's top: 8 points lower is still in the same row and its box.
        let again = CGPoint(x: point.x, y: point.y + 8)
        try click(hosting, at: again)
        XCTAssertTrue(composer.references.isEmpty, "the same box unticks it")
        XCTAssertEqual(unticked, try picture(hosting), "and the row is drawn as it was")
        try click(hosting, at: point)
        XCTAssertEqual(composer.references.count, 1, "ticked again")
        composer.address(to: r.mini)
        composer.edited("Review this")
        composer.submit()
        XCTAssertTrue(wait { r.log.sent.last?.1.content.contains("Review this") == true }, "the message is queued")
        let (to, draft) = try XCTUnwrap(r.log.sent.last)
        XCTAssertEqual(to, r.channel, "the panel's composer sends in the channel")
        let text = try XCTUnwrap((JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any])?["text"] as? String)
        XCTAssertTrue(text.hasPrefix("Review this\n\nFiles: /work/demo/"), text)
    }

    // MARK: what the panel's composer sent and has not yet delivered

    private func textViews(in view: NSView) -> [MessageTextView] {
        (view as? MessageTextView).map { [$0] } ?? view.subviews.flatMap(textViews)
    }

    /// The outbox as the controller tells it for the one message the rig's sender queued, in `state`.
    private func outbox(_ r: FilesPanelFixture, state: OutboxItemState) throws -> ChannelsState {
        var outbox = ChannelsState()
        let item = OutboxItemRow(name: Data(repeating: 0xC0, count: 16), kind: 2, to: r.mini, re: nil, content: try XCTUnwrap(r.log.sent.last { $0.1.content.contains("Review") }).1.content, state: state)
        outbox.outboxes[r.channel] = [item]
        if state == .refused { outbox.undelivered[r.channel] = [item] }
        return outbox
    }

    /// The panel's composer sends "Review"; the outbox is told until the composer's row shows `status` (the call that queued it answers on the run loop).
    private func sentFromThePanel(_ r: FilesPanelFixture, _ composer: ComposerModel, _ composers: Composers, state: OutboxItemState, shows status: ComposerModel.Status) throws {
        composer.address(to: r.mini)
        composer.edited("Review")
        composer.submit()
        XCTAssertTrue(wait { r.log.sent.contains { $0.1.content.contains("Review") } }, "the message is queued")
        let told = try outbox(r, state: state)
        XCTAssertTrue(wait { composers.take(told); return composer.rows().map(\.status) == [status] }, "the composer's row: \(composer.rows().map(\.status))")
    }

    func testAPanelMessageTheRelayRefusedShowsNotDeliveredInThePanelAndNotInTheChannel() throws {
        let (r, composer, composers) = try rig()
        let (hosting, _) = make(r, composer: composer, composers: composers)
        let before = try picture(hosting)
        let views = textViews(in: hosting).count
        try sentFromThePanel(r, composer, composers, state: .refused, shows: .notDelivered)
        XCTAssertEqual(composer.rows().map(\.status), [.notDelivered])
        XCTAssertTrue(composers.composer(channel: r.channel).rows().isEmpty, "the channel's composer draws none of the panel's messages")
        let after = try picture(hosting)
        XCTAssertNotEqual(before, after, "the panel draws the row")
        XCTAssertEqual(textViews(in: hosting).count, views + 1, "with the message's own text")
    }

    func testAPendingPanelMessageShowsAsSendingInThePanelAndAnotherStateDrawsApart() throws {
        let (r, composer, composers) = try rig()
        let (hosting, _) = make(r, composer: composer, composers: composers)
        let before = try picture(hosting)
        let views = textViews(in: hosting).count
        try sentFromThePanel(r, composer, composers, state: .waiting, shows: .sending)
        XCTAssertEqual(composer.rows().map(\.status), [.sending])
        XCTAssertTrue(composers.composer(channel: r.channel).rows().isEmpty)
        let sending = try picture(hosting)
        XCTAssertNotEqual(before, sending, "the panel draws the pending message")
        XCTAssertEqual(textViews(in: hosting).count, views + 1)
        composers.take(try outbox(r, state: .refused))
        XCTAssertEqual(composer.rows().map(\.status), [.notDelivered])
        XCTAssertNotEqual(sending, try picture(hosting), "and says Not delivered when the relay refuses it")
    }

    // MARK: the tab shown again

    /// Whether the panel is in the window: switching the selector's tab takes it out and puts it back.
    @MainActor @Observable final class Tab {
        var shown = true
        /// How many times the panel's host appeared, which the test waits on instead of a fixed time.
        var appearances = 0
        var disappearances = 0
    }

    /// The panel's host as the main window draws it for a channel bound to the fixture's bot, over a tab that comes and goes.
    private struct TabbedPanel: View {
        let r: FilesPanelFixture
        let tab: Tab
        @State private var selection = SidePanel.Pick.files

        var body: some View {
            if tab.shown {
                var channel = Channel(id: r.channel)
                channel.bound[r.mini] = BindAnswer(bot: r.mini, bind: Bind(folder: "/work/demo", state: .usable), text: "")
                return AnyView(FilesPanelHost(model: ReadingModel(), channel: channel, openThread: nil, composers: nil, ownBots: [], options: [.files], selection: $selection, close: {})
                    .environment(r.model).frame(width: 560, height: 600).onAppear { tab.appearances += 1 }.onDisappear { tab.disappearances += 1 })
            }
            return AnyView(EmptyView())
        }
    }

    func testTheTabShownAgainKeepsItsListAndAsksNothingUntilRefresh() throws {
        _ = NSApplication.shared
        PardnerFonts.register()
        let r = FilesPanelFixture()
        let tab = Tab()
        let hosting = NSHostingView(rootView: TabbedPanel(r: r, tab: tab))
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: Self.size), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        addTeardownBlock { window.close() }
        XCTAssertTrue(wait { r.log.sent.count == 1 }, "the first appearance, with nothing loaded, asks")
        r.log.blobs = [FilesPanelFixture.blob()]
        r.answer()
        XCTAssertTrue(wait { r.model.list != nil }, "the list is read")
        XCTAssertEqual(tab.appearances, 1)
        tab.shown = false
        XCTAssertTrue(wait { tab.disappearances == 1 }, "the panel goes with the tab")
        tab.shown = true
        XCTAssertTrue(wait { tab.appearances == 2 }, "the panel appears again")
        RunLoop.main.run(until: Date()) // one more turn, for the host's own onAppear
        XCTAssertEqual(r.log.sent.count, 1, "the tab shown again asks nothing")
        XCTAssertNil(r.model.status, "and waits for nothing")
        XCTAssertNotNil(r.model.list, "and still holds its list")
        r.model.refresh()
        XCTAssertTrue(wait { r.log.sent.count == 2 }, "Refresh asks")
    }

    /// The tab's window, ordered front, with the panel's host in it.
    private func show(_ r: FilesPanelFixture, _ tab: Tab) -> NSWindow {
        _ = NSApplication.shared
        PardnerFonts.register()
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: Self.size), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = NSHostingView(rootView: TabbedPanel(r: r, tab: tab))
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        addTeardownBlock { window.close() }
        return window
    }

    /// The tab away and back: the panel appears again.
    private func comeBack(_ tab: Tab) {
        let (appeared, left) = (tab.appearances, tab.disappearances)
        tab.shown = false
        XCTAssertTrue(wait { tab.disappearances == left + 1 }, "the panel goes with the tab")
        tab.shown = true
        XCTAssertTrue(wait { tab.appearances == appeared + 1 }, "the panel appears again")
        RunLoop.main.run(until: Date()) // one more turn, for the host's own onAppear
    }

    func testTheTabShownAgainAsksAgainWhereASentenceOfTheLinkIsHeld() throws {
        let r = FilesPanelFixture(current: false, named: false)
        let tab = Tab()
        _ = show(r, tab)
        XCTAssertTrue(wait { r.model.status == PanelsChannel.Words.notRead }, "the Panels channel is not read yet: the sentence is held")
        XCTAssertTrue(r.log.sent.isEmpty)
        r.conversation.apply(.arrangement(.object(["sections": .null, "panels": .string(String(repeating: "50", count: 32)), "current": .bool(true), "behind": .bool(false), "notApplied": .bool(false)])))
        comeBack(tab)
        XCTAssertTrue(wait { r.log.sent.count == 1 }, "the tab shown again asks, as nothing came of the first time")
    }

    func testTheTabShownAgainKeepsABotsRefusalUntilRefresh() throws {
        let r = FilesPanelFixture()
        let tab = Tab()
        _ = show(r, tab)
        XCTAssertTrue(wait { r.log.sent.count == 1 })
        r.answer(list: false, sentence: "This channel has no folder.")
        XCTAssertTrue(wait { r.model.status == "This channel has no folder." }, "the bot's refusal is held")
        comeBack(tab)
        XCTAssertEqual(r.log.sent.count, 1, "the bot said no: the tab shown again does not ask it again")
        XCTAssertEqual(r.model.status, "This channel has no folder.")
        r.model.refresh()
        XCTAssertTrue(wait { r.log.sent.count == 2 }, "Refresh asks")
    }
}
