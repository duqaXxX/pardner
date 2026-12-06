// An approval's row always offers Allow or Run, Deny and Stop, whatever the request or the command's length (sessions board revision, 2026-12-05, which replaces #358's rules that a command not whole on the row,
// and any request but a plain command, has no Allow). The detail beside them is a button that opens a popover with the request's own card, where the whole command, its folder and the other input are, and
// which keeps its own Allow and Deny; a question has Stop alone, and a click on its row opens the thread.
// What the rule decides is read from the model (`presents`, the card the actions hold); a window holds only what a window shows: the buttons of a hosted row, clicked at the
// frames SwiftUI gives their focus proxies (never a scan), the detail opening a popover that draws the request's card, and the request's change closing it. What an answer sends is the card's own.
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
    /// The request each reply sent answers (`re`), in order.
    private var answered: [MessageRef] = []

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
        /// A plan approval: `ExitPlanMode`, whose card draws the plan in place of the input.
        case plan(String)
        case question

        var body: [String: Any] {
            switch self {
            case .shell(let command): ["type": "shell", "command": command, "folder": "/work"]
            case .bash(let command): Request.permission(tool: "Bash", input: ["command": command]).body
            case .file(let path): Request.permission(tool: "Edit", input: ["file_path": path]).body
            case .plan(let plan): ["type": "permission", "toolName": "ExitPlanMode", "title": NSNull(), "description": NSNull(), "plan": plan, "input": ["plan": plan]]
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
            if let re = draft.re { answered.append(MessageRef(device: re.device, name: re.name)) }
            return .queued(name: Data(repeating: 0xE1, count: 16))
        }
        return scene
    }

    /// One session that waits on `request`: its waiting row, its model, and the composers that answer it.
    private func fixture(_ request: Request) throws -> (SessionsBoard.Row, ReadingModel, Composers) {
        let scene = scene([request])
        return (try scene.row(), scene.conversation.reading, scene.composers)
    }


    private func rowView(_ row: SessionsBoard.Row, model: ReadingModel, actions: SessionRowActions, compact: Bool = false, width: CGFloat = 900, sections: SectionsModel? = nil) -> AnyView {
        AnyView(SessionRowView(row: row, compact: compact, actions: actions, look: SessionRowLook(model: model, icons: [:], now: now, sections: sections)).frame(width: width, height: 56).background(PardnerColor.bg))
    }

    private func host(_ row: SessionsBoard.Row, model: ReadingModel, actions: SessionRowActions, compact: Bool = false, width: CGFloat = 900, sections: SectionsModel? = nil) -> NSHostingView<AnyView> {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: rowView(row, model: model, actions: actions, compact: compact, width: width, sections: sections))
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

    /// The buttons of a row's right-hand column, left to right: Allow, Deny, Stop. They are the controls 28 high; the row's own button is as high as the row, the title 20 and the detail 17.
    private func buttons(_ hosting: NSView) -> [CGRect] {
        controls(in: hosting).filter { abs($0.height - 28) < 1 }.sorted { $0.minX < $1.minX }
    }

    /// The detail of a command approval, the control 17 points high: nil where the row has none (a question).
    private func detailButton(_ hosting: NSView) -> CGRect? {
        controls(in: hosting).filter { $0.height > 10 && $0.height < 19 }.min { $0.minX < $1.minX }
    }

    /// The popover's buttons on its lowest line, left to right: the card's Allow and Deny (Run and Don’t run). The card's scroll area is a control too, far wider than a button.
    private func answers(of popover: NSWindow) -> [CGRect] {
        let all = controls(in: popover.contentView!).filter { $0.width < 300 }
        let bottom = all.map(\.maxY).max() ?? 0
        return all.filter { abs($0.maxY - bottom) < 4 }.sorted { $0.minX < $1.minX }
    }

    /// Opens the popover of a row by a click on its detail.
    private func openWhole(_ hosting: NSView) throws -> NSWindow {
        click(hosting, on: try XCTUnwrap(detailButton(hosting), "the row has a detail button"))
        XCTAssertTrue(wait { !popovers().isEmpty }, "the detail opens a popover")
        let popover = try XCTUnwrap(popovers().first)
        XCTAssertTrue(wait { !answers(of: popover).isEmpty }, "the popover draws its card")
        return popover
    }

    private let longCommand = "kubectl rollout restart deployment/api --namespace=staging --context=staging-eu-west-1 && kubectl rollout status deployment/api --namespace=staging --timeout=600s && ./scripts/smoke.sh --env staging --verbose"
    /// A command past the card's 4,000 scalars (which the row cuts in the middle), with its end marked.
    private var enormous: String { String(repeating: "echo line; ", count: 500) + "TAILMARKER" }

    // MARK: a command approval always has Allow, Deny and Stop

    /// Allow or Run, Deny or Don't run and Stop are the row's three buttons, each answering as it says, and no popover opens by pressing them.
    private func assertThreeButtons(_ request: Request, width: CGFloat = 900, compact: Bool = false, line: UInt = #line) throws {
        let (row, model, composers) = try fixture(request)
        let counts = Counts()
        let hosting = host(row, model: model, actions: counting(row, composers, counts), compact: compact, width: width)
        let column = buttons(hosting)
        XCTAssertEqual(column.count, 3, "\(request): Allow or Run, Deny or Don’t run, and Stop", line: line)
        guard column.count == 3 else { return }
        XCTAssertGreaterThan(column[0].width, 28, "\(request): the first button is a word", line: line)
        if compact {
            XCTAssertEqual(column[2].width, 28, "\(request): Stop is the icon alone with the panel open", line: line)
        } else {
            XCTAssertGreaterThan(column[2].width, 28, "\(request): Stop has its word", line: line)
        }
        click(hosting, on: column[1])
        click(hosting, on: column[2])
        click(hosting, on: column[0])
        XCTAssertEqual([counts.primary, counts.secondary, counts.stopped, counts.opened], [1, 1, 1, 0], "\(request): Allow, Deny and Stop each answer, and none opens the thread", line: line)
        XCTAssertTrue(popovers().isEmpty, "\(request): no popover opened", line: line)
    }

    func testAShortCommandKeepsAllowAndDenyOnTheRow() throws {
        for request in [Request.shell("npm run check"), .bash("touch control.txt")] { try assertThreeButtons(request) }
    }

    func testALongCommandKeepsAllowDenyAndStopOnTheRow() throws {
        try assertThreeButtons(.bash(longCommand))
        try assertThreeButtons(.shell(longCommand))
        try assertThreeButtons(.bash(enormous))
    }

    func testACommandWithALineBreakKeepsAllowOnTheRow() throws {
        try assertThreeButtons(.shell("npm run check\nnpm test"))
        try assertThreeButtons(.bash("echo a\u{2028}rm -rf x"))
    }

    func testAtTheLeastColumnWithThePanelOpenAllowDenyAndStopStayWhole() throws {
        try assertThreeButtons(.shell(longCommand), width: Columns.conversationLeast - 24, compact: true)
    }

    /// The width of `text` in `font`, as the row's `Text` lays it out.
    private func width(of text: String, _ font: CTFont) -> CGFloat {
        CGFloat(CTLineGetTypographicBounds(CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: [.font: font])), nil, nil, nil))
    }

    /// At the window's least width with the thread panel open (revision U2, fix rounds 1 and 2): the command of an approval keeps `SessionRowView.commandLeast` points of its own beside Allow, Deny and
    /// Stop, after the ` · ` and the tool that stand before it, so that the owner who allows from the row can read what it allows (about eight monospace characters) and open its card; the pill, the
    /// channel and the bot give way for it, the buttons and the time do not. Round 1 asserted the frame of the whole detail: the separator and `Bash ` took 40 of its 60 points and left one character.
    func testAtTheLeastColumnWithThePanelOpenTheCommandKeepsItsOwnRoomAndOpensTheCard() throws {
        XCTAssertEqual(SessionRowView.commandLeast, 65, "eight characters of the monospace face, 7.2 points each, and the ellipsis")
        let inter = PardnerFont.uiCT(size: 12, weight: .regular)
        let columns = Columns.conversationLeast - 24
        for request in [Request.shell(longCommand), .bash(longCommand)] {
            for named in [false, true] {
                let (row, plain, composers) = try fixture(request)
                var model = plain
                if named {
                    // The channel and the bot are named at length: they give way, the command does not.
                    model.take(names: .object(["do": .string("names"), "names": .array([.object(["kind": .number(14), "target": .bytes(channel), "name": .string(String(repeating: "channel-", count: 6))])])]))
                    model.take(profile: .object(["do": .string("profile"), "bot": .bytes(bot), "profile": .object(["name": .string(String(repeating: "bot-", count: 8)), "account": .object(["name": .string("a@example.com"), "plan": .string("max")])])]))
                    XCTAssertEqual(Naming.channel(channel, in: model).count, 49, "precondition: the long name is read")
                }
                let label = "\(request), named \(named)"
                XCTAssertEqual(row.chip, .needsApproval, "\(label): the row has a pill to give way")
                let hosting = host(row, model: model, actions: SessionRowActions.of(row, composers: composers, open: {}), compact: true, width: columns)
                let detail = try XCTUnwrap(detailButton(hosting), "\(label): the detail is on the row")
                // What stands before the command inside the detail: the separator and the tool, in the line's own face.
                let before = width(of: " \u{00B7} ", inter) + (row.detail?.lead.map { min(width(of: $0 + " ", inter), SessionRowView.leadMost) } ?? 0)
                XCTAssertGreaterThanOrEqual(detail.width - before, SessionRowView.commandLeast - 2, "\(label): the command keeps its own room beside the separator and the tool")
                let column = buttons(hosting)
                XCTAssertEqual(column.count, 3, "\(label): Allow, Deny and Stop stay")
                if let stop = column.last {
                    // Whole: the same widths as in a wide row, and the 72 point time column after Stop, inside the row's padding.
                    XCTAssertLessThanOrEqual(stop.maxX + 8 + SessionRowView.timeWidth, columns - 12 + 1, "\(label): the time column stays whole at the row's right end")
                    XCTAssertEqual(column.map(\.width), buttons(host(row, model: model, actions: SessionRowActions.of(row, composers: composers, open: {}), compact: true, width: 900)).map(\.width), "\(label): no button is cut")
                }
                _ = try openWhole(hosting)
            }
        }
    }

    // MARK: the section path (revision spec, C)

    /// The channel's and the detail's buttons of a row whose channel is one (`openChannel`), left to right: the two controls of the line under the title.
    private func channelAndDetail(_ hosting: NSView) -> (channel: CGRect, detail: CGRect)? {
        let line = controls(in: hosting).filter { $0.height > 10 && $0.height < 19 }.sorted { $0.minX < $1.minX }
        return line.count == 2 ? (line[0], line[1]) : nil
    }

    /// `Personal › Pardner › #demo`: the sections stand before the channel, in the line's own muted face, and follow a rename of a section and the channel's move out of them.
    func testTheSectionPathStandsBeforeTheChannelAndFollowsARenameAndAMove() throws {
        let scene = scene([.bash("npm run check")])
        let row = try scene.row(), model = scene.conversation.reading
        let actions = SessionRowActions.of(row, composers: scene.composers, open: {}, openChannel: {})
        let base = try XCTUnwrap(channelAndDetail(host(row, model: model, actions: actions))).channel.minX
        let sections = SectionsFixture.model(over: scene.conversation, channel: channel, path: ["Personal", "Pardner"])
        let hosting = host(row, model: model, actions: actions, sections: sections)
        let inter = PardnerFont.uiCT(size: 12, weight: .regular)
        func shift() -> CGFloat? { channelAndDetail(hosting).map { $0.channel.minX - base } }
        XCTAssertEqual(SessionRowView.pathWords(["Personal", "Pardner"]), "Personal \u{203A} Pardner \u{203A} ", "the arrow and its spaces stand between the names and before the channel")
        XCTAssertEqual(try XCTUnwrap(shift()), width(of: SessionRowView.pathWords(["Personal", "Pardner"]), inter), accuracy: 2, "the channel stands after the whole path")
        SectionsFixture.arrange(scene.conversation, channel: channel, path: ["Home", "Pardner"])
        let renamed = wait { abs((shift() ?? -1) - self.width(of: SessionRowView.pathWords(["Home", "Pardner"]), inter)) < 2 }
        XCTAssertTrue(renamed, "the row follows a section renamed: the channel is at \(String(describing: shift()))")
        SectionsFixture.arrange(scene.conversation, channel: channel, path: [])
        let alone = wait { abs(shift() ?? -1) < 1 }
        XCTAssertTrue(alone, "a channel in no section shows alone, where it stood with no sections: \(String(describing: shift()))")
    }

    /// The command gives way before the sections, and the sections before the bot and the channel (revision spec, C): a wide row with a long command shows the path whole and cuts the command, down to its own
    /// least; a path too long for that is cut at its end, with the command at its least and the channel whole; and at the least window with the panel open the path takes nothing, the channel is whole and
    /// the command keeps the room it has with no sections at all.
    func testTheCommandGivesWayBeforeTheSectionPathAndThePathBeforeTheBotAndTheChannel() throws {
        let inter = PardnerFont.uiCT(size: 12, weight: .regular)
        let long = "A section named at some length", longer = "and its subsection named as long"
        for (path, room, compact) in [(["Personal", "Pardner"], CGFloat(900), false), ([long, longer, long, longer], CGFloat(900), false), ([long, longer], Columns.conversationLeast - 24, true)] {
            let scene = scene([.bash(longCommand)])
            let row = try scene.row(), model = scene.conversation.reading
            let actions = SessionRowActions.of(row, composers: scene.composers, open: {}, openChannel: {})
            let without = try XCTUnwrap(channelAndDetail(host(row, model: model, actions: actions, compact: compact, width: room)))
            let sections = SectionsFixture.model(over: scene.conversation, channel: channel, path: path)
            let with = try XCTUnwrap(channelAndDetail(host(row, model: model, actions: actions, compact: compact, width: room, sections: sections)))
            let label = "\(path.count) sections at \(room)"
            let whole = width(of: SessionRowView.pathWords(path), inter)
            let taken = with.channel.minX - without.channel.minX
            // What stands before the command inside the detail: the separator and the tool, in the line's own face.
            let before = width(of: " \u{00B7} ", inter) + (row.detail?.lead.map { min(width(of: $0 + " ", inter), SessionRowView.leadMost) } ?? 0)
            XCTAssertEqual(with.channel.width, without.channel.width, accuracy: 1, "\(label): the channel is whole")
            if compact {
                XCTAssertEqual(taken, 0, accuracy: 6, "\(label): the path took no room that the line has no spare of")
                XCTAssertEqual(with.detail.width, without.detail.width, accuracy: 1, "\(label): the command keeps the room it had")
            } else if whole < 300 {
                XCTAssertEqual(taken, whole, accuracy: 2, "\(label): the path shows whole beside a command that is long")
                // The command's text is cut at a character of the monospace face (7.2 points), so the width it takes follows the room in steps of one: 8 points hold one step.
                XCTAssertEqual(with.detail.width, without.detail.width - taken, accuracy: 8, "\(label): and the command is what gave way")
                XCTAssertGreaterThanOrEqual(with.detail.width - before, SessionRowView.commandLeast - 2, "\(label): to its own least at most")
            } else {
                XCTAssertGreaterThan(taken, 20, "\(label): the path shows what is spare")
                XCTAssertLessThan(taken, whole - 20, "\(label): and is cut at its end, short of its whole \(whole)")
                XCTAssertEqual(with.detail.width - before, SessionRowView.commandLeast, accuracy: 4, "\(label): the command is at its least before the path is cut")
            }
        }
    }

    /// The cap on a tool's name holds in a compact row alone: a full row keeps `WebFetch` (59 points) whole, a compact one cuts it at `leadMost`, and a short name is its own width in both.
    func testAToolsNameIsCutAt45PointsInACompactRowAndAt60InAFullOne() {
        XCTAssertEqual(SessionRowView.leadWidth("WebFetch ", compact: true), SessionRowView.leadMost)
        XCTAssertGreaterThan(SessionRowView.leadWidth("WebFetch ", compact: false), SessionRowView.leadMost, "a full row keeps WebFetch whole")
        XCTAssertLessThanOrEqual(SessionRowView.leadWidth("WebFetch ", compact: false), SessionRowView.leadMostWide)
        XCTAssertEqual(SessionRowView.leadWidth("mcp__claude-in-chrome__javascript_tool ", compact: false), SessionRowView.leadMostWide)
        XCTAssertEqual(SessionRowView.leadWidth("Bash ", compact: true), SessionRowView.leadWidth("Bash ", compact: false))
        XCTAssertLessThan(SessionRowView.leadWidth("Bash ", compact: true), SessionRowView.leadMost)
    }

    /// A tool named at length (an MCP tool's `mcp__server__tool`) is cut at `leadMost` with an ellipsis: it takes no more of the row than that, so the command keeps its room, `detailGap` stands before Allow
    /// (the separator, `leadMost` and `commandLeast` fit the 120 points the title block's text has there), and Allow, Deny, Stop and the time stay whole at the least column.
    func testAToolNamedAtLengthIsCutAndTheRowStaysWhole() throws {
        let tool = "mcp__claude-in-chrome__javascript_tool"
        let (row, model, composers) = try fixture(.permission(tool: tool, input: ["command": longCommand]))
        let columns = Columns.conversationLeast - 24
        let hosting = host(row, model: model, actions: SessionRowActions.of(row, composers: composers, open: {}), compact: true, width: columns)
        let detail = try XCTUnwrap(detailButton(hosting))
        let column = buttons(hosting)
        XCTAssertEqual(column.count, 3, "Allow, Deny and Stop")
        let stop = try XCTUnwrap(column.last)
        XCTAssertLessThanOrEqual(stop.maxX + 8 + SessionRowView.timeWidth, columns - 12 + 1, "the time column stays whole at the row's right end")
        XCTAssertGreaterThanOrEqual(try XCTUnwrap(column.first).minX - detail.maxX, SessionRowView.detailGap - 1, "16 points stand between the detail and Allow, as for a shell command and Bash")
        XCTAssertGreaterThanOrEqual(detail.width - width(of: " \u{00B7} ", PardnerFont.uiCT(size: 12, weight: .regular)) - SessionRowView.leadMost, SessionRowView.commandLeast - 2, "the command keeps its room beside a tool cut at its most")
    }

    /// The pill gives way, and only when the room is short: with the panel open and room to spare the detail ends a pill and two gaps before Allow, at the least width it ends one gap before it.
    func testThePillGivesWayInACompactRowThatDoesNotHaveTheRoomForIt() throws {
        let (row, model, composers) = try fixture(.shell(longCommand))
        func gapBeforeAllow(_ width: CGFloat) throws -> CGFloat {
            let hosting = host(row, model: model, actions: SessionRowActions.of(row, composers: composers, open: {}), compact: true, width: width)
            let detail = try XCTUnwrap(detailButton(hosting))
            return try XCTUnwrap(buttons(hosting).first).minX - detail.maxX
        }
        // 16 points stand between the cut detail and Allow (`detailGap`, 8 before the hand test of 2026-12-06); the detail's text is cut at a character, up to 7.2 points short of its room.
        let least = try gapBeforeAllow(Columns.conversationLeast - 24)
        XCTAssertEqual(SessionRowView.detailGap, 16)
        XCTAssertGreaterThanOrEqual(least, SessionRowView.detailGap - 1, "the cut detail is 16 points from Allow")
        XCTAssertLessThan(least, SessionRowView.detailGap + 8, "and nothing but the gap stands between the detail and Allow at the least width")
        XCTAssertGreaterThan(try gapBeforeAllow(900), 80, "with the room, the pill stands there")
    }

    /// VoiceOver reads the command beside Allow, the tool first, with the way to its card as the hint (the `help` tag is the tooltip).
    func testTheDetailOfACommandApprovalIsSpokenAsTheCommand() throws {
        let (permission, _, _) = try fixture(.bash("npm run check"))
        XCTAssertEqual(SessionRowView.spoken(try XCTUnwrap(permission.detail)), "Bash npm run check")
        let (shell, _, _) = try fixture(.shell("ls -la"))
        XCTAssertEqual(SessionRowView.spoken(try XCTUnwrap(shell.detail)), "ls -la", "a !command has no tool")
    }

    /// A permission that is no plain command (a file, the web, an MCP tool, Bash with other input, a plan) has Allow, Deny and Stop on its row too, and Allow answers that request: the reply carries its name,
    /// and the card the detail opens keeps its own Allow and Deny.
    func testAPermissionThatIsNoPlainCommandHasAllowDenyAndStopAndAllowAnswersIt() throws {
        let requests: [Request] = [.permission(tool: "WebFetch", input: ["url": "https://example.com/a", "prompt": "Summarize"]), .file("/work/a.swift"), .permission(tool: "mcp__docs__search", input: ["query": "swift"]),
                                   .permission(tool: "Bash", input: ["command": "npm test", "dangerouslyDisableSandbox": true]), .permission(tool: "mcp__shell__run", input: ["command": "npm test"]),
                                   .plan("1. Read the sessions board.\n2. Move the keys off the rows' ancestor.\n3. Run the tests.")]
        for request in requests {
            sent = []
            answered = []
            let scene = scene([request])
            let row = try scene.row()
            let counts = Counts()
            let hosting = host(row, model: scene.conversation.reading, actions: counting(row, scene.composers, counts))
            XCTAssertEqual(buttons(hosting).count, 3, "\(request): Allow, Deny and Stop")
            let popover = try openWhole(hosting)
            XCTAssertEqual(answers(of: popover).count, 2, "\(request): the card the detail opens has its own Allow and Deny")
            popover.close()
            XCTAssertTrue(wait { popovers().isEmpty })
            // The row's own Allow, over the real composers: one reply, to this request.
            let real = host(row, model: scene.conversation.reading, actions: SessionRowActions.of(row, composers: scene.composers, open: {}))
            click(real, on: try XCTUnwrap(buttons(real).first))
            XCTAssertTrue(wait { !sent.isEmpty }, "\(request): Allow answered")
            XCTAssertEqual(answered, [scene.requests[0]], "\(request): the reply answers the row's request")
            XCTAssertEqual(counts.primary + counts.opened, 0)
        }
    }

    /// A click on the detail opens the card and leaves the thread shut; a click on the row's blank opens the thread and leaves the card.
    func testTheDetailOpensTheCardAndTheRowsBlankOpensTheThread() throws {
        let (row, model, composers) = try fixture(.bash(longCommand))
        let counts = Counts()
        let hosting = host(row, model: model, actions: counting(row, composers, counts))
        let popover = try openWhole(hosting)
        XCTAssertEqual(counts.opened, 0, "the detail's click is not the row's")
        popover.close()
        XCTAssertTrue(wait { popovers().isEmpty }, "the card is closed")
        // The blank of the row, right of the title and above the detail: the click opens the thread, and no card.
        click(hosting, at: CGPoint(x: 500, y: 12))
        XCTAssertEqual(counts.opened, 1, "a click on the row's blank opens the thread")
        RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        XCTAssertTrue(popovers().isEmpty, "and not the card")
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

    /// A compact row that grows narrower draws another branch of its `ViewThatFits` (the pill gives way), which is another detail view: the card the owner opened over the first stays open, the popover's
    /// state and anchor being the row's and not a branch's.
    func testTheCardStaysOpenWhenTheRowSwapsItsPillForRoom() throws {
        let (row, model, composers) = try fixture(.bash(longCommand))
        let actions = SessionRowActions.of(row, composers: composers, open: {})
        let hosting = host(row, model: model, actions: actions, compact: true, width: 900)
        func gapBeforeAllow() throws -> CGFloat { try XCTUnwrap(buttons(hosting).first).minX - (try XCTUnwrap(detailButton(hosting))).maxX }
        XCTAssertGreaterThan(try gapBeforeAllow(), 80, "precondition: the pill stands before Allow in the wide row")
        let popover = try openWhole(hosting)

        hosting.rootView = rowView(row, model: model, actions: actions, compact: true, width: Columns.conversationLeast - 24)
        XCTAssertTrue(wait { ((try? gapBeforeAllow()) ?? 900) < 20 }, "the row swapped to the branch with no pill")
        settled(hosting)
        XCTAssertTrue(popover.isVisible, "the card is still open after the swap")
        XCTAssertFalse(popovers().isEmpty)
    }

    // MARK: a row handed another request

    /// The rows of a board keep their view when the request changes: the view that drew `ls` is handed the long command, and Allow, over the real composers, answers the request the row holds now
    /// (the reply's own text carries its request's name), where the request before it, answered elsewhere, is not answered again.
    func testARowHandedAnotherRequestKeepsAllowOnTheRowAndAnswersForIt() throws {
        let scene = scene([.bash("ls"), .bash(longCommand), .bash("pwd")])
        let short = try scene.row()
        let hosting = host(short, model: scene.conversation.reading, actions: SessionRowActions.of(short, composers: scene.composers, open: {}))
        XCTAssertEqual(buttons(hosting).count, 3, "the short command has its three buttons")

        scene.answerElsewhere(0)
        let long = try scene.row()
        XCTAssertEqual(long.request?.ref, scene.requests[1])
        hosting.rootView = rowView(long, model: scene.conversation.reading, actions: SessionRowActions.of(long, composers: scene.composers, open: {}))
        settled(hosting)
        XCTAssertEqual(buttons(hosting).count, 3, "the long command has them too")
        click(hosting, on: try XCTUnwrap(buttons(hosting).first))
        XCTAssertTrue(wait { !sent.isEmpty }, "Allow answered beside the long command")
        XCTAssertEqual(answered, [scene.requests[1]], "one reply, to the long command's request: not the short one's, which was answered elsewhere, nor the next")
        XCTAssertTrue(popovers().isEmpty)
    }

    // MARK: rows that are unchanged

    func testAQuestionRowIsUnchanged() throws {
        let (row, model, composers) = try fixture(.question)
        let actions = SessionRowActions.of(row, composers: composers, open: {})
        XCTAssertNil(actions.answers(), "a question row has no answer buttons, whatever its detail's width")
        XCTAssertNil(actions.card, "and no card under its detail")
        XCTAssertNotNil(actions.stop, "Stop is on the row")
        let counts = Counts()
        let hosting = host(row, model: model, actions: counting(row, composers, counts))
        XCTAssertEqual(buttons(hosting).count, 1, "Stop alone")
        XCTAssertNil(detailButton(hosting), "the question is no button: a click on the row opens the thread")
    }
}
