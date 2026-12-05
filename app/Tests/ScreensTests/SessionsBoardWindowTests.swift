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
        if floorMoves, !finishes { floorValue -= 1 }
        var effect: [String: HostValue] = ["do": .string("page"), "page": .number(Double(pages)), "channel": .bytes(channel), "done": .bool(finishes)]
        if let root { effect["root"] = .object(["device": .bytes(root.device), "name": .bytes(root.name)]) }
        model?.apply(.page(.object(effect)))
        return .asked(page: pages)
    }
}

@MainActor
final class SessionsBoardWindowTests: XCTestCase {
    private let board = Samples.board(now: Date())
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
    private func host(channel: Data?, thread: String? = nil, onBoard: Bool, loaded: Bool = true, model: ReadingModel? = nil) -> NSHostingView<AnyView> {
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
        let hosting = NSHostingView(rootView: AnyView(MainWindow(model: reading, composers: composers, history: conversation.history, channel: channel, thread: thread, onBoard: onBoard).environment(\.columnsStore, columns)))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900), styleMask: [.titled], backing: .buffered, defer: false)
        // The light appearance, whatever the machine's: the colours read below are the tokens' light values.
        window.appearance = NSAppearance(named: .aqua)
        hosting.appearance = NSAppearance(named: .aqua)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.makeKeyAndOrderFront(nil)
        windows.append(window)
        settle(hosting, 0.6)
        return hosting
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
    private var history: HistoryModel { conversation.history }
    private var demo: Data { board.channels[0] }
    private var ops: Data { board.channels[3] }
    private var place: HistoryModel.Key { HistoryModel.Key(channel: board.firstWaiting.channel, thread: board.firstWaiting.thread) }

    private func openBoard(_ hosting: NSView) throws {
        try clickAround(hosting, area: Self.entry, until: { history.onBoard })
        XCTAssertTrue(history.onBoard, "the Sessions entry shows the board")
        settle(hosting)
    }

    /// The first waiting row, which opens the thread of `board.firstWaiting`: one click in the blank of its title block, between its line and its chip. A grid of clicks would open
    /// the panel again after a rule closed it, and hide that rule.
    private func openFirstRow(_ hosting: NSView) throws {
        try click(hosting, at: CGPoint(x: 700, y: 125))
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
        // The channel row `demo` is the first of the list, 162 points down: chosen it is on `side-raised`, the sidebar's ground otherwise, which is read at a point of no row.
        let ground = try color(hosting, at: CGPoint(x: 150, y: 600))
        XCTAssertNotEqual(try color(hosting, at: CGPoint(x: 150, y: 162)), ground, "the channel row is chosen while the channel shows")
        XCTAssertEqual(SessionsBoard.waitingTotal(in: board.model), 3)
        try openBoard(hosting)
        XCTAssertNil(history.shown, "the board is on screen, no channel")
        // The badge's red, left of its digit: the sidebar's ground is blue.
        // Awaited: in a parallel run the sidebar can be drawn a turn later than the board.
        var badge: [Int] = []
        let red = wait {
            badge = (try? color(hosting, at: CGPoint(x: 210, y: 97))) ?? []
            return badge.count == 3 && badge[0] > 150 && badge[1] < 110
        }
        XCTAssertTrue(red, "the entry's badge: the count of every waiting session, \(badge)")
        // Read once the sidebar is drawn (the badge above): before it, the row's point reads the ground whatever is chosen.
        XCTAssertEqual(try color(hosting, at: CGPoint(x: 150, y: 162)), ground, "no channel row is chosen on the board")
    }

    func testAChannelRowLeavesTheBoardAndShowsTheChannel() throws {
        let hosting = host(channel: demo, onBoard: true)
        XCTAssertTrue(history.onBoard)
        try clickAround(hosting, area: CGRect(x: 100, y: 248, width: 40, height: 20), until: { !history.onBoard })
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
        try clickAround(hosting, area: CGRect(x: 100, y: 248, width: 40, height: 20), until: { !history.onBoard })
        wait { history.thread == nil }
        XCTAssertNil(history.thread, "the panel of a thread of #demo closes when #ops is chosen")
        XCTAssertEqual(history.shown, ops)

        let again = host(channel: ops, onBoard: true)
        try openFirstRow(again)
        // `demo` is the first row: the thread's own channel.
        try clickAround(again, area: CGRect(x: 100, y: 152, width: 40, height: 20), until: { !history.onBoard })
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

    /// A message as the link delivers it, in position `position` of `channel`.
    private func message(_ kind: Int, _ position: Int, in channel: Data, from sender: Data, _ body: [String: Any], to: Data? = nil, re: MessageRef? = nil) -> (view: HostValue, ref: MessageRef) {
        let name = Data([UInt8(position / 256), UInt8(position % 256)] + Array(repeating: 7, count: 14))
        var fields = body
        let thread = (fields.removeValue(forKey: "thread") as? String).flatMap(MessageRef.init(id:))
        let text = String(decoding: try! JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys]), as: UTF8.self)
        let view = HostValue.object([
            "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(channel), "sender": .bytes(sender),
            "name": .bytes(name), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(Date().timeIntervalSince1970 * 1000 - 3_600_000),
            "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array([]),
            "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
            "thread": thread.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
            "text": .string(text), "again": .bool(false),
        ])
        return (view, MessageRef(device: sender, name: name))
    }

    /// A model of one channel with a message in it and no session.
    private func quietModel() -> ReadingModel {
        var model = ReadingModel()
        model.take(view: message(1, 1, in: demo, from: Samples.alice, ["text": "hello"]).view)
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
}
