// The menu bar panel (menu bar item design 2.2): 410 points wide, the rows scroll past a height of their own, and a click on a row asks the main window for its thread. Hosted off screen over the
// board's sample, which has more rows than the panel shows at once.
import AppKit
import Conversation
import DesignSystem
import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class MenuBarPanelTests: XCTestCase {
    private let board = Samples.board(now: Date())
    private var windows: [NSWindow] = []

    override func tearDown() {
        windows.forEach { $0.close() }
        windows = []
    }

    private func host(_ pairing: PairingModel) -> NSHostingView<AnyView> {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: AnyView(MenuBarPanel(pairing: pairing)))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 410, height: 900), styleMask: [.titled], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: .aqua)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.makeKeyAndOrderFront(nil)
        windows.append(window)
        return hosting
    }

    private func paired(_ reading: ReadingModel) -> PairingModel { PairingModel(phase: .paired, conversation: ConversationModel(reading: reading)) }

    private func click(_ hosting: NSView, at point: CGPoint, settle: Double = 0.05) throws {
        let window = try XCTUnwrap(hosting.window)
        let location = hosting.convert(NSPoint(x: point.x, y: hosting.isFlipped ? point.y : hosting.bounds.height - point.y), to: nil)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                         windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
            window.sendEvent(event)
        }
        RunLoop.main.run(until: Date().addingTimeInterval(settle))
    }

    /// Runs the main loop until `done`, at most `seconds`.
    @discardableResult
    private func wait(_ seconds: Double = 5, until done: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while !done() {
            if Date() >= end { return false }
            RunLoop.main.run(until: Date().addingTimeInterval(0.02))
        }
        return true
    }

    private func scrollViews(in view: NSView) -> [NSScrollView] {
        ((view as? NSScrollView).map { [$0] } ?? []) + view.subviews.flatMap { scrollViews(in: $0) }
    }

    func testThePanelIs410PointsWideAndItsRowsScrollPastTheirLeastHeight() throws {
        let hosting = host(paired(board.model))
        let rows = SessionsBoard(reading: board.model, history: nil, now: Date())
        XCTAssertEqual(rows.waiting.count + rows.running.count, 7)
        // Awaited: the list measures its rows after the first drawing, and takes their height up to its most.
        let scrolls = wait {
            hosting.layoutSubtreeIfNeeded()
            return scrollViews(in: hosting).contains { ($0.documentView?.frame.height ?? 0) > $0.contentSize.height + 1 }
        }
        XCTAssertTrue(scrolls, "seven rows and two headings are more than the list's most (\(MenuBarPanel.listMost)): the list scrolls")
        XCTAssertEqual(hosting.fittingSize.width, MenuBarPanel.width, "D4: the panel is 410 points wide")
        let list = try XCTUnwrap(scrollViews(in: hosting).first { ($0.documentView?.frame.height ?? 0) > $0.contentSize.height + 1 })
        XCTAssertEqual(list.contentSize.height, MenuBarPanel.listMost, accuracy: 1, "the list takes no more than its most")
    }

    func testAnEmptyPanelHasNoListAndSaysNothingWaits() throws {
        let hosting = host(paired(ReadingModel()))
        hosting.layoutSubtreeIfNeeded()
        XCTAssertEqual(hosting.fittingSize.width, MenuBarPanel.width)
        XCTAssertTrue(scrollViews(in: hosting).isEmpty, "no rows, no list")
        XCTAssertEqual(SessionsBoard(reading: ReadingModel(), history: nil, now: Date()).summary, "Nothing waiting, nothing running")
    }

    /// The first row is the session that waits longest: a click in the icon's place goes through to the row's own button, which asks the main window for its thread.
    func testAClickOnARowAsksTheMainWindowForItsThread() throws {
        let pairing = paired(board.model)
        let hosting = host(pairing)
        let first = try XCTUnwrap(SessionsBoard(reading: board.model, history: nil, now: Date()).waiting.first)
        wait { hosting.layoutSubtreeIfNeeded(); return !scrollViews(in: hosting).isEmpty }
        for y in stride(from: 40.0, to: 200.0, by: 6.0) {
            try click(hosting, at: CGPoint(x: 28, y: y))
            if pairing.navigation.pending != nil { break }
        }
        XCTAssertEqual(pairing.navigation.pending, Navigation.Opening(place: first.location), "the row's click asked for its thread, with its channel, and nothing more")
    }

    /// `#channel` on a panel row goes to the channel with the session's start revealed, as the board's does (the review of unit U1, C4). SwiftUI's accessibility tree is not built in a hosted test, so the button is found by clicking
    /// along the first row: a click on the row itself opens its thread alone, which this test clears, and the one on `#channel` asks for the channel.
    func testTheChannelOnARowAsksForTheChannelAndTheRowsClickForTheThreadAlone() throws {
        let pairing = paired(board.model)
        let hosting = host(pairing)
        wait { hosting.layoutSubtreeIfNeeded(); return !scrollViews(in: hosting).isEmpty }
        let first = try XCTUnwrap(SessionsBoard(reading: board.model, history: nil, now: Date()).waiting.first)
        var found: Navigation.Opening?
        search: for y in stride(from: 60.0, to: 130.0, by: 5.0) {
            for x in stride(from: 40.0, to: 400.0, by: 12.0) {
                try click(hosting, at: CGPoint(x: x, y: y), settle: 0.01)
                if let opening = pairing.navigation.pending {
                    if opening.inChannel { found = opening; break search }
                    XCTAssertEqual(opening, Navigation.Opening(place: first.location), "the row's own click asks for the thread alone")
                    pairing.navigation.pending = nil
                }
            }
        }
        XCTAssertEqual(found, Navigation.Opening(place: first.location, inChannel: true), "`#channel` goes to the channel at the session")
    }

    /// The panel follows the main window's gate (the review of unit U1, S1): outside the paired screen the conversation is not drawn, whatever the reading holds.
    func testOutsideThePairedScreenThePanelHoldsAStatusLineAndTheFooterOnly() throws {
        for phase in [PairingPhase.removed, .keysMissing] {
            let held = PairingModel(phase: phase, conversation: ConversationModel(reading: board.model))
            let empty = PairingModel(phase: phase, conversation: ConversationModel(reading: ReadingModel()))
            XCTAssertNotNil(MenuBarPanel.status(for: held.screen), "\(phase)")
            let hosting = host(held), bare = host(empty)
            hosting.layoutSubtreeIfNeeded()
            bare.layoutSubtreeIfNeeded()
            XCTAssertTrue(scrollViews(in: hosting).isEmpty, "no rows")
            XCTAssertEqual(hosting.fittingSize.height, bare.fittingSize.height, accuracy: 0.5, "nothing of the reading is drawn: no rows, no usage, no heading's summary")
            for y in stride(from: 30.0, to: 200.0, by: 6.0) { try click(hosting, at: CGPoint(x: 28, y: y), settle: 0.01) }
            XCTAssertNil(held.navigation.pending, "no row to click")
        }
    }

    func testTheStatusLineIsForEveryScreenButPaired() {
        XCTAssertNil(MenuBarPanel.status(for: .paired))
        for screen in [PairingModel.Screen.starting, .first, .form, .joinForm, .recoverForm, .recovery, .settingUp, .enrolling, .joining, .removed, .keysMissing, .putBack, .linkFaulted, .malformedStore, .newerStore, .needsNewPairing, .joinUnmade, .failed] {
            XCTAssertNotNil(MenuBarPanel.status(for: screen), "\(screen)")
        }
    }
}
