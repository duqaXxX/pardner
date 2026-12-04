// The channel's panel (bot setup design 3.5): the bots set up in the channel, read from the answers to their `/bind`, and how it holds the one-sheet
// rule and hands over to the setup window. Over fixed messages; no controller runs.
import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class ChannelPanelTests: XCTestCase {
    private static func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }
    private let (alice, bot, channelId) = (ChannelPanelTests.id(1), ChannelPanelTests.id(2), ChannelPanelTests.id(0x3F))

    private func devices() -> DevicesModel {
        var s = DevicesState()
        s.rows = [DeviceRow(id: Self.id(1), kind: .app, label: nil, shortForm: "", adder: .none, position: 0, active: true, isThisMac: true, seenAt: nil,
                            onlyHolderEpochs: 0, addedWhileRemoving: false),
                  DeviceRow(id: bot, kind: .bot, label: "mini", shortForm: "", adder: .none, position: 1, active: true, isThisMac: false, seenAt: nil,
                            onlyHolderEpochs: 0, addedWhileRemoving: false)]
        return DevicesModel(state: s)
    }

    /// One thing said in a channel: a prompt to a bot, answered by it with `answer`; a control prompt is hidden and its answer read for `bound` and `defaults`.
    private struct Step {
        let bot: Data
        let text: String
        let answer: [String: Any]
        var control = false
    }

    private let (mini, pico) = (ChannelPanelTests.id(2), ChannelPanelTests.id(4))

    private let models: [HostValue] = [
        .object(["value": .string("default"), "name": .string("Default (recommended)")]),
        .object(["value": .string("opus"), "name": .string("Opus 5.5"), "effort": .array([.string("low"), .string("high")])]),
    ]

    /// The reading of a channel in which each step was sent to its bot and answered; `mini` and `pico` have profiles of their own.
    private func reading(_ steps: [Step]) -> ReadingModel {
        var m = ReadingModel()
        m.setOwnDevices([alice])
        m.take(profile: .object(["bot": .bytes(mini), "profile": .object(["name": .string("mini"), "models": .array(models)])]))
        m.take(profile: .object(["bot": .bytes(pico), "profile": .object(["name": .string("pico"), "models": .array(models)])]))
        var position = 1
        func put(kind: Int, from sender: Data, json: [String: Any], to: Data? = nil, re: MessageRef? = nil) -> MessageRef {
            let name = Data(repeating: UInt8(position), count: 16)
            m.take(view: .object([
                "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(channelId), "sender": .bytes(sender),
                "name": .bytes(name), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_763_600_000_000.0 + Double(position) * 60_000),
                "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array([]),
                "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
                "thread": headerThread(json), "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)), "again": .bool(false),
            ]))
            position += 1
            return MessageRef(device: sender, name: name)
        }
        for step in steps {
            var prompt: [String: Any] = ["text": step.text]
            if step.control { prompt["control"] = true }
            let ref = put(kind: 2, from: alice, json: prompt, to: step.bot)
            _ = put(kind: 1, from: step.bot, json: step.answer, re: ref)
        }
        return m
    }

    private func answer(_ folder: String, _ state: String, applied: Bool? = true, _ text: String = "Bound.") -> [String: Any] {
        var bind: [String: Any] = ["folder": folder, "state": state]
        if let applied { bind["applied"] = applied }
        return ["say": "notice", "markdown": text, "bind": bind]
    }

    private func bind(_ bot: Data, _ folder: String, _ state: String = "usable", applied: Bool? = true) -> Step {
        Step(bot: bot, text: "/bind \(folder)", answer: answer(folder, state, applied: applied), control: true)
    }

    private func started(_ bot: Data, _ model: String, _ effort: String, _ mode: String) -> Step {
        Step(bot: bot, text: "/model \(model)", answer: ["say": "notice", "markdown": "x", "defaults": ["model": model, "effort": effort, "mode": mode]], control: true)
    }

    private func cards(_ steps: [Step]) -> [ChannelPanel.BotCard] {
        let read = reading(steps)
        return ChannelPanel.cards(of: read.channels[channelId]!, in: read)
    }

    // MARK: what the panel lists (bot setup design 3.5)

    func testEachBotSetUpHereIsACardWithItsFolderAndWhatItsNewThreadsStartWith() {
        let list = cards([bind(mini, "/srv/code/demo"), started(mini, "opus", "high", "normal")])
        XCTAssertEqual(list, [ChannelPanel.BotCard(bot: mini, name: "mini", folder: "/srv/code/demo", starts: "Opus 5.5 \u{B7} Effort high \u{B7} Normal", state: nil)])
    }

    func testStartsReadsNotKnownYetUntilTheBotHasSaidAndDefaultForDefault() {
        XCTAssertEqual(cards([bind(mini, "/srv/code/demo")]).first?.starts, "not known yet")
        XCTAssertEqual(cards([bind(mini, "/srv/code/demo"), started(mini, "default", "default", "plan")]).first?.starts, "Default \u{B7} Effort default \u{B7} Plan")
        XCTAssertEqual(cards([bind(mini, "/srv/code/demo"), started(mini, "retired-model", "max", "bypass")]).first?.starts, "retired-model \u{B7} Effort max \u{B7} Bypass",
                       "a model the list no longer holds shows as its value")
    }

    func testAModelTheListNoLongerHoldsIsMarkedAsAnyNameIs() {
        let stacked = "retired" + String(repeating: "\u{0301}", count: 32)
        XCTAssertEqual(cards([bind(mini, "/srv/code/demo"), started(mini, stacked, "max", "bypass")]).first?.starts,
                       "retired" + String(repeating: "\u{0301}", count: 30) + "[U+0301][+1 more] \u{B7} Effort max \u{B7} Bypass", "the fallback goes through the stack limit too")
    }

    /// #298: the folder is monospace text, so the card draws a hidden code point as its number as on the approval card (`shown`), and a stack of marks stops at the 30th; the folder the card holds
    /// stays as the bot wrote it, and the effort the bot wrote is prose.
    func testTheFolderAndTheEffortAreMarkedAsTheOtherFieldsAre() {
        let stacked = String(repeating: "\u{0301}", count: 32)
        let written = String(repeating: "\u{0301}", count: 30) + "[U+0301][+1 more]"
        let card = cards([bind(mini, "/srv/e\(stacked)/a\u{200B}b\u{202E}c"), started(mini, "opus", "high" + stacked, "normal")]).first
        XCTAssertEqual(card?.folder, "/srv/e\(stacked)/a\u{200B}b\u{202E}c", "the folder held is as the bot wrote it")
        XCTAssertEqual(card?.shownFolder, "/srv/e\(written)/a[U+200B]b[U+202E]c", "the folder drawn: stack limit, a hidden code point and a direction override")
        XCTAssertEqual(card?.starts, "Opus 5.5 \u{B7} Effort high\(written) \u{B7} Normal", "the effort")
    }

    func testEachStateOtherThanUsableHasItsLineAndUsableHasNone() throws {
        let words: [(String, String?)] = [
            ("usable", nil),
            ("untrusted", "Not trusted in Claude Code: open the folder in Claude Code once and accept the trust prompt"),
            ("missing", "The folder is missing"),
            ("unreadable", "The folder cannot be read"),
        ]
        for (state, line) in words {
            XCTAssertEqual(try XCTUnwrap(cards([bind(mini, "/srv/code/demo", state)]).first).state, line, state)
        }
    }

    func testTwoBotsAreTwoCardsInTheOrderOfTheirNamesAndAFolderIsEachBotsOwn() {
        let list = cards([bind(pico, "/srv/code/web"), bind(mini, "/srv/code/api"), started(pico, "opus", "low", "plan")])
        XCTAssertEqual(list.map(\.name), ["mini", "pico"])
        XCTAssertEqual(list.map(\.folder), ["/srv/code/api", "/srv/code/web"])
        XCTAssertEqual(list.map(\.starts), ["not known yet", "Opus 5.5 \u{B7} Effort low \u{B7} Plan"])
    }

    func testTheNewerAnswerOfABotReplacesTheOlderAndARefusalKeepsTheFolderThatStays() {
        XCTAssertEqual(cards([bind(mini, "/srv/code/a"), bind(mini, "/srv/code/b", "missing")]).map(\.folder), ["/srv/code/b"])
        let refused = Step(bot: mini, text: "/bind /elsewhere", answer: answer("/srv/code/a", "usable", applied: false, "Not allowed."), control: true)
        XCTAssertEqual(cards([bind(mini, "/srv/code/a"), refused]).map(\.folder), ["/srv/code/a"], "the folder that stays")
        XCTAssertEqual(cards([refused]).count, 1, "a refusal that carries a stored folder is a card")
    }

    /// `read` with the kind 8 `mini` wrote at `position`: the last folder, usable, and the flag when `unbound`.
    private func stated(_ read: ReadingModel, at position: Int, unbound: Bool, github: Bool = false, bot: Data? = nil) -> ReadingModel {
        var m = read
        m.setOwnBots([mini, pico])
        var content: [String: Any] = ["folder": "/srv/code/demo", "state": "usable", "defaults": ["model": "opus", "effort": "high", "mode": "normal"], "working": []]
        if unbound { content["unbound"] = true }
        if github { content["github"] = true }
        m.take(view: .object([
            "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(channelId), "sender": .bytes(bot ?? mini),
            "name": .bytes(Data(repeating: UInt8(position), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_763_700_000_000.0),
            "kind": .number(8), "to": .null, "blobs": .array([]), "files": .array([]), "re": .null,
            "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: content), as: UTF8.self)), "again": .bool(false),
        ]))
        return m
    }

    /// A bot whose folder was removed keeps its card, with its last folder, and `No folder` in place of the bind check's word; a later state or answer binds it again.
    func testABotWhoseFolderWasRemovedKeepsItsCardWithNoFolderInPlaceOfTheStateWord() throws {
        let removed = stated(reading([bind(mini, "/srv/code/demo")]), at: 100, unbound: true)
        let list = ChannelPanel.cards(of: try XCTUnwrap(removed.channels[channelId]), in: removed)
        XCTAssertEqual(list, [ChannelPanel.BotCard(bot: mini, name: "mini", folder: "/srv/code/demo", starts: "Opus 5.5 \u{B7} Effort high \u{B7} Normal", state: "No folder")])
        let bound = stated(reading([bind(mini, "/srv/code/demo")]), at: 100, unbound: false)
        XCTAssertNil(ChannelPanel.cards(of: try XCTUnwrap(bound.channels[channelId]), in: bound).first?.state)
    }

    /// The GitHub panel is offered when its setting is on and the bot the panel would ask says its folder has a GitHub remote: the open thread's, else the channel's first card.
    func testTheGithubPanelIsOfferedOnlyWithTheSettingOnAndTheAskedBotsFlag() throws {
        let hello = Step(bot: pico, text: "hello", answer: ["say": "notice", "markdown": "Hi."])
        func offered(_ read: ReadingModel, setting: Bool = true, thread: Bool = false) throws -> Bool {
            let channel = try XCTUnwrap(read.channels[channelId])
            let open = thread ? try XCTUnwrap(channel.threads.values.first { $0.bot == pico }) : nil
            return SidePanel.githubOffered(setting: setting, channel: channel, openThread: open, in: read)
        }
        let answered = reading([bind(mini, "/srv/code/api"), bind(pico, "/srv/code/web"), hello])
        XCTAssertFalse(try offered(answered), "no state yet, or a bot that never writes the field: no tab")
        let both = stated(stated(answered, at: 100, unbound: false, github: true), at: 101, unbound: false, bot: pico)
        XCTAssertTrue(try offered(both), "the channel's first card is mini's, which says yes")
        XCTAssertFalse(try offered(both, setting: false), "the setting off wins")
        XCTAssertFalse(try offered(both, thread: true), "a thread of pico's asks pico, which says no")
        let picoYes = stated(both, at: 102, unbound: false, github: true, bot: pico)
        XCTAssertTrue(try offered(picoYes, thread: true))
        let lost = stated(picoYes, at: 103, unbound: false)
        XCTAssertFalse(try offered(stated(lost, at: 104, unbound: false, bot: pico), thread: true), "the flag gone from the state: the tab goes")
    }

    func testABotThatNeverAnsweredABindIsNoCardAndNeitherIsThePromptsBot() {
        let plain = Step(bot: mini, text: "hello", answer: ["say": "notice", "markdown": "Hi."])
        XCTAssertEqual(cards([plain]), [], "the prompt's bot is no card: the list comes from `bound`")
        XCTAssertEqual(cards([plain, bind(pico, "/srv/code/web")]).map(\.name), ["pico"])
        XCTAssertEqual(cards([Step(bot: mini, text: "/bind /srv/code/a", answer: ["say": "notice", "markdown": "Bound."], control: true)]), [], "an older bot's answer has no field")
    }

    func testTheEmptyStateAndTheFooterAreThePlannedWords() {
        XCTAssertEqual(ChannelPanel.emptyLine, "No bot is set up here. Mention one in the channel to set it up.")
        XCTAssertEqual(ChannelPanel.footer, "Mention another bot in the channel to add it. Changes apply to new threads; threads already open keep what they use.")
    }

    /// The composers of the model under test: the model holds them weakly, as the app's pairing model keeps them.
    private var composers: Composers?

    /// A channels model over composers that share an empty reading, with the bot as an active device.
    private func channelsWithComposers(faulted: Bool = false) -> ChannelsModel {
        var state = ChannelsState()
        if faulted { state.faulted = [channelId] }
        let channels = ChannelsModel(state: state, devices: devices())
        composers = Composers(conversation: ConversationModel(), devices: devices()) { _, _ in .ended }
        channels.composers = composers
        channels.present = {}
        return channels
    }

    func testChangeMovesThePanelToTheSetupWindowInOneStepInTheSameWindow() {
        let channels = channelsWithComposers()
        var shown = 0
        channels.present = { shown += 1 }
        channels.openSettings(channel: channelId)
        XCTAssertEqual(shown, 1)
        XCTAssertTrue(channels.openSetup(channel: channelId, bot: bot, mode: .change))
        XCTAssertEqual(channels.sheet, .setup(channel: channelId, bot: bot, mode: .change))
        XCTAssertEqual(channels.setup?.bot, bot)
        XCTAssertEqual(shown, 2, "the same window is brought forward, not a second one")
    }

    func testALateCloseEndsNothingNewerAndChangeIsTheSameShowing() {
        let channels = channelsWithComposers()
        channels.openSettings(channel: channelId)
        let first = channels.epoch
        channels.openSetup(channel: channelId, bot: bot, mode: .change)
        XCTAssertEqual(channels.epoch, first)
        channels.close()
        channels.openNew()
        channels.close(ifEpoch: first)
        XCTAssertEqual(channels.sheet, .create)
        channels.close(ifEpoch: channels.epoch)
        XCTAssertNil(channels.sheet)
    }

    func testChangeOpensNothingFromAnotherFormAndNothingForAFaultedChannel() {
        let channels = channelsWithComposers()
        channels.openNew()
        XCTAssertFalse(channels.openSetup(channel: channelId, bot: bot, mode: .change))
        XCTAssertEqual(channels.sheet, .create)
        let faulted = channelsWithComposers(faulted: true)
        faulted.openSettings(channel: channelId)
        XCTAssertFalse(faulted.openSetup(channel: channelId, bot: bot, mode: .change))
        XCTAssertEqual(faulted.sheet, .settings(channel: channelId), "the panel stays")
        let other = channelsWithComposers()
        other.openSettings(channel: Data(repeating: 0x40, count: 32))
        XCTAssertFalse(other.openSetup(channel: channelId, bot: bot, mode: .change), "the panel of another channel is not this one's")
    }

    func testChangeIsOfferedForAnActiveBotOfAChannelThatTakesASend() {
        let channels = channelsWithComposers()
        XCTAssertTrue(channels.canChange(channel: channelId, bot: bot))
        XCTAssertFalse(channels.canChange(channel: channelId, bot: Self.id(9)), "a removed bot's card stays, with no Change…")
        XCTAssertFalse(channelsWithComposers(faulted: true).canChange(channel: channelId, bot: bot))
        XCTAssertFalse(ChannelsModel(devices: devices()).canChange(channel: channelId, bot: bot), "no composers yet")
    }

    func testResetEndsTheSetupWindow() {
        let channels = channelsWithComposers()
        channels.openSettings(channel: channelId)
        channels.openSetup(channel: channelId, bot: bot, mode: .change)
        channels.reset()
        XCTAssertNil(channels.sheet)
        XCTAssertNil(channels.setup)
    }
}
