// What the bot setup window does (bot setup design 3.3 and 3.4): the first mention of a bot opens it with the message held, the folder field and its
// list under the root, the order of the flow (`/bind`, then each value that differs, then the message), what a refusal or a closed window does with
// the message, and Change… in Channel Settings. Over a stand-in sender and the answers the test reads back; no controller runs.
import AppKit
import Conversation
import CryptoKit
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class BotSetupModelTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }
    private let channel = id(0x3F), alice = id(1), mini = id(2), gone = id(4), pico = id(5)
    private var sent: [(Data, OutboxDraft)] = []
    private var refuse: SendOutcome?
    private var position = 100

    private let models: [HostValue] = [
        .object(["value": .string("default"), "name": .string("Default (recommended)"), "effort": .array([.string("low"), .string("high")])]),
        .object(["value": .string("haiku"), "name": .string("Haiku")]),
        .object(["value": .string("opus"), "name": .string("Opus 5.5"), "effort": .array([.string("low"), .string("high")])]),
    ]
    private let list = ["Apps", "apps/web", "work/api", "Work/App", "work/zeta"]

    private func devices(miniActive: Bool = true) -> DevicesModel {
        var s = DevicesState()
        func row(_ b: UInt8, _ kind: DeviceKind, _ active: Bool) -> DeviceRow {
            DeviceRow(id: Self.id(b), kind: kind, label: nil, shortForm: "", adder: .none, position: Int(b), active: active, isThisMac: kind == .app, seenAt: nil,
                      onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        s.rows = [row(1, .app, true), row(2, .bot, miniActive), row(4, .bot, false), row(5, .bot, true)]
        return DevicesModel(state: s)
    }

    private func view(_ kind: Int, _ sender: Data, _ json: [String: Any], at: Int, name: Data? = nil, to: Data? = nil, re: MessageRef? = nil) -> HostValue {
        .object([
            "do": .string("message"), "position": .number(Double(at)), "channel": .bytes(channel), "sender": .bytes(sender), "name": .bytes(name ?? Data(repeating: UInt8(at), count: 16)),
            "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_700_000_000_000 + Double(at) * 1000), "kind": .number(Double(kind)),
            "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array([]), "again": .bool(false),
            "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
            "thread": headerThread(json), "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)),
        ])
    }

    /// The world the window runs in: mini's profile (models, folders under `/srv/code`), a channel that may hold mini's bind answer and defaults.
    @MainActor private struct World {
        let conversation: ConversationModel
        let composers: Composers
        let channels: ChannelsModel
        var composer: ComposerModel { composers.composer(channel: Data(repeating: 0x3F, count: 32)) }
    }

    /// `removed` is the folder mini's state names after its answer, with the flag that says the bot removed it (`/unbind`).
    private func world(models withModels: Bool = true, root: String? = "/srv/code", folders: [String]? = nil, bound: (String, String, Bool?)? = nil,
                       defaults: [String: String]? = nil, removed: String? = nil) -> World {
        var m = ReadingModel()
        m.setOwnDevices([alice])
        m.setOwnBots([mini])
        var profile: [String: HostValue] = ["name": .string("mini")]
        if withModels { profile["models"] = .array(models) }
        if let root { profile["root"] = .string(root); profile["folders"] = .array((folders ?? list).map { .string($0) }) }
        m.take(profile: .object(["bot": .bytes(mini), "profile": .object(profile)]))
        m.take(profile: .object(["bot": .bytes(pico), "profile": .object(["name": .string("pico"), "root": .string("/srv/pico"), "folders": .array([])])]))
        func pair(_ word: String, _ answer: [String: Any], at: Int) {
            m.take(view: view(2, alice, ["text": word, "control": true], at: at, to: mini))
            m.take(view: view(1, mini, answer, at: at + 1, re: MessageRef(device: alice, name: Data(repeating: UInt8(at), count: 16))))
        }
        if let (folder, state, applied) = bound {
            var bind: [String: Any] = ["folder": folder, "state": state]
            if let applied { bind["applied"] = applied }
            pair("/bind \(folder)", ["say": "notice", "markdown": "Bound.", "bind": bind], at: 10)
        }
        if let defaults { pair("/model opus", ["say": "notice", "markdown": "New threads start with x.", "defaults": defaults], at: 20) }
        if let removed {
            m.take(view: view(8, mini, ["folder": removed, "state": "usable", "defaults": ["model": "opus", "effort": "high", "mode": "normal"], "working": [], "unbound": true], at: 30))
        }
        let conversation = ConversationModel(reading: m)
        let composers = Composers(conversation: conversation, devices: devices()) { [self] channel, draft in
            if let refuse { return refuse }
            sent.append((channel, draft))
            return .queued(name: Data(repeating: UInt8(0xE0 + sent.count), count: 16))
        }
        let channels = ChannelsModel(devices: devices())
        channels.composers = composers
        channels.present = {}
        return World(conversation: conversation, composers: composers, channels: channels)
    }

    private func fields(_ draft: OutboxDraft) -> [String: Any] { (try? JSONSerialization.jsonObject(with: Data(draft.content.utf8))) as? [String: Any] ?? [:] }
    private func text(_ index: Int) -> String? { fields(sent[index].1)["text"] as? String }

    /// The bot's answer to what was sent as the `index`th call: the prompt read back, the start the bot's reader writes for every prompt it acts on
    /// (`src/protocol/bot-reader.ts`, kind 3 with an empty body), then the notice under it.
    private func answer(_ w: World, _ index: Int, _ json: [String: Any], from bot: Data? = nil) {
        position += 3
        let name = Data(repeating: UInt8(0xE0 + index + 1), count: 16)
        let prompt = MessageRef(device: alice, name: name)
        w.conversation.apply(.delivered([view(2, alice, fields(sent[index].1), at: position, name: name, to: sent[index].1.to)]))
        w.conversation.apply(.delivered([view(3, bot ?? mini, [:], at: position + 1, re: prompt)]))
        w.conversation.apply(.delivered([view(1, bot ?? mini, json, at: position + 2, re: prompt)]))
    }

    private func bound(_ folder: String = "/srv/code/work/api", _ state: String = "usable", applied: Bool? = true, text: String = "Bound.") -> [String: Any] {
        var bind: [String: Any] = ["folder": folder, "state": state]
        if let applied { bind["applied"] = applied }
        return ["say": "notice", "markdown": text, "bind": bind]
    }

    private func took(_ model: String = "default", _ effort: String = "default", _ mode: String = "normal") -> [String: Any] {
        ["say": "notice", "markdown": "New threads start with that.", "defaults": ["model": model, "effort": effort, "mode": mode]]
    }

    /// Waits for the flow, which runs on its own task, to reach `reached`.
    private func until(_ what: String, line: UInt = #line, _ reached: () -> Bool) async {
        for _ in 0..<400 where !reached() { try? await Task.sleep(for: .milliseconds(5)) }
        XCTAssertTrue(reached(), what, line: line)
    }

    /// The bot named in the field with `message` typed after it, as the person does it.
    private func mention(_ c: ComposerModel, _ message: String = "fix it", bot: Data? = nil) {
        c.edited("@")
        c.pick(bot ?? mini)
        c.edited(message)
    }

    /// The window of a first mention of mini with `message` held in the composer.
    private func opened(_ w: World, _ message: String = "fix it") throws -> BotSetupModel {
        mention(w.composer, message)
        XCTAssertNil(w.composer.submit())
        return try XCTUnwrap(w.channels.setup)
    }

    // MARK: the first mention (design 3.3)

    func testAMentionOfABotNotSetUpOpensTheWindowAndQueuesNothing() throws {
        let w = world()
        let c = w.composer
        mention(c)
        XCTAssertNil(c.submit())
        XCTAssertEqual(w.channels.sheet, .setup(channel: channel, bot: mini, mode: .first))
        XCTAssertTrue(sent.isEmpty)
        XCTAssertEqual(c.text, "fix it", "the text stays for the window")
        XCTAssertEqual(c.label, mini)
        XCTAssertNil(c.notice)
        XCTAssertEqual(try XCTUnwrap(w.channels.setup).mode, .first)
    }

    func testABotWhoseAnswerIsNotUsableOrIsNoneIsNotSetUp() {
        for (state, applied) in [("untrusted", true), ("missing", true), ("unreadable", true)] as [(String, Bool)] {
            let w = world(bound: ("/srv/code/work/api", state, applied))
            mention(w.composer)
            w.composer.submit()
            XCTAssertEqual(w.channels.sheet, .setup(channel: channel, bot: mini, mode: .first), state)
            XCTAssertTrue(sent.isEmpty, state)
        }
    }

    func testABotWithAUsableAnswerIsSentTheMessageWithNoSettings() async throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true))
        mention(w.composer)
        await w.composer.submit()?.value
        XCTAssertNil(w.channels.sheet)
        let draft = try XCTUnwrap(sent.first).1
        XCTAssertEqual(draft.kind, 2)
        XCTAssertEqual(draft.to, mini)
        XCTAssertEqual(draft.content, #"{"text":"fix it"}"#)
    }

    // MARK: a bot whose folder was removed (issue #118)

    func testABotWhoseFolderWasRemovedIsNotSetUpAndAMessageToItOpensTheWindow() {
        let w = world(bound: ("/srv/code/work/api", "usable", true), removed: "/srv/code/work/api")
        XCTAssertFalse(w.composer.isSetUp(mini), "its state still says the last folder is usable")
        mention(w.composer)
        XCTAssertNil(w.composer.submit())
        XCTAssertEqual(w.channels.sheet, .setup(channel: channel, bot: mini, mode: .first))
        XCTAssertTrue(sent.isEmpty)
        XCTAssertEqual(w.channels.setup?.folder, "/srv/code/work/api", "the window opens on the last folder")
    }

    func testTheWindowOfABotWhoseFolderWasRemovedSaysSoInsteadOfFirstTime() throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true), removed: "/srv/code/work/api")
        let m = try opened(w)
        XCTAssertEqual(m.subtitle, "mini's folder in this channel was removed. Choose the folder it works in and how its new threads start. You can change this later in Channel Settings.")
    }

    func testATextThatStartsWithASlashGoesToABotWhoseFolderWasRemovedAndOpensNoWindow() async throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true), removed: "/srv/code/work/api")
        for word in ["/status", "/bind work/zeta", "/unknown-word"] {
            sent.removeAll()
            mention(w.composer, word)
            await w.composer.submit()?.value
            XCTAssertNil(w.channels.sheet, word)
            XCTAssertEqual(try XCTUnwrap(sent.first).1.content, "{\"text\":\"\(word)\"}", word)
            XCTAssertEqual(sent.first?.1.to, mini, word)
        }
    }

    func testAWordToABotThatNeverHadAFolderStillOpensTheWindow() {
        let w = world()
        mention(w.composer, "/status")
        XCTAssertNil(w.composer.submit())
        XCTAssertEqual(w.channels.sheet, .setup(channel: channel, bot: mini, mode: .first))
        XCTAssertTrue(sent.isEmpty)
    }

    func testAWordToABotWhoseFolderWasRemovedWhileItsFirstSetupWindowIsOpenGetsTheNoticeFirst() {
        let w = world(bound: ("/srv/code/work/api", "usable", true), removed: "/srv/code/work/api")
        mention(w.composer)
        w.composer.submit()
        w.composer.edited("/status")
        XCTAssertNil(w.composer.submit())
        XCTAssertEqual(w.composer.notice, "mini is being set up in this channel.")
        XCTAssertTrue(sent.isEmpty)
    }

    func testAnOlderBotsUsableAnswerWithNoAppliedStillCountsAsSetUp() async {
        let w = world(bound: ("/srv/code/work/api", "usable", nil))
        mention(w.composer)
        await w.composer.submit()?.value
        XCTAssertEqual(sent.count, 1, "an old channel's bind answer is its setup: no window")
    }

    func testAMentionWhileTheWindowIsOpenSaysSoAndAnotherBotGetsItsOwnWindow() throws {
        let w = world(bound: nil)
        let c = w.composer
        mention(c)
        c.submit()
        c.submit()
        XCTAssertEqual(c.notice, "mini is being set up in this channel.")
        XCTAssertEqual(w.channels.sheet, .setup(channel: channel, bot: mini, mode: .first))
        c.edited("again")
        XCTAssertNil(c.notice)
        c.pick(mini) // no list is open: nothing
        let d = world(bound: ("/srv/code/work/api", "usable", true))
        mention(d.composer, "to pico", bot: pico)
        d.composer.submit()
        XCTAssertEqual(d.channels.sheet, .setup(channel: channel, bot: pico, mode: .first), "mini is set up, pico is not: pico has its own window")
    }

    // The panel's "New thread" composer (Files panel, D3) is the one the window holds and sends from, not the channel's.
    func testAMentionFromThePanelsComposerHoldsThePanelsMessageNotTheChannels() throws {
        let w = world()
        let panel = w.composers.composer(channel: channel, panel: true)
        panel.address(to: mini)
        panel.edited("fix it")
        XCTAssertNil(panel.submit())
        let model = try XCTUnwrap(w.channels.setup)
        XCTAssertTrue(model.holdsMessage, "the window's promise is about the panel's draft")
        XCTAssertEqual(panel.text, "fix it", "the text stays for the window")
        model.folder = "/srv/code/work/api"
        XCTAssertNotNil(model.submit())
        XCTAssertEqual(panel.text, "", "held: the message left the panel's field")
        XCTAssertEqual(w.composer.text, "")
        w.channels.close()
        XCTAssertEqual(panel.text, "fix it", "a closed window gives it back to the panel's field")
        XCTAssertEqual(panel.label, mini)
        XCTAssertEqual(w.composer.text, "", "the channel's composer never held it")
    }

    func testClosingTheWindowWithNoSetupLeavesTheMessageAndTheNextSendOpensItAgain() throws {
        let w = world()
        let c = w.composer
        mention(c)
        c.submit()
        w.channels.close()
        XCTAssertEqual(c.text, "fix it")
        XCTAssertEqual(c.label, mini)
        XCTAssertTrue(sent.isEmpty, "nothing reached the unconfigured bot")
        c.submit()
        XCTAssertEqual(w.channels.sheet, .setup(channel: channel, bot: mini, mode: .first))
    }

    func testARemovedBotKeepsItsNoticeAndOpensNoWindow() {
        let live = devices()
        let w = world()
        let c = ComposerModel(channel: channel, thread: nil, conversation: w.conversation, devices: live) { _, _ in .ended }
        c.edited("@")
        c.pick(mini)
        c.edited("x")
        live.apply(devices(miniActive: false).state) // mini leaves the devices while the label is on the field
        XCTAssertNil(c.submit())
        XCTAssertEqual(c.notice, "This bot was removed from your devices.")
        XCTAssertNil(w.channels.sheet)
    }

    func testATextWithNoLabelAndAThreadsPromptAreNeverIntercepted() async throws {
        let w = world()
        w.composer.edited("hello people")
        await w.composer.submit()?.value
        XCTAssertEqual(sent.first?.1.kind, 1)
        // A thread's bot is the session's: its composer is not asked about the channel's setup.
        let root = view(2, alice, ["text": "one"], at: 1, to: mini)
        w.conversation.apply(.delivered([root]))
        let key = MessageRef(device: alice, name: Data(repeating: 1, count: 16)).hex
        let thread = w.composers.composer(channel: channel, thread: key)
        thread.edited("go on")
        await thread.submit()?.value
        XCTAssertEqual(sent.count, 2)
        XCTAssertNil(w.channels.sheet)
    }

    func testAMessageOverTheFrameOpensNoWindow() {
        let w = world()
        mention(w.composer, String(repeating: "x", count: ComposerModel.sizeLimit + 1))
        w.composer.submit()
        XCTAssertEqual(w.composer.notice, "This message is too long to send.")
        XCTAssertNil(w.channels.sheet)
    }

    // MARK: the flow (design 3.4)

    func testTheFlowSendsBindThenEachValueThenTheMessageEachAfterTheAnswerOfTheOneBefore() async throws {
        let w = world()
        let model = try opened(w)
        model.folder = "/srv/code/work/api"
        XCTAssertTrue(model.canSubmit)
        XCTAssertTrue(model.holdsMessage)
        let flow = try XCTUnwrap(model.submit())
        await until("the bind is sent") { sent.count == 1 }
        XCTAssertEqual(text(0), "/bind /srv/code/work/api")
        XCTAssertEqual(fields(sent[0].1)["control"] as? Bool, true, "a control prompt: hidden")
        XCTAssertEqual(sent[0].1.to, mini)
        XCTAssertEqual(w.composer.text, "", "the message is held, out of the composer")
        XCTAssertNil(w.composer.label)
        XCTAssertEqual(model.progress, .waiting)
        XCTAssertEqual(model.waitingLine, "Waiting for mini\u{2026}")
        XCTAssertFalse(model.canSubmit, "one flow at a time")
        try await Task.sleep(for: .milliseconds(30))
        XCTAssertEqual(sent.count, 1, "nothing goes before the answer")
        answer(w, 0, bound())
        await until("the model") { sent.count == 2 }
        XCTAssertEqual(text(1), "/model default", "the bot's defaults are not known: all three go")
        answer(w, 1, took())
        await until("the effort") { sent.count == 3 }
        XCTAssertEqual(text(2), "/effort default")
        answer(w, 2, took())
        await until("the mode") { sent.count == 4 }
        XCTAssertEqual(text(3), "/bypass off")
        XCTAssertEqual(sent.count, 4)
        answer(w, 3, took())
        await flow.value
        await until("the message") { sent.count == 5 }
        let message = sent[4].1
        XCTAssertEqual(message.kind, 2)
        XCTAssertEqual(message.to, mini)
        XCTAssertEqual(message.content, #"{"text":"fix it"}"#, "no `settings`")
        XCTAssertNil(w.channels.sheet, "the window closes when the flow ends")
        XCTAssertEqual(w.composer.rows().map(\.text), ["fix it"], "the message is a row like any: the controls are none")
        XCTAssertEqual(w.composer.text, "")
    }

    func testOnlyTheValuesThatDifferFromTheBotsDefaultsAreSentInTheOrderTheBotChecksThem() async throws {
        let w = world(bound: ("/srv/code/work/api", "untrusted", true), defaults: ["model": "opus", "effort": "high", "mode": "normal"])
        let model = try opened(w)
        XCTAssertEqual(model.folder, "/srv/code/work/api", "a folder the bot stored is the field's start")
        XCTAssertEqual(model.shown, SessionChoice(model: "opus", effort: "high", mode: .normal))
        model.choose(model: "haiku")
        XCTAssertEqual(model.shown.effort, "default", "haiku takes no level: the effort goes back to Default")
        model.choose(mode: .plan)
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        XCTAssertEqual(text(0), "/bind /srv/code/work/api", "a first setup binds even the folder it holds")
        answer(w, 0, bound())
        await until("model") { sent.count == 2 }
        XCTAssertEqual(text(1), "/model haiku")
        answer(w, 1, took("haiku", "high", "normal"))
        await until("effort") { sent.count == 3 }
        XCTAssertEqual(text(2), "/effort default")
        answer(w, 2, took("haiku", "default", "normal"))
        await until("mode") { sent.count == 4 }
        XCTAssertEqual(text(3), "/plan on")
        answer(w, 3, took("haiku", "default", "plan"))
        await flow.value
        await until("the message") { sent.count == 5 }
        XCTAssertEqual(sent.count, 5)
    }

    func testNothingChosenWithTheDefaultsKnownSendsOnlyTheBindAndTheMessage() async throws {
        let w = world(defaults: ["model": "opus", "effort": "high", "mode": "plan"])
        let model = try opened(w)
        model.folder = "/srv/code/work/api"
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        answer(w, 0, bound())
        await flow.value
        await until("the message") { sent.count == 2 }
        XCTAssertEqual(sent[1].1.content, #"{"text":"fix it"}"#)
    }

    func testAnAnswerOfAnotherBotOrToAnotherWordDoesNotEndTheWait() async throws {
        let w = world()
        let model = try opened(w)
        model.folder = "/srv/code/work/api"
        model.submit()
        await until("the bind") { sent.count == 1 }
        answer(w, 0, bound(), from: pico)
        try await Task.sleep(for: .milliseconds(40))
        XCTAssertEqual(sent.count, 1, "pico's answer is not mini's")
        XCTAssertEqual(model.progress, .waiting)
        answer(w, 0, bound())
        await until("the model") { sent.count == 2 }
    }

    // MARK: a refusal, a failure, a close

    func testARefusedBindShowsTheBotsTextStopsTheFlowAndGivesTheMessageBack() async throws {
        let w = world()
        let model = try opened(w)
        model.folder = "/elsewhere"
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        answer(w, 0, ["say": "notice", "markdown": "That folder is not under the allowed root."])
        await flow.value
        XCTAssertEqual(model.problem, "That folder is not under the allowed root.")
        XCTAssertEqual(model.progress, .editing)
        XCTAssertEqual(sent.count, 1, "no value is sent after a refusal")
        XCTAssertEqual(w.composer.text, "fix it")
        XCTAssertEqual(w.composer.label, mini)
        XCTAssertEqual(w.channels.sheet, .setup(channel: channel, bot: mini, mode: .first), "the window stays")
        XCTAssertTrue(model.canSubmit, "and can try again")
        model.folder = "work/other"
        XCTAssertNil(model.problem, "typing takes the answer back")
    }

    func testABindTheBotDidNotReadEndsTheFlowWithItsOwnLineAndGivesTheMessageBack() async throws {
        let w = world()
        let model = try opened(w)
        model.folder = "/elsewhere"
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        position += 2
        let name = Data(repeating: 0xE1, count: 16)
        let prompt = MessageRef(device: alice, name: name)
        w.conversation.apply(.delivered([view(2, alice, fields(sent[0].1), at: position, name: name, to: sent[0].1.to)]))
        w.conversation.apply(.delivered([view(7, mini, [:], at: position + 1, re: prompt)]))
        await until("the flow ends") { model.problem != nil }
        flow.cancel()
        XCTAssertEqual(model.problem, "mini did not accept it.")
        XCTAssertEqual(model.progress, .editing)
        XCTAssertEqual(sent.count, 1, "no value is sent after it")
        XCTAssertEqual(w.composer.text, "fix it")
    }

    func testABindAnswerThatCarriesTheOldFolderButWasNotAppliedIsARefusal() async throws {
        let w = world()
        let model = try opened(w)
        model.folder = "work/other"
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        answer(w, 0, bound("/srv/code/work/api", "usable", applied: false, text: "A thread is working: try again when it ends."))
        await flow.value
        XCTAssertEqual(model.problem, "A thread is working: try again when it ends.")
        XCTAssertEqual(sent.count, 1)
        XCTAssertEqual(w.composer.text, "fix it")
    }

    func testABindAnswerWithNoAppliedIsAnOlderBotAndSaysSo() async throws {
        let w = world()
        let model = try opened(w)
        model.folder = "/srv/code/work/api"
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        answer(w, 0, bound(applied: nil))
        await flow.value
        XCTAssertEqual(model.problem, "mini is too old to be set up from the app. Update it.")
        XCTAssertEqual(sent.count, 1)
        XCTAssertEqual(w.composer.text, "fix it")
    }

    func testAnAppliedBindOfAFolderThatIsNotUsableShowsTheBotsTextAndStops() async throws {
        let w = world()
        let model = try opened(w)
        model.folder = "/srv/code/work/api"
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        answer(w, 0, bound("/srv/code/work/api", "untrusted", text: "Open that folder in Claude Code once."))
        await flow.value
        XCTAssertEqual(model.problem, "Open that folder in Claude Code once.")
        XCTAssertEqual(sent.count, 1)
    }

    func testARefusedValueIsShownTheBindStaysAndTheMessageComesBack() async throws {
        let w = world()
        let model = try opened(w)
        model.folder = "/srv/code/work/api"
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        answer(w, 0, bound())
        await until("the model") { sent.count == 2 }
        answer(w, 1, ["say": "notice", "markdown": "`default` is not a model of this bot."])
        await flow.value
        XCTAssertEqual(model.problem, "`default` is not a model of this bot.")
        XCTAssertEqual(sent.count, 2, "the next word is not sent")
        XCTAssertEqual(w.composer.text, "fix it")
        XCTAssertEqual(w.conversation.reading.channels[channel]?.bound[mini]?.bind.folder, "/srv/code/work/api", "the bind stays")
        XCTAssertEqual(model.progress, .editing)
    }

    func testAFailedCallStopsTheFlowWithItsLineAndGivesTheMessageBack() async throws {
        let w = world()
        let model = try opened(w)
        model.folder = "/srv/code/work/api"
        refuse = .refused("fault")
        let flow = try XCTUnwrap(model.submit())
        await flow.value
        XCTAssertEqual(model.problem, "Pardner stopped sending in this channel.")
        XCTAssertEqual(model.progress, .editing)
        XCTAssertEqual(w.composer.text, "fix it")
        XCTAssertEqual(w.composer.label, mini)
        refuse = .ended
        let again = try XCTUnwrap(model.submit())
        await again.value
        XCTAssertEqual(model.problem, "Pardner is not connected. Try again in a moment.")
    }

    func testWhatTheOwnerTypedMeanwhileKeepsItsPlaceAndTheHeldMessageGoesInFrontOfIt() async throws {
        let w = world()
        let model = try opened(w)
        model.folder = "/srv/code/work/api"
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        w.composer.edited("a new thought")
        answer(w, 0, ["say": "notice", "markdown": "No."])
        await flow.value
        XCTAssertEqual(w.composer.text, "fix it\n\na new thought", "a blank line between, the held message first")
        XCTAssertEqual(w.composer.label, mini)
    }

    /// The first prompt to a new bot with an image at its place in the text (images in place design, 4.1): the held message keeps its marker and its image, and
    /// `sendHeld` sends `outgoing()` of the held state, the text with its words and the `images` entry that says where the image sits.
    func testAFirstPromptWithAnImageKeepsItAtItsPlaceThroughSetUpAndSend() async throws {
        let w = world()
        let c = w.composer
        let context = try XCTUnwrap(CGContext(data: nil, width: 8, height: 8, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.setFillColor(red: 0.7, green: 0.2, blue: 0.1, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
        let png = try XCTUnwrap(NSBitmapImageRep(cgImage: try XCTUnwrap(context.makeImage())).representation(using: .png, properties: [:]))
        c.edited("@")
        c.pick(mini)
        let id = UUID()
        c.edited("see \u{FFFC} now", markers: [id])
        await c.attach(.image(png), marker: id).value
        XCTAssertNil(c.submit())
        let model = try XCTUnwrap(w.channels.setup)
        model.folder = "/srv/code/work/api"
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        XCTAssertEqual(c.text, "", "the message is held, out of the composer")
        XCTAssertEqual(c.markers, [])
        XCTAssertTrue(c.attachments.isEmpty)
        answer(w, 0, bound())
        await until("the model") { sent.count == 2 }
        answer(w, 1, took())
        await until("the effort") { sent.count == 3 }
        answer(w, 2, took())
        await until("the mode") { sent.count == 4 }
        answer(w, 3, took())
        await flow.value
        await until("the message") { sent.count == 5 }
        let message = sent[4].1
        let body = fields(message)
        XCTAssertEqual(body["text"] as? String, "see [Image 1] now")
        let entries = try XCTUnwrap(body["images"] as? [[String: Any]])
        XCTAssertEqual(entries.count, 1)
        XCTAssertEqual(entries.first?["at"] as? Int, 13)
        XCTAssertEqual(entries.first?["sha256"] as? String, SHA256.hash(data: png).map { String(format: "%02x", $0) }.joined())
        XCTAssertEqual(message.files.map(\.bytes), [png])
        XCTAssertEqual(entries.first?["name"] as? String, message.files.first?.name)
    }

    func testAHeldMessageGivenBackKeepsItsMarkerWithItsImage() async throws {
        let w = world()
        let c = w.composer
        let context = try XCTUnwrap(CGContext(data: nil, width: 8, height: 8, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
        let png = try XCTUnwrap(NSBitmapImageRep(cgImage: try XCTUnwrap(context.makeImage())).representation(using: .png, properties: [:]))
        c.edited("@")
        c.pick(mini)
        let id = UUID()
        c.edited("a \u{FFFC}", markers: [id])
        await c.attach(.image(png), marker: id).value
        let held = try XCTUnwrap(c.hold(for: mini))
        c.putBack(held)
        XCTAssertEqual(c.text, "a \u{FFFC}")
        XCTAssertEqual(c.markers, [id])
        XCTAssertEqual(c.attachments.compactMap(\.marker), [id])
        XCTAssertTrue(c.canSend)
    }

    func testTheFilesOfTheHeldMessageAndOfTheNewDraftAreJoined() {
        let w = world()
        let c = w.composer
        let file = { (name: String) in Attachment(name: name, type: "text/plain", data: Data(count: 3), thumbnail: nil) }
        let held = ComposerModel.Held(text: "", markers: [], label: mini, attachments: [file("a.txt")])
        c.edited("typed")
        c.putBack(held)
        XCTAssertEqual(c.text, "typed", "a held message of files alone adds no blank lines")
        XCTAssertEqual(c.attachments.map(\.name), ["a.txt"])
        c.putBack(ComposerModel.Held(text: "t", markers: [], label: mini, attachments: [file("b.txt")]))
        XCTAssertEqual(c.attachments.map(\.name), ["b.txt", "a.txt"], "the held files first")
        XCTAssertEqual(c.text, "t\n\ntyped")
    }

    func testTheHeldLabelWinsOverOneThePersonPickedMeanwhile() {
        let w = world()
        let c = w.composer
        mention(c, "typed", bot: pico)
        c.putBack(ComposerModel.Held(text: "held", markers: [], label: mini, attachments: []))
        XCTAssertEqual(c.label, mini)
        XCTAssertEqual(c.text, "held\n\ntyped")
    }

    func testClosingTheWindowWhileItWaitsGivesTheMessageBackAndEndsTheFlow() async throws {
        let w = world()
        let model = try opened(w)
        model.folder = "/srv/code/work/api"
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        XCTAssertEqual(w.composer.text, "")
        w.channels.close()
        XCTAssertEqual(w.composer.text, "fix it")
        XCTAssertEqual(w.composer.label, mini)
        await flow.value // the flow wakes and ends: it does not wait for a change that may never come
        answer(w, 0, bound())
        try await Task.sleep(for: .milliseconds(40))
        XCTAssertEqual(sent.count, 1, "what was sent stays in force, nothing more goes")
        XCTAssertEqual(w.composer.text, "fix it", "and the message is not sent after a late answer")
    }

    func testAWindowClosedWhileTheBindCallIsOutPutsTheMessageBackOnce() async throws {
        let w = world()
        let model = try opened(w)
        model.folder = "/srv/code/work/api"
        let flow = try XCTUnwrap(model.submit())
        w.channels.close()
        await flow.value
        XCTAssertEqual(w.composer.text, "fix it")
        XCTAssertNil(w.composer.notice)
    }

    func testTheBotHasNotAnsweredYetAfterThePatience() async throws {
        let w = world()
        mention(w.composer)
        w.composer.submit()
        let model = BotSetupModel(channel: channel, bot: mini, mode: .first, composer: w.composer, channels: w.channels, patience: .milliseconds(30))
        model.folder = "/srv/code/work/api"
        model.submit()
        await until("waiting") { model.progress == .waiting }
        XCTAssertEqual(model.waitingLine, "Waiting for mini\u{2026}")
        await until("silent") { model.progress == .silent }
        XCTAssertEqual(model.waitingLine, "mini has not answered yet. It may be offline. Close this window to keep your message in the composer.")
        answer(w, 0, ["say": "notice", "markdown": "No."])
        await until("editing") { model.progress == .editing }
        XCTAssertNil(model.waitingLine)
    }

    func testTheOfflineLinePromisesTheMessageBackOnlyWhileOneIsHeld() async throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true), defaults: ["model": "opus", "effort": "high", "mode": "normal"])
        let change = BotSetupModel(channel: channel, bot: mini, mode: .change, composer: w.composer, channels: w.channels, patience: .milliseconds(30))
        change.pick(folder: "/srv/code/work/zeta")
        change.submit()
        await until("silent") { change.progress == .silent }
        XCTAssertEqual(change.waitingLine, "mini has not answered yet. It may be offline.", "a change holds no message")
        change.stop()
        let empty = world()
        let first = BotSetupModel(channel: channel, bot: mini, mode: .first, composer: empty.composer, channels: empty.channels, patience: .milliseconds(30))
        first.pick(folder: "/srv/code/work/api")
        first.submit()
        await until("silent") { first.progress == .silent }
        XCTAssertEqual(first.waitingLine, "mini has not answered yet. It may be offline.", "nothing was in the composer")
        first.stop()
    }

    /// D5: a bot whose light is offline is said so at once, without the patience, and the line follows the light.
    func testAnOfflineBotIsSaidAtOnceWhileAStepWaitsAndTheLineFollowsTheLight() async throws {
        let w = world()
        let link = LinkModel(light: .connected, present: [])
        w.channels.link = link // weak: the test holds it, as the pairing model does
        mention(w.composer)
        w.composer.submit()
        let model = BotSetupModel(channel: channel, bot: mini, mode: .first, composer: w.composer, channels: w.channels, patience: .seconds(60))
        XCTAssertNil(model.waitingLine, "editing: nothing waits")
        model.folder = "/srv/code/work/api"
        model.submit()
        await until("waiting") { model.progress == .waiting }
        XCTAssertEqual(model.waitingLine, "mini is offline. Close this window to keep your message in the composer.", "at once, with 60 seconds of patience left")
        let online = LinkModel(light: .connected, present: [mini]), unknown = LinkModel(light: .reconnecting, present: [])
        w.channels.link = online
        XCTAssertEqual(model.waitingLine, "Waiting for mini\u{2026}", "online keeps today's line")
        w.channels.link = unknown
        XCTAssertEqual(model.waitingLine, "Waiting for mini\u{2026}", "unknown keeps today's line")
        w.channels.link = nil
        XCTAssertEqual(model.waitingLine, "Waiting for mini\u{2026}", "no pairing, no light")
        model.stop()
    }

    func testTheOfflineLineOfAChangePromisesNothingAndReplacesTheSilentLine() async throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true), defaults: ["model": "opus", "effort": "high", "mode": "normal"])
        let link = LinkModel(light: .connected, present: [])
        w.channels.link = link
        let change = BotSetupModel(channel: channel, bot: mini, mode: .change, composer: w.composer, channels: w.channels, patience: .milliseconds(30))
        change.pick(folder: "/srv/code/work/zeta")
        change.submit()
        await until("silent") { change.progress == .silent }
        XCTAssertEqual(change.waitingLine, "mini is offline.", "a change holds no message")
        change.stop()
    }

    // MARK: models unknown

    func testWithNoModelsTheValuesAreOffWithTheirReasonAndOnlyTheBindGoes() async throws {
        let w = world(models: false)
        let model = try opened(w)
        XCTAssertEqual(model.pickersOff, "mini has not reported its models yet.")
        model.choose(mode: .plan)
        model.choose(model: "opus")
        XCTAssertEqual(model.shown, .initial, "a picker that is off changes nothing")
        model.folder = "/srv/code/work/api"
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        answer(w, 0, bound())
        await flow.value
        await until("the message") { sent.count == 2 }
        XCTAssertEqual(sent[1].1.content, #"{"text":"fix it"}"#)
    }

    func testThePickersComeOnWhenTheProfileListArrives() throws {
        let w = world(models: false)
        let model = try opened(w)
        XCTAssertNotNil(model.pickersOff)
        w.conversation.apply(.profile(.object(["bot": .bytes(mini), "profile": .object(["name": .string("mini"), "models": .array(models)])])))
        XCTAssertNil(model.pickersOff)
        model.choose(mode: .bypass)
        XCTAssertEqual(model.shown.mode, .bypass)
    }

    // MARK: Change… (design 3.4, the end)

    func testSaveSendsOnlyTheChangedValuesNoBindForTheSameFolderAndNoMessage() async throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true), defaults: ["model": "opus", "effort": "high", "mode": "normal"])
        w.composer.edited("a draft that stays")
        XCTAssertTrue(w.channels.openSetup(channel: channel, bot: mini, mode: .change))
        let model = try XCTUnwrap(w.channels.setup)
        XCTAssertEqual(model.folder, "/srv/code/work/api")
        XCTAssertEqual(model.buttonTitle, "Save")
        XCTAssertFalse(model.holdsMessage)
        XCTAssertFalse(model.canSubmit, "nothing changed")
        XCTAssertTrue(sent.isEmpty, "the defaults are known: nothing is asked")
        model.choose(mode: .plan)
        let flow = try XCTUnwrap(model.submit())
        await until("the word") { sent.count == 1 }
        XCTAssertEqual(text(0), "/plan on", "no /bind: the folder is the one it opened with")
        answer(w, 0, took("opus", "high", "plan"))
        await flow.value
        XCTAssertNil(w.channels.sheet, "the window closes on success")
        XCTAssertEqual(sent.count, 1, "no message")
        XCTAssertEqual(w.composer.text, "a draft that stays")
        XCTAssertEqual(BotSetupModel.openThreadsLine, "Threads already open keep what they use.")
    }

    func testSaveOnABotWhoseFolderWasRemovedBindsTheLastFolderAgain() async throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true), defaults: ["model": "opus", "effort": "high", "mode": "normal"], removed: "/srv/code/work/api")
        w.channels.openSetup(channel: channel, bot: mini, mode: .change)
        let model = try XCTUnwrap(w.channels.setup)
        XCTAssertEqual(model.folder, "/srv/code/work/api")
        XCTAssertTrue(model.canSubmit, "the folder is the one it opened with, and the bot has none")
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        XCTAssertEqual(text(0), "/bind /srv/code/work/api")
        answer(w, 0, bound("/srv/code/work/api"))
        await flow.value
        XCTAssertNil(w.channels.sheet)
        XCTAssertEqual(sent.count, 1, "the values were the bot's own: no word")
        XCTAssertTrue(w.composer.isSetUp(mini), "its answer is placed after the state that removed the folder")
    }

    func testSaveWithANewFolderBindsFirstAndSendsNoValueNobodyChanged() async throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true), defaults: ["model": "opus", "effort": "high", "mode": "normal"])
        w.channels.openSetup(channel: channel, bot: mini, mode: .change)
        let model = try XCTUnwrap(w.channels.setup)
        model.pick(folder: "/srv/code/work/zeta")
        XCTAssertTrue(model.canSubmit)
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        XCTAssertEqual(text(0), "/bind /srv/code/work/zeta")
        answer(w, 0, bound("/srv/code/work/zeta"))
        await flow.value
        XCTAssertEqual(sent.count, 1)
        XCTAssertNil(w.channels.sheet)
    }

    func testAChangeThatIsRefusedStaysOpenWithTheBotsTextAndSendsNoMessage() async throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true), defaults: ["model": "opus", "effort": "high", "mode": "normal"])
        w.channels.openSetup(channel: channel, bot: mini, mode: .change)
        let model = try XCTUnwrap(w.channels.setup)
        model.choose(model: "haiku")
        let flow = try XCTUnwrap(model.submit())
        await until("the word") { sent.count == 1 }
        answer(w, 0, ["say": "notice", "markdown": "Not that one."])
        await flow.value
        XCTAssertEqual(model.problem, "Not that one.")
        XCTAssertEqual(w.channels.sheet, .setup(channel: channel, bot: mini, mode: .change))
    }

    func testAChangeForABotWithNoKnownDefaultsSendsNoAskAndTheBotsStateTurnsThePickersOn() async throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true))
        w.channels.openSetup(channel: channel, bot: mini, mode: .change)
        XCTAssertTrue(sent.isEmpty, "no bare /model: the bot's own state says what new threads start with")
        let model = try XCTUnwrap(w.channels.setup)
        XCTAssertFalse(model.canSubmit, "nothing picked")
        model.choose(model: "haiku")
        XCTAssertFalse(model.canSubmit, "the pickers are off until the bot says what new threads start with")
        w.conversation.apply(.delivered([view(8, mini, ["folder": "/srv/code/work/api", "state": "usable", "defaults": ["model": "opus", "effort": "high", "mode": "normal"], "working": []], at: 30)]))
        XCTAssertNil(model.pickersOff)
        model.choose(model: "haiku")
        XCTAssertTrue(model.canSubmit)
        XCTAssertTrue(sent.isEmpty)
    }

    func testAChangeWithTheDefaultsUnknownKeepsThePickersOffWithTheirReasonAndStillChangesTheFolder() async throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true))
        w.channels.openSetup(channel: channel, bot: mini, mode: .change)
        let model = try XCTUnwrap(w.channels.setup)
        XCTAssertEqual(model.pickersOff, "Waiting for mini's settings.")
        model.choose(model: "haiku")
        model.choose(effort: "high")
        model.choose(mode: .bypass)
        XCTAssertEqual(model.shown, .initial, "a pick now would send all three words and reset what the bot really has")
        model.pick(folder: "/srv/code/work/zeta")
        XCTAssertTrue(model.canSubmit, "the folder can change meanwhile")
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        XCTAssertEqual(text(0), "/bind /srv/code/work/zeta", "the bind alone: no value word")
        answer(w, 0, bound("/srv/code/work/zeta"))
        await flow.value
        XCTAssertEqual(sent.count, 1)
    }

    func testTheChangeWindowSendsNothingWhenTheBotStartsListingModelsAndWaitsForItsState() async throws {
        let w = world(models: false, bound: ("/srv/code/work/api", "usable", true))
        w.channels.openSetup(channel: channel, bot: mini, mode: .change)
        let model = try XCTUnwrap(w.channels.setup)
        w.conversation.apply(.profile(.object(["bot": .bytes(mini), "profile": .object(["name": .string("mini"), "models": .array(models)])])))
        XCTAssertTrue(sent.isEmpty, "a bot that lists its models is not asked either")
        XCTAssertEqual(model.pickersOff, "Waiting for mini's settings.")
        w.conversation.apply(.delivered([view(8, mini, ["folder": "/srv/code/work/api", "state": "usable", "defaults": ["model": "opus", "effort": "high", "mode": "normal"], "working": []], at: 30)]))
        XCTAssertNil(model.pickersOff)
    }

    func testAChangeWithNothingPickedAndDefaultsUnknownSendsNoWord() {
        let w = world(bound: ("/srv/code/work/api", "usable", true))
        w.channels.present = {}
        w.channels.openSetup(channel: channel, bot: mini, mode: .change)
        XCTAssertFalse(w.channels.setup?.canSubmit ?? true, "all three would go only after a pick")
    }

    // MARK: fix round 1 of the review

    // The label changed to another bot while mini's window is open: `Set up and send` binds mini and takes nothing out of the field, so
    // nothing reaches pico, which was never set up (design 3.3).
    func testHeldMessageWithAnotherBotsLabelNeverReachesThatUnconfiguredBot() async throws {
        let w = world(models: false)
        let model = try opened(w)
        let c = w.composer
        XCTAssertTrue(c.backspaceAtStart())
        mention(c, "for pico", bot: pico)
        XCTAssertEqual(c.label, pico)
        XCTAssertNil(c.submit(), "pico is not set up: nothing is queued")
        XCTAssertEqual(w.channels.sheet, .setup(channel: channel, bot: mini, mode: .first), "mini's window stays")
        model.folder = "/srv/code/work/api"
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        answer(w, 0, bound())
        await flow.value
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertFalse(sent.contains { $0.1.to == pico }, "a prompt reached pico, never set up")
        XCTAssertEqual(c.text, "for pico", "the other bot's message stays in the field")
        XCTAssertEqual(c.label, pico)
    }

    // A second mention of mini while its window is open (flow between the bind's answer and the words') gets the notice and goes nowhere.
    func testSecondMentionWhileTheWindowIsOpenGetsTheNoticeAndDoesNotOvertakeTheHeldMessage() async throws {
        let w = world()
        let model = try opened(w)
        model.folder = "/srv/code/work/api"
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        answer(w, 0, bound())
        await until("the model word") { sent.count == 2 }
        XCTAssertNotNil(w.channels.setup, "the window is still open")
        mention(w.composer, "second")
        await w.composer.submit()?.value
        XCTAssertEqual(w.composer.notice, "mini is being set up in this channel.")
        XCTAssertFalse(sent.contains { $0.1.content == #"{"text":"second"}"# }, "the second message went before the held one")
        w.channels.close()
        await flow.value
    }

    func testAMentionWhileAnotherWindowIsOpenSaysHowToGetItsSetupAndAFaultedChannelSaysNothingNew() {
        let w = world()
        w.channels.openNew()
        mention(w.composer)
        XCTAssertNil(w.composer.submit())
        XCTAssertEqual(w.composer.notice, "Close the open window to set up mini.")
        XCTAssertEqual(w.channels.sheet, .create)
        XCTAssertEqual(w.composer.text, "fix it")
        let faulted = world()
        var state = ChannelsState()
        state.faulted = [channel]
        faulted.channels.apply(state)
        mention(faulted.composer)
        faulted.composer.submit()
        XCTAssertNil(faulted.composer.notice, "the header says why")
    }

    func testABotOlderThanTheBindFieldIsSentToAsBeforeWithNoWindow() async throws {
        let w = world(root: nil)
        mention(w.composer)
        await w.composer.submit()?.value
        XCTAssertNil(w.channels.sheet)
        XCTAssertEqual(sent.count, 1)
        XCTAssertEqual(sent.first?.1.to, mini)
        XCTAssertEqual(text(0), "fix it")
    }

    func testTheHeldMessageIsTakenOutOnlyIfItFitsTheFrameAndIsOnlySentToABotThatIsSetUp() async throws {
        let w = world(models: false)
        let model = try opened(w)
        let long = String(repeating: "x", count: ComposerModel.sizeLimit + 1)
        w.composer.edited(long)
        XCTAssertNil(w.composer.hold(for: mini))
        XCTAssertEqual(w.composer.notice, "This message is too long to send.")
        model.folder = "/srv/code/work/api"
        let flow = try XCTUnwrap(model.submit())
        await until("the bind") { sent.count == 1 }
        answer(w, 0, bound())
        await flow.value
        XCTAssertEqual(sent.count, 1, "no message went")
        XCTAssertEqual(w.composer.text, long, "it stays in the field")
        // sendHeld on a bot that is not set up gives the message back.
        let other = world()
        XCTAssertNil(other.composer.sendHeld(ComposerModel.Held(text: "back", markers: [], label: mini, attachments: [])))
        XCTAssertEqual(other.composer.text, "back")
        XCTAssertEqual(other.composer.label, mini)
        XCTAssertEqual(sent.count, 1)
    }

    func testAPaddedFolderEqualToTheOneItOpenedWithSendsNoBind() async throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true), defaults: ["model": "opus", "effort": "high", "mode": "normal"])
        w.channels.openSetup(channel: channel, bot: mini, mode: .change)
        let model = try XCTUnwrap(w.channels.setup)
        model.folder = "  /srv/code/work/api \n"
        model.choose(mode: .plan)
        let flow = try XCTUnwrap(model.submit())
        await until("the word") { sent.count == 1 }
        XCTAssertEqual(text(0), "/plan on", "a stray space is not a new folder")
        w.channels.close()
        await flow.value
    }

    // MARK: who may submit

    func testSubmitIsOffForABotThatIsNotActiveAndForAFaultedChannelAndWithNoFolder() throws {
        let w = world()
        let model = try opened(w)
        XCTAssertFalse(model.canSubmit, "a first setup needs a folder")
        model.folder = "   "
        XCTAssertFalse(model.canSubmit)
        model.folder = "/srv/code/work/api"
        XCTAssertTrue(model.canSubmit)
        let inactive = BotSetupModel(channel: channel, bot: gone, mode: .first, composer: w.composer, channels: w.channels)
        inactive.folder = "/srv/code/work/api"
        XCTAssertFalse(inactive.canSubmit)
        XCTAssertNil(inactive.submit())
        var state = ChannelsState()
        state.faulted = [channel]
        w.channels.apply(state)
        XCTAssertFalse(model.canSubmit)
    }

    func testTheWindowOpensOnlyWhereItIsAllowed() {
        var state = ChannelsState()
        state.faulted = [channel]
        let w = world()
        w.channels.apply(state)
        XCTAssertFalse(w.channels.openSetup(channel: channel, bot: mini, mode: .first))
        XCTAssertNil(w.channels.sheet)
        mention(w.composer)
        w.composer.submit()
        XCTAssertNil(w.channels.sheet, "a faulted channel: nothing opens, the text stays")
        XCTAssertEqual(w.composer.text, "fix it")
        let other = world()
        other.channels.openNew()
        XCTAssertNotNil(other.channels.setupAsked(channel: channel, bot: mini), "a form is open: it comes forward, the window is not shown")
        XCTAssertEqual(other.channels.sheet, .create)
        let bare = ChannelsModel(devices: devices())
        bare.present = {}
        XCTAssertFalse(bare.openSetup(channel: channel, bot: mini, mode: .first), "no composers: nothing to run it on")
    }

    // MARK: the folder (moved from New channel)

    private func folderModel(root: String? = "/srv/code", folders: [String]? = nil) throws -> BotSetupModel {
        let w = world(root: root, folders: folders)
        // A bot with no root is not asked for a setup by a mention (design 1): its window is opened directly.
        XCTAssertTrue(w.channels.openSetup(channel: channel, bot: mini, mode: .first))
        return try XCTUnwrap(w.channels.setup)
    }

    /// #298: the root and the `Selected:` line are drawn as monospace text, marked; the folder the person typed and the one sent stay as they are.
    func testTheRootAndTheSelectedFolderAreDrawnMarkedAndSentAsTheyAre() throws {
        let stacked = "e" + String(repeating: "\u{0301}", count: 31)
        let written = "e" + String(repeating: "\u{0301}", count: 30) + "[U+0301]"
        let model = try folderModel(root: "/srv/\(stacked)", folders: ["a\u{200B}b"])
        XCTAssertEqual(model.root, "/srv/\(stacked)")
        XCTAssertEqual(model.shownRoot, "/srv/\(written)")
        XCTAssertNil(model.shownSelected)
        model.pick(folder: "/srv/\(stacked)/a\u{200B}b")
        XCTAssertEqual(model.selected, "/srv/\(stacked)/a\u{200B}b", "the folder sent is the raw path")
        XCTAssertEqual(model.shownSelected, "/srv/\(written)/a[U+200B]b")
        XCTAssertEqual(model.folder, "/srv/\(stacked)/a\u{200B}b", "the field holds the raw path, so that editing it corrupts nothing")
    }

    func testTheRowsAreFullPathsUnderTheRootInTheBotsOrderAndSayWhichRoot() throws {
        let model = try folderModel()
        XCTAssertEqual(model.root, "/srv/code")
        XCTAssertEqual(model.rows, list.map { "/srv/code/" + $0 })
        XCTAssertNil(model.folderLine)
    }

    func testARootThatEndsInASlashGetsNoSecondOne() throws {
        let model = try folderModel(root: "/", folders: ["a", "b/c"])
        XCTAssertEqual(model.rows, ["/a", "/b/c"])
        let slashed = try folderModel(root: "/srv/code/", folders: ["a"])
        XCTAssertEqual(slashed.rows, ["/srv/code/a"])
    }

    func testTypingFiltersThePartUnderTheRootWithoutCase() throws {
        let m = try folderModel()
        m.folder = "app"
        XCTAssertEqual(m.rows, ["/srv/code/Apps", "/srv/code/apps/web", "/srv/code/Work/App"])
        m.folder = "WORK/A"
        XCTAssertEqual(m.rows, ["/srv/code/work/api", "/srv/code/Work/App"])
        m.folder = "srv"
        XCTAssertTrue(m.rows.isEmpty, "the root is not part of what is filtered")
        m.folder = "nothing like it"
        XCTAssertEqual(m.folderLine, "No listed folder matches. The path you typed is sent as it is; the bot accepts or refuses it.")
    }

    func testATypedPathThatStartsWithTheRootFiltersOnTheRestOfIt() throws {
        let m = try folderModel()
        m.folder = "/srv/code/work/a"
        XCTAssertEqual(m.rows, ["/srv/code/work/api", "/srv/code/Work/App"])
        m.folder = "/srv/code"
        XCTAssertEqual(m.rows.count, list.count, "the root alone filters nothing")
        m.folder = "/srv/code/"
        XCTAssertEqual(m.rows.count, list.count)
    }

    func testAClickWritesTheFullPathIntoTheFieldWhichStaysEditableAndTheListKeepsItsRowsWithTheClickedOneHighlighted() throws {
        let m = try folderModel()
        m.pick(folder: "/srv/code/work/api")
        XCTAssertEqual(m.folder, "/srv/code/work/api")
        XCTAssertEqual(m.selected, "/srv/code/work/api")
        XCTAssertEqual(m.highlighted, "/srv/code/work/api")
        XCTAssertEqual(m.rows, list.map { "/srv/code/" + $0 }, "the list is not narrowed to the row clicked")
        m.folder += "/src"
        XCTAssertEqual(m.selected, "/srv/code/work/api/src", "a path no row holds is the one typed, as it is sent")
        XCTAssertTrue(m.rows.isEmpty)
        XCTAssertTrue(m.canSubmit, "typed text is accepted as it is, the list or none")
    }

    func testAClickKeepsTheRowsOfTheFilterTypedBeforeItAndTypingAgainFiltersAgain() throws {
        let m = try folderModel()
        m.folder = "work"
        let filtered = ["/srv/code/work/api", "/srv/code/Work/App", "/srv/code/work/zeta"]
        XCTAssertEqual(m.rows, filtered)
        m.pick(folder: "/srv/code/work/zeta")
        XCTAssertEqual(m.rows, filtered)
        XCTAssertEqual(m.highlighted, "/srv/code/work/zeta")
        m.folder = "apps"
        XCTAssertEqual(m.rows, ["/srv/code/Apps", "/srv/code/apps/web"])
        XCTAssertNil(m.highlighted)
    }

    func testTheFieldWritingBackTheTextItHoldsDoesNotNarrowTheRows() throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true))
        w.channels.openSetup(channel: channel, bot: mini, mode: .change)
        let m = try XCTUnwrap(w.channels.setup)
        m.folder = m.folder // what the text field does when it takes focus
        XCTAssertEqual(m.rows.count, list.count, "the window keeps every row")
        m.folder = "work"
        m.pick(folder: "/srv/code/work/zeta")
        m.folder = m.folder
        XCTAssertEqual(m.rows, ["/srv/code/work/api", "/srv/code/Work/App", "/srv/code/work/zeta"], "nor does it drop the filter a click kept")
    }

    func testAChangeWindowShowsEveryRowWithTheBoundFolderHighlighted() throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true))
        w.channels.openSetup(channel: channel, bot: mini, mode: .change)
        let m = try XCTUnwrap(w.channels.setup)
        XCTAssertEqual(m.rows, list.map { "/srv/code/" + $0 })
        XCTAssertEqual(m.highlighted, "/srv/code/work/api")
        XCTAssertEqual(m.selected, "/srv/code/work/api")
    }

    func testAChangeWindowOpenedOnABoundFolderNoRowListsStillShowsItSelectedAndStopsWhenTheTextChanges() throws {
        let w = world(bound: ("/srv/code/elsewhere/tool", "usable", true))
        w.channels.openSetup(channel: channel, bot: mini, mode: .change)
        let m = try XCTUnwrap(w.channels.setup)
        XCTAssertEqual(m.selected, "/srv/code/elsewhere/tool", "the folder the window opened with is a folder, listed or not")
        XCTAssertNil(m.highlighted, "no row holds it")
        XCTAssertFalse(m.canSubmit, "nothing to send while the folder is the one it opened with")
        m.folder = "work/a"
        XCTAssertNil(m.selected, "text that only filters is no folder")
        m.folder = "/srv/code/elsewhere/tool"
        XCTAssertEqual(m.selected, "/srv/code/elsewhere/tool")
    }

    func testTheButtonIsOnForAFolderAndNotForTextThatOnlyFiltersTheRows() throws {
        let m = try opened(world())
        m.folder = "work/a"
        XCTAssertNil(m.selected)
        XCTAssertFalse(m.canSubmit, "Return would send `/bind work/a`, a filter and no folder")
        m.pick(folder: "/srv/code/work/api")
        XCTAssertTrue(m.canSubmit)
        m.folder = "/nowhere/at/all"
        XCTAssertTrue(m.canSubmit, "a path no row holds is sent as typed")
        m.folder = "work/a"
        XCTAssertFalse(m.canSubmit)
    }

    func testAChangeWithFilterTextInTheFieldIsOffEvenWithAValuePickedButTheUntouchedFieldKeepsItOn() throws {
        let w = world(bound: ("/srv/code/work/api", "usable", true), defaults: ["model": "opus", "effort": "high", "mode": "normal"])
        w.channels.openSetup(channel: channel, bot: mini, mode: .change)
        let m = try XCTUnwrap(w.channels.setup)
        m.choose(mode: .plan)
        XCTAssertTrue(m.canSubmit, "the folder is the one it opened with")
        m.folder = "work/a"
        XCTAssertFalse(m.canSubmit, "a filter is no folder, and the word alone would drop what was typed")
        m.folder = "/srv/code/work/api"
        XCTAssertTrue(m.canSubmit)
    }

    func testSelectedNamesWhatIsSentSoAListedNameThatBindWouldChangeShowsInItsBindForm() throws {
        let w = world(folders: ["a b ", "plain"])
        let m = try opened(w)
        m.pick(folder: "/srv/code/a b ")
        XCTAssertEqual(m.selected, "/srv/code/a b /", "the line reads what /bind takes")
        XCTAssertEqual(m.highlighted, "/srv/code/a b ", "the row is the path as listed")
        m.pick(folder: "/srv/code/plain")
        XCTAssertEqual(m.selected, "/srv/code/plain")
    }

    func testNoRootMeansNoListAndAFreeTextField() throws {
        let m = try folderModel(root: nil)
        XCTAssertNil(m.root)
        XCTAssertNil(m.folders)
        XCTAssertTrue(m.rows.isEmpty)
        XCTAssertEqual(m.folderLine, "The bot has not sent its folders yet. Type the folder as /bind takes it.")
        m.folder = "/free/text"
        XCTAssertTrue(m.canSubmit)
        let empty = try folderModel(folders: [])
        XCTAssertEqual(empty.folderLine, "The bot lists no folder under its root. Type the folder as /bind takes it.")
    }

    func testTheFolderIsSentAsTypedTrimmedAndAListedOneInTheFormBindTakesExactly() async throws {
        let w = world(folders: ["a b ", " lead", "~x", "plain"])
        let m = try opened(w)
        func asked(_ folder: String, pick: Bool = false) async throws -> String {
            if pick { m.pick(folder: folder) } else { m.folder = folder }
            let before = sent.count
            let flow = try XCTUnwrap(m.submit())
            await until("the bind") { sent.count == before + 1 }
            answer(w, before, ["say": "notice", "markdown": "No."]) // a refusal ends the flow and gives the message back
            await flow.value
            return String(text(before)!.dropFirst("/bind ".count))
        }
        let typed = try await asked("  nothing/api \n")
        XCTAssertEqual(typed, "nothing/api", "typed spaces are no part of a name")
        let home = try await asked("~/work")
        XCTAssertEqual(home, "~/work", "a typed path is the owner's own words")
        let trailing = try await asked("/srv/code/a b ", pick: true)
        XCTAssertEqual(trailing, "/srv/code/a b /", "a `/` after the name keeps the last space")
        let plain = try await asked("/srv/code/plain", pick: true)
        XCTAssertEqual(plain, "/srv/code/plain")
        let inside = try await asked("/srv/code/ lead", pick: true)
        XCTAssertEqual(inside, "/srv/code/ lead", "a space inside the path is no one's to strip")
    }

    func testBindFormKeepsTheSpacesAndHomePathsOfAListedFolder() {
        XCTAssertEqual(BotSetupModel.bindForm(" lead"), "./ lead")
        XCTAssertEqual(BotSetupModel.bindForm("trail "), "trail /")
        XCTAssertEqual(BotSetupModel.bindForm(" both "), "./ both /")
        XCTAssertEqual(BotSetupModel.bindForm(" "), "./ /")
        XCTAssertEqual(BotSetupModel.bindForm("\u{3000}wide"), "./\u{3000}wide", "any space Python's strip takes counts")
        XCTAssertEqual(BotSetupModel.bindForm("~"), "./~")
        XCTAssertEqual(BotSetupModel.bindForm("~/x"), "./~/x")
        XCTAssertEqual(BotSetupModel.bindForm("work/~"), "work/~")
        XCTAssertEqual(BotSetupModel.bindForm("/srv/code/ok"), "/srv/code/ok", "a full path never starts with a blank")
        XCTAssertEqual(BotSetupModel.bindForm(""), "")
    }

    func testANewWindowForgetsThePickOfTheWindowBefore() throws {
        let w = world(folders: ["trail "])
        var m = try opened(w)
        m.pick(folder: "/srv/code/trail ")
        w.channels.close()
        m = try opened(w)
        XCTAssertEqual(m.folder, "")
        XCTAssertNil(m.selected)
    }

    // MARK: what the window shows (design section 4)

    func testTheTitleNamesTheBotAndTheChannelAndChangeDropsTheSetUpWords() throws {
        let w = world()
        w.conversation.apply(.names(.object(["do": .string("names"), "names": .array([.object(["kind": .number(14), "target": .bytes(channel), "name": .string("demo")])])])))
        let first = try opened(w)
        XCTAssertEqual(first.title, "Set up mini in #demo")
        XCTAssertEqual(first.subtitle, "First time mini is mentioned here. Choose the folder it works in and how its new threads start. You can change this later in Channel Settings.")
        w.channels.close()
        w.channels.openSetup(channel: channel, bot: mini, mode: .change)
        let change = try XCTUnwrap(w.channels.setup)
        XCTAssertEqual(change.title, "mini in #demo")
        XCTAssertNil(change.subtitle, "the explanation is for the first time")
    }

    func testTheInitialOfABotNamedByItsLabelIsTakenFromTheNameWithoutTheQuotes() {
        var s = DevicesState()
        s.rows = [DeviceRow(id: mini, kind: .bot, label: "mini-dev", shortForm: "", adder: .none, position: 1, active: true, isThisMac: false, seenAt: nil,
                            onlyHolderEpochs: 0, addedWhileRemoving: false)]
        let composer = ComposerModel(channel: channel, thread: nil, conversation: ConversationModel(), devices: DevicesModel(state: s)) { _, _ in .ended }
        let model = BotSetupModel(channel: channel, bot: mini, mode: .first, composer: composer, channels: nil)
        XCTAssertEqual(model.botName, "\u{201C}mini-dev\u{201D}", "a label is a claim: drawn in quotes")
        XCTAssertEqual(model.markName, "mini-dev")
    }

    func testTheFilterPromptSaysAFullPathMayBeTyped() {
        XCTAssertEqual(BotSetupModel.filterPrompt, "Filter, or type a full path")
    }

    func testAChannelWithNoNameShowsItsShortId() throws {
        let model = try opened(world())
        XCTAssertEqual(model.title, "Set up mini in #3f3f3f3f")
    }

    func testTheFolderBlockSaysWhichMacAndWhichRootAndNothingMoreForABotWithNoRoot() throws {
        let model = try folderModel()
        XCTAssertEqual(model.place, "on mini's Mac")
        XCTAssertEqual(model.root, "/srv/code")
        let older = try folderModel(root: nil)
        XCTAssertEqual(older.place, "on mini's Mac")
        XCTAssertNil(older.root)
    }

    func testSelectedIsTheListedRowOrAPathTypedThatNoRowHolds() throws {
        let model = try folderModel()
        XCTAssertNil(model.selected)
        model.pick(folder: "/srv/code/work/api")
        XCTAssertEqual(model.selected, "/srv/code/work/api")
        model.folder = "  work/ze"
        XCTAssertNil(model.selected, "text that only filters rows selects nothing")
        model.folder = "  /nowhere/at/all  "
        XCTAssertEqual(model.selected, "/nowhere/at/all", "a path no row holds: what /bind takes, trimmed")
        model.folder = "   "
        XCTAssertNil(model.selected, "blanks name no folder")
        model.folder = "/srv/code/work/api"
        XCTAssertEqual(model.selected, "/srv/code/work/api", "typed text equal to a listed path is that row")
    }

    func testTheModeHasItsHelpLineForEachOfTheThree() throws {
        let model = try opened(world())
        XCTAssertEqual(model.modeHelp, "Normal: the bot asks before actions that need your approval.")
        model.choose(mode: .plan)
        XCTAssertEqual(model.modeHelp, "Plan: new threads start by writing a plan and wait for your go.")
        model.choose(mode: .bypass)
        XCTAssertEqual(model.modeHelp, "Bypass: the bot acts without asking. Use only in folders you trust.")
    }

    func testTheNoteBesideTheButtonIsTheHeldMessagesWhileOneWaitsAndTheOpenThreadsLineInAChange() async throws {
        let w = world()
        XCTAssertTrue(w.channels.openSetup(channel: channel, bot: mini, mode: .first))
        XCTAssertNil(try XCTUnwrap(w.channels.setup).footerNote, "no message waits: nothing is promised")
        w.channels.close()
        let model = try opened(w)
        XCTAssertEqual(model.footerNote, "Your message to mini is sent once it is set up.")
        w.channels.close()
        w.channels.openSetup(channel: channel, bot: mini, mode: .change)
        XCTAssertEqual(try XCTUnwrap(w.channels.setup).footerNote, "Threads already open keep what they use.")
    }
}
