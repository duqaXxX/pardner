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
            "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)),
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
        XCTAssertTrue(sent.allSatisfy { fields($0.1)["control"] as? Bool == true && fields($0.1)["thread"] as? String == thread })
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
            XCTAssertEqual(fields(draft)["thread"] as? String, thread)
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

    func testADefaultWordIsAControlPromptAtTheTopOfTheChannelToThatBotAlone() async throws {
        let (r, thread) = world()
        let c = composer(r)
        await c.setDefault("/model opus", to: mini)?.value
        let draft = try XCTUnwrap(sent.first).1
        XCTAssertEqual(draft.to, mini)
        XCTAssertEqual(draft.content, #"{"control":true,"text":"/model opus"}"#)
        XCTAssertNil(c.setDefault("/model opus", to: gone), "a bot that is not one of the person's active devices")
        XCTAssertNil(composer(thread: thread, r).setDefault("/model opus", to: mini), "a thread's composer sends none at the top")
        XCTAssertEqual(sent.count, 1)
    }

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
        let composers = Composers(conversation: conversation, devices: devices()) { [self] channel, draft in
            sent.append((channel, draft))
            return outcome
        }
        let channels = ChannelsModel(devices: devices())
        channels.composers = composers
        return Panel(conversation: conversation, composers: composers, channels: channels)
    }

    /// The bot's answer to the word the window sent as `name` (what `outcome` queued it as): the prompt read back, then the notice under it.
    private func answered(_ p: Panel, word: String, defaults: [String: String]?, from bot: Data? = nil) {
        let name = MessageRef(device: alice, name: Data(repeating: 0xE1, count: 16))
        p.conversation.apply(.delivered([view(2, alice, ["text": word, "control": true], at: 0xE1, to: mini)]))
        var json: [String: Any] = ["say": "notice", "markdown": "New threads here start with x."]
        if let defaults { json["defaults"] = defaults }
        p.conversation.apply(.delivered([view(1, bot ?? mini, json, at: 0xE2, re: name)]))
    }

    private var off: String { "Waiting for the bot's answer" }

    func testChannelSettingsSendsItsWordsThroughTheChannelsComposerOneAfterTheOtherAndDrawsNoRowWhileTheyAreOnTheirWay() async throws {
        let p = panel(defaults: ["model": "default", "effort": "default", "mode": "plan"])
        let first = try XCTUnwrap(p.composers.composer(channel: channel).setDefault(SessionWord.model("opus"), to: mini))
        await first.value
        answered(p, word: "/model opus", defaults: ["model": "opus", "effort": "default", "mode": "plan"])
        let second = try XCTUnwrap(p.composers.composer(channel: channel).setDefault(SessionWord.mode(to: .normal, from: .plan, bypassStored: false) ?? "", to: mini))
        await second.value
        XCTAssertEqual(sent.map { fields($0.1)["text"] as? String }, ["/model opus", "/plan off"])
        XCTAssertEqual(sent.map { fields($0.1)["control"] as? Bool }, [true, true])
        XCTAssertEqual(sent.map(\.0), [channel, channel])
        XCTAssertEqual(p.composers.composer(channel: channel).rows(), [], "a control that is on its way is no row; one that failed would show its failure")
    }

    // MARK: the setup window, P-2 to P-4

    func testThePickersAreOffWithAReasonForABotThatIsNotActive() {
        let p = panel(defaults: ["model": "default", "effort": "default", "mode": "normal"])
        XCTAssertNil(p.composers.composer(channel: channel).defaultsOff(to: mini))
        XCTAssertEqual(p.composers.composer(channel: channel).defaultsOff(to: gone), "The bot is not active")
        XCTAssertNil(p.composers.composer(channel: channel).setDefault("/model opus", to: gone), "the same predicate sends nothing")
        XCTAssertTrue(sent.isEmpty)
    }

    func testASecondPickWaitsForTheAnswerToTheFirstWhetherItConfirmsOrRefuses() async throws {
        let p = panel(defaults: ["model": "default", "effort": "default", "mode": "normal"])
        let first = try XCTUnwrap(p.composers.composer(channel: channel).setDefault("/model opus", to: mini))
        XCTAssertEqual(p.composers.composer(channel: channel).defaultsOff(to: mini), off, "while the call is out")
        XCTAssertNil(p.composers.composer(channel: channel).setDefault("/effort high", to: mini))
        await first.value
        XCTAssertEqual(p.composers.composer(channel: channel).defaultsOff(to: mini), off, "while the relay holds it")
        XCTAssertNil(p.composers.composer(channel: channel).setDefault("/effort high", to: mini))
        answered(p, word: "/model opus", defaults: nil)
        XCTAssertNil(p.composers.composer(channel: channel).defaultsOff(to: mini), "a refusal ends the wait too")
        await p.composers.composer(channel: channel).setDefault("/effort high", to: mini)?.value
        XCTAssertEqual(sent.map { fields($0.1)["text"] as? String }, ["/model opus", "/effort high"])
    }

    func testAnAnswerOfAnotherBotDoesNotEndTheWaitAndAFailedSendDoes() async throws {
        let p = panel(defaults: ["model": "default", "effort": "default", "mode": "normal"])
        await p.composers.composer(channel: channel).setDefault("/model opus", to: mini)?.value
        answered(p, word: "/model opus", defaults: ["model": "opus", "effort": "default", "mode": "normal"], from: pico)
        XCTAssertEqual(p.composers.composer(channel: channel).defaultsOff(to: mini), off)
        XCTAssertNil(p.composers.composer(channel: channel).defaultsOff(to: pico), "the wait is the bot's own")
        outcome = .ended
        let other = panel(defaults: ["model": "default", "effort": "default", "mode": "normal"])
        await other.composers.composer(channel: channel).setDefault("/model opus", to: mini)?.value
        XCTAssertNil(other.composers.composer(channel: channel).defaultsOff(to: mini), "a word that was never sent waits for nothing")
    }

    func testAPanelWithNoDefaultsAsksTheBotWithAHiddenBareModelOnce() async throws {
        let p = panel()
        let task = try XCTUnwrap(p.channels.askDefaults(in: channel, bot: mini))
        XCTAssertNil(p.channels.askDefaults(in: channel, bot: mini), "not again while it is unanswered")
        await task.value
        let draft = try XCTUnwrap(sent.first).1
        XCTAssertEqual([draft.kind, draft.to == mini ? 1 : 0], [2, 1])
        XCTAssertEqual(draft.content, #"{"control":true,"text":"/model"}"#)
        XCTAssertEqual(p.composers.composer(channel: channel).rows(), [], "drawn nowhere")
        XCTAssertNil(p.channels.askDefaults(in: channel, bot: mini))
        let timeline = try XCTUnwrap(p.conversation.reading.channels[channel]).timeline
        answered(p, word: "/model", defaults: ["model": "opus", "effort": "high", "mode": "plan"])
        let read = try XCTUnwrap(p.conversation.reading.channels[channel])
        XCTAssertEqual(read.defaults[mini], SessionChoice(model: "opus", effort: "high", mode: .plan), "the pickers show what it answered")
        XCTAssertEqual(read.timeline, timeline, "neither the question nor the answer is drawn")
        XCTAssertNil(p.channels.askDefaults(in: channel, bot: mini), "known now")
        XCTAssertEqual(sent.count, 1)
    }

    func testThePanelAsksNothingWhenTheBotHasAnswerAlreadyTheChannelIsNotBoundOrTheBotListsNoModels() {
        XCTAssertNil(panel(defaults: ["model": "opus", "effort": "high", "mode": "plan"]).channels.askDefaults(in: channel, bot: mini), "known")
        XCTAssertNil(panel(bound: false).channels.askDefaults(in: channel, bot: mini), "no bind answer: the channel is not known to be bound")
        XCTAssertNil(panel(list: false).channels.askDefaults(in: channel, bot: mini), "a bot with no model list may be older than the answer: its `/model` would open a thread")
        XCTAssertNil(panel().channels.askDefaults(in: channel, bot: gone), "an inactive bot")
        XCTAssertTrue(sent.isEmpty)
    }

    func testThePanelAsksOnlyTheBotTheChannelIsBoundTo() {
        let p = panel()
        XCTAssertNil(p.channels.askDefaults(in: channel, bot: pico), "an active bot with models, but the bind answer is mini's")
        XCTAssertTrue(sent.isEmpty)
        XCTAssertNotNil(p.channels.askDefaults(in: channel, bot: mini))
    }

    /// The profile frame of `bot` with its model list.
    private func profile(_ bot: Data, _ name: String) -> ReadingEvent {
        .profile(.object(["bot": .bytes(bot), "profile": .object(["name": .string(name), "models": .array(models)])]))
    }

    func testChannelSettingsAsksEachListedBotOnceAndAgainWhenAskingBecomesPossible() async throws {
        var (r, _) = world(list: false)
        for (bot, at) in [(mini, 10), (pico, 12)] {
            r.take(view: view(2, alice, ["text": "/bind /srv/code/demo"], at: at, to: bot))
            r.take(view: view(1, bot, ["say": "notice", "markdown": "Bound.", "bind": ["folder": "/srv/code/demo", "state": "usable"]], at: at + 1,
                              re: MessageRef(device: alice, name: Data(repeating: UInt8(at), count: 16))))
        }
        let conversation = ConversationModel(reading: r)
        let devices = DevicesModel()
        let composers = Composers(conversation: conversation, devices: devices) { [self] channel, draft in
            sent.append((channel, draft))
            return outcome
        }
        let channels = ChannelsModel(devices: devices)
        channels.composers = composers
        XCTAssertEqual(channels.askableDefaults(in: channel), [], "the devices are not read")
        XCTAssertTrue(channels.askMissingDefaults(in: channel).isEmpty)
        devices.apply(self.devices().state)
        XCTAssertEqual(channels.askableDefaults(in: channel), [], "ready, but no profile lists models")
        conversation.apply(profile(mini, "mini"))
        XCTAssertEqual(channels.askableDefaults(in: channel), [mini], "what the panel's onChange follows: now it can ask mini")
        for task in channels.askMissingDefaults(in: channel) { await task.value }
        XCTAssertEqual(sent.map { fields($0.1)["text"] as? String }, ["/model"])
        XCTAssertEqual(sent.map(\.1.to), [mini])
        XCTAssertTrue(channels.askMissingDefaults(in: channel).isEmpty, "one ask per bot: an offline bot gets no pile of them")
        XCTAssertEqual(channels.askableDefaults(in: channel), [mini], "still unknown, so the list does not change and the panel asks no more")
        conversation.apply(profile(pico, "pico"))
        XCTAssertEqual(channels.askableDefaults(in: channel), [mini, pico])
        for task in channels.askMissingDefaults(in: channel) { await task.value }
        XCTAssertEqual(sent.map(\.1.to), [mini, pico], "only the bot that was not asked yet")
    }

    func testChannelSettingsAsksNoBotThatKnowsItsDefaultsOrHasNoBindAnswer() {
        // The panels are held: the model keeps its composers weakly, and a panel dropped after `.channels` would make each answer empty.
        let known = panel(defaults: ["model": "opus", "effort": "high", "mode": "plan"]), unbound = panel(bound: false), plain = panel()
        XCTAssertEqual(known.channels.askableDefaults(in: channel), [])
        XCTAssertEqual(unbound.channels.askableDefaults(in: channel), [])
        XCTAssertEqual(plain.channels.askableDefaults(in: channel), [mini])
        XCTAssertEqual(ChannelsModel(devices: devices()).askableDefaults(in: channel), [], "no composers yet")
    }

    // MARK: the setup window, the wait (W-1, M-1, M-2)

    func testTheWaitOutlivesTheReadBackOfTheWordAndEndsWithTheBotsAnswer() async throws {
        let p = panel(defaults: ["model": "default", "effort": "default", "mode": "plan"])
        await p.composers.composer(channel: channel).setDefault("/plan off", to: mini)?.value
        // The relay gives the prompt back; the outbox lets it go (as ChannelsModel.apply hands every state to the composers).
        p.conversation.apply(.delivered([view(2, alice, ["text": "/plan off", "control": true], at: 0xE1, to: mini)]))
        p.composers.composer(channel: channel).take(items: [])
        XCTAssertEqual(p.composers.composer(channel: channel).defaultsOff(to: mini), off, "the bot has not answered yet")
        XCTAssertNil(p.composers.composer(channel: channel).setDefault("/effort high", to: mini), "a second pick would be judged against the stale defaults")
        p.composers.composer(channel: channel).take(items: [])
        XCTAssertEqual(p.composers.composer(channel: channel).defaultsOff(to: mini), off, "a later listing of the outbox changes nothing")
        p.conversation.apply(.delivered([view(1, mini, ["say": "notice", "markdown": "New threads here start with x.",
                                                       "defaults": ["model": "default", "effort": "default", "mode": "normal"]], at: 0xE2,
                                             re: MessageRef(device: alice, name: Data(repeating: 0xE1, count: 16)))]))
        XCTAssertNil(p.composers.composer(channel: channel).defaultsOff(to: mini), "the answer ends it")
    }

    func testAWordOfAnotherDeviceOfTheOwnerAlsoHoldsTheWaitUntilAnswered() {
        let p = panel(defaults: ["model": "default", "effort": "default", "mode": "normal"])
        p.conversation.apply(.delivered([view(2, alice, ["text": "/effort high", "control": true], at: 0xE1, to: mini)]))
        XCTAssertEqual(p.composers.composer(channel: channel).defaultsOff(to: mini), off, "read from the reading alone, with no entry of this composer")
        XCTAssertNil(p.composers.composer(channel: channel).defaultsOff(to: pico), "the wait is the bot's own")
    }

    func testAReopenedPanelEndsAWaitOlderThanThePanelWhetherReadBackOrNot() async throws {
        let p = panel(defaults: ["model": "default", "effort": "default", "mode": "normal"])
        await p.composers.composer(channel: channel).setDefault("/model opus", to: mini)?.value
        XCTAssertEqual(p.composers.composer(channel: channel).defaultsOff(to: mini), off, "held by the relay, never answered")
        XCTAssertNil(p.channels.openDefaults(in: channel, bot: mini), "the defaults are known: nothing to ask")
        XCTAssertNil(p.composers.composer(channel: channel).defaultsOff(to: mini), "a word of an offline bot does not keep the pickers off")
        // The same for a word the relay gave back and the bot never answered.
        p.conversation.apply(.delivered([view(2, alice, ["text": "/model opus", "control": true], at: 0xE1, to: mini)]))
        p.composers.composer(channel: channel).take(items: [])
        XCTAssertNil(p.composers.composer(channel: channel).defaultsOff(to: mini))
        // A word sent after the reopening waits as any other, and its answer ends it.
        outcome = .queued(name: Data(repeating: 0xE5, count: 16))
        await p.composers.composer(channel: channel).setDefault("/effort high", to: mini)?.value
        XCTAssertEqual(p.composers.composer(channel: channel).defaultsOff(to: mini), off)
        p.conversation.apply(.delivered([view(2, alice, ["text": "/effort high", "control": true], at: 0xE5, to: mini)]))
        XCTAssertEqual(p.composers.composer(channel: channel).defaultsOff(to: mini), off, "read back, not answered")
        p.conversation.apply(.delivered([view(1, mini, ["say": "notice", "markdown": "x"], at: 0xE6,
                                             re: MessageRef(device: alice, name: Data(repeating: 0xE5, count: 16)))]))
        XCTAssertNil(p.composers.composer(channel: channel).defaultsOff(to: mini))
    }

    func testAReopenedPanelDoesNotEndTheWaitOfAWordWhoseCallIsStillOut() async throws {
        let p = panel(defaults: ["model": "default", "effort": "default", "mode": "normal"])
        let task = try XCTUnwrap(p.composers.composer(channel: channel).setDefault("/model opus", to: mini))
        XCTAssertNil(p.channels.openDefaults(in: channel, bot: mini))
        XCTAssertEqual(p.composers.composer(channel: channel).defaultsOff(to: mini), off, "the call ends by itself")
        await task.value
    }

    func testAReopenedPanelDoesNotEndAnUnansweredAskNorSendAnotherUntilTheBotAnswers() async throws {
        let p = panel()
        await p.channels.openDefaults(in: channel, bot: mini)?.value
        XCTAssertNil(p.channels.askDefaults(in: channel, bot: mini), "not again while it is unanswered")
        XCTAssertNil(p.channels.openDefaults(in: channel, bot: mini), "a reopen with the ask held by the relay sends none")
        p.conversation.apply(.delivered([view(2, alice, ["text": "/model", "control": true], at: 0xE1, to: mini)]))
        p.composers.composer(channel: channel).take(items: [])
        XCTAssertNil(p.channels.openDefaults(in: channel, bot: mini), "nor with the ask read back: the bot may be offline, and asks would pile up")
        XCTAssertEqual(p.composers.composer(channel: channel).defaultsOff(to: mini), off, "still waiting for its answer")
        XCTAssertEqual(sent.count, 1)
        answered(p, word: "/model", defaults: ["model": "opus", "effort": "high", "mode": "plan"])
        XCTAssertNil(p.composers.composer(channel: channel).defaultsOff(to: mini), "the answer ends the wait")
    }

    func testThePickersAreOffWithAReasonWhenTheBotsProfileListsNoModels() {
        let p = panel(list: false, defaults: ["model": "default", "effort": "default", "mode": "normal"])
        let reason = "The bot has not reported its models (an older bot never does)"
        XCTAssertEqual(p.composers.composer(channel: channel).defaultsOff(to: mini), reason)
        XCTAssertNil(p.composers.composer(channel: channel).setDefault("/model opus", to: mini), "an older bot would take it as a prompt and open a thread")
        XCTAssertEqual(p.composers.composer(channel: channel).defaultsOff(to: gone), "The bot is not active", "an inactive bot is told first")
        XCTAssertTrue(sent.isEmpty)
        let older = panel(defaults: ["model": "default", "effort": "default", "mode": "normal"])
        XCTAssertNil(older.composers.composer(channel: channel).defaultsOff(to: mini), "a bot that lists models is on")
    }
}
