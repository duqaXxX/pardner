// A bind answer per bot and the hidden control `/bind` (bot setup design 3.3 and 3.4): the reading keeps one answer for each bot of a channel, reads
// the answer to a control `/bind` without drawing it, and counts `/bind` as no word of the defaults. Also the `.naming` body of the name kinds (3.8).
@testable import Conversation
import Foundation
import ProtocolHost
import XCTest

final class BindControlTests: XCTestCase {
    private let other = Data(repeating: 5, count: 32)

    private func answer(_ w: inout World, to prompt: MessageRef, from sender: Data? = nil, folder: String = "/srv/code/demo", state: String = "usable", applied: Bool? = true,
                        markdown: String = "Bound this channel to `/srv/code/demo`.") {
        var bind: [String: Any] = ["folder": folder, "state": state]
        if let applied { bind["applied"] = applied }
        w.deliver(kind: 1, from: sender ?? w.bot, json: ["say": "notice", "markdown": markdown, "bind": bind], re: prompt)
    }

    @discardableResult
    private func control(_ w: inout World, _ text: String = "/bind /srv/code/demo", to bot: Data? = nil) -> MessageRef {
        w.deliver(kind: 2, from: w.alice, json: ["text": text, "control": true], to: bot ?? w.bot)
    }

    // MARK: one answer for each bot

    func testEachBotOfAChannelKeepsItsOwnBindAnswer() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        answer(&w, to: control(&w))
        answer(&w, to: control(&w, "/bind /srv/code/other", to: other), from: other, folder: "/srv/code/other", state: "missing")
        XCTAssertEqual(w.c.bound[w.bot]?.bind, Bind(folder: "/srv/code/demo", state: .usable, applied: true))
        XCTAssertEqual(w.c.bound[other]?.bind, Bind(folder: "/srv/code/other", state: .missing, applied: true))
        XCTAssertEqual(w.c.bound[other]?.bot, other)
        XCTAssertEqual(Set(w.c.bound.keys), [w.bot, other])
    }

    func testAVisiblePromptsAnswerIsKeptUnderTheBotThatWroteIt() {
        var w = World()
        let root = w.deliver(kind: 2, from: w.alice, json: ["text": "/bind /srv/code/demo"], to: w.bot)
        answer(&w, to: root)
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/demo")
        XCTAssertEqual(w.c.bound.count, 1)
        XCTAssertEqual(w.c.timeline, [], "hidden as before")
    }

    func testANewerAnswerOfTheSameBotReplacesItsOlderOneAndLeavesTheOthers() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        answer(&w, to: control(&w))
        answer(&w, to: control(&w, "/bind /srv/code/b", to: other), from: other, folder: "/srv/code/b")
        answer(&w, to: control(&w, "/bind /srv/code/c"), folder: "/srv/code/c")
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/c")
        XCTAssertEqual(w.c.bound[other]?.bind.folder, "/srv/code/b")
    }

    // MARK: the hidden control /bind

    func testTheAnswerToAControlBindIsReadAndNotDrawnAndNorIsThePrompt() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        answer(&w, to: control(&w))
        XCTAssertEqual(w.c.bound[w.bot]?.text, "Bound this channel to `/srv/code/demo`.")
        XCTAssertEqual(w.c.timeline, [], "neither the word nor its answer is a row")
        XCTAssertTrue(w.c.threads.isEmpty)
    }

    func testAnAnswerWithNoBindFieldIsDrawnAsARefusedWordAndChangesNothing() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let word = control(&w)
        w.deliver(kind: 1, from: w.bot, json: ["say": "notice", "markdown": "That folder is not under the allowed root."], re: word)
        XCTAssertTrue(w.c.bound.isEmpty)
        XCTAssertEqual(w.c.timeline.count, 1, "the refusal stands in the channel")
    }

    func testARefusalCarryingTheFolderIsDrawnAndStillBound() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        answer(&w, to: control(&w), folder: "/srv/code/old", applied: false, markdown: "That folder is not under the allowed root.")
        XCTAssertEqual(w.c.bound[w.bot]?.bind, Bind(folder: "/srv/code/old", state: .usable, applied: false), "the folder it carries is still read")
        XCTAssertEqual(w.c.timeline.count, 1, "applied false is a refused word: drawn")
    }

    func testAnAnswerWithNoAppliedFromAnOlderBotIsDrawnAndStillBound() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        answer(&w, to: control(&w), applied: nil)
        XCTAssertEqual(w.c.bound[w.bot]?.bind.folder, "/srv/code/demo")
        XCTAssertEqual(w.c.timeline.count, 1, "no applied is no confirmation")
    }

    func testAnAppliedAnswerOfAFolderThatIsNotUsableIsDrawnAndStillBound() {
        for state in ["untrusted", "missing", "unreadable"] {
            var w = World()
            w.conversation.setOwnDevices([w.alice])
            answer(&w, to: control(&w), state: state, applied: true)
            XCTAssertEqual(w.c.bound[w.bot]?.bind.state, Bind.State(rawValue: state), state)
            XCTAssertEqual(w.c.timeline.count, 1, "\(state): drawn")
        }
    }

    func testAnAppliedUsableAnswerHasNoRowAtAll() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        answer(&w, to: control(&w), applied: true)
        XCTAssertEqual(w.c.timeline, [])
    }

    // The bot writes one text for the whole answer; only one over 64 KiB is cut into texts of the same `re`, the field on the first alone.
    func testTheLaterPiecesOfAHiddenAnswerAreHiddenWithIt() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let word = control(&w)
        answer(&w, to: word)
        w.deliver(kind: 1, from: w.bot, json: ["say": "notice", "markdown": "more of the same text"], re: word)
        XCTAssertEqual(w.c.timeline, [])
        w.deliver(kind: 1, from: other, json: ["say": "notice", "markdown": "another bot's line"], re: word)
        XCTAssertEqual(w.c.timeline.count, 1, "only the bot the word went to has its pieces hidden")
    }

    func testTheLaterPiecesOfADrawnAnswerAreDrawn() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let word = control(&w)
        answer(&w, to: word, applied: false)
        w.deliver(kind: 1, from: w.bot, json: ["say": "notice", "markdown": "more of the same text"], re: word)
        XCTAssertEqual(w.c.timeline.count, 2)
    }

    func testOnlyTheBotTheControlWentToAnswersIt() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        answer(&w, to: control(&w), from: other)
        XCTAssertTrue(w.c.bound.isEmpty, "another bot's field answers no one's word")
        XCTAssertEqual(w.c.timeline.count, 1, "it is drawn as any notice")
    }

    func testABindIsNoWordOfTheDefaults() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        let bind = control(&w)
        let model = w.deliver(kind: 2, from: w.alice, json: ["text": "/model opus", "control": true], to: w.bot)
        XCTAssertEqual(w.c.defaultsUnanswered(by: w.bot), [model.name], "/bind is never counted: the flow waits for its answer by `re`")
        answer(&w, to: bind)
        XCTAssertEqual(w.c.defaultsAnswered, [], "and its answer answers no word of the defaults")
        XCTAssertNil(w.c.defaults[w.bot])
    }

    func testABindAnswerCarriesAppliedFromTheBot() {
        var w = World()
        w.conversation.setOwnDevices([w.alice])
        answer(&w, to: control(&w), applied: false)
        XCTAssertEqual(w.c.bound[w.bot]?.bind.applied, false)
        answer(&w, to: control(&w), applied: nil)
        XCTAssertNil(w.c.bound[w.bot]?.bind.applied, "an older bot writes none")
    }

    // MARK: the words

    func testTheWordTestAcceptsBindWithItsPathBlanksIncluded() {
        for path in ["/srv/code/demo", "/srv/my work/café #2", "./ lead", "trail /", "~/work", " padded "] {
            XCTAssertTrue(ControlPrompt.holds(["control": true, "text": "/bind \(path)"]), path)
        }
        XCTAssertTrue(ControlPrompt.isBind("/bind a b  c"), "the path is everything after the first space")
    }

    func testTheWordTestRefusesABindWithNoPathOrAnotherSpelling() {
        for text in ["/bind", "/bind ", "/bind    ", "/bind\t", "/binds /x", "bind /x", " /bind /x", "/BIND /x"] {
            XCTAssertFalse(ControlPrompt.holds(["control": true, "text": text]), text)
        }
        XCTAssertFalse(ControlPrompt.holds(["text": "/bind /x"]), "a typed word has no flag")
        XCTAssertFalse(ControlPrompt.holds(["control": 1, "text": "/bind /x"]), "the flag is a JSON boolean")
    }

    func testBindChangesNoSetting() {
        XCTAssertFalse(ControlPrompt.changesSettings("/bind /x"))
        XCTAssertFalse(ControlPrompt.changesSettings("/stop"))
        XCTAssertTrue(ControlPrompt.changesSettings("/model opus"))
        XCTAssertFalse(ControlPrompt.hidesAnswer("/bind /x"), "the answer is read by its own branch")
    }

    // MARK: kinds 14 to 17 (3.8)

    func testEveryNameKindOpensAsANamingBodyAndIsNeverARow() {
        for kind in 14...17 {
            var w = World()
            w.deliver(kind: kind, from: w.alice, json: kind == 17 ? ["sections": []] : ["name": "docs"])
            XCTAssertEqual(w.c.messages.last?.body, .naming, "kind \(kind)")
            XCTAssertEqual(w.c.timeline, [], "kind \(kind) is no row of the channel")
            XCTAssertTrue(w.c.threads.isEmpty, "kind \(kind)")
        }
    }

    func testANameKindThatDidNotOpenIsStillUnreadable() {
        var w = World()
        w.deliver(kind: 14, from: w.alice, json: nil)
        XCTAssertEqual(w.c.messages.last?.body, .unreadable)
        let next = w.deliver(kind: 18, from: w.alice, json: ["name": "x"])
        XCTAssertEqual(w.c.messages.last?.ref, next)
        XCTAssertEqual(w.c.messages.last?.body, .unreadable, "a kind past 17 is not a name")
    }
}
