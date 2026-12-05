// A click anywhere on a board row opens its thread (sessions board design 2, "A row"), the answer buttons and Stop keeping their own clicks. The row is hosted in a window of its own and
// clicked through the window's event path, at the places its parts are drawn: the icon, the line under the title, the chip, the time, and the gaps between them; the buttons at the frames
// SwiftUI gives their focus proxies.
import AppKit
import Conversation
import DesignSystem
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class SessionRowClickTests: XCTestCase {
    private final class Counts {
        var opened = 0, primary = 0, secondary = 0, stopped = 0
    }

    private let now = Date(timeIntervalSince1970: 1_764_000_000)
    private var window: NSWindow?

    override func tearDown() {
        window?.close()
        window = nil
    }

    private func host(_ row: SessionsBoard.Row, model: ReadingModel, compact: Bool, actions: SessionRowActions, width: CGFloat = 900) -> NSHostingView<some View> {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: SessionRowView(row: row, compact: compact, actions: actions, look: SessionRowLook(model: model, icons: [:], now: now)).frame(width: width, height: 56))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: 56), styleMask: [.titled], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = hosting
        window.makeKeyAndOrderFront(nil)
        self.window = window
        FocusProxies.settle(hosting)
        return hosting
    }

    private func click(_ hosting: NSView, at point: CGPoint) {
        let window = hosting.window!
        let location = hosting.convert(NSPoint(x: point.x, y: hosting.isFlipped ? point.y : hosting.bounds.height - point.y), to: nil)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                           windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
            window.sendEvent(event)
        }
    }

    private func actions(_ counts: Counts, answers: Bool = false, stop: Bool = false) -> SessionRowActions {
        var actions = SessionRowActions(open: { counts.opened += 1 })
        if answers {
            actions.answers = { SessionRowActions.Answers(primary: RequestControl(title: "Allow", enabled: true), secondary: RequestControl(title: "Deny", enabled: true), sending: false, plain: true) }
            actions.answer = { if $0 { counts.primary += 1 } else { counts.secondary += 1 } }
        }
        if stop { actions.stop = { counts.stopped += 1 } }
        return actions
    }

    private func board() -> (SessionsBoard, ReadingModel) {
        let sample = Samples.board(now: now)
        return (SessionsBoard(model: sample.model, channels: sample.channels, done: Set(sample.channels), floors: [:], now: now), sample.model)
    }

    /// The columns of an ended row at 900 points, from the layout: padding 12, icon 16, spacing 12; at the right the buttons (206 or 156), the time (150 or 130) and the chip.
    func testAClickOnAnyDrawnPartOfARowOpensItsThread() throws {
        for compact in [false, true] {
            let (board, model) = board()
            let row = try XCTUnwrap(board.ended.first)
            let counts = Counts()
            let hosting = host(row, model: model, compact: compact, actions: actions(counts))
            let timeRight: CGFloat = 900 - 12 - (compact ? 156 : 206) - 12
            let chipRight = timeRight - (compact ? 130 : 150) - 12
            var missed: [String] = []
            for (name, point) in [("blank of the title block", CGPoint(x: 450, y: 28)), ("icon", CGPoint(x: 20, y: 28)), ("channel name under the title", CGPoint(x: 52, y: 38)),
                                  ("chip", CGPoint(x: chipRight - 20, y: 28)), ("time", CGPoint(x: timeRight - 15, y: 28)), ("empty buttons column", CGPoint(x: 850, y: 28)),
                                  ("row's top padding", CGPoint(x: chipRight - 20, y: 2))] {
                let before = counts.opened
                click(hosting, at: point)
                if counts.opened != before + 1 { missed.append(name) }
            }
            XCTAssertEqual(missed, [], "a click on these parts of the row (compact \(compact)) did not open the thread")
        }
    }

    func testStopAndTheAnswerButtonsTakeTheirOwnClicksAndOpenNothing() throws {
        let (board, model) = board()
        let row = try XCTUnwrap(board.waiting.first)
        for compact in [false, true] {
            let counts = Counts()
            let hosting = host(row, model: model, compact: compact, actions: actions(counts, answers: true, stop: true))
            // The column's buttons, left to right: Allow, Deny, Stop. The row's own button and the title lie left of the column.
            let column = FocusProxies.controls(in: hosting).filter { $0.minX >= 900 - 12 - (compact ? 156 : 206) }.sorted { $0.minX < $1.minX }
            XCTAssertEqual(column.count, 3, "Allow, Deny and Stop (compact \(compact))")
            guard column.count == 3 else { continue }
            click(hosting, at: CGPoint(x: column[2].midX, y: column[2].midY))
            XCTAssertEqual([counts.stopped, counts.opened], [1, 0], "Stop (compact \(compact)) took its click alone")
            click(hosting, at: CGPoint(x: column[0].midX, y: column[0].midY))
            click(hosting, at: CGPoint(x: column[1].midX, y: column[1].midY))
            XCTAssertEqual([counts.primary, counts.secondary, counts.opened], [1, 1, 0], "Allow and Deny (compact \(compact)) took their clicks alone")
        }
    }
}
