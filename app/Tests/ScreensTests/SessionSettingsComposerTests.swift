// The composers' session settings (session settings design 3.7): the words a thread's settings send and the words the setup window sends at the top
// of a channel. Over fixed states and a stand-in sender; no controller runs.
import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class SessionSettingsComposerTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }
    private let channel = id(0x3F), alice = id(1), mini = id(2), gone = id(4), pico = id(5)
    private var sent: [(Data, OutboxDraft)] = []
    private var outcome: SendOutcome = .queued(name: Data(repeating: 0xE1, count: 16))

    private func devices() -> DevicesModel {
        var s = DevicesState()
        func row(_ b: UInt8, _ kind: DeviceKind, _ active: Bool) -> DeviceRow {
            DeviceRow(id: Self.id(b), kind: kind, label: nil, shortForm: "", adder: .none, position: Int(b), active: active, isThisMac: kind == .app, seenAt: nil,
                      onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        s.rows = [row(1, .app, true), row(2, .bot, true), row(4, .bot, false), row(5, .bot, true)]
        return DevicesModel(state: s)
    }

    private func view(_ kind: Int, _ sender: Data, _ json: [String: Any], at: Int, to: Data? = nil, re: MessageRef? = nil) -> HostValue {
        .object([
            "do": .string("message"), "position": .number(Double(at)), "channel": .bytes(channel), "sender": .bytes(sender), "name": .bytes(Data(repeating: UInt8(at), count: 16)),
            "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_700_000_000_000 + Double(at) * 1000), "kind": .number(Double(kind)),
            "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array([]), "again": .bool(false),
            "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
            "thread": headerThread(json), "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)),
        ])
    }

    private let models: [HostValue] = [
        .object(["value": .string("default"), "name": .string("Default (recommended)"), "effort": .array([.string("low"), .string("high")])]),
        .object(["value": .string("haiku"), "name": .string("Haiku")]),
        .object(["value": .string("opus"), "name": .string("Opus 5.5"), "effort": .array([.string("low"), .string("high")])]),
    ]

    /// The channel with mini's profile (the model list), a session thread, and optionally the defaults the bot last said and the thread's settings.
    private func world(list: Bool = true, defaults: [String: String]? = nil, settings: [String: Any]? = nil) -> (ReadingModel, thread: String) {
        var m = ReadingModel()
        m.setOwnDevices([alice])
        m.take(profile: .object(["bot": .bytes(mini), "profile": .object(["name": .string("mini")] .merging(list ? ["models": .array(models)] : [:]) { $1 })]))
        m.take(profile: .object(["bot": .bytes(pico), "profile": .object(["name": .string("pico")] .merging(list ? ["models": .array(models)] : [:]) { $1 })]))
        m.take(view: view(2, alice, ["text": "one"], at: 1, to: mini))
        let root = MessageRef(device: alice, name: Data(repeating: 1, count: 16))
        m.take(view: view(3, mini, [:], at: 2, re: root))
        if let defaults { answer(&m, bot: mini, at: 3, defaults) }
        if let settings { m.take(view: view(1, mini, ["thread": root.hex, "say": "footer", "markdown": "5s", "settings": settings], at: 5)) }
        return (m, root.hex)
    }

    /// The word `/model opus` at the top of the channel to `bot` and its answer, which says the channel's new threads start with `defaults`.
    private func answer(_ m: inout ReadingModel, bot: Data, at: Int, _ defaults: [String: String]) {
        m.take(view: view(2, alice, ["text": "/model opus", "control": true], at: at, to: bot))
        m.take(view: view(1, bot, ["say": "notice", "markdown": "New threads here start with x.", "defaults": defaults], at: at + 1,
                          re: MessageRef(device: alice, name: Data(repeating: UInt8(at), count: 16))))
    }

    private func composer(thread: String? = nil, _ r: ReadingModel) -> ComposerModel {
        ComposerModel(channel: channel, thread: thread, conversation: ConversationModel(reading: r), devices: devices()) { [self] channel, draft in
            sent.append((channel, draft))
            return outcome
        }
    }

    private func fields(_ draft: OutboxDraft) -> [String: Any] { (try? JSONSerialization.jsonObject(with: Data(draft.content.utf8))) as? [String: Any] ?? [:] }

    private let running: [String: Any] = ["model": "opus", "effort": "high", "mode": "normal", "bypass": false]

    /// The bot named in the field, as the person picks it from the list after an `@`.
    private func named(_ c: ComposerModel) {
        c.edited("@")
        c.pick(mini)
    }

    // MARK: a thread's composer

    func testAThreadWhoseBotHasNotReportedItsSettingsOffersTheModeAloneAndSaysWhyTheRestIsOff() async {
        let (r, thread) = world()
        let c = composer(thread: thread, r)
        XCTAssertNil(c.settingsOff, "the mode words need no report: the removed thread menu sent them too")
        XCTAssertEqual(c.valuesOff, "Available once the bot has reported this thread's settings, with its first reply")
        XCTAssertNil(c.settingsShown)
        XCTAssertNil(c.choose(model: "opus"))
        XCTAssertNil(c.choose(effort: "low"))
        XCTAssertTrue(sent.isEmpty, "never a word the bot will refuse")
        await c.choose(mode: .plan)?.value
        await c.choose(mode: .bypass)?.value
        await c.choose(mode: .normal)?.value
        XCTAssertEqual(sent.map { fields($0.1)["text"] as? String }, ["/plan on", "/bypass on", "/bypass off"], "Normal ends plan and bypass alike, whatever runs")
        XCTAssertTrue(sent.allSatisfy { fields($0.1)["control"] as? Bool == true && fields($0.1)["thread"] == nil && rootHex($0.1) == thread })
    }

    func testAThreadWithReportedSettingsHasAllThreeRowsOn() {
        let (r, thread) = world(settings: running)
        let c = composer(thread: thread, r)
        XCTAssertNil(c.settingsOff)
        XCTAssertNil(c.valuesOff)
    }

    func testAThreadChangeSendsItsWordAsAControlPromptInTheThread() async throws {
        let (r, thread) = world(settings: ["model": "default", "effort": "default", "mode": "normal", "bypass": false])
        let c = composer(thread: thread, r)
        XCTAssertNil(c.settingsOff)
        XCTAssertEqual(c.settingsShown, SessionChoice(model: "default", effort: "default", mode: .normal))
        await c.choose(model: "opus")?.value
        await c.choose(effort: "low")?.value
        await c.choose(mode: .plan)?.value
        XCTAssertEqual(sent.map { fields($0.1)["text"] as? String }, ["/model opus", "/effort low", "/plan on"])
        for (_, draft) in sent {
            XCTAssertEqual(fields(draft)["control"] as? Bool, true)
            XCTAssertEqual(rootHex(draft), thread)
            XCTAssertNil(fields(draft)["thread"], "the thread is the header's")
            XCTAssertEqual(draft.to, mini)
            XCTAssertNil(fields(draft)["settings"])
        }
        XCTAssertEqual(c.settingsShown, SessionChoice(model: "default", effort: "default", mode: .normal), "the popover shows what the bot reported, not what was sent")
    }

    func testNormalLeavesThePlanOrBypassThatIsInForce() async {
        func pick(_ mode: String, bypass: Bool, to new: SessionMode) async {
            let (r, thread) = world(settings: ["model": "default", "effort": "default", "mode": mode, "bypass": bypass])
            let c = composer(thread: thread, r)
            await c.choose(mode: new)?.value
        }
        await pick("plan", bypass: true, to: .normal)
        await pick("plan", bypass: true, to: .plan)
        await pick("plan", bypass: true, to: .bypass)
        await pick("bypass", bypass: true, to: .normal)
        await pick("plan", bypass: false, to: .normal)
        XCTAssertEqual(sent.map { fields($0.1)["text"] as? String }, ["/bypass off", "/bypass on", "/bypass off", "/plan off"],
                       "plan over a stored bypass ends by /bypass off; the mode already in force sends nothing")
    }

    func testAThreadOfARemovedBotIsOffWithNoReason() {
        var m = ReadingModel()
        m.take(view: view(2, alice, ["text": "one"], at: 1, to: gone))
        let c = composer(thread: MessageRef(device: alice, name: Data(repeating: 1, count: 16)).hex, m)
        XCTAssertEqual(c.settingsOff, "")
    }

    // MARK: the setup window

    /// `world()` with the channel bound (a bind answer, which is what sets a bot up in it), and the setup window over composers that share its reading.
    private struct Panel {
        let conversation: ConversationModel
        let composers: Composers
        let channels: ChannelsModel
    }

    private func panel(list: Bool = true, bound: Bool = true, defaults: [String: String]? = nil) -> Panel {
        var (r, _) = world(list: list, defaults: defaults)
        if bound {
            r.take(view: view(2, alice, ["text": "/bind /srv/code/demo"], at: 10, to: mini))
            r.take(view: view(1, mini, ["say": "notice", "markdown": "Bound.", "bind": ["folder": "/srv/code/demo", "state": "usable"]], at: 11,
                              re: MessageRef(device: alice, name: Data(repeating: 10, count: 16))))
        }
        let conversation = ConversationModel(reading: r)
        conversation.setOwnBots([mini])
        let composers = Composers(conversation: conversation, devices: devices()) { [self] channel, draft in
            sent.append((channel, draft))
            return outcome
        }
        let channels = ChannelsModel(devices: devices())
        channels.composers = composers
        return Panel(conversation: conversation, composers: composers, channels: channels)
    }

    func testTheBotsStateSaysTheDefaultsTheChangeWindowShowsWithNoWordSent() throws {
        let p = panel()
        XCTAssertNil(try XCTUnwrap(p.conversation.reading.channels[channel]).defaults[mini])
        p.conversation.apply(.delivered([view(8, mini, ["folder": "/srv/code/demo", "state": "usable", "defaults": ["model": "opus", "effort": "high", "mode": "plan"], "working": []], at: 0xF0)]))
        let read = try XCTUnwrap(p.conversation.reading.channels[channel])
        XCTAssertEqual(read.defaults[mini], SessionChoice(model: "opus", effort: "high", mode: .plan))
        XCTAssertTrue(sent.isEmpty)
        let model = BotSetupModel(channel: channel, bot: mini, mode: .change, composer: p.composers.composer(channel: channel), channels: p.channels)
        XCTAssertNil(model.pickersOff, "the pickers are on: the bot has said what its new threads start with")
        XCTAssertEqual(model.shown, SessionChoice(model: "opus", effort: "high", mode: .plan))
    }

    func testTheBotsStateIsTheSetupAMentionNeedsWithNoBindAnswerRead() {
        let p = panel(bound: false)
        let composer = p.composers.composer(channel: channel)
        XCTAssertFalse(composer.isSetUp(mini))
        let defaults: [String: Any] = ["model": "opus", "effort": "high", "mode": "plan"]
        p.conversation.apply(.delivered([view(8, mini, ["folder": "/srv/code/demo", "state": "usable", "defaults": defaults, "working": []], at: 0xF0)]))
        XCTAssertTrue(composer.isSetUp(mini), "a mention sends, and opens no window, on a state read before any answer")
        p.conversation.apply(.delivered([view(8, mini, ["folder": "/srv/code/demo", "state": "untrusted", "defaults": defaults, "working": []], at: 0xF1)]))
        XCTAssertFalse(composer.isSetUp(mini), "the bot's later state says the folder is not usable")
    }

}
