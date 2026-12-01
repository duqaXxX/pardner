// What the app reads of the session settings (session settings design 3.3 and 3.5): the `defaults` and `settings` fields of the bot's lines by the
// fixtures the bot's tests share, the bot's model list, and how the reading takes the words the app's controls send and the bot's answers to them.
import Conversation
import Foundation
import ProtocolHost
import XCTest

final class SessionSettingsTests: XCTestCase {
    private static func fixture(_ name: String) throws -> [[String: Any]] {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("test/protocol/content-vectors/\(name).json")
        let file = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any])
        return try XCTUnwrap(file["cases"] as? [[String: Any]])
    }

    private func message(_ content: Any) throws -> Message {
        let text = String(decoding: try JSONSerialization.data(withJSONObject: content), as: UTF8.self)
        return try XCTUnwrap(Message(view: .object([
            "do": .string("message"), "position": .number(1), "channel": .bytes(Data(repeating: 1, count: 32)), "sender": .bytes(Data(repeating: 3, count: 32)),
            "name": .bytes(Data(repeating: 4, count: 16)), "time": .number(1_700_000_000_000), "kind": .number(1), "text": .string(text),
        ])))
    }

    private func fields(_ choice: SessionChoice?) -> [String: String]? {
        choice.map { ["model": $0.model, "effort": $0.effort, "mode": $0.mode.rawValue] }
    }

    func testEveryCaseOfTheSharedDefaultsFixtureReadsAsItSays() throws {
        let cases = try Self.fixture("defaults-content")
        XCTAssertGreaterThanOrEqual(cases.count, 8)
        for c in cases {
            let read = try message(c["content"] as Any)
            XCTAssertEqual(fields(read.defaults), c["defaults"] as? [String: String], c["name"] as? String ?? "?")
            XCTAssertNil(read.settings)
        }
    }

    func testEveryCaseOfTheSharedThreadSettingsFixtureReadsAsItSays() throws {
        let cases = try Self.fixture("thread-settings-content")
        XCTAssertGreaterThanOrEqual(cases.count, 9)
        for c in cases {
            let read = try message(c["content"] as Any)
            let expected = c["settings"] as? [String: Any]
            XCTAssertEqual(read.settings.map { ["model": $0.choice.model, "effort": $0.choice.effort, "mode": $0.choice.mode.rawValue, "bypass": $0.bypass] as NSDictionary },
                           expected.map { $0 as NSDictionary }, c["name"] as? String ?? "?")
        }
    }

    func testAProfileCarriesItsModelListAndAnEntryThatDoesNotReadIsLeftOut() {
        var m = ReadingModel()
        let bot = Data(repeating: 3, count: 32)
        let entries: [HostValue] = [
            .object(["value": .string("default"), "name": .string("Default (recommended)"), "effort": .array([.string("low"), .string("high")]), "default": .bool(true)]),
            .object(["value": .string("haiku"), "name": .string("Haiku")]),
            .object(["value": .string("two words"), "name": .string("Not a value")]),
            .object(["name": .string("No value")]),
        ]
        m.take(profile: .object(["bot": .bytes(bot), "profile": .object(["name": .string("mini"), "models": .array(entries)])]))
        XCTAssertEqual(m.profiles[bot]?.models.map(\.value), ["default", "haiku"])
        XCTAssertEqual(m.profiles[bot]?.models.first?.effort, ["low", "high"])
        m.take(profile: .object(["bot": .bytes(bot), "profile": .object(["name": .string("mini")])]))
        XCTAssertEqual(m.profiles[bot]?.models, [], "a profile with no list holds none")
    }

    // MARK: the options

    private let list = [
        ProfileModel(value: "default", name: "Default (recommended)", effort: ["low", "high"]),
        ProfileModel(value: "haiku", name: "Haiku"),
        ProfileModel(value: "opus", name: "Opus 5.5", effort: ["low"]),
        ProfileModel(value: "opus", name: "Opus again"),
    ]

    func testWithNoModelListThePickersOfferDefaultAndWhatTheSessionRuns() {
        let none = SessionOptions(models: [])
        XCTAssertEqual(none.models(including: "default").map(\.value), ["default"])
        XCTAssertEqual(none.models(including: "opus").map(\.value), ["default", "opus"], "a value the list lacks is shown, never another")
        XCTAssertEqual(none.efforts(for: "default", including: "high")?.map(\.value), ["default", "high"])
        let kept = SessionChoice(model: "opus", effort: "high", mode: .plan)
        XCTAssertEqual(none.settled(kept), kept, "with no list nothing is known to be wrong")
    }

    func testTheListsFirstEntryOfAValueWinsAndAModelWithNoEffortOffersNone() {
        let options = SessionOptions(models: list)
        XCTAssertEqual(options.models(including: "default").map(\.name), ["Default (recommended)", "Haiku", "Opus 5.5"])
        XCTAssertEqual(options.efforts(for: "default", including: "default")?.map(\.value), ["default", "low", "high"])
        XCTAssertNil(options.efforts(for: "haiku", including: "default"), "a model of the list with no levels takes no effort")
        XCTAssertEqual(options.efforts(for: "gone", including: "default")?.map(\.value), ["default"], "a model the list no longer holds")
    }

    func testAnEffortTheNewModelDoesNotTakeGoesBackToDefault() {
        let options = SessionOptions(models: list)
        XCTAssertEqual(options.settled(SessionChoice(model: "opus", effort: "high", mode: .plan)), SessionChoice(model: "opus", effort: "default", mode: .plan))
        XCTAssertEqual(options.settled(SessionChoice(model: "opus", effort: "low", mode: .normal)).effort, "low")
        XCTAssertEqual(options.settled(SessionChoice(model: "haiku", effort: "low", mode: .normal)).effort, "default")
    }

    func testTheWordThatLeavesAModeEndsThatModeAndOnlyThatOne() {
        func word(_ new: SessionMode, _ current: SessionMode, stored: Bool = false) -> String? { SessionWord.mode(to: new, from: current, bypassStored: stored) }
        XCTAssertEqual(word(.plan, .normal), "/plan on")
        XCTAssertEqual(word(.bypass, .plan, stored: true), "/bypass on")
        XCTAssertEqual(word(.normal, .bypass, stored: true), "/bypass off")
        XCTAssertEqual(word(.normal, .plan), "/plan off")
        XCTAssertEqual(word(.normal, .plan, stored: true), "/bypass off", "`/plan off` alone would return to the stored bypass")
        XCTAssertNil(word(.plan, .plan))
        XCTAssertEqual(SessionWord.model("opus"), "/model opus")
        XCTAssertEqual(SessionWord.effort("default"), "/effort default")
    }

    // MARK: what the reading does with the words and the answers

    private func notice(_ w: inout World, re: MessageRef, from sender: Data? = nil, markdown: String = "New threads here start with Opus 5.5 · effort high · plan.",
                        defaults: [String: String]? = ["model": "opus", "effort": "high", "mode": "plan"]) {
        var json: [String: Any] = ["say": "notice", "markdown": markdown]
        if let defaults { json["defaults"] = defaults }
        w.deliver(kind: 1, from: sender ?? w.bot, json: json, re: re)
    }

    func testAWordAtTheTopOfTheChannelAndTheBotsConfirmationAreNotDrawnAndTheDefaultsFollow() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let word = w.deliver(kind: 2, from: w.alice, json: ["text": "/model opus", "control": true], to: w.bot)
        w.deliver(kind: 3, from: w.bot, json: [:], re: word)
        notice(&w, re: word)
        XCTAssertEqual(w.c.defaults[w.bot], SessionChoice(model: "opus", effort: "high", mode: .plan))
        XCTAssertEqual(w.c.timeline, [], "neither the word nor its confirmation is a row")
        XCTAssertTrue(w.c.threads.isEmpty)
        let next = w.deliver(kind: 2, from: w.alice, json: ["text": "/plan off", "control": true], to: w.bot)
        notice(&w, re: next, defaults: ["model": "opus", "effort": "high", "mode": "normal"])
        XCTAssertEqual(w.c.defaults[w.bot]?.mode, .normal, "the newest answer of the bot wins")
    }

    func testABareModelAtTheTopAsksTheDefaultsAndItsAnswerIsReadAndNotDrawn() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let ask = w.deliver(kind: 2, from: w.alice, json: ["text": "/model", "control": true], to: w.bot)
        XCTAssertEqual(w.c.defaultsAnswered, [], "not answered yet")
        notice(&w, re: ask, defaults: ["model": "default", "effort": "default", "mode": "normal"])
        XCTAssertEqual(w.c.defaults[w.bot], .initial)
        XCTAssertEqual(w.c.defaultsAnswered, [ask.name])
        XCTAssertEqual(w.c.timeline, [], "neither the question nor its answer is a row")
    }

    func testABareModelInAThreadIsNoControl() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let root = session(&w)
        let before = w.c.threads[root.hex]!.items.count
        w.deliver(kind: 2, from: w.alice, json: ["text": "/model", "control": true, "thread": root.hex], to: w.bot)
        XCTAssertEqual(w.c.threads[root.hex]?.items.count, before + 1, "the agent's own word: a prompt like any other")
        XCTAssertTrue(w.c.defaultsAnswered.isEmpty)
    }

    func testARefusalAnswersTheWordToo() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let word = w.deliver(kind: 2, from: w.alice, json: ["text": "/model opsu", "control": true], to: w.bot)
        notice(&w, re: word, markdown: "`opsu` is not one of the models listed here: default, opus.", defaults: nil)
        XCTAssertEqual(w.c.defaultsAnswered, [word.name], "answered, whatever it says")
    }

    func testAnotherBotsAnswerDoesNotAnswerTheWord() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let word = w.deliver(kind: 2, from: w.alice, json: ["text": "/model", "control": true], to: w.bot)
        notice(&w, re: word, from: Data(repeating: 5, count: 32))
        XCTAssertTrue(w.c.defaultsAnswered.isEmpty)
    }

    func testTheWordsOfTheOwnersDevicesNotYetAnsweredByABotAreItsUnanswered() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let first = w.deliver(kind: 2, from: w.alice, json: ["text": "/model opus", "control": true], to: w.bot)
        let second = w.deliver(kind: 2, from: w.alice, json: ["text": "/effort low", "control": true], to: w.bot)
        w.deliver(kind: 2, from: w.alice, json: ["text": "/stop", "control": true], to: w.bot)
        w.deliver(kind: 2, from: Data(repeating: 9, count: 32), json: ["text": "/plan on", "control": true], to: w.bot)
        XCTAssertEqual(w.c.defaultsUnanswered(by: w.bot), [first.name, second.name], "no /stop, no word of a device that is not the owner's")
        XCTAssertEqual(w.c.defaultsUnanswered(by: Data(repeating: 5, count: 32)), [])
        notice(&w, re: first, defaults: nil)
        XCTAssertEqual(w.c.defaultsUnanswered(by: w.bot), [second.name], "a refusal answers it too")
    }

    func testAWordTheBotDidNotReadOrWhoseRunWasCutIsAnsweredAndChangesNothing() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let unread = w.deliver(kind: 2, from: w.alice, json: ["text": "/model opus", "control": true], to: w.bot)
        let cut = w.deliver(kind: 2, from: w.alice, json: ["text": "/effort low", "control": true], to: w.bot)
        w.deliver(kind: 7, from: w.bot, json: [:], re: unread)
        XCTAssertEqual(w.c.defaultsUnanswered(by: w.bot), [cut.name], "a word the bot will never act on must not block the next one")
        w.deliver(kind: 3, from: w.bot, json: [:], re: cut)
        XCTAssertEqual(w.c.defaultsUnanswered(by: w.bot), [cut.name], "its start answers nothing")
        w.deliver(kind: 6, from: w.bot, json: [:], re: cut)
        XCTAssertEqual(w.c.defaultsUnanswered(by: w.bot), [], "a cut word is never answered after")
        XCTAssertTrue(w.c.defaults.isEmpty, "neither carries defaults")
    }

    func testARefusalOfAWordAtTheTopIsDrawnAndChangesNothing() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let word = w.deliver(kind: 2, from: w.alice, json: ["text": "/model opsu", "control": true], to: w.bot)
        notice(&w, re: word, markdown: "`opsu` is not one of the models listed here: default, opus.", defaults: nil)
        XCTAssertTrue(w.c.defaults.isEmpty)
        XCTAssertEqual(w.c.timeline.count, 1, "the refusal stands in the channel")
    }

    func testOnlyTheBotTheWordWentToIsReadAndTheOtherBotsAnswerIsADrawnNotice() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let other = Data(repeating: 5, count: 32)
        let word = w.deliver(kind: 2, from: w.alice, json: ["text": "/model opus", "control": true], to: w.bot)
        notice(&w, re: word, from: other)
        XCTAssertTrue(w.c.defaults.isEmpty)
        XCTAssertEqual(w.c.timeline.count, 1)
    }

    func testAWordAtTheTopFromAnotherSenderIsAPromptAndItsAnswerIsDrawnWithIt() {
        var w = World()
        let stranger = Data(repeating: 7, count: 32)
        let word = w.deliver(kind: 2, from: stranger, json: ["text": "/model opus", "control": true], to: w.bot)
        notice(&w, re: word, defaults: nil)
        XCTAssertEqual(w.c.timeline, [10], "a control counts only from the person's own devices")
        XCTAssertEqual(w.c.threads[word.hex]?.items.count, 1)
    }

    func testTheDefaultsAreNilUntilAnAnswerAndTheSecondChannelHasItsOwn() {
        var w = World()
        w.deliver(kind: 1, from: w.alice, json: ["markdown": "hello"])
        XCTAssertTrue(w.c.defaults.isEmpty, "until an answer")
    }

    func testTwoBotsOfAChannelKeepTheirOwnDefaults() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let other = Data(repeating: 5, count: 32)
        let first = w.deliver(kind: 2, from: w.alice, json: ["text": "/model opus", "control": true], to: w.bot)
        notice(&w, re: first)
        let second = w.deliver(kind: 2, from: w.alice, json: ["text": "/model haiku", "control": true], to: other)
        notice(&w, re: second, from: other, defaults: ["model": "haiku", "effort": "default", "mode": "normal"])
        XCTAssertEqual(w.c.defaults[w.bot], SessionChoice(model: "opus", effort: "high", mode: .plan), "the other bot's answer left this one")
        XCTAssertEqual(w.c.defaults[other], SessionChoice(model: "haiku", effort: "default", mode: .normal))
        let typed = w.deliver(kind: 2, from: w.alice, json: ["text": "/effort low"], to: other)
        notice(&w, re: typed, from: other, defaults: ["model": "haiku", "effort": "low", "mode": "normal"])
        XCTAssertEqual(w.c.defaults[other]?.effort, "low", "a word typed by hand moves the defaults of the bot it went to")
        XCTAssertEqual(w.c.defaults[w.bot]?.effort, "high")
    }

    func testAWordTypedByHandToABotMovesTheDefaultsToo() {
        var w = World()
        let typed = w.deliver(kind: 2, from: w.alice, json: ["text": "/effort high"], to: w.bot)
        notice(&w, re: typed)
        XCTAssertEqual(w.c.defaults[w.bot]?.effort, "high")
        XCTAssertEqual(w.c.timeline, [10], "a typed word stays a message, as today")
    }

    private func session(_ w: inout World) -> MessageRef {
        let root = w.deliver(kind: 2, from: w.alice, json: ["text": "go"], to: w.bot)
        w.deliver(kind: 3, from: w.bot, json: [:], re: root)
        return root
    }

    private func tell(_ w: inout World, _ root: MessageRef, _ markdown: String, settings: [String: Any]?, answers: MessageRef? = nil) {
        var json: [String: Any] = ["thread": root.hex, "say": "tell", "markdown": markdown]
        if let settings { json["settings"] = settings }
        if let answers { json["answers"] = answers.hex }
        w.deliver(kind: 1, from: w.bot, json: json)
    }

    private let opus: [String: Any] = ["model": "opus", "effort": "high", "mode": "normal", "bypass": false]

    func testTheConfirmationOfAWordTheAppSentInAThreadIsReadAndNotDrawnAndARefusalIs() {
        var w = World()
        let root = session(&w)
        let before = w.c.threads[root.hex]!.items
        let model = w.deliver(kind: 2, from: w.alice, json: ["text": "/model opus", "thread": root.hex, "control": true], to: w.bot)
        tell(&w, root, "This thread runs Opus 5.5 · effort high · normal.", settings: opus, answers: model)
        XCTAssertEqual(w.c.threads[root.hex]?.settings?.choice, SessionChoice(model: "opus", effort: "high", mode: .normal))
        XCTAssertEqual(w.c.threads[root.hex]?.items, before, "the confirmation is no row")
        let effort = w.deliver(kind: 2, from: w.alice, json: ["text": "/effort max", "thread": root.hex, "control": true], to: w.bot)
        tell(&w, root, "`max` is not a level of Opus 5.5.", settings: nil, answers: effort)
        XCTAssertEqual(w.c.threads[root.hex]?.items.count, before.count + 1, "a refusal is drawn")
        XCTAssertEqual(w.c.threads[root.hex]?.settings?.choice.effort, "high", "and changes nothing")
    }

    private func word(_ w: inout World, _ root: MessageRef, _ text: String) -> MessageRef {
        w.deliver(kind: 2, from: w.alice, json: ["text": text, "thread": root.hex, "control": true], to: w.bot)
    }

    func testALineWithNoAnswersFieldIsDrawnAndConsumesNothingWhileAWordWaits() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let root = session(&w)
        let before = w.c.threads[root.hex]!.items.count
        let sent = word(&w, root, "/model opus")
        tell(&w, root, "A stop's own line.", settings: nil)
        XCTAssertEqual(w.c.threads[root.hex]?.items.count, before + 1, "a line that names no word is drawn, as an older bot's is")
        tell(&w, root, "This thread runs Opus 5.5 · effort high · normal.", settings: opus, answers: sent)
        XCTAssertEqual(w.c.threads[root.hex]?.items.count, before + 1, "the confirmation that names the word is still hidden")
        tell(&w, root, "This thread runs Opus 5.5 · effort high · normal.", settings: opus)
        XCTAssertEqual(w.c.threads[root.hex]?.items.count, before + 2, "an older bot's confirmation is drawn")
        XCTAssertEqual(w.c.threads[root.hex]?.settings?.choice.model, "opus")
    }

    func testAWordNeverAnsweredDoesNotHideALaterLineThatAnswersAnotherMessage() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let root = session(&w)
        let before = w.c.threads[root.hex]!.items.count
        _ = word(&w, root, "/effort low")
        let second = word(&w, root, "/model opus")
        tell(&w, root, "This thread runs Opus 5.5 · effort high · normal.", settings: opus, answers: second)
        XCTAssertEqual(w.c.threads[root.hex]?.items.count, before, "the second word's confirmation is hidden")
        let typed = w.deliver(kind: 2, from: w.alice, json: ["text": "/effort high", "thread": root.hex], to: w.bot)
        tell(&w, root, "This thread runs Opus 5.5 · effort high · normal.", settings: opus, answers: typed)
        XCTAssertEqual(w.c.threads[root.hex]?.items.count, before + 2, "a typed word is a prompt of the thread, and its answer is drawn")
    }

    func testALineThatAnswersAWordButDoesNotConfirmItIsDrawn() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let root = session(&w)
        let before = w.c.threads[root.hex]!.items.count
        let bypass = word(&w, root, "/bypass on")
        tell(&w, root, "The bypass choice is stored, but the session is in standard.", settings: opus, answers: bypass)
        XCTAssertEqual(w.c.threads[root.hex]?.items.count, before + 1, "the session is in normal: the word did not take effect")
        let effort = word(&w, root, "/effort low")
        tell(&w, root, "This thread runs Opus 5.5 · effort high · normal.", settings: opus, answers: effort)
        XCTAssertEqual(w.c.threads[root.hex]?.items.count, before + 2, "a line that reports another level than the word's is drawn")
    }

    func testTheWordsAreConfirmedByWhatTheLineReports() {
        func settings(_ model: String = "opus", _ effort: String = "high", _ mode: SessionMode = .normal, bypass: Bool = false) -> ThreadSettings {
            ThreadSettingsProbe.expected(model: model, effort: effort, mode: mode, bypass: bypass)!
        }
        XCTAssertTrue(SessionWord.confirms("/model opus", by: settings()))
        XCTAssertFalse(SessionWord.confirms("/model haiku", by: settings()))
        XCTAssertTrue(SessionWord.confirms("/effort high", by: settings()))
        XCTAssertFalse(SessionWord.confirms("/effort low", by: settings()))
        XCTAssertTrue(SessionWord.confirms("/bypass on", by: settings("opus", "high", .bypass, bypass: true)))
        XCTAssertFalse(SessionWord.confirms("/bypass on", by: settings("opus", "high", .normal, bypass: true)), "stored, but not in force")
        XCTAssertTrue(SessionWord.confirms("/bypass off", by: settings()))
        XCTAssertFalse(SessionWord.confirms("/bypass off", by: settings("opus", "high", .bypass, bypass: true)))
        XCTAssertFalse(SessionWord.confirms("/bypass off", by: settings("opus", "high", .plan, bypass: true)), "plan over a stored bypass is not off")
        XCTAssertTrue(SessionWord.confirms("/plan on", by: settings("opus", "high", .plan)))
        XCTAssertFalse(SessionWord.confirms("/plan on", by: settings()))
        XCTAssertTrue(SessionWord.confirms("/plan off", by: settings("opus", "high", .bypass, bypass: true)))
        XCTAssertFalse(SessionWord.confirms("/plan off", by: settings("opus", "high", .plan)))
        XCTAssertFalse(SessionWord.confirms("/stop", by: settings()), "no other word is one that sets a value")
    }

    func testEveryCaseOfTheSharedAnswersFixtureReadsAsItSays() throws {
        let cases = try Self.fixture("thread-answers-content")
        XCTAssertGreaterThanOrEqual(cases.count, 8)
        for c in cases {
            let read = try message(c["content"] as Any)
            XCTAssertEqual(read.answers?.hex, c["answers"] as? String, c["name"] as? String ?? "?")
        }
    }

    func testAnAnswerToAWordTypedByHandIsReadAndDrawn() {
        var w = World()
        let root = session(&w)
        let before = w.c.threads[root.hex]!.items.count
        tell(&w, root, "This thread runs Opus 5.5 · effort high · normal.", settings: opus)
        XCTAssertEqual(w.c.threads[root.hex]?.items.count, before + 1)
        XCTAssertEqual(w.c.threads[root.hex]?.settings?.choice.model, "opus", "the popover follows a typed word")
    }

    func testAFooterOrLineWithNoSettingsLeavesTheLastKnownValuesAndAnotherSenderIsNotRead() {
        var w = World()
        let root = session(&w)
        tell(&w, root, "x", settings: opus)
        w.deliver(kind: 1, from: w.bot, json: ["thread": root.hex, "say": "footer", "markdown": "12s"])
        XCTAssertEqual(w.c.threads[root.hex]?.settings?.choice.model, "opus")
        let footer: [String: Any] = ["thread": root.hex, "say": "footer", "markdown": "9s", "settings": ["model": "default", "effort": "low", "mode": "bypass", "bypass": true]]
        w.deliver(kind: 1, from: w.bot, json: footer)
        XCTAssertEqual(w.c.threads[root.hex]?.settings, ThreadSettingsProbe.expected(model: "default", effort: "low", mode: .bypass, bypass: true))
        w.deliver(kind: 1, from: Data(repeating: 9, count: 32), json: ["thread": root.hex, "say": "tell", "markdown": "x", "settings": opus])
        XCTAssertEqual(w.c.threads[root.hex]?.settings?.choice.model, "default", "a line of another sender is no word of the session's bot")
    }
}

/// The value a footer's `settings` reads as, built by reading it as the app does.
private enum ThreadSettingsProbe {
    static func expected(model: String, effort: String, mode: SessionMode, bypass: Bool) -> ThreadSettings? {
        let text = String(decoding: try! JSONSerialization.data(withJSONObject: ["say": "footer", "markdown": "x", "settings": ["model": model, "effort": effort, "mode": mode.rawValue, "bypass": bypass]]), as: UTF8.self)
        return Message(view: .object(["do": .string("message"), "position": .number(1), "channel": .bytes(Data(repeating: 1, count: 32)), "sender": .bytes(Data(repeating: 3, count: 32)),
                                      "name": .bytes(Data(repeating: 4, count: 16)), "time": .number(0), "kind": .number(1), "text": .string(text)]))?.settings
    }
}
