// The issue and pull request cards' rules (cards design, sections 4 and 5): the bot's answer decoded with and without the fields of one kind, the header's lines, where a
// reference opens, and the card's model over the stand-in link of `FilesPanelFixture`: its request (with `item` and `number`), the answer matched to the kind and the number
// asked for, the cache, the lone card, an old bot, and every closing ending the request; a pull request's checks (the list's rows and the timed refresh on a clock a test drives).
// Fixtures are synthetic.
@testable import Conversation
import DesignSystem
import Foundation
@testable import Relay
@testable import Screens
import SwiftUI
import XCTest

/// The pause between two ticks of the card's refresh, in a test's hands: `sleep` waits until `fire` lets the oldest go, and throws `CancellationError` when its task is
/// cancelled, as `Task.sleep` does.
@MainActor
private final class TickClock {
    private(set) var sleeps: [Duration] = []
    private var fired = 0

    func sleep(_ duration: Duration) async throws {
        let id = sleeps.count
        sleeps.append(duration)
        while id >= fired { try await Task.sleep(for: .milliseconds(1)) }
    }

    func fire() { if fired < sleeps.count { fired += 1 } }
}

@MainActor
final class GithubItemTests: XCTestCase {
    private static let served = ["files", "github", "github-item"]

    /// An answer as `GithubItemDetail` (`src/chat/seam.ts`) carries it; `extra` replaces or adds keys.
    private func detail(_ item: String, _ number: Int, _ extra: [String: Any] = [:]) -> [String: Any] {
        let page = item == "issue" ? "issues" : "pull"
        var json: [String: Any] = [
            "item": item, "number": number, "title": "Title \(number)", "state": "OPEN", "author": "bob", "assignees": ["carol"], "labels": [["name": "bug", "color": "d73a4a"]],
            "milestone": "v2", "createdAt": "2026-11-30T08:30:00Z", "updatedAt": "2026-12-01T09:00:00Z", "closedAt": "", "url": "https://github.com/o/demo/\(page)/\(number)",
            "body": "Body \(number)", "bodyCut": false, "comments": [], "earlier": 0,
        ]
        if item == "issue" {
            json.merge(["stateReason": "", "closedBy": []]) { $1 }
        } else {
            json.merge(["isDraft": false, "headRefName": "feat", "baseRefName": "main", "mergedAt": "", "additions": 12, "deletions": 3, "changedFiles": 2, "reviewDecision": "",
                        "checks": "passed", "closes": [], "files": [["path": "src/a.ts", "added": 10, "removed": 3], ["path": "src/b.ts", "added": 2, "removed": 0]]]) { $1 }
        }
        return json.merging(extra) { $1 }
    }

    private func blob(_ json: [String: Any]) -> FetchOutcome { .file(try! JSONSerialization.data(withJSONObject: json)) }
    private func read(_ json: [String: Any]) -> ItemDetail? { ItemDetail.read(try! JSONSerialization.data(withJSONObject: json)) }

    private func fields(_ draft: OutboxDraft) throws -> [String: Any] { try XCTUnwrap(JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any]) }

    private func requests(_ r: FilesPanelFixture) throws -> [[String: Any]] {
        try r.log.sent.filter { $0.1.content.contains("\"panel\":\"github-item\"") }.map { try fields($0.1) }
    }

    private func issue(_ n: Int, body: String? = nil) -> String {
        let text = body ?? "Copy \(n)"
        return #"{"number":\#(n),"title":"Issue \#(n)","state":"OPEN","labels":[],"author":"bob","comments":0,"updatedAt":"2026-12-01T09:00:00Z","body":"\#(text)","url":"https://github.com/o/demo/issues/\#(n)","status":"In progress"}"#
    }

    /// The panel's list read (two open issues, 4 and 5, and the pull request 18), then nothing more.
    private func listed(served names: [String] = GithubItemTests.served, body: String? = nil) async throws -> FilesPanelFixture {
        let r = FilesPanelFixture(panelsServed: names)
        await r.github.follow(r.githubPlace, thread: "ab12").value
        r.log.blobs = [FilesPanelFixture.githubBlob(issues: issue(4, body: body) + "," + issue(5, body: body))]
        r.answer(panel: "github")
        await r.github.settleAnswered()
        XCTAssertNotNil(r.github.list)
        return r
    }

    /// Waits until the card has sent `count` requests: the send runs on a task of its own, and a request replaced before it left is never sent.
    private func sent(_ r: FilesPanelFixture, _ count: Int) async {
        await r.until("\(count) card requests sent") { (try? self.requests(r).count) == count }
    }

    /// The `nth` request for item `number`, answered with `json` and settled: the echo, the bot's start and its answer carry the request's place in the log.
    private func answer(_ r: FilesPanelFixture, number: Int, nth: Int = 1, _ json: [String: Any]) async {
        let places = { r.log.sent.enumerated().filter { $0.element.1.content.contains("\"panel\":\"github-item\"") && $0.element.1.content.contains("\"number\":\(number)") }.map { $0.offset + 1 } }
        await r.until("request \(nth) for \(number)") { places().count >= nth }
        r.log.blobs = [blob(json)]
        r.answer(request: places()[nth - 1], panel: "github-item")
        await r.github.viewer.items.settle()
    }

    // MARK: the answer

    func testAnIssueAndAPullRequestDecodeWithTheFieldsOfTheirKindAndWithoutTheOthers() throws {
        let issue = try XCTUnwrap(read(detail("issue", 7, ["status": "In progress", "closedBy": [["number": 9, "repository": "o/demo", "url": "https://github.com/o/demo/pull/9"]],
                                                           "comments": [["author": "bob", "body": "Hi", "createdAt": "2026-12-01T10:00:00Z", "minimized": false, "cut": false, "url": ""]]])))
        XCTAssertEqual(issue.key?.kind, .issue)
        XCTAssertEqual([issue.status, issue.closedBy?.first?.repository], ["In progress", "o/demo"])
        XCTAssertEqual(issue.comments.map(\.body), ["Hi"])
        XCTAssertNil(issue.files, "an issue has none of a pull request's fields")
        let pull = try XCTUnwrap(read(detail("pull", 8, ["comments": [["author": "carol", "body": "", "createdAt": "2026-12-01T10:00:00Z", "minimized": false, "cut": false, "url": "", "state": "APPROVED"]]])))
        XCTAssertEqual(pull.key?.kind, .pull)
        XCTAssertEqual([pull.headRefName, pull.checks], ["feat", "passed"])
        XCTAssertEqual(pull.files?.map(\.path), ["src/a.ts", "src/b.ts"])
        XCTAssertEqual(pull.comments.first?.state, "APPROVED")
        XCTAssertNil(pull.status, "no status from a pull request, nor from an issue whose status the bot could not read")
        XCTAssertNil(read(detail("issue", 7))?.status)
    }

    func testAnAnswerThatIsNoCardIsNotRead() throws {
        var missing = detail("issue", 7)
        missing["title"] = nil
        XCTAssertNil(read(missing), "a required field is missing")
        XCTAssertNil(ItemDetail.read(Data("not json".utf8)))
        XCTAssertNil(ItemDetail.read(Data(#"{"item":"issue"}"#.utf8)))
        XCTAssertNil(read(detail("commit", 7))?.key, "a kind this app does not know is no key")
    }

    // MARK: the lines

    func testAnIssuesLinesSayItsStateItsStatusWhoOpenedItAndItsFields() throws {
        let opened = Naming.dateTime(try XCTUnwrap(GithubList.date("2026-11-30T08:30:00Z")))
        let updated = Naming.dateTime(try XCTUnwrap(GithubList.date("2026-12-01T09:00:00Z")))
        let lines = try XCTUnwrap(read(detail("issue", 7, ["status": "In progress"]))).lines
        XCTAssertEqual(lines[0].pills.map(\.text), ["Open", "In progress"])
        XCTAssertEqual(lines[0].text, "opened by bob on \(opened) \u{00B7} updated \(updated)")
        XCTAssertEqual(lines[1].text, "Labels: bug \u{00B7} Assignees: carol \u{00B7} Milestone: v2")
        let bare = try XCTUnwrap(read(detail("issue", 7, ["labels": [], "assignees": [], "milestone": "", "state": "CLOSED", "stateReason": "NOT_PLANNED", "createdAt": "", "author": "", "updatedAt": "x"]))).lines
        XCTAssertEqual(bare[0].pills.map(\.text), ["Closed as not planned"])
        XCTAssertEqual(bare[0].text, "", "a part the bot left empty or that does not read is left out")
        XCTAssertEqual(bare[1].text, "Labels: \u{2014} \u{00B7} Assignees: \u{2014} \u{00B7} Milestone: \u{2014}")
        XCTAssertEqual(try XCTUnwrap(read(detail("issue", 7, ["state": "CLOSED", "stateReason": "DUPLICATE"]))).lines[0].pills.map(\.text), ["Closed as duplicate"])
        let done = try XCTUnwrap(read(detail("issue", 7, ["state": "CLOSED", "stateReason": "COMPLETED", "closedAt": "2026-12-02T10:00:00Z"]))).lines[0]
        XCTAssertEqual(done.pills.map(\.text), ["Closed"])
        XCTAssertEqual(done.text, "opened by bob on \(opened) \u{00B7} closed \(Naming.dateTime(try XCTUnwrap(GithubList.date("2026-12-02T10:00:00Z")))) \u{00B7} updated \(updated)")
        XCTAssertEqual(try XCTUnwrap(read(detail("issue", 7, ["closedAt": "2026-12-02T10:00:00Z"]))).lines[0].text, "opened by bob on \(opened) \u{00B7} updated \(updated)", "an open issue says nothing of a closedAt it should not have")
    }

    func testAPullRequestsLinesSayItsStateBranchesDatesChecksReviewAndSize() throws {
        let opened = Naming.dateTime(try XCTUnwrap(GithubList.date("2026-11-30T08:30:00Z")))
        let updated = Naming.dateTime(try XCTUnwrap(GithubList.date("2026-12-01T09:00:00Z")))
        let open = try XCTUnwrap(read(detail("pull", 8, ["isDraft": true, "reviewDecision": "CHANGES_REQUESTED", "checks": "failing 2", "changedFiles": 1]))).lines
        XCTAssertEqual(open[0].pills.map(\.text), ["Open", "Draft"])
        XCTAssertEqual(open[0].text, "feat \u{2192} main")
        XCTAssertEqual(open[1].text, "opened by bob on \(opened) \u{00B7} updated \(updated)")
        XCTAssertEqual(open[2].text, "Checks: failing 2 \u{00B7} Review: changes requested \u{00B7} +12 \u{2212}3 in 1 file")
        XCTAssertEqual(open[3].text, "Labels: bug \u{00B7} Assignees: carol \u{00B7} Milestone: v2")
        let merged = try XCTUnwrap(read(detail("pull", 8, ["state": "MERGED", "mergedAt": "2026-12-03T10:00:00Z", "closedAt": "2026-12-03T10:00:00Z"]))).lines
        XCTAssertEqual(merged[0].pills.map(\.text), ["Merged"])
        XCTAssertEqual(merged[1].text, "opened by bob on \(opened) \u{00B7} Merged on \(Naming.dateTime(try XCTUnwrap(GithubList.date("2026-12-03T10:00:00Z"))))")
        XCTAssertEqual(merged[2].text, "Checks: passed \u{00B7} +12 \u{2212}3 in 2 files", "no review line without a decision")
        let closed = try XCTUnwrap(read(detail("pull", 8, ["state": "CLOSED", "closedAt": "2026-12-04T10:00:00Z"]))).lines
        XCTAssertEqual(closed[0].pills.map(\.text), ["Closed"])
        XCTAssertTrue(closed[1].text.hasSuffix("Closed on \(Naming.dateTime(try XCTUnwrap(GithubList.date("2026-12-04T10:00:00Z"))))"))
    }

    func testTheFilesLineCountsWhatGhLeftOut() throws {
        let pull = try XCTUnwrap(read(detail("pull", 8, ["changedFiles": 252, "files": (0..<100).map { ["path": "f\($0)", "added": 1, "removed": 0] }])))
        XCTAssertEqual(pull.moreFiles, 152)
        XCTAssertEqual(ItemWords.moreFiles(pull.moreFiles), "152 more files")
        XCTAssertEqual(try XCTUnwrap(read(detail("pull", 8, ["changedFiles": 101, "files": (0..<100).map { ["path": "f\($0)", "added": 1, "removed": 0] }]))).moreFiles, 1)
        XCTAssertEqual(ItemWords.moreFiles(1), "1 more file")
        XCTAssertEqual(try XCTUnwrap(read(detail("pull", 8))).moreFiles, 0, "every file shown")
        XCTAssertEqual(try XCTUnwrap(read(detail("pull", 8, ["changedFiles": 1]))).moreFiles, 0, "never below zero")
    }

    func testTheEarlierCommentsLineAgreesInNumber() throws {
        XCTAssertEqual(try XCTUnwrap(read(detail("issue", 7, ["earlier": 1]))).earlierWords, "1 earlier comment not shown")
        XCTAssertEqual(try XCTUnwrap(read(detail("issue", 7, ["earlier": 12]))).earlierWords, "12 earlier comments not shown")
    }

    func testACommentsHeadingNamesItsAuthorTheStateOfAReviewAndTheDate() throws {
        let when = Naming.dateTime(try XCTUnwrap(GithubList.date("2026-12-01T10:00:00Z")))
        func heading(author: String = "carol", state: String? = nil) throws -> String {
            let comment = try XCTUnwrap(read(detail("issue", 7, ["comments": [["author": author, "body": "", "createdAt": "2026-12-01T10:00:00Z", "minimized": true, "cut": false, "url": ""].merging(state.map { ["state": $0] } ?? [:]) { $1 }]]))?.comments.first)
            return ItemLines.heading(of: comment)
        }
        XCTAssertEqual(try heading(), "carol \u{00B7} \(when)")
        XCTAssertEqual(try heading(state: "APPROVED"), "carol \u{00B7} approved \u{00B7} \(when)")
        XCTAssertEqual(try heading(state: "CHANGES_REQUESTED"), "carol \u{00B7} requested changes \u{00B7} \(when)")
        XCTAssertEqual(try heading(author: ""), when, "a deleted account has no name to show")
    }

    // MARK: where a reference opens

    func testAReferenceOfThisRepositoryOpensACardInAnyCaseAndAnotherOpensItsPageOnGithub() throws {
        let issue = try XCTUnwrap(read(detail("issue", 7)))
        func reference(_ repository: String, _ url: String = "https://github.com/other/tools/pull/4") -> ItemDetail.Reference {
            ItemDetail.Reference(number: 4, repository: repository, url: url)
        }
        XCTAssertEqual(issue.opens(reference("O/Demo"), in: "o/demo"), .card(ItemKey(kind: .pull, number: 4)), "the same repository in any case: its card, of the other kind")
        XCTAssertEqual(try XCTUnwrap(read(detail("pull", 8))).opens(reference("o/demo"), in: "o/demo"), .card(ItemKey(kind: .issue, number: 4)))
        XCTAssertEqual(issue.opens(reference("other/tools"), in: "o/demo"), .page(URL(string: "https://github.com/other/tools/pull/4")!), "another repository: never the item of that number here")
        XCTAssertEqual(issue.label(of: reference("other/tools"), in: "o/demo"), "other/tools#4")
        XCTAssertEqual(issue.label(of: reference("o/demo"), in: "o/demo"), "#4")
        XCTAssertEqual(issue.opens(reference("other/tools", "http://github.com/other/tools/pull/4"), in: "o/demo"), .nothing, "https only")
        XCTAssertEqual(issue.opens(reference("other/tools", "javascript:alert(1)"), in: "o/demo"), .nothing)
        XCTAssertEqual(issue.opens(reference("", "https://github.com/x/y/pull/4"), in: "o/demo"), .page(URL(string: "https://github.com/x/y/pull/4")!), "no repository named: the bot's address")
        XCTAssertEqual(issue.opens(reference("o/demo"), in: nil), .page(URL(string: "https://github.com/other/tools/pull/4")!), "a panel that knows no repository cannot say it is the same")
    }

    // MARK: the card's request

    func testAnIssueOpenedFromTheListAsksTheBotForItAndTheAnswerFillsTheCard() async throws {
        let r = try await listed()
        let viewer = r.github.viewer
        r.github.open(issue: try XCTUnwrap(r.github.issues.first))
        XCTAssertEqual(viewer.current, ItemKey(kind: .issue, number: 4))
        XCTAssertEqual(viewer.position, "1 of 2")
        XCTAssertNil(viewer.items.detail, "the list's copy until the answer comes")
        XCTAssertEqual(viewer.items.note, .waiting("mini"))
        await self.sent(r, 1)
        let sent = try requests(r)
        XCTAssertEqual([sent[0]["item"] as? String, sent[0]["panel"] as? String], ["issue", "github-item"])
        XCTAssertEqual(sent[0]["number"] as? Int, 4)
        await answer(r, number: 4, detail("issue", 4, ["body": "Fuller"]))
        XCTAssertEqual(viewer.items.detail?.body, "Fuller")
        XCTAssertNil(viewer.items.note)
        XCTAssertEqual(viewer.shown?.body, "Copy 4", "the list's copy stays what the arrows move over")
    }

    func testAnAnswerOfAnotherKindOrNumberIsNeverShown() async throws {
        let r = try await listed()
        r.github.open(issue: try XCTUnwrap(r.github.issues.first))
        await answer(r, number: 4, detail("pull", 4))
        XCTAssertNil(r.github.viewer.items.detail, "gh answers a pull request's number to an issue request: the card refuses it")
        XCTAssertEqual(r.github.viewer.items.note, .sentence(ItemWords.unreadable, again: true))
        r.github.viewer.items.readAgain()
        await answer(r, number: 4, nth: 2, detail("issue", 5))
        XCTAssertNil(r.github.viewer.items.detail, "another issue's answer is not this one's")
        XCTAssertEqual(r.github.viewer.items.cachedCount, 0)
    }

    func testAMoveAsksForTheNextAndOneAlreadyReadAsksNothing() async throws {
        let r = try await listed()
        r.github.open(issue: try XCTUnwrap(r.github.issues.first))
        await answer(r, number: 4, detail("issue", 4))
        r.github.viewer.move(1)
        XCTAssertEqual(r.github.viewer.current?.number, 5)
        await sent(r, 2)
        XCTAssertEqual(try requests(r).map { $0["number"] as? Int }, [4, 5])
        await answer(r, number: 5, detail("issue", 5))
        r.github.viewer.move(-1)
        XCTAssertEqual(r.github.viewer.items.detail?.number, 4, "held: shown at once")
        XCTAssertEqual(try requests(r).count, 2, "and nothing asked again")
        XCTAssertFalse(r.github.viewer.items.asking)
    }

    func testTheCacheKeepsEightAndClosingDropsIt() async throws {
        let r = try await listed()
        let items = r.github.viewer.items
        r.github.open(issue: try XCTUnwrap(r.github.issues.first))
        for n in 4...12 {
            items.show(ItemKey(kind: .issue, number: n))
            await answer(r, number: n, detail("issue", n))
        }
        XCTAssertEqual(items.cachedCount, GithubItems.cacheLimit)
        r.github.viewer.close()
        XCTAssertEqual(items.cachedCount, 0)
        XCTAssertFalse(items.asking)
        XCTAssertNil(items.current)
        XCTAssertFalse(r.github.viewer.isOpen)
    }

    func testAPullRequestOpenedFromTheListAsksForItAmongThePullRequests() async throws {
        let r = try await listed()
        XCTAssertTrue(r.github.opensPulls)
        r.github.open(pull: try XCTUnwrap(r.github.list?.prs.first))
        let viewer = r.github.viewer
        XCTAssertEqual(viewer.current, ItemKey(kind: .pull, number: 18))
        XCTAssertEqual(viewer.shownPull?.number, 18)
        XCTAssertNil(viewer.shown)
        XCTAssertEqual(viewer.position, "1 of 1")
        XCTAssertEqual(viewer.readAt, Date(timeIntervalSince1970: 1_700_000_000))
        await self.sent(r, 1)
        let sent = try requests(r)
        XCTAssertEqual(sent[0]["item"] as? String, "pull")
        XCTAssertEqual(sent[0]["number"] as? Int, 18)
        await answer(r, number: 18, detail("pull", 18))
        XCTAssertEqual(viewer.items.detail?.files?.count, 2)
    }

    func testAReferenceInTheMatchingListOpensThereAndAnyOtherOpensAlone() async throws {
        let r = try await listed()
        let viewer = r.github.viewer
        r.github.open(issue: try XCTUnwrap(r.github.issues.first))
        viewer.openReference(ItemKey(kind: .pull, number: 18))
        XCTAssertEqual(viewer.shownPull?.number, 18, "in the list: its copy")
        XCTAssertEqual(viewer.position, "1 of 1", "its place")
        XCTAssertNotNil(viewer.readAt, "its read time")
        viewer.openReference(ItemKey(kind: .issue, number: 5))
        XCTAssertEqual(viewer.shown?.number, 5, "an open issue the list holds opens with its arrows")
        XCTAssertEqual(viewer.position, "2 of 2")
        XCTAssertEqual([viewer.canMove(-1), viewer.canMove(1)], [true, false])

        viewer.openReference(ItemKey(kind: .pull, number: 99))
        XCTAssertEqual(viewer.current, ItemKey(kind: .pull, number: 99))
        XCTAssertNil(viewer.shownPull, "no copy")
        XCTAssertNil(viewer.position, "no place")
        XCTAssertNil(viewer.readAt, "no read time")
        XCTAssertEqual([viewer.canMove(-1), viewer.canMove(1)], [false, false], "no arrows")
        XCTAssertTrue(viewer.isOpen)
        XCTAssertEqual(viewer.page, URL(string: "https://github.com/o/demo"), "the address is built from the list's page")
        await r.until("the request for the lone card") { (try? self.requests(r).last?["number"] as? Int) == 99 }
        XCTAssertEqual(try requests(r).last?["item"] as? String, "pull")
        viewer.move(1)
        XCTAssertEqual(viewer.current, ItemKey(kind: .pull, number: 99), "a key does nothing to a lone card")
        await answer(r, number: 99, detail("pull", 99, ["title": "Elsewhere"]))
        XCTAssertEqual(viewer.items.detail?.title, "Elsewhere")
        viewer.openReference(ItemKey(kind: .issue, number: 3))
        XCTAssertEqual(viewer.current, ItemKey(kind: .issue, number: 3), "a closed issue the open list does not hold opens alone")
        XCTAssertNil(viewer.shown)
    }

    func testABotOfBeforeTheCardsIsNeverAskedAndTheIssueKeepsTheListsCopy() async throws {
        let r = try await listed(served: ["files", "github"])
        XCTAssertFalse(r.github.opensPulls, "a pull request's title opens nothing")
        r.github.open(issue: try XCTUnwrap(r.github.issues.first))
        XCTAssertEqual(r.github.viewer.shown?.number, 4)
        XCTAssertEqual(r.github.viewer.items.note, .update)
        XCTAssertEqual(try requests(r).count, 0)
    }

    func testClosingTheCardEndsItsRequestAndItsAnswer() async throws {
        let r = try await listed()
        r.github.open(issue: try XCTUnwrap(r.github.issues.first))
        XCTAssertTrue(r.github.viewer.items.asking)
        r.github.viewer.close()
        XCTAssertFalse(r.github.viewer.items.asking)
        await r.until("the request is deleted from the relay") { !r.log.deleted.isEmpty }
    }

    func testAChangeOfChannelClosesTheCardAndDropsItsRequest() async throws {
        let r = try await listed()
        r.github.open(issue: try XCTUnwrap(r.github.issues.first))
        await answer(r, number: 4, detail("issue", 4))
        r.github.follow(nil)
        XCTAssertFalse(r.github.viewer.isOpen)
        XCTAssertEqual(r.github.viewer.items.cachedCount, 0)
    }

    // MARK: a pull request's checks

    /// A check of `checkList` as the bot writes it (`GithubCheck`, `src/chat/seam.ts`).
    private func check(_ name: String, _ state: String, workflow: String = "CI", started: String = "2026-12-01T09:50:00Z", completed: String = "2026-12-01T09:52:05Z", url: String = "https://github.com/o/demo/actions/runs/1") -> [String: Any] {
        ["name": name, "workflow": workflow, "state": state, "startedAt": started, "completedAt": completed, "url": url]
    }

    func testAPullRequestsAnswerCarriesTheListAndAnOlderBotsAnswerHasNone() throws {
        let list = [check("build", "fail"), check("lint", "pass")]
        let item = try XCTUnwrap(read(detail("pull", 8, ["checkList": list])))
        XCTAssertEqual(item.checkList?.map(\.name), ["build", "lint"])
        XCTAssertEqual(item.checkList?.map(\.state), ["fail", "pass"])
        XCTAssertEqual(item.checkList?[0].workflow, "CI")
        XCTAssertEqual(item.lines[2].text, "Checks: passed \u{00B7} +12 \u{2212}3 in 2 files", "the summary stays")
        let older = try XCTUnwrap(read(detail("pull", 8)))
        XCTAssertNil(older.checkList, "a bot that sends no list still decodes")
        XCTAssertFalse(older.hasPendingCheck)
    }

    func testAnIssuesAnswerThatCarriesAListHasNoPendingCheck() throws {
        let issue = try XCTUnwrap(read(detail("issue", 8, ["checkList": [check("build", "pending", completed: "")]])))
        XCTAssertEqual(issue.checkList?.count, 1, "the field decodes, whatever the item")
        XCTAssertFalse(issue.hasPendingCheck, "an issue has no checks: its card never asks again for one")
    }

    func testACheckRowSaysItsMarkToneTimeAndAddress() throws {
        func row(_ json: [String: Any]) throws -> ItemDetail.Check { try XCTUnwrap(read(detail("pull", 8, ["checkList": [json]]))?.checkList?.first) }
        let passed = try row(check("a", "pass"))
        XCTAssertEqual(passed.tone, .ok)
        XCTAssertEqual(passed.mark, "\u{2713}")
        XCTAssertEqual(passed.timeWords, "2m 05s")
        XCTAssertEqual(passed.address, URL(string: "https://github.com/o/demo/actions/runs/1"))
        let failed = try row(check("b", "fail", url: "http://ci.example.com/b"))
        XCTAssertEqual(failed.tone, .fail)
        XCTAssertEqual(failed.mark, "\u{2715}")
        XCTAssertEqual(failed.timeWords, "2m 05s")
        XCTAssertNil(failed.address, "only an https address opens")
        let running = try row(check("c", "pending", completed: ""))
        XCTAssertEqual(running.tone, .pending)
        XCTAssertEqual(running.mark, "\u{25CF}")
        XCTAssertEqual(running.timeWords, "running")
        let noStart = try row(check("d", "pending", started: "", completed: ""))
        XCTAssertEqual(noStart.timeWords, "queued", "a pending check with no start has not started")
        XCTAssertEqual(try row(check("e", "pass", started: "", completed: "2026-12-01T09:52:05Z")).timeWords, "", "one time alone gives no duration")
        XCTAssertEqual(try row(check("f", "pass", completed: "not a time")).timeWords, "")
        XCTAssertEqual(try row(check("g", "pass", started: "2026-12-01T09:50:00Z", completed: "2026-12-01T09:50:07Z")).timeWords, "7s")
        XCTAssertEqual(try row(check("h", "skipped")).tone, .muted)
        XCTAssertEqual(try row(check("i", "neutral")).tone, .muted)
        XCTAssertEqual(try row(check("j", "something new")).tone, .muted, "a state this app does not know is drawn muted")
        XCTAssertNil(try row(check("k", "pass", url: "")).address)
    }

    func testACheckMissingFieldsStillDecodesAndTheCardKeepsItsOtherFields() throws {
        let item = try XCTUnwrap(read(detail("pull", 8, ["checkList": [["name": "build", "state": "pass"], [String: Any]()]])), "a check a later bot sends with fewer fields must not fail the card")
        XCTAssertEqual(item.title, "Title 8")
        XCTAssertEqual(item.checkList?.count, 2)
        let build = try XCTUnwrap(item.checkList?.first)
        XCTAssertEqual([build.name, build.state, build.workflow, build.startedAt, build.completedAt, build.url], ["build", "pass", "", "", "", ""])
        XCTAssertEqual(build.timeWords, "")
        XCTAssertNil(build.address)
        XCTAssertEqual(item.checkList?.last?.name, "", "even an empty object reads")
    }

    func testAPendingCheckIsRunningOnlyOnceItHasStarted() throws {
        func row(_ json: [String: Any]) throws -> ItemDetail.Check { try XCTUnwrap(read(detail("pull", 8, ["checkList": [json]]))?.checkList?.first) }
        XCTAssertEqual(try row(check("a", "pending", completed: "")).timeWords, "running")
        XCTAssertEqual(try row(check("b", "pending", started: "", completed: "")).timeWords, "queued")
    }

    func testACheckRowIsReadInWordsNotByItsMark() throws {
        func spoken(_ state: String, started: String = "2026-12-01T09:50:00Z", completed: String = "2026-12-01T09:52:05Z", name: String = "build") throws -> String {
            try XCTUnwrap(read(detail("pull", 8, ["checkList": [check(name, state, started: started, completed: completed)]]))?.checkList?.first).spoken
        }
        XCTAssertEqual(try spoken("fail"), "build, failed, 2m 05s")
        XCTAssertEqual(try spoken("pass"), "build, passed, 2m 05s")
        XCTAssertEqual(try spoken("pending", completed: ""), "build, running")
        XCTAssertEqual(try spoken("pending", started: "", completed: ""), "build, queued")
        XCTAssertEqual(try spoken("skipped"), "build, skipped, 2m 05s")
        XCTAssertEqual(try spoken("neutral", started: "", completed: ""), "build, neutral")
        XCTAssertEqual(try spoken("something new", started: "", completed: ""), "build", "an unknown state gets no state word")
        XCTAssertEqual(try spoken("fail", started: "", completed: "", name: ""), "failed", "no empty part is read")
    }

    func testAPullRequestHasAPendingCheckOnlyWhenTheListSaysSo() throws {
        func pending(_ states: [String]) throws -> Bool {
            try XCTUnwrap(read(detail("pull", 8, ["checkList": states.map { check("c", $0) }]))).hasPendingCheck
        }
        XCTAssertTrue(try pending(["pass", "pending"]))
        XCTAssertFalse(try pending(["pass", "fail", "skipped", "neutral"]))
        XCTAssertFalse(try pending([]))
        XCTAssertFalse(try XCTUnwrap(read(detail("pull", 8, ["checks": "pending 1/2"]))).hasPendingCheck, "the summary alone is not the list")
    }

    /// Pull request 18 answered with `extra`, laid out.
    private func card(_ extra: [String: Any]) async throws -> NSHostingView<AnyView> {
        let r = try await listed()
        r.github.open(pull: try XCTUnwrap(r.github.list?.prs.first))
        await answer(r, number: 18, detail("pull", 18, extra))
        return host(r)
    }

    func testTheCardDrawsEveryChecksRowInItsBodyAndTheHeaderHoldsNone() async throws {
        let list = (1...12).map { check("job-\($0)", $0 % 2 == 0 ? "pass" : "fail") }
        // A body taller than the card, so that the scroll's content is what the blocks make of it and not the window's height.
        let body = (1...60).map { "Paragraph \($0)." }.joined(separator: "\n\n")
        let with = try await card(["body": body, "checkList": list])
        let without = try await card(["body": body])
        XCTAssertEqual(views(NSScrollView.self, in: with).count, 1, "the card's body scrolls and no box of the rows does")
        func scroll(_ hosting: NSView) -> NSScrollView? { views(NSScrollView.self, in: hosting).max { ($0.documentView?.frame.height ?? 0) < ($1.documentView?.frame.height ?? 0) } }
        XCTAssertEqual(scroll(with)?.frame, scroll(without)?.frame, "the header is as high with the rows as without: it holds none")
        let rows = (scroll(with)?.documentView?.frame.height ?? 0) - (scroll(without)?.documentView?.frame.height ?? 0)
        XCTAssertGreaterThanOrEqual(rows, 12 * 20, "all twelve rows, at 20 points each, are in the body's content: the card holds no cap of its own")
    }

    func testAnIssueCardDrawsNoChecksRowsWhateverItsAnswerCarries() async throws {
        func card(_ extra: [String: Any]) async throws -> NSHostingView<AnyView> {
            let r = try await listed()
            r.github.open(issue: try XCTUnwrap(r.github.issues.first))
            await answer(r, number: 4, detail("issue", 4, extra))
            return host(r)
        }
        func height(_ hosting: NSView) -> CGFloat { views(NSScrollView.self, in: hosting).map { $0.documentView?.frame.height ?? 0 }.max() ?? 0 }
        let body = (1...60).map { "Paragraph \($0)." }.joined(separator: "\n\n")
        let list = (1...12).map { check("job-\($0)", "fail") }
        let with = try await card(["body": body, "checkList": list])
        let without = try await card(["body": body])
        XCTAssertGreaterThan(height(without), 0, "the body is drawn in a scroll")
        XCTAssertLessThan(abs(height(with) - height(without)), 20, "twelve rows at 20 points each would be 240 points more: an issue draws none")
    }

    /// The height of the card's scrolling content: a body taller than the card makes it what the blocks add up to.
    private func contentHeight(_ hosting: NSView) -> CGFloat { views(NSScrollView.self, in: hosting).map { $0.documentView?.frame.height ?? 0 }.max() ?? 0 }

    func testAPullRequestsChecksHaveTheirHeadingAboveTheRowsAndAnIssueAndAnEmptyListHaveNone() async throws {
        let body = (1...60).map { "Paragraph \($0)." }.joined(separator: "\n\n")
        let bare = contentHeight(try await card(["body": body]))
        XCTAssertGreaterThan(bare, 0, "the body is drawn in a scroll")
        let one = contentHeight(try await card(["body": body, "checkList": [check("build", "fail")]]))
        // The row (20 points) and the block's gaps (two of the card's spacing: before the block, and between the heading and the row) leave the heading its own line of the 13 point font.
        XCTAssertGreaterThanOrEqual(one - bare, 20 + 2 * PardnerMetrics.gap * 1.5 + 12, "a pull request with checks draws the heading above its rows")
        let empty = contentHeight(try await card(["body": body, "checkList": [[String: Any]]()]))
        XCTAssertEqual(empty, bare, accuracy: 1, "an empty list draws no heading")
        let r = try await listed()
        r.github.open(issue: try XCTUnwrap(r.github.issues.first))
        await answer(r, number: 4, detail("issue", 4, ["body": body, "checkList": [check("build", "fail")]]))
        let issueRows = contentHeight(host(r))
        let r2 = try await listed()
        r2.github.open(issue: try XCTUnwrap(r2.github.issues.first))
        await answer(r2, number: 4, detail("issue", 4, ["body": body]))
        let issueBare = contentHeight(host(r2))
        XCTAssertEqual(issueRows, issueBare, accuracy: 1, "an issue draws no heading, whatever its answer carries")
    }

    func testARowIsDrawnOtherThanTheSummaryAloneAndAPendingRowOtherThanAFinishedOne() async throws {
        // One card for each picture: a card on screen settles answers on its own task too, which a second answer in the test would race.
        func card(_ extra: [String: Any]) async throws -> Data {
            let r = try await listed()
            r.github.open(pull: try XCTUnwrap(r.github.list?.prs.first))
            await answer(r, number: 18, detail("pull", 18, extra))
            return try picture(r)
        }
        let summary = try await card([:])
        let running = try await card(["checkList": [check("build", "fail"), check("lint", "pending", completed: "")]])
        XCTAssertNotEqual(summary, running, "the rows are drawn")
        let finished = try await card(["checkList": [check("build", "fail"), check("lint", "pass")]])
        XCTAssertNotEqual(running, finished, "a pending row is drawn other than a finished one")
    }

    // MARK: the timed refresh

    /// The panel's list read, the pull request 18 opened, a clock a test drives set, and the loop started on a task of the test's.
    private func refreshing(started: Bool = true) async throws -> (FilesPanelFixture, GithubItems, TickClock, Task<Void, Error>?) {
        let r = try await listed()
        let items = r.github.viewer.items
        let clock = TickClock()
        items.pause = { try await clock.sleep($0) }
        r.github.open(pull: try XCTUnwrap(r.github.list?.prs.first))
        await sent(r, 1)
        let loop = started ? Task { try await items.keepFresh() } : nil
        return (r, items, clock, loop)
    }

    private func pendingAnswer(_ extra: [String: Any] = [:]) -> [String: Any] { detail("pull", 18, ["checkList": [check("build", "pending", completed: "")]].merging(extra) { $1 }) }

    /// One tick: the clock lets the pause go, and the loop is asleep again once its answer to the tick is done.
    private func tick(_ r: FilesPanelFixture, _ clock: TickClock) async {
        let before = clock.sleeps.count
        clock.fire()
        await r.until("the loop sleeps again") { clock.sleeps.count == before + 1 }
    }

    func testTheLoopAsksAgainEveryFifteenSecondsWhileACheckIsPending() async throws {
        let (r, items, clock, loop) = try await refreshing()
        await answer(r, number: 18, pendingAnswer())
        await r.until("the loop sleeps") { clock.sleeps.count == 1 }
        XCTAssertEqual(clock.sleeps, [.seconds(15)])
        await tick(r, clock)
        await sent(r, 2)
        let second = try requests(r)[1]
        XCTAssertEqual(second["item"] as? String, "pull")
        XCTAssertEqual(second["number"] as? Int, 18)
        loop?.cancel()
        XCTAssertNotNil(items.detail)
    }

    func testTheLoopStopsAskingWhenNoCheckIsPendingAndTheCardKeepsTheAnswer() async throws {
        let (r, items, clock, loop) = try await refreshing()
        await answer(r, number: 18, pendingAnswer())
        await r.until("the loop sleeps") { clock.sleeps.count == 1 }
        await tick(r, clock)
        await answer(r, number: 18, nth: 2, detail("pull", 18, ["checkList": [check("build", "pass")]]))
        XCTAssertFalse(try XCTUnwrap(items.detail).hasPendingCheck)
        await tick(r, clock)
        await tick(r, clock)
        XCTAssertEqual(try requests(r).count, 2, "no check is pending: the ticks ask nothing")
        loop?.cancel()
    }

    func testATickWhileARequestWaitsAsksNothing() async throws {
        let (r, items, clock, loop) = try await refreshing()
        await answer(r, number: 18, pendingAnswer())
        await r.until("the loop sleeps") { clock.sleeps.count == 1 }
        await tick(r, clock)
        await sent(r, 2)
        XCTAssertTrue(items.asking)
        await tick(r, clock)
        await tick(r, clock)
        XCTAssertEqual(try requests(r).count, 2, "the second request has no answer yet: the next ticks wait for it")
        loop?.cancel()
    }

    func testARefreshedAnswerReplacesTheEntryWhileTheCardStaysDrawn() async throws {
        let (r, items, clock, loop) = try await refreshing()
        await answer(r, number: 18, pendingAnswer(["body": "First"]))
        await r.until("the loop sleeps") { clock.sleeps.count == 1 }
        await tick(r, clock)
        await sent(r, 2)
        XCTAssertEqual(items.detail?.body, "First", "the last answer stays on screen while the new one travels")
        XCTAssertNil(items.note)
        XCTAssertEqual(items.cachedCount, 1)
        await answer(r, number: 18, nth: 2, detail("pull", 18, ["body": "Second", "checkList": [check("build", "pass")]]))
        XCTAssertEqual(items.detail?.body, "Second")
        XCTAssertEqual(items.cachedCount, 1)
        XCTAssertNil(items.note)
        loop?.cancel()
    }

    func testAFailedTickLeavesTheLastAnswerAndTheNextTickAsksAgain() async throws {
        let (r, items, clock, loop) = try await refreshing()
        await answer(r, number: 18, pendingAnswer(["body": "First"]))
        await r.until("the loop sleeps") { clock.sleeps.count == 1 }
        await tick(r, clock)
        await answer(r, number: 18, nth: 2, ["not": "a card"])
        XCTAssertEqual(items.detail?.body, "First")
        XCTAssertNil(items.note, "a failure shows only with no answer to show")
        await tick(r, clock)
        await sent(r, 3)
        loop?.cancel()
    }

    func testEightTicksNeverEvictTheShownAnswer() async throws {
        let (r, items, clock, loop) = try await refreshing()
        await answer(r, number: 18, pendingAnswer())
        await r.until("the loop sleeps") { clock.sleeps.count == 1 }
        for n in 2...9 {
            await tick(r, clock)
            await answer(r, number: 18, nth: n, pendingAnswer(["body": "Answer \(n)"]))
        }
        XCTAssertEqual(items.detail?.body, "Answer 9", "nine answers of one key, the cache's limit is eight")
        XCTAssertEqual(items.cachedCount, 1)
        loop?.cancel()
    }

    func testARefreshKeepsOneCopyOfTheKeyInTheCachesOrder() async throws {
        let (r, items, clock, loop) = try await refreshing()
        await answer(r, number: 18, pendingAnswer())
        await r.until("the loop sleeps") { clock.sleeps.count == 1 }
        await tick(r, clock)
        await answer(r, number: 18, nth: 2, pendingAnswer(["body": "Second"]))
        loop?.cancel()
        // Seven other items fill the cache to eight: the pull request, the oldest, is the one that goes with the ninth, once.
        for n in 100...106 {
            items.show(ItemKey(kind: .issue, number: n))
            await answer(r, number: n, detail("issue", n))
        }
        XCTAssertEqual(items.cachedCount, 8)
        items.show(ItemKey(kind: .issue, number: 107))
        await answer(r, number: 107, detail("issue", 107))
        XCTAssertEqual(items.cachedCount, 8)
        items.show(ItemKey(kind: .pull, number: 18))
        XCTAssertNil(items.detail, "the oldest left with the ninth: one copy of its key was kept, not two")
    }

    func testALoopStartedWithNoAnswerTicksOnceTheFirstAnswerWithAPendingCheckComes() async throws {
        let (r, items, clock, loop) = try await refreshing()
        await r.until("the loop sleeps") { clock.sleeps.count == 1 }
        XCTAssertNil(items.detail)
        await tick(r, clock)
        XCTAssertEqual(try requests(r).count, 1, "no answer yet: the tick asks nothing, and the loop goes on")
        await answer(r, number: 18, pendingAnswer())
        await tick(r, clock)
        await sent(r, 2)
        loop?.cancel()
    }

    func testCancellingTheLoopEndsItWithNoFurtherRequest() async throws {
        let (r, _, clock, loop) = try await refreshing()
        await answer(r, number: 18, pendingAnswer())
        await r.until("the loop sleeps") { clock.sleeps.count == 1 }
        let task = try XCTUnwrap(loop)
        task.cancel()
        let result = await task.result
        XCTAssertThrowsError(try result.get()) { XCTAssertTrue($0 is CancellationError) }
        clock.fire()
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertEqual(clock.sleeps.count, 1, "no second sleep")
        XCTAssertEqual(try requests(r).count, 1, "and no request after the cancellation")
    }

    func testARecheckAsksOnlyForAShownItemWithTheBotServingAndTheSettingOn() async throws {
        let r = try await listed()
        let items = r.github.viewer.items
        items.recheck()
        XCTAssertEqual(try requests(r).count, 0, "nothing shown")
        r.github.open(pull: try XCTUnwrap(r.github.list?.prs.first))
        await sent(r, 1)
        items.recheck()
        XCTAssertEqual(try requests(r).count, 1, "a request waits")
        await answer(r, number: 18, pendingAnswer())
        r.setting.on = false
        items.recheck()
        XCTAssertFalse(items.asking, "the setting is off")
        r.setting.on = true
        items.recheck()
        XCTAssertTrue(items.asking)
        await sent(r, 2)
    }

    // MARK: drawn

    private func picture(_ r: FilesPanelFixture) throws -> Data {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: AnyView(GithubItemView(viewer: r.github.viewer).frame(width: 760, height: 640).background(PardnerColor.bg)))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 760, height: 640), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        addTeardownBlock { window.close() }
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
        hosting.layoutSubtreeIfNeeded()
        let rep = try XCTUnwrap(hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds))
        hosting.cacheDisplay(in: hosting.bounds, to: rep)
        return try XCTUnwrap(rep.tiffRepresentation)
    }

    func testTheCardIsDrawnFromTheAnswerForAnIssueAPullRequestAndALoneItem() async throws {
        let comments: [[String: Any]] = [
            ["author": "bob", "body": "A **comment**.", "createdAt": "2026-12-01T10:00:00Z", "minimized": false, "cut": true, "url": ""],
            ["author": "carol", "body": "", "createdAt": "2026-12-01T11:00:00Z", "minimized": true, "cut": false, "url": ""],
            ["author": "dave", "body": String(repeating: "long line of text ", count: 1500), "createdAt": "2026-12-01T12:00:00Z", "minimized": false, "cut": false, "url": "", "state": "APPROVED"],
        ]
        let references: [[String: Any]] = [["number": 9, "repository": "o/demo", "url": "https://github.com/o/demo/pull/9"], ["number": 4, "repository": "other/tools", "url": "https://github.com/other/tools/pull/4"]]
        let r = try await listed()
        r.github.open(issue: try XCTUnwrap(r.github.issues.first))
        let copy = try picture(r)
        await answer(r, number: 4, detail("issue", 4, ["comments": comments, "earlier": 3, "bodyCut": true, "closedBy": references, "status": "In progress"]))
        let issue = try picture(r)
        XCTAssertNotEqual(copy, issue, "the answer's lines, references and comments are drawn over the list's copy")
        r.github.viewer.openReference(ItemKey(kind: .pull, number: 18))
        await answer(r, number: 18, detail("pull", 18, ["comments": comments, "changedFiles": 150, "closes": references, "isDraft": true, "reviewDecision": "APPROVED"]))
        let pull = try picture(r)
        XCTAssertNotEqual(issue, pull)
        r.github.viewer.openReference(ItemKey(kind: .pull, number: 99))
        let lone = try picture(r)
        XCTAssertNotEqual(pull, lone, "a lone card has its number and no more until the answer comes")
        await answer(r, number: 99, detail("pull", 99, ["title": "Elsewhere"]))
        XCTAssertNotEqual(lone, try picture(r))
    }

    // MARK: fix round 2 of the hand test

    private func views<V: NSView>(_ type: V.Type, in view: NSView) -> [V] {
        ((view as? V).map { [$0] } ?? []) + view.subviews.flatMap { views(type, in: $0) }
    }

    private func host(_ r: FilesPanelFixture) -> NSHostingView<AnyView> {
        _ = NSApplication.shared
        PardnerFonts.register()
        let hosting = NSHostingView(rootView: AnyView(GithubItemView(viewer: r.github.viewer).frame(width: 760, height: 640).background(PardnerColor.bg)))
        let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 760, height: 640), styleMask: [.titled], backing: .buffered, defer: false)
        window.contentView = hosting
        window.isReleasedWhenClosed = false
        window.orderFront(nil)
        addTeardownBlock { window.close() }
        settle(hosting)
        return hosting
    }

    private func settle(_ hosting: NSView, _ seconds: Double = 0.3) {
        RunLoop.main.run(until: Date().addingTimeInterval(seconds))
        hosting.layoutSubtreeIfNeeded()
    }

    func testABodyAndACommentPastTheMarkdownBoundAreDrawnInMonospaceTextViewsOnceTheAnswerArrives() async throws {
        let r = try await listed()
        r.github.open(issue: try XCTUnwrap(r.github.issues.first))
        let body = String(repeating: "b", count: CodeSpans.most + 1), comment = String(repeating: "c", count: CodeSpans.most + 1)
        let small = String(repeating: "d", count: CodeSpans.most)
        let comments: [[String: Any]] = [bodyComment("bob", comment), bodyComment("carol", small)]
        await answer(r, number: 4, detail("issue", 4, ["body": body, "comments": comments]))
        let hosting = host(r)
        XCTAssertEqual(views(NSTextView.self, in: hosting).filter { $0.string == body }.count, 1, "the body past the bound is a text view, not one SwiftUI Text")
        XCTAssertEqual(views(NSTextView.self, in: hosting).filter { $0.string == comment }.count, 1, "and so is a comment")
        XCTAssertEqual(views(NSTextView.self, in: hosting).filter { $0.string == small }.count, 0, "a comment at the bound stays Markdown")
    }

    private func bodyComment(_ author: String, _ body: String) -> [String: Any] {
        ["author": author, "body": body, "createdAt": "2026-12-01T10:00:00Z", "minimized": false, "cut": false, "url": ""]
    }

    func testWithTheSettingOffAMoveAsksNothingAndTheCardSaysSoInsteadOfWaiting() async throws {
        let r = try await listed()
        let items = r.github.viewer.items
        r.github.open(issue: try XCTUnwrap(r.github.issues.first))
        XCTAssertTrue(items.asking, "the request of the first issue waits")
        r.setting.on = false
        r.github.viewer.move(1)
        XCTAssertFalse(items.asking, "the request of the issue left is not the wait for the one shown")
        XCTAssertEqual(items.note, .sentence(ItemWords.off, again: false))
        await items.settle()
        XCTAssertEqual(items.note, .sentence(ItemWords.off, again: false), "and the card does not turn it into an unreadable one")
        r.setting.on = true
        XCTAssertEqual(items.note, .sentence(ItemWords.notSent, again: true), "with the setting on again it offers Read again")
        items.readAgain()
        XCTAssertTrue(items.asking)
    }

    func testAHeaderFromTheListsCopyKeepsTheLabelsAndTheCommentCount() {
        func issue(comments: Int) -> GithubList.Issue {
            GithubList.Issue(number: 4, title: "T", state: "OPEN", labels: [.init(name: "bug", color: "d73a4a"), .init(name: "ui", color: "000000")], author: "bob", comments: comments,
                             updatedAt: "2026-12-01T09:00:00Z", body: "x", url: "https://github.com/o/demo/issues/4", status: "In progress")
        }
        let lines = ItemLines.header(detail: nil, issue: issue(comments: 2), pull: nil)
        XCTAssertEqual(lines.count, 1)
        XCTAssertEqual(lines[0].pills.map(\.text), ["Open", "In progress", "bug", "ui"])
        XCTAssertTrue(lines[0].text.hasSuffix("\u{00B7} 2 comments"), lines[0].text)
        XCTAssertTrue(ItemLines.header(detail: nil, issue: issue(comments: 1), pull: nil)[0].text.hasSuffix("1 comment"))
        XCTAssertFalse(ItemLines.header(detail: nil, issue: issue(comments: 0), pull: nil)[0].text.contains("comment"), "no count for none")
    }

    func testTheArrowsResetTheScrollPosition() async throws {
        let r = try await listed(body: String(repeating: "A line of the body.\\n\\n", count: 400))
        r.github.open(issue: try XCTUnwrap(r.github.issues.first))
        let hosting = host(r)
        func scroll() throws -> NSScrollView {
            try XCTUnwrap(views(NSScrollView.self, in: hosting).max { ($0.documentView?.frame.height ?? 0) < ($1.documentView?.frame.height ?? 0) })
        }
        let first = try scroll()
        XCTAssertGreaterThan(first.documentView?.frame.height ?? 0, first.contentView.bounds.height + 400, "the body is longer than the card")
        first.contentView.scroll(to: NSPoint(x: 0, y: 400))
        first.reflectScrolledClipView(first.contentView)
        XCTAssertEqual(first.contentView.bounds.origin.y, 400, accuracy: 1)
        r.github.viewer.move(1)
        settle(hosting)
        XCTAssertEqual(try scroll().contentView.bounds.origin.y, 0, accuracy: 1, "the next issue starts at its top")
    }

    func testAProfileNotReadYetIsAWaitAndTheCardAsksWhenTheBotServesIt() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served, profile: false)
        let items = r.github.viewer.items
        items.use(r.githubPlace)
        r.github.viewer.open(lone: ItemKey(kind: .issue, number: 7))
        XCTAssertNil(items.served)
        XCTAssertNil(items.note, "no send failure for a profile that is not read")
        await items.settle()
        XCTAssertNil(items.note, "nor an unreadable card")
        r.tell(panels: Self.served)
        items.servedChanged()
        XCTAssertTrue(items.asking, "the profile came: the card asks")
        await sent(r, 1)
        XCTAssertEqual(try requests(r).first?["number"] as? Int, 7)
        items.servedChanged()
        XCTAssertEqual(try requests(r).count, 1, "and a request that waits is not asked again")
    }

    func testRefreshingThePanelDropsTheCardsHeldBesidesTheOneShown() async throws {
        let r = try await listed()
        let items = r.github.viewer.items
        r.github.open(issue: try XCTUnwrap(r.github.issues.first))
        await answer(r, number: 4, detail("issue", 4))
        r.github.viewer.move(1)
        await answer(r, number: 5, detail("issue", 5))
        XCTAssertEqual(items.cachedCount, 2)
        r.github.refresh()
        XCTAssertEqual(items.cachedCount, 1, "the one shown stays")
        XCTAssertEqual(items.detail?.number, 5)
        r.github.viewer.move(-1)
        XCTAssertTrue(items.asking, "a card opened again after Refresh asks again")
        await self.sent(r, 3)
    }
}
