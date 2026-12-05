// A board row at the narrowest column (sessions board design 2, "A row"): with the thread panel open at the window's least width the centre column is `Columns.conversationLeast`, less the
// list's 12 point padding on each side. The chip and the buttons stay whole inside it, read from the drawn pixels, and at the width of a default window the row
// keeps the prototype's time column.
import AppKit
import Conversation
import DesignSystem
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class SessionRowFitTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_764_000_000)
    private var windows: [NSWindow] = []

    override func tearDown() {
        windows.forEach { $0.close() }
        windows = []
    }

    private func show<V: View>(_ view: V, width: CGFloat, height: CGFloat = 56) -> NSHostingView<V> {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: view)
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: height), styleMask: [.titled], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: .aqua)
        window.isReleasedWhenClosed = false
        window.contentView = hosting
        window.makeKeyAndOrderFront(nil)
        windows.append(window)
        RunLoop.main.run(until: Date().addingTimeInterval(0.4))
        hosting.layoutSubtreeIfNeeded()
        return hosting
    }

    private func row(_ choose: (SessionsBoard) -> SessionsBoard.Row) -> (SessionsBoard.Row, ReadingModel) {
        let sample = Samples.board(now: now)
        return (choose(SessionsBoard(model: sample.model, channels: sample.channels, done: Set(sample.channels), floors: [:], now: now)), sample.model)
    }

    /// A session waiting on a `!command`'s confirmation (the sample board holds none): its one row.
    private func shellRow() -> (SessionsBoard.Row, ReadingModel) {
        var model = ReadingModel()
        let (channel, alice, bot) = (Data(repeating: 0x41, count: 32), Data(repeating: 2, count: 32), Data(repeating: 3, count: 32))
        var position = 0
        @discardableResult
        func put(_ kind: Int, _ sender: Data, _ body: [String: Any], to: Data? = nil, re: MessageRef? = nil, ago: Double) -> MessageRef {
            position += 1
            let name = Data(repeating: UInt8(position), count: 16)
            var fields = body
            let thread = (fields.removeValue(forKey: "thread") as? String).flatMap(MessageRef.init(id:)) // the header's, not the body's
            let text = String(decoding: try! JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys]), as: UTF8.self)
            model.take(view: .object([
                "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(channel), "sender": .bytes(sender),
                "name": .bytes(name), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number((now.timeIntervalSince1970 - ago) * 1000),
                "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array([]),
                "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
                "thread": thread.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
                "text": .string(text), "again": .bool(false),
            ]))
            return MessageRef(device: sender, name: name)
        }
        let root = put(2, alice, ["text": "Run the checks"], to: bot, ago: 130)
        put(3, bot, [:], re: root, ago: 120)
        put(9, bot, ["thread": root.hex, "request": ["type": "shell", "command": "npm run check", "folder": "/work"], "title": "Waiting"], re: root, ago: 60)
        let board = SessionsBoard(model: model, channels: [channel], done: [channel], floors: [:], now: now)
        return (board.waiting[0], model)
    }

    private func actions(answers: [String]) -> SessionRowActions {
        var actions = SessionRowActions(open: {})
        if answers.count == 2 {
            actions.answers = { SessionRowActions.Answers(primary: RequestControl(title: answers[0], enabled: true), secondary: RequestControl(title: answers[1], enabled: true), sending: false, plain: true) }
        }
        actions.stop = {}
        return actions
    }

    private enum Ink { case ground, chip, brand, other }

    /// A token as the aqua appearance of the test's window resolves it, in sRGB.
    private func resolved(_ color: Color) throws -> NSColor {
        var resolved: NSColor?
        try XCTUnwrap(NSAppearance(named: .aqua)).performAsCurrentDrawingAppearance { resolved = NSColor(color).usingColorSpace(.sRGB) }
        return try XCTUnwrap(resolved)
    }

    /// What a pixel of a row is, against the tokens the row draws on: the ground (`bg`), the chip's own ground (`agent-soft` for the approval chips of these rows) and the Allow or Run button's
    /// `brand`. A pixel is a token's when it lies within `tolerance` of it in sRGB (the sum of the three channels' differences, 0 to 3): the window's bitmap shifts a token a little and text
    /// edges blend into it. Anything else is text or a border.
    private func ink(_ c: NSColor?, grounds: (ground: NSColor, chip: NSColor, brand: NSColor), tolerance: CGFloat = 0.12) -> Ink {
        guard let c = c?.usingColorSpace(.sRGB) else { return .ground }
        func distance(_ token: NSColor) -> CGFloat {
            abs(c.redComponent - token.redComponent) + abs(c.greenComponent - token.greenComponent) + abs(c.blueComponent - token.blueComponent)
        }
        let nearest = [(Ink.ground, distance(grounds.ground)), (.chip, distance(grounds.chip)), (.brand, distance(grounds.brand))].min { $0.1 < $1.1 }!
        return nearest.1 <= tolerance ? nearest.0 : .other
    }

    /// A row drawn at the least centre column with the panel open: where its chip ends, where its first button starts and where its last ink stands, in points.
    private func picture(_ row: SessionsBoard.Row, _ model: ReadingModel, answers: [String]) throws -> (chipRight: Int, buttonLeft: Int, rightmost: Int, width: Int) {
        let width = Columns.conversationLeast - 24
        let look = SessionRowLook(model: model, icons: [:], now: now)
        let hosting = show(SessionRowView(row: row, compact: true, actions: actions(answers: answers), look: look).frame(width: width, height: 56).background(PardnerColor.bg), width: width)
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        let scale = CGFloat(rep.pixelsWide) / width
        // 5 points under the chip's top edge is inside its straight edge, which no glyph reaches; 28 is the buttons' middle.
        let top = Int(19 * scale), middle = Int(28 * scale)
        var chipRight = -1, buttonLeft = -1, rightmost = -1
        let grounds = (ground: try resolved(PardnerColor.bg), chip: try resolved(PardnerColor.agentSoft), brand: try resolved(PardnerColor.brand))
        func inkAt(_ x: Int, _ y: Int) -> Ink { ink(rep.colorAt(x: x, y: y), grounds: grounds) }
        for x in 0..<rep.pixelsWide {
            if inkAt(x, top) == .chip { chipRight = x }
            if inkAt(x, middle) != .ground { rightmost = x }
        }
        // The first button's left edge: the first ink of the buttons' middle line after the chip's own edge. At this width the detail does not fit, so the icon (bordered, no brand ground) is
        // the first button, where Allow or Run was (#358).
        var x = chipRight + 1
        while x < rep.pixelsWide, inkAt(x, middle) != .ground { x += 1 }
        while x < rep.pixelsWide, inkAt(x, middle) == .ground { x += 1 }
        if x < rep.pixelsWide { buttonLeft = x }
        return (Int(CGFloat(chipRight) / scale), Int(CGFloat(buttonLeft) / scale), Int(CGFloat(rightmost) / scale), Int(width))
    }

    func testTheChipAndTheButtonsStayWholeInTheLeastCentreColumnWithThePanelOpen() throws {
        for (name, answers) in [("permission", ["Allow", "Deny"]), ("shell", ["Run", "Don’t run"])] {
            let (row, model) = name == "shell" ? shellRow() : row({ $0.waiting[0] })
            if name == "shell" { guard case .shell? = row.kind else { return XCTFail("the shell case draws a shell row") } }
            let p = try picture(row, model, answers: answers)
            XCTAssertGreaterThan(p.chipRight, 0, "\(name): the chip is drawn")
            XCTAssertGreaterThanOrEqual(p.buttonLeft - p.chipRight, 8, "\(name): the first button starts clear of the chip's end, not over it (chip ends \(p.chipRight), button \(p.buttonLeft))")
            XCTAssertLessThanOrEqual(p.rightmost, p.width - 8, "\(name): the Stop square ends inside the row's padding")
            XCTAssertGreaterThanOrEqual(p.rightmost, p.width - 16, "\(name): the Stop square is drawn at the row's right end (\(p.rightmost) of \(p.width))")
        }
    }

    func testTheTimeGivesWayBelowItsWidthAndStaysAbove() {
        XCTAssertEqual(SessionRowView.timeLeast(compact: true), 594)
        XCTAssertEqual(SessionRowView.timeLeast(compact: false), 664)
        // A default window with the panel open: 1440 less the sidebar, the panel and two dividers, less the list's padding.
        XCTAssertGreaterThanOrEqual(1440 - Columns.sidebarDefault - Columns.panelDefault - 2 - 24, SessionRowView.timeLeast(compact: true))
        XCTAssertLessThan(Columns.conversationLeast - 24, SessionRowView.timeLeast(compact: true))
    }

    /// Whether the muted ink of the time shows in `x`, over the row's height (the buttons' column is empty on an ended row).
    private func hasInk(_ hosting: NSView, x: ClosedRange<Int>) throws -> Bool {
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        let scale = CGFloat(rep.pixelsWide) / hosting.bounds.width
        let ground = try XCTUnwrap(rep.colorAt(x: Int(CGFloat(x.lowerBound) * scale), y: 2))
        for px in Int(CGFloat(x.lowerBound) * scale)...Int(CGFloat(x.upperBound) * scale) {
            for py in Int(14 * scale)..<Int(42 * scale) where rep.colorAt(x: px, y: py) != ground { return true }
        }
        return false
    }

    func testTheTimeShowsAtANormalWidth() throws {
        let (ended, model) = row { $0.ended[0] }
        let look = SessionRowLook(model: model, icons: [:], now: now)
        // Compact, 606 wide: the chip ends before 296 at the latest, the time column is 130 wide before the 156 of the buttons, which end 12 from the right.
        let normal = show(SessionRowView(row: ended, compact: true, actions: SessionRowActions(open: {}), look: look).frame(width: 606, height: 56), width: 606)
        XCTAssertTrue(try hasInk(normal, x: 300...420), "the time shows in its column at 606 points")
    }
}
