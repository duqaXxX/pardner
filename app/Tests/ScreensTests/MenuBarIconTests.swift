// The menu bar icon's state (menu bar item design 2.1): waiting, then running, then idle, with a link that is not connected over all of them; the count is the sidebar's, the words say the state.
// No window: the state is a function of the link's light and the reading.
import Conversation
import Foundation
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class MenuBarIconTests: XCTestCase {
    private typealias State = MenuBarIcon.State

    private let one = Data(repeating: 0x11, count: 32), two = Data(repeating: 0x22, count: 32)

    private func permission(_ command: String) -> [String: Any] { ["type": "permission", "toolName": "Bash", "input": ["command": command]] }

    /// A deck with a session that waits in `one` and one that runs in `two`.
    private func busy() -> Deck {
        var deck = Deck()
        deck.waiting("alpha", permission("touch a.txt"), in: one, at: 0, asked: 10)
        let running = deck.prompt("beta", in: two, at: 1)
        deck.start(running, in: two, at: 2)
        return deck
    }

    func testAnIdleReadingIsIdle() {
        var deck = Deck()
        deck.ended("done", in: one, at: 0, answered: 30)
        XCTAssertEqual(State.of(light: .connected, reading: deck.model, paired: true), .idle)
        XCTAssertEqual(State.of(light: .connected, reading: ReadingModel(), paired: true), .idle, "no channel at all")
    }

    func testARunningSessionIsRunningAndTheCountIsTheSessionsThatRun() {
        var deck = Deck()
        let first = deck.prompt("a", in: one, at: 0)
        deck.start(first, in: one, at: 1)
        let second = deck.prompt("b", in: two, at: 2)
        deck.start(second, in: two, at: 3)
        XCTAssertEqual(State.of(light: .connected, reading: deck.model, paired: true), .running(2))
    }

    func testAPromptSentAndNotTakenRunsAsTheBoardsQueuedRowDoes() {
        var deck = Deck()
        deck.prompt("queued", in: one, at: 0)
        XCTAssertEqual(State.of(light: .connected, reading: deck.model, paired: true), .running(1))
    }

    func testWaitingComesBeforeRunningAndCountsTheSessionsThatWait() {
        let deck = busy()
        XCTAssertEqual(State.of(light: .connected, reading: deck.model, paired: true), .waiting(1), "a session waits and another runs: waiting wins, and the count is the waiting one")
    }

    func testASessionWithTwoOpenRequestsCountsOnce() {
        var deck = Deck()
        let root = deck.waiting("alpha", permission("touch a.txt"), in: one, at: 0, asked: 10)
        deck.request(permission("touch b.txt"), root: root, in: one, at: 11)
        XCTAssertEqual(State.of(light: .connected, reading: deck.model, paired: true), .waiting(1), "the sidebar's number counts sessions, not requests")
    }

    func testTheCountIsTheSidebarsWaitingTotal() {
        let board = Samples.board(now: Date())
        XCTAssertEqual(State.of(light: .connected, reading: board.model, paired: true), .waiting(SessionsBoard.waitingTotal(in: board.model)))
        XCTAssertEqual(SessionsBoard.waitingTotal(in: board.model), 3)
    }

    func testTheRunningTotalIsTheBoardsRunningGroupWithoutBuildingTheRows() {
        let now = Date()
        for reading in [Samples.board(now: now).model, Samples.model().model, busy().model] {
            let board = SessionsBoard(reading: reading, history: nil, now: now)
            XCTAssertEqual(SessionsBoard.runningTotal(in: reading), board.running.count)
        }
        var deck = busy()
        deck.prompt("queued", in: one, at: 100)
        let board = SessionsBoard(reading: deck.model, history: nil, now: Deck.at(200))
        XCTAssertEqual(SessionsBoard.runningTotal(in: deck.model), board.running.count)
        XCTAssertFalse(board.running.isEmpty)
    }

    func testAWordOrAPromptThatNeverRanIsNoRunningSession() {
        var deck = Deck()
        let unread = deck.prompt("unread", in: one, at: 0)
        deck.notRead(unread, in: one, at: 1)
        XCTAssertEqual(State.of(light: .connected, reading: deck.model, paired: true), .idle)
    }

    func testALinkThatIsNotConnectedIsNotConnectedWhateverTheReadingHolds() {
        let deck = busy()
        for light in [LinkLight.unreached, .otherKey, .ended] {
            XCTAssertEqual(State.of(light: light, reading: deck.model, paired: true), .notConnected, "\(light)")
        }
    }

    func testReconnectingKeepsTheStateOfTheReadingTheAppHolds() {
        XCTAssertEqual(State.of(light: .reconnecting, reading: busy().model, paired: true), .waiting(1))
        XCTAssertEqual(State.of(light: .reconnecting, reading: ReadingModel(), paired: true), .idle)
    }

    /// The icon follows the main window's gate (the review of unit U1, S1): outside the paired screen it says nothing of the conversation, whatever the link and the reading hold.
    func testAMacTheMainWindowShowsNoConversationOnIsNotConnectedWhateverTheReadingHolds() {
        let deck = busy()
        for light in [LinkLight.connected, .reconnecting, .unreached, .otherKey, .ended] {
            XCTAssertEqual(State.of(light: light, reading: deck.model, paired: false), .notConnected, "\(light)")
        }
        XCTAssertNil(State.of(light: .connected, reading: deck.model, paired: false).dot)
        XCTAssertNil(State.of(light: .connected, reading: deck.model, paired: false).count)
    }

    func testTheAccessibilityLabelSaysTheStateInWords() {
        XCTAssertEqual(State.waiting(2).words, "Pardner: 2 waiting for you")
        XCTAssertEqual(State.running(1).words, "Pardner: 1 running")
        XCTAssertEqual(State.idle.words, "Pardner: nothing waiting or running")
        XCTAssertEqual(State.notConnected.words, "Pardner: not connected")
    }

    /// The face, the dot and the count of each state (2.1): only waiting has a count, waiting and running a dot, and a link that is not connected the idle face, dimmed.
    func testEachStateHasItsFaceItsDotAndItsCount() {
        XCTAssertEqual(State.waiting(3).face, .open)
        XCTAssertEqual(State.running(3).face, .dots)
        XCTAssertEqual(State.idle.face, .closed)
        XCTAssertEqual(State.notConnected.face, .closed)
        XCTAssertEqual(State.waiting(3).dot, .waiting)
        XCTAssertEqual(State.running(3).dot, .running)
        XCTAssertNil(State.idle.dot)
        XCTAssertNil(State.notConnected.dot)
        XCTAssertEqual(State.waiting(3).count, 3)
        XCTAssertNil(State.running(3).count)
        XCTAssertNil(State.idle.count)
        XCTAssertNil(State.notConnected.count)
        XCTAssertTrue(State.notConnected.dimmed)
        XCTAssertFalse(State.idle.dimmed)
    }

    private func hex(_ c: NSColor) -> String {
        let c = c.usingColorSpace(.sRGB)!
        return String(format: "%02X%02X%02X", Int(round(c.redComponent * 255)), Int(round(c.greenComponent * 255)), Int(round(c.blueComponent * 255)))
    }

    /// The dot follows the bar's look: the dark value on a dark bar.
    func testTheDotsColourFollowsTheBarsLook() {
        XCTAssertEqual(hex(MenuBarIcon.Dot.waiting.color(dark: false)), "A9321F")
        XCTAssertEqual(hex(MenuBarIcon.Dot.waiting.color(dark: true)), "EE8B7A")
        XCTAssertEqual(hex(MenuBarIcon.Dot.running.color(dark: false)), "2A56A6")
        XCTAssertEqual(hex(MenuBarIcon.Dot.running.color(dark: true)), "7FA9F0")
    }

    /// The dot is inside the image, 3 points after the 18 point mascot and 7 wide (the menu bar drew no `Circle` of the label), in the colour of the bar's look the image is drawn in; the mascot's ink follows it too.
    /// Pixels are compared with a swatch drawn into a bitmap of the same kind, so that the bitmap's colour space does not enter the comparison.
    func testTheDotIsDrawnInTheImageInTheBarsLook() throws {
        func render(width: CGFloat, height: CGFloat, _ name: NSAppearance.Name, _ draw: (NSRect) -> Void) throws -> NSBitmapImageRep {
            let rep = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(width) * 2, pixelsHigh: Int(height) * 2, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
                                                     isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
            try XCTUnwrap(NSAppearance(named: name)).performAsCurrentDrawingAppearance {
                NSGraphicsContext.saveGraphicsState()
                NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
                draw(NSRect(x: 0, y: 0, width: rep.pixelsWide, height: rep.pixelsHigh))
                NSGraphicsContext.restoreGraphicsState()
            }
            return rep
        }
        func swatch(_ color: NSColor) throws -> String {
            let rep = try render(width: 1, height: 1, .aqua) { rect in color.setFill(); rect.fill() }
            return hex(try XCTUnwrap(rep.colorAt(x: 0, y: 0)))
        }
        let image = MenuBarMascot.image(.dots, dimmed: false, dot: .running)
        XCTAssertFalse(image.isTemplate, "a template would draw the dot in the mascot's one colour")
        XCTAssertEqual(image.size, NSSize(width: 28, height: 18))
        XCTAssertEqual(MenuBarMascot.image(.closed, dimmed: false).size, NSSize(width: 18, height: 18), "no dot, no room for one")
        for (name, dark) in [(NSAppearance.Name.aqua, false), (.darkAqua, true)] {
            let rep = try render(width: 28, height: 18, name) { image.draw(in: $0) }
            // The dot's centre, at 24.5 and 9 points, in pixels (two to a point).
            let centre = try XCTUnwrap(rep.colorAt(x: 49, y: 18))
            XCTAssertEqual(hex(centre), try swatch(MenuBarIcon.Dot.running.color(dark: dark)), "the running dot on a \(dark ? "dark" : "light") bar")
            // Every opaque pixel of the mascot's 18 points is its ink.
            var inks: Set<String> = []
            for y in 0..<rep.pixelsHigh { for x in 0..<36 { if let c = rep.colorAt(x: x, y: y), c.alphaComponent > 0.99 { inks.insert(hex(c)) } } }
            XCTAssertEqual(inks, [try swatch(dark ? .white : .black)], "the mascot's ink on a \(dark ? "dark" : "light") bar")
        }
    }

    /// The mascot the menu bar draws: 18 points, a face of its own for each state, and fainter when dimmed.
    func testTheMascotIsEighteenPointsWithAFaceForEachStateAndFainterWhenDimmed() throws {
        func bitmap(_ face: MenuBarIcon.Face, dimmed: Bool = false) throws -> NSBitmapImageRep {
            let image = MenuBarMascot.image(face, dimmed: dimmed)
            XCTAssertEqual(image.size, NSSize(width: 18, height: 18))
            let cg = try XCTUnwrap(image.cgImage(forProposedRect: nil, context: nil, hints: nil))
            return NSBitmapImageRep(cgImage: cg)
        }
        func ink(_ rep: NSBitmapImageRep) -> Double {
            var total = 0.0
            for y in 0..<rep.pixelsHigh { for x in 0..<rep.pixelsWide { total += Double(rep.colorAt(x: x, y: y)?.alphaComponent ?? 0) } }
            return total
        }
        let open = try bitmap(.open), dots = try bitmap(.dots), closed = try bitmap(.closed)
        XCTAssertNotEqual(open.tiffRepresentation, dots.tiffRepresentation)
        XCTAssertNotEqual(open.tiffRepresentation, closed.tiffRepresentation)
        XCTAssertNotEqual(dots.tiffRepresentation, closed.tiffRepresentation)
        XCTAssertGreaterThan(ink(closed), 20, "the bubble and the hat are drawn")
        XCTAssertLessThan(ink(try bitmap(.closed, dimmed: true)), ink(closed) * 0.6, "not connected is the idle face, dimmed")
    }

    /// Dimmed is the whole mascot at 0.4 (C1): a transparency layer, so that the overlaps do not stack and a cut-out is clear, not 40% erased. The open face's left eye is at (7, 10) of the 18 point image.
    func testTheCutOutsOfTheDimmedMascotAreClear() throws {
        func alpha(dimmed: Bool, x: Int, y: Int) throws -> CGFloat {
            let cg = try XCTUnwrap(MenuBarMascot.image(.open, dimmed: dimmed).cgImage(forProposedRect: nil, context: nil, hints: nil))
            return try XCTUnwrap(NSBitmapImageRep(cgImage: cg).colorAt(x: x, y: y)).alphaComponent
        }
        XCTAssertEqual(try alpha(dimmed: false, x: 7, y: 10), 0, accuracy: 0.01, "the eye is cut out of the mascot")
        XCTAssertEqual(try alpha(dimmed: true, x: 7, y: 10), 0, accuracy: 0.01, "and out of the dimmed one")
        let cg = try XCTUnwrap(MenuBarMascot.image(.open, dimmed: true).cgImage(forProposedRect: nil, context: nil, hints: nil))
        let rep = NSBitmapImageRep(cgImage: cg)
        var most: CGFloat = 0
        for y in 0..<rep.pixelsHigh { for x in 0..<rep.pixelsWide { most = max(most, rep.colorAt(x: x, y: y)?.alphaComponent ?? 0) } }
        XCTAssertEqual(most, 0.4, accuracy: 0.02, "the bubble and the hat overlap, and no pixel is stronger than the dimmed strength")
    }

    /// The label asks for an image at every delivery: the same image comes back.
    func testTheMascotsImagesAreBuiltOnce() {
        for face in [MenuBarIcon.Face.open, .dots, .closed] {
            for dimmed in [false, true] {
                for dot in [nil, MenuBarIcon.Dot.waiting, .running] { XCTAssertTrue(MenuBarMascot.image(face, dimmed: dimmed, dot: dot) === MenuBarMascot.image(face, dimmed: dimmed, dot: dot)) }
            }
        }
        XCTAssertFalse(MenuBarMascot.image(.open, dimmed: false) === MenuBarMascot.image(.open, dimmed: true))
        XCTAssertFalse(MenuBarMascot.image(.open, dimmed: false) === MenuBarMascot.image(.open, dimmed: false, dot: .waiting))
    }

    /// `NSImage.h`: a drawing handler "may be invoked whenever and on whatever thread the image itself is drawn on". A handler that carries the main actor's check traps there (the review of unit U1, R1).
    func testTheMascotDrawsOffTheMainThread() {
        let image = MenuBarMascot.image(.closed, dimmed: true)
        let drawn = expectation(description: "drawn on a background thread")
        DispatchQueue.global().async {
            XCTAssertNotNil(image.cgImage(forProposedRect: nil, context: nil, hints: nil))
            drawn.fulfill()
        }
        wait(for: [drawn], timeout: 10)
    }
}
