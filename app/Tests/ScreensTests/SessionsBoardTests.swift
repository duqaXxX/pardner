// The sessions board's model (sessions board design 3, 4.2 and 9): the three groups and their order, the chip, the detail and the time of each row,
// the horizon that cuts the ended group, the waiting total and the header's words, over synthetic channels. No window.
import Conversation
import Foundation
import ProtocolHost
@testable import Screens
import XCTest

/// Channels with alice (the owner) and her bot, built message by message as the link would deliver them; times are seconds after `t0`. Shared with `MenuBarIconTests`.
struct Deck {
    static let t0: Double = 1_700_000_000
    let alice = Data(repeating: 2, count: 32)
    let bot = Data(repeating: 3, count: 32)
    var model = ReadingModel()
    private var next = 1
    /// The views `send` made since the last `drain`, as the link would deliver them: a test of the notifier feeds them to a `ConversationModel`.
    private var undelivered: [HostValue] = []

    mutating func drain() -> [HostValue] {
        defer { undelivered = [] }
        return undelivered
    }

    static func at(_ seconds: Double) -> Date { Date(timeIntervalSince1970: t0 + seconds) }

    @discardableResult
    mutating func send(_ kind: Int, in channel: Data, from sender: Data, _ json: [String: Any]?, at seconds: Double, to: Data? = nil, re: MessageRef? = nil,
                       name given: Data? = nil) -> MessageRef {
        let place = next
        next += 1
        let name = given ?? Data(repeating: UInt8(place % 256), count: 16)
        var view: [String: HostValue] = [
            "do": .string("message"), "position": .number(Double(place)), "channel": .bytes(channel), "sender": .bytes(sender),
            "name": .bytes(name), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number((Self.t0 + seconds) * 1000),
            "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array([]), "again": .bool(false),
            "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null, "text": .null,
        ]
        if let json {
            view["text"] = .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self))
            view["thread"] = headerThread(json)
        }
        model.take(view: .object(view))
        undelivered.append(.object(view))
        return MessageRef(device: sender, name: name)
    }

    /// The owner's prompt to the bot: the root of a session, or a later prompt of the thread `thread`.
    @discardableResult
    mutating func prompt(_ text: String, in channel: Data, at seconds: Double, thread: MessageRef? = nil) -> MessageRef {
        send(2, in: channel, from: alice, ["text": text].merging(thread.map { ["thread": $0.hex] } ?? [:]) { $1 }, at: seconds, to: bot)
    }

    mutating func start(_ prompt: MessageRef, in channel: Data, at seconds: Double) { send(3, in: channel, from: bot, [:], at: seconds, re: prompt) }
    mutating func cut(_ prompt: MessageRef, in channel: Data, at seconds: Double) { send(6, in: channel, from: bot, [:], at: seconds, re: prompt) }
    mutating func notRead(_ prompt: MessageRef, in channel: Data, at seconds: Double) { send(7, in: channel, from: bot, [:], at: seconds, re: prompt) }

    /// `name` is the answer's when its parts came first (`part`); an empty `markdown` keeps the parts' text, as the bot's answer after its parts does.
    mutating func answer(_ prompt: MessageRef, root: MessageRef, in channel: Data, at seconds: Double, name: Data? = nil, markdown: String = "Done.") {
        send(5, in: channel, from: bot, ["thread": root.hex, "markdown": markdown], at: seconds, re: prompt, name: name)
    }

    /// A part of the answer named `answer`, which the bot sends while it writes the turn's text, before the answer itself.
    mutating func part(_ markdown: String, of answer: Data, root: MessageRef, in channel: Data, at seconds: Double) {
        send(4, in: channel, from: bot, ["thread": root.hex, "markdown": markdown], at: seconds, re: MessageRef(device: bot, name: answer))
    }

    @discardableResult
    mutating func request(_ request: [String: Any], root: MessageRef, in channel: Data, at seconds: Double) -> MessageRef {
        send(9, in: channel, from: bot, ["thread": root.hex, "request": request, "title": "Ask"], at: seconds, re: root)
    }

    /// A session started at `seconds` and answered at `answered`: an ended row.
    @discardableResult
    mutating func ended(_ text: String, in channel: Data, at seconds: Double, answered: Double) -> MessageRef {
        let root = prompt(text, in: channel, at: seconds)
        start(root, in: channel, at: seconds + 1)
        answer(root, root: root, in: channel, at: answered)
        return root
    }

    /// The place the channel holds `ref` at.
    func position(of ref: MessageRef, in channel: Data) -> Int { model.channels[channel]!.messages.first { $0.ref == ref }!.position }

    /// A session waiting on `request`, opened at `seconds` with the request at `asked`.
    @discardableResult
    mutating func waiting(_ text: String, _ request: [String: Any], in channel: Data, at seconds: Double, asked: Double) -> MessageRef {
        let root = prompt(text, in: channel, at: seconds)
        start(root, in: channel, at: seconds + 1)
        self.request(request, root: root, in: channel, at: asked)
        return root
    }
}

@MainActor
final class SessionsBoardTests: XCTestCase {
    private let one = Data(repeating: 0x11, count: 32), two = Data(repeating: 0x22, count: 32), panels = Data(repeating: 0x33, count: 32)
    private let now = Deck.at(1000)
    /// A day after the deck's first minutes: its ended rows are older than the Recent group's six hours, as the Ended group's tests mean them. `built` cuts the groups there unless a test says otherwise.
    private let later = Deck.at(1000 + 86_400)

    private func built(_ deck: Deck, channels: [Data]? = nil, done: Set<Data>? = nil, floors: [Data: Int] = [:], readMarks: ReadMarks? = nil, drawn: ThreadPlace? = nil, at clock: Date? = nil) -> SessionsBoard {
        let listed = channels ?? [one, two]
        return SessionsBoard(model: deck.model, channels: listed, done: done ?? Set(listed), floors: floors, now: clock ?? later, readMarks: readMarks, drawn: drawn)
    }

    private func bash(_ command: String) -> [String: Any] { ["type": "permission", "toolName": "Bash", "input": ["command": command]] }
    private func shell(_ command: String) -> [String: Any] { ["type": "shell", "command": command, "folder": "/work"] }
    private func question(_ text: String) -> [String: Any] {
        ["type": "question", "questions": [["header": "Pick", "text": text, "multiSelect": false, "options": [["label": "A"]]]]]
    }

    // MARK: the groups and their order

    func testTheGroupsHoldTheThreadsThatWaitRunAndEnd() {
        var deck = Deck()
        deck.waiting("alpha", bash("touch a.txt"), in: one, at: 0, asked: 10)
        deck.waiting("beta", question("Which name?"), in: one, at: 2, asked: 20)
        let gamma = deck.prompt("gamma", in: one, at: 4)
        deck.start(gamma, in: one, at: 100)
        let delta = deck.prompt("delta", in: one, at: 5)
        deck.start(delta, in: one, at: 50)
        deck.ended("epsilon", in: one, at: 6, answered: 30)
        deck.ended("zeta", in: one, at: 8, answered: 40)
        let board = built(deck)
        XCTAssertEqual(board.waiting.map(\.title), ["alpha", "beta"], "the one waiting longest first")
        XCTAssertEqual(board.running.map(\.title), ["delta", "gamma"], "the longest turn first")
        XCTAssertEqual(board.ended.map(\.title), ["zeta", "epsilon"], "the newest last reply first")
        XCTAssertEqual(board.waiting.map(\.group), [.waiting, .waiting])
        XCTAssertEqual(board.running.map(\.time), [.turn(since: Deck.at(50)), .turn(since: Deck.at(100))], "a turn counts from the bot's start")
        XCTAssertEqual(board.waiting.map(\.time), [.waited(Deck.at(10)), .waited(Deck.at(20))], "since the request's own message")
        XCTAssertEqual(board.ended.map(\.time), [.ended(Deck.at(40)), .ended(Deck.at(30))])
        XCTAssertEqual(board.running.map(\.chip), [.running, .running])
        XCTAssertEqual(board.ended.map(\.chip), [.ended, .ended])
        XCTAssertEqual(board.running.first?.bot, deck.bot)
        XCTAssertEqual(board.ended.first?.channel, one)
    }

    func testRowsOfEveryListedChannelJoinOneOrderAndATieKeepsTheListsOrder() {
        var deck = Deck()
        deck.ended("in-two", in: two, at: 0, answered: 50)
        deck.ended("in-one", in: one, at: 1, answered: 50)
        deck.ended("newer-in-two", in: two, at: 2, answered: 60)
        XCTAssertEqual(built(deck).ended.map(\.title), ["newer-in-two", "in-one", "in-two"], "the same time: the channel listed first")
        XCTAssertEqual(built(deck, channels: [two, one]).ended.map(\.title), ["newer-in-two", "in-two", "in-one"], "listed the other way, the other way round")
    }

    func testAPromptThatNeverRanOrAnsweredAWordIsNoSession() {
        var deck = Deck()
        let unread = deck.prompt("unread", in: one, at: 0)
        deck.notRead(unread, in: one, at: 1)
        let word = deck.prompt("word", in: one, at: 2)
        deck.send(5, in: one, from: deck.bot, ["thread": word.hex, "markdown": "ok", "session": false], at: 3, re: word)
        let board = built(deck)
        XCTAssertTrue(board.waiting.isEmpty && board.running.isEmpty && board.ended.isEmpty, "\(board.ended.map(\.title))")
    }

    // MARK: running, queued and the turn's start

    func testASessionWhoseNewestPromptIsSentIsQueuedInRunning() {
        var deck = Deck()
        deck.prompt("later", in: one, at: 0)
        let busy = deck.prompt("busy", in: one, at: 1)
        deck.start(busy, in: one, at: 5)
        let board = built(deck, at: now)
        XCTAssertEqual(board.running.map(\.title), ["busy", "later"], "a turn first, a queued prompt after it")
        XCTAssertEqual(board.running.map(\.chip), [.running, .queued])
        XCTAssertEqual(board.running.last?.time, .waited(Deck.at(0)))
        XCTAssertEqual(board.running.last?.time.words(now: now, calendar: utc), "16 min ago")
        XCTAssertTrue(board.ended.isEmpty)
    }

    /// Two queued rows show how long each waited, so they are in that order: the prompt sent first first, whatever the bot's newest reply of each session.
    func testQueuedRowsAreOrderedByTheTimeTheirPromptWasSentTheOldestFirst() {
        var deck = Deck()
        let newerReply = deck.ended("newer reply, newer prompt", in: one, at: 0, answered: 600)
        deck.prompt("again", in: one, at: 900, thread: newerReply)
        let olderReply = deck.ended("older reply, older prompt", in: one, at: 0, answered: 100)
        deck.prompt("again", in: one, at: 800, thread: olderReply)
        let board = built(deck)
        XCTAssertEqual(board.running.map(\.chip), [.queued, .queued])
        XCTAssertEqual(board.running.map(\.title), ["older reply, older prompt", "newer reply, newer prompt"], "sent at 800 s before the one sent at 900 s, though its session's reply is the older")
        XCTAssertEqual(board.running.map(\.time), [.waited(Deck.at(800)), .waited(Deck.at(900))])
    }

    func testQueuedRowsSentTogetherKeepTheNewestReplyFirstAndAQueuedRowStaysAfterATurn() {
        var deck = Deck()
        let a = deck.ended("a", in: one, at: 0, answered: 100)
        deck.prompt("again", in: one, at: 800, thread: a)
        let b = deck.ended("b", in: one, at: 0, answered: 600)
        deck.prompt("again", in: one, at: 800, thread: b)
        let busy = deck.prompt("busy", in: one, at: 700)
        deck.start(busy, in: one, at: 710)
        XCTAssertEqual(built(deck).running.map(\.title), ["busy", "b", "a"], "a turn first; the same wait: the newest reply, as before")
    }

    /// The three kinds of running row in one group: the turns with a start first (the longest first), then the rows running on a call with no start time (the newest reply first), then the queued
    /// prompts (the one sent first first). Each kind is ordered by its own key, never by another's: the queued rows' send time against a reply time made a cycle (a queued row sent late but answered
    /// long ago stood after a row with no turn, which stood after another queued row, which stood after the first), so the order depended on the order the rows came in. Every order of arrival here.
    func testTheRunningGroupOrdersTurnsThenRowsWithNoTurnThenQueuedRowsWhateverTheOrderTheyCameIn() {
        let sessions: [(String, (inout Deck, Data) -> Void)] = [
            ("timed", { deck, channel in deck.start(deck.prompt("timed", in: channel, at: 400), in: channel, at: 900) }),
            ("longer", { deck, channel in deck.start(deck.prompt("longer", in: channel, at: 300), in: channel, at: 500) }),
            ("background old", { deck, channel in
                let root = deck.ended("background old", in: channel, at: 0, answered: 10)
                deck.send(1, in: channel, from: deck.bot, ["thread": root.hex, "say": "task", "task": self.task(startedAt: nil)], at: 310, re: root)
            }),
            ("background new", { deck, channel in
                let root = deck.ended("background new", in: channel, at: 20, answered: 30)
                deck.send(1, in: channel, from: deck.bot, ["thread": root.hex, "say": "task", "task": self.task(startedAt: nil)], at: 610, re: root)
            }),
            ("queued sent first", { deck, channel in deck.prompt("again", in: channel, at: 800, thread: deck.ended("queued sent first", in: channel, at: 40, answered: 100)) }),
            ("queued sent last", { deck, channel in deck.prompt("again", in: channel, at: 900, thread: deck.ended("queued sent last", in: channel, at: 50, answered: 700)) }),
        ]
        let expected = ["longer", "timed", "background new", "background old", "queued sent first", "queued sent last"]
        // The orders of arrival: forward, backward, and each rotation of both, which put every row first and last.
        var orders: [[Int]] = []
        for shift in 0..<sessions.count {
            let forward = (0..<sessions.count).map { ($0 + shift) % sessions.count }
            orders += [forward, forward.reversed()]
        }
        for order in orders {
            var deck = Deck()
            for index in order { sessions[index].1(&deck, one) }
            XCTAssertEqual(built(deck).running.map(\.title), expected, "arrived as \(order.map { sessions[$0].0 })")
        }
    }

    func testAQueuedPromptCountsFromWhenItWasSentNotFromTheOpeningPrompt() {
        var deck = Deck()
        let root = deck.ended("old", in: one, at: 0, answered: 10)
        deck.prompt("again", in: one, at: 900, thread: root)
        let row = built(deck, at: now).running.first
        XCTAssertEqual(row?.chip, .queued)
        XCTAssertEqual(row?.time, .waited(Deck.at(900)))
        XCTAssertEqual(row?.time.words(now: now, calendar: utc), "1 min ago")
    }

    func testAnOlderPromptStillRunningKeepsTheRowRunningWhateverIsQueued() {
        var deck = Deck()
        let root = deck.prompt("busy", in: one, at: 0)
        deck.start(root, in: one, at: 10)
        deck.prompt("more", in: one, at: 20, thread: root)
        let row = built(deck, at: now).running.first
        XCTAssertEqual(row?.chip, .running)
        XCTAssertEqual(row?.time, .turn(since: Deck.at(10)))
    }

    /// A page holds the bot's title written when it closed the idle session an hour later, and with it the root, but not the start and answer below
    /// the page: the prompt stays sent, and the bot's sign in the thread says it was taken (seen on the dev relay, 2026-12-05).
    func testARootHeldWithoutItsAnswerButSettledByTheBotIsNoQueuedRow() {
        var deck = Deck()
        let root = deck.prompt("Reply with ok", in: one, at: 0)
        deck.send(1, in: one, from: deck.bot, ["thread": root.hex, "say": "title", "markdown": "Reply with ok"], at: 600)
        let board = built(deck)
        XCTAssertTrue(board.running.isEmpty, "\(board.running.map(\.chip))")
        XCTAssertEqual(board.ended.map(\.chip), [.ended])
        XCTAssertEqual(board.summary, "Nothing waiting, nothing running")
    }

    /// A word typed in the thread gets the bot's text and no start, so its prompt stays sent for good.
    func testAWordTheBotAnsweredInTheThreadIsNoQueuedRow() {
        var deck = Deck()
        let root = deck.ended("old", in: one, at: 0, answered: 10)
        deck.prompt("/model opus", in: one, at: 900, thread: root)
        deck.send(1, in: one, from: deck.bot, ["thread": root.hex, "say": "tell", "markdown": "Model set to opus."], at: 901)
        let board = built(deck)
        XCTAssertTrue(board.running.isEmpty, "\(board.running.map(\.chip))")
        XCTAssertEqual(board.ended.map(\.chip), [.ended])
    }

    func testTheTurnCountsFromTheNewestRunningPromptsStart() {
        var deck = Deck()
        let root = deck.ended("first", in: one, at: 0, answered: 5)
        let second = deck.prompt("second", in: one, at: 100, thread: root)
        deck.start(second, in: one, at: 130)
        XCTAssertEqual(built(deck).running.first?.time, .turn(since: Deck.at(130)), "not the first turn's start, not the second's send")
    }

    private func task(startedAt: Double?) -> [String: Any] {
        ["title": "Run: make", "status": "in_progress", "details": NSNull(), "output": NSNull(), "task": false, "message": false, "calls": 0, "preview": NSNull(),
         "startedAt": startedAt.map { ($0 + Deck.t0) * 1000 as Any } ?? NSNull()]
    }

    func testASessionRunningOnAnOpenLineAloneCountsFromTheLinesStart() {
        var deck = Deck()
        let root = deck.ended("background", in: one, at: 0, answered: 10)
        deck.send(1, in: one, from: deck.bot, ["thread": root.hex, "say": "task", "task": task(startedAt: 300)], at: 310, re: root)
        let row = built(deck).running.first
        XCTAssertEqual(row?.chip, .running)
        XCTAssertEqual(row?.time, .turn(since: Deck.at(300)))
        XCTAssertEqual(row?.time.words(now: now, calendar: utc), "11m 40s")
    }

    func testAnOpenLineWithNoTimeLeavesTheRowWithNoTimeAndAfterTheTimedOnes() {
        var deck = Deck()
        let root = deck.ended("background", in: one, at: 0, answered: 10)
        deck.send(1, in: one, from: deck.bot, ["thread": root.hex, "say": "task", "task": task(startedAt: nil)], at: 310, re: root)
        let timed = deck.prompt("timed", in: one, at: 400)
        deck.start(timed, in: one, at: 900)
        let board = built(deck)
        XCTAssertEqual(board.running.map(\.title), ["timed", "background"])
        XCTAssertEqual(board.running.last?.time, .turn(since: nil))
        XCTAssertNil(board.running.last?.time.words(now: now, calendar: utc))
    }

    func testATurnStartedAfterNowReadsZero() {
        XCTAssertEqual(SessionsBoard.Time.turn(since: Deck.at(1100)).words(now: now), "0s")
    }

    // MARK: the ended chip

    func testTheEndedChipComesFromTheNewestPrompt() {
        var deck = Deck()
        let cut = deck.prompt("cut", in: one, at: 0)
        deck.start(cut, in: one, at: 1)
        deck.cut(cut, in: one, at: 2)
        let notRead = deck.ended("later-not-read", in: one, at: 10, answered: 11)
        let second = deck.prompt("second", in: one, at: 12, thread: notRead)
        deck.notRead(second, in: one, at: 13)
        let recovered = deck.prompt("recovered", in: one, at: 20)
        deck.start(recovered, in: one, at: 21)
        deck.cut(recovered, in: one, at: 22)
        let third = deck.prompt("third", in: one, at: 23, thread: recovered)
        deck.start(third, in: one, at: 24)
        deck.answer(third, root: recovered, in: one, at: 25)
        let chips = Dictionary(uniqueKeysWithValues: built(deck).ended.map { ($0.title, $0.chip) })
        XCTAssertEqual(chips["cut"], .interrupted)
        XCTAssertEqual(chips["later-not-read"], .notRun, "the newest prompt was never read")
        XCTAssertEqual(chips["recovered"], .ended, "an older cut does not decide")
    }

    // MARK: the request of a waiting row

    func testTheChipAndTheDetailOfEachKindOfRequest() throws {
        var deck = Deck()
        deck.waiting("permission", bash("touch control.txt"), in: one, at: 0, asked: 10)
        deck.waiting("edit", ["type": "permission", "toolName": "Edit", "input": ["file_path": "a.md"]], in: one, at: 1, asked: 11)
        deck.waiting("mcp", ["type": "permission", "toolName": "mcp__x__run", "input": [String: Any]()], in: one, at: 2, asked: 12)
        deck.waiting("shell", shell("ls -la"), in: one, at: 3, asked: 13)
        deck.waiting("question", question("Which name do you prefer?"), in: one, at: 4, asked: 14)
        deck.waiting("setup", ["type": "setup", "models": [Any](), "efforts": [String](), "bypassOffered": false,
                               "selection": ["model": "default", "effort": "default", "bypass": false]], in: one, at: 5, asked: 15)
        deck.waiting("hold", ["type": "hold", "link": "x"], in: one, at: 6, asked: 16)
        deck.waiting("terminal", ["type": "terminal", "state": "idle"], in: one, at: 7, asked: 17)
        deck.waiting("unknown", ["type": "mystery"], in: one, at: 8, asked: 18)
        deck.waiting("no-questions", ["type": "question", "questions": [Any]()], in: one, at: 9, asked: 19)
        let rows = Dictionary(uniqueKeysWithValues: built(deck).waiting.map { ($0.title, $0) })
        XCTAssertEqual(rows.count, 10)
        XCTAssertEqual(rows["permission"]?.chip, .needsApproval)
        XCTAssertEqual(rows["permission"]?.detail, .init(lead: "Bash", text: "touch control.txt", monospaced: true))
        XCTAssertEqual(rows["edit"]?.chip, .needsApproval)
        XCTAssertEqual(rows["edit"]?.detail, .init(lead: "Edit", text: try XCTUnwrap(RequestCardModel.subject(ofInput: "{\"file_path\":\"a.md\"}", folder: nil)), monospaced: true))
        XCTAssertEqual(rows["mcp"]?.detail, .init(lead: nil, text: "mcp__x__run", monospaced: false), "a tool with no command or file is named alone")
        XCTAssertEqual(rows["shell"]?.chip, .needsApproval)
        XCTAssertEqual(rows["shell"]?.detail, .init(lead: nil, text: "ls -la", monospaced: true))
        XCTAssertEqual(rows["question"]?.chip, .asked)
        XCTAssertEqual(rows["question"]?.detail, .init(lead: nil, text: "\u{201C}Which name do you prefer?\u{201D}", monospaced: false))
        XCTAssertEqual(rows["setup"]?.chip, .needsSetup)
        XCTAssertEqual(rows["hold"]?.chip, .asksToSend)
        XCTAssertEqual(rows["terminal"]?.chip, .asksToTakeOver)
        for name in ["setup", "hold", "terminal", "unknown", "no-questions"] { XCTAssertNil(rows[name]?.detail, name) }
        XCTAssertEqual(rows["unknown"]?.chip, .waiting, "a request this device cannot read still waits")
        XCTAssertNil(rows["unknown"]?.kind)
        XCTAssertEqual(rows["shell"]?.kind, .shell(command: "ls -la", folder: "/work"))
        XCTAssertEqual(rows["question"]?.chip.rawValue, "Asked you")
        XCTAssertEqual(rows["permission"]?.chip.rawValue, "Needs approval")
    }

    func testTheRowShowsTheOldestOpenRequest() throws {
        var deck = Deck()
        let root = deck.waiting("two requests", bash("first"), in: one, at: 0, asked: 10)
        let second = deck.request(question("later?"), root: root, in: one, at: 20)
        let row = built(deck).waiting.first
        XCTAssertEqual(row?.detail?.text, "first")
        XCTAssertNotEqual(try XCTUnwrap(row?.request).ref, second)
        guard case .permission? = row?.kind else { return XCTFail("the first request is a permission, not the later question") }
        XCTAssertEqual(row?.time, .waited(Deck.at(10)), "the oldest open request's, not the later one's nor the session's newest reply")
    }

    func testTheCommandIsShownWithItsInvisibleCharactersWrittenAsTheCardWritesThem() {
        var deck = Deck()
        let command = "echo a\u{202E}b\u{200B}c"
        deck.waiting("permission", bash(command), in: one, at: 0, asked: 10)
        deck.waiting("shell", shell(command), in: one, at: 1, asked: 11)
        let rows = Dictionary(uniqueKeysWithValues: built(deck).waiting.map { ($0.title, $0) })
        XCTAssertEqual(rows["permission"]?.detail?.text, CodeMarks.shown(command))
        XCTAssertEqual(rows["shell"]?.detail?.text, CodeMarks.shown(command))
        XCTAssertEqual(rows["shell"]?.detail?.text, "echo a[U+202E]b[U+200B]c")
    }

    func testALongCommandIsCutInTheMiddleAsTheCardsSubjectIs() {
        var deck = Deck()
        let command = String(repeating: "a", count: 3000) + String(repeating: "b", count: 3000)
        deck.waiting("long", bash(command), in: one, at: 0, asked: 10)
        let text = built(deck).waiting.first?.detail?.text ?? ""
        XCTAssertEqual(text, RequestCardModel.shownLine(command))
        XCTAssertEqual(text.unicodeScalars.count, RequestCardModel.limit + 1)
        XCTAssertTrue(text.hasPrefix("aaa") && text.hasSuffix("bbb") && text.contains("\u{2026}"))
    }

    /// The row is one line: a line break of a command (or of a permission's subject) is a visible mark, so that a second line cannot hide behind a harmless first. The card keeps the lines.
    func testALineBreakOfACommandIsAVisibleMarkOnTheRowForEveryKindOfBreak() {
        let mark = SessionsBoard.lineBreakMark
        XCTAssertEqual(mark, "\u{21B5}")
        let cases: [(name: String, command: String, shown: String)] = [
            ("LF", "npm run check\nrm -rf x", "npm run check \(mark) rm -rf x"),
            ("CR", "npm run check\rrm -rf x", "npm run check \(mark) rm -rf x"),
            ("CRLF is one", "npm run check\r\nrm -rf x", "npm run check \(mark) rm -rf x"),
            ("LS", "npm run check\u{2028}rm -rf x", "npm run check \(mark) rm -rf x"),
            ("PS", "npm run check\u{2029}rm -rf x", "npm run check \(mark) rm -rf x"),
            ("two in a row", "a\n\nb", "a \(mark)  \(mark) b"),
            ("LF then CR is two", "a\n\rb", "a \(mark)  \(mark) b"),
            ("at the ends", "\nrm x\n", " \(mark) rm x \(mark) "),
            ("a hidden character beside a break keeps its own mark", "a\u{202E}\nb", "a[U+202E] \(mark) b"),
        ]
        for (name, command, shown) in cases {
            var deck = Deck()
            deck.waiting("permission", bash(command), in: one, at: 0, asked: 10)
            deck.waiting("shell", shell(command), in: one, at: 1, asked: 11)
            deck.waiting("file", ["type": "permission", "toolName": "Edit", "input": ["file_path": "a\n/etc/passwd"]], in: one, at: 2, asked: 12)
            let rows = Dictionary(uniqueKeysWithValues: built(deck).waiting.map { ($0.title, $0) })
            XCTAssertEqual(rows["permission"]?.detail?.text, shown, "\(name): a permission's command")
            XCTAssertEqual(rows["shell"]?.detail?.text, shown, "\(name): a !command")
            XCTAssertEqual(rows["file"]?.detail?.text, "a \(mark) /etc/passwd", "the permission's subject, a file path")
        }
    }

    func testALongCommandWithLineBreaksIsCutAfterTheBreaksAreWrittenAndKeepsItsEnd() {
        var deck = Deck()
        let command = String(repeating: "a\n", count: 3000) + "TAILMARK"
        deck.waiting("long", bash(command), in: one, at: 0, asked: 10)
        let text = built(deck).waiting.first?.detail?.text ?? ""
        XCTAssertFalse(text.contains("\n"), "no line break is left on the row")
        XCTAssertTrue(text.hasSuffix("TAILMARK"), "the end of the command is what the owner must see")
        XCTAssertLessThanOrEqual(text.unicodeScalars.count, RequestCardModel.limit + 1)
    }

    func testALongQuestionIsCutInTheMiddleAsTheCardsSubjectIsAndKeepsItsQuotes() {
        var deck = Deck()
        let text = String(repeating: "a", count: 3000) + String(repeating: "b", count: 3000)
        deck.waiting("long", question(text), in: one, at: 0, asked: 10)
        let detail = built(deck).waiting.first?.detail?.text ?? ""
        XCTAssertEqual(detail, "\u{201C}" + RequestCardModel.shownLine(text) + "\u{201D}")
        XCTAssertEqual(detail.unicodeScalars.count, RequestCardModel.limit + 3)
    }

    // MARK: the horizon

    /// Two channels, neither with its first message held: `one` floors at a message of 100 s, `two` at one of 200 s. Held below `one`'s floor: a kind 14 of 0 s and an
    /// open session of 1 s, which no floor time reads.
    private func floored() -> (deck: Deck, floors: [Data: Int]) {
        var deck = Deck()
        deck.send(14, in: one, from: deck.alice, nil, at: 0)
        deck.waiting("old open root", bash("x"), in: one, at: 1, asked: 2)
        let floorOne = deck.send(1, in: one, from: deck.alice, ["markdown": "floor"], at: 100)
        deck.ended("one-150", in: one, at: 140, answered: 150)
        deck.ended("one-210", in: one, at: 205, answered: 210)
        let floorTwo = deck.send(1, in: two, from: deck.alice, ["markdown": "floor"], at: 200)
        deck.ended("two-250", in: two, at: 240, answered: 250)
        return (deck, [one: deck.position(of: floorOne, in: one), two: deck.position(of: floorTwo, in: two)])
    }

    func testTheHorizonIsTheNewestFloorTimeAndAnOldKind14OrOpenRootDoesNotLowerIt() {
        let (deck, floors) = floored()
        let board = built(deck, done: [], floors: floors)
        XCTAssertEqual(board.horizon, Deck.at(200))
        XCTAssertEqual(board.horizonChannel, two)
        XCTAssertEqual(board.ended.map(\.title), ["two-250", "one-210"], "one-150 is below the horizon")
        XCTAssertEqual(board.waiting.map(\.title), ["old open root"], "an open thread is held whole whatever its age")
    }

    func testARowHiddenBelowTheHorizonShowsOnceItsChannelIsDone() {
        let (deck, floors) = floored()
        let afterTwo = built(deck, done: [two], floors: floors)
        XCTAssertEqual(afterTwo.horizon, Deck.at(100), "the floor time of the one that is not done: the kind 14 and the old root at 0 and 1 s are below its floor")
        XCTAssertEqual(afterTwo.horizonChannel, one)
        XCTAssertEqual(afterTwo.ended.map(\.title), ["two-250", "one-210", "one-150"])
        let all = built(deck, done: [one, two], floors: floors)
        XCTAssertNil(all.horizon)
        XCTAssertNil(all.horizonChannel)
        XCTAssertEqual(all.ended.count, 3)
    }

    func testARowAtTheHorizonExactlyIsShown() {
        var deck = Deck()
        let floor = deck.send(1, in: one, from: deck.alice, ["markdown": "floor"], at: 100)
        deck.ended("edge", in: one, at: 90, answered: 100)
        deck.ended("below", in: one, at: 90, answered: 99)
        let board = built(deck, channels: [one], done: [], floors: [one: deck.position(of: floor, in: one)])
        XCTAssertEqual(board.ended.map(\.title), ["edge"])
    }

    func testAListedChannelWithNoFloorYetLeavesNoEndedRow() {
        let (deck, floors) = floored()
        let board = built(deck, done: [], floors: [one: floors[one]!])
        XCTAssertTrue(board.ended.isEmpty)
        XCTAssertNil(board.horizonChannel)
        XCTAssertNil(board.horizon)
        XCTAssertEqual(board.waiting.count, 1, "the groups that are held whole do not wait for a floor")
        let done = SessionsBoard(model: deck.model, channels: [one, two], done: [two], floors: [two: floors[two]!], now: now)
        XCTAssertTrue(done.ended.isEmpty, "a channel that is not done and has no floor, though another is done")
        XCTAssertEqual(SessionsBoard(model: deck.model, channels: [one, two], done: [one, two], floors: [:], now: now).endedLoaded, 3, "a channel done needs no floor")
    }

    func testAFloorAboveEveryHeldMessageIsNoFloorTime() {
        var deck = Deck()
        deck.ended("only", in: one, at: 0, answered: 10)
        XCTAssertTrue(built(deck, channels: [one], done: [], floors: [one: 10_000]).ended.isEmpty)
    }

    func testAFloorTieKeepsTheChannelListedFirst() {
        var deck = Deck()
        let a = deck.send(1, in: one, from: deck.alice, ["markdown": "a"], at: 100)
        let b = deck.send(1, in: two, from: deck.alice, ["markdown": "b"], at: 100)
        let floors = [one: deck.position(of: a, in: one), two: deck.position(of: b, in: two)]
        XCTAssertEqual(built(deck, channels: [two, one], done: [], floors: floors).horizonChannel, two)
    }

    func testAChannelThatIsListedButGoneLeavesTheBoardAloneOnceItIsDone() {
        var deck = Deck()
        deck.ended("here", in: one, at: 0, answered: 10)
        let gone = Data(repeating: 0x44, count: 32)
        let board = built(deck, channels: [gone, one], done: [gone, one], floors: [:])
        XCTAssertEqual(board.ended.map(\.title), ["here"])
    }

    func testAListedChannelNotDoneAndNotInTheModelYetLacksItsFloorAndLeavesNoEndedRow() {
        var deck = Deck()
        deck.ended("here", in: one, at: 0, answered: 10)
        let new = Data(repeating: 0x44, count: 32)
        let board = built(deck, channels: [new, one], done: [one], floors: [:])
        XCTAssertTrue(board.ended.isEmpty, "a channel with nothing held has no floor time: the first page is to be asked")
        XCTAssertNil(board.horizonChannel)
        XCTAssertNil(board.horizon)
    }

    // MARK: the channels that are listed

    func testTheChannelsTheCallerLeavesOutAreLeftOut() {
        var deck = Deck()
        deck.waiting("hidden", bash("x"), in: panels, at: 0, asked: 1)
        deck.waiting("shown", bash("y"), in: one, at: 2, asked: 3)
        let board = built(deck, channels: [one])
        XCTAssertEqual(board.waiting.map(\.title), ["shown"])
        XCTAssertEqual(board.waitingTotal, 1)
    }

    func testTheWaitingTotalIsTheSumOfTheChannelBadges() {
        var deck = Deck()
        deck.waiting("a", bash("x"), in: one, at: 0, asked: 1)
        deck.waiting("b", question("q"), in: one, at: 2, asked: 3)
        deck.waiting("c", bash("y"), in: two, at: 4, asked: 5)
        deck.ended("done", in: two, at: 6, answered: 7)
        let board = built(deck)
        let badges = [one, two].compactMap { deck.model.channels[$0].flatMap { Sidebar.waitingCount($0) } }
        XCTAssertEqual(badges, [2, 1])
        XCTAssertEqual(board.waitingTotal, badges.reduce(0, +))
        XCTAssertEqual(self.built(Deck()).waitingTotal, 0)
    }

    // MARK: the header's words

    func testTheSummaryLeavesOutThePartsOfZeroAndSaysOneChannel() {
        var deck = Deck()
        XCTAssertEqual(built(deck).summary, "Nothing waiting, nothing running")
        deck.ended("ended", in: one, at: 0, answered: 5)
        XCTAssertEqual(built(deck).summary, "Nothing waiting, nothing running", "an ended session is neither")
        let busy = deck.prompt("r1", in: one, at: 10)
        deck.start(busy, in: one, at: 11)
        let other = deck.prompt("r2", in: one, at: 12)
        deck.start(other, in: one, at: 13)
        XCTAssertEqual(built(deck).summary, "2 running \u{00B7} across 1 channel")
        deck.waiting("w", bash("x"), in: one, at: 20, asked: 21)
        XCTAssertEqual(built(deck).summary, "1 waiting for you \u{00B7} 2 running \u{00B7} across 1 channel")
        deck.waiting("w2", bash("x"), in: two, at: 22, asked: 23)
        XCTAssertEqual(built(deck).summary, "2 waiting for you \u{00B7} 2 running \u{00B7} across 2 channels")
    }

    func testTheSummaryWithWaitingAlone() {
        var deck = Deck()
        deck.waiting("w", bash("x"), in: two, at: 0, asked: 1)
        XCTAssertEqual(built(deck).summary, "1 waiting for you \u{00B7} across 1 channel")
    }

    func testAQueuedSessionCountsAsRunningInTheSummary() {
        var deck = Deck()
        deck.prompt("queued", in: one, at: 0)
        XCTAssertEqual(built(deck).summary, "1 running \u{00B7} across 1 channel")
    }

    // MARK: the words of a time

    private let utc: Calendar = {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(secondsFromGMT: 0)!
        c.locale = Locale(identifier: "en_GB")
        return c
    }()

    private func moment(_ day: Int, _ hour: Int, _ minute: Int = 0, second: Int = 0) -> Date {
        utc.date(from: DateComponents(year: 2026, month: 11, day: day, hour: hour, minute: minute, second: second))!
    }

    func testWaitedAtEveryBoundary() {
        let now = moment(22, 12)
        func words(_ ago: TimeInterval) -> String { Naming.waited(now.addingTimeInterval(-ago), now: now) }
        XCTAssertEqual(words(0), "just now")
        XCTAssertEqual(words(59), "just now", "under a minute")
        XCTAssertEqual(words(60), "1 min ago")
        XCTAssertEqual(words(3599), "59 min ago", "under an hour")
        XCTAssertEqual(words(3600), "1 h ago")
        XCTAssertEqual(words(86_399), "23 h ago")
        XCTAssertEqual(words(86_400), "1 d ago", "a day: days, never a date, which the 72 point column could not hold")
        XCTAssertEqual(words(40 * 86_400), "40 d ago")
        XCTAssertEqual(words(-30), "just now", "the bot's clock runs ahead")
        XCTAssertEqual(words(-3 * 86_400), "just now")
    }

    func testEndedWordsAtEveryBoundary() {
        let now = moment(22, 12)
        func words(_ date: Date) -> String { Naming.endedWords(date, now: now, calendar: utc) }
        XCTAssertEqual(words(now), "12:00", "today: the clock")
        XCTAssertEqual(words(moment(22, 0)), "00:00", "the start of the day")
        XCTAssertEqual(words(now.addingTimeInterval(-30)), "11:59", "no minutes word: the clock from the first second")
        XCTAssertEqual(words(moment(21, 23, 59, second: 59)), "yesterday", "the second before midnight")
        XCTAssertEqual(words(moment(21, 0)), "yesterday")
        XCTAssertEqual(words(moment(20, 23, 59)), "20 Nov", "two days back: the day and the month")
        XCTAssertEqual(words(moment(1, 8)), "1 Nov")
        XCTAssertEqual(words(now.addingTimeInterval(3 * 86_400)), "12:00", "the bot's clock runs ahead: as now")
    }

    /// The year shows only when it is not the current one, across the new year too.
    func testEndedWordsShowTheYearOnlyWhenItIsNotTheCurrentOne() {
        let now = moment(22, 12)
        let lastYear = utc.date(from: DateComponents(year: 2025, month: 12, day: 3, hour: 9))!
        XCTAssertEqual(Naming.endedWords(lastYear, now: now, calendar: utc), "3 Dec 2025")
        let january = utc.date(from: DateComponents(year: 2026, month: 1, day: 2, hour: 9))!
        XCTAssertEqual(Naming.endedWords(january, now: now, calendar: utc), "2 Jan", "this year's: no year")
        let newYear = utc.date(from: DateComponents(year: 2027, month: 1, day: 1, hour: 0, minute: 30))!
        let dec31 = utc.date(from: DateComponents(year: 2026, month: 12, day: 31, hour: 23))!
        XCTAssertEqual(Naming.endedWords(dec31, now: newYear, calendar: utc), "yesterday", "yesterday across the new year")
        XCTAssertEqual(Naming.endedWords(january, now: newYear, calendar: utc), "2 Jan 2026")
    }

    /// The date is the calendar's: 23:30 UTC of the 20th is 13:30 of the 21st at UTC+14, whatever zone this Mac is in.
    func testEndedWordsAreTheCalendarsZoneAndLocale() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 14 * 3600)!
        calendar.locale = Locale(identifier: "en_US")
        XCTAssertEqual(Naming.endedWords(moment(20, 23, 30), now: moment(25, 12), calendar: calendar), "Nov 21")
    }

    func testTheWordsOfATime() {
        let now = moment(22, 12)
        XCTAssertEqual(SessionsBoard.Time.waited(now.addingTimeInterval(-840)).words(now: now, calendar: utc), "14 min ago")
        XCTAssertEqual(SessionsBoard.Time.ended(moment(22, 9, 5)).words(now: now, calendar: utc), "09:05")
        XCTAssertEqual(SessionsBoard.Time.ended(moment(21, 9, 5)).words(now: now, calendar: utc), "yesterday")
        XCTAssertEqual(SessionsBoard.Time.turn(since: now.addingTimeInterval(-372)).words(now: now), "6m 12s")
        XCTAssertEqual(SessionsBoard.Time.turn(since: now.addingTimeInterval(-38)).words(now: now), "38s")
        XCTAssertNil(SessionsBoard.Time.turn(since: nil).words(now: now))
    }

    // MARK: the pill

    func testOnlyTheStatesThatAddInformationAreAPill() {
        let pills: [SessionsBoard.Chip] = [.needsApproval, .asked, .interrupted, .notRun, .queued, .needsSetup, .asksToSend, .asksToTakeOver]
        for chip in pills { XCTAssertTrue(chip.isPill, chip.rawValue) }
        for chip in [SessionsBoard.Chip.running, .ended, .waiting] { XCTAssertFalse(chip.isPill, "\(chip.rawValue): the group and the icon say it") }
    }

    // MARK: the detail of a running and of an ended row

    private func line(_ title: String, details: String? = nil, task: Bool = false, startedAt: Double? = nil) -> [String: Any] {
        ["title": title, "status": "in_progress", "details": details ?? NSNull(), "output": NSNull(), "task": task, "message": false, "calls": 0, "preview": NSNull(),
         "startedAt": startedAt.map { ($0 + Deck.t0) * 1000 as Any } ?? NSNull()]
    }

    /// The words the thread's own line for the open call draws: the title's verb, and what follows it.
    func testARunningRowSaysWhatTheOpenLineDoesAsTheThreadDrawsIt() {
        var deck = Deck()
        let root = deck.ended("background", in: one, at: 0, answered: 10)
        deck.send(1, in: one, from: deck.bot, ["thread": root.hex, "say": "task", "task": line("Wait 60 seconds", details: "running in background", task: true, startedAt: 300)], at: 310, re: root)
        XCTAssertEqual(built(deck).running.first?.detail, .init(lead: nil, text: "Wait 60 seconds \u{00B7} running in background", monospaced: false))
    }

    func testARunningRowSaysTheCallsVerbAndItsSubjectInMonospace() {
        var deck = Deck()
        let root = deck.ended("check", in: one, at: 0, answered: 10)
        deck.send(1, in: one, from: deck.bot, ["thread": root.hex, "say": "task", "task": line("Running: npx biome check --write", details: "$ npx biome check --write", startedAt: 300)], at: 310, re: root)
        XCTAssertEqual(built(deck).running.first?.detail, .init(lead: "Running", text: "npx biome check --write", monospaced: true))
    }

    /// A running row's command is one line, as a waiting row's is: each line break is the visible mark, so that a second line cannot hide behind the first.
    func testARunningRowsCommandIsOneLineWithAMarkForEachLineBreak() {
        var deck = Deck()
        let root = deck.ended("check", in: one, at: 0, answered: 10)
        let title = "Running: echo a\nrm -rf x\r\nls\u{2028}pwd"
        deck.send(1, in: one, from: deck.bot, ["thread": root.hex, "say": "task", "task": line(title, details: "$ " + title.dropFirst("Running: ".count), startedAt: 300)], at: 310, re: root)
        let detail = built(deck).running.first?.detail
        XCTAssertEqual(detail, .init(lead: "Running", text: "echo a \u{21B5} rm -rf x \u{21B5} ls \u{21B5} pwd", monospaced: true))
    }

    /// A call with no words (an empty title and no details) is no detail: a lone ` \u{00B7} ` after the channel and the bot says nothing.
    func testARunningCallWithNoWordsHasNoDetail() {
        var deck = Deck()
        let root = deck.ended("silent call", in: one, at: 0, answered: 10)
        deck.send(1, in: one, from: deck.bot, ["thread": root.hex, "say": "task", "task": line("", startedAt: 300)], at: 310, re: root)
        let row = built(deck).running.first
        XCTAssertEqual(row?.chip, .running, "precondition: the call keeps the session running")
        XCTAssertNil(row?.detail, "no words, no detail")
    }

    func testARunningRowWithTwoOpenLinesShowsTheNewestAndOneWithNoneShowsNoDetail() {
        var deck = Deck()
        let root = deck.ended("two", in: one, at: 0, answered: 10)
        deck.send(1, in: one, from: deck.bot, ["thread": root.hex, "say": "task", "task": line("First", startedAt: 300)], at: 310, re: root)
        deck.send(1, in: one, from: deck.bot, ["thread": root.hex, "say": "task", "task": line("Second", startedAt: 320)], at: 330, re: root)
        XCTAssertEqual(built(deck).running.first?.detail?.text, "Second")
        let plain = deck.prompt("plain", in: one, at: 400)
        deck.start(plain, in: one, at: 410)
        XCTAssertNil(built(deck).running.first { $0.title == "plain" }?.detail, "a turn with no open call has nothing to say")
    }

    func testAQueuedRowHasNoDetail() {
        var deck = Deck()
        deck.prompt("later", in: one, at: 0)
        XCTAssertNil(built(deck).running.first?.detail)
    }

    func testAnEndedRowSaysTheStartOfTheBotsLastReplyOnOneLine() {
        var deck = Deck()
        let root = deck.prompt("ask", in: one, at: 0)
        deck.start(root, in: one, at: 1)
        deck.send(5, in: one, from: deck.bot, ["thread": root.hex, "markdown": "**The folder** has 12 entries.\n\nSecond paragraph."], at: 20, re: root)
        XCTAssertEqual(built(deck).ended.first?.detail, .init(lead: nil, text: "The folder has 12 entries.", monospaced: false), "marks dropped, the first line only")
    }

    /// The ended row reads the first paragraph of the reply as Markdown, block marks and inline marks both, as one line: a fence, a heading, a quote, a list, a table and a link.
    func testAnEndedRowsReplyDropsItsBlockMarksAndItsInlineMarks() {
        let replies: [(name: String, markdown: String, shown: String)] = [
            ("fence", "```bash\nnpm test\n```", "npm test"),
            ("fence with no language", "```\nnpm test\n```\n\nafter", "npm test"),
            ("heading", "## Summary\n\nAll green.", "Summary"),
            ("setext heading", "Summary\n=======\n\nAll green.", "Summary"),
            ("quote", "> Quoted **reply**\n> and more", "Quoted reply and more"),
            ("bullet list", "- **Fixed** the bug\n- Added a test", "Fixed the bug Added a test"),
            ("numbered list", "1. First\n2. Second", "First Second"),
            ("table", "| a | b |\n|---|---|\n| 1 | 2 |", "a b 1 2"),
            ("link", "See [the guide](https://example.com/guide) now", "See the guide now"),
            ("a paragraph of two lines", "one line\nsecond `line`", "one line second line"),
            ("blank lines and a rule before the words", "\n---\n\n\nThe tests pass.", "The tests pass."),
            ("plain", "Done.", "Done."),
        ]
        for (name, markdown, shown) in replies {
            var deck = Deck()
            let root = deck.prompt("ask", in: one, at: 0)
            deck.start(root, in: one, at: 1)
            deck.send(5, in: one, from: deck.bot, ["thread": root.hex, "markdown": markdown], at: 20, re: root)
            XCTAssertEqual(built(deck).ended.first?.detail?.text, shown, name)
        }
    }

    /// A link that the cut falls in is read before it is cut: the words, never `[the gu` or half an address.
    func testAnEndedRowsReplyIsCutAfterItsMarkdownIsRead() {
        var deck = Deck()
        let root = deck.prompt("ask", in: one, at: 0)
        deck.start(root, in: one, at: 1)
        let lead = String(repeating: "x", count: 233)
        deck.send(5, in: one, from: deck.bot, ["thread": root.hex, "markdown": lead + " [the guide](https://example.com/a/very/long/address/of/a/guide) and the rest"], at: 20, re: root)
        let text = built(deck).ended.first?.detail?.text ?? ""
        XCTAssertEqual(text, lead + " the gu", "the cut is on the words (240 characters, inside the link's text), the address is not in them")
        XCTAssertFalse(text.contains("[") || text.contains("]("))
    }

    func testAnEndedRowsReplyWithAnEnormousParagraphIsBoundedAndWithNoWordsHasNoDetail() {
        var deck = Deck()
        let root = deck.prompt("ask", in: one, at: 0)
        deck.start(root, in: one, at: 1)
        deck.send(5, in: one, from: deck.bot, ["thread": root.hex, "markdown": String(repeating: "word *and* [a link](u) ", count: 50_000)], at: 20, re: root)
        let silent = deck.prompt("silent", in: two, at: 0)
        deck.start(silent, in: two, at: 1)
        deck.send(5, in: two, from: deck.bot, ["thread": silent.hex, "markdown": "---\n\n***\n\n```\n```"], at: 20, re: silent)
        let board = built(deck)
        XCTAssertEqual(board.ended.first { $0.title == "ask" }?.detail?.text.hasPrefix("word and a link word and"), true)
        XCTAssertLessThanOrEqual(board.ended.first { $0.title == "ask" }?.detail?.text.count ?? 0, 240)
        XCTAssertNil(board.ended.first { $0.title == "silent" }?.detail, "marks and no word: nothing to say")
    }

    func testAnEndedRowSaysTheNewestReplyAndOneWithNoReplyNone() {
        var deck = Deck()
        let root = deck.prompt("ask", in: one, at: 0)
        deck.start(root, in: one, at: 1)
        deck.send(5, in: one, from: deck.bot, ["thread": root.hex, "markdown": "One."], at: 20, re: root)
        let again = deck.prompt("again", in: one, at: 30, thread: root)
        deck.start(again, in: one, at: 31)
        deck.send(5, in: one, from: deck.bot, ["thread": root.hex, "markdown": "Two."], at: 40, re: again)
        XCTAssertEqual(built(deck).ended.first?.detail?.text, "Two.")
        let silent = deck.prompt("silent", in: two, at: 0)
        deck.cut(silent, in: two, at: 5)
        XCTAssertNil(built(deck).ended.first { $0.title == "silent" }?.detail)
    }

    func testAnEndedRowsReplyIsMarkedAsProseAndCutBeforeItGrowsWithoutBound() {
        var deck = Deck()
        let root = deck.prompt("ask", in: one, at: 0)
        deck.start(root, in: one, at: 1)
        deck.send(5, in: one, from: deck.bot, ["thread": root.hex, "markdown": "a\u{202E}b" + String(repeating: "c", count: 5000)], at: 20, re: root)
        let text = built(deck).ended.first?.detail?.text ?? ""
        XCTAssertTrue(text.hasPrefix("a[U+202E]b"), "written as the thread writes a title")
        XCTAssertLessThanOrEqual(text.count, 300)
    }

    // MARK: Show N more

    func testTheEndedGroupShowsItsTenNewestAndCountsTheRestAsShowMore() {
        var deck = Deck()
        for n in 0..<13 { deck.ended("e\(n)", in: one, at: Double(n * 10), answered: Double(n * 10 + 5)) }
        let board = built(deck)
        XCTAssertEqual(SessionsBoard.endedFirst, 10)
        XCTAssertEqual(board.ended.count, 13, "every loaded ended row stays in the board: the go counts them")
        XCTAssertEqual(board.collapsedEnded.map(\.title), ["e12", "e11", "e10", "e9", "e8", "e7", "e6", "e5", "e4", "e3"])
        XCTAssertEqual(board.endedHidden, 3)
        XCTAssertEqual(board.ended.prefix(10).map(\.title), board.collapsedEnded.map(\.title))
    }

    func testTenEndedRowsOrFewerHaveNothingToShow() {
        var deck = Deck()
        for n in 0..<10 { deck.ended("e\(n)", in: one, at: Double(n * 10), answered: Double(n * 10 + 5)) }
        XCTAssertEqual(built(deck).endedHidden, 0, "exactly ten: no link")
        XCTAssertEqual(built(deck).collapsedEnded.count, 10)
        deck.ended("e10", in: one, at: 110, answered: 115)
        XCTAssertEqual(built(deck).endedHidden, 1, "one past the ten: Show 1 more")
        XCTAssertEqual(built(Deck()).endedHidden, 0)
    }

    /// A count only when it is the total: the loaded ended rows are a part while the history has more to load, so the group has no count and the link no number; once all is loaded both say it.
    func testTheEndedCountAndTheLinkCarryNumbersOnlyWhenTheHistoryHasNoMore() {
        var deck = Deck()
        for n in 0..<13 { deck.ended("e\(n)", in: one, at: Double(n * 10), answered: Double(n * 10 + 5)) }
        let board = built(deck)
        XCTAssertNil(board.endedCount(more: true), "the heading stands alone while the history has more")
        XCTAssertEqual(board.showMoreWords(more: true), "Show more")
        XCTAssertEqual(board.endedCount(more: false), 13, "all loaded: the total")
        XCTAssertEqual(board.showMoreWords(more: false), "Show 3 more")
    }

    func testThereIsNoLinkWhenNoEndedRowIsHiddenWhateverTheHistoryHolds() {
        var deck = Deck()
        for n in 0..<10 { deck.ended("e\(n)", in: one, at: Double(n * 10), answered: Double(n * 10 + 5)) }
        let board = built(deck)
        XCTAssertNil(board.showMoreWords(more: true))
        XCTAssertNil(board.showMoreWords(more: false))
        XCTAssertEqual(board.endedCount(more: false), 10)
        XCTAssertNil(built(Deck()).showMoreWords(more: false))
    }

    // MARK: the Recent group

    private static let hour: TimeInterval = 3600

    /// A deck of ended sessions in `one`, `s0`, `s1`..., each last answered `secondsAgo` before `now` (whole seconds, so that the times compare exactly).
    private func recentDeck(secondsAgo: [TimeInterval], now: Date) -> Deck {
        var deck = Deck()
        for (n, ago) in secondsAgo.enumerated() {
            let answered = now.timeIntervalSince1970 - Deck.t0 - ago
            deck.ended("s\(n)", in: one, at: answered - 30, answered: answered)
        }
        return deck
    }

    /// The moment that decides is the time column's: the bot's last reply, which `Time.ended` carries.
    func testTheEndedSessionsOfTheLastSixHoursAreRecentAndTheOlderOnesAreEnded() {
        let board = built(recentDeck(secondsAgo: [1800, 5 * Self.hour + 59 * 60, 6 * Self.hour + 60, 20 * Self.hour], now: later))
        XCTAssertEqual(board.recent.map(\.title), ["s0", "s1"], "5 h 59 min is within the six hours, the most recent first")
        XCTAssertEqual(board.ended.map(\.title), ["s2", "s3"], "6 h 01 min is older")
        XCTAssertEqual(board.recent.map(\.group), [.recent, .recent])
        XCTAssertEqual(board.ended.map(\.group), [.ended, .ended])
        XCTAssertEqual(board.recent.map(\.chip), [.ended, .ended], "a Recent row is an ended session: its chip says so")
        XCTAssertEqual(board.recent.map(\.time), [.ended(later.addingTimeInterval(-1800)), .ended(later.addingTimeInterval(-(5 * Self.hour + 59 * 60)))], "the time column shows the moment that decides")
    }

    func testASessionExactlySixHoursOldIsStillRecentAndOneSecondMoreIsEnded() {
        let board = built(recentDeck(secondsAgo: [6 * Self.hour, 6 * Self.hour + 1], now: later))
        XCTAssertEqual(board.recent.map(\.title), ["s0"])
        XCTAssertEqual(board.ended.map(\.title), ["s1"])
    }

    /// The grouping is a pure function of `now`: the same messages, built later, move a row from Recent to Ended with no new message, and the row is another item of the list.
    func testARowCrossesFromRecentToEndedAsTimePassesWithNoNewMessage() {
        var deck = Deck()
        deck.ended("crossing", in: one, at: 0, answered: 100)
        let answered = Deck.at(100)
        let board = { (after: TimeInterval) in SessionsBoard(model: deck.model, channels: [self.one, self.two], done: [self.one, self.two], floors: [:], now: answered.addingTimeInterval(after)) }
        let before = board(5 * Self.hour + 59 * 60), after = board(6 * Self.hour + 60)
        XCTAssertEqual(before.recent.map(\.title), ["crossing"])
        XCTAssertTrue(before.ended.isEmpty)
        XCTAssertTrue(after.recent.isEmpty)
        XCTAssertEqual(after.ended.map(\.title), ["crossing"])
        XCTAssertNotEqual(before.recent[0].id, after.ended[0].id, "another item of the list, as a row that changes group always is")
        XCTAssertEqual(before.recent[0].time, after.ended[0].time, "the time column shows the same moment")
    }

    /// The board a window holds is regrouped at each tick of the clock, with no message and no page: the same rows, the older ones moved to Ended, and the completeness read at the later time.
    func testARegroupedBoardMovesTheRowsOlderThanSixHoursAndReadsCompletenessAgain() {
        var deck = Deck()
        let floor = deck.send(1, in: one, from: deck.alice, ["markdown": "floor"], at: 0)
        deck.ended("crossing", in: one, at: 10, answered: 100)
        deck.ended("fresh", in: one, at: 6 * Self.hour, answered: 6 * Self.hour + 30)
        let floors = [one: deck.position(of: floor, in: one)]
        let early = SessionsBoard(model: deck.model, channels: [one], done: [], floors: floors, now: Deck.at(5 * Self.hour + 100))
        XCTAssertEqual(early.recent.map(\.title), ["fresh", "crossing"], "the reply of `fresh` is after this clock: the bot's clock runs ahead")
        XCTAssertFalse(early.recentComplete, "the floor is at 0 s: five hours back")
        let crossed = early.regrouped(at: Deck.at(6 * Self.hour + 160))
        XCTAssertEqual(crossed.recent.map(\.title), ["fresh"])
        XCTAssertEqual(crossed.ended.map(\.title), ["crossing"])
        XCTAssertEqual(crossed.ended.map(\.group), [.ended])
        XCTAssertEqual(crossed.endedLoaded, early.endedLoaded, "no row was lost or made")
        XCTAssertTrue(crossed.recentComplete, "the floor is at 0 s: six hours and more back")
        XCTAssertEqual(crossed.recentCount, 1)
    }

    func testARegroupedBoardAtAnEarlierTimeKeepsItsOwnGroups() {
        var deck = Deck()
        deck.ended("crossing", in: one, at: 0, answered: 100)
        let board = SessionsBoard(model: deck.model, channels: [one, two], done: [one, two], floors: [:], now: Deck.at(100 + 7 * Self.hour))
        XCTAssertEqual(board.ended.map(\.title), ["crossing"])
        let stale = board.regrouped(at: Deck.at(100))
        XCTAssertEqual(stale.ended.map(\.title), ["crossing"], "a stale tick never moves a row back to Recent")
        XCTAssertTrue(stale.recent.isEmpty)
    }

    func testRegroupingAtTheBoardsOwnTimeChangesNothing() {
        var deck = Deck()
        deck.ended("a", in: one, at: 0, answered: 100)
        let board = built(deck)
        let same = board.regrouped(at: later)
        XCTAssertEqual(same.recent.map(\.id), board.recent.map(\.id))
        XCTAssertEqual(same.ended.map(\.id), board.ended.map(\.id))
        XCTAssertEqual(same.recentComplete, board.recentComplete)
    }

    func testASessionWhoseReplyIsAfterNowIsRecent() {
        let board = built(recentDeck(secondsAgo: [-3 * Self.hour], now: later))
        XCTAssertEqual(board.recent.map(\.title), ["s0"], "the bot's clock runs ahead")
    }

    func testRecentRowsAreMostRecentFirstAcrossChannelsAndATieKeepsTheListsOrder() {
        var deck = Deck()
        deck.ended("old-in-one", in: one, at: 0, answered: 400)
        deck.ended("tie-in-two", in: two, at: 1, answered: 500)
        deck.ended("tie-in-one", in: one, at: 2, answered: 500)
        deck.ended("new-in-two", in: two, at: 3, answered: 600)
        let board = SessionsBoard(model: deck.model, channels: [one, two], done: [one, two], floors: [:], now: Deck.at(1000))
        XCTAssertEqual(board.recent.map(\.title), ["new-in-two", "tie-in-one", "tie-in-two", "old-in-one"])
        XCTAssertTrue(board.ended.isEmpty)
    }

    /// Recent is never folded: twelve rows are all there, whatever the Ended group's fold of ten, and none of them counts for its link.
    func testRecentIsNeverFoldedAndEndedCountsOnlyTheRowsOlderThanSixHours() {
        let recent = (0..<12).map { 600 + TimeInterval($0) * 1200 }, older = (0..<11).map { 7 * Self.hour + TimeInterval($0) * Self.hour }
        let board = built(recentDeck(secondsAgo: recent + older, now: later))
        XCTAssertEqual(board.recent.count, 12)
        XCTAssertEqual(board.ended.count, 11)
        XCTAssertEqual(board.collapsedEnded.count, 10)
        XCTAssertEqual(board.endedHidden, 1, "the twelve Recent rows do not count in Ended's fold")
        XCTAssertEqual(board.endedCount(more: false), 11)
        XCTAssertEqual(board.showMoreWords(more: false), "Show 1 more")
        XCTAssertEqual(board.visible(showingAllEnded: false).count, 12 + 10, "the keyboard reaches every Recent row and the ten Ended rows")
        XCTAssertEqual(board.visible(showingAllEnded: true).count, 12 + 11)
    }

    func testTheRowsOnScreenAreWaitingRunningRecentThenEnded() {
        var deck = recentDeck(secondsAgo: [Self.hour, 9 * Self.hour], now: later)
        deck.waiting("w", bash("x"), in: one, at: 0, asked: 1)
        let run = deck.prompt("r", in: one, at: 2)
        deck.start(run, in: one, at: 3)
        XCTAssertEqual(built(deck).visible(showingAllEnded: true).map(\.title), ["w", "r", "s0", "s1"])
        XCTAssertEqual(built(deck).visible(showingAllEnded: false).map(\.title), ["w", "r", "s0", "s1"])
    }

    /// Recent's count is the total only when its set is complete: the heading is `Recent` alone otherwise.
    func testTheRecentCountIsTheTotalOnlyWhenItsSetIsComplete() {
        var deck = Deck()
        let floor = deck.send(1, in: one, from: deck.alice, ["markdown": "floor"], at: 100)
        deck.ended("fresh", in: one, at: 200, answered: 300)
        let floors = [one: deck.position(of: floor, in: one)]
        let partial = SessionsBoard(model: deck.model, channels: [one], done: [], floors: floors, now: Deck.at(100 + Self.hour))
        XCTAssertFalse(partial.recentComplete, "the floor's time is within the last six hours: sessions of the last six hours may be below it")
        XCTAssertNil(partial.recentCount)
        XCTAssertEqual(partial.recent.map(\.title), ["fresh"])
        let full = SessionsBoard(model: deck.model, channels: [one], done: [one], floors: [:], now: Deck.at(100 + Self.hour))
        XCTAssertTrue(full.recentComplete)
        XCTAssertEqual(full.recentCount, 1)
    }

    // MARK: Recent's completeness

    func testRecentIsCompleteWhenTheHistoryHoldsEveryChannelsFirstMessage() {
        XCTAssertTrue(SessionsBoard.recentIsComplete(horizon: nil, lacksFloor: false, unrootedAt: nil, now: now))
    }

    func testRecentIsNotCompleteWhileAChannelHasNoFloorTime() {
        XCTAssertFalse(SessionsBoard.recentIsComplete(horizon: nil, lacksFloor: true, unrootedAt: nil, now: now))
        XCTAssertFalse(SessionsBoard.recentIsComplete(horizon: now.addingTimeInterval(-7 * 3600), lacksFloor: true, unrootedAt: nil, now: now), "a channel that lacks its floor decides, whatever the others reach")
    }

    /// The horizon is the newest floor time of the channels not done: Recent is complete when it is at or before `now` minus six hours, and not a second later.
    func testRecentIsCompleteWhenTheHorizonIsSixHoursBackOrMore() {
        let six = now.addingTimeInterval(-SessionsBoard.recentSpan)
        XCTAssertEqual(SessionsBoard.recentSpan, 6 * 3600)
        XCTAssertTrue(SessionsBoard.recentIsComplete(horizon: six.addingTimeInterval(-1), lacksFloor: false, unrootedAt: nil, now: now))
        XCTAssertTrue(SessionsBoard.recentIsComplete(horizon: six, lacksFloor: false, unrootedAt: nil, now: now), "a row at the horizon exactly is held")
        XCTAssertFalse(SessionsBoard.recentIsComplete(horizon: six.addingTimeInterval(1), lacksFloor: false, unrootedAt: nil, now: now))
        XCTAssertFalse(SessionsBoard.recentIsComplete(horizon: now, lacksFloor: false, unrootedAt: nil, now: now))
        XCTAssertFalse(SessionsBoard.recentIsComplete(horizon: now.addingTimeInterval(3600), lacksFloor: false, unrootedAt: nil, now: now), "a floor time after now: the bot's clock runs ahead, nothing is known to be held")
    }

    /// A thread whose root is not held decides as the horizon does: its newest message must be older than the span, and one at the span exactly is recent. Both conditions are needed.
    func testRecentIsCompleteWhenTheNewestMessageWithoutItsRootIsOlderThanSixHours() {
        let six = now.addingTimeInterval(-SessionsBoard.recentSpan)
        let far = now.addingTimeInterval(-7 * 3600)
        XCTAssertTrue(SessionsBoard.recentIsComplete(horizon: nil, lacksFloor: false, unrootedAt: six.addingTimeInterval(-1), now: now))
        XCTAssertFalse(SessionsBoard.recentIsComplete(horizon: nil, lacksFloor: false, unrootedAt: six, now: now), "a reply exactly six hours back is recent")
        XCTAssertFalse(SessionsBoard.recentIsComplete(horizon: far, lacksFloor: false, unrootedAt: now, now: now), "a floor far back does not complete what a thread without its root holds back")
        XCTAssertFalse(SessionsBoard.recentIsComplete(horizon: far, lacksFloor: false, unrootedAt: now.addingTimeInterval(3600), now: now), "the bot's clock runs ahead")
        XCTAssertFalse(SessionsBoard.recentIsComplete(horizon: now, lacksFloor: false, unrootedAt: far, now: now), "and the horizon decides alone when no thread is without its root")
    }

    /// A session whose root is below the floor (not held) and that the bot answered within six hours has no row, since a row needs its root: Recent is not complete while a channel not done holds such a thread.
    private func continuedSession(in deck: inout Deck, channel: Data, root: MessageRef, at seconds: Double) {
        let again = deck.prompt("continue", in: channel, at: seconds, thread: root)
        deck.start(again, in: channel, at: seconds + 1)
        deck.answer(again, root: root, in: channel, at: seconds + 60)
    }

    /// The review's reproduction: a session opened 9 h ago (its root on a page not loaded) and continued 3 h ago, the loaded pages reaching back to 7 h ago. Its last reply is within six hours, so it is Recent's, and
    /// the board has no row for it: it must not call Recent complete and count it as none.
    func testRecentIsNotCompleteWhileAThreadWhoseRootIsNotHeldHasAMessageWithinSixHours() {
        let hour: Double = 3600
        var deck = Deck()
        let root = MessageRef(device: deck.alice, name: Data(repeating: 0xEE, count: 16)) // sent at 1 h, below the floor: not held
        let floor = deck.send(1, in: one, from: deck.alice, ["markdown": "floor"], at: 3 * hour) // 7 h before now
        continuedSession(in: &deck, channel: one, root: root, at: 7 * hour) // 3 h before now
        let board = SessionsBoard(model: deck.model, channels: [one], done: [], floors: [one: deck.position(of: floor, in: one)], now: Deck.at(10 * hour))
        XCTAssertFalse(board.recentComplete, "the floor is 7 h back, but a session answered 3 h ago is below it: its root is not held")
        XCTAssertNil(board.recentCount)
        XCTAssertEqual(board.recent.map(\.title), [], "no row without its root")
    }

    /// The same story with the root held: the session has its row, and the floor 7 h back completes Recent.
    func testRecentIsCompleteWhenTheRootOfTheContinuedThreadIsHeld() {
        let hour: Double = 3600
        var deck = Deck()
        let floor = deck.send(1, in: one, from: deck.alice, ["markdown": "floor"], at: 3 * hour)
        let root = deck.prompt("opened", in: one, at: 6 * hour)
        deck.start(root, in: one, at: 6 * hour + 1)
        deck.answer(root, root: root, in: one, at: 6 * hour + 60)
        continuedSession(in: &deck, channel: one, root: root, at: 7 * hour)
        let board = SessionsBoard(model: deck.model, channels: [one], done: [], floors: [one: deck.position(of: floor, in: one)], now: Deck.at(10 * hour))
        XCTAssertTrue(board.recentComplete)
        XCTAssertEqual(board.recent.map(\.title), ["opened"])
        XCTAssertEqual(board.recentCount, 1)
    }

    /// A channel that is done holds its first message: a root not held there is gone for good (deleted), and paging has nothing to bring.
    func testAThreadWithoutItsRootInAChannelThatIsDoneDoesNotHoldRecentBack() {
        let hour: Double = 3600
        var deck = Deck()
        let root = MessageRef(device: deck.alice, name: Data(repeating: 0xEE, count: 16))
        continuedSession(in: &deck, channel: one, root: root, at: 7 * hour)
        let board = SessionsBoard(model: deck.model, channels: [one], done: [one], floors: [:], now: Deck.at(10 * hour))
        XCTAssertTrue(board.recentComplete)
        XCTAssertEqual(board.recentCount, 0)
    }

    /// Any listed channel not done decides, the others' completeness notwithstanding.
    func testAThreadWithoutItsRootInOneChannelNotDoneHoldsRecentBackWhateverTheOthersReach() {
        let hour: Double = 3600
        var deck = Deck()
        let floorOne = deck.send(1, in: one, from: deck.alice, ["markdown": "floor"], at: 0)
        let floorTwo = deck.send(1, in: two, from: deck.alice, ["markdown": "floor"], at: 0)
        let root = MessageRef(device: deck.alice, name: Data(repeating: 0xEE, count: 16))
        continuedSession(in: &deck, channel: two, root: root, at: 7 * hour)
        let floors = [one: deck.position(of: floorOne, in: one), two: deck.position(of: floorTwo, in: two)]
        let now = Deck.at(10 * hour)
        XCTAssertFalse(SessionsBoard(model: deck.model, channels: [one, two], done: [], floors: floors, now: now).recentComplete)
        XCTAssertTrue(SessionsBoard(model: deck.model, channels: [one, two], done: [two], floors: floors, now: now).recentComplete, "the channel with the thread is done")
        XCTAssertFalse(SessionsBoard(model: deck.model, channels: [one, two], done: [one], floors: floors, now: now).recentComplete, "channel two is not done")
    }

    /// A message of such a thread older than six hours is no Recent session's: it holds nothing back, and time ends the hold with no page (the six hours' boundary is Recent's own: a reply exactly six hours back is recent).
    func testAThreadWithoutItsRootHoldsRecentBackOnlyWhileItsNewestMessageIsWithinSixHours() {
        let hour: Double = 3600
        var deck = Deck()
        let floor = deck.send(1, in: one, from: deck.alice, ["markdown": "floor"], at: 3 * hour)
        let root = MessageRef(device: deck.alice, name: Data(repeating: 0xEE, count: 16))
        continuedSession(in: &deck, channel: one, root: root, at: 7 * hour) // its newest message at 7 h + 60 s
        let floors = [one: deck.position(of: floor, in: one)]
        func complete(at seconds: Double) -> Bool { SessionsBoard(model: deck.model, channels: [one], done: [], floors: floors, now: Deck.at(seconds)).recentComplete }
        XCTAssertFalse(complete(at: 13 * hour + 60), "exactly six hours back: still recent")
        XCTAssertTrue(complete(at: 13 * hour + 61))
        let early = SessionsBoard(model: deck.model, channels: [one], done: [], floors: floors, now: Deck.at(10 * hour))
        XCTAssertFalse(early.recentComplete)
        XCTAssertFalse(early.regrouped(at: Deck.at(13 * hour + 60)).recentComplete)
        XCTAssertTrue(early.regrouped(at: Deck.at(13 * hour + 61)).recentComplete, "the clock's tick completes it with no page")
    }

    /// The board builds the rule from its floors: the channel whose floor is newest decides, a channel that is done does not, and time passing completes the set with no new page.
    func testTheBoardReadsRecentsCompletenessFromTheFloorsOfTheChannelsNotDone() {
        var deck = Deck()
        let a = deck.send(1, in: one, from: deck.alice, ["markdown": "a"], at: 0)
        let b = deck.send(1, in: two, from: deck.alice, ["markdown": "b"], at: 10_000)
        let floors = [one: deck.position(of: a, in: one), two: deck.position(of: b, in: two)]
        func board(_ at: TimeInterval, done: Set<Data> = []) -> SessionsBoard {
            SessionsBoard(model: deck.model, channels: [one, two], done: done, floors: floors, now: Deck.at(at))
        }
        XCTAssertFalse(board(10_000 + 5 * 3600).recentComplete, "channel two reaches back to 10 000 s only: five hours of it")
        XCTAssertTrue(board(10_000 + 6 * 3600).recentComplete, "six hours later its floor is six hours back")
        XCTAssertTrue(board(10_000 + 5 * 3600, done: [two]).recentComplete, "channel two holds its first message: only channel one's floor, far back, counts")
        XCTAssertTrue(board(10_000 + 5 * 3600, done: [one, two]).recentComplete)
        XCTAssertFalse(SessionsBoard(model: deck.model, channels: [one, two], done: [], floors: [one: floors[one]!], now: Deck.at(1_000_000)).recentComplete, "channel two has no floor yet")
    }

    func testARecentRowCarriesTheUnreadDotAsAnEndedRowDoes() {
        var deck = Deck()
        let answered = later.timeIntervalSince1970 - Deck.t0 - 3600
        let root = deck.ended("fresh", in: one, at: answered - 30, answered: answered)
        let marks = ReadMarks(store: nil) { Date(timeIntervalSince1970: 1) }
        let board = built(deck, readMarks: marks)
        XCTAssertEqual(board.recent.map(\.unread), [true])
        XCTAssertEqual(built(deck, readMarks: marks, drawn: ThreadPlace(channel: one, key: root.hex)).recent.map(\.unread), [false], "the thread the column draws shows no dot")
    }

    // MARK: the unread dot

    /// Marks and a floor long before the deck's times (1.7e9 seconds), in memory: every reply of the deck is after the floor.
    private func marks() -> ReadMarks { ReadMarks(store: nil) { Date(timeIntervalSince1970: 1) } }

    private func thread(_ ref: MessageRef, in channel: Data, of deck: Deck) -> MessageThread { deck.model.channels[channel]!.threads[ref.hex]! }

    func testOnlyAnEndedRowWithAReplyNotReadIsUnreadAndNeverTheThreadTheColumnDraws() {
        var deck = Deck()
        deck.waiting("alpha", bash("touch a.txt"), in: one, at: 0, asked: 10)
        let running = deck.prompt("gamma", in: one, at: 4)
        deck.start(running, in: one, at: 100)
        let epsilon = deck.ended("epsilon", in: one, at: 6, answered: 30)
        let zeta = deck.ended("zeta", in: two, at: 8, answered: 40)
        let marks = marks()
        let board = built(deck, readMarks: marks)
        XCTAssertEqual(board.ended.map(\.unread), [true, true], "both ended rows have a reply nobody read")
        XCTAssertEqual((board.waiting + board.running).map(\.unread), [false, false], "a waiting and a running row never carry the dot, whatever their replies")
        XCTAssertEqual(built(deck).ended.map(\.unread), [false, false], "a window with no marks (the samples) draws none")

        marks.markRead(thread: thread(zeta, in: two, of: deck), in: two)
        XCTAssertEqual(built(deck, readMarks: marks).ended.map(\.unread), [false, true], "a row read stays without it, the other keeps it")

        // The thread the column draws is never unread, marked or not: the reply that lands while it is drawn does not flash the dot before the mark it writes.
        let drawn = ThreadPlace(channel: one, key: epsilon.hex)
        XCTAssertEqual(built(deck, readMarks: marks, drawn: drawn).ended.map(\.unread), [false, false])
        XCTAssertTrue(marks.isUnread(thread: thread(epsilon, in: one, of: deck), in: one), "the board's rule marks nothing: the window does, from what the column draws")
    }

    func testTheTitleIsSemiboldWhileTheSessionWaitsOrRunsAndForAnEndedOneNotReadOnly() {
        var deck = Deck()
        deck.waiting("alpha", bash("touch a.txt"), in: one, at: 0, asked: 10)
        let running = deck.prompt("gamma", in: one, at: 4)
        deck.start(running, in: one, at: 100)
        let read = deck.ended("epsilon", in: one, at: 6, answered: 30)
        deck.ended("zeta", in: two, at: 8, answered: 40)
        let marks = marks()
        marks.markRead(thread: thread(read, in: one, of: deck), in: one)
        let board = built(deck, readMarks: marks)
        XCTAssertEqual((board.waiting + board.running).map(SessionRowView.titleWeight(of:)), [.semibold, .semibold])
        XCTAssertEqual(board.ended.map(\.title), ["zeta", "epsilon"])
        XCTAssertEqual(board.ended.map(SessionRowView.titleWeight(of:)), [.semibold, .regular], "600 for the ended row with a reply not read, 400 once it is")
    }

    // MARK: what the column draws

    func testTheColumnDrawsAThreadOnlyInItsOwnPanelAndUnderNoCard() {
        let place = ThreadPlace(channel: one, key: "t1")
        XCTAssertEqual(MainWindow.drawnThread(shown: .thread("t1"), place: place, cardShown: false), place)
        XCTAssertNil(MainWindow.drawnThread(shown: .thread("t1"), place: place, cardShown: true), "a viewer's card is over the column")
        XCTAssertNil(MainWindow.drawnThread(shown: .files, place: place, cardShown: false), "the Files panel draws the thread under it hidden: `openPlace` stays set")
        XCTAssertNil(MainWindow.drawnThread(shown: .github, place: place, cardShown: false))
        XCTAssertNil(MainWindow.drawnThread(shown: nil, place: place, cardShown: false), "a closed column")
        XCTAssertNil(MainWindow.drawnThread(shown: .thread("t1"), place: nil, cardShown: false), "the thread is not in its channel")
        XCTAssertNil(MainWindow.drawnThread(shown: .thread("t2"), place: place, cardShown: false), "the panel is for another thread than the place")
    }

    // MARK: the keyboard's selection

    func testTheSelectionMovesAcrossTheGroupsAndHoldsAtTheEnds() {
        var deck = Deck()
        deck.waiting("alpha", bash("touch a.txt"), in: one, at: 0, asked: 10)
        let gamma = deck.prompt("gamma", in: one, at: 4)
        deck.start(gamma, in: one, at: 100)
        for n in 0..<12 { deck.ended("e\(n)", in: one, at: Double(n * 10 + 200), answered: Double(n * 10 + 205)) }
        let board = built(deck)
        let folded = board.visible(showingAllEnded: false)
        XCTAssertEqual(folded.map(\.title), ["alpha", "gamma", "e11", "e10", "e9", "e8", "e7", "e6", "e5", "e4", "e3", "e2"], "the waiting, the running and the ten newest ended: the hidden rows are not there")
        XCTAssertEqual(board.visible(showingAllEnded: true).count, 14)
        let rows = folded.map(\.location)
        XCTAssertEqual(SessionsBoard.moved(from: rows[0], by: 1, in: rows), rows[1], "down from the waiting row reaches the running one")
        XCTAssertEqual(SessionsBoard.moved(from: rows[1], by: 1, in: rows), rows[2], "and the running one reaches the first ended")
        XCTAssertEqual(SessionsBoard.moved(from: rows[2], by: -1, in: rows), rows[1], "up goes back across the groups")
        XCTAssertEqual(SessionsBoard.moved(from: rows[0], by: -1, in: rows), rows[0], "up holds at the first row")
        XCTAssertEqual(SessionsBoard.moved(from: rows[11], by: 1, in: rows), rows[11], "down holds at the last visible row, not at a hidden one")
    }

    func testWithNoSelectionOrOneNotOnScreenTheFirstRowIsTheStart() {
        var deck = Deck()
        for n in 0..<12 { deck.ended("e\(n)", in: one, at: Double(n * 10), answered: Double(n * 10 + 5)) }
        let board = built(deck)
        let rows = board.visible(showingAllEnded: false).map(\.location)
        let hidden = board.ended[11].location
        for step in [1, -1] {
            XCTAssertEqual(SessionsBoard.moved(from: nil, by: step, in: rows), rows[0], "no selection: the first row, whichever arrow")
            XCTAssertEqual(SessionsBoard.moved(from: hidden, by: step, in: rows), rows[0], "a row folded away is no selection")
        }
        XCTAssertNil(SessionsBoard.moved(from: rows[0], by: 1, in: []), "no rows: no selection")
    }
}
