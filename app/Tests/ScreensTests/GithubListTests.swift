// The GitHub panel's rules (files and GitHub panels design, sections 6 and 7): the bot's blob decoded, the pills and lines of a row, the words of a refusal, the
// address a number opens and the text a ticked item adds to a message. Plain values: no window. The blob's shape is `GithubPanel` in `src/chat/seam.ts`.
import Foundation
@testable import Screens
import XCTest

@MainActor
final class GithubListTests: XCTestCase {
    private func list(prs: String = "", issues: String = "", commits: String = "", errors: String = "[]", openIssues: Int? = nil) -> Data {
        Data(#"{"repository":"o/demo","defaultBranch":"main","readAt":1700000000000,"prs":[\#(prs)],"issues":[\#(issues)],"commits":[\#(commits)],"errors":\#(errors)\#(openIssues.map { #","openIssues":\#($0)"# } ?? "")}"#.utf8)
    }

    private func pull(checks: String = "none", review: String = "", draft: Bool = false) -> GithubList.Pull {
        GithubList.Pull(number: 18, title: "Add a flag", author: "ada", updatedAt: "2026-12-02T08:00:00Z", isDraft: draft, headRefName: "feat/flag", baseRefName: "main",
                        reviewDecision: review, checks: checks, url: "https://github.com/o/demo/pull/18")
    }

    // MARK: the blob

    func testTheBotsBlobIsDecodedWithGhsNames() throws {
        guard case .file(let data) = FilesPanelFixture.githubBlob() else { return XCTFail("a blob") }
        let read = try XCTUnwrap(GithubList.read(data))
        XCTAssertEqual([read.repository, read.defaultBranch], ["o/demo", "main"])
        XCTAssertEqual(read.readAt, 1_700_000_000_000)
        XCTAssertEqual(read.prs.map(\.number), [18])
        XCTAssertEqual(read.prs.first?.author, "ada")
        XCTAssertEqual(read.prs.first?.checks, "failing 2")
        XCTAssertEqual(read.issues.map(\.number), [4, 3])
        XCTAssertEqual(read.issues.first?.labels, [.init(name: "bug", color: "d73a4a")])
        XCTAssertEqual(read.issues.first?.comments, 3)
        XCTAssertEqual(read.commits.first?.sha.count, 40)
        XCTAssertEqual(read.commits.first?.short, "0123456")
        XCTAssertEqual(read.openIssues.map(\.number), [4], "a closed issue, which a bot of before the open list sends, is not listed")
        XCTAssertNil(read.totalOpen, "a bot of before the count sends none")
        XCTAssertNil(read.issues.first?.status)
    }

    /// The blob as `github-panel.test.ts` asserts it for the open list: an issue's planning status and GitHub's count of the open issues.
    func testAnIssueCarriesItsStatusAndTheBlobTheCountOfOpenIssues() throws {
        let data = list(issues: #"""
        {"number":7,"title":"Crash","state":"OPEN","labels":[{"name":"bug","color":"d73a4a"}],"author":"bob","comments":0,"updatedAt":"2026-12-01T09:00:00Z","body":"","url":"https://github.com/o/demo/issues/7","status":"In progress"},
        {"number":6,"title":"Later","state":"OPEN","labels":[],"author":"bob","comments":0,"updatedAt":"2026-12-01T09:00:00Z","body":"","url":"https://github.com/o/demo/issues/6","status":"Backlog"},
        {"number":5,"title":"Plain","state":"OPEN","labels":[],"author":"bob","comments":0,"updatedAt":"2026-12-01T09:00:00Z","body":"","url":"https://github.com/o/demo/issues/5"}
        """#, openIssues: 412)
        let read = try XCTUnwrap(GithubList.read(data))
        XCTAssertEqual(read.totalOpen, 412)
        XCTAssertEqual(read.issues.map(\.status), ["In progress", "Backlog", nil])
        XCTAssertEqual(read.issues.map(\.isInProgress), [true, false, false])
        XCTAssertEqual(read.issues[0].pills, [GithubPill(text: "In progress", tone: .waiting), GithubPill(text: "bug", tone: .neutral)], "the status first, then the labels")
        XCTAssertEqual(read.issues[1].pills, [], "no other status is shown")
        XCTAssertEqual(read.issues[2].pills, [])
    }

    /// The blob as `github-panel.test.ts` asserts it (`panel.prs`, `panel.issues`, `panel.commits`): an author is a plain login, a bot's included.
    func testTheBlobTheBotsOwnTestAssertsIsDecoded() throws {
        let data = Data(#"""
        {"repository":"alice/demo","defaultBranch":"main","readAt":1790000000000,
         "prs":[{"number":18,"title":"Add a --version flag","author":"alice","updatedAt":"2026-12-02T08:00:00Z","isDraft":true,"headRefName":"feature","baseRefName":"main","reviewDecision":"REVIEW_REQUIRED","checks":"failing 1","url":"https://github.com/alice/demo/pull/18"},
                {"number":19,"title":"Bump a thing","author":"app/helper","updatedAt":"2026-12-02T09:00:00Z","isDraft":false,"headRefName":"bump","baseRefName":"main","reviewDecision":"","checks":"none","url":"https://github.com/alice/demo/pull/19"},
                {"number":20,"title":"Slow build","author":"alice","updatedAt":"2026-12-02T10:00:00Z","isDraft":false,"headRefName":"slow","baseRefName":"main","reviewDecision":"","checks":"pending 4/9","url":"https://github.com/alice/demo/pull/20"}],
         "issues":[{"number":7,"title":"Crash on start","state":"OPEN","labels":[{"name":"bug","color":"d73a4a"}],"author":"bob","comments":3,"updatedAt":"2026-12-01T00:00:00Z","body":"It crashes.\n\nSteps: run it.","url":"https://github.com/alice/demo/issues/7"}],
         "commits":[{"sha":"0123456789abcdef0123456789abcdef01234567","author":"alice","date":"2026-12-03T11:00:00+00:00","subject":"b.txt"}],
         "errors":[]}
        """#.utf8)
        let read = try XCTUnwrap(GithubList.read(data), "every pull request's author is a string, as the bot writes it")
        XCTAssertEqual(read.prs.map(\.author), ["alice", "app/helper", "alice"])
        XCTAssertEqual(read.prs.map(\.reviewDecision), ["REVIEW_REQUIRED", "", ""])
        XCTAssertEqual(read.prs.map(\.checks), ["failing 1", "none", "pending 4/9"], "the words `checksOf` returns (github-panel.test.ts)")
        XCTAssertEqual(read.prs.last?.pills.map(\.text), ["Checks pending 4/9"])
        XCTAssertEqual(read.issues.first?.labels, [.init(name: "bug", color: "d73a4a")])
        XCTAssertEqual(read.commits.map(\.author), ["alice"])
        XCTAssertEqual(read.prs.first?.line(now: Date(timeIntervalSince1970: 1_790_000_000)).hasPrefix("#18 \u{00B7} opened by alice"), true)
    }

    func testARepositoryOrBranchTheBotCouldNotNameIsNull() throws {
        let data = Data(#"{"repository":null,"defaultBranch":null,"readAt":1,"prs":[],"issues":[],"commits":[],"errors":[{"source":"commits","message":"git could not read the commits, or took too long."}]}"#.utf8)
        let read = try XCTUnwrap(GithubList.read(data))
        XCTAssertNil(read.repository)
        XCTAssertNil(read.defaultBranch)
        XCTAssertNil(read.page, "no repository, no link")
        XCTAssertEqual(read.failure(of: "commits"), "git could not read the commits, or took too long.")
        XCTAssertNil(read.failure(of: "prs"))
    }

    func testBytesThatAreNoListAreNil() {
        XCTAssertNil(GithubList.read(Data("not json".utf8)))
        XCTAssertNil(GithubList.read(Data(#"{"repository":"o/demo"}"#.utf8)), "a blob with no lists is no answer")
        XCTAssertNil(GithubList.read(Data()))
    }

    func testAStateTheBotAddsLaterStillReadsAsClosedOrOpenByItsWord() {
        func issue(_ state: String) -> GithubList.Issue { .init(number: 1, title: "", state: state, labels: [], author: "", comments: 0, updatedAt: "", body: "", url: "") }
        XCTAssertTrue(issue("OPEN").isOpen)
        XCTAssertTrue(issue("open").isOpen)
        XCTAssertFalse(issue("CLOSED").isOpen)
        XCTAssertFalse(issue("").isOpen)
    }

    // MARK: the pills

    func testTheChecksPillsFollowTheBotsWords() {
        XCTAssertEqual(pull(checks: "passed").pills, [GithubPill(text: "Checks passed", tone: .good)])
        XCTAssertEqual(pull(checks: "pending 4/9").pills, [GithubPill(text: "Checks pending 4/9", tone: .waiting, spoken: "Checks pending, 4 of 9 done")], "what the bot sends: the runs done over all of them")
        XCTAssertEqual(pull(checks: "pending 0/1").pills.map(\.text), ["Checks pending 0/1"])
        XCTAssertEqual(pull(checks: "pending 12/30").pills.map(\.text), ["Checks pending 12/30"])
        XCTAssertEqual(pull(checks: "pending 12/30").pills.map(\.spoken), ["Checks pending, 12 of 30 done"], "VoiceOver reads `4/9` as a date, so the pill says it in words")
        XCTAssertNil(pull(checks: "passed").pills[0].spoken, "the other pills are read as they are written")
        // The state is pending whatever is wrong with the counts, so the pill says so and leaves the numbers out: a value that is not two ASCII-digit numbers around a slash, with a total of at least 1 and no more done than the total, has none.
        for odd in ["pending ", "pending 4", "pending x/9", "pending 4/x", "pending 4/9/1", "pending 4/x/9", "pending 10/9", "pending 4/0", "pending -1/9", "pending +4/9", "pending 4 / 9", "pending /9", "pending 4/"] {
            XCTAssertEqual(pull(checks: odd).pills, [GithubPill(text: "Checks pending", tone: .waiting)], "'\(odd)'")
        }
        XCTAssertEqual(pull(checks: "failing 1").pills, [GithubPill(text: "1 check failing", tone: .bad)])
        XCTAssertEqual(pull(checks: "failing 2").pills, [GithubPill(text: "2 checks failing", tone: .bad)])
        XCTAssertEqual(pull(checks: "failing 12").pills.map(\.text), ["12 checks failing"])
        XCTAssertTrue(pull(checks: "none").pills.isEmpty, "no checks, no pill")
        for odd in ["", "failing", "failing x", "failing 0", "failing -1", "unknown", "pending" /* no released bot sends it bare */, "pendingx", "Pending"] { XCTAssertTrue(pull(checks: odd).pills.isEmpty, "'\(odd)'") }
    }

    func testTheReviewPillsFollowGhsDecision() {
        XCTAssertEqual(pull(review: "REVIEW_REQUIRED").pills, [GithubPill(text: "Review required", tone: .waiting)])
        XCTAssertEqual(pull(review: "CHANGES_REQUESTED").pills, [GithubPill(text: "Changes requested", tone: .bad)])
        XCTAssertEqual(pull(review: "APPROVED").pills, [GithubPill(text: "Approved", tone: .good)])
        XCTAssertTrue(pull(review: "").pills.isEmpty, "a repository with no required review")
        XCTAssertTrue(pull(review: "SOMETHING_LATER").pills.isEmpty)
    }

    func testADraftHasItsPillAfterTheOthers() {
        XCTAssertEqual(pull(checks: "passed", review: "APPROVED", draft: true).pills.map(\.text), ["Checks passed", "Approved", "Draft"])
        XCTAssertEqual(pull(draft: true).pills.map(\.text), ["Draft"])
    }

    // MARK: the lines

    func testAPullRequestsLineNamesTheAuthorTheAgeAndTheBranches() {
        let now = GithubList.date("2026-12-02T08:05:00Z")!
        XCTAssertEqual(pull().line(now: now), "#18 \u{00B7} opened by ada \u{00B7} updated 5 min ago \u{00B7} feat/flag into main")
    }

    func testAPartTheBotLeftEmptyIsLeftOutOfTheLine() {
        let now = GithubList.date("2026-12-02T08:05:00Z")!
        let bare = GithubList.Pull(number: 7, title: "", author: "", updatedAt: "not a date", isDraft: false, headRefName: "", baseRefName: "main", reviewDecision: "", checks: "none", url: "")
        XCTAssertEqual(bare.line(now: now), "#7", "no author, no readable time, no head")
    }

    func testAnIssuesLineAddsItsCommentsAndACommitsLineItsAuthorAndDay() throws {
        let now = GithubList.date("2026-12-02T09:00:00Z")!
        guard case .file(let data) = FilesPanelFixture.githubBlob() else { return XCTFail("a blob") }
        let read = try XCTUnwrap(GithubList.read(data))
        XCTAssertEqual(read.issues[0].line(now: now), "#4 \u{00B7} opened by bob \u{00B7} updated \(Naming.dateTime(GithubList.date("2026-12-01T09:00:00Z")!)) \u{00B7} 3 comments")
        XCTAssertEqual(read.issues[1].line(now: now), "#3 \u{00B7} opened by bob \u{00B7} updated \(Naming.dateTime(GithubList.date("2026-11-01T09:00:00Z")!))", "no comment, no count")
        XCTAssertEqual(read.commits[0].line, "Ada \u{00B7} \(Naming.dateTime(GithubList.date("2026-12-03T11:00:00+01:00")!))")
        let one = GithubList.Issue(number: 1, title: "", state: "OPEN", labels: [], author: "", comments: 1, updatedAt: "", body: "", url: "")
        XCTAssertEqual(one.line(now: now), "#1 \u{00B7} 1 comment")
    }

    // MARK: the issue's card

    /// An issue as the card reads it: `created` and `closed` are the bot's strings, nil for a bot of before they were sent.
    private func issue(state: String = "OPEN", comments: Int = 0, created: String? = "2026-11-30T08:30:00Z", closed: String? = nil, author: String = "bob") -> GithubList.Issue {
        GithubList.Issue(number: 355, title: "An issue in a window", state: state, labels: [], author: author, comments: comments, updatedAt: "2026-12-04T09:00:00Z", body: "", url: "",
                         createdAt: created, closedAt: closed)
    }

    func testAnIssueDecodesWithAndWithoutTheTwoDatesAnOlderBotDoesNotSend() throws {
        let with = #"{"number":7,"title":"t","state":"CLOSED","labels":[],"author":"bob","comments":0,"createdAt":"2026-11-30T08:30:00Z","updatedAt":"2026-12-01T00:00:00Z","closedAt":"2026-12-02T10:00:00Z","body":"","url":""}"#
        let without = #"{"number":7,"title":"t","state":"OPEN","labels":[],"author":"bob","comments":0,"updatedAt":"2026-12-01T00:00:00Z","body":"","url":""}"#
        let empty = #"{"number":7,"title":"t","state":"OPEN","labels":[],"author":"bob","comments":0,"createdAt":"2026-11-30T08:30:00Z","updatedAt":"2026-12-01T00:00:00Z","closedAt":"","body":"","url":""}"#
        let read = try XCTUnwrap(GithubList.read(self.list(issues: [with, without, empty].joined(separator: ","))))
        XCTAssertEqual(read.issues.map(\.createdAt), ["2026-11-30T08:30:00Z", nil, "2026-11-30T08:30:00Z"])
        XCTAssertEqual(read.issues.map(\.closedAt), ["2026-12-02T10:00:00Z", nil, ""], "the bot's empty string is a closedAt of an open issue")
    }

    func testTheFooterSentenceSaysWhatTheCardsDo() {
        XCTAssertEqual(GithubWords.readOnly, "Pull requests and commits open read-only. Change them on GitHub.")
    }

    func testTheCommentsAreWordedAsTheRowWritesThemAndZeroSaysNothing() {
        XCTAssertNil(issue(comments: 0).commentsWords)
        XCTAssertEqual(issue(comments: 1).commentsWords, "1 comment")
        XCTAssertEqual(issue(comments: 3).commentsWords, "3 comments")
        XCTAssertEqual(issue(comments: 3).line(now: Date()).hasSuffix("3 comments"), true, "the row says it as before")
    }

    func testTimesOfGhAndOfGitAreRead() {
        XCTAssertEqual(GithubList.date("2026-12-03T10:00:00Z"), GithubList.date("2026-12-03T11:00:00+01:00"), "the same instant, written with an offset")
        XCTAssertNotNil(GithubList.date("2026-12-03T10:00:00.250Z"))
        XCTAssertNil(GithubList.date(""))
        XCTAssertNil(GithubList.date("yesterday"))
    }

    // MARK: addresses

    func testOnlyAnHttpsAddressIsOpened() {
        XCTAssertEqual(GithubList.address("https://github.com/o/demo/pull/18")?.absoluteString, "https://github.com/o/demo/pull/18")
        for bad in ["http://github.com/o/demo", "file:///etc/passwd", "javascript:alert(1)", "github.com/o/demo", "", "https://", "ssh://github.com/o/demo"] {
            XCTAssertNil(GithubList.address(bad), bad)
        }
    }

    func testTheRepositorysPageIsBuiltFromAnOwnerAndNameAlone() throws {
        func page(_ repository: String?) throws -> URL? {
            let json = repository.map { "\"\($0)\"" } ?? "null"
            return try XCTUnwrap(GithubList.read(Data(#"{"repository":\#(json),"defaultBranch":null,"readAt":1,"prs":[],"issues":[],"commits":[],"errors":[]}"#.utf8))).page
        }
        XCTAssertEqual(try page("o/demo")?.absoluteString, "https://github.com/o/demo")
        XCTAssertEqual(try page("mona_octocorp/my.repo-2")?.absoluteString, "https://github.com/mona_octocorp/my.repo-2")
        XCTAssertEqual(try page("o/.github")?.absoluteString, "https://github.com/o/.github", "a name that starts with a dot is fine; only dots alone climb a path")
        XCTAssertEqual(try page("o/a..")?.absoluteString, "https://github.com/o/a..")
        for bad in ["o", "o/demo/extra", "../x/y", "o/ demo", "o/de mo", "-o/demo", "https://evil.example/x", "o/demo?x=1", "o/demo#x", "", "o/..", "o/.", "o/..."] {
            XCTAssertNil(try page(bad), "'\(bad)'")
        }
    }

    // MARK: words

    func testTheBotsMachineIsReadAsTheBotsName() {
        XCTAssertEqual(GithubWords.named("gh is not installed on the bot's machine.", bot: "mini"), "gh is not installed on mini's machine.")
        XCTAssertEqual(GithubWords.named("gh on the bot's machine is not signed in to GitHub (exit 4): no token", bot: "my bot"), "gh on my bot's machine is not signed in to GitHub (exit 4): no token")
        XCTAssertEqual(GithubWords.named("This folder has no GitHub remote.", bot: "mini"), "This folder has no GitHub remote.", "a sentence that names no machine is as it came")
        XCTAssertEqual(GithubWords.named("The issue was not created. gh could not be started on the bot's machine.", bot: "mini"), "The issue was not created. gh could not be started on mini's machine.")
    }

    func testAnAlertKeepsTheCommandInCodeAndTakesNoLinkFromGhsWords() {
        let shown = GithubWords.alert("Open `claude` in its folder, then refresh. See [x](https://evil.example) too.", bot: "mini")
        XCTAssertTrue(String(shown.characters).contains("claude"))
        XCTAssertFalse(String(shown.characters).contains("`"), "the backticks are Markdown, not text")
        XCTAssertFalse(shown.runs.contains { $0.link != nil }, "gh's own words never become a link")
        XCTAssertEqual(String(GithubWords.alert("", bot: "mini").characters), "")
    }

    func testTheAgeWordsAreTheFilesPanelsOnes() {
        let now = Date(timeIntervalSince1970: 1_700_000_000)
        XCTAssertEqual(PanelAge.words(now.addingTimeInterval(-59), now: now), "just now")
        XCTAssertEqual(PanelAge.words(now.addingTimeInterval(-60), now: now), "1 min ago")
        XCTAssertEqual(PanelAge.words(now.addingTimeInterval(-3600), now: now), "1 h ago")
        XCTAssertEqual(PanelAge.words(now.addingTimeInterval(-86_400), now: now), Naming.dateTime(now.addingTimeInterval(-86_400)))
        XCTAssertEqual(PanelAge.words(now.addingTimeInterval(30), now: now), "just now", "a clock a little ahead")
    }

    // MARK: what a tick adds to a message

    func testEachKindOfReferenceIsOneLineOfTheMessage() {
        let lines = Reference.lines(of: [
            .pullRequest(number: 18, title: "Add a --version flag to the CLI", url: "https://github.com/o/r/pull/18"),
            .issue(number: 4, title: "Crash on an empty file", url: "https://github.com/o/r/issues/4"),
            .commit(sha: "0123456789abcdef0123456789abcdef01234567", subject: "Fix the thing"),
        ])
        XCTAssertEqual(lines, """
        Pull request #18 Add a --version flag to the CLI: https://github.com/o/r/pull/18
        Issue #4 Crash on an empty file: https://github.com/o/r/issues/4
        Commit 0123456 Fix the thing
        """)
    }

    func testFilesAreOneLineFirstThenTheGithubLinesInTheOrderTicked() {
        let lines = Reference.lines(of: [.commit(sha: "abcdef0123", subject: "S"), .path("/w/a"), .pullRequest(number: 1, title: "T", url: "u"), .path("/w/b")])
        XCTAssertEqual(lines, "Files: /w/a, /w/b\nCommit abcdef0 S\nPull request #1 T: u")
        XCTAssertEqual(ComposerModel.composed("Look", [.issue(number: 2, title: "T", url: "u")]), "Look\n\nIssue #2 T: u")
        XCTAssertEqual(ComposerModel.composed("", [.issue(number: 2, title: "T", url: "u")]), "Issue #2 T: u")
    }

    func testATitleIsOneLineAndAMissingAddressLeavesNoColon() {
        XCTAssertEqual(Reference.lines(of: [.pullRequest(number: 3, title: "Two\nlines\r\nof it ", url: "")]), "Pull request #3 Two lines of it")
        XCTAssertEqual(Reference.lines(of: [.commit(sha: "abc", subject: "")]), "Commit abc", "a short sha is kept whole, and no title leaves no trailing space")
        XCTAssertEqual(Reference.lines(of: [.issue(number: 5, title: "caf\u{E9} \u{1F600}", url: "https://github.com/o/r/issues/5")]), "Issue #5 caf\u{E9} \u{1F600}: https://github.com/o/r/issues/5")
    }

    func testAChipNamesTheItemAndEachKindHasItsSymbol() {
        XCTAssertEqual(Reference.pullRequest(number: 18, title: "T", url: "u").name, "PR #18")
        XCTAssertEqual(Reference.issue(number: 4, title: "T", url: "u").name, "Issue #4")
        XCTAssertEqual(Reference.commit(sha: "0123456789", subject: "S").name, "0123456")
        XCTAssertEqual(Reference.path("/w/a.txt").name, "a.txt")
        XCTAssertEqual(Set([Reference.path("/a"), .pullRequest(number: 1, title: "", url: ""), .issue(number: 1, title: "", url: ""), .commit(sha: "a", subject: "")].map(\.symbol)).count, 4)
    }
}
