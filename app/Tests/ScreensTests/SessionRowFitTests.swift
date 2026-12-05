// A board row at the narrowest column (revision spec, C and E): with the thread panel open at the window's least width the centre column is `Columns.conversationLeast`, less the list's 12 point padding on
// each side. The answer buttons and Stop stay whole, the time column is the 72 points the spec gives it and the last on the right, and what gives way is the title block. Read from the frames SwiftUI gives
// the controls, which a window shows exactly (the buttons are 28 high, the time column is the owner's specification), never from a scan of pixels.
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
            actions.answers = { SessionRowActions.Answers(primary: RequestControl(title: answers[0], enabled: true), secondary: RequestControl(title: answers[1], enabled: true), sending: false) }
        }
        actions.stop = {}
        return actions
    }

    /// The row hosted at `width`: the frames of its controls, from the top left.
    private func controls(_ row: SessionsBoard.Row, _ model: ReadingModel, answers: [String], compact: Bool, width: CGFloat) -> [CGRect] {
        let look = SessionRowLook(model: model, icons: [:], now: now)
        let hosting = show(SessionRowView(row: row, compact: compact, actions: actions(answers: answers), look: look).frame(width: width, height: 56).background(PardnerColor.bg), width: width)
        FocusProxies.settle(hosting)
        return FocusProxies.controls(in: hosting)
    }

    func testTheButtonsEndWhereTheTimeColumnBeginsAndTheTitleGivesWayAtEveryWidth() throws {
        let least = Columns.conversationLeast - 24
        for (name, answers) in [("permission", ["Allow", "Deny"]), ("shell", ["Run", "Don’t run"])] {
            let (row, model) = name == "shell" ? shellRow() : row({ $0.waiting[0] })
            if name == "shell" { guard case .shell? = row.kind else { return XCTFail("the shell case draws a shell row") } }
            for (compact, width) in [(true, least), (false, 900)] {
                let frames = controls(row, model, answers: answers, compact: compact, width: width)
                let column = frames.filter { abs($0.height - 28) < 1 }.sorted { $0.minX < $1.minX }
                let label = "\(name), compact \(compact)"
                XCTAssertEqual(column.count, 3, "\(label): \(answers[0]), \(answers[1]) and Stop")
                guard column.count == 3 else { continue }
                // The row's 12 points of padding, then the 72 point time column, then the gap (12, or 8 with the panel open): the last button ends there, whatever the width.
                XCTAssertEqual(column[2].maxX, width - 12 - SessionRowView.timeWidth - (compact ? 8 : 12), accuracy: 1, "\(label): the buttons end before the time column")
                if compact { XCTAssertEqual(column[2].width, 28, "\(label): Stop is the icon alone") }
                XCTAssertTrue(zip(column, column.dropFirst()).allSatisfy { $0.maxX <= $1.minX }, "\(label): the buttons do not overlap")
                let title = try XCTUnwrap(frames.filter { $0.height > 19 && $0.height < 24 }.min { $0.minX < $1.minX }, "\(label): the title")
                XCTAssertLessThanOrEqual(title.maxX, column[0].minX, "\(label): the title block gave way, not the buttons")
            }
        }
    }

    /// Stop's look (revision spec, F): 28 high everywhere; with the panel open the icon alone, 28 by 28.
    func testStopIs28HighAndTheIconAloneWithThePanelOpen() {
        let full = NSHostingView(rootView: SessionStopButton(enabled: true) {}).fittingSize
        let icon = NSHostingView(rootView: SessionStopButton(compact: true, enabled: true) {}).fittingSize
        XCTAssertEqual(full.height, 28)
        XCTAssertGreaterThan(full.width, 28, "the square and the word")
        XCTAssertEqual(icon, CGSize(width: 28, height: 28))
    }

    /// A pixel of the hosted row, 0 to 255 for red, green and blue.
    private func pixel(_ hosting: NSView, at point: CGPoint) throws -> [Int] {
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        let scale = CGFloat(rep.pixelsWide) / hosting.bounds.width
        let c = try XCTUnwrap(rep.colorAt(x: Int(point.x * scale), y: Int(point.y * scale))?.usingColorSpace(.sRGB))
        return [c.redComponent, c.greenComponent, c.blueComponent].map { Int(round($0 * 255)) }
    }

    /// An ended row with a reply not read draws a dot of 7 points in the brand colour before its title, on the title's line; a row read draws none there (revision spec, C).
    func testAnUnreadRowDrawsTheBrandDotBeforeItsTitleAndARowReadDoesNot() throws {
        let sample = Samples.board(now: now)
        let marks = ReadMarks(store: nil) { Date(timeIntervalSince1970: 1) }
        func ended(_ marks: ReadMarks?) -> SessionsBoard.Row {
            SessionsBoard(model: sample.model, channels: sample.channels, done: Set(sample.channels), floors: [:], now: now, readMarks: marks).ended[0]
        }
        let unread = ended(marks), read = ended(nil)
        XCTAssertTrue(unread.unread)
        XCTAssertFalse(read.unread)
        // The row is 48 high, centred in the 56 of the window: the title's line is its first 20 points of the 37 the two lines take, 5.5 under the row's top; the dot is after the 12 of padding, the 16 point icon and the gap.
        let dot = CGPoint(x: 12 + 16 + 12 + SessionRowView.dotSize / 2, y: 4 + 5.5 + 10)
        func look(_ row: SessionsBoard.Row) throws -> [Int] {
            let hosting = show(SessionRowView(row: row, compact: false, actions: SessionRowActions(open: {}), look: SessionRowLook(model: sample.model, icons: [:], now: now)).frame(width: 900, height: 56).background(PardnerColor.bg), width: 900)
            FocusProxies.settle(hosting)
            return try pixel(hosting, at: dot)
        }
        let brand = try look(unread), ground = try look(read)
        XCTAssertGreaterThan(zip(brand, ground).reduce(0) { $0 + abs($1.0 - $1.1) }, 150, "the dot stands where the title's text would have begun: \(brand) against the ground \(ground)")
        XCTAssertLessThan(brand[0], ground[0] - 40, "and it is blue, the brand colour: \(brand) against \(ground)")
    }
}
