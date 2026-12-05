// The New issue form with the repository's templates (issue templates design, sections 3, 5 and 6): the request for the templates sent once when the window opens, a window that
// is today's for an old bot and whenever nothing can be offered, the chooser's rows and what each choice starts, the request that names the template and carries the answers by
// index, and Create off until the required fields have theirs.
@testable import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class GithubIssueTemplateFormTests: XCTestCase {
    private static let served = ["files", "github", "issue-templates"]

    private func request(_ r: FilesPanelFixture, _ panel: String) -> [(Data, OutboxDraft)] { r.log.sent.filter { $0.1.content.contains("\"panel\":\"\(panel)\"") } }
    private func json(_ draft: OutboxDraft) throws -> [String: Any] { try XCTUnwrap(JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any]) }

    /// The window opened, and the bot's answer to `issue-templates` read: a blob, a sentence, or nothing (`answer` nil leaves the request waiting).
    private func open(_ r: FilesPanelFixture, answer: String? = IssueTemplatesFixture.list(), sentence: String? = nil) async throws -> IssueForm {
        await r.github.follow(r.githubPlace, thread: "ab12").value
        r.github.present = {}
        r.github.newIssue()
        let form = try XCTUnwrap(r.github.form)
        await r.until("the templates request") { !self.request(r, "issue-templates").isEmpty }
        let n = r.log.sent.count
        if let answer {
            r.log.blobs = [.file(Data(answer.utf8))]
            r.answer(request: n, panel: "issue-templates")
        } else if let sentence {
            r.answer(request: n, list: false, sentence: sentence, panel: "issue-templates")
        } else { return form }
        await form.templates.settleAnswered()
        return form
    }

    private func create(_ r: FilesPanelFixture, _ form: IssueForm) async throws -> [String: Any] {
        let before = request(r, "issue").count
        form.create()
        await r.until("the issue request") { self.request(r, "issue").count == before + 1 }
        return try json(try XCTUnwrap(request(r, "issue").last).1)
    }

    // MARK: asking

    func testTheTemplatesAreAskedOnceWhenTheWindowOpensThroughThePanelsChannel() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        _ = try await open(r, answer: nil)
        let asked = request(r, "issue-templates")
        XCTAssertEqual(asked.count, 1)
        XCTAssertEqual(asked[0].0, r.panels)
        let body = try json(asked[0].1)
        XCTAssertEqual(body["text"] as? String, "/issue-templates")
        XCTAssertEqual(body["about"] as? [String: String], ["channel": String(repeating: "3f", count: 32)])
        r.github.newIssue()
        XCTAssertEqual(request(r, "issue-templates").count, 1, "another press brings the window forward and asks nothing")
    }

    func testABotThatDoesNotNameTheTemplatesGetsTodaysWindowAndNoRequest() async throws {
        let r = FilesPanelFixture(panelsServed: ["files", "github"])
        await r.github.follow(r.githubPlace, thread: "ab12").value
        r.github.present = {}
        r.github.newIssue()
        let form = try XCTUnwrap(r.github.form)
        XCTAssertTrue(request(r, "issue-templates").isEmpty, "an old bot: nothing is sent")
        XCTAssertEqual(form.step, .writing)
        form.title = "T"
        XCTAssertTrue(form.canCreate)
    }

    func testTheWindowWaitsForTheListAndThenOffersIt() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let form = try await open(r, answer: nil)
        XCTAssertEqual(form.step, .loading, "Waiting for the bot")
        XCTAssertFalse(form.canCreate)
        let n = r.log.sent.count
        r.log.blobs = [.file(Data(IssueTemplatesFixture.list().utf8))]
        r.answer(request: n, panel: "issue-templates")
        await form.templates.settleAnswered()
        XCTAssertEqual(form.step, .choosing)
        XCTAssertEqual(form.templates.value?.templates.map(\.name), ["Bug report", "Feature request", "Question"])
        XCTAssertFalse(form.canCreate, "nothing chosen yet")
        await r.until("the request and the bot's messages are deleted once read") { !r.log.deleted.isEmpty }
    }

    func testWhenNothingCanBeOfferedOrTheListFailsTheWindowIsTodays() async throws {
        for (what, answer, sentence) in [("no template, no link", IssueTemplatesFixture.list([], contacts: []), nil), ("a refusal", nil, "The issue list could not be read."),
                                          ("an unreadable blob", "not json", nil), ("a template the app cannot read", IssueTemplatesFixture.list([IssueTemplatesFixture.bug.replacingOccurrences(of: "\"input\"", with: "\"slider\"")]), nil)] as [(String, String?, String?)] {
            let r = FilesPanelFixture(panelsServed: Self.served)
            let form = try await open(r, answer: answer, sentence: sentence ?? (answer == nil ? "x" : nil))
            XCTAssertEqual(form.step, .writing, what)
            XCTAssertEqual(form.phase, .editing, "\(what): no sentence of the listing is shown")
            form.title = "T"
            XCTAssertTrue(form.canCreate, what)
            let body = try await create(r, form)
            XCTAssertNil(body["template"], what)
            XCTAssertNil(body["answers"], what)
        }
    }

    func testARestartThatCutTheListingLeavesTodaysWindow() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let form = try await open(r, answer: nil)
        r.cut(request: r.log.sent.count, panel: "issue-templates")
        await form.templates.settleAnswered()
        XCTAssertEqual(form.step, .writing)
        XCTAssertEqual(form.phase, .editing)
    }

    func testClosingTheWindowWhileTheListWaitsDeletesItsRequest() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        _ = try await open(r, answer: nil)
        let n = r.log.sent.count
        let prompt = r.answer(request: n, panel: "issue-templates", started: false)
        r.github.closeIssue()
        await r.until("the request is deleted") { r.log.deleted.contains { $0.1.contains(prompt) } }
    }

    // MARK: choosing

    func testChoosingAMarkdownTemplateFillsTheTitleAndTheTextAndTheRequestNamesIt() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let form = try await open(r)
        let question = try XCTUnwrap(form.templates.value?.templates.last)
        form.choose(question)
        XCTAssertEqual([form.title, form.text], ["[Question] ", "## Your question\n\nSay what you tried.\n"])
        XCTAssertEqual(form.step, .writing)
        XCTAssertNil(form.chosenForm)
        form.title = "[Question] How"
        form.text += "I tried this."
        let body = try await create(r, form)
        XCTAssertEqual(body["template"] as? [String: String], ["file": "question.md", "oid": "70907780cad5376f2ee69b7a34d0d10e04a85820"])
        XCTAssertEqual(body["body"] as? String, "## Your question\n\nSay what you tried.\nI tried this.", "the text the owner edited")
        XCTAssertNil(body["answers"], "a Markdown template has none")
        XCTAssertEqual(body["title"] as? String, "[Question] How")
        XCTAssertEqual(body["panel"] as? String, "issue")
    }

    func testChoosingAFormShowsItsFieldsAndCreateWaitsForTheRequiredOnes() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let form = try await open(r)
        let bug = try XCTUnwrap(form.templates.value?.templates.first)
        form.choose(bug)
        XCTAssertEqual(form.chosenForm, bug)
        XCTAssertEqual(form.title, "", "a form with no title starts blank")
        form.title = "Crash"
        XCTAssertFalse(form.canCreate, "the version, the steps and the option are required")
        let fields = try XCTUnwrap(bug.fields)
        form.answers.set("1.2.3", for: fields[1])
        form.answers.set("open it", for: fields[3])
        XCTAssertFalse(form.canCreate, "the checkboxes' own required option")
        form.answers.set(true, for: fields[6], at: 0)
        XCTAssertTrue(form.canCreate)
        form.title = "  "
        XCTAssertFalse(form.canCreate, "and the title, as for every template")
    }

    func testAFormsRequestHasNoTextAndCarriesTheTemplateAndTheAnswersByIndex() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let form = try await open(r)
        let bug = try XCTUnwrap(form.templates.value?.templates.first)
        form.choose(bug)
        form.text = "stale text from before"
        form.title = "Crash"
        let fields = try XCTUnwrap(bug.fields)
        form.answers.set("1.2.3", for: fields[1])
        form.answers.set("open it", for: fields[3])
        form.answers.set(true, for: fields[6], at: 0)
        form.create()
        await r.until("the issue request") { self.request(r, "issue").count == 1 }
        let (to, draft) = try XCTUnwrap(request(r, "issue").last)
        XCTAssertEqual(to, r.panels)
        let body = try json(draft)
        XCTAssertEqual(body["body"] as? String, "", "the bot builds the body")
        XCTAssertEqual(body["template"] as? [String: String], ["file": "bug.yml", "oid": "43aae771f664ed09c0da0224af864380addec2ba"])
        XCTAssertEqual(body["answers"] as? [String: AnyHashable], ["1": "1.2.3", "2": "macOS", "3": "open it", "4": "", "5": "", "6": [true]])
        XCTAssertTrue(draft.content.contains(#""6":[true]"#), "a Boolean on the wire: \(draft.content)")
        XCTAssertEqual(form.phase, .waiting)
    }

    func testAFormsDropdownsGoAsTheirChosenValuesAndItsTitleIsPrefilled() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let form = try await open(r)
        let feature = try XCTUnwrap(form.templates.value?.templates[1])
        form.choose(feature)
        XCTAssertEqual(form.title, "Feature: ", "the template's title prefills it")
        XCTAssertTrue(form.canCreate, "the required dropdown starts on its default")
        let fields = try XCTUnwrap(feature.fields)
        form.answers.set(true, for: fields[1], at: 2)
        form.answers.set(true, for: fields[1], at: 0)
        form.answers.set("Docs", for: fields[0])
        let body = try await create(r, form)
        XCTAssertEqual(body["answers"] as? [String: AnyHashable], ["0": "Docs", "1": ["Small", "Other"], "2": "Because"])
        XCTAssertEqual(body["title"] as? String, "Feature:", "the title without its trailing blank")
    }

    func testTheBlankRowStartsTodaysFormAndSendsNoTemplate() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let form = try await open(r)
        form.chooseBlank()
        XCTAssertEqual(form.step, .writing)
        XCTAssertNil(form.chosenForm)
        form.title = "T"
        form.text = "body"
        let body = try await create(r, form)
        XCTAssertNil(body["template"])
        XCTAssertNil(body["answers"])
        XCTAssertEqual(body["body"] as? String, "body")
    }

    func testNothingIsChosenOutOfTurn() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let waiting = try await open(r, answer: nil)
        waiting.chooseBlank()
        XCTAssertEqual(waiting.step, .loading, "while the list waits")
        let locked = try await open(FilesPanelFixture(panelsServed: Self.served), answer: IssueTemplatesFixture.list([IssueTemplatesFixture.locked]))
        let row = try XCTUnwrap(locked.templates.value?.templates.first)
        locked.choose(row)
        XCTAssertEqual(locked.step, .choosing, "a locked row is no choice")
        XCTAssertNil(locked.selection)
        let barred = try await open(FilesPanelFixture(panelsServed: Self.served), answer: IssueTemplatesFixture.list(blank: #"{"allowed":false,"maintainersOnly":false}"#))
        barred.chooseBlank()
        XCTAssertEqual(barred.step, .choosing, "blank issues are off for this role")
        barred.choose(try XCTUnwrap(barred.templates.value?.templates.last))
        barred.choose(try XCTUnwrap(barred.templates.value?.templates.first))
        XCTAssertEqual(barred.title, "[Question] ", "a choice made is not replaced from the form")
    }

    func testChooseAnotherTemplateGoesBackWithTheNextChoiceStartingFresh() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let form = try await open(r)
        XCTAssertFalse(form.canChooseAgain)
        form.choose(try XCTUnwrap(form.templates.value?.templates.last))
        XCTAssertTrue(form.canChooseAgain)
        form.title = "typed"
        form.chooseAgain()
        XCTAssertEqual(form.step, .choosing)
        form.choose(try XCTUnwrap(form.templates.value?.templates.first))
        XCTAssertEqual([form.title, form.text], ["", ""], "the first template has no title and no text: nothing of the other stays")
        XCTAssertEqual(form.answers, IssueFormAnswers(form.chosenForm))
    }

    func testAWaitingRequestAndAnOpenedIssueTakeBackToTheChooserAway() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let form = try await open(r)
        form.chooseBlank()
        form.title = "T"
        form.create()
        XCTAssertFalse(form.canChooseAgain, "waiting for the answer")
        form.chooseAgain()
        XCTAssertEqual(form.step, .writing)
        await r.until("the request") { !self.request(r, "issue").isEmpty }
        r.answer(request: r.log.sent.count, panel: "issue")
        r.log.blobs = [.file(Data(#"{"number":12,"url":"https://github.com/o/demo/issues/12"}"#.utf8))]
        await form.settle()
        XCTAssertEqual(form.phase, .opened(number: 12, url: "https://github.com/o/demo/issues/12"))
        XCTAssertFalse(form.canChooseAgain, "the issue exists")
    }

    func testARefusedIssueKeepsTheTemplateTheAnswersAndTheSentence() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let form = try await open(r)
        let bug = try XCTUnwrap(form.templates.value?.templates.first)
        form.choose(bug)
        form.title = "T"
        let fields = try XCTUnwrap(bug.fields)
        form.answers.set("1.2.3", for: fields[1])
        form.answers.set("open it", for: fields[3])
        form.answers.set(true, for: fields[6], at: 0)
        form.create()
        await r.until("the request") { !self.request(r, "issue").isEmpty }
        let sentence = "The template changed on GitHub. Close the window and open it again."
        r.answer(request: r.log.sent.count, list: false, sentence: sentence, panel: "issue")
        await form.settle()
        XCTAssertEqual(form.phase, .refused(sentence))
        XCTAssertEqual(form.chosenForm, bug)
        XCTAssertEqual(form.answers.text(fields[1]), "1.2.3")
        XCTAssertTrue(form.canCreate, "Create is on again")
        form.chooseAgain()
        XCTAssertEqual(form.phase, .editing, "the sentence belonged to the template left")
    }

    func testABotThatStoppedServingTemplatesGetsNoIssueFromOne() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let form = try await open(r)
        form.choose(try XCTUnwrap(form.templates.value?.templates.last))
        form.title = "T"
        r.tell(panels: ["files", "github"])
        let before = request(r, "issue").count
        form.create()
        XCTAssertEqual(form.phase, .refused("The bot no longer reads templates. Choose Blank issue or update the bot."), "an old bot would make a blank issue of it")
        XCTAssertEqual(request(r, "issue").count, before)
        XCTAssertFalse(form.exchange.waiting)
        form.chooseAgain()
        XCTAssertEqual(form.phase, .editing)
        XCTAssertEqual(form.step, .writing, "with no template served the window is today's, which is a blank issue")
        XCTAssertTrue(form.canCreate)
    }

    func testARequestWhoseFieldsAreNoJSONIsRefusedNotSentAndDoesNotCrash() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let form = try await open(r)
        form.exchange.refresh(extra: ["title": "T", "bad": Double.nan])
        XCTAssertFalse(form.exchange.waiting, "refused where it is asked, so no request is started and nothing waits")
        XCTAssertEqual(form.exchange.sentence, IssueWords.notSent)
    }

    func testAnAnswerPastWhatOneMessageHoldsIsRefusedWithTheAnswersKept() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let form = try await open(r)
        let bug = try XCTUnwrap(form.templates.value?.templates.first)
        form.choose(bug)
        form.title = "T"
        let fields = try XCTUnwrap(bug.fields)
        form.answers.set("v", for: fields[1])
        form.answers.set(String(repeating: "a", count: ComposerModel.sizeLimit), for: fields[3])
        form.answers.set(true, for: fields[6], at: 0)
        form.create()
        XCTAssertEqual(form.phase, .refused(IssueWords.tooLong))
        XCTAssertEqual(form.answers.text(fields[3]).count, ComposerModel.sizeLimit)
        XCTAssertTrue(request(r, "issue").isEmpty)
    }
}
