// The sessions board in the main window (sessions board design 5 and 9, "Hosted"): the sidebar's `Sessions` entry, a row's click, `Go to #channel`, the panel's thread kept or closed as the
// channel shown changes, and what the window tells the paged history. The window is hosted off screen over the board's sample, with a stand-in for the link; clicks go through the
// window's event path, found by where the view is drawn, and what they did is read from the history model, which the window drives.
import AppKit
import Conversation
import DesignSystem
import ProtocolHost
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

/// The link as `HistoryModelTests` stand it in: each page is answered at once, nothing older is left, and the drops are written down.
@MainActor
private final class StubLink: HistorySource {
    weak var model: ConversationModel?
    var asked: [HistoryModel.Key] = []
    var drops: [(channel: Data, upTo: Int, keep: [MessageReference])] = []
    private var pages = 0
    /// What `floor` answers, and whether a page finds the channel's first message; a held page waits (a link that is slow) until `holding` is cleared.
    var floorValue = 100
    var finishes = true
    /// From this page on every page finds its channel's first message: a history that ends after some pages, which the board's goes read to the end while fewer than the goal's ended rows are shown.
    var finishesFrom: Int?
    var holding = false
    /// Pages from this one on wait (the first pages answered, the later ones slow).
    var holdFrom: Int?
    /// Each page that leaves more behind it moves the floor down by one, as a real one does.
    var floorMoves = false
    /// Channels whose page the link refuses (busy, not ready).
    var refuse: Set<Data> = []

    init(_ model: ConversationModel) { self.model = model }

    private func key(_ channel: Data, _ root: MessageReference?) -> HistoryModel.Key {
        HistoryModel.Key(channel: channel, thread: root.map { MessageRef(device: $0.device, name: $0.name).hex })
    }

    func floor(channel: Data, root: MessageReference?) async -> Int? { floorValue }

    func drop(channel: Data, upTo: Int, keep: [MessageReference]) async { drops.append((channel, upTo, keep)) }

    func page(channel: Data, root: MessageReference?) async -> PageOutcome {
        asked.append(key(channel, root))
        if refuse.contains(channel) { return .refused("busy") }
        pages += 1
        while holding || (holdFrom.map { pages >= $0 } ?? false) { try? await Task.sleep(for: .milliseconds(10)) }
        let done = finishes || (finishesFrom.map { pages >= $0 } ?? false)
        if floorMoves, !done { floorValue -= 1 }
        var effect: [String: HostValue] = ["do": .string("page"), "page": .number(Double(pages)), "channel": .bytes(channel), "done": .bool(done)]
        if let root { effect["root"] = .object(["device": .bytes(root.device), "name": .bytes(root.name)]) }
        model?.apply(.page(.object(effect)))
        return .asked(page: pages)
    }
}

@MainActor
final class SessionsBoardWindowTests: XCTestCase {
    private let board = Samples.board(now: Date())
    /// The clock of the messages the tests build, read once: a test that builds its fixture in two steps never straddles a minute between them.
    private let fixtureNow = Date()
    private var windows: [NSWindow] = []
    private var sent: [String] = []
    private var conversation = ConversationModel()
    private var link: StubLink?
    private var composers: Composers?
    /// The columns' own store: each `host` starts a new one, so that a window opens as a first launch, whose widths the clicks below are aimed by.
    private var columns = ColumnsStore.own()

    override func tearDown() {
        windows.forEach { $0.close() }
        windows = []
    }

    // MARK: the fixture

    private func find<V: NSView>(_ type: V.Type, in view: NSView) -> [V] {
        ((view as? V).map { [$0] } ?? []) + view.subviews.flatMap { find(type, in: $0) }
    }

    /// The window over the board's sample, the bots among the person's devices so that composers can send and answer, and the link stood in. `onBoard`: it opens on the board.
    private func host(channel: Data?, thread: String? = nil, onBoard: Bool, loaded: Bool = true, model: ReadingModel? = nil, readMarks: ReadMarks? = nil, sections: SectionsModel? = nil) -> NSHostingView<AnyView> {
        _ = NSApplication.shared
        PardnerFonts.register()
        columns = .own()
        var state = DevicesState()
        state.rows = [DeviceRow(id: Samples.alice, kind: .app, label: nil, shortForm: "", adder: .none, position: 0, active: true, isThisMac: true, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)]
            + board.bots.enumerated().map { DeviceRow(id: $1, kind: .bot, label: nil, shortForm: "", adder: .none, position: $0 + 1, active: true, isThisMac: false, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false) }
        let reading = model ?? board.model
        conversation = ConversationModel(reading: reading)
        link = StubLink(conversation)
        conversation.history.source = link
        composers = Composers(conversation: conversation, devices: DevicesModel(state: state)) { [self] _, draft in
            sent.append("\(draft)")
            return .queued(name: Data(repeating: 0xE1, count: 16))
        }
        if loaded { conversation.apply(.loaded) }
        let hosting = NSHostingView(rootView: AnyView(MainWindow(model: reading, sections: sections, readMarks: readMarks, composers: composers, history: conversation.history, channel: channel, thread: thread, onBoard: onBoard).environment(\.columnsStore, columns)))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900), styleMask: [.titled], backing: .buffered, defer: false)
        // The light appearance, whatever the machine's: the colours read below are the tokens' light values.
        window.appearance = NSAppearance(named: .aqua)
        hosting.appearance = NSAppearance(named: .aqua)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.makeKeyAndOrderFront(nil)
        windows.append(window)
        var seen: [Int] = []
        let drawn = wait { seen = (try? color(hosting, at: Self.sidebarPoint)) ?? []; return Self.nearest(seen, of: [PardnerColor.side, PardnerColor.bg]) == 0 }
        XCTAssertTrue(drawn, "the window's sidebar was not drawn: its ground reads \(seen)")
        return hosting
    }

    /// A point of the sidebar with no row on it: its ground.
    private static let sidebarPoint = CGPoint(x: 150, y: 600)

    /// Which of `tokens` a sample of the window's bitmap is nearest to, by its light value. The bitmap's colours are the tokens' shifted by the colour management of the drawing (about 10 of 255 on
    /// macOS 27), so a ground is told from the others and never read to the digit.
    private static func nearest(_ sample: [Int], of tokens: [Color]) -> Int? {
        guard sample.count == 3 else { return nil }
        let distances = tokens.map { token in zip(rgb(token), sample).reduce(0) { $0 + ($1.0 - $1.1) * ($1.0 - $1.1) } }
        return distances.indices.min { distances[$0] < distances[$1] }
    }

    /// A token's light value as `color(_:at:)` reads it, 0 to 255 for red, green and blue.
    private static func rgb(_ token: Color) -> [Int] {
        var read: [Int] = []
        NSAppearance(named: .aqua)?.performAsCurrentDrawingAppearance {
            if let c = NSColor(token).usingColorSpace(.sRGB) { read = [c.redComponent, c.greenComponent, c.blueComponent].map { Int(round($0 * 255)) } }
        }
        return read
    }

    private func settle(_ hosting: NSView, _ seconds: Double = 0.3) {
        RunLoop.main.run(until: Date().addingTimeInterval(seconds))
        hosting.layoutSubtreeIfNeeded()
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

    /// A real click at `point` (the view's own coordinates, y down) through the window's event path.
    private func click(_ hosting: NSView, at point: CGPoint) throws {
        let window = try XCTUnwrap(hosting.window)
        let location = hosting.convert(NSPoint(x: point.x, y: hosting.isFlipped ? point.y : hosting.bounds.height - point.y), to: nil)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = try XCTUnwrap(NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                         windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1))
            window.sendEvent(event)
        }
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }

    /// Clicks over the grid of `area` until `done` holds: the control is found by where it is drawn, not by a label.
    private func clickAround(_ hosting: NSView, area: CGRect, step: CGFloat = 6, until done: () -> Bool) throws {
        for y in stride(from: area.minY, to: area.maxY, by: step) {
            for x in stride(from: area.minX, to: area.maxX, by: step) {
                try click(hosting, at: CGPoint(x: x, y: y))
                if done() { return }
            }
        }
    }

    /// The sidebar's `Sessions` entry stands at the top of its list, under the 56 point header.
    private static let entry = CGRect(x: 20, y: 84, width: 180, height: 26)
    /// A point of the entry between its word and its badge.
    private static let entryPoint = CGPoint(x: 150, y: 97)
    private var history: HistoryModel { conversation.history }
    private var demo: Data { board.channels[0] }
    private var ops: Data { board.channels[3] }
    private var place: HistoryModel.Key { HistoryModel.Key(channel: board.firstWaiting.channel, thread: board.firstWaiting.thread) }

    private func openBoard(_ hosting: NSView) throws {
        try clickAround(hosting, area: Self.entry, until: { history.onBoard })
        XCTAssertTrue(history.onBoard, "the Sessions entry shows the board")
        settle(hosting)
    }

    /// The row of `board.firstWaiting`, which opens its thread: one click in the blank of its title block, right of its second line. It is the third waiting row, the one waiting longest being first, found
    /// by its frame. A grid of clicks would open the panel again after a rule closed it, and hide that rule.
    private func openFirstRow(_ hosting: NSView) throws {
        try click(hosting, at: CGPoint(x: 700, y: try XCTUnwrap(rowFrames(hosting).dropFirst(2).first, "the third row is drawn").midY))
        wait { history.thread != nil }
        XCTAssertEqual(history.thread, place, "the row opened its thread, with its channel")
        settle(hosting)
    }

    private func color(_ hosting: NSView, at point: CGPoint) throws -> [Int] {
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        let scale = CGFloat(rep.pixelsWide) / hosting.bounds.width
        let c = try XCTUnwrap(rep.colorAt(x: Int(point.x * scale), y: Int(point.y * scale))?.usingColorSpace(.sRGB))
        return [c.redComponent, c.greenComponent, c.blueComponent].map { Int(round($0 * 255)) }
    }

    // MARK: the sidebar

    func testTheSessionsEntryChoosesTheBoardCarriesTheWaitingCountAndNoChannelRowStaysChosen() throws {
        let hosting = host(channel: demo, onBoard: false)
        XCTAssertEqual(history.shown, demo)
        // The channel row `demo` is the first of the list, 158 points down: chosen it is on `side-raised`, the sidebar's ground otherwise, which is read at a point of no row.
        let ground = try color(hosting, at: Self.sidebarPoint)
        XCTAssertNotEqual(try color(hosting, at: CGPoint(x: 150, y: 158)), ground, "the channel row is chosen while the channel shows")
        XCTAssertEqual(try color(hosting, at: Self.entryPoint), ground, "the entry is not chosen while a channel shows")
        XCTAssertEqual(SessionsBoard.waitingTotal(in: board.model), 3)
        try openBoard(hosting)
        XCTAssertNil(history.shown, "the board is on screen, no channel")
        // The badge's amber (the agent's colour), left of its digit: the sidebar's ground is blue. The channel row `demo` below it counts the same thing and wears the same badge.
        // Awaited: in a parallel run the sidebar can be drawn a turn later than the board.
        var badge: [Int] = []
        let amber = wait {
            badge = (try? color(hosting, at: CGPoint(x: 210, y: 97))) ?? []
            return Self.nearest(badge, of: [PardnerColor.agent, PardnerColor.side]) == 0
        }
        XCTAssertTrue(amber, "the entry's badge: the count of every waiting session, in the agent's amber, \(badge)")
        let row = try color(hosting, at: CGPoint(x: 210, y: 158))
        XCTAssertEqual(Self.nearest(row, of: [PardnerColor.agent, PardnerColor.side]), 0, "the channel row's badge is the same amber, \(row)")
        // Read once the sidebar is drawn (the badge above): before it, the row's point reads the ground whatever is chosen.
        XCTAssertEqual(try color(hosting, at: CGPoint(x: 150, y: 158)), ground, "no channel row is chosen on the board")
        XCTAssertNotEqual(try color(hosting, at: Self.entryPoint), ground, "the entry is chosen on the board, on `side-raised` as a channel row is")
    }

    /// A channel row's rules, which the entry follows (design 2): `rowHeight` high, semibold only while chosen. The height is the token's, read from the view's own size with no window; the
    /// weight is the font the entry is given, which a bitmap would only measure as the ink of the glyphs. The ground of a chosen entry is read in the window above.
    func testTheSessionsEntryIsAsHighAsAChannelRowAndSemiboldOnlyWhileChosen() {
        for chosen in [false, true] {
            let entry = SessionsEntry(board: SidebarBoard(chosen: chosen, waiting: nil, open: {}))
            XCTAssertEqual(NSHostingView(rootView: entry.frame(width: 220)).fittingSize.height, PardnerMetrics.rowHeight, "as high as a channel row, chosen \(chosen)")
        }
        XCTAssertEqual(SessionsEntry.font(chosen: true), PardnerFont.ui(size: 14, weight: .semibold), "semibold while the board is chosen")
        XCTAssertEqual(SessionsEntry.font(chosen: false), PardnerFont.ui(size: 14, weight: .regular), "regular otherwise, as a channel row")
    }

    func testAChannelRowLeavesTheBoardAndShowsTheChannel() throws {
        let hosting = host(channel: demo, onBoard: true)
        XCTAssertTrue(history.onBoard)
        try clickAround(hosting, area: CGRect(x: 100, y: 244, width: 40, height: 20), until: { !history.onBoard })
        XCTAssertEqual(history.shown, ops, "the fourth channel row shows its channel")
    }

    // MARK: a row

    func testARowOfAChannelOtherThanTheLastShownOpensThePanelItStaysOpenAndItsComposerSends() throws {
        let hosting = host(channel: ops, onBoard: true)
        try openFirstRow(hosting)
        XCTAssertNil(history.shown, "the board stays in the centre")
        settle(hosting, 1)
        XCTAssertEqual(history.thread, place, "the panel the row opened is still open a second later: the shown channel's change did not close it")
        let field = try XCTUnwrap(find(NSTextView.self, in: hosting).first { $0.isEditable && $0.convert($0.bounds, to: hosting).minX > 800 }, "the panel's composer takes text: it is the thread's own")
        let window = try XCTUnwrap(hosting.window)
        XCTAssertTrue(window.makeFirstResponder(field))
        field.insertText("hello", replacementRange: NSRange(location: 0, length: 0))
        for type in [NSEvent.EventType.keyDown, .keyUp] {
            window.sendEvent(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: window.windowNumber, context: nil, characters: "\r", charactersIgnoringModifiers: "\r", isARepeat: false, keyCode: 36)!)
        }
        wait { !sent.isEmpty }
        XCTAssertEqual(sent.count, 1, "Return sent the reply into the thread: \(sent)")
    }

    func testGoToTheChannelKeepsThePanelOpenAndShowsTheChannel() throws {
        let hosting = host(channel: ops, onBoard: true)
        try openFirstRow(hosting)
        // The button stands in the panel's header, left of the session's Stop and the close button.
        try click(hosting, at: CGPoint(x: 1310, y: 80))
        wait { !history.onBoard }
        XCTAssertFalse(history.onBoard, "Go to #demo leaves the board")
        XCTAssertEqual(history.shown, demo)
        settle(hosting, 1)
        XCTAssertEqual(history.thread, place, "the panel stays open on the same thread")
    }

    func testChoosingAnotherChannelClosesThePanelAndKeepingTheThreadsOwnDoesNot() throws {
        let hosting = host(channel: ops, onBoard: true)
        try openFirstRow(hosting)
        // `ops` is the fourth channel row: another channel than the thread's.
        try clickAround(hosting, area: CGRect(x: 100, y: 244, width: 40, height: 20), until: { !history.onBoard })
        wait { history.thread == nil }
        XCTAssertNil(history.thread, "the panel of a thread of #demo closes when #ops is chosen")
        XCTAssertEqual(history.shown, ops)

        let again = host(channel: ops, onBoard: true)
        try openFirstRow(again)
        // `demo` is the first row: the thread's own channel.
        try clickAround(again, area: CGRect(x: 100, y: 148, width: 40, height: 20), until: { !history.onBoard })
        settle(again, 1)
        XCTAssertEqual(history.shown, demo)
        XCTAssertEqual(history.thread, place, "the thread's own channel keeps the panel")
    }

    // MARK: entering the board

    func testEnteringTheBoardClosesTheFilesPanelAndKeepsTheThreadPanel() throws {
        let hosting = host(channel: demo, thread: board.firstWaiting.thread, onBoard: false)
        let selector = PanelSelectorDriver(hosting: hosting, options: [.thread, .files])
        try selector.click(.files)
        XCTAssertEqual(try selector.chosen(), .files, "the Files panel shows")
        try openBoard(hosting)
        XCTAssertEqual(try selector.chosen(), .thread, "the thread's panel is back, the Files panel closed")
        XCTAssertEqual(history.thread, place)
    }

    func testEnteringTheBoardWithAThreadBelowTheChannelsHomeKeepsItHeldAndOpen() throws {
        let hosting = host(channel: demo, thread: board.firstWaiting.thread, onBoard: false)
        wait { history.holdsFirst(HistoryModel.Key(channel: demo)) || link?.asked.contains(HistoryModel.Key(channel: demo)) == true }
        wait { history.answered.contains(demo) }
        try openBoard(hosting)
        wait { !(link?.drops.isEmpty ?? true) }
        XCTAssertEqual(history.thread, place, "the thread stays open on the board")
        let root = try XCTUnwrap(MessageRef(id: board.firstWaiting.thread))
        let drop = try XCTUnwrap(link?.drops.first { $0.channel == demo }, "the channel the board left of is let go back to its home")
        XCTAssertTrue(drop.keep.contains { $0.device == root.device && $0.name == root.name }, "the thread open on the board is kept in its drop")
    }

    // MARK: a relay restart

    func testARestartOnTheBoardAsksThePanelsThreadPageAgain() throws {
        let hosting = host(channel: ops, onBoard: true)
        try openFirstRow(hosting)
        wait { link?.asked.contains(place) == true }
        XCTAssertEqual(link?.asked.filter { $0 == place }.count, 1)
        conversation.apply(.reset)
        conversation.apply(.loaded)
        wait { link?.asked.filter { $0 == place }.count == 2 }
        XCTAssertEqual(link?.asked.filter { $0 == place }.count, 2, "the thread's page is asked again after the restart, from the thread's own channel")
        XCTAssertNotNil(hosting.window)
    }

    func testARestartAfterGoToTheChannelAsksThePanelsThreadPageAgain() throws {
        let hosting = host(channel: ops, onBoard: true)
        try openFirstRow(hosting)
        try click(hosting, at: CGPoint(x: 1310, y: 80))
        wait { !history.onBoard }
        XCTAssertEqual(history.shown, demo)
        wait { link?.asked.contains(place) == true }
        conversation.apply(.reset)
        conversation.apply(.loaded)
        wait { link?.asked.filter { $0 == place }.count == 2 }
        XCTAssertEqual(link?.asked.filter { $0 == place }.count, 2, "the place is the thread's, and no longer the board's")
    }

    // MARK: the ended group and the empty board

    private static let late = Data(repeating: 0x45, count: 32)

    /// A message as the link delivers it, in position `position` of `channel`, `ago` seconds before the fixture's clock (an hour by default).
    private func message(_ kind: Int, _ position: Int, in channel: Data, from sender: Data, _ body: [String: Any], to: Data? = nil, re: MessageRef? = nil, ago: Double = 3600) -> (view: HostValue, ref: MessageRef) {
        let name = Data([UInt8(position / 256), UInt8(position % 256)] + Array(repeating: 7, count: 14))
        var fields = body
        let thread = (fields.removeValue(forKey: "thread") as? String).flatMap(MessageRef.init(id:))
        let text = String(decoding: try! JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys]), as: UTF8.self)
        let view = HostValue.object([
            "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(channel), "sender": .bytes(sender),
            "name": .bytes(name), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number((fixtureNow.timeIntervalSince1970 - ago) * 1000),
            "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array([]),
            "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
            "thread": thread.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
            "text": .string(text), "again": .bool(false),
        ])
        return (view, MessageRef(device: sender, name: name))
    }

    /// A model of one channel with a message in it and no session.
    private func quietModel(ago: Double = 3600) -> ReadingModel {
        var model = ReadingModel()
        model.take(view: message(1, 1, in: demo, from: Samples.alice, ["text": "hello"], ago: ago).view)
        return model
    }

    /// Whether a spinner stands at the middle of the board, where the empty board's own one is drawn (the end row's is lower, under the empty board's words).
    private func hasBoardSpinner(_ hosting: NSView) -> Bool {
        let middle = CGPoint(x: Columns.sidebarDefault + (hosting.bounds.width - Columns.sidebarDefault) / 2, y: (PardnerMetrics.channelHeaderHeight + hosting.bounds.height) / 2)
        return find(NSProgressIndicator.self, in: hosting).contains {
            let frame = $0.convert($0.bounds, to: hosting)
            return abs(frame.midX - middle.x) < 6 && abs(frame.midY - middle.y) < 12
        }
    }

    func testTheEmptyBoardsSpinnerEndsWhenTheLinkStops() throws {
        let hosting = host(channel: nil, onBoard: true, loaded: false, model: quietModel())
        XCTAssertTrue(SessionsBoard(reading: conversation.reading, history: conversation.history, now: Date()).isEmpty, "the board has no session")
        XCTAssertTrue(hasBoardSpinner(hosting), "the first pages are not read: the spinner stands in the middle of the board")
        conversation.apply(.unreached)
        settle(hosting, 0.5)
        XCTAssertTrue(history.stopped)
        XCTAssertFalse(hasBoardSpinner(hosting), "no read will end: the empty board shows its words, not a spinner that never ends")
    }

    func testALaterGoShowsTheEndRowsSpinnerAndTheEmptyBoardDoesNotFlicker() throws {
        let hosting = host(channel: nil, onBoard: true, loaded: false, model: quietModel())
        link?.finishes = false
        link?.floorValue = 1
        link?.floorMoves = true
        link?.holdFrom = 1
        conversation.apply(.loaded)
        wait { link?.asked.isEmpty == false }
        settle(hosting, 0.3)
        XCTAssertTrue(history.isBoardAsking)
        XCTAssertTrue(hasBoardSpinner(hosting), "the channel's first page is on its way: the spinner stands in the middle")
        // The first page is answered; the board go pages on, the next page being slow: the board is empty still, and its words show with the end row's spinner.
        link?.holdFrom = 2
        wait { (link?.asked.count ?? 0) >= 2 }
        settle(hosting, 0.3)
        XCTAssertTrue(history.isBoardAsking, "a later go runs")
        XCTAssertFalse(hasBoardSpinner(hosting), "a later go does not put the full spinner back over the empty board")
        XCTAssertFalse(find(NSProgressIndicator.self, in: hosting).isEmpty, "the end row's own spinner shows")
        link?.holdFrom = nil
        settle(hosting, 0.5)
    }

    // MARK: a row that moves between the groups

    /// A board of one session of `demo` that runs: its prompt to the bot and the bot's start. Returns the model and the prompt, which the messages that move the row answer.
    private func runningSession() -> (model: ReadingModel, prompt: MessageRef) {
        var model = quietModel()
        let prompt = message(2, 2, in: demo, from: Samples.alice, ["text": "Check the build"], to: Samples.mini)
        model.take(view: prompt.view)
        model.take(view: message(3, 3, in: demo, from: Samples.mini, [:], re: prompt.ref).view)
        return (model, prompt.ref)
    }

    /// How many 28 high buttons the board draws, which are its rows' answer buttons and Stop: what the row draws of its state, which a view kept over from the row's old state would still show
    /// (a stopped row under `Ended` still with its Stop, an approval with Stop alone and no Allow).
    private func rowButtons(_ hosting: NSView) -> Int {
        FocusProxies.controls(in: hosting).filter { abs($0.height - 28) < 1 && $0.minX > Columns.sidebarDefault }.count
    }

    /// The buttons a row has in `group`: Allow, Deny and Stop on a command approval, Stop while it runs or waits to start, none once it ended.
    private static func buttons(_ group: SessionsBoard.Group) -> Int { switch group { case .waiting: 3; case .running: 1; case .recent, .ended: 0 } }

    /// A board of one session that moves from `start` to `end` when `build`'s messages arrive, hosted as the window draws it: the row is the one row of `end` with that chip (state), another
    /// item of the list than it was (the identity the `ForEach` hands the `LazyVStack`), and the window draws the new state's buttons, and not the old one's.
    private func assertMovedRow(from start: (group: SessionsBoard.Group, chip: SessionsBoard.Chip), to end: (group: SessionsBoard.Group, chip: SessionsBoard.Chip),
                                before: (MessageRef) -> [HostValue] = { _ in [] }, delivering build: (MessageRef) -> [HostValue], line: UInt = #line) throws {
        var (model, prompt) = runningSession()
        for view in before(prompt) { model.take(view: view) }
        let hosting = host(channel: nil, onBoard: true, model: model)
        func rows(_ group: SessionsBoard.Group) -> [SessionsBoard.Row] {
            let board = SessionsBoard(reading: conversation.reading, history: history, now: fixtureNow)
            return switch group { case .waiting: board.waiting; case .running: board.running; case .recent: board.recent; case .ended: board.ended }
        }
        // An ended row shows once the channel's first page is read (the stand-in answers it at once, on a later turn).
        XCTAssertTrue(wait { !rows(start.group).isEmpty }, "precondition: the session is in \(start.group)", line: line)
        let first = try XCTUnwrap(rows(start.group).first, line: line)
        XCTAssertEqual(first.chip, start.chip, line: line)
        let drewStart = wait { rowButtons(hosting) == Self.buttons(start.group) }
        XCTAssertTrue(drewStart, "precondition: the window draws the row as \(start.group) with \(Self.buttons(start.group)) buttons, it draws \(rowButtons(hosting))", line: line)

        conversation.apply(.delivered(build(prompt)))
        hosting.rootView = AnyView(MainWindow(model: conversation.reading, composers: composers, history: conversation.history, channel: nil, thread: nil, onBoard: true).environment(\.columnsStore, columns))
        XCTAssertTrue(wait { !rows(end.group).isEmpty }, "the session is in \(end.group) after the change", line: line)
        let moved = try XCTUnwrap(rows(end.group).first, line: line)
        XCTAssertEqual(rows(end.group).count + rows(start.group).count, 1, line: line)
        XCTAssertEqual(moved.chip, end.chip, line: line)
        XCTAssertNotEqual(moved.id, first.id, "a row that changes group is another item of the list", line: line)
        let after = wait { rowButtons(hosting) == Self.buttons(end.group) }
        XCTAssertTrue(after, "the row that moved draws as \(end.group) with \(Self.buttons(end.group)) buttons: the window draws \(rowButtons(hosting))", line: line)
    }

    /// A3: after Stop the session is no longer running, and its row is the ended row of a session that opened that way, with no spinner, no `Running` and no `Turn`.
    func testARunningRowThatIsStoppedDrawsAsAnEndedRowDoes() throws {
        try assertMovedRow(from: (.running, .running), to: (.recent, .interrupted)) { [self] prompt in [message(6, 4, in: demo, from: Samples.mini, [:], re: prompt).view] }
    }

    /// The way back: an ended session that is sent a new prompt waits to start, in `Running`, drawn as a row that was there with the prompt.
    func testAnEndedRowThatIsSentAPromptDrawsAsAQueuedRowDoes() throws {
        try assertMovedRow(from: (.recent, .ended), to: (.running, .queued), before: { [self] prompt in [message(5, 4, in: demo, from: Samples.mini, ["thread": prompt.hex, "markdown": "Done."], re: prompt).view] }) { [self] prompt in
            [message(2, 5, in: demo, from: Samples.alice, ["text": "Run it again.", "thread": prompt.hex], to: Samples.mini).view]
        }
    }

    /// A4: a running session that asks for an approval is in `Waiting for you` with Allow and Deny, drawn as a row that was there with the request.
    func testARunningRowThatAsksForAnApprovalDrawsAsAWaitingRowDoes() throws {
        let request: [String: Any] = ["type": "permission", "toolName": "Bash", "title": NSNull(), "description": NSNull(), "plan": NSNull(), "input": ["command": "touch control.txt"]]
        try assertMovedRow(from: (.running, .running), to: (.waiting, .needsApproval)) { [self] prompt in
            [message(9, 4, in: demo, from: Samples.mini, ["thread": prompt.hex, "request": request, "title": "Waiting"], re: prompt).view]
        }
    }

    // MARK: a channel arriving while the board shows

    func testAChannelArrivingWhileTheBoardShowsGetsItsFirstPageAndTheEndedGroupComesBack() throws {
        let hosting = host(channel: nil, onBoard: true, loaded: false)
        link?.floorValue = 1
        conversation.apply(.loaded)
        let shownEnded = { SessionsBoard.inputs(history: self.conversation.history, now: Date()).shownEnded }
        wait { self.board.channels.allSatisfy { self.history.holdsFirst(HistoryModel.Key(channel: $0)) } && shownEnded() == 5 }
        XCTAssertEqual(shownEnded(), 5, "the five ended sessions of the sample, every channel's first page read")
        // The new channel holds an ended session; its first page is not read.
        let first = message(2, 200, in: Self.late, from: Samples.alice, ["text": "Late session"], to: Samples.mini)
        let start = message(3, 201, in: Self.late, from: Samples.mini, [:], re: first.ref)
        let answer = message(5, 202, in: Self.late, from: Samples.mini, ["thread": first.ref.hex, "markdown": "Done."], re: first.ref)
        conversation.apply(.delivered([first.view, start.view, answer.view]))
        hosting.rootView = AnyView(MainWindow(model: conversation.reading, composers: composers, history: conversation.history, channel: nil, thread: nil, onBoard: true).environment(\.columnsStore, columns))
        settle(hosting, 0.3)
        let key = HistoryModel.Key(channel: Self.late)
        wait { self.history.holdsFirst(key) && shownEnded() == 6 }
        XCTAssertEqual(link?.asked.contains(key), true, "the board go asked the new channel's first page")
        XCTAssertTrue(history.holdsFirst(key))
        XCTAssertEqual(shownEnded(), 6, "the ended group is back, with the new channel's session in it")
    }

    func testAChannelArrivingOverTheEmptyBoardLeavesNoEndlessSpinner() throws {
        let hosting = host(channel: nil, onBoard: true, loaded: false, model: quietModel())
        conversation.apply(.loaded)
        wait { self.history.holdsFirst(HistoryModel.Key(channel: self.demo)) && !self.history.isBoardAsking }
        settle(hosting, 0.5)
        XCTAssertFalse(hasBoardSpinner(hosting), "precondition: the empty board shows its words")
        let hello = message(1, 300, in: Self.late, from: Samples.alice, ["text": "hi"])
        conversation.apply(.delivered([hello.view]))
        hosting.rootView = AnyView(MainWindow(model: conversation.reading, composers: composers, history: conversation.history, channel: nil, thread: nil, onBoard: true).environment(\.columnsStore, columns))
        settle(hosting, 0.3)
        XCTAssertTrue(MainWindow.ordered(conversation.reading).contains(Self.late), "the new channel is listed")
        let ended = wait(5) { !self.hasBoardSpinner(hosting) }
        XCTAssertTrue(ended, "the full spinner over the empty board ends: floors[late]=\(String(describing: history.floors[Self.late])), asked=\(link?.asked.map { $0.channel == Self.late } ?? [])")
    }

    func testARefusedFirstPageOverTheEmptyBoardDoesNotLoop() throws {
        let hosting = host(channel: nil, onBoard: true, loaded: false, model: quietModel())
        link?.refuse = [demo]
        conversation.apply(.loaded)
        settle(hosting, 3)
        let asks = link?.asked.filter { $0 == HistoryModel.Key(channel: self.demo) }.count ?? 0
        XCTAssertLessThanOrEqual(asks, 2, "a refused first page is asked again and again while the empty board shows: \(asks) asks in 3 s")
    }

    // MARK: Show N more and the list's width

    /// A model of `demo` with `count` ended sessions, all answered at the same time, `ago` seconds ago: by default seven hours, older than the Recent group's six, so that they are `Ended`'s rows. The channel's first message is an hour
    /// before them, which is the floor's time of the tests that hold the history back (the default has Recent's set complete there).
    private func endedSessions(_ count: Int, ago: Double = 7 * 3600) -> ReadingModel {
        var model = quietModel(ago: ago + 3600)
        for n in 0..<count {
            let prompt = message(2, 10 + 3 * n, in: demo, from: Samples.alice, ["text": "Session \(n)"], to: Samples.mini, ago: ago + 20)
            model.take(view: prompt.view)
            model.take(view: message(3, 11 + 3 * n, in: demo, from: Samples.mini, [:], re: prompt.ref, ago: ago + 10).view)
            model.take(view: message(5, 12 + 3 * n, in: demo, from: Samples.mini, ["thread": prompt.ref.hex, "markdown": "Done \(n)."], re: prompt.ref, ago: ago).view)
        }
        return model
    }

    /// The channels do not reach their first message, so that the end row stands where it is mounted; the ended rows show against the floor's time, which is theirs. The pages move no floor: with fewer
    /// than the goal's 20 ended rows the opening goes on until a page nothing answered, which is the first one, and the board waits for the end row.
    private func holdingBack() {
        link?.finishes = false
        link?.floorValue = 1
        link?.floorMoves = false
    }

    /// The ended rows drawn: the rows of the list that are not 48 high are none, and an ended row has no button; the rows are counted by their own button, the whole row's, which is as high as the row.
    private func endedRowsDrawn(_ hosting: NSView) -> Int { FocusProxies.controls(in: hosting).filter { abs($0.height - 48) < 1 && $0.minX > Columns.sidebarDefault }.count }

    /// The `Show N more` link: the control under the last row, as high as a line of text.
    private func showMoreLink(_ hosting: NSView) -> CGRect? {
        let controls = FocusProxies.controls(in: hosting).filter { $0.minX > Columns.sidebarDefault }
        guard let last = controls.filter({ abs($0.height - 48) < 1 }).map(\.maxY).max() else { return nil }
        return controls.first { $0.minY >= last && $0.height < 24 }
    }

    func testTheEndedGroupShowsTenRowsAndShowNMoreShowsTheRestAndMountsTheEndRowAndLeavingFoldsItAgain() throws {
        let hosting = host(channel: nil, onBoard: true, loaded: false, model: endedSessions(13))
        holdingBack()
        conversation.apply(.loaded)
        XCTAssertTrue(wait { SessionsBoard(reading: conversation.reading, history: history, now: fixtureNow).ended.count == 13 }, "the board holds the 13 ended rows")
        XCTAssertTrue(wait { endedRowsDrawn(hosting) == 10 && showMoreLink(hosting) != nil }, "ten ended rows and the link are drawn: \(endedRowsDrawn(hosting))")
        settle(hosting, 0.3)
        XCTAssertEqual(endedRowsDrawn(hosting), 10, "and no more")
        XCTAssertEqual(history.boardAtEnd, 0, "before the click no end row is mounted")

        try click(hosting, at: CGPoint(x: try XCTUnwrap(showMoreLink(hosting)).midX, y: try XCTUnwrap(showMoreLink(hosting)).midY))
        XCTAssertTrue(wait { endedRowsDrawn(hosting) == 13 }, "every loaded ended row shows: \(endedRowsDrawn(hosting))")
        XCTAssertNil(showMoreLink(hosting), "the link is gone")
        XCTAssertTrue(wait { history.boardAtEnd == 1 }, "the end row is mounted: scrolling to the end loads further pages")

        // Leaving the board folds the group again.
        try clickAround(hosting, area: CGRect(x: 100, y: 144, width: 40, height: 28), until: { !history.onBoard })
        XCTAssertFalse(history.onBoard)
        try openBoard(hosting)
        XCTAssertTrue(wait { endedRowsDrawn(hosting) == 10 && showMoreLink(hosting) != nil }, "folded again: \(endedRowsDrawn(hosting)) rows")
    }

    /// With Ended folded the end row is not mounted, so the board's go shows nowhere: a small progress stands beside `Show N more` while it runs, and goes with it.
    func testAProgressStandsBesideShowNMoreWhileTheBoardGoRuns() throws {
        let hosting = host(channel: nil, onBoard: true, loaded: false, model: endedSessions(13))
        holdingBack()
        link?.holdFrom = 1
        conversation.apply(.loaded)
        XCTAssertTrue(wait { history.isBoardAsking && link?.asked.isEmpty == false }, "the board go runs, a page being held")
        XCTAssertTrue(wait { showMoreLink(hosting) != nil }, "the group is folded, with its link")
        XCTAssertEqual(history.boardAtEnd, 0, "so that no end row stands to show the go")
        let more = try XCTUnwrap(showMoreLink(hosting))
        XCTAssertTrue(wait { find(NSProgressIndicator.self, in: hosting).contains { let f = hosting.convert($0.bounds, from: $0); let y = hosting.isFlipped ? f.midY : hosting.bounds.height - f.midY; return abs(y - more.midY) < 8 } }, "a progress stands on the link's line while the go runs")
        link?.holdFrom = nil
        XCTAssertTrue(wait { !history.isBoardAsking }, "the go ends")
        XCTAssertTrue(wait { find(NSProgressIndicator.self, in: hosting).isEmpty }, "and the progress with it")
        XCTAssertNotNil(showMoreLink(hosting), "the link stays")
    }

    /// Recent is never folded: twelve sessions that ended an hour ago are twelve rows, with no `Show N more` (the link is Ended's, whose fold is ten), and the end row asks the history for more.
    func testRecentShowsEverySessionOfTheLastSixHoursWithNoLink() throws {
        let hosting = host(channel: nil, onBoard: true, loaded: false, model: endedSessions(12, ago: 3600))
        holdingBack()
        conversation.apply(.loaded)
        XCTAssertTrue(wait { SessionsBoard(reading: conversation.reading, history: history, now: fixtureNow).recent.count == 12 }, "the board holds the 12 recent rows")
        XCTAssertTrue(wait { endedRowsDrawn(hosting) == 12 }, "twelve rows are drawn, none folded: \(endedRowsDrawn(hosting))")
        settle(hosting, 0.3)
        XCTAssertEqual(endedRowsDrawn(hosting), 12)
        XCTAssertNil(showMoreLink(hosting), "Recent has no link, and Ended has no row to fold")
    }

    func testTenEndedRowsHaveNoLinkAndTheEndRowStandsAsItDid() throws {
        let hosting = host(channel: nil, onBoard: true, loaded: false, model: endedSessions(10))
        holdingBack()
        conversation.apply(.loaded)
        XCTAssertTrue(wait { endedRowsDrawn(hosting) == 10 }, "ten rows: \(endedRowsDrawn(hosting))")
        settle(hosting, 0.3)
        XCTAssertNil(showMoreLink(hosting), "nothing to show")
        XCTAssertTrue(wait { history.boardAtEnd == 1 }, "with no link the end row is mounted, so that a short list keeps loading")
    }

    /// Whether any pixel of `area` (the view's own coordinates, y down) differs from the board's ground by more than a glyph's edge does: ink stands there.
    private func hasInk(_ hosting: NSView, in area: CGRect) throws -> Bool {
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        let scale = CGFloat(rep.pixelsWide) / hosting.bounds.width
        let ground = try color(hosting, at: CGPoint(x: 700, y: 850))
        for y in stride(from: Int(area.minY * scale), to: Int(area.maxY * scale), by: 1) {
            for x in stride(from: Int(area.minX * scale), to: Int(area.maxX * scale), by: 1) {
                guard let c = rep.colorAt(x: x, y: y)?.usingColorSpace(.sRGB) else { continue }
                let read = [c.redComponent, c.greenComponent, c.blueComponent].map { Int(round($0 * 255)) }
                if zip(ground, read).reduce(0, { $0 + abs($1.0 - $1.1) }) > 90 { return true }
            }
        }
        return false
    }

    /// A count only when it is the total: while the history has more to load the group says `Ended` and the link `Show more`; once every page is loaded, `Ended 13` and `Show 3 more`. The link is
    /// read by its width (a number widens it), the heading by the ink where its count stands, past the word `Ended` and its gap.
    func testTheEndedCountAndTheLinkSayNoNumberWhileTheHistoryHasMoreAndTheTotalOnceItIsAllLoaded() throws {
        let hosting = host(channel: nil, onBoard: true, loaded: false, model: endedSessions(13))
        holdingBack()
        link?.floorMoves = true // the pages move the floor: the opening goes on past the first
        link?.holdFrom = 2 // the first page is answered, the second waits: the history has more
        conversation.apply(.loaded)
        XCTAssertTrue(wait { endedRowsDrawn(hosting) == 10 && showMoreLink(hosting) != nil && link?.asked.count == 2 }, "ten ended rows, the link, and a page waiting")
        FocusProxies.settle(hosting)
        let first = try XCTUnwrap(rowFrames(hosting).first)
        // The heading's line: 6 points above the first row, 18 high; its count would stand after the word (about 40 points) and the gap of 8, from the row's 12 of padding.
        let count = CGRect(x: first.minX + 12 + 52, y: first.minY - 6 - 16, width: 30, height: 14)
        let partial = try XCTUnwrap(showMoreLink(hosting)).width
        XCTAssertFalse(try hasInk(hosting, in: count), "the heading says `Ended` and no count while the history has more")

        link?.floorMoves = false
        link?.finishesFrom = 1
        link?.holdFrom = nil
        XCTAssertTrue(wait { !history.isBoardAsking && history.holdsFirst(HistoryModel.Key(channel: self.demo)) }, "the history is all loaded")
        FocusProxies.settle(hosting)
        let total = try XCTUnwrap(showMoreLink(hosting)).width
        XCTAssertGreaterThan(total, partial + 4, "`Show 3 more` is wider than `Show more`: a number stands in it")
        XCTAssertTrue(try hasInk(hosting, in: count), "the heading says `Ended 13`")
    }

    /// The rows of a group stand 8 points apart (their frames are 48 high), the headings keep their own space, and a click in the gap between two rows opens nothing.
    func testTheRowsOfAGroupStandEightPointsApartAndAClickInTheGapOpensNothing() throws {
        let hosting = host(channel: nil, onBoard: true)
        awaitKeyboard(hosting)
        FocusProxies.settle(hosting)
        let rows = rowFrames(hosting)
        XCTAssertGreaterThan(rows.count, 6, "the sample's waiting and running rows are drawn")
        // The three waiting rows are one group, the next four another: a heading stands between the third and the fourth.
        for (above, below) in zip(rows[0..<3], rows[1..<3]) { XCTAssertEqual(below.minY - above.maxY, SessionsBoardView.rowGap, accuracy: 1, "two rows of a group") }
        XCTAssertEqual(SessionsBoardView.rowGap, 8)
        XCTAssertGreaterThan(rows[3].minY - rows[2].maxY, 30, "the heading's own room stays between the groups")
        let gap = CGPoint(x: 700, y: (rows[0].maxY + rows[1].minY) / 2)
        try click(hosting, at: gap)
        settle(hosting, 0.3)
        XCTAssertNil(history.thread, "a click between two rows opens no thread")
        XCTAssertEqual(try bands(hosting), [], "and selects none")
        try click(hosting, at: CGPoint(x: 700, y: rows[1].minY + 2))
        XCTAssertTrue(wait { history.thread != nil }, "a click on the row's own edge opens it")
    }

    /// The list's content is at most 960 wide, from the left: with the panel closed the buttons end where the 960 wide rows' time column begins, not at the window's edge.
    func testTheListIsAtMost960WideAndAlignedLeft() throws {
        let hosting = host(channel: nil, onBoard: true)
        XCTAssertTrue(wait { !FocusProxies.controls(in: hosting).filter { abs($0.height - 28) < 1 }.isEmpty }, "the rows' buttons are drawn")
        FocusProxies.settle(hosting)
        let buttons = FocusProxies.controls(in: hosting).filter { abs($0.height - 28) < 1 && $0.minX > Columns.sidebarDefault }
        // The list's own left edge: the left of its rows (the whole row is a button, as high as the row), wherever the sidebar ends.
        let left = try XCTUnwrap(FocusProxies.controls(in: hosting).filter { abs($0.height - 48) < 1 && $0.minX > Columns.sidebarDefault }.map(\.minX).min())
        let rightmost = try XCTUnwrap(buttons.map(\.maxX).max())
        // The row's 12 of padding, the 72 point time column and the gap before it: the buttons end 96 points before the content's right edge, which is 960 from its left.
        XCTAssertEqual(rightmost, left + 960 - 12 - SessionRowView.timeWidth - 12, accuracy: 2, "the content is 960 wide from the left (the buttons end at \(rightmost))")
        XCTAssertLessThan(rightmost, hosting.bounds.width - 300, "and the window is wider: the rest is empty")
    }

    // MARK: the keyboard

    private enum Key {
        case up, down, `return`, escape

        /// The key's code and its characters, as the keyboard sends them (the arrows are the function-key characters).
        var event: (code: UInt16, characters: String) {
            switch self {
            case .up: (126, String(UnicodeScalar(0xF700)!))
            case .down: (125, String(UnicodeScalar(0xF701)!))
            case .return: (36, "\r")
            case .escape: (53, "\u{1B}")
            }
        }
    }

    private func press(_ hosting: NSView, _ key: Key, times: Int = 1) throws {
        let window = try XCTUnwrap(hosting.window)
        let (code, characters) = key.event
        for _ in 0..<times {
            for type in [NSEvent.EventType.keyDown, .keyUp] {
                let event = try XCTUnwrap(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil,
                                                           characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code))
                window.sendEvent(event)
            }
            RunLoop.main.run(until: Date().addingTimeInterval(0.03))
        }
        settle(hosting, 0.1)
    }

    /// The frames of the board's rows, top to bottom, found by their own button (the whole row's, as high as the row): where the layout puts them, not where a sum says. The sample's three waiting rows,
    /// then four running, then the ended ones.
    private func rowFrames(_ hosting: NSView) -> [CGRect] {
        FocusProxies.controls(in: hosting).filter { abs($0.height - 48) < 1 && $0.minX > Columns.sidebarDefault }.sorted { $0.minY < $1.minY }
    }

    /// The controls of a line of text in the lower half of `row` (its second line: the channel's name, the detail), the narrowest first.
    private func metaControls(of row: CGRect, in hosting: NSView) -> [CGRect] {
        FocusProxies.controls(in: hosting).filter { $0.minX > Columns.sidebarDefault && $0.height < 24 && $0.midY > row.midY && $0.maxY < row.maxY }.sorted { $0.width < $1.width }
    }

    /// Whether the band of the `index`th row of the board is on: a point of its top padding, which no glyph reaches, differs from the ground under the last row. The band and the ground are 20 points of 255
    /// apart, less than the bitmap's own shift of both, so each is read against the other and never against the token.
    private func isBanded(_ hosting: NSView, row index: Int) throws -> Bool {
        let frames = rowFrames(hosting)
        guard index < frames.count else { return false }
        let ground = try color(hosting, at: CGPoint(x: 700, y: 850))
        let sample = try color(hosting, at: CGPoint(x: 700, y: frames[index].minY + 3))
        return zip(ground, sample).reduce(0) { $0 + abs($1.0 - $1.1) } > 20
    }

    /// Turns the run loop until the list holds the keyboard (SwiftUI's focus has reached the window).
    private func awaitKeyboard(_ hosting: NSView) {
        XCTAssertTrue(wait { hosting.window?.firstResponder.map { String(describing: type(of: $0)).contains("KeyViewProxy") } == true }, "the list took the keyboard")
    }

    private func bands(_ hosting: NSView, rows: Int = 12) throws -> [Int] { try (0..<rows).filter { try isBanded(hosting, row: $0) } }

    func testTheArrowsMoveTheSelectionBetweenTheRowsAndReturnOpensItsThreadInThePanel() throws {
        let hosting = host(channel: nil, onBoard: true)
        awaitKeyboard(hosting)
        XCTAssertEqual(try bands(hosting), [], "no row is selected before a key")
        try press(hosting, .down)
        XCTAssertEqual(try bands(hosting), [0], "the first arrow starts on the first row")
        try press(hosting, .down, times: 2)
        XCTAssertEqual(try bands(hosting), [2], "down moves one row at a time, across the headings")
        try press(hosting, .up)
        XCTAssertEqual(try bands(hosting), [1])
        XCTAssertNil(history.thread, "moving the selection opens nothing")
        try press(hosting, .return)
        wait { history.thread != nil }
        XCTAssertEqual(history.thread?.channel, board.channels[2], "Return opens the selected row's thread (the second waiting row is in #dev), in the panel, the board still in the centre")
        XCTAssertTrue(history.onBoard)
        settle(hosting, 0.3)
        XCTAssertEqual(try bands(hosting), [1], "the opened row is the chosen one")
    }

    func testTheFirstRowIsTheStartAndTheSelectionHoldsAtTheTop() throws {
        let hosting = host(channel: nil, onBoard: true)
        awaitKeyboard(hosting)
        try press(hosting, .up, times: 3)
        XCTAssertEqual(try bands(hosting), [0], "up from nothing starts on the first row and holds at the top")
        try press(hosting, .return)
        wait { history.thread != nil }
        XCTAssertEqual(history.thread?.channel, ops, "the first waiting row is in #ops")
    }

    func testEscClosesThePanelAndTheSelectionStartsOnThePanelsThread() throws {
        let hosting = host(channel: nil, onBoard: true)
        try openFirstRow(hosting)
        try press(hosting, .down)
        XCTAssertEqual(try bands(hosting), [3], "the selection starts on the thread the panel shows (the third row) and the arrow moves from it")
        try press(hosting, .escape)
        wait { history.thread == nil }
        XCTAssertNil(history.thread, "Esc closes the panel")
        XCTAssertTrue(history.onBoard, "and leaves the board")
        try press(hosting, .down)
        XCTAssertEqual(try bands(hosting), [0], "with the panel closed the keys are still the list's: the selection starts again on the first row")
        try press(hosting, .escape)
        XCTAssertTrue(history.onBoard, "Esc with no panel does nothing")
    }

    func testTheArrowsAreTheComposersWhileItHoldsTheKeyboard() throws {
        let hosting = host(channel: nil, onBoard: true)
        try openFirstRow(hosting)
        XCTAssertEqual(try bands(hosting), [2])
        let field = try XCTUnwrap(find(NSTextView.self, in: hosting).first { $0.isEditable && $0.convert($0.bounds, to: hosting).minX > 800 }, "the panel's composer")
        XCTAssertTrue(try XCTUnwrap(hosting.window).makeFirstResponder(field))
        try press(hosting, .down, times: 2)
        XCTAssertEqual(try bands(hosting), [2], "the arrows went to the composer: the board's selection did not move")
        try press(hosting, .return)
        XCTAssertTrue(sent.isEmpty, "nothing typed, nothing sent; Return was the composer's too")
        try press(hosting, .escape)
        wait { history.thread == nil }
        XCTAssertNil(history.thread, "Esc in the composer closes the panel, as before")
        try press(hosting, .down)
        XCTAssertEqual(try bands(hosting), [0], "the keys came back to the list with the panel: an arrow selects the first row")
    }

    /// A click on the row already open takes the selection back to it: the arrows had moved the band elsewhere, and a click is the owner's choice of that row.
    func testAClickOnTheRowAlreadyOpenTakesTheSelectionBackToIt() throws {
        let hosting = host(channel: nil, onBoard: true)
        try openFirstRow(hosting)
        awaitKeyboard(hosting)
        try press(hosting, .down)
        XCTAssertEqual(try bands(hosting), [3], "precondition: the arrow moved the band off the panel's row")
        // The panel is open: the board's column is 248 to about 880 wide, and the title block's blank is left of the buttons.
        try click(hosting, at: CGPoint(x: 560, y: try XCTUnwrap(rowFrames(hosting).dropFirst(2).first, "the third row is drawn").midY))
        settle(hosting, 0.3)
        XCTAssertEqual(history.thread, place, "the panel still shows the same thread")
        XCTAssertEqual(try bands(hosting), [2], "the band is back on the row that was clicked")
    }

    /// A model of `demo` with a session that waits on a command and `count` ended ones (`endedSessions`: `Ended`'s rows), so that the board is the waiting row and Ended's fold of ten.
    private func waitingWithEnded(_ count: Int) -> (model: ReadingModel, waiting: MessageRef) {
        var model = endedSessions(count)
        let prompt = message(2, 500, in: demo, from: Samples.alice, ["text": "Approve this"], to: Samples.mini, ago: 200)
        model.take(view: prompt.view)
        model.take(view: message(3, 501, in: demo, from: Samples.mini, [:], re: prompt.ref, ago: 190).view)
        let request: [String: Any] = ["type": "permission", "toolName": "Bash", "title": NSNull(), "description": NSNull(), "plan": NSNull(), "input": ["command": "touch x"]]
        model.take(view: message(9, 502, in: demo, from: Samples.mini, ["thread": prompt.ref.hex, "request": request, "title": "Waiting"], re: prompt.ref, ago: 180).view)
        return (model, prompt.ref)
    }

    /// A row the arrows moved to that leaves the rows on screen is no selection: the band goes back to the panel's row, and the next arrow starts again from it.
    func testARowTheArrowsMovedToThatLeavesTheBoardIsNoSelection() throws {
        // The waiting row and eleven ended sessions: ten show before `Show N more`.
        let (model, waiting) = waitingWithEnded(11)
        let hosting = host(channel: nil, onBoard: true, model: model)
        try click(hosting, at: CGPoint(x: 700, y: try XCTUnwrap(rowFrames(hosting).first, "the waiting row is drawn").midY))
        wait { history.thread != nil }
        XCTAssertEqual(history.thread, HistoryModel.Key(channel: demo, thread: waiting.hex), "the row opened its thread")
        settle(hosting)
        awaitKeyboard(hosting)
        func visible() -> [SessionsBoard.Row] { SessionsBoard(reading: conversation.reading, history: history, now: Date()).visible(showingAllEnded: false) }
        wait { visible().count == 11 }
        try press(hosting, .down, times: 20)
        XCTAssertEqual(try bands(hosting, rows: 11), [10], "precondition: the arrows reached the last row on screen")
        let last = try XCTUnwrap(visible().last).location
        // A newer ended session takes the group's first place, and the oldest of its ten goes off the screen.
        let prompt = message(2, 950, in: demo, from: Samples.alice, ["text": "Newest"], to: Samples.mini, ago: 23_500)
        conversation.apply(.delivered([prompt.view, message(5, 951, in: demo, from: Samples.mini, ["thread": prompt.ref.hex, "markdown": "Done."], re: prompt.ref, ago: 23_400).view]))
        hosting.rootView = AnyView(MainWindow(model: conversation.reading, composers: composers, history: conversation.history, channel: nil, thread: nil, onBoard: true).environment(\.columnsStore, columns))
        XCTAssertTrue(wait { !visible().map(\.location).contains(last) }, "the last row left the screen")
        settle(hosting, 0.3)
        XCTAssertEqual(try bands(hosting, rows: 11), [0], "the band is back on the panel's row, not lost with the row that left")
        try press(hosting, .down)
        XCTAssertEqual(try bands(hosting, rows: 11), [1], "the next arrow moves on from the panel's row")
    }

    func testAnArrowMovesTheSelectionFromThePanelsRowWhenTheListHasTheKeyboard() throws {
        let hosting = host(channel: nil, onBoard: true)
        awaitKeyboard(hosting)
        try press(hosting, .down, times: 3)
        try press(hosting, .return)
        wait { history.thread != nil }
        XCTAssertEqual(history.thread, place)
        settle(hosting, 0.3)
        try press(hosting, .down)
        XCTAssertEqual(try bands(hosting), [3], "the list kept the keyboard after Return: the selection leaves the panel's row for the next")
        try press(hosting, .up, times: 2)
        XCTAssertEqual(try bands(hosting), [1])
        XCTAssertEqual(history.thread, place, "the panel still shows the thread it was opened on, until Return")
    }

    /// Keys typed in a row's request popover stay the popover's: the list under it neither moves its selection nor opens a row. Under XCTest the popover never becomes the key window, so the events go to its
    /// window directly, which is the path a key takes to a view in it.
    func testKeysTypedInARowsPopoverAreNotTheLists() throws {
        let hosting = host(channel: nil, onBoard: true)
        awaitKeyboard(hosting)
        try press(hosting, .down)
        XCTAssertEqual(try bands(hosting), [0], "precondition: the first row is selected")
        FocusProxies.settle(hosting)
        // The first row's detail, the last control of the line under its title.
        let line = FocusProxies.controls(in: hosting).filter { $0.minX > Columns.sidebarDefault && $0.height > 10 && $0.height < 19 && $0.midY > 115 && $0.midY < 150 }.sorted { $0.minX < $1.minX }
        let detail = try XCTUnwrap(line.last, "the first row's detail: \(line)")
        try click(hosting, at: CGPoint(x: detail.midX, y: detail.midY))
        func popovers() -> [NSWindow] { NSApp.windows.filter { $0.isVisible && String(describing: type(of: $0)).contains("Popover") && $0.contentView != nil } }
        XCTAssertTrue(wait { !popovers().isEmpty }, "the detail opened its popover")
        let popover = try XCTUnwrap(popovers().first)
        settle(hosting, 0.5)
        for (code, characters) in [(UInt16(125), String(UnicodeScalar(0xF701)!)), (UInt16(125), String(UnicodeScalar(0xF701)!)), (UInt16(36), "\r")] {
            for type in [NSEvent.EventType.keyDown, .keyUp] {
                popover.sendEvent(try XCTUnwrap(NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: popover.windowNumber, context: nil,
                                                                 characters: characters, charactersIgnoringModifiers: characters, isARepeat: false, keyCode: code)))
            }
            RunLoop.main.run(until: Date().addingTimeInterval(0.05))
        }
        settle(hosting, 0.5)
        XCTAssertNil(history.thread, "Return in the popover opened no row under it")
        XCTAssertEqual(try bands(hosting), [0], "the arrows in the popover did not move the list's selection")
    }

    func testTheListIsReachedAcrossTheGroupsAndAFoldedEndedRowIsNot() throws {
        // The waiting row, and eleven ended sessions: ten show before `Show N more`.
        let hosting = host(channel: nil, onBoard: true, model: waitingWithEnded(11).model)
        awaitKeyboard(hosting)
        func visible() -> [SessionsBoard.Row] { SessionsBoard(reading: conversation.reading, history: history, now: Date()).visible(showingAllEnded: false) }
        wait { visible().count == 11 }
        let rows = visible()
        XCTAssertEqual(rows.count, 11, "one waiting, ten ended")
        try press(hosting, .down, times: 20)
        try press(hosting, .return)
        wait { history.thread != nil }
        let last = try XCTUnwrap(rows.last)
        XCTAssertEqual(history.thread, HistoryModel.Key(channel: last.channel, thread: last.key), "down holds at the last row on screen: the folded rows are not reached")
    }

    // MARK: read marks

    /// Marks over a floor long before the fixtures' times, in memory: every reply of the board's sample is after it.
    private func readMarks() -> ReadMarks { ReadMarks(store: nil) { Date(timeIntervalSince1970: 1) } }

    private func thread(_ key: String, in channel: Data) -> MessageThread { conversation.reading.channels[channel]!.threads[key]! }

    /// The window over the sample as it is now, in the same state (the same `@State`): what a delivery redraws.
    private func redraw(_ hosting: NSHostingView<AnyView>, marks: ReadMarks, channel: Data?, thread: String?) {
        hosting.rootView = AnyView(MainWindow(model: conversation.reading, readMarks: marks, composers: composers, history: conversation.history, channel: channel, thread: thread, onBoard: false).environment(\.columnsStore, columns))
    }

    func testTheThreadTheColumnDrawsIsMarkedReadAndALaterReplyMarksItAgain() throws {
        let marks = readMarks()
        let key = board.firstWaiting.thread
        let hosting = host(channel: demo, thread: key, onBoard: false, readMarks: marks)
        XCTAssertTrue(wait { !marks.isUnread(thread: thread(key, in: demo), in: demo) }, "the thread the column draws is read")
        let other = try XCTUnwrap(conversation.reading.channels[demo]?.threads.values.first { $0.key != key && $0.isSession }, "another session of #demo")
        XCTAssertTrue(marks.isUnread(thread: other, in: demo), "no other thread is marked by it")
        let root = try XCTUnwrap(MessageRef(id: key))
        conversation.apply(.delivered([message(5, 800, in: demo, from: Samples.mini, ["thread": key, "markdown": "One more thing."], re: root, ago: 20).view]))
        XCTAssertTrue(marks.isUnread(thread: thread(key, in: demo), in: demo), "precondition: the reply is later than the mark")
        redraw(hosting, marks: marks, channel: demo, thread: key)
        XCTAssertTrue(wait { !marks.isUnread(thread: thread(key, in: demo), in: demo) }, "a reply that lands while the column draws the thread is read as it comes")
    }

    func testAThreadUnderTheFilesPanelIsNotMarkedAndIsWhenItsPanelIsBack() throws {
        let marks = readMarks()
        let key = board.firstWaiting.thread
        let hosting = host(channel: demo, thread: key, onBoard: false, readMarks: marks)
        XCTAssertTrue(wait { !marks.isUnread(thread: thread(key, in: demo), in: demo) })
        let selector = PanelSelectorDriver(hosting: hosting, options: [.thread, .files])
        try selector.click(.files)
        XCTAssertEqual(try selector.chosen(), .files, "the Files panel is in the column: the thread is only held under it")
        let root = try XCTUnwrap(MessageRef(id: key))
        conversation.apply(.delivered([message(5, 801, in: demo, from: Samples.mini, ["thread": key, "markdown": "Meanwhile."], re: root, ago: 20).view]))
        redraw(hosting, marks: marks, channel: demo, thread: key)
        settle(hosting, 0.5)
        XCTAssertTrue(marks.isUnread(thread: thread(key, in: demo), in: demo), "the Files panel does not draw the reply: it stays unread")
        try selector.click(.thread)
        XCTAssertEqual(try selector.chosen(), .thread)
        XCTAssertTrue(wait { !marks.isUnread(thread: thread(key, in: demo), in: demo) }, "the thread's panel is back in the column: the reply is read")
    }

    func testAnEndedThreadOpenedFromTheBoardIsReadAndLosesItsDotAndTheOthersKeepTheirs() throws {
        let marks = readMarks()
        let hosting = host(channel: nil, onBoard: true, readMarks: marks)
        awaitKeyboard(hosting)
        func ended() -> [SessionsBoard.Row] { let board = SessionsBoard(reading: conversation.reading, history: history, now: Date(), readMarks: marks); return board.recent + board.ended }
        XCTAssertTrue(wait { ended().count == 5 })
        XCTAssertEqual(ended().map(\.unread), [true, true, true, true, true], "every ended row has a reply nobody read")
        // The oldest ended row is the twelfth of the board: eleven arrows after the first.
        try press(hosting, .down, times: 12)
        try press(hosting, .return)
        wait { history.thread != nil }
        let last = try XCTUnwrap(ended().last)
        XCTAssertEqual(history.thread, HistoryModel.Key(channel: last.channel, thread: last.key))
        XCTAssertTrue(wait { !marks.isUnread(thread: thread(last.key, in: last.channel), in: last.channel) }, "opening the thread read it")
        XCTAssertEqual(ended().map(\.unread), [true, true, true, true, false], "its row has no dot now, the others keep theirs")
    }

    // MARK: `#channel` on a row

    func testAClickOnTheChannelNameOfARowOpensTheChannelAtItsThreadAndTheRestOfTheRowStillOpensThePanel() throws {
        let hosting = host(channel: ops, onBoard: true)
        FocusProxies.settle(hosting)
        // The third waiting row is the one of `board.firstWaiting`, in #demo: its second line is the narrowest control in the lower half of the row.
        let meta = metaControls(of: try XCTUnwrap(rowFrames(hosting).dropFirst(2).first, "the third row is drawn"), in: hosting)
        let name = try XCTUnwrap(meta.first, "the channel's name is a control of the row")
        XCTAssertLessThan(name.width, 90, "`#demo` alone: \(meta)")
        try click(hosting, at: CGPoint(x: name.midX, y: name.midY))
        XCTAssertTrue(wait { !history.onBoard }, "the click left the board")
        XCTAssertEqual(history.shown, demo, "for the row's channel")
        settle(hosting, 0.5)
        XCTAssertEqual(history.thread, place, "with the session's thread open, which is its first message selected in the channel")
    }

    /// The text views of the centre column that hold `text`, and how tall a part of each the channel's scroll view shows. The panel's own copy of a message is in the column on the right, never counted.
    private func shown(_ text: String, in hosting: NSView) -> [CGFloat] {
        let scrolls = find(NSScrollView.self, in: hosting).filter { $0.convert($0.bounds, to: hosting).midX > Columns.sidebarDefault && $0.convert($0.bounds, to: hosting).midX < 700 && ($0.documentView?.frame.height ?? 0) > 500 }
        return scrolls.flatMap { scroll in
            find(NSTextView.self, in: scroll).filter { $0.string.contains(text) }.map { scroll.contentView.convert($0.bounds, from: $0).intersection(scroll.contentView.bounds).height }
        }
    }

    /// `#channel` on a row shows the channel at the message that started the session (revision spec, I), and a message that comes after does not take the channel back to its end. A scroll test: the root's
    /// row is in view (some of its text is, never an offset), as on the macOS 15 floor, which the `App on macOS 15` job judges.
    func testTheChannelNameOfARowShowsTheChannelAtTheMessageThatStartedTheSession() throws {
        let root = "Unicode RLO override echo"
        var model = board.model
        // Sixty messages after the session's first one: it is far above the channel's end, where a channel opens.
        for n in 0..<60 {
            model.take(view: message(1, 2000 + n, in: demo, from: Samples.alice, ["text": "Filler message number \(n) in the channel, with a few words more."], ago: 100 - Double(n) / 2).view)
        }
        let hosting = host(channel: ops, onBoard: true, model: model)
        FocusProxies.settle(hosting)
        // The third waiting row is the session of `board.firstWaiting`, in #demo.
        let meta = metaControls(of: try XCTUnwrap(rowFrames(hosting).dropFirst(2).first, "the third row is drawn"), in: hosting)
        let name = try XCTUnwrap(meta.first, "the channel's name is a control of the row")
        try click(hosting, at: CGPoint(x: name.midX, y: name.midY))
        XCTAssertTrue(wait { !history.onBoard }, "the click left the board")
        XCTAssertEqual(history.shown, demo)
        XCTAssertTrue(wait { (shown(root, in: hosting).max() ?? 0) > 8 }, "the channel shows the message that started the session: \(shown(root, in: hosting))")
        // A message arrives: the channel grows under the owner and stays where it was sent.
        let height = { self.find(NSScrollView.self, in: hosting).compactMap(\.documentView?.frame.height).filter { $0 > 500 }.max() ?? 0 }
        let before = height()
        conversation.apply(.delivered([message(1, 3000, in: demo, from: Samples.alice, ["text": "A late message."], ago: 1).view]))
        hosting.rootView = AnyView(MainWindow(model: conversation.reading, composers: composers, history: conversation.history, channel: nil, thread: nil, onBoard: true).environment(\.columnsStore, columns))
        XCTAssertTrue(wait { height() > before }, "the late message was drawn")
        settle(hosting, 0.5)
        XCTAssertGreaterThan(shown(root, in: hosting).max() ?? 0, 8, "the channel did not follow the new message to its end")
    }

    // MARK: the channel the sidebar opens after a `#channel` click

    private var devChannel: Data { board.channels[2] }

    /// The board's sample with a session in #demo that waits longest (the first row), whose prompt is `text`, and sixty messages in #dev whose positions run over the prompt's.
    private func modelWithPrompt(_ text: String) -> ReadingModel {
        var model = board.model
        let prompt = message(2, 5000, in: demo, from: Samples.alice, ["text": text], to: Samples.mini, ago: 3700)
        model.take(view: prompt.view)
        model.take(view: message(3, 5001, in: demo, from: Samples.mini, [:], re: prompt.ref, ago: 3650).view)
        model.take(view: message(9, 5002, in: demo, from: Samples.mini, ["thread": prompt.ref.hex, "title": "Waiting", "request": ["type": "permission", "toolName": "Bash", "title": NSNull(), "description": NSNull(), "plan": NSNull(), "input": ["command": "touch scratch.txt"]]], re: prompt.ref, ago: 3600).view)
        for n in 0..<60 {
            model.take(view: message(1, 4990 + n, in: devChannel, from: Samples.alice, ["text": String(format: "Dev filler #%03d.", n)], ago: 100 - Double(n) / 2).view)
        }
        return model
    }

    /// The channel's scroll view: the centre column's with the tallest document.
    private func channelScroll(_ hosting: NSView) -> NSScrollView? {
        find(NSScrollView.self, in: hosting).filter { $0.convert($0.bounds, to: hosting).minX > Columns.sidebarDefault - 2 }.max { ($0.documentView?.frame.height ?? 0) < ($1.documentView?.frame.height ?? 0) }
    }

    /// How far the channel's view stands from its end, in points.
    private func fromEnd(_ hosting: NSView) throws -> CGFloat {
        let scroll = try XCTUnwrap(channelScroll(hosting), "the channel's scroll view")
        return (scroll.documentView?.frame.height ?? 0) - scroll.contentView.bounds.maxY
    }

    /// Clicks the first row's `#channel` (the prompt of that session is `text`), then #dev in the sidebar, lets a message arrive in #dev, and returns how far #dev's view stood from its end on opening and after the message.
    private func openDevAfterReveal(promptText text: String) throws -> (opened: CGFloat, afterMessage: CGFloat) {
        let hosting = host(channel: ops, onBoard: true, model: modelWithPrompt(text))
        FocusProxies.settle(hosting)
        let line = FocusProxies.controls(in: hosting).filter { $0.minX > Columns.sidebarDefault && $0.height > 10 && $0.height < 19 && $0.midY > 115 && $0.midY < 150 }.sorted { $0.minX < $1.minX }
        let name = try XCTUnwrap(line.first, "the first row's channel name: \(line)")
        try click(hosting, at: CGPoint(x: name.midX, y: name.midY))
        XCTAssertTrue(wait { !history.onBoard }, "the click left the board")
        XCTAssertEqual(history.shown, demo)
        settle(hosting, 1.0)
        try clickAround(hosting, area: CGRect(x: 100, y: 112, width: 1, height: 320), step: 8, until: { history.shown == devChannel && !history.onBoard })
        XCTAssertEqual(history.shown, devChannel, "the sidebar chose #dev")
        settle(hosting, 1.5)
        let opened = try fromEnd(hosting)
        conversation.apply(.delivered([message(1, 5100, in: devChannel, from: Samples.alice, ["text": "A late message in dev."], ago: 1).view]))
        hosting.rootView = AnyView(MainWindow(model: conversation.reading, composers: composers, history: conversation.history, channel: nil, thread: nil, onBoard: false).environment(\.columnsStore, columns))
        settle(hosting, 1.5)
        return (opened, try fromEnd(hosting))
    }

    /// The tolerance of "at its end": a rendering difference between OS versions cannot cross it, the height of a message does.
    private let atEnd: CGFloat = 24

    /// A root shorter than the view, brought into view by the `#channel` click: the next channel the sidebar opens opens at its end and follows it.
    func testNextChannelOpensAtItsEndAfterARevealOfAShortRoot() throws {
        let r = try openDevAfterReveal(promptText: "A short root prompt")
        XCTAssertLessThan(abs(r.opened), atEnd, "#dev did not open at its end")
        XCTAssertLessThan(abs(r.afterMessage), atEnd, "#dev did not follow a new message to its end")
    }

    /// A root taller than four viewports never reaches the visibility that ends the reveal: the next channel the sidebar opens still opens at its end and follows it.
    func testNextChannelOpensAtItsEndAfterARevealOfATallRoot() throws {
        let tall = "A tall root prompt\n\n" + (0..<300).map { "Pasted log line \($0) with some words to fill it." }.joined(separator: "\n\n")
        let r = try openDevAfterReveal(promptText: tall)
        XCTAssertLessThan(abs(r.opened), atEnd, "#dev did not open at its end")
        XCTAssertLessThan(abs(r.afterMessage), atEnd, "#dev did not follow a new message to its end")
    }
}
