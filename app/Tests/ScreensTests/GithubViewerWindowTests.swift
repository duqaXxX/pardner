// The issue's card over the main window (issue window design, sections 3 and 6): where it is closed (a channel change, a window that appears again), what the panes under it
// are told, that it is drawn and with which arrows, its keys, and the closed date. A real window over the sample model; the rules are in GithubPanelModelTests and
// GithubListTests. Fixtures are synthetic.
@testable import Conversation
import DesignSystem
import Foundation
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class GithubViewerWindowTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }
    private var windows: [NSWindow] = []
    private static let readAt = Date(timeIntervalSince1970: 1_700_000_000)

    override func tearDown() {
        windows.forEach { $0.close() }
        windows = []
    }

    private func issue(_ number: Int, state: String = "OPEN", closedAt: String? = nil, body: String = "Short.") -> GithubList.Issue {
        GithubList.Issue(number: number, title: "Issue \(number)", state: state, labels: [.init(name: "bug", color: "d73a4a")], author: "bob", comments: 2, updatedAt: "2026-12-01T09:00:00Z", body: body,
                         url: "https://github.com/o/demo/issues/\(number)", createdAt: "2026-11-30T08:30:00Z", closedAt: closedAt)
    }

    private struct Rig {
        let opener: FileOpener
        let github: GithubPanelModel
        /// The columns of the window hosted over this rig: one store for every root of the same window.
        let columns = ColumnsStore.own()
    }

    /// The opener and the GitHub model a main window is hosted over; nothing is read through them.
    private func rig(_ model: ReadingModel) -> Rig {
        var devices = DevicesState()
        devices.rows = [DeviceRow(id: Self.id(1), kind: .app, label: nil, shortForm: "", adder: .none, position: 1, active: true, isThisMac: true, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)]
        let opener = FileOpener(conversation: ConversationModel(reading: model), devices: DevicesModel(state: devices), send: { _, _ in .queued(name: Data(repeating: 3, count: 16)) }, fetch: { _, _ in .gone })
        return Rig(opener: opener, github: GithubPanelModel(opener: opener))
    }

    private func root(_ model: ReadingModel, channel: Data?, thread: String? = nil, _ rig: Rig) -> AnyView {
        AnyView(MainWindow(model: model, channel: channel, thread: thread).environment(rig.opener).environment(rig.github).environment(\.columnsStore, rig.columns))
    }

    private func host(_ view: AnyView, width: CGFloat = 1400) -> NSHostingView<AnyView> {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: view)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: 800), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        windows.append(window)
        settle(hosting)
        return hosting
    }

    private func settle(_ hosting: NSView, _ seconds: Double = 0.3) {
        RunLoop.main.run(until: Date().addingTimeInterval(seconds))
        hosting.layoutSubtreeIfNeeded()
    }

    private func bitmap(_ hosting: NSView) throws -> NSBitmapImageRep {
        settle(hosting, 0.1)
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        return rep
    }

    private func picture(_ hosting: NSView) throws -> Data { try XCTUnwrap(bitmap(hosting).tiffRepresentation) }

    /// Whether any pixel of `area` (the view's own coordinates, y down) differs from the area's top left one: something is drawn there.
    private func hasInk(_ hosting: NSView, in area: CGRect) throws -> Bool {
        let rep = try bitmap(hosting)
        let scale = CGFloat(rep.pixelsWide) / hosting.bounds.width
        let ground = try XCTUnwrap(rep.colorAt(x: Int(area.minX * scale), y: Int(area.minY * scale)))
        for y in stride(from: Int(area.minY * scale), to: Int(area.maxY * scale), by: 1) {
            for x in stride(from: Int(area.minX * scale), to: Int(area.maxX * scale), by: 1) {
                guard let colour = rep.colorAt(x: x, y: y) else { continue }
                if abs(colour.redComponent - ground.redComponent) + abs(colour.greenComponent - ground.greenComponent) + abs(colour.blueComponent - ground.blueComponent) > 0.1 { return true }
            }
        }
        return false
    }

    private func press(_ window: NSWindow, keyCode: UInt16, _ characters: String) throws {
        for type in [NSEvent.EventType.keyDown, .keyUp] {
            let event = try XCTUnwrap(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                                       context: nil, characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: keyCode))
            window.sendEvent(event)
        }
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
    }

    @discardableResult
    private func wait(_ seconds: Double = 5, until done: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while !done() {
            if Date() >= end { return false }
            RunLoop.main.run(until: Date().addingTimeInterval(0.02))
        }
        return true
    }

    /// The window over the sample's first channel with the issue card open on the `at`th of `issues`.
    private func opened(_ issues: [GithubList.Issue], at: Int = 0) -> (Rig, NSHostingView<AnyView>) {
        let sample = Samples.model()
        let r = rig(sample.model)
        let hosting = host(root(sample.model, channel: sample.channel, r))
        // After the window appeared: appearing closes a card (`testAMainWindowThatAppearsAgain...`).
        r.github.viewer.open(issues[at], among: issues, readAt: Self.readAt)
        settle(hosting)
        return (r, hosting)
    }

    // MARK: closing

    func testCardShownIsTrueWhenEitherViewerIsShownAndFalseWhenNeitherIs() {
        XCTAssertFalse(MainWindow.cardShown(file: false, issue: false))
        XCTAssertTrue(MainWindow.cardShown(file: true, issue: false))
        XCTAssertTrue(MainWindow.cardShown(file: false, issue: true), "an issue's card alone counts")
        XCTAssertTrue(MainWindow.cardShown(file: true, issue: true))
    }

    func testAChannelChangeClosesTheCardAndTheNewChannelShowsNoCard() throws {
        var sample = Samples.model()
        let other = Self.id(0x4F)
        let r = rig(sample.model)
        // The window is asked for a channel the model does not hold yet: it shows the first, and the choice stays.
        let hosting = host(root(sample.model, channel: other, r))
        let issues = [issue(1), issue(2)]
        r.github.viewer.open(issues[0], among: issues, readAt: Self.readAt)
        settle(hosting)
        XCTAssertNotNil(r.github.viewer.shown, "the card stays while the channel does")
        sample.model.take(view: .object([
            "do": .string("message"), "position": .number(500), "channel": .bytes(other), "sender": .bytes(Samples.alice), "name": .bytes(Data(repeating: 0x55, count: 16)),
            "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_763_600_000_000), "kind": .number(1), "to": .null, "blobs": .array([]), "files": .array([]), "re": .null,
            "text": .string("{\"markdown\":\"hello\"}"), "again": .bool(false),
        ]))
        hosting.rootView = root(sample.model, channel: other, r)
        XCTAssertTrue(wait { r.github.viewer.shown == nil }, "the channel on screen changed: no card over the new one")
    }

    func testAMainWindowThatAppearsAgainDrawsNoCardOverItsOwnChannel() throws {
        let sample = Samples.model()
        let r = rig(sample.model)
        r.github.viewer.open(issue(1), among: [issue(1)], readAt: Self.readAt) // the model outlives the window: the card was up when it closed
        let hosting = host(root(sample.model, channel: sample.channel, r))
        settle(hosting)
        XCTAssertNil(r.github.viewer.shown)
    }

    /// The card's X: 12 points from the card's right edge (8 from the window's), level with the middle of the 44 point title row under the 32 point title bar.
    func testTheXAtTheCardsTopRightClosesTheIssueCard() throws {
        let (r, hosting) = opened([issue(1), issue(2)])
        try click(hosting, at: CGPoint(x: 1400 - 8 - 12 - 15, y: 32 + 22))
        XCTAssertNil(r.github.viewer.shown, "the X closes the card")
    }

    // MARK: drawing

    func testTheCardIsDrawnOverTheWindowAndClosingItLeavesTheWindowAsItWas() throws {
        let sample = Samples.model()
        let r = rig(sample.model)
        let hosting = host(root(sample.model, channel: sample.channel, r))
        let before = try picture(hosting)
        let issues = [issue(1), issue(2), issue(3)]
        r.github.viewer.open(issues[1], among: issues, readAt: Self.readAt)
        XCTAssertNotEqual(before, try picture(hosting), "the card is over the window")
        r.github.viewer.close()
        XCTAssertEqual(before, try picture(hosting), "after Close the window is as it was")
    }

    func testThereIsNoLeftArrowOnTheFirstIssueAndNoRightArrowOnTheLast() throws {
        let issues = [issue(1), issue(2), issue(3)]
        // The arrows stand at the card's edges, level with the middle of the body, which is a line of text at its top.
        let left = CGRect(x: 20, y: 380, width: 50, height: 100), right = CGRect(x: 1330, y: 380, width: 50, height: 100)
        let (r, hosting) = opened(issues, at: 0)
        XCTAssertEqual([try hasInk(hosting, in: left), try hasInk(hosting, in: right)], [false, true], "the first: a way on, none back")
        r.github.viewer.move(1)
        XCTAssertEqual([try hasInk(hosting, in: left), try hasInk(hosting, in: right)], [true, true], "the middle: both")
        r.github.viewer.move(1)
        XCTAssertEqual([try hasInk(hosting, in: left), try hasInk(hosting, in: right)], [true, false], "the last: a way back, none on")
    }

    func testTheKeysMoveAndEscClosesTheCard() throws {
        let issues = [issue(1), issue(2), issue(3)]
        let (r, hosting) = opened(issues, at: 0)
        let window = try XCTUnwrap(hosting.window)
        try press(window, keyCode: 124, String(UnicodeScalar(NSRightArrowFunctionKey)!))
        XCTAssertEqual(r.github.viewer.shown?.number, 2, "Right")
        try press(window, keyCode: 123, String(UnicodeScalar(NSLeftArrowFunctionKey)!))
        XCTAssertEqual(r.github.viewer.shown?.number, 1, "Left")
        try press(window, keyCode: 123, String(UnicodeScalar(NSLeftArrowFunctionKey)!))
        XCTAssertEqual(r.github.viewer.shown?.number, 1, "Left on the first stays")
        try press(window, keyCode: 53, "\u{1b}")
        XCTAssertNil(r.github.viewer.shown, "Esc")
    }

    // MARK: keys after a real click

    private func views<V: NSView>(_ type: V.Type, in view: NSView) -> [V] {
        ((view as? V).map { [$0] } ?? []) + view.subviews.flatMap { views(type, in: $0) }
    }

    private var mouseEvents = 0

    /// A real click at `point` (the window's top-left coordinates), through the window's event path.
    private func click(_ hosting: NSView, at point: CGPoint) throws {
        let window = try XCTUnwrap(hosting.window)
        let location = hosting.convert(NSPoint(x: point.x, y: hosting.isFlipped ? point.y : hosting.bounds.height - point.y), to: nil)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            mouseEvents += 1
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                         windowNumber: window.windowNumber, context: nil, eventNumber: mouseEvents, clickCount: 1, pressure: 1))
            window.sendEvent(event)
        }
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }

    /// The main window over a channel whose bot says the folder has a GitHub remote, a thread open, the GitHub panel chosen and its three open issues read.
    private func githubWindow() throws -> (FilesPanelFixture, NSHostingView<AnyView>) {
        let r = FilesPanelFixture(panelsServed: ["files", "github"])
        r.conversation.setOwnBots([r.mini])
        let prompt = Data(repeating: 0xD1, count: 16)
        func deliver(_ position: Int, kind: Int, from sender: Data, json: [String: Any], to: Data? = nil, re: Data? = nil) {
            r.conversation.apply(.delivered([.object([
                "do": .string("message"), "position": .number(Double(100 + position)), "channel": .bytes(r.channel), "sender": .bytes(sender), "name": .bytes(Data(repeating: UInt8(0xD0 + position), count: 16)),
                "epoch": .bytes(Self.id(9)), "time": .number(1_700_000_000_000 + Double(position) * 1000), "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null,
                "blobs": .array([]), "files": .array([]), "re": re.map { .object(["device": .bytes(r.app), "name": .bytes($0)]) } ?? .null,
                "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)), "again": .bool(false),
            ])]))
        }
        deliver(1, kind: 2, from: r.app, json: ["text": "Look at the issues."], to: r.mini)
        deliver(2, kind: 3, from: r.mini, json: [:], re: prompt)
        deliver(3, kind: 8, from: r.mini, json: ["folder": "/work/demo", "state": "usable", "defaults": ["model": "a", "effort": "a", "mode": "normal"], "working": [String](), "github": true])
        let composers = Composers(conversation: r.conversation, devices: r.opener.devices) { _, _ in .queued(name: Data(repeating: 0xC0, count: 16)) }
        let thread = MessageRef(device: r.app, name: prompt).hex
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: AnyView(MainWindow(model: r.conversation.reading, devices: r.opener.devices, composers: composers, channel: r.channel, thread: thread)
            .environment(r.opener).environment(r.github).environment(\.columnsStore, .own())))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1400, height: 800), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.makeKeyAndOrderFront(nil)
        windows.append(window)
        settle(hosting, 0.5)
        let selector = PanelSelectorDriver(hosting: hosting, options: [.thread, .files, .github])
        try selector.click(.github)
        XCTAssertEqual(try selector.chosen(), .github, "the GitHub panel shows")
        r.log.blobs = [FilesPanelFixture.githubBlob(issues: (1...3).map { n in
            #"{"number":\#(7 - n),"title":"Issue \#(7 - n)","state":"OPEN","labels":[],"author":"bob","comments":1,"updatedAt":"2026-12-01T09:00:00Z","body":"Text \#(n)","url":"https://github.com/o/demo/issues/\#(7 - n)"}"#
        }.joined(separator: ","))]
        r.answer(list: true, panel: "github")
        // The panel's host reads the answer on its own task.
        XCTAssertTrue(wait { r.github.list != nil }, "the lists are read and fetched")
        r.github.tab = .issues
        settle(hosting)
        return (r, hosting)
    }

    func testAnIssueOpenedByAClickTakesTheKeysFromTheFocusedComposerAndTheSidePanelStays() throws {
        let (r, hosting) = try githubWindow()
        let window = try XCTUnwrap(hosting.window)
        let panel = try XCTUnwrap(views(NSScrollView.self, in: hosting).map { $0.convert($0.bounds, to: hosting) }.filter { $0.minX > 800 && $0.height > 300 }.first, "the panel's column")
        let field = try XCTUnwrap(views(NSTextView.self, in: hosting).first { $0.isEditable && !$0.isHiddenOrHasHiddenAncestor && $0.convert($0.bounds, to: hosting).minX > 800
            && $0.convert($0.bounds, to: hosting).minY > 500 }, "the panel's composer")
        XCTAssertTrue(window.makeFirstResponder(field), "the composer has the keyboard before the click")
        // The first title of the issues' list: the scan goes down the list from its top, at a point inside the title, and stops at the click that opens an issue. It starts
        // from the list's own frame, not a fixed height, so the header above (54 points since the tab row went, #358) does not move it off the first title.
        for y in stride(from: panel.minY, to: panel.minY + 160, by: 4) where r.github.viewer.shown == nil {
            try click(hosting, at: CGPoint(x: panel.minX + 70, y: y))
        }
        XCTAssertEqual(r.github.viewer.shown?.number, 6, "a click on the title opens the issue")
        settle(hosting)
        try press(window, keyCode: 124, String(UnicodeScalar(NSRightArrowFunctionKey)!))
        XCTAssertEqual(r.github.viewer.shown?.number, 5, "Right moves the card, not the composer's caret (\(String(describing: window.firstResponder)))")
        try press(window, keyCode: 123, String(UnicodeScalar(NSLeftArrowFunctionKey)!))
        XCTAssertEqual(r.github.viewer.shown?.number, 6, "Left")
        try press(window, keyCode: 53, "\u{1b}")
        XCTAssertNil(r.github.viewer.shown, "Esc closes the card")
        settle(hosting)
        XCTAssertEqual(try PanelSelectorDriver(hosting: hosting, options: [.thread, .files, .github]).chosen(), .github, "and the side panel stays")
    }

    /// The card draws the line: a closed issue's card differs with its closed date. That an open issue's line leaves the date out is the line's
    /// own test (`GithubListTests`, `cardLine`): two pictures of a whole window are not equal byte for byte in every run, and that half failed
    /// with nothing changed (three runs of 2026-12-05).
    func testTheClosedDateIsDrawnForAClosedIssue() throws {
        func card(_ state: String, closedAt: String?) throws -> Data {
            let (_, hosting) = opened([issue(1, state: state, closedAt: closedAt)])
            return try picture(hosting)
        }
        XCTAssertNotEqual(try card("CLOSED", closedAt: "2026-12-02T10:00:00Z"), try card("CLOSED", closedAt: nil), "a closed issue shows when it closed")
    }

    func testTheBarNamesTheDateAndTheTimeTheListWasRead() {
        XCTAssertEqual(GithubItemView.readWords(Self.readAt), "Read from the list at " + Naming.dateTime(Self.readAt))
    }

    /// The text views of the card that hold exactly `body`: the one a body past the bound is drawn in. `MarkdownView` draws SwiftUI text, which has none.
    private func textViews(_ hosting: NSView, holding body: String) -> [NSTextView] {
        views(NSTextView.self, in: hosting).filter { $0.string == body }
    }

    func testABodyPastTheMarkdownBoundIsDrawnInAMonospaceTextViewAndOneAtTheBoundIsNot() throws {
        let most = CodeSpans.most
        let cases: [(String, Bool)] = [
            (String(repeating: "a", count: most), false),
            (String(repeating: "a", count: most + 1), true),
            // Bytes are counted, as for a file: 8000 two-byte letters are 16,000 bytes, 8001 are one past.
            (String(repeating: "\u{E9}", count: most / 2), false),
            (String(repeating: "\u{E9}", count: most / 2 + 1), true),
        ]
        for (body, plain) in cases {
            XCTAssertEqual(GithubItemView.drawsAsText(body), plain, "\(body.utf8.count) bytes")
            let (_, hosting) = opened([issue(1, body: body)])
            XCTAssertEqual(textViews(hosting, holding: body).count, plain ? 1 : 0, "\(body.utf8.count) bytes: \(plain ? "plain monospace text" : "Markdown")")
        }
    }

    func testAnEmptyBodyShowsItsWordsAndALongOneStaysInItsScrollView() throws {
        let long = String(repeating: "A line of the body.\n\n", count: 400)
        let (_, empty) = opened([issue(1, body: "  \n")])
        let (_, full) = opened([issue(1, body: long)])
        XCTAssertNotEqual(try picture(empty), try picture(full))
        XCTAssertTrue(try hasInk(full, in: CGRect(x: 60, y: 690, width: 200, height: 55)), "text runs to the foot of the card; the bar stays under it")
    }
}
