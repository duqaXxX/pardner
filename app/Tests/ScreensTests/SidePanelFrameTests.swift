// The three side panels share one frame (`SidePanelFrame`): switching between them, the selector and the close button stay where they are, and whatever the
// content holds, the panel takes the column's height. Pictures of the real panels over a stack that centres what does not fill it.
import AppKit
@testable import Conversation
import DesignSystem
import Foundation
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class SidePanelFrameTests: XCTestCase {
    private static let size = CGSize(width: 480, height: 420)

    private func rep(_ view: some View, size: CGSize = SidePanelFrameTests.size, dark: Bool = false) throws -> NSBitmapImageRep {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: AnyView(ZStack { Color.red; view }.frame(width: size.width, height: size.height)
            .font(PardnerFont.ui(size: 14, weight: .regular)).foregroundStyle(PardnerColor.text).environment(\.colorScheme, dark ? .dark : .light)))
        hosting.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        hosting.frame = NSRect(origin: .zero, size: size)
        hosting.layoutSubtreeIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        hosting.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        return rep
    }

    /// The pixels of a rectangle of the picture, in points from the top left.
    private func strip(_ rep: NSBitmapImageRep, _ rect: CGRect, width: CGFloat = SidePanelFrameTests.size.width) -> [UInt8] {
        let scale = CGFloat(rep.pixelsWide) / width
        var bytes: [UInt8] = []
        for y in Int(rect.minY * scale)..<Int(rect.maxY * scale) {
            for x in Int(rect.minX * scale)..<Int(rect.maxX * scale) {
                guard let c = rep.colorAt(x: x, y: y)?.usingColorSpace(.sRGB) else { continue }
                bytes += [c.redComponent, c.greenComponent, c.blueComponent].map { UInt8(($0 * 255).rounded()) }
            }
        }
        return bytes
    }

    private func isRed(_ rep: NSBitmapImageRep, x: CGFloat, y: CGFloat) -> Bool {
        let scale = CGFloat(rep.pixelsWide) / Self.size.width
        let c = rep.colorAt(x: Int(x * scale), y: Int(y * scale))?.usingColorSpace(.sRGB)
        return (c?.redComponent ?? 0) - (c?.greenComponent ?? 1) > 0.4
    }

    func testThePanelsHeaderRowIsInTheSamePlaceInAllThree() throws {
        var s = ScrollFixture()
        let root = s.put(2, s.alice, ["text": "start"], to: s.bot)
        s.put(3, s.bot, [:], re: root)
        let options: [SidePanel.Pick] = [.thread, .files, .github]
        let thread = ThreadPanel(model: s.model, icons: [:], thread: s.model.channels[s.channel]!.threads[root.hex]!, close: {}, selector: (options, .constant(.files)))
        let files = FilesPanel(bot: "mini", folder: "/work/demo", options: options, selection: .constant(.files), close: {})
        let github = FilesPanel(bot: "mini", folder: "/work/demo", options: options, selection: .constant(.files), close: {}, credentials: true)
        let (a, b, c) = (try rep(thread), try rep(files), try rep(github))
        // The row is 10 points under the top and 32 high (the selector's container; the close button's 30 are centred in it): the selector over the left 200 points, the close button over the right 40.
        for (name, rect) in [("the selector", CGRect(x: 0, y: 0, width: 200, height: 46)), ("the close button", CGRect(x: Self.size.width - 40, y: 0, width: 40, height: 46))] {
            XCTAssertEqual(strip(a, rect), strip(b, rect), "\(name): the Thread panel's is the Files panel's")
            XCTAssertEqual(strip(b, rect), strip(c, rect), "\(name): the Files panel's is the GitHub panel's")
        }
        XCTAssertNotEqual(strip(a, CGRect(x: 0, y: 0, width: 200, height: 46)), strip(try rep(Color.gray), CGRect(x: 0, y: 0, width: 200, height: 46)), "the strip holds the selector")
    }

    /// The panel's ground and the 1 point line's colour in the picture, as the tokens say them.
    private func token(_ name: String, dark: Bool = false) throws -> [Int] {
        let pair = try XCTUnwrap(Tokens.pairs[name], "the design system has a token \(name)")
        let v = dark ? pair.dark : pair.light
        return [v.red, v.green, v.blue].map { Int(round($0 * 255)) }
    }

    private func pixel(_ rep: NSBitmapImageRep, x: Int, y: Int) -> [Int] {
        let c = rep.colorAt(x: x, y: y)?.usingColorSpace(.sRGB)
        return [c?.redComponent, c?.greenComponent, c?.blueComponent].map { Int(round(($0 ?? 0) * 255)) }
    }

    /// Where the header's muted line has its ink and where the 1 point line is, in points from the top, both read from the picture: the line is the first row under the header
    /// row that is the line's colour over the whole width, the ink the first row above it, from 46 points down (the selector's container ends at 42), that is not the ground.
    private func underTheTabs(_ rep: NSBitmapImageRep, size: CGSize = SidePanelFrameTests.size, dark: Bool = false) throws -> (ink: CGFloat, line: CGFloat) {
        let scale = CGFloat(rep.pixelsWide) / size.width
        let (ground, line) = (try token("panel", dark: dark), try token("line", dark: dark))
        let from = Int(46 * scale), width = rep.pixelsWide
        let lineRow = try XCTUnwrap((from..<rep.pixelsHigh).first { y in (0..<width).allSatisfy { pixel(rep, x: $0, y: y) == line } }, "the 1 point line is drawn")
        let inkRow = try XCTUnwrap((from..<lineRow).first { y in (Int(20 * scale)..<(width - Int(12 * scale))).contains { pixel(rep, x: $0, y: y) != ground } }, "the muted line has ink")
        return (CGFloat(inkRow) / scale, CGFloat(lineRow) / scale)
    }

    private func threePanels(githubLink: Bool = false) throws -> [(String, AnyView)] {
        var s = ScrollFixture()
        let root = s.put(2, s.alice, ["text": "start"], to: s.bot)
        s.put(3, s.bot, [:], re: root)
        s.put(1, s.bot, ["thread": root.hex, "say": "footer", "markdown": "4m 12s", "session": "Opus 5.5"])
        let thread = try XCTUnwrap(s.model.channels[s.channel]?.threads[root.hex])
        XCTAssertNil(thread.shownSessionTitle, "the Thread panel's first muted line is the session's data")
        XCTAssertNotNil(thread.session, "and the session has data")
        let options: [SidePanel.Pick] = [.thread, .files, .github]
        return [
            ("Thread", AnyView(ThreadPanel(model: s.model, icons: [:], thread: thread, close: {}, selector: (options, .constant(.thread))))),
            ("Files", AnyView(FilesPanel(bot: "mini", folder: "/work/demo", updated: Date(), options: options, selection: .constant(.files), close: {}, page: URL(string: "https://github.com/pardner/demo"), now: Date()))),
            ("GitHub", AnyView(FilesPanel(bot: "mini", folder: "/work/demo", repository: "demo", branch: "main", updated: Date(), options: options, selection: .constant(.github), close: {},
                                          credentials: true, page: githubLink ? URL(string: "https://github.com/pardner/demo") : nil, now: Date()))),
        ]
    }

    /// The space under the tabs is the Thread panel's, which it had before the panels shared a frame (its data row was 28 points high), in each panel: the header row (the selector's
    /// container is 32 high), 10 points, the muted line (16 high, with 6 points over and under it that make the 28), 12 points, the 1 point line. The line stands the same number of
    /// points under the top in all three, and so does the first muted line's ink (the fonts differ: a point of the ink's top at most).
    /// Wide enough for the GitHub panel's header to be one line: its link wraps to a second one in a narrow column, as the prototype's does (the next test).
    func testTheMutedLineAndTheLineUnderTheTabsAreInTheSamePlaceInAllThree() throws {
        let size = CGSize(width: 640, height: 420)
        let panels = try threePanels()
        for dark in [false, true] {
            let found = try panels.map { ($0.0, try underTheTabs(try rep($0.1, size: size, dark: dark), size: size, dark: dark)) }
            for (name, place) in found {
                // 10 + 32 (the selector's container) + 10 + 28 (the muted line with its 6 points over and under) + 12 = 92 points above the line, which is the 93rd.
                XCTAssertEqual(place.line, 92, "the \(name) panel's 1 point line, dark \(dark)")
            }
            let inks = found.map(\.1.ink)
            // The ink is in the middle of a 28 point row that starts 52 points down: the 16 point box starts at 58 and a 12 or 13 point font's tallest glyph is 2 to 4 points inside it.
            for (name, place) in found { XCTAssertTrue((59...63).contains(place.ink), "the \(name) panel's first muted line's ink is at \(place.ink), dark \(dark)") }
            // The boxes are the same 16 points (the line above is exact); the ink of different texts differs by the height of their tallest glyph, 1 point at most.
            XCTAssertLessThanOrEqual((inks.max() ?? 0) - (inks.min() ?? 0), 1, "the muted line's ink starts at \(found.map { "\($0.0) \($0.1.ink)" }), dark \(dark)")
        }
    }

    /// A header of two lines (the GitHub panel's link under the repository's line, as the prototype wraps it) has 8 points between them, and the same 6, 10 and 12 around.
    func testTwoMutedLinesAreEightPointsApart() throws {
        let github = try XCTUnwrap(try threePanels(githubLink: true).last).1
        XCTAssertEqual(try underTheTabs(try rep(github)).line, 116, "10 + 32 + 10 + 6 + 16 + 8 + 16 + 6 + 12")
    }

    /// The Thread panel's session title is a muted line of the same 16 points, 8 above the session's data: the line stands where a two line header's does.
    func testTheThreadsTitleAndDataAreTwoMutedLinesToo() throws {
        var s = ScrollFixture()
        let root = s.put(2, s.alice, ["text": "start"], to: s.bot)
        s.put(3, s.bot, [:], re: root)
        s.put(1, s.bot, ["thread": root.hex, "say": "footer", "markdown": "4m 12s", "session": "Opus 5.5"])
        s.put(1, s.bot, ["thread": root.hex, "say": "title", "markdown": "Fix the footer"])
        let thread = try XCTUnwrap(s.model.channels[s.channel]?.threads[root.hex])
        XCTAssertEqual(thread.shownSessionTitle, "Fix the footer")
        let panel = ThreadPanel(model: s.model, icons: [:], thread: thread, close: {}, selector: ([.thread, .files], .constant(.thread)))
        XCTAssertEqual(try underTheTabs(try rep(panel)).line, 116, "10 + 32 + 10 + 6 + 16 + 8 + 16 + 6 + 12")
    }

    /// The selector is the prototype's: a container on `raised` with the chosen item on the panel's ground, no accent blue, in both appearances.
    func testTheSelectorIsAContainerWithTheChosenItemOnTheGroundAndNoBlue() throws {
        let options: [SidePanel.Pick] = [.files, .github]
        for dark in [false, true] {
            let picture = try rep(FilesPanel(bot: "mini", folder: "/work/demo", options: options, selection: .constant(.files), close: {}), dark: dark)
            let scale = picture.pixelsWide / Int(Self.size.width)
            // The container starts 20 points in and 10 down, and has 2 points of room round its items; Files is the first item, 12 points inside its own edge to its text.
            XCTAssertEqual(pixel(picture, x: 21 * scale, y: 26 * scale), try token("raised", dark: dark), "the container is on raised, dark \(dark)")
            XCTAssertEqual(pixel(picture, x: 40 * scale, y: 14 * scale), try token("panel", dark: dark), "the chosen item is on the ground, dark \(dark)")
            let row = Int(10 * scale)..<Int(42 * scale)
            let blue = row.contains { y in (0..<Int(200 * scale)).contains { x in let p = pixel(picture, x: x, y: y); return p[2] - p[0] > 40 } }
            XCTAssertFalse(blue, "no blue in the selector, dark \(dark)")
        }
    }

    func testEachPanelTakesTheColumnsHeightWhateverItHolds() throws {
        var s = ScrollFixture()
        let root = s.put(2, s.alice, ["text": "start"], to: s.bot)
        s.put(3, s.bot, [:], re: root)
        let thread = ThreadPanel(model: s.model, icons: [:], thread: s.model.channels[s.channel]!.threads[root.hex]!, close: {}, selector: ([.thread, .files], .constant(.thread)))
        let notice = FilesPanel(bot: "mini", folder: "/work/demo", options: [.files, .github], selection: .constant(.github), close: {},
                                content: AnyView(Text("This folder has no GitHub remote.").padding(12)), foot: AnyView(Text("composer").frame(height: 40)))
        let bare = FilesPanel(bot: nil, folder: nil, options: [.files], selection: .constant(.files), close: {})
        for (name, view) in [("a thread", AnyView(thread)), ("a notice that is no taller than its text", AnyView(notice)), ("no content", AnyView(bare))] {
            let picture = try rep(view)
            XCTAssertEqual([4, Self.size.height / 2, Self.size.height - 4].map { isRed(picture, x: 4, y: $0) }, [false, false, false], name)
        }
    }

    /// The running thread of the person's own, with the thread's menu in the header row (Stop is in the status row above the composer), at `width` points: where the header row's selector and
    /// close button are in it, in points from the column's left edge. The selector is the first thing that is not the panel's ground in the row 25 points down, the close button
    /// the ink of its glyph in the last 40 points over the same row.
    private func runningThreadHeader(width: CGFloat) throws -> (selectorLeft: CGFloat, closeCentre: CGFloat) {
        let size = CGSize(width: width, height: 420)
        var s = ScrollFixture()
        let root = s.put(2, s.alice, ["text": "start"], to: s.bot)
        let prompt = s.put(2, s.alice, ["text": "go on", "thread": root.hex], to: s.bot)
        s.put(3, s.bot, [:], re: prompt)
        let thread = try XCTUnwrap(s.model.channels[s.channel]?.threads[root.hex])
        XCTAssertNotEqual(thread.state, .idle, "the session runs")
        let composer = ComposerModel(channel: s.channel, thread: root.hex, conversation: ConversationModel(reading: s.model), devices: s.devices()) { _, _ in .queued(name: Data(repeating: 0xD1, count: 16)) }
        // Only a thread of the person's has the menu.
        let running = ThreadPanel(model: s.model, icons: [:], thread: thread, close: {}, composer: composer, channel: s.channel, selector: ([.thread, .files, .github], .constant(.thread)))
            .environment(\.deletions, DeletionModel()).environment(\.personDevices, [s.alice])
        let picture = try rep(running, size: size)
        let scale = CGFloat(picture.pixelsWide) / size.width
        let ground = try token("panel")
        let row = Int(25 * scale)
        let inked = (0..<picture.pixelsWide).filter { pixel(picture, x: $0, y: row) != ground }
        let closeInk = inked.filter { CGFloat($0) / scale >= size.width - 40 }
        let (closeFirst, closeLast) = (try XCTUnwrap(closeInk.first), try XCTUnwrap(closeInk.last) + 1)
        return (CGFloat(try XCTUnwrap(inked.first)) / scale, (CGFloat(closeFirst) + CGFloat(closeLast)) / 2 / scale)
    }

    /// At the column's least width (`Columns.panelLeast`, 320 points), a thread that runs, written to by the person (the thread's menu shows), keeps its selector and the
    /// close button whole inside the column. Measured on 2026-12-04 (`onGeometryChange` under a 50 point frame): the composer's narrowest variant asks 338 points and the header row
    /// 337 (the 3 item selector 199, Stop and the menu 58, the close button 30, the gaps and the 20 and 12 of padding), so SwiftUI centres a panel 18 points wider than the column and
    /// the row stands 9 points left of its place, as it did with the native selector (the composer decided then too). Nothing is cut: the selector starts 11 points in and the close
    /// button's frame ends 3 points short of the edge. That the row stands in the wide panel's places is a known gap, held by `XCTExpectFailure` below: fitting 320 needs the composer
    /// to drop a button or a margin at the narrowest width (what the owner sees, the viewer's composer too), which is a product decision; the expectation fails when someone fixes it.
    func testTheRunningThreadPanelsHeaderRowIsWholeInsideTheLeastWidth() throws {
        let least = try runningThreadHeader(width: Columns.panelLeast)
        let wide = try runningThreadHeader(width: 640)
        XCTAssertEqual(wide.selectorLeft, 20, "the selector's left edge in a wide panel (the template's leading padding)")
        XCTAssertEqual(wide.closeCentre, 640 - 27, accuracy: 1, "the close button's glyph in a wide panel (12 and half of 30 from the right edge)")
        XCTAssertGreaterThanOrEqual(least.selectorLeft, 4, "the selector's left edge is inside the column (at \(least.selectorLeft))")
        XCTAssertLessThanOrEqual(least.closeCentre + 15, Columns.panelLeast, "the close button's whole 30 point frame is inside the column (its centre at \(least.closeCentre))")
        XCTExpectFailure("The composer's narrowest variant (338 points) is wider than the column: the row stands 9 points off its place") {
            XCTAssertEqual(least.selectorLeft, 20, "the selector's left edge is the template's, as in a wide panel")
            XCTAssertEqual(least.closeCentre, Columns.panelLeast - 27, accuracy: 1, "the close button's frame is 12 points from the column's right edge, as in a wide panel")
        }
    }

    /// A running session's panel has one Stop, in the status row above the composer (revision spec, F): none in the header (the count is of the whole panel, so a second one anywhere fails it), and none while the session is idle. The Stop is told by its
    /// size, the 28 high button with its word that `SessionStopButton` draws, among the controls the window makes focusable.
    func testTheThreadPanelHasOneStopInItsStatusRowWhileTheSessionRuns() throws {
        _ = NSApplication.shared
        PardnerFonts.register()
        let stop = NSHostingView(rootView: SessionStopButton(enabled: true) {}).fittingSize
        func stops(running: Bool) throws -> Int {
            var s = ScrollFixture()
            let root = s.put(2, s.alice, ["text": "start"], to: s.bot)
            if running { s.put(3, s.bot, [:], re: root) }
            let thread = try XCTUnwrap(s.model.channels[s.channel]?.threads[root.hex])
            XCTAssertEqual(thread.state != .idle, running)
            let composer = ComposerModel(channel: s.channel, thread: root.hex, conversation: ConversationModel(reading: s.model), devices: s.devices()) { _, _ in .queued(name: Data(repeating: 0xD1, count: 16)) }
            let panel = ThreadPanel(model: s.model, icons: [:], thread: thread, close: {}, composer: composer, channel: s.channel, selector: ([.thread, .files, .github], .constant(.thread)))
                .environment(\.deletions, DeletionModel()).environment(\.personDevices, [s.alice]).frame(width: 480, height: 600)
            let hosting = NSHostingView(rootView: panel)
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 480, height: 600), styleMask: [.titled], backing: .buffered, defer: false)
            window.isReleasedWhenClosed = false
            window.contentView = hosting
            window.makeKeyAndOrderFront(nil)
            defer { window.close() }
            func found() -> Int { FocusProxies.controls(in: hosting).filter { abs($0.width - stop.width) < 1 && abs($0.height - stop.height) < 1 }.count }
            // The status row is drawn on a later turn: awaited on its condition, bounded. A second Stop (the negative case) is looked for after a short spin.
            let end = Date().addingTimeInterval(5)
            while running, found() == 0, Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.02)) }
            RunLoop.main.run(until: Date().addingTimeInterval(0.2))
            hosting.layoutSubtreeIfNeeded()
            return found()
        }
        XCTAssertEqual(stop.height, 28)
        XCTAssertEqual(try stops(running: true), 1, "one Stop: the status row's")
        XCTAssertEqual(try stops(running: false), 0, "none for an idle session")
    }

    /// The status row (`ActivityRow`, with its Stop) is drawn only for a thread that has a bot, and the header's old Stop showed for any thread that was not idle. The two agree because a thread is not idle only
    /// through the bot's own messages (a request, a line, a start), which the thread reads from its bot alone: a thread with no bot (its root not held, or no prompt to a bot) stays idle whatever is written
    /// under it. Were that to change, a running thread with no bot would have no Stop, and this fails first.
    func testAThreadWithNoBotIsIdleWhateverIsWrittenUnderIt() throws {
        let line: [String: Any] = ["title": "Run: make", "status": "in_progress", "details": NSNull(), "output": NSNull(), "task": true, "message": false, "calls": 0, "preview": NSNull(), "startedAt": 1_700_000_000_000]
        let request: [String: Any] = ["type": "permission", "toolName": "Bash", "input": ["command": "ls"]]
        func written(into s: inout ScrollFixture, under key: MessageRef) {
            s.put(3, s.bot, [:], re: key)
            s.put(1, s.bot, ["thread": key.hex, "say": "task", "task": line], re: key)
            s.put(9, s.bot, ["thread": key.hex, "request": request, "title": "Ask"], re: key)
        }
        // The root is not held: a page below it.
        var below = ScrollFixture()
        let missing = MessageRef(device: below.alice, name: Data(repeating: 0xAB, count: 16))
        written(into: &below, under: missing)
        // The root is a person's text, no prompt to a bot.
        var text = ScrollFixture()
        let said = text.put(1, text.alice, ["markdown": "a note"])
        written(into: &text, under: said)
        for (name, fixture, key) in [("root not held", below, missing), ("root is a text", text, said)] {
            let thread = try XCTUnwrap(fixture.model.channels[fixture.channel]?.threads[key.hex], name)
            XCTAssertNil(thread.bot, name)
            XCTAssertEqual(thread.state, .idle, "\(name): no request, line or start of a bot is read where the thread has no bot")
        }
    }
}
