// An approval row never offers Allow or Run beside a command whose end is not shown (#358, sessions board design 2, "A row"). Where the detail is whole on the row nothing changes; where the row's
// width cuts it, or it holds a line break, an icon takes the primary button's place and opens a popover with the whole command and the two answers.
// What the rule decides is read from the model (`answers.plain`, `cut`, `presents`, the card the actions hold); a window holds only what a window shows: the buttons of a hosted row, clicked at the
// frames SwiftUI gives their focus proxies (never a scan), the icon opening a popover that draws the request's card, and the request's change closing it. What an answer sends is the card's own.
import AppKit
import Conversation
import DesignSystem
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

@MainActor
final class SessionRowWholeCommandTests: XCTestCase {
    private final class Counts {
        var opened = 0, primary = 0, secondary = 0, stopped = 0
    }

    private let now = Date(timeIntervalSince1970: 1_764_000_000)
    private let alice = Samples.alice, bot = Samples.mini, channel = Data(repeating: 0x41, count: 32)
    private var windows: [NSWindow] = []
    private var sent: [String] = []

    override func tearDown() {
        // A popover goes with the window it is anchored to. Closing its own window directly (a sweep of `NSApp.windows`) over-releases it: AppKit warns, and the test process dies with a bad access
        // at the end of the test, once an earlier suite has left the autorelease pool in the state that shows it.
        windows.forEach { $0.close() }
        windows = []
        RunLoop.main.run(until: Date().addingTimeInterval(0.05))
    }

    // MARK: the fixture

    private enum Request {
        case shell(String)
        case bash(String)
        /// A permission of `tool` over `input`, with the request's own `description` where given.
        case permission(tool: String, input: [String: Any], description: String? = nil)
        case file(String)
        case question

        var body: [String: Any] {
            switch self {
            case .shell(let command): ["type": "shell", "command": command, "folder": "/work"]
            case .bash(let command): Request.permission(tool: "Bash", input: ["command": command]).body
            case .file(let path): Request.permission(tool: "Edit", input: ["file_path": path]).body
            case .permission(let tool, let input, let description):
                ["type": "permission", "toolName": tool, "title": NSNull(), "description": description ?? NSNull(), "plan": NSNull(), "input": input]
            case .question:
                ["type": "question", "title": NSNull(), "questions": [["header": "Name", "text": "Which name do you prefer, Board or Sessions?", "multiSelect": false,
                                                                      "options": [["label": "Board", "description": NSNull(), "preview": NSNull()], ["label": "Sessions", "description": NSNull(), "preview": NSNull()]]]]]
            }
        }
    }

    /// One session of alice's with `bot` that waits on its requests, in order: the reading the composers answer over, which a test moves on with `answerElsewhere`.
    @MainActor private final class Scene {
        let conversation = ConversationModel()
        var composers: Composers!
        var requests: [MessageRef] = []
        private var position = 0
        private let now: Date, channel: Data, alice: Data, bot: Data

        init(now: Date, channel: Data, alice: Data, bot: Data) { (self.now, self.channel, self.alice, self.bot) = (now, channel, alice, bot) }

        @discardableResult
        func put(_ kind: Int, _ sender: Data, _ body: [String: Any], to: Data? = nil, re: MessageRef? = nil, ago: Double) -> MessageRef {
            position += 1
            let name = Data(repeating: UInt8(position), count: 16)
            var fields = body
            let thread = (fields.removeValue(forKey: "thread") as? String).flatMap(MessageRef.init(id:)) // the header's, not the body's
            let text = String(decoding: try! JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys]), as: UTF8.self)
            conversation.apply(.delivered([.object([
                "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(channel), "sender": .bytes(sender),
                "name": .bytes(name), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number((now.timeIntervalSince1970 - ago) * 1000),
                "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array([]),
                "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
                "thread": thread.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
                "text": .string(text), "again": .bool(false),
            ])]))
            return MessageRef(device: sender, name: name)
        }

        var root: MessageRef { MessageRef(device: alice, name: Data(repeating: 1, count: 16)) }

        /// The bot withdraws nothing: it says the owner answered `request` somewhere else (kind 11, `answered`).
        func answerElsewhere(_ index: Int) {
            put(11, bot, ["thread": root.hex, "answered": true], re: requests[index], ago: 10 - Double(index))
        }

        private var board: SessionsBoard { SessionsBoard(model: conversation.reading, channels: [channel], done: [channel], floors: [:], now: now) }

        /// The board's first waiting row, now.
        func row() throws -> SessionsBoard.Row { try XCTUnwrap(board.waiting.first) }

        /// The first row of a session no longer waiting, now.
        func rowNotWaiting() throws -> SessionsBoard.Row { try XCTUnwrap((board.running + board.ended).first) }
    }

    private func scene(_ requests: [Request]) -> Scene {
        let scene = Scene(now: now, channel: channel, alice: alice, bot: bot)
        let root = scene.put(2, alice, ["text": "Run the checks"], to: bot, ago: 130)
        scene.put(3, bot, [:], re: root, ago: 120)
        for (index, request) in requests.enumerated() {
            scene.requests.append(scene.put(9, bot, ["thread": root.hex, "request": request.body, "title": "Waiting"], re: root, ago: 60 - Double(index)))
        }
        var state = DevicesState()
        state.rows = [DeviceRow(id: alice, kind: .app, label: nil, shortForm: "", adder: .none, position: 0, active: true, isThisMac: true, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false),
                      DeviceRow(id: bot, kind: .bot, label: nil, shortForm: "", adder: .none, position: 1, active: true, isThisMac: false, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)]
        scene.composers = Composers(conversation: scene.conversation, devices: DevicesModel(state: state)) { [self] _, draft in
            sent.append("\(draft)")
            return .queued(name: Data(repeating: 0xE1, count: 16))
        }
        return scene
    }

    /// One session that waits on `request`: its waiting row, its model, and the composers that answer it.
    private func fixture(_ request: Request) throws -> (SessionsBoard.Row, ReadingModel, Composers) {
        let scene = scene([request])
        return (try scene.row(), scene.conversation.reading, scene.composers)
    }


    private func rowView(_ row: SessionsBoard.Row, model: ReadingModel, actions: SessionRowActions, compact: Bool = false, width: CGFloat = 900) -> AnyView {
        AnyView(SessionRowView(row: row, compact: compact, actions: actions, look: SessionRowLook(model: model, icons: [:], now: now)).frame(width: width, height: 56).background(PardnerColor.bg))
    }

    private func host(_ row: SessionsBoard.Row, model: ReadingModel, actions: SessionRowActions, compact: Bool = false, width: CGFloat = 900) -> NSHostingView<AnyView> {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: rowView(row, model: model, actions: actions, compact: compact, width: width))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: width, height: 56), styleMask: [.titled], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: .aqua)
        window.isReleasedWhenClosed = false
        window.contentView = hosting
        window.makeKeyAndOrderFront(nil)
        windows.append(window)
        settled(hosting)
        return hosting
    }

    /// Turns the run loop until `done` holds, at most 5 seconds.
    @discardableResult
    private func wait(until done: () -> Bool) -> Bool {
        let end = Date().addingTimeInterval(5)
        while !done() {
            if Date() >= end { return false }
            RunLoop.main.run(until: Date().addingTimeInterval(0.02))
        }
        return true
    }

    private func settled(_ view: NSView) { FocusProxies.settle(view) }

    /// The row's actions over the real composers, counting each press without passing it on, so that the buttons stay on the row to be pressed again.
    private func counting(_ row: SessionsBoard.Row, _ composers: Composers, _ counts: Counts) -> SessionRowActions {
        var actions = SessionRowActions.of(row, composers: composers, open: { counts.opened += 1 })
        actions.answer = { primary in if primary { counts.primary += 1 } else { counts.secondary += 1 } }
        if actions.stop != nil { actions.stop = { counts.stopped += 1 } }
        return actions
    }

    private func click(_ view: NSView, at point: CGPoint) {
        let window = view.window!
        let location = view.convert(NSPoint(x: point.x, y: view.isFlipped ? point.y : view.bounds.height - point.y), to: nil)
        for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            let event = NSEvent.mouseEvent(with: type, location: location, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                           windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)!
            window.sendEvent(event)
        }
    }

    private func click(_ view: NSView, on frame: CGRect) { click(view, at: CGPoint(x: frame.midX, y: frame.midY)) }

    /// The popovers on screen: the visible popover windows, which are none of the test's own; a window another suite left behind is not one.
    private func popovers() -> [NSWindow] { NSApp.windows.filter { $0.isVisible && String(describing: type(of: $0)).contains("Popover") && $0.contentView != nil } }

    private func controls(in view: NSView) -> [CGRect] { FocusProxies.controls(in: view) }

    /// The buttons of a row's right-hand column, left to right: the icon or Allow, Deny, Stop. The row's own button and the title's lie left of it.
    private func buttons(_ hosting: NSView, width: CGFloat = 900, compact: Bool = false) -> [CGRect] {
        controls(in: hosting).filter { $0.minX >= width - 12 - (compact ? 156 : 206) }.sorted { $0.minX < $1.minX }
    }

    /// The popover's buttons on its lowest line, left to right: the card's Allow and Deny (Run and Don’t run). The card's scroll area is a control too, far wider than a button.
    private func answers(of popover: NSWindow) -> [CGRect] {
        let all = controls(in: popover.contentView!).filter { $0.width < 300 }
        let bottom = all.map(\.maxY).max() ?? 0
        return all.filter { abs($0.maxY - bottom) < 4 }.sorted { $0.minX < $1.minX }
    }

    /// Opens the popover of a row hosted at 900 points by its icon, the first button of the column.
    private func openWhole(_ hosting: NSView) throws -> NSWindow {
        click(hosting, on: try XCTUnwrap(buttons(hosting).first, "the row has buttons"))
        XCTAssertTrue(wait { !popovers().isEmpty }, "the icon opens a popover")
        let popover = try XCTUnwrap(popovers().first)
        XCTAssertTrue(wait { !answers(of: popover).isEmpty }, "the popover draws its card")
        return popover
    }

    private let longCommand = "kubectl rollout restart deployment/api --namespace=staging --context=staging-eu-west-1 && kubectl rollout status deployment/api --namespace=staging --timeout=600s && ./scripts/smoke.sh --env staging --verbose"
    /// A command past the card's 4,000 scalars (which the row cuts in the middle), with its end marked.
    private var enormous: String { String(repeating: "echo line; ", count: 500) + "TAILMARKER" }

    // MARK: a detail shown whole keeps the buttons

    func testAShortCommandKeepsAllowAndDenyOnTheRow() throws {
        for request in [Request.shell("npm run check"), .bash("touch control.txt")] {
            let (row, model, composers) = try fixture(request)
            let counts = Counts()
            let hosting = host(row, model: model, actions: counting(row, composers, counts))
            let column = buttons(hosting)
            XCTAssertEqual(column.count, 3, "\(request): Allow or Run, Deny or Don’t run, and Stop")
            XCTAssertGreaterThan(column.first?.width ?? 0, 28, "\(request): the first button is a word, not the 28 point icon")
            guard column.count == 3 else { continue }
            click(hosting, on: column[0])
            XCTAssertEqual([counts.primary, counts.secondary, counts.stopped], [1, 0, 0], "\(request): Allow or Run is the row's first button")
            click(hosting, on: column[1])
            XCTAssertEqual([counts.primary, counts.secondary, counts.stopped], [1, 1, 0], "\(request): Deny or Don’t run is its second")
            XCTAssertTrue(popovers().isEmpty, "\(request): no popover opened")
        }
    }

    // MARK: a detail that is not whole replaces the primary button

    /// The icon is the first button of the column in place of Allow, at the width of `row`'s column, and Deny and Stop stay whole beside it: no press of the row's buttons answers Allow.
    private func assertIconInPlaceOfPrimary(_ request: Request, width: CGFloat = 900, compact: Bool = false, line: UInt = #line) throws {
        let (row, model, composers) = try fixture(request)
        let counts = Counts()
        let hosting = host(row, model: model, actions: counting(row, composers, counts), compact: compact, width: width)
        let column = buttons(hosting, width: width, compact: compact)
        XCTAssertEqual(column.count, 3, "\(request): the icon, Deny and Stop", line: line)
        guard column.count == 3 else { return }
        XCTAssertEqual(column[0].width, 28, "\(request): the first button is the 28 point icon, not Allow", line: line)
        // What stays right of the icon is Deny and Stop. The popover opens last: while it is open a click outside it only closes it.
        click(hosting, on: column[1])
        click(hosting, on: column[2])
        XCTAssertEqual([counts.secondary, counts.stopped], [1, 1], "\(request): Deny and Stop stay on the row, whole", line: line)
        click(hosting, on: column[0])
        XCTAssertTrue(wait { !popovers().isEmpty }, "\(request): the icon opens a popover", line: line)
        XCTAssertEqual(counts.primary, 0, "\(request): no Allow on the row", line: line)
    }

    func testALongCommandShowsTheIconInPlaceOfAllowAndKeepsDenyAndStop() throws {
        try assertIconInPlaceOfPrimary(.bash(longCommand))
        try assertIconInPlaceOfPrimary(.shell(longCommand))
    }

    func testACommandWithALineBreakShowsTheIconWhateverItsWidth() throws {
        // The short command is whole on the row; its line break alone puts the icon there.
        try assertIconInPlaceOfPrimary(.shell("npm run check\nnpm test"))
    }

    func testAtTheLeastColumnWithThePanelOpenTheIconAndDenyStayWhole() throws {
        try assertIconInPlaceOfPrimary(.shell("npm run check"), width: Columns.conversationLeast - 24, compact: true)
    }

    func testAnyRequestOtherThanAPlainCommandShowsTheIcon() throws {
        try assertIconInPlaceOfPrimary(.permission(tool: "WebFetch", input: ["url": "https://example.com/a", "prompt": "Summarize"]))
    }

    // MARK: only a plain command keeps Allow (R4-2)

    func testTheRowsAnswersAreMarkedPlainOnlyForAPlainCommand() throws {
        func plain(_ request: Request) throws -> Bool? {
            let (row, _, composers) = try fixture(request)
            return SessionRowActions.of(row, composers: composers, open: {}).answers()?.plain
        }
        XCTAssertEqual(try plain(.bash("npm test")), true)
        XCTAssertEqual(try plain(.shell("npm run check")), true)
        // The description the card draws from the request, repeated in the input, is no other input.
        XCTAssertEqual(try plain(.permission(tool: "Bash", input: ["command": "npm test", "description": "Run the tests"], description: "Run the tests")), true)
        XCTAssertEqual(try plain(.permission(tool: "Bash", input: ["command": "npm test", "dangerouslyDisableSandbox": true])), false)
        // A description of the input that is not the request's own is other input the card shows.
        XCTAssertEqual(try plain(.permission(tool: "Bash", input: ["command": "npm test", "description": "Run it unsandboxed"], description: "Run the tests")), false)
        XCTAssertEqual(try plain(.permission(tool: "WebFetch", input: ["url": "https://example.com/a", "prompt": "Summarize"])), false)
        XCTAssertEqual(try plain(.permission(tool: "mcp__docs__search", input: ["query": "swift"])), false)
        // Whatever its input, a command of another tool than Bash is not the plain command the row approves.
        XCTAssertEqual(try plain(.permission(tool: "mcp__shell__run", input: ["command": "npm test"])), false)
        XCTAssertEqual(try plain(.file("/work/a.swift")), false)
        XCTAssertNil(try plain(.question), "a question has no answers on the row")
    }

    /// A detail is cut for the row when it holds any line break, or is wider than its room.
    func testACommandWithALineBreakIsCutWhateverItsMeasure() throws {
        for command in ["npm run check\nnpm test", "echo a\rrm -rf x", "echo a\u{2028}rm -rf x"] {
            let (row, _, _) = try fixture(.bash(command))
            let detail = try XCTUnwrap(row.detail, "\(command.debugDescription): the row has a detail")
            XCTAssertTrue(SessionRowView.cut(detail, measure: SessionRowView.Measure(detail: detail, width: 1), room: 900), "\(command.debugDescription): the break is cut at any width")
        }
        let (row, _, _) = try fixture(.bash("npm test"))
        let detail = try XCTUnwrap(row.detail)
        XCTAssertFalse(SessionRowView.cut(detail, measure: SessionRowView.Measure(detail: detail, width: 40), room: 900), "a short command measured within its room is whole")
    }

    func testAMeasureOfAnotherDetailIsNoMeasureOfThisOne() {
        typealias Row = SessionRowView
        let short = SessionsBoard.Detail(lead: "Bash", text: "ls", monospaced: true)
        let long = SessionsBoard.Detail(lead: "Bash", text: longCommand, monospaced: true)
        XCTAssertFalse(Row.cut(short, measure: Row.Measure(detail: short, width: 40), room: 300), "its own measure, within the room, is whole")
        XCTAssertTrue(Row.cut(long, measure: Row.Measure(detail: short, width: 40), room: 300), "the short one's measure says nothing of the long one")
        XCTAssertTrue(Row.cut(long, measure: nil, room: 300), "no measure is cut")
        XCTAssertTrue(Row.cut(long, measure: Row.Measure(detail: long, width: 2000), room: 300), "its own measure, past the room, is cut")
        XCTAssertTrue(Row.cut(SessionsBoard.Detail(lead: nil, text: "a\nb", monospaced: true), measure: Row.Measure(detail: short, width: 1), room: 300), "a line break is cut")
        XCTAssertFalse(Row.cut(nil, measure: nil, room: 0), "no detail has nothing cut")
    }

    // MARK: the popover draws the request's own card (R4-1)

    /// The card the popover draws is the one the row's answers press, the composer's own for the request.
    private func card(_ request: Request) throws -> (RequestCardModel, SessionRowActions) {
        let scene = scene([request])
        let row = try scene.row()
        let actions = SessionRowActions.of(row, composers: scene.composers, open: {})
        let card = scene.composers.composer(channel: channel, thread: row.key).card(for: try XCTUnwrap(row.request))
        XCTAssertTrue(actions.card === card, "the row's popover draws the composer's card of its request")
        return (card, actions)
    }

    func testThePopoverOfAShellCommandDrawsItsCardWithTheFolder() throws {
        let (card, _) = try card(.shell(longCommand))
        XCTAssertEqual(card.shownShell?.command, longCommand, "the command whole")
        XCTAssertEqual(card.shownShell?.folder, "/work", "and its folder, which the row does not show")
    }

    func testThePopoverOfAFileRequestDrawsTheCardWithItsInput() throws {
        let (card, _) = try card(.permission(tool: "Write", input: ["file_path": "/work/a.swift", "content": "let a = 1"]))
        XCTAssertTrue(try XCTUnwrap(card.shownText?.text).contains("let a = 1"), "the input the row never showed is on the card")
    }

    func testThePopoverOfACommandOver4000ScalarsDrawsTheCardWithItsShowFullCommand() throws {
        let scene = scene([.bash(enormous)])
        let row = try scene.row()
        let hosting = host(row, model: scene.conversation.reading, actions: SessionRowActions.of(row, composers: scene.composers, open: {}))
        let popover = try openWhole(hosting)
        let card = scene.composers.composer(channel: channel, thread: row.key).card(for: try XCTUnwrap(row.request))
        XCTAssertTrue(card.commandFolds, "the card folds it behind Show full command")
        XCTAssertNil(card.otherInput)
        XCTAssertFalse(try XCTUnwrap(card.shownCommand).hasSuffix("TAILMARKER"), "the card cuts the command until Show full command")
        // The card's own button, in the popover: pressing it is what the thread panel's does, on the same card. It is the topmost control of the card.
        let show = try XCTUnwrap(controls(in: popover.contentView!).filter { $0.width < 300 }.min { $0.minY < $1.minY })
        XCTAssertLessThan(show.maxY, (answers(of: popover).first?.minY ?? 0), "Show full command is above the answers")
        click(popover.contentView!, on: show)
        XCTAssertTrue(wait { card.showAll }, "the popover draws the card, with its Show full command")
        let whole = try XCTUnwrap(card.shownCommand)
        XCTAssertTrue(whole.hasSuffix("TAILMARKER"), "Show full command reaches the end of the command")
        XCTAssertEqual(whole.unicodeScalars.count, enormous.unicodeScalars.count, "and all of it")
    }

    func testThePopoversAllowSendsTheAnswerTheRowsAllowSent() throws {
        // What the row's own Allow sends, on a short command of the same shape.
        let (shortRow, _, shortComposers) = try fixture(.bash("touch control.txt"))
        SessionRowActions.of(shortRow, composers: shortComposers, open: {}).answer(true)
        wait { !sent.isEmpty }
        let baseline = sent
        XCTAssertEqual(baseline.count, 1, "the row's Allow sent one reply: \(baseline)")
        sent = []

        let (row, model, composers) = try fixture(.bash(longCommand))
        let hosting = host(row, model: model, actions: SessionRowActions.of(row, composers: composers, open: {}))
        let popover = try openWhole(hosting)
        XCTAssertTrue(sent.isEmpty, "opening it answered nothing")
        let line = answers(of: popover)
        XCTAssertEqual(line.count, 2, "the card's Allow and Deny")
        guard line.count == 2 else { return }
        click(popover.contentView!, on: line[0])
        XCTAssertTrue(wait { !sent.isEmpty }, "the card's Allow answered")
        XCTAssertEqual(sent, baseline, "the card's Allow sends the same answer as the row's Allow")
    }

    func testThePopoversDenyAnswersDeny() throws {
        let (shortRow, _, shortComposers) = try fixture(.shell("ls"))
        SessionRowActions.of(shortRow, composers: shortComposers, open: {}).answer(false)
        wait { !sent.isEmpty }
        let baseline = sent
        XCTAssertEqual(baseline.count, 1)
        sent = []

        let (row, model, composers) = try fixture(.shell(longCommand))
        let hosting = host(row, model: model, actions: SessionRowActions.of(row, composers: composers, open: {}))
        let popover = try openWhole(hosting)
        let line = answers(of: popover)
        XCTAssertEqual(line.count, 2, "the card's Run and Don’t run")
        guard line.count == 2 else { return }
        click(popover.contentView!, on: line[1])
        XCTAssertTrue(wait { !sent.isEmpty }, "the card's Don’t run answered")
        XCTAssertEqual(sent, baseline, "the card's Don’t run sends the same answer as the row's")
    }

    // MARK: the popover follows its request and no other (R4-3)

    func testAPopoverIsShownOnlyForTheRequestItWasOpenedFor() {
        let a = MessageRef(device: alice, name: Data(repeating: 1, count: 16)), b = MessageRef(device: alice, name: Data(repeating: 2, count: 16))
        XCTAssertTrue(SessionRowView.presents(a, for: a))
        XCTAssertFalse(SessionRowView.presents(a, for: b), "the row now holds another request")
        XCTAssertFalse(SessionRowView.presents(a, for: nil), "the row holds none")
        XCTAssertFalse(SessionRowView.presents(nil, for: a), "nothing was opened")
    }

    func testTheRowsRequestAnsweredElsewhereClosesThePopoverAndNoAnswerReachesTheNextRequest() throws {
        let scene = scene([.bash(longCommand), .bash(longCommand + " --again")])
        let first = try scene.row()
        let hosting = host(first, model: scene.conversation.reading, actions: SessionRowActions.of(first, composers: scene.composers, open: {}))
        let popover = try openWhole(hosting)
        XCTAssertEqual(first.request?.ref, scene.requests[0], "the row is the oldest request's")

        scene.answerElsewhere(0)
        let next = try scene.row()
        XCTAssertEqual(next.request?.ref, scene.requests[1], "the row now holds the next request")
        hosting.rootView = rowView(next, model: scene.conversation.reading, actions: SessionRowActions.of(next, composers: scene.composers, open: {}))
        XCTAssertTrue(wait { popovers().isEmpty }, "the popover closed with the request it was opened for")
        settled(hosting)
        XCTAssertTrue(popovers().isEmpty, "and did not open again for the next one")
        XCTAssertTrue(sent.isEmpty, "nothing was answered")
        XCTAssertFalse(popover.isVisible)
    }

    func testTheCardsControlsGoingAwayClosesThePopover() throws {
        let scene = scene([.bash(longCommand)])
        let first = try scene.row()
        let hosting = host(first, model: scene.conversation.reading, actions: SessionRowActions.of(first, composers: scene.composers, open: {}))
        _ = try openWhole(hosting)

        scene.answerElsewhere(0)
        let after = try scene.rowNotWaiting()
        XCTAssertNil(after.request, "no request is open any more")
        hosting.rootView = rowView(after, model: scene.conversation.reading, actions: SessionRowActions.of(after, composers: scene.composers, open: {}))
        XCTAssertTrue(wait { popovers().isEmpty }, "the popover closed")
        XCTAssertTrue(sent.isEmpty)
    }

    // MARK: a detail that changed is measured again (R4-4)

    func testTheRowIsMeasuredAgainWhenItsDetailChanges() throws {
        let scene = scene([.bash("ls"), .bash(longCommand), .bash("pwd")])
        let short = try scene.row()
        let counts = Counts()
        let hosting = host(short, model: scene.conversation.reading, actions: counting(short, scene.composers, counts))
        XCTAssertGreaterThan(try XCTUnwrap(buttons(hosting).first).width, 28, "the short command has Allow on the row")

        // The rows of a board keep their view when the request changes: the view that measured `ls` is handed the long command.
        scene.answerElsewhere(0)
        let long = try scene.row()
        XCTAssertEqual(long.request?.ref, scene.requests[1])
        hosting.rootView = rowView(long, model: scene.conversation.reading, actions: counting(long, scene.composers, counts))
        XCTAssertTrue(wait { (buttons(hosting).first?.width ?? 0) == 28 }, "the long command is measured: the icon takes Allow's place")
        XCTAssertEqual(try XCTUnwrap(buttons(hosting).first).width, 28, "the icon takes Allow's place beside the long command")
        click(hosting, on: try XCTUnwrap(buttons(hosting).first))
        XCTAssertTrue(wait { !popovers().isEmpty }, "the icon opens the popover")
        XCTAssertEqual(counts.primary, 0, "no Allow beside the long command")

        // And back: the short one is measured whole again, not held cut by the long one. The request's change closes the popover (a popover's
        // window is never closed by hand: AppKit forbids it and the pool pop after the test then crashes).
        scene.answerElsewhere(1)
        let again = try scene.row()
        hosting.rootView = rowView(again, model: scene.conversation.reading, actions: counting(again, scene.composers, counts))
        XCTAssertTrue(wait { popovers().isEmpty }, "the request's change closed the popover")
        XCTAssertTrue(wait { (buttons(hosting).first?.width ?? 0) > 28 }, "the short command is measured again: Allow is back")
        XCTAssertGreaterThan(try XCTUnwrap(buttons(hosting).first).width, 28, "Allow is back for the short command")
        click(hosting, on: try XCTUnwrap(buttons(hosting).first))
        XCTAssertEqual(counts.primary, 1, "and it answers")
    }

    // MARK: rows that are unchanged

    func testAQuestionRowIsUnchanged() throws {
        let (row, _, composers) = try fixture(.question)
        let actions = SessionRowActions.of(row, composers: composers, open: {})
        XCTAssertNil(actions.answers(), "a question row has no answer buttons and no icon, whatever its detail's width")
        XCTAssertNil(actions.card)
        XCTAssertNotNil(actions.stop, "Stop is on the row")
    }
}
