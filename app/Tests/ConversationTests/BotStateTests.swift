// The bot's state (paged-history design 4.8): a channel's kind 8 read as the codec reads it, folded into the channel's setup and defaults with the later
// place winning against the bind and defaults answers, and the bots' usage (kind 18, told by the link's `usage` effect) behind the sidebar's boxes.
// Synthetic ids and paths; the vectors are the ones the protocol's tests read.
@testable import Conversation
import Foundation
import ProtocolHost
import XCTest

final class BotStateTests: XCTestCase {
    private static let fixture = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("test/protocol/vectors/bot-state.json")

    private let defaultsA = ["model": "a", "effort": "a", "mode": "normal"]
    private let defaultsB = ["model": "b", "effort": "b", "mode": "plan"]
    private let other = Data(repeating: 5, count: 32)

    /// A channel whose own bots, as the device log names them, are `bots` (the bot `mini` alone by default).
    private func world(bots: [Data]? = nil) -> World {
        var w = World()
        w.conversation.setOwnBots(Set(bots ?? [w.bot]))
        return w
    }

    private func state(folder: String = "/srv/code/demo", state: String = "usable", defaults: [String: Any]? = nil, working: [[String: Any]] = []) -> [String: Any] {
        ["folder": folder, "state": state, "defaults": defaults ?? defaultsA, "working": working]
    }

    private func defaultsAnswer(_ w: inout World, _ choice: [String: Any], word: String = "/model b") {
        w.conversation.setOwnDevices([w.alice])
        let prompt = w.deliver(kind: 2, from: w.alice, json: ["text": word, "control": true], to: w.bot)
        w.deliver(kind: 1, from: w.bot, json: ["say": "notice", "markdown": "Changed.", "defaults": choice], re: prompt)
    }

    private func bindAnswer(_ w: inout World, folder: String, state: String = "usable") {
        w.conversation.setOwnDevices([w.alice])
        let prompt = w.deliver(kind: 2, from: w.alice, json: ["text": "/bind \(folder)", "control": true], to: w.bot)
        w.deliver(kind: 1, from: w.bot, json: ["say": "notice", "markdown": "Bound.", "bind": ["folder": folder, "state": state, "applied": true]], re: prompt)
    }

    // MARK: the content

    /// Every `state-read` case of the protocol's vectors: the codec's verdict is this reader's, so the app never takes a state the model skips.
    func testEverySharedStateReadVectorReadsAsTheCodecDoes() throws {
        let file = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: Self.fixture)) as? [String: Any])
        let cases = try XCTUnwrap(file["cases"] as? [[String: Any]]).filter { $0["op"] as? String == "state-read" }
        XCTAssertGreaterThanOrEqual(cases.count, 60)
        XCTAssertTrue(cases.contains { ($0["text"] as? String)?.contains(#""unbound":true"#) == true }, "the vectors carry the flag")
        XCTAssertTrue(cases.contains { ($0["text"] as? String)?.contains(#""github":true"#) == true }, "the vectors carry the GitHub flag")
        for c in cases {
            let name = c["name"] as? String ?? "?"
            let view: HostValue = .object([
                "do": .string("message"), "position": .number(1), "channel": .bytes(Data(repeating: 1, count: 32)),
                "sender": .bytes(Data(repeating: 3, count: 32)), "name": .bytes(Data(repeating: 4, count: 16)), "time": .number(1_700_000_000_000),
                "kind": .number(8), "text": .string(c["text"] as? String ?? ""),
            ])
            let read = Message(view: view)?.channelState
            guard let output = c["output"] as? String else {
                XCTAssertNil(read, "\(name): the codec refuses it")
                continue
            }
            let expected = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(output.utf8)) as? [String: Any], name)
            let defaults = try XCTUnwrap(expected["defaults"] as? [String: Any], name)
            let state = try XCTUnwrap(read, "\(name): the codec reads it")
            XCTAssertEqual(state.bind.folder, expected["folder"] as? String, name)
            XCTAssertEqual(state.bind.state.rawValue, expected["state"] as? String, name)
            XCTAssertEqual(state.unbound, expected["unbound"] as? Bool ?? false, name)
            XCTAssertEqual(state.github, expected["github"] as? Bool ?? false, name)
            XCTAssertEqual(state.defaults, SessionChoice(model: defaults["model"] as! String, effort: defaults["effort"] as! String,
                                                         mode: SessionMode(rawValue: defaults["mode"] as! String)!), name)
        }
    }

    func testOnlyAKindEightHoldsAState() {
        var w = world()
        let content: [String: Any] = state().merging(["markdown": "x"]) { $1 }
        for kind in [1, 13] { XCTAssertNil(Message(view: w.view(kind: kind, from: w.bot, json: content, at: 1))?.channelState, "kind \(kind)") }
        XCTAssertNotNil(Message(view: w.view(kind: 8, from: w.bot, json: state(), at: 1))?.channelState)
        w.deliver(kind: 8, from: w.bot, json: nil)
        XCTAssertNil(w.c.bound[w.bot], "a body that did not open says nothing")
    }

    /// The codec's `JSON.parse` refuses a byte order mark; the system's reader skips it, so the Swift reader refuses it first. A repeated key or a trailing comma
    /// is not claimed: those are outside the vectors, read by the system's reader.
    func testALeadingByteOrderMarkIsRefusedAsTheCodecRefusesIt() {
        let w = World()
        let text = #"{"folder":"/w","state":"usable","defaults":{"model":"m","effort":"e","mode":"normal"},"working":[]}"#
        func read(_ text: String) -> ChannelState? {
            var view = w.view(kind: 8, from: w.bot, json: nil, at: 1)
            if case .object(var fields) = view { fields["text"] = .string(text); view = .object(fields) }
            return Message(view: view)?.channelState
        }
        XCTAssertNotNil(read(text))
        XCTAssertNil(read("\u{FEFF}" + text), "a byte order mark")
        XCTAssertNotNil(read(" " + text), "leading white space is JSON's")
    }

    func testTheDefaultsRefuseWhatANameHidesAndTheFolderDoesNot() {
        let w = World()
        func read(_ content: [String: Any]) -> ChannelState? { Message(view: w.view(kind: 8, from: w.bot, json: content, at: 1))?.channelState }
        XCTAssertNil(read(state(defaults: ["model": "a\u{200B}b", "effort": "a", "mode": "normal"])), "a zero width space in a model")
        XCTAssertNil(read(state(defaults: ["model": "a", "effort": "a\u{FE0F}", "mode": "normal"])), "a variation selector in an effort")
        XCTAssertNotNil(read(state(folder: "/work/\u{2B50}\u{FE0F} side")), "the folder list offers a variation selector: the folder rule is looser")
        XCTAssertNotNil(read(state(working: (0..<64).map { ["sender": String(repeating: "a", count: 64), "name": String(repeating: "\($0 % 10)", count: 32)] })), "64 roots")
        XCTAssertNil(read(state(working: (0..<65).map { _ in ["sender": String(repeating: "a", count: 64), "name": String(repeating: "b", count: 32)] })), "65 roots")
    }

    // MARK: the fold

    /// A kind 8 draws nothing, whether its body opened and the codec reads it or not: the bot's own, another's, one with no key held yet, one that is no object.
    func testEveryKindEightDrawsNothingWhateverItsBodyIs() {
        var w = world()
        w.deliver(kind: 8, from: w.bot, json: nil)
        w.deliver(kind: 8, from: w.bot, json: ["folder": "/srv/code/demo"])
        w.deliver(kind: 8, from: w.bot, json: state(working: [["sender": "ab", "name": "cd"]]))
        w.deliver(kind: 8, from: other, json: state())
        var view = w.view(kind: 8, from: w.bot, json: nil, at: 90)
        if case .object(var fields) = view { fields["text"] = .string("[1]"); view = .object(fields) }
        w.conversation.take(view: view)
        XCTAssertEqual(w.c.messages.count, 5, "each is read, so a rebuild holds it")
        XCTAssertEqual(w.c.timeline, [], "and none is a row of the channel")
        XCTAssertTrue(w.c.threads.isEmpty)
        XCTAssertNil(w.c.bound[w.bot], "none of the bot's four set a thing")
    }

    /// Cards come from the owner's own bots alone, as they came from the answers to the owner's own `/bind`.
    func testAStateOfAnotherPersonsBotSetsNoSetupAndNoDefaults() {
        var w = world()
        w.deliver(kind: 8, from: other, json: state(folder: "/srv/code/theirs", defaults: defaultsB))
        XCTAssertNil(w.c.bound[other])
        XCTAssertNil(w.c.defaults[other])
        XCTAssertTrue(w.c.bound.isEmpty)
        XCTAssertEqual(w.c.timeline, [])
    }

    func testTheOwnBotsTheDeviceLogNamesDecideWhoseStateIsReadEvenWhenTheLogIsReadAfterIt() {
        var w = World()
        w.deliver(kind: 8, from: w.bot, json: state(folder: "/srv/code/demo", defaults: defaultsB))
        XCTAssertNil(w.c.bound[w.bot], "the log is not read yet: nothing is taken")
        w.conversation.setOwnBots([w.bot])
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/demo", "the channel is read again once the log names the bot")
        XCTAssertEqual(w.c.defaults[w.bot]?.model, "b")
        XCTAssertEqual(w.c.timeline, [])
        w.conversation.setOwnBots([])
        XCTAssertNil(w.c.bound[w.bot], "and again when it no longer does")
        XCTAssertEqual(w.c.messages.count, 1)
    }

    func testAStateAloneSetsTheSetupAndTheDefaultsAndDrawsNothing() {
        var w = world()
        w.deliver(kind: 8, from: w.bot, json: state(defaults: defaultsB))
        XCTAssertEqual(w.c.bound[w.bot]?.bind, Bind(folder: "/srv/code/demo", state: .usable))
        XCTAssertEqual(w.c.defaults[w.bot], SessionChoice(model: "b", effort: "b", mode: .plan))
        XCTAssertEqual(w.c.timeline, [])
        XCTAssertTrue(w.c.threads.isEmpty)
        XCTAssertEqual(w.c.messages.count, 1, "read, so a rebuild holds it, and not drawn")
    }

    /// The flag is a JSON boolean and nothing else: `1` and `0` bridge to a Bool in Swift, and the codec refuses them (the vectors of `unbound as the number 1`).
    func testTheUnboundFlagReadsOnlyAsAJsonBoolean() {
        let w = World()
        func read(_ flag: Any) -> ChannelState? {
            Message(view: w.view(kind: 8, from: w.bot, json: state().merging(["unbound": flag]) { $1 }, at: 1))?.channelState
        }
        XCTAssertEqual(read(true)?.unbound, true)
        XCTAssertEqual(read(false)?.unbound, false)
        XCTAssertEqual(Message(view: w.view(kind: 8, from: w.bot, json: state(), at: 1))?.channelState?.unbound, false, "none is bound")
        for refused: Any in [1, 0, "true", NSNull(), [String: Any](), [true]] { XCTAssertNil(read(refused), "\(refused)") }
    }

    /// `github` is read as `unbound` is: a JSON boolean and nothing else (the vectors of `github as the number 1`).
    func testTheGithubFlagReadsOnlyAsAJsonBoolean() {
        let w = World()
        func read(_ flag: Any) -> ChannelState? {
            Message(view: w.view(kind: 8, from: w.bot, json: state().merging(["github": flag]) { $1 }, at: 1))?.channelState
        }
        XCTAssertEqual(read(true)?.github, true)
        XCTAssertEqual(read(false)?.github, false)
        XCTAssertEqual(Message(view: w.view(kind: 8, from: w.bot, json: state(), at: 1))?.channelState?.github, false, "none has no GitHub remote")
        for refused: Any in [1, 0, "true", NSNull(), [String: Any](), [true]] { XCTAssertNil(read(refused), "\(refused)") }
    }

    /// The field is the state's alone: a `/bind` answer carries none, and placed after the state it must not hide the tab (design D2).
    func testTheGithubFlagComesFromTheOwnBotsStateAloneAndABindAnswerNeverResetsIt() {
        var w = world()
        bindAnswer(&w, folder: "/srv/code/demo")
        XCTAssertNil(w.c.github[w.bot], "an answer says none")
        w.deliver(kind: 8, from: w.bot, json: state().merging(["github": true]) { $1 })
        XCTAssertEqual(w.c.github[w.bot], true)
        bindAnswer(&w, folder: "/srv/code/demo")
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/demo", "the answer is placed after the state")
        XCTAssertEqual(w.c.github[w.bot], true, "and leaves the flag as it was")
        w.deliver(kind: 8, from: w.bot, json: state())
        XCTAssertEqual(w.c.github[w.bot], false, "a state with no flag says there is none")
        w.deliver(kind: 8, from: w.bot, json: state().merging(["github": true]) { $1 })
        w.deliver(kind: 8, from: w.bot, json: state().merging(["github": true, "unbound": true]) { $1 })
        XCTAssertEqual(w.c.github[w.bot], true, "kept as the state says it")
    }

    func testAStateOfAnotherPersonsBotSetsNoFlag() {
        var w = world()
        w.deliver(kind: 8, from: other, json: state().merging(["github": true]) { $1 })
        XCTAssertNil(w.c.github[other])
        XCTAssertTrue(w.c.github.isEmpty)
    }

    func testAStateWithTheFlagKeepsTheLastFolderAndSaysItWasRemovedUntilALaterStateOrAnswerBindsAgain() {
        var w = world()
        w.deliver(kind: 8, from: w.bot, json: state(folder: "/srv/code/last").merging(["unbound": true]) { $1 })
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/last", "the last folder stays where tool paths are shown")
        XCTAssertEqual(w.c.bound[w.bot]?.unbound, true)
        XCTAssertEqual(w.c.defaults[w.bot]?.model, "a", "the defaults are the state's as ever")
        bindAnswer(&w, folder: "/srv/code/last")
        XCTAssertEqual(w.c.bound[w.bot]?.unbound, false, "a bind answer placed after it binds again")
        w.deliver(kind: 8, from: w.bot, json: state().merging(["unbound": true]) { $1 })
        XCTAssertEqual(w.c.bound[w.bot]?.unbound, true)
        w.deliver(kind: 8, from: w.bot, json: state())
        XCTAssertEqual(w.c.bound[w.bot]?.unbound, false, "a state with no flag binds again")
    }

    func testAStateThatIsNotUsableIsTheSetupToo() {
        var w = world()
        w.deliver(kind: 8, from: w.bot, json: state(state: "untrusted"))
        XCTAssertEqual(w.c.bound[w.bot]?.bind.state, .untrusted)
    }

    func testTheLaterPlaceWinsBetweenAStateAndAnAnswerEachWordOnItsOwn() {
        var w = world()
        bindAnswer(&w, folder: "/srv/code/answered")
        XCTAssertNil(w.c.defaults[w.bot], "an answer alone says one word")
        w.deliver(kind: 8, from: w.bot, json: state(folder: "/srv/code/stated", defaults: defaultsA))
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/stated", "the state is placed after the bind answer")
        XCTAssertEqual(w.c.defaults[w.bot]?.model, "a")
        bindAnswer(&w, folder: "/srv/code/bound-again")
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/bound-again", "the bind answer is placed after the state")
        XCTAssertEqual(w.c.defaults[w.bot]?.model, "a", "its word alone moves: the defaults stay the state's")
        defaultsAnswer(&w, defaultsB)
        XCTAssertEqual(w.c.defaults[w.bot]?.model, "b")
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/bound-again")
        w.deliver(kind: 8, from: w.bot, json: state(folder: "/srv/code/newer", defaults: defaultsA))
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/newer", "a state after both answers wins for both words")
        XCTAssertEqual(w.c.defaults[w.bot]?.model, "a")
    }

    func testAnAnswerPlacedBeforeAStateNeverShowsAfterItEvenWhenItIsReadLater() {
        var w = world()
        w.deliver(kind: 8, from: w.bot, json: state(folder: "/srv/code/stated"), at: 20)
        w.conversation.setOwnDevices([w.alice])
        let prompt = w.deliver(kind: 2, from: w.alice, json: ["text": "/bind /srv/code/old", "control": true], to: w.bot, at: 14)
        w.deliver(kind: 1, from: w.bot, json: ["say": "notice", "markdown": "Bound.", "bind": ["folder": "/srv/code/old", "state": "usable", "applied": true]], re: prompt, at: 15)
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/stated", "a pass that reads the answer after the state puts it back in its place")
        w.deliver(kind: 8, from: w.bot, json: state(folder: "/srv/code/between"), at: 16)
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/stated", "and a state read late takes its own place, before the newest")
    }

    func testAStateThatDoesNotReadChangesNothingAndTheNewestThatReadsStands() {
        var w = world()
        w.deliver(kind: 8, from: w.bot, json: state(folder: "/srv/code/first"))
        w.deliver(kind: 8, from: w.bot, json: state(folder: "/srv/code/second", working: [["sender": "ab", "name": "cd"]]))
        w.deliver(kind: 8, from: w.bot, json: ["folder": "/srv/code/third"])
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/first")
    }

    func testEachBotKeepsItsOwnStateInTheChannel() {
        var w = world(bots: [Data(repeating: 3, count: 32), other])
        w.deliver(kind: 8, from: w.bot, json: state(folder: "/srv/code/mine", defaults: defaultsA))
        w.deliver(kind: 8, from: other, json: state(folder: "/srv/code/theirs", state: "missing", defaults: defaultsB))
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/mine")
        XCTAssertEqual(w.c.bound[other]?.bind, Bind(folder: "/srv/code/theirs", state: .missing))
        XCTAssertEqual(w.c.defaults[other]?.model, "b")
        XCTAssertEqual(Set(w.c.bound.keys), [w.bot, other])
    }

    func testAStateOfAnotherChannelMovesNothingHere() {
        var w = world()
        bindAnswer(&w, folder: "/srv/code/here")
        let elsewhere = Data(repeating: 7, count: 32)
        var view = w.view(kind: 8, from: w.bot, json: state(folder: "/srv/code/elsewhere"), at: 40)
        if case .object(var fields) = view { fields["channel"] = .bytes(elsewhere); view = .object(fields) }
        w.conversation.take(view: view)
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/here")
        XCTAssertEqual(w.conversation.channels[elsewhere]?.bound[w.bot]?.bind.folder, "/srv/code/elsewhere")
    }

    func testADeletionThatReadsTheChannelAgainKeepsTheState() {
        var w = world()
        let first = w.deliver(kind: 2, from: w.alice, json: ["text": "one"], to: w.bot)
        w.deliver(kind: 8, from: w.bot, json: state(folder: "/srv/code/stated", defaults: defaultsB))
        w.conversation.take(view: w.deletion([first]))
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/stated")
        XCTAssertEqual(w.c.defaults[w.bot]?.model, "b")
    }

    // MARK: the usage

    private func usageEffect(_ bot: Data, _ usage: HostValue) -> HostValue { .object(["do": .string("usage"), "bot": .bytes(bot), "usage": usage]) }

    private func limits(at: Double, session: Double? = nil, week: Double? = nil, cost: Double? = nil) -> HostValue {
        func window(_ percent: Double?) -> HostValue { percent.map { .object(["percent": .number($0), "resetsAt": .null]) } ?? .null }
        var fields: [String: HostValue] = ["at": .number(at), "session": window(session), "week": window(week)]
        if let cost { fields["cost"] = .number(cost) }
        return .object(fields)
    }

    func testTheUsageOfABotIsItsWindowsAndItsCostMakesItAnAPIBot() {
        var model = ReadingModel()
        let bot = Data(repeating: 3, count: 32)
        model.take(usage: usageEffect(bot, limits(at: 5_000, session: 40, week: 10)))
        XCTAssertEqual(model.windows[bot], SessionUsage(at: 5_000, session: UsageWindow(percent: 40, resetsAt: nil), week: UsageWindow(percent: 10, resetsAt: nil)))
        XCTAssertTrue(model.apiBots.isEmpty)
        model.take(usage: usageEffect(other, limits(at: 6_000, cost: 1.5)))
        XCTAssertNil(model.windows[other], "a cost alone is no window")
        XCTAssertEqual(model.apiBots, [other])
        XCTAssertEqual(Set(model.windows.keys), [bot])
    }

    func testTheNewestUsageTheLinkTellsReplacesTheOlderEvenWhenItHasNoWindow() {
        var model = ReadingModel()
        let bot = Data(repeating: 3, count: 32)
        model.take(usage: usageEffect(bot, limits(at: 5_000, session: 40)))
        model.take(usage: usageEffect(bot, limits(at: 6_000, session: 5)))
        XCTAssertEqual(model.windows[bot]?.session?.percent, 5)
        model.take(usage: usageEffect(bot, limits(at: 7_000, cost: 2)))
        XCTAssertNil(model.windows[bot], "the bot's newest report carries none: the box does not keep an older reading")
        XCTAssertEqual(model.apiBots, [bot])
    }

    func testAUsageOfNullOrOneThatDoesNotReadTakesTheBotsUsageAway() {
        var model = ReadingModel()
        let bot = Data(repeating: 3, count: 32)
        model.take(usage: usageEffect(bot, limits(at: 5_000, session: 40, cost: 1)))
        model.take(usage: usageEffect(bot, .null))
        XCTAssertTrue(model.windows.isEmpty)
        XCTAssertTrue(model.apiBots.isEmpty)
        model.take(usage: usageEffect(bot, limits(at: 5_000, session: 40)))
        model.take(usage: usageEffect(bot, .object(["at": .string("now")])))
        XCTAssertTrue(model.windows.isEmpty, "a value that is no usage")
        model.take(usage: usageEffect(bot, limits(at: 5_000, session: 40)))
        model.take(usage: .object(["do": .string("usage"), "usage": limits(at: 1, session: 1)]))
        XCTAssertEqual(model.windows[bot]?.at, 5_000, "an effect that names no bot is dropped")
    }

    func testAFootersUsageIsTheThreadsAndNoBoxAndDeletingTheThreadChangesNoBox() {
        var w = World()
        w.conversation.take(usage: usageEffect(w.bot, limits(at: 5_000, session: 40)))
        let prompt = w.deliver(kind: 2, from: w.alice, json: ["text": "go"], to: w.bot)
        w.deliver(kind: 3, from: w.bot, json: [:], re: prompt)
        let footer = w.deliver(kind: 1, from: w.bot, json: ["thread": prompt.hex, "say": "footer", "markdown": "1s",
                                                            "usage": ["at": 9_000, "session": ["percent": 99, "resetsAt": NSNull()], "week": NSNull(), "cost": 3] as [String: Any]])
        XCTAssertEqual(w.conversation.windows[w.bot]?.at, 5_000, "the box is the bot's own report")
        XCTAssertTrue(w.conversation.apiBots.isEmpty)
        XCTAssertEqual(w.c.threads[prompt.hex]?.costUsage?.cost, 3, "the thread's line keeps its footer")
        w.conversation.take(view: w.deletion([prompt, footer]))
        XCTAssertNil(w.c.threads[prompt.hex])
        XCTAssertEqual(w.conversation.windows[w.bot]?.at, 5_000, "deleting threads changes no box (#258)")
    }
}
