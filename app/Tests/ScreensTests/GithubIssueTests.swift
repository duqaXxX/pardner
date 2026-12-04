// The New issue form (files and GitHub panels design, section 6, D4, D6 and D7): the request with the title, the text and the owner's name, Create off while it waits,
// the answer that opens the issue or says why not with the text kept, the panel that asks again when the bot restarted, and the deletion once read.
@testable import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class GithubIssueTests: XCTestCase {
    private let mini = FilesPanelFixture.id(2), panels = FilesPanelFixture.id(0x50)
    private static let served = ["files", "github"]
    private static let opened = FetchOutcome.file(Data(#"{"number":12,"url":"https://github.com/o/demo/issues/12"}"#.utf8))

    private func fields(_ draft: OutboxDraft) throws -> [String: Any] { try XCTUnwrap(JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any]) }

    /// The panel following the channel, with a window to open, and the form made.
    private func form(_ r: FilesPanelFixture, person: String? = "Ada Lovelace") async throws -> IssueForm {
        await r.github.follow(r.githubPlace, thread: "ab12").value
        r.github.present = {}
        if let person {
            r.conversation.apply(.names(.object(["do": .string("names"), "names": .array([.object(["kind": .number(15), "target": .bytes(FilesPanelFixture.id(9)), "name": .string(person)])])])))
        }
        r.github.newIssue()
        return try XCTUnwrap(r.github.form)
    }

    /// The request the form sent, after the panel's own `/github`.
    private func issueRequest(_ r: FilesPanelFixture) throws -> (Data, OutboxDraft, [String: Any]) {
        let (to, draft) = try XCTUnwrap(r.log.sent.last { $0.1.content.contains("\"panel\":\"issue\"") })
        return (to, draft, try fields(draft))
    }

    /// What the window's `.task(id: form.exchange.answered) { await form.settle() }` does: settles when the view appears and whenever `answered` changes, never otherwise.
    /// A hosted view does not run `.task` in this test process, so the test turns it by hand, with this one rule.
    @MainActor private final class Window {
        let form: IssueForm
        private var last: PanelExchange<IssueOpened>.Answer??
        init(_ form: IssueForm) { self.form = form }
        func turn() async {
            let now = form.exchange.answered
            guard last == nil || last! != now else { return }
            last = .some(now)
            await form.settle()
        }
    }

    // MARK: the window

    func testTheFormOpensOnceForTheChannelAndAnotherPressBringsItForward() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        var presented = 0
        await r.github.follow(r.githubPlace).value
        r.github.present = { presented += 1 }
        r.github.newIssue()
        let first = try XCTUnwrap(r.github.form)
        r.github.newIssue()
        XCTAssertTrue(r.github.form === first, "one form: what was typed stays")
        XCTAssertEqual(presented, 2, "and the window comes to the front")
        XCTAssertEqual(r.github.epoch, 1)
    }

    func testNoFormOpensForABotThatDoesNotServeGithubOrWithTheSettingOffOrWithNoWindow() async {
        let plain = FilesPanelFixture(panelsServed: ["files"])
        plain.github.present = {}
        plain.github.follow(plain.githubPlace)
        plain.github.newIssue()
        XCTAssertNil(plain.github.form, "an old bot")
        let off = FilesPanelFixture(panelsServed: Self.served)
        off.github.present = {}
        off.github.follow(off.githubPlace)
        off.setting.on = false
        off.github.newIssue()
        XCTAssertNil(off.github.form, "the panel is off")
        let none = FilesPanelFixture(panelsServed: Self.served)
        none.github.follow(none.githubPlace)
        none.github.newIssue()
        XCTAssertNil(none.github.form, "no window to show it")
        let nowhere = FilesPanelFixture(panelsServed: Self.served)
        nowhere.github.present = {}
        nowhere.github.newIssue()
        XCTAssertNil(nowhere.github.form, "no place")
    }

    func testTheFormNamesTheRepositoryItWasOpenedFor() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        r.log.blobs = [FilesPanelFixture.githubBlob()]
        await r.github.follow(r.githubPlace).value
        r.answer(panel: "github")
        await r.github.settleAnswered()
        r.github.present = {}
        r.github.newIssue()
        XCTAssertEqual(try XCTUnwrap(r.github.form).repository, "o/demo")
        let unread = FilesPanelFixture(panelsServed: Self.served)
        let blank = try await form(unread)
        XCTAssertNil(blank.repository, "no lists read yet: the form says the channel's repository")
    }

    func testAStaleCloseNeverEndsANewerForm() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        _ = try await form(r)
        let shown = r.github.epoch
        r.github.closeIssue()
        XCTAssertNil(r.github.form)
        r.github.newIssue()
        XCTAssertEqual(r.github.epoch, shown + 1)
        r.github.closeIssue(ifEpoch: shown)
        XCTAssertNotNil(r.github.form, "the first window's close arrives late")
        r.github.closeIssue(ifEpoch: shown + 1)
        XCTAssertNil(r.github.form)
    }

    // MARK: the request

    func testCreateSendsAHiddenIssueRequestWithTheTitleTheTextAndTheOwnersName() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r)
        f.title = "  Crash on an empty file \n"
        f.text = "Steps:\n\n1. Open it \u{1F600} caf\u{E9}"
        f.create()
        await r.until("the request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue\"") } }
        let (to, draft, body) = try issueRequest(r)
        XCTAssertEqual(to, panels, "through the Panels channel")
        XCTAssertEqual([draft.kind, draft.to == mini ? 1 : 0], [2, 1])
        XCTAssertEqual(body["text"] as? String, "/issue")
        XCTAssertEqual(body["open"] as? Bool, true)
        XCTAssertEqual(body["title"] as? String, "Crash on an empty file", "the title without its blanks")
        XCTAssertEqual(body["body"] as? String, "Steps:\n\n1. Open it \u{1F600} caf\u{E9}", "the text as typed")
        XCTAssertEqual(body["by"] as? String, "Ada Lovelace", "D7: the owner's person name")
        XCTAssertEqual(body["about"] as? [String: String], ["channel": String(repeating: "3f", count: 32)])
        XCTAssertNil(draft.thread)
        XCTAssertEqual(f.phase, .waiting)
    }

    func testWithNoPersonNameNoByIsSent() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r, person: nil)
        f.title = "T"
        f.create()
        await r.until("the request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue\"") } }
        let (_, _, body) = try issueRequest(r)
        XCTAssertNil(body["by"], "none to name")
        XCTAssertEqual(body["body"] as? String, "", "an empty text is sent as it is")
        let blank = FilesPanelFixture(panelsServed: Self.served)
        let g = try await form(blank, person: "")
        XCTAssertNil(g.fields["by"], "a name of no letters is none")
    }

    func testCreateIsOffForABlankTitleAndWhileTheRequestWaitsAndOnceOpened() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r)
        XCTAssertFalse(f.canCreate, "no title")
        f.title = " \n\t "
        XCTAssertFalse(f.canCreate, "blanks are no title")
        f.create()
        XCTAssertTrue(r.log.sent.filter { $0.1.content.contains("\"panel\":\"issue\"") }.isEmpty, "nothing is sent for a title of blanks")
        f.title = "T"
        XCTAssertTrue(f.canCreate)
        f.create()
        XCTAssertFalse(f.canCreate, "waiting for the answer: a second press makes no second issue")
        f.create()
        await r.until("the request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue\"") } }
        XCTAssertEqual(r.log.sent.filter { $0.1.content.contains("\"panel\":\"issue\"") }.count, 1)
    }

    func testATextPastWhatOneMessageHoldsIsRefusedWithTheTextKept() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r)
        f.title = "T"
        f.text = String(repeating: "a", count: ComposerModel.sizeLimit)
        f.create()
        XCTAssertEqual(f.phase, .refused(IssueWords.tooLong))
        XCTAssertEqual(f.text.count, ComposerModel.sizeLimit, "kept")
        XCTAssertTrue(f.canCreate)
        XCTAssertTrue(r.log.sent.filter { $0.1.content.contains("\"panel\":\"issue\"") }.isEmpty)
        f.text = String(repeating: "a", count: 1000)
        f.create()
        XCTAssertEqual(f.phase, .waiting, "one past the limit was refused, a text under it goes")
    }

    // MARK: the answer

    func testTheAnswerOpensTheIssueAndThePanelAsksAgainAndTheMessagesAreDeleted() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r)
        f.title = "T"
        f.create()
        await r.until("the request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue\"") } }
        let before = r.log.sent.count
        let prompt = r.answer(request: r.log.sent.count, panel: "issue")
        r.log.blobs = [Self.opened]
        XCTAssertNotNil(f.exchange.answered)
        await f.settle()
        XCTAssertEqual(f.phase, .opened(number: 12, url: "https://github.com/o/demo/issues/12"))
        XCTAssertFalse(f.canCreate, "it is done")
        await r.until("the panel asks again") { r.log.sent.count > before && r.log.sent.last?.1.content.contains("\"panel\":\"github\"") == true }
        await r.until("the deletion") { !r.log.deleted.isEmpty }
        XCTAssertEqual(r.log.deleted.last?.1.first, prompt, "the request goes with what the bot sent")
    }

    func testARefusalIsShownWithTheTextKeptAndCreateIsOnAgain() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r)
        f.title = "T"
        f.text = "body"
        f.create()
        await r.until("the request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue\"") } }
        let sentence = "The issue was not created. gh failed (exit 1): GraphQL: Resource not accessible"
        let sentCount = r.log.sent.count
        r.answer(request: sentCount, list: false, sentence: sentence, panel: "issue")
        await f.settle()
        XCTAssertEqual(f.phase, .refused(sentence))
        XCTAssertEqual([f.title, f.text], ["T", "body"], "the text stays")
        XCTAssertTrue(f.canCreate)
        XCTAssertEqual(r.log.sent.count, sentCount, "an issue that was not created needs no look at the panel")
        await r.until("the deletion once read") { !r.log.deleted.isEmpty }
    }

    func testTheCoreSentencesOfTheIssueAreShownWithTheBotsName() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r)
        f.title = "T"
        f.create()
        await r.until("the request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue\"") } }
        r.answer(request: r.log.sent.count, list: false, sentence: "The issue was not created. gh could not be started on the bot's machine.", panel: "issue")
        await f.settle()
        guard case .refused(let sentence) = f.phase else { return XCTFail("\(f.phase)") }
        XCTAssertEqual(String(GithubWords.alert(sentence, bot: f.botName).characters), "The issue was not created. gh could not be started on mini's machine.")
    }

    func testARestartBeforeTheAnswerSaysSoAndTheGithubPanelAsksAgain() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r)
        f.title = "T"
        f.create()
        await r.until("the request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue\"") } }
        let sentCount = r.log.sent.count
        r.cut(request: sentCount, panel: "issue")
        await f.settle()
        XCTAssertEqual(f.phase, .refused(IssueWords.restarted("mini")), "the text stays and the sentence says to look")
        XCTAssertEqual(f.title, "T")
        await r.until("D6: the panel asks, so the owner sees whether the issue exists") { r.log.sent.last?.1.content.contains("\"panel\":\"github\"") == true && r.log.sent.count > sentCount }
        XCTAssertTrue(f.canCreate, "and may create it again")
    }

    func testANotReadAnswerAndAnUnreadableBlobLeaveASentenceAndNoRefresh() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r)
        f.title = "T"
        f.create()
        await r.until("the request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue\"") } }
        let sentCount = r.log.sent.count
        let prompt = r.answer(request: sentCount, panel: "issue", started: false)
        r.deliver(kind: 7, from: mini, json: [:], name: Data(repeating: 0x31, count: 16), re: prompt)
        await f.settle()
        XCTAssertEqual(f.phase, .refused(IssueWords.notRead("mini")))
        f.create()
        await r.until("the second request") { r.log.sent.count == sentCount + 1 }
        r.answer(request: r.log.sent.count, panel: "issue")
        r.log.blobs = [.file(Data("not json".utf8))]
        await f.settle()
        XCTAssertEqual(f.phase, .refused(IssueWords.unreadable))
        XCTAssertEqual(r.log.sent.count, sentCount + 1, "no restart, no refresh")
    }

    func testARequestTheLinkRefusesSaysItWasNotSentWithTheTextKept() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served, outcome: .refused("fault"))
        let f = try await form(r)
        let window = Window(f)
        await window.turn()
        f.title = "T"
        f.text = "body"
        f.create()
        XCTAssertEqual(f.phase, .waiting, "the request is on its way")
        await r.until("the sentence") { f.exchange.sentence != nil }
        await window.turn()
        XCTAssertNil(f.exchange.answered, "no answer ever comes, so the window's task is not turned again")
        XCTAssertEqual(f.phase, .refused(IssueWords.notSent), "the form follows the exchange, not the answer")
        XCTAssertEqual([f.title, f.text], ["T", "body"])
        XCTAssertTrue(f.canCreate, "and Create is on again")
    }

    func testARequestTheRelayRefusesLaterSaysItWasNotSentWithTheTextKept() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r)
        let window = Window(f)
        await window.turn()
        f.title = "T"
        f.create()
        await r.until("the request is queued and named") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue\"") } && f.exchange.waiting }
        let name = Data(repeating: UInt8(0xE0 + r.log.sent.count), count: 16)
        await r.until("the relay refuses it") {
            r.opener.take(undelivered: [r.panels: [OutboxItemRow(name: name, kind: 2, to: r.mini, re: nil, content: "{}", state: .refused)]])
            return !f.exchange.waiting
        }
        await window.turn()
        XCTAssertEqual(f.phase, .refused(IssueWords.notSent))
        XCTAssertEqual(f.title, "T")
        XCTAssertTrue(f.canCreate)
    }

    func testAnUnavailablePanelsChannelSaysSoWithTheTextKept() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served, current: false, named: false)
        r.github.follow(r.githubPlace)
        r.github.present = {}
        r.github.newIssue()
        let f = try XCTUnwrap(r.github.form)
        let window = Window(f)
        await window.turn()
        f.title = "T"
        f.create()
        await r.until("the exchange stops") { f.exchange.sentence != nil }
        await window.turn()
        XCTAssertEqual(f.phase, .refused(PanelsChannel.Words.notRead))
        XCTAssertEqual(f.title, "T")
        XCTAssertTrue(f.canCreate)
    }

    func testABotThatNoLongerServesGithubIsToldToUpdateAndNothingWaits() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r)
        f.title = "T"
        f.text = "body"
        let before = r.log.sent.count
        r.tell(panels: ["files"])
        f.create()
        XCTAssertEqual(f.phase, .refused(IssueWords.update), "no request was started, so the form does not wait for one")
        XCTAssertFalse(f.exchange.waiting)
        XCTAssertEqual([f.title, f.text], ["T", "body"])
        XCTAssertTrue(f.canCreate)
        XCTAssertEqual(r.log.sent.count, before, "nothing was sent")
        r.tell(panels: Self.served)
        f.create()
        XCTAssertEqual(f.phase, .waiting, "the bot serves it again: the same form sends")
    }

    func testTheSettingTurnedOffWhileTheFormIsOpenStopsItSending() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r)
        f.title = "T"
        let before = r.log.sent.count
        r.setting.on = false
        f.create()
        XCTAssertEqual(f.phase, .refused(IssueWords.off))
        XCTAssertEqual(f.title, "T")
        XCTAssertFalse(f.exchange.waiting)
        XCTAssertEqual(r.log.sent.count, before, "nothing was sent while the setting is off")
        r.setting.on = true
        f.create()
        XCTAssertEqual(f.phase, .waiting, "turned on again, it sends")
    }

    // MARK: the form's place

    func testNewIssueInAnotherChannelClosesTheOldFormAndAimsANewOneAtThePlace() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let first = try await form(r)
        first.title = "typed for the first channel"
        let other = GithubPanelModel.Place(channel: FilesPanelFixture.id(0x3E), thread: nil, bot: r.mini)
        r.github.follow(other)
        r.github.newIssue()
        let second = try XCTUnwrap(r.github.form)
        XCTAssertFalse(second === first, "the old form was aimed at the old place")
        XCTAssertEqual(second.exchange.place, other)
        XCTAssertEqual(second.title, "")
        XCTAssertEqual(r.github.epoch, 2, "a window closed late for the first never ends the second")
        r.github.newIssue()
        XCTAssertTrue(r.github.form === second, "the same place: the one form is brought forward")
    }

    func testTheGithubPanelAsksAgainOnlyWhileItStillShowsTheFormsPlace() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        _ = try await form(r)
        await r.until("the first lists request") { r.log.sent.count == 1 }
        let before = r.log.sent.count
        let other = GithubPanelModel.Place(channel: FilesPanelFixture.id(0x3E), thread: nil, bot: r.mini)
        await r.github.follow(other).value
        let after = r.log.sent.count
        XCTAssertGreaterThan(after, before, "moving to the other channel asks for its lists")
        await r.github.refreshed(for: r.githubPlace).value
        XCTAssertEqual(r.log.sent.count, after, "the old place's form reports: the panel is of another channel, so nothing is asked")
        await r.github.refreshed(for: other).value
        XCTAssertEqual(r.log.sent.count, after + 1, "the panel's own place is asked again")
    }

    func testClosingTheWindowWhileTheRequestWaitsDeletesItWithItsAnswerAndTheGithubPanelAsksAgain() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r)
        f.title = "T"
        f.create()
        await r.until("the request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue\"") } }
        let sentCount = r.log.sent.count
        r.github.closeIssue()
        XCTAssertNil(r.github.form)
        await r.until("D6: the panel asks again, so the owner sees whether the issue exists before creating it again") {
            r.log.sent.count > sentCount && r.log.sent.last?.1.content.contains("\"panel\":\"github\"") == true
        }
        let prompt = r.answer(request: sentCount, panel: "issue")
        r.github.sweep()
        await r.until("the deletion") { r.log.deleted.contains { $0.1.contains(prompt) } }
    }

    func testAFormLeftWithNothingSentAsksNothing() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r)
        var reported = 0
        f.created = { reported += 1 }
        f.title = "T"
        r.github.closeIssue()
        XCTAssertEqual(reported, 0, "no request was started")
        let g = try await form(r)
        g.created = { reported += 1 }
        g.title = "T"
        g.create()
        await r.until("the request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue\"") } }
        r.github.closeIssue()
        XCTAssertEqual(reported, 1, "a request that waited: the panel is told once")
    }

    func testAFormThatWasAnsweredAndClosedTellsThePanelOnlyOnceAtTheAnswer() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let f = try await form(r)
        var reported = 0
        f.created = { reported += 1 }
        f.title = "T"
        f.create()
        await r.until("the request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue\"") } }
        r.answer(request: r.log.sent.count, panel: "issue")
        r.log.blobs = [Self.opened]
        await f.settle()
        await f.settle()
        XCTAssertEqual(reported, 1, "the issue was opened; a second settle reports nothing")
        r.github.closeIssue()
        XCTAssertEqual(reported, 1, "and closing the window afterwards, nothing")
    }
}
