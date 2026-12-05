// The commit card over the main window (commit window design, sections 3 and 6): that it is drawn and what the panes under it are told, its keys, and that every closing the issue
// card has reaches the viewer's one close, which ends the commit's request. A real window over the stand-in link of `FilesPanelFixture`; the rules are in GithubCommitTests.
// Fixtures are synthetic.
@testable import Conversation
import DesignSystem
import Foundation
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class GithubCommitWindowTests: XCTestCase {
    private var windows: [NSWindow] = []

    override func tearDown() {
        windows.forEach { $0.close() }
        windows = []
    }

    private static func hash(_ n: Int) -> String { String(repeating: String(n, radix: 16), count: 40) }

    private func commits(_ count: Int) -> [GithubList.Commit] {
        (0..<count).map { GithubList.Commit(sha: Self.hash($0), author: "Ada", date: "2026-12-03T11:00:00+01:00", subject: "Commit \($0)") }
    }

    private func requests(_ r: FilesPanelFixture) -> Int { r.log.sent.filter { $0.1.content.contains("\"panel\":\"commit\"") }.count }

    /// The fixture's main window over its channel, the card not yet open; the commit card opened over `count` commits once the window has appeared (appearing closes a card).
    private func hosted(_ r: FilesPanelFixture, count: Int = 3, at: Int = 0, open: Bool = true) -> (NSHostingView<AnyView>, GithubCommitWindow?) {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: AnyView(MainWindow(model: r.conversation.reading, channel: r.channel).environment(r.opener).environment(r.github).environment(\.columnsStore, .own())))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1400, height: 800), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.makeKeyAndOrderFront(nil)
        windows.append(window)
        settle(hosting)
        guard open else { return (hosting, nil) }
        let card = GithubCommitWindow(commits: commits(count), index: at, page: URL(string: "https://github.com/o/demo"), place: r.githubPlace, opener: r.opener, setting: { true })
        r.github.viewer.open(commit: card)
        settle(hosting)
        return (hosting, card)
    }

    private func settle(_ hosting: NSView, _ seconds: Double = 0.3) {
        RunLoop.main.run(until: Date().addingTimeInterval(seconds))
        hosting.layoutSubtreeIfNeeded()
    }

    private func picture(_ hosting: NSView) throws -> Data {
        settle(hosting, 0.1)
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        return try XCTUnwrap(rep.tiffRepresentation)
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

    func testACommitCardCountsAsACardOverTheWindowAndIsDrawnOverIt() throws {
        let r = FilesPanelFixture(panelsServed: ["files", "github", "commit"])
        let (hosting, _) = hosted(r, open: false)
        let before = try picture(hosting)
        let card = GithubCommitWindow(commits: commits(2), index: 0, page: nil, place: r.githubPlace, opener: r.opener, setting: { true })
        r.github.viewer.open(commit: card)
        XCTAssertTrue(r.github.viewer.isOpen)
        XCTAssertNil(r.github.viewer.shown, "no issue: the commit alone is open")
        XCTAssertNotEqual(before, try picture(hosting), "the card is over the window")
        r.github.viewer.close()
        XCTAssertEqual(before, try picture(hosting), "after Close the window is as it was")
    }

    /// The card's X: 12 points from the card's right edge (8 from the window's), level with the middle of the 44 point title row under the 32 point title bar.
    func testTheXAtTheCardsTopRightClosesTheCommitCardAndItsRequest() throws {
        let r = FilesPanelFixture(panelsServed: ["files", "github", "commit"])
        let (hosting, _) = hosted(r)
        let window = try XCTUnwrap(hosting.window)
        XCTAssertTrue(wait { self.requests(r) == 1 }, "the commit is asked")
        let prompt = r.answer(request: 1, panel: "commit")
        let location = hosting.convert(NSPoint(x: 1400 - 8 - 12 - 15, y: hosting.isFlipped ? 32 + 22 : hosting.bounds.height - 32 - 22), to: nil)
        for (n, type) in [NSEvent.EventType.leftMouseDown, .leftMouseUp].enumerated() {
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                         windowNumber: window.windowNumber, context: nil, eventNumber: n + 1, clickCount: 1, pressure: 1))
            window.sendEvent(event)
        }
        XCTAssertFalse(r.github.viewer.isOpen, "the X closes the card")
        r.github.sweep()
        XCTAssertTrue(wait { r.log.deleted.contains { $0.1.contains(prompt) } }, "the X is a closing: the request is deleted with its answer")
    }

    func testTheKeysMoveAndEscClosesTheCardAndItsRequest() throws {
        let r = FilesPanelFixture(panelsServed: ["files", "github", "commit"])
        let (hosting, card) = hosted(r)
        let opened = try XCTUnwrap(card)
        let window = try XCTUnwrap(hosting.window)
        XCTAssertTrue(wait { self.requests(r) == 1 }, "the commit is asked")
        try press(window, keyCode: 124, String(UnicodeScalar(NSRightArrowFunctionKey)!))
        XCTAssertEqual(opened.position, "2 of 3", "Right")
        XCTAssertTrue(wait { self.requests(r) == 2 }, "and the commit moved to is asked")
        try press(window, keyCode: 123, String(UnicodeScalar(NSLeftArrowFunctionKey)!))
        XCTAssertEqual(opened.position, "1 of 3", "Left")
        try press(window, keyCode: 123, String(UnicodeScalar(NSLeftArrowFunctionKey)!))
        XCTAssertEqual(opened.position, "1 of 3", "Left on the first stays")
        let prompt = r.answer(request: 3, panel: "commit")
        try press(window, keyCode: 53, "\u{1b}")
        XCTAssertNil(r.github.viewer.commit, "Esc closes the card")
        r.github.sweep()
        XCTAssertTrue(wait { r.log.deleted.contains { $0.1.contains(prompt) } }, "Esc is a closing: the request of the last move is deleted with its answer")
    }

    func testAMainWindowThatAppearsAgainDrawsNoCommitCardOverItsOwnChannel() throws {
        let r = FilesPanelFixture(panelsServed: ["files", "github", "commit"])
        let card = GithubCommitWindow(commits: commits(2), index: 0, page: nil, place: r.githubPlace, opener: r.opener, setting: { true })
        r.github.viewer.open(commit: card) // the model outlives the window: the card was up when it closed
        let (hosting, _) = hosted(r, open: false)
        settle(hosting)
        XCTAssertNil(r.github.viewer.commit)
        XCTAssertFalse(r.github.viewer.isOpen)
    }

    func testAChannelChangeClosesTheCommitCard() throws {
        let sample = Samples.model()
        var model = sample.model
        let r = FilesPanelFixture(panelsServed: ["files", "github", "commit"])
        _ = NSApplication.shared
        PardnerFonts.register()
        let other = Data(repeating: 0x4F, count: 32)
        let store = ColumnsStore.own()
        let hosting = NSHostingView(rootView: AnyView(MainWindow(model: model, channel: other).environment(r.opener).environment(r.github).environment(\.columnsStore, store)))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1400, height: 800), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        windows.append(window)
        settle(hosting)
        r.github.viewer.open(commit: GithubCommitWindow(commits: commits(2), index: 0, page: nil, place: r.githubPlace, opener: r.opener, setting: { true }))
        settle(hosting)
        XCTAssertNotNil(r.github.viewer.commit, "the card stays while the channel does")
        model.take(view: .object([
            "do": .string("message"), "position": .number(500), "channel": .bytes(other), "sender": .bytes(Samples.alice), "name": .bytes(Data(repeating: 0x55, count: 16)),
            "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_763_600_000_000), "kind": .number(1), "to": .null, "blobs": .array([]), "files": .array([]), "re": .null,
            "text": .string("{\"markdown\":\"hello\"}"), "again": .bool(false),
        ]))
        hosting.rootView = AnyView(MainWindow(model: model, channel: other).environment(r.opener).environment(r.github).environment(\.columnsStore, store))
        XCTAssertTrue(wait { r.github.viewer.commit == nil }, "the channel on screen changed: no card over the new one")
    }

    func testTheCardDrawsTheCommitReadAndItsDiffRows() throws {
        let r = FilesPanelFixture(panelsServed: ["files", "github", "commit"])
        let (hosting, card) = hosted(r)
        let opened = try XCTUnwrap(card)
        XCTAssertTrue(wait { self.requests(r) == 1 })
        let waiting = try picture(hosting)
        let file = #"{"path":"a.txt","status":"M","added":1,"removed":1,"binary":false,"hunks":"@@ -1 +1 @@\n-   7 apples\n+   8 apples","cut":false}"#
        r.log.blobs = [.file(Data(#"{"sha":"\#(Self.hash(0))","parents":["\#(Self.hash(1))"],"author":"Ada","authorDate":"2026-12-03T11:00:00Z","committer":"Ada","committerDate":"2026-12-03T11:00:00Z","message":"Fix the thing","messageCut":false,"files":[\#(file)],"filesCut":false}"#.utf8))]
        r.answer(request: 1, panel: "commit")
        XCTAssertTrue(wait { opened.detail != nil }, "the answer is read by the card's own task")
        XCTAssertNotEqual(waiting, try picture(hosting), "the commit's message and its diff replace the wait")
    }
}
