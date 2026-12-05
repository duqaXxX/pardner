// What the GitHub panel does with the bot (files and GitHub panels design, section 6 and D1, D4): the request through the Panels channel only to a bot that serves
// `github` and only while the setting is on, its answer read from the panel's store, the lists drawn by tab, a refusal shown as an alert in the bot's own words, the
// deletion once read. Over the stand-in link of `FilesPanelFixture`.
@testable import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class GithubPanelModelTests: XCTestCase {
    private let mini = FilesPanelFixture.id(2), panels = FilesPanelFixture.id(0x50)
    private static let served = ["files", "github"]

    private func fields(_ draft: OutboxDraft) throws -> [String: Any] { try XCTUnwrap(JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any]) }

    /// The panel's lists read: asked, answered with `blob` and settled.
    private func read(_ r: FilesPanelFixture, _ blob: FetchOutcome = FilesPanelFixture.githubBlob()) async {
        await r.github.follow(r.githubPlace, thread: "ab12").value
        r.log.blobs = [blob]
        r.answer(panel: "github")
        await r.github.settleAnswered()
    }

    // MARK: the request

    func testTheRequestIsATopLevelGithubPromptOfThePanelsChannelAboutTheChannelAlone() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await r.github.follow(r.githubPlace, thread: "ab12").value
        XCTAssertEqual(r.log.sent.count, 1)
        let (to, draft) = try XCTUnwrap(r.log.sent.first)
        XCTAssertEqual(to, panels, "never the channel the repository is about")
        XCTAssertEqual([draft.kind, draft.to == mini ? 1 : 0], [2, 1])
        XCTAssertNil(draft.thread, "no thread in the header: the Panels channel has none")
        let f = try fields(draft)
        XCTAssertEqual(f["text"] as? String, "/github")
        XCTAssertEqual(f["panel"] as? String, "github")
        XCTAssertEqual(f["open"] as? Bool, true)
        XCTAssertEqual(f["about"] as? [String: String], ["channel": String(repeating: "3f", count: 32)], "the thread is never in the body: the lists are the channel's")
        XCTAssertNil(f["thread"])
    }

    func testNothingIsAskedOfABotThatDoesNotServeGithubAndTheLineSaysSo() async {
        for names in [nil, [], ["files"]] as [[String]?] {
            let r = FilesPanelFixture(panelsServed: names)
            await r.github.follow(r.githubPlace).value
            await r.github.refresh().value
            XCTAssertTrue(r.log.sent.isEmpty, "\(String(describing: names))")
            XCTAssertEqual(r.github.status, GithubWords.update)
            XCTAssertEqual(r.github.served, false)
        }
    }

    func testWithTheSettingOffNoRequestIsSentWhateverAsks() async {
        let r = FilesPanelFixture(panelsServed: Self.served)
        r.setting.on = false
        await r.github.follow(r.githubPlace, thread: "ab12", reload: true).value
        await r.github.refresh().value
        XCTAssertTrue(r.log.sent.isEmpty, "off: no /github request")
        r.setting.on = true
        await r.github.follow(r.githubPlace, thread: "ab12").value
        XCTAssertEqual(r.log.sent.count, 1, "on again: the panel asks")
    }

    func testTheSettingIsOnUntilTheOwnerTurnsItOff() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "GithubPanelModelTests-\(UUID().uuidString)"))
        XCTAssertTrue(GithubPanelSetting.isOn(defaults), "per Mac, default on")
        defaults.set(false, forKey: GithubPanelSetting.storageKey)
        XCTAssertFalse(GithubPanelSetting.isOn(defaults))
        defaults.set(true, forKey: GithubPanelSetting.storageKey)
        XCTAssertTrue(GithubPanelSetting.isOn(defaults))
        XCTAssertEqual(GithubPanelSetting.storageKey, "githubPanel")
    }

    func testAnotherThreadOfTheSameChannelAsksNothingAndMovesThePicker() async {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await r.github.follow(r.githubPlace, thread: "ab12").value
        XCTAssertEqual(r.github.target, "ab12", "the picker starts on the open thread")
        r.github.target = nil
        await r.github.follow(r.githubPlace, thread: "ab12").value
        XCTAssertNil(r.github.target, "the owner's pick stays while the thread does")
        await r.github.follow(r.githubPlace, thread: "cd34").value
        XCTAssertEqual(r.github.target, "cd34")
        await r.github.follow(r.githubPlace, thread: nil).value
        XCTAssertNil(r.github.target)
        XCTAssertEqual(r.log.sent.count, 1, "the lists are the channel's: a thread is no new question")
    }

    func testOpeningThePanelAsksAgainAndANewChannelForgetsTheLists() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await read(r)
        XCTAssertEqual(r.github.count(.pulls), 1)
        await r.github.follow(r.githubPlace, thread: "ab12", reload: true).value
        XCTAssertEqual(r.log.sent.count, 2, "a copy refreshed on open")
        r.github.tab = .commits
        let other = GithubPanelModel.Place(channel: FilesPanelFixture.id(0x40), thread: nil, bot: mini)
        r.github.follow(other)
        XCTAssertNil(r.github.list, "another repository is another list")
        XCTAssertEqual(r.github.tab, .pulls)
    }

    func testAnOwnersRequestIsNotTakenForAFilesRequest() async {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await r.model.follow(r.place()).value
        await r.github.follow(r.githubPlace).value
        XCTAssertEqual(r.log.sent.count, 2, "each panel asks for itself")
        r.answer(request: 2, panel: "github")
        XCTAssertNotNil(r.github.answered)
        XCTAssertNil(r.model.answered, "the Files panel waits for its own request's answer, never the GitHub one")
    }

    // MARK: the lists

    func testTheListsAreReadAndCountedByTab() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await read(r)
        XCTAssertNil(r.github.status)
        XCTAssertNil(r.github.alert)
        XCTAssertEqual(r.github.list?.repository, "o/demo")
        XCTAssertEqual(r.github.readAt, Date(timeIntervalSince1970: 1_700_000_000), "when the bot read them (its readAt), not when its answer was stored")
        XCTAssertEqual([r.github.count(.pulls), r.github.count(.issues), r.github.count(.commits)], [1, 1, 1], "the open issues are the tab's count")
        XCTAssertEqual(r.github.issues.map(\.number), [4], "the closed issue of a bot of before the open list is not listed")
        XCTAssertNil(r.github.issuesEnd, "a bot with no count says nothing of more issues")
    }

    func testTheIssuesTabCountsWhatGitHubSaysAndEndsWithTheLineOfWhatIsNotShown() async throws {
        func read(_ blob: FetchOutcome) async -> FilesPanelFixture {
            let r = FilesPanelFixture(panelsServed: Self.served)
            await self.read(r, blob)
            return r
        }
        let more = await read(FilesPanelFixture.githubBlob(openIssues: 412))
        XCTAssertEqual(more.github.count(.issues), 412, "GitHub's count, not the one open issue received")
        XCTAssertEqual(more.github.count(.pulls), 1)
        XCTAssertEqual(more.github.issuesEnd, "Showing the 1 newest of 412 open issues.")
        // The count of what was sent, or less (a race between the bot's two reads), says nothing more.
        let same = await read(FilesPanelFixture.githubBlob(openIssues: 1))
        XCTAssertNil(same.github.issuesEnd)
        let zero = await read(FilesPanelFixture.githubBlob(openIssues: 0))
        XCTAssertNil(zero.github.issuesEnd)
        XCTAssertEqual(zero.github.count(.issues), 0, "a count of zero is a count")
        // A list with no open issue has no line to end.
        let closed = #"{"number":3,"title":"Old one","state":"CLOSED","labels":[],"author":"bob","comments":0,"updatedAt":"2026-11-01T09:00:00Z","body":"","url":"https://github.com/o/demo/issues/3"}"#
        let none = await read(FilesPanelFixture.githubBlob(issues: closed, openIssues: 9))
        XCTAssertNil(none.github.issuesEnd)
    }

    // MARK: the issue's card

    /// Three open issues and a closed one, newest first as gh lists them, over the fixture's list.
    private static func issues(_ numbers: [Int], closed: [Int] = []) -> String {
        func entry(_ n: Int, _ state: String) -> String {
            #"{"number":\#(n),"title":"Issue \#(n)","state":"\#(state)","labels":[],"author":"bob","comments":0,"createdAt":"2026-11-30T08:30:00Z","updatedAt":"2026-12-01T09:00:00Z","body":"Body \#(n)","url":"https://github.com/o/demo/issues/\#(n)"}"#
        }
        return (numbers.map { entry($0, "OPEN") } + closed.map { entry($0, "CLOSED") }).joined(separator: ",")
    }

    /// The same list as a later read of the bot: another `readAt` and other issues.
    private static func later(issues: String) -> FetchOutcome {
        guard case .file(let data) = FilesPanelFixture.githubBlob(issues: issues), let text = String(data: data, encoding: .utf8) else { return .gone }
        return .file(Data(text.replacingOccurrences(of: "1700000000000", with: "1700000999000").utf8))
    }

    func testAnIssueOpensInTheViewerWithTheListItCameFromAndItsReadTime() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await read(r, FilesPanelFixture.githubBlob(issues: Self.issues([9, 8, 7], closed: [5])))
        XCTAssertNil(r.github.viewer.shown, "nothing is open until a title is clicked")
        r.github.open(issue: r.github.issues[1])
        XCTAssertEqual(r.github.viewer.shown?.number, 8)
        XCTAssertEqual(r.github.viewer.position, "2 of 3", "the open issues the tab shows, not the closed one")
        XCTAssertEqual(r.github.viewer.readAt, Date(timeIntervalSince1970: 1_700_000_000), "the list's own readAt")
        r.github.viewer.close()
        XCTAssertNil(r.github.viewer.shown)
        XCTAssertNil(r.github.viewer.position)
    }

    func testTheArrowsStopAtBothEnds() async {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await read(r, FilesPanelFixture.githubBlob(issues: Self.issues([9, 8, 7])))
        r.github.open(issue: r.github.issues[0])
        XCTAssertEqual([r.github.viewer.canMove(-1), r.github.viewer.canMove(1)], [false, true], "no neighbour before the first")
        r.github.viewer.move(-1)
        XCTAssertEqual(r.github.viewer.shown?.number, 9, "a step past the first stays on it")
        r.github.viewer.move(1)
        r.github.viewer.move(1)
        XCTAssertEqual(r.github.viewer.shown?.number, 7)
        XCTAssertEqual(r.github.viewer.position, "3 of 3")
        XCTAssertEqual([r.github.viewer.canMove(-1), r.github.viewer.canMove(1)], [true, false])
        r.github.viewer.move(1)
        XCTAssertEqual(r.github.viewer.shown?.number, 7, "a step past the last stays on it")
        r.github.viewer.move(-1)
        XCTAssertEqual(r.github.viewer.shown?.number, 8)
    }

    func testAMoveWithNothingOpenDoesNothing() {
        let r = FilesPanelFixture(panelsServed: Self.served)
        r.github.viewer.move(1)
        r.github.viewer.move(-1)
        XCTAssertNil(r.github.viewer.shown)
        XCTAssertFalse(r.github.viewer.canMove(1))
    }

    func testARefreshOfThePanelLeavesTheOpenIssueItsSequenceAndItsReadTimeAlone() async {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await read(r, FilesPanelFixture.githubBlob(issues: Self.issues([9, 8, 7])))
        r.github.open(issue: r.github.issues[1])
        await r.github.follow(r.githubPlace, thread: "ab12", reload: true).value
        r.log.blobs = [Self.later(issues: Self.issues([20, 9, 7]))]
        r.answer(request: 2, panel: "github")
        await r.github.settleAnswered()
        XCTAssertEqual(r.github.issues.map(\.number), [20, 9, 7], "the panel's list is the new one")
        XCTAssertEqual(r.github.readAt, Date(timeIntervalSince1970: 1_700_000_999))
        XCTAssertEqual(r.github.viewer.shown?.number, 8, "the card keeps issue 8, which the new list no longer has")
        XCTAssertEqual(r.github.viewer.position, "2 of 3")
        XCTAssertEqual(r.github.viewer.readAt, Date(timeIntervalSince1970: 1_700_000_000), "the card says when its own list was read")
        r.github.viewer.move(1)
        XCTAssertEqual(r.github.viewer.shown?.number, 7, "the arrows cross the copy, never the refreshed list")
        r.github.viewer.move(-1)
        r.github.viewer.move(-1)
        XCTAssertEqual(r.github.viewer.shown?.number, 9)
    }

    func testAnotherPlaceClosesTheViewerAndTheSamePlaceDoesNot() async {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await read(r, FilesPanelFixture.githubBlob(issues: Self.issues([9, 8])))
        r.github.open(issue: r.github.issues[0])
        await r.github.follow(r.githubPlace, thread: "cd34", reload: true).value
        XCTAssertEqual(r.github.viewer.shown?.number, 9, "the panel opened again or another thread: the same place")
        r.github.follow(.init(channel: FilesPanelFixture.id(0x40), thread: nil, bot: mini))
        XCTAssertNil(r.github.viewer.shown, "the panel follows another channel")
    }

    func testATickIsAReferenceFromTheBotAndTheRepository() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await read(r)
        XCTAssertEqual(r.github.source, Reference.Source(bot: mini, folder: "o/demo"))
        XCTAssertEqual(r.github.list?.prs.first?.reference, .pullRequest(number: 18, title: "Add a --version flag to the CLI", url: "https://github.com/o/demo/pull/18"))
        XCTAssertEqual(r.github.list?.issues.first?.reference, .issue(number: 4, title: "Crash on an empty file", url: "https://github.com/o/demo/issues/4"))
        XCTAssertEqual(r.github.list?.commits.first?.reference, .commit(sha: "0123456789abcdef0123456789abcdef01234567", subject: "Fix the thing"))
    }

    func testARunThatFailedIsAnAlertOverItsListAndTheOthersStillShow() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await read(r, FilesPanelFixture.githubBlob(errors: #"[{"source":"issues","message":"gh did not answer in 20 seconds."}]"#))
        XCTAssertNil(r.github.alert, "no refusal: the panel is whole")
        XCTAssertEqual(r.github.failure(of: .issues).map { String($0.characters) }, "gh did not answer in 20 seconds.")
        XCTAssertNil(r.github.failure(of: .pulls))
        XCTAssertNil(r.github.failure(of: .commits))
        XCTAssertEqual(r.github.count(.pulls), 1, "the other lists answer")
        XCTAssertEqual(r.github.count(.commits), 1)
    }

    func testTheRequestAndTheBotsMessagesAreDeletedOnceTheListsAreRead() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await r.github.follow(r.githubPlace).value
        let prompt = r.answer(panel: "github")
        r.log.blobs = [FilesPanelFixture.githubBlob()]
        XCTAssertTrue(r.log.deleted.isEmpty, "before the bytes are read nothing goes")
        await r.github.settleAnswered()
        await r.until("the deletion") { !r.log.deleted.isEmpty }
        let (from, refs) = try XCTUnwrap(r.log.deleted.first)
        XCTAssertEqual(from, panels)
        XCTAssertEqual(refs.first, prompt, "the request, then what the bot sent to it")
        XCTAssertEqual(refs.count, 3)
        XCTAssertEqual(r.log.deleted.count, 1)
    }

    // MARK: a refusal

    func testARefusalIsAnAlertInPlaceOfTheListsWithTheBotsNameAndIsDeleted() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await r.github.follow(r.githubPlace).value
        r.answer(list: false, sentence: "gh is not installed on the bot's machine.", panel: "github")
        await r.github.settleAnswered()
        XCTAssertEqual(r.github.alert.map { String($0.characters) }, "gh is not installed on mini's machine.")
        XCTAssertNil(r.github.status, "the alert is the line: nothing else over it")
        XCTAssertNil(r.github.list)
        await r.until("a refusal is deleted once read") { !r.log.deleted.isEmpty }
        XCTAssertEqual(r.log.deleted.first?.1.count, 3)
        XCTAssertTrue(r.log.fetched.isEmpty, "no blob to fetch")
    }

    func testEveryRefusalOfTheBotIsShownAsItIs() async {
        let sentences = [
            "gh on the bot's machine is not signed in to GitHub (exit 4): To get started with GitHub CLI, please run:  gh auth login",
            "This folder has no GitHub remote.", "This channel has no folder.", "Panels are served only in a channel where you are the one member.",
            "pardner cannot tell which repositories Claude Code trusts, so it runs no git or gh for it.",
            "pardner could not tell whether this repository is trusted, so it ran no git or gh in it. Try again.",
            "git could not read this repository's origin, or took too long. Try again.",
            "Claude Code has not trusted this repository yet, so pardner runs no git or gh in it. Open `claude` in its folder in the terminal once and accept the trust dialog, then refresh.",
        ]
        for sentence in sentences {
            let r = FilesPanelFixture(panelsServed: Self.served)
            await r.github.follow(r.githubPlace).value
            r.answer(list: false, sentence: sentence, panel: "github")
            await r.github.settleAnswered()
            let shown = r.github.alert.map { String($0.characters) }
            XCTAssertEqual(shown, GithubWords.named(sentence, bot: "mini").replacingOccurrences(of: "`", with: ""), sentence)
            XCTAssertFalse(shown?.contains("the bot's") ?? true, sentence)
        }
    }

    func testARefusalAfterAListHidesTheListsAndTheNextRequestBringsThemBack() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await read(r)
        await r.github.refresh().value
        r.answer(request: 2, list: false, sentence: "gh on the bot's machine is not signed in to GitHub (exit 1): no token", panel: "github")
        await r.github.settleAnswered()
        XCTAssertNotNil(r.github.alert, "signed out since: the alert stands where the lists were")
        await r.github.refresh().value
        XCTAssertNil(r.github.alert, "a refresh asks again")
        XCTAssertEqual(r.github.status, PanelWords.waiting("mini"))
        r.answer(request: 3, panel: "github")
        r.log.blobs = [FilesPanelFixture.githubBlob()]
        await r.github.settleAnswered()
        XCTAssertNil(r.github.alert)
        XCTAssertEqual(r.github.count(.pulls), 1)
    }

    // MARK: what a request comes to without an answer

    func testARequestTheLinkRefusesLeavesTheListsAndASentenceThatIsNoAlert() async {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await read(r)
        let refused = FilesPanelFixture(panelsServed: Self.served, outcome: .refused("fault"))
        await refused.github.follow(refused.githubPlace).value
        XCTAssertEqual(refused.github.status, GithubWords.notSent)
        XCTAssertNil(refused.github.alert, "a failure of the request is no refusal of the bot")
        XCTAssertEqual(r.github.count(.pulls), 1)
    }

    func testARestartOrANotReadAnswerIsASentenceThatSaysToRefresh() async {
        for (kind, words) in [(6, "mini restarted before sending the GitHub lists. Refresh to ask again."), (7, "mini could not read the request. Refresh to ask again.")] {
            let r = FilesPanelFixture(panelsServed: Self.served)
            await r.github.follow(r.githubPlace).value
            let prompt = r.answer(panel: "github", started: false)
            r.deliver(kind: kind, from: mini, json: [:], name: Data(repeating: 0x30, count: 16), re: prompt)
            await r.github.settleAnswered()
            XCTAssertEqual(r.github.status, words, "kind \(kind)")
            XCTAssertNil(r.github.alert)
        }
    }

    func testABlobThatIsNoListOrIsGoneLeavesTheUnreadableLineAndKeepsTheOldLists() async {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await read(r)
        for (n, outcome) in [(2, FetchOutcome.file(Data("not json".utf8))), (3, FetchOutcome.gone)] {
            await r.github.refresh().value
            r.answer(request: n, panel: "github")
            r.log.blobs = [outcome]
            await r.github.settleAnswered()
            XCTAssertEqual(r.github.status, GithubWords.unreadable, "request \(n)")
            XCTAssertEqual(r.github.count(.pulls), 1, "the lists stay")
        }
    }
}
