// The sessions board's model (sessions board design 3, 4.2 and 9): the three groups and their order, the chip, the detail and the time of each row,
// the horizon that cuts the ended group, the waiting total and the header's words, over synthetic channels. No window.
import Conversation
import Foundation
import ProtocolHost
@testable import Screens
import XCTest

/// Channels with alice (the owner) and her bot, built message by message as the link would deliver them; times are seconds after `t0`.
private struct Deck {
    static let t0: Double = 1_700_000_000
    let alice = Data(repeating: 2, count: 32)
    let bot = Data(repeating: 3, count: 32)
    var model = ReadingModel()
    private var next = 1

    static func at(_ seconds: Double) -> Date { Date(timeIntervalSince1970: t0 + seconds) }

    @discardableResult
    mutating func send(_ kind: Int, in channel: Data, from sender: Data, _ json: [String: Any]?, at seconds: Double, to: Data? = nil, re: MessageRef? = nil) -> MessageRef {
        let place = next
        next += 1
        let name = Data(repeating: UInt8(place % 256), count: 16)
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

    mutating func answer(_ prompt: MessageRef, root: MessageRef, in channel: Data, at seconds: Double) {
        send(5, in: channel, from: bot, ["thread": root.hex, "markdown": "Done."], at: seconds, re: prompt)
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

    private func built(_ deck: Deck, channels: [Data]? = nil, done: Set<Data>? = nil, floors: [Data: Int] = [:]) -> SessionsBoard {
        let listed = channels ?? [one, two]
        return SessionsBoard(model: deck.model, channels: listed, done: done ?? Set(listed), floors: floors, now: now)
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
        XCTAssertEqual(board.waiting.map(\.title), ["beta", "alpha"], "the newest last reply first")
        XCTAssertEqual(board.running.map(\.title), ["delta", "gamma"], "the longest turn first")
        XCTAssertEqual(board.ended.map(\.title), ["zeta", "epsilon"], "the newest last reply first")
        XCTAssertEqual(board.waiting.map(\.group), [.waiting, .waiting])
        XCTAssertEqual(board.running.map(\.time), [.turn(since: Deck.at(50)), .turn(since: Deck.at(100))], "a turn counts from the bot's start")
        XCTAssertEqual(board.waiting.map(\.time), [.lastReply(Deck.at(20)), .lastReply(Deck.at(10))])
        XCTAssertEqual(board.ended.map(\.time), [.lastReply(Deck.at(40)), .lastReply(Deck.at(30))])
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
        let board = built(deck)
        XCTAssertEqual(board.running.map(\.title), ["busy", "later"], "a turn first, a queued prompt after it")
        XCTAssertEqual(board.running.map(\.chip), [.running, .queued])
        XCTAssertEqual(board.running.last?.time, .sent(Deck.at(0)))
        XCTAssertEqual(board.running.last?.time.words(now: now, calendar: utc), "Sent 16 min ago")
        XCTAssertTrue(board.ended.isEmpty)
    }

    func testAQueuedPromptCountsFromWhenItWasSentNotFromTheOpeningPrompt() {
        var deck = Deck()
        let root = deck.ended("old", in: one, at: 0, answered: 10)
        deck.prompt("again", in: one, at: 900, thread: root)
        let row = built(deck).running.first
        XCTAssertEqual(row?.chip, .queued)
        XCTAssertEqual(row?.time, .sent(Deck.at(900)))
        XCTAssertEqual(row?.time.words(now: now, calendar: utc), "Sent 1 min ago")
    }

    func testAnOlderPromptStillRunningKeepsTheRowRunningWhateverIsQueued() {
        var deck = Deck()
        let root = deck.prompt("busy", in: one, at: 0)
        deck.start(root, in: one, at: 10)
        deck.prompt("more", in: one, at: 20, thread: root)
        let row = built(deck).running.first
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
        XCTAssertEqual(row?.time.words(now: now, calendar: utc), "Turn 11m 40s")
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
        XCTAssertEqual(SessionsBoard.Time.turn(since: Deck.at(1100)).words(now: now), "Turn 0s")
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
        XCTAssertEqual(row?.time, .lastReply(Deck.at(20)), "the session's newest reply, not the request's")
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
        XCTAssertEqual(SessionsBoard(model: deck.model, channels: [one, two], done: [one, two], floors: [:], now: now).ended.count, 3, "a channel done needs no floor")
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

    func testLastReplyAgoAtEveryBoundary() {
        let now = moment(22, 12)
        func words(_ date: Date) -> String { Naming.lastReplyAgo(date, now: now, calendar: utc) }
        XCTAssertEqual(words(now), "just now")
        XCTAssertEqual(words(now.addingTimeInterval(-59)), "just now", "under a minute")
        XCTAssertEqual(words(now.addingTimeInterval(-60)), "1 min ago", "a minute")
        XCTAssertEqual(words(now.addingTimeInterval(-119)), "1 min ago")
        XCTAssertEqual(words(now.addingTimeInterval(-3599)), "59 min ago", "under an hour")
        XCTAssertEqual(words(now.addingTimeInterval(-3600)), "11:00", "an hour: the clock, the same day")
        XCTAssertEqual(words(moment(22, 0)), "00:00", "the start of the day")
        XCTAssertEqual(words(moment(21, 23, 59, second: 59)), "yesterday", "the second before midnight")
        XCTAssertEqual(words(moment(21, 0)), "yesterday", "the start of the day before")
        XCTAssertEqual(words(moment(20, 23, 59)), Naming.dateTime(moment(20, 23, 59), locale: utc.locale!, timeZone: utc.timeZone), "two days back: the date and the time")
        XCTAssertEqual(words(moment(1, 8)), Naming.dateTime(moment(1, 8), locale: utc.locale!, timeZone: utc.timeZone))
    }

    /// The date and the time are the calendar's: 23:30 UTC of the 20th is 13:30 of the 21st at UTC+14, whatever zone this Mac is in.
    func testLastReplyAgoWritesTheOldDateInTheCalendarsZoneAndLocale() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 14 * 3600)!
        calendar.locale = Locale(identifier: "en_US")
        let words = Naming.lastReplyAgo(moment(20, 23, 30), now: moment(22, 12), calendar: calendar)
        XCTAssertTrue(words.contains("Nov 21"), words)
        XCTAssertTrue(words.contains("1:30"), words)
    }

    func testLastReplyAgoWhenTheBotsClockRunsAhead() {
        let now = moment(22, 12)
        XCTAssertEqual(Naming.lastReplyAgo(now.addingTimeInterval(30), now: now, calendar: utc), "just now")
        XCTAssertEqual(Naming.lastReplyAgo(now.addingTimeInterval(3 * 86_400), now: now, calendar: utc), "just now")
    }

    func testLastReplyAgoJustAfterMidnightReadsMinutesThenYesterday() {
        let now = moment(22, 0, 30)
        XCTAssertEqual(Naming.lastReplyAgo(moment(21, 23, 45), now: now, calendar: utc), "45 min ago", "under an hour wins over the day")
        XCTAssertEqual(Naming.lastReplyAgo(moment(21, 23, 0), now: now, calendar: utc), "yesterday")
    }

    func testTheWordsOfATime() {
        let now = moment(22, 12)
        XCTAssertEqual(SessionsBoard.Time.lastReply(now.addingTimeInterval(-120)).words(now: now, calendar: utc), "Last reply 2 min ago")
        XCTAssertEqual(SessionsBoard.Time.lastReply(moment(22, 9, 5)).words(now: now, calendar: utc), "Last reply 09:05")
        XCTAssertEqual(SessionsBoard.Time.lastReply(moment(21, 9, 5)).words(now: now, calendar: utc), "Last reply yesterday")
        XCTAssertEqual(SessionsBoard.Time.turn(since: now.addingTimeInterval(-372)).words(now: now), "Turn 6m 12s")
        XCTAssertEqual(SessionsBoard.Time.turn(since: now.addingTimeInterval(-38)).words(now: now), "Turn 38s")
        XCTAssertEqual(SessionsBoard.Time.sent(now.addingTimeInterval(-300)).words(now: now, calendar: utc), "Sent 5 min ago")
        XCTAssertNil(SessionsBoard.Time.turn(since: nil).words(now: now))
    }
}
