// The commit card's rules (commit window design, sections 3, 5 and 6): the bot's answer decoded, git's diff lines kept whole, what a file's fold holds, and the card's model
// over the stand-in link of `FilesPanelFixture`: its request (with `sha`), the answer matched to the hash shown, the cache of 8, the arrows, the folds, the update line, and
// every closing ending the request and its answer. Fixtures are synthetic.
@testable import Conversation
import Foundation
@testable import Relay
@testable import Screens
import XCTest

/// Set by an observation's `onChange`, which is not isolated.
private final class Told: @unchecked Sendable { var value = false }

@MainActor
final class GithubCommitTests: XCTestCase {
    private static let served = ["files", "github", "commit"]
    /// Distinct full hashes: `hash(0)` is forty zeros.
    private static func hash(_ n: Int) -> String { String(repeating: String(n, radix: 16), count: 40).prefix(40).description }

    private func entry(_ n: Int) -> String {
        #"{"sha":"\#(Self.hash(n))","author":"Ada","date":"2026-12-03T11:00:00+01:00","subject":"Commit \#(n)"}"#
    }

    private func detail(_ n: Int, files: String? = nil, parents: String? = nil, committer: String = "Ada", message: String = "Commit message\n\nA body.", cut: Bool = false) -> FetchOutcome {
        let file = #"{"path":"a.txt","status":"M","added":1,"removed":1,"binary":false,"hunks":"@@ -1 +1 @@\n-old\n+new","cut":false}"#
        return .file(Data(#"""
        {"sha":"\#(Self.hash(n))","parents":[\#(parents ?? "\"" + Self.hash(n + 1) + "\"")],"author":"Ada","authorDate":"2026-12-03T11:00:00+01:00","committer":"\#(committer)",
        "committerDate":"2026-12-03T11:00:00+01:00","message":"\#(message.replacingOccurrences(of: "\n", with: "\\n"))","messageCut":\#(cut),"files":[\#(files ?? file)],"filesCut":false}
        """#.utf8))
    }

    private func fields(_ draft: OutboxDraft) throws -> [String: Any] { try XCTUnwrap(JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any]) }

    /// The panel's list read with `count` commits, then the card opened on the `at`th.
    private func opened(_ r: FilesPanelFixture, count: Int = 3, at: Int = 0) async throws -> GithubCommitWindow {
        await r.github.follow(r.githubPlace, thread: "ab12").value
        r.log.blobs = [FilesPanelFixture.githubBlob(commits: (0..<count).map(entry).joined(separator: ","))]
        r.answer(panel: "github")
        await r.github.settleAnswered()
        let commits = try XCTUnwrap(r.github.list?.commits)
        r.github.open(commit: commits[at])
        return try XCTUnwrap(r.github.viewer.commit)
    }

    /// The card's request `n` (the panel's own is the first), answered with `blob` and settled.
    private func answer(_ r: FilesPanelFixture, _ window: GithubCommitWindow, request n: Int, _ blob: FetchOutcome) async {
        r.log.blobs = [blob]
        r.answer(request: n, panel: "commit")
        await window.settle()
    }

    private func requests(_ r: FilesPanelFixture) -> [(Data, OutboxDraft)] { r.log.sent.filter { $0.1.content.contains("\"panel\":\"commit\"") } }

    // MARK: the answer

    func testTheAnswerDecodesWithHunksNullEmptyAndLongAndWithAMissingOptional() throws {
        let long = String(repeating: "+line\\n", count: 3000) + "+end"
        let json = #"""
        {"sha":"\#(Self.hash(1))","parents":[],"author":"Ada","authorDate":"2026-12-03T11:00:00Z","committer":"Ada","committerDate":"2026-12-03T11:00:00Z","message":"m","messageCut":false,
        "files":[{"path":"a","status":"A","added":3000,"removed":0,"binary":false,"hunks":"\#(long)","cut":true},
                 {"path":"b","status":"M","added":0,"removed":0,"binary":false,"hunks":null,"cut":false},
                 {"path":"c","status":"R","oldPath":"old","added":0,"removed":0,"binary":false,"hunks":"","cut":false},
                 {"path":"d","status":"A","added":0,"removed":0,"binary":true,"hunks":"","cut":false}],"filesCut":true}
        """#
        let read = try XCTUnwrap(CommitDetail.read(Data(json.utf8)))
        XCTAssertEqual(read.files.map(\.path), ["a", "b", "c", "d"])
        XCTAssertEqual(read.files[0].hunks?.hasSuffix("+end"), true)
        XCTAssertNil(read.files[1].hunks, "null: the bot's read did not reach the file")
        XCTAssertEqual(read.files[2].hunks, "", "empty: a file with no hunk")
        XCTAssertEqual([read.files[0].oldPath, read.files[2].oldPath], [nil, "old"], "an optional the bot leaves out")
        XCTAssertEqual(read.files[2].title, "old -> c")
        XCTAssertEqual(read.files[0].title, "a")
        XCTAssertTrue(read.filesCut)
        XCTAssertNil(CommitDetail.read(Data(#"{"sha":"x"}"#.utf8)), "a shape that is not an answer")
        XCTAssertNil(CommitDetail.read(Data("not json".utf8)))
    }

    func testTheSummaryCountsTheFilesTheAnswerHolds() throws {
        func summary(_ files: [String]) throws -> String {
            let read = try XCTUnwrap(CommitDetail.read(Data(#"{"sha":"x","parents":[],"author":"a","authorDate":"","committer":"a","committerDate":"","message":"","messageCut":false,"files":[\#(files.joined(separator: ","))],"filesCut":false}"#.utf8)))
            return read.summary
        }
        func file(_ added: Int, _ removed: Int) -> String { #"{"path":"p","status":"M","added":\#(added),"removed":\#(removed),"binary":false,"hunks":"","cut":false}"# }
        XCTAssertEqual(try summary([]), "No files changed.")
        XCTAssertEqual(try summary([file(3, 1)]), "1 file changed, +3 -1")
        XCTAssertEqual(try summary([file(3, 1), file(2, 5)]), "2 files changed, +5 -6")
    }

    func testACutAnswerStatesNoTotalThatIsFalse() throws {
        let file = #"{"path":"p","status":"M","added":3,"removed":1,"binary":false,"hunks":"","cut":false}"#
        let read = try XCTUnwrap(CommitDetail.read(Data(#"{"sha":"x","parents":[],"author":"a","authorDate":"","committer":"a","committerDate":"","message":"","messageCut":false,"files":[\#(file),\#(file)],"filesCut":true}"#.utf8)))
        XCTAssertEqual(read.summary, "2+ files changed", "the files shown are the first ones: a count and the +/- over them are lower bounds, not totals")
    }

    func testAFilesRowsAreMadeOnceWhenItIsReadAndNotAtEveryPass() throws {
        let json = #"{"sha":"x","parents":[],"author":"a","authorDate":"","committer":"a","committerDate":"","message":"","messageCut":false,"files":[{"path":"p","status":"M","added":1,"removed":1,"binary":false,"hunks":"@@ -1 +1 @@\n-a\n+b","cut":false}],"filesCut":false}"#
        let file = try XCTUnwrap(CommitDetail.read(Data(json.utf8))?.files.first)
        // Both reads are alive together, so that a second parse could not reuse the first one's memory.
        guard case .diff(let first, _) = file.content, case .diff(let second, _) = file.content else { return XCTFail("a diff") }
        let (one, two) = (first.withUnsafeBufferPointer { $0.baseAddress }, second.withUnsafeBufferPointer { $0.baseAddress })
        XCTAssertEqual(one, two, "a pass over the body reads the rows made at decode; a second parse would make others")
    }

    func testWhatAFoldHoldsIsTheDiffOrTheSentenceForAFileWithNone() {
        func file(status: String = "M", binary: Bool = false, hunks: String?, cut: Bool = false) -> CommitDetail.File {
            CommitDetail.File(path: "p", status: status, added: 0, removed: 0, binary: binary, hunks: hunks, cut: cut)
        }
        XCTAssertEqual(file(binary: true, hunks: "").content, .sentence("Binary file, not shown."))
        XCTAssertEqual(file(hunks: nil).content, .sentence("Not shown: the diff is over 512 KiB."))
        XCTAssertEqual(file(status: "A", hunks: "").content, .sentence("Empty file."))
        XCTAssertEqual(file(status: "D", hunks: "").content, .sentence("Empty file."))
        XCTAssertEqual(file(status: "R", hunks: "").content, .sentence("No text changes (a rename or a mode change)."))
        XCTAssertEqual(file(status: "M", hunks: "").content, .sentence("No text changes (a rename or a mode change)."))
        XCTAssertEqual(file(hunks: "@@ -1 +1 @@\n-a\n+b", cut: true).content, .diff(rows: [[DiffLine(git: "@@ -1 +1 @@"), DiffLine(git: "-a"), DiffLine(git: "+b")]], cut: true))
    }

    func testADiffIsInRowsOfTheThreadsLengthAndNoLineIsLost() {
        let lines = (1...450).map { "+line \($0)" }
        let rows = CommitDetail.File.rows(of: lines.joined(separator: "\n"))
        XCTAssertEqual(rows.map(\.count), [200, 200, 50], "at LinePreview.rowLines, as the thread draws a long diff")
        XCTAssertEqual(rows.flatMap { $0 }.map(\.text), lines)
        XCTAssertEqual(CommitDetail.File.rows(of: "").count, 0)
        XCTAssertEqual(CommitDetail.File.rows(of: "+a\r\n+b").flatMap { $0 }.map(\.text), ["+a\r", "+b"], "a line ends at \\n alone: a \\r stays in its line")
    }

    func testGitLinesAreKeptWholeAndTintedByTheirFirstCharacterWhileADaemonLineStillSplits() {
        // The cases of the review's probe: a content line that looks like the daemon's `<sign><square> <number> <text>`.
        for (line, tint) in [("@@ -1,3 +1,3 @@", DiffTint.plain), ("+   7 apples", .added), ("-    42 files changed", .removed), ("     100 Continue", .plain), ("\\ No newline at end of file", .plain)] {
            let read = DiffLine(git: line)
            XCTAssertEqual([read.sign, read.number, read.text], ["", "", line], line)
            XCTAssertEqual(read.tint, tint, line)
        }
        let daemon = DiffLine("+\u{1F7E9}  7 text")
        XCTAssertEqual([daemon.sign, daemon.number, daemon.text], ["+", " 7", "text"])
        XCTAssertEqual(DiffLine("+   7 apples").sign, "+", "the daemon's parser takes the git line for a numbered one: that is why git's lines have their own")
        XCTAssertEqual(DiffRowText(lines: [DiffLine(git: "+   7 apples")]).lines.map(\.text), ["+   7 apples"])
        XCTAssertEqual(DiffRowText.pieces([DiffLine(git: "+   7 apples"), DiffLine(git: " 100 Continue")]).map { String($0.characters) }, ["+   7 apples\n", " 100 Continue"])
    }

    // MARK: the request and the answer

    func testTheRequestIsAPanelsPromptWithTheHashAboutTheChannel() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r, at: 1)
        await r.until("the request") { !self.requests(r).isEmpty }
        let (to, draft) = try XCTUnwrap(requests(r).first)
        XCTAssertEqual(to, r.panels)
        let f = try fields(draft)
        XCTAssertEqual(f["text"] as? String, "/commit")
        XCTAssertEqual(f["panel"] as? String, "commit")
        XCTAssertEqual(f["open"] as? Bool, true)
        XCTAssertEqual(f["sha"] as? String, Self.hash(1), "the commit clicked, by its full hash")
        XCTAssertEqual(f["about"] as? [String: String], ["channel": String(repeating: "3f", count: 32)])
        XCTAssertEqual(window.note, .waiting("mini"))
        XCTAssertEqual(window.entry.subject, "Commit 1", "the list's own fields stand until the answer")
        XCTAssertEqual(window.position, "2 of 3")
        XCTAssertEqual(window.address?.absoluteString, "https://github.com/o/demo/commit/\(Self.hash(1))")
    }

    func testTheAnswerFillsTheCardAndIsReadOnce() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r)
        await r.until("the request") { !self.requests(r).isEmpty }
        await answer(r, window, request: 2, detail(0))
        let shown = try XCTUnwrap(window.detail)
        XCTAssertEqual(shown.message, "Commit message\n\nA body.")
        XCTAssertNil(window.note)
        r.github.sweep()
        await r.until("the request and the bot's messages are deleted") { !r.log.deleted.isEmpty }
    }

    func testAnAnswerThatNamesAnotherHashFillsNothing() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r, at: 0)
        await r.until("the request") { !self.requests(r).isEmpty }
        await answer(r, window, request: 2, detail(5))
        XCTAssertNil(window.detail, "the card shows the commit asked, never another")
        XCTAssertEqual(window.note, .sentence(CommitWords.unreadable, again: true))
        window.move(1)
        XCTAssertNil(window.detail, "and it was not cached under either hash")
    }

    func testAMoveReplacesTheRequestThatWaitsAndDeletesIt() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r)
        await r.until("the first request") { self.requests(r).count == 1 }
        window.move(1)
        await r.until("the second request") { self.requests(r).count == 2 }
        XCTAssertEqual(try fields(requests(r)[1].1)["sha"] as? String, Self.hash(1))
        // The first request's answer comes late: it is read by nobody and deleted with its request.
        let late = r.answer(request: 2, panel: "commit")
        r.github.sweep()
        await r.until("the replaced request is deleted with its answer") { r.log.deleted.contains { $0.1.contains(late) } }
        XCTAssertNil(window.detail)
    }

    func testACommitReadComesFromTheCacheAtOnceAndAsksNothing() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r)
        await r.until("the request") { self.requests(r).count == 1 }
        await answer(r, window, request: 2, detail(0))
        window.move(1)
        await r.until("the next commit is asked") { self.requests(r).count == 2 }
        await answer(r, window, request: 3, detail(1))
        window.move(-1)
        XCTAssertEqual(window.detail?.sha, Self.hash(0), "shown at once")
        XCTAssertNil(window.note)
        // A request is waited for from the moment it is asked (`pending` is set before its task runs), so no turn of the run loop is needed to see there is none.
        XCTAssertFalse(window.asking, "no request for a commit already read")
        XCTAssertEqual(requests(r).count, 2)
    }

    func testAMoveToACommitAlreadyReadGivesUpTheRequestThatWaitsForTheOneLeft() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r)
        await r.until("the request") { self.requests(r).count == 1 }
        await answer(r, window, request: 2, detail(0))
        window.move(1)
        await r.until("the next commit is asked") { self.requests(r).count == 2 }
        window.move(-1)
        XCTAssertEqual(window.detail?.sha, Self.hash(0))
        XCTAssertNil(window.note, "the commit is shown, not a wait")
        // The request of the commit left is deleted, with the answer the bot gives it later.
        let late = r.answer(request: 3, panel: "commit")
        r.github.sweep()
        await r.until("the given-up request is deleted") { r.log.deleted.contains { $0.1.contains(late) } }
        XCTAssertEqual(window.detail?.sha, Self.hash(0), "its answer fills nothing")
        XCTAssertEqual(requests(r).count, 2)
    }

    func testTheCacheHoldsEightCommitsAndTheOldestGoesFirst() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r, count: 10)
        for n in 0..<10 {
            await r.until("request \(n)") { self.requests(r).count == n + 1 }
            await answer(r, window, request: n + 2, detail(n))
            if n < 9 { window.move(1) }
        }
        XCTAssertEqual(requests(r).count, 10)
        XCTAssertEqual(window.cachedCount, 8, "ten read, the last eight held")
        XCTAssertEqual(window.residentCount, 8, "and no ninth copy in the exchange")
        // Back on 9, 8, ..., 2: the last eight read, each from the cache.
        for _ in 0..<7 { window.move(-1) }
        XCTAssertEqual(window.entry.subject, "Commit 2")
        XCTAssertNotNil(window.detail, "the eighth from the end is still held")
        window.move(-1)
        XCTAssertEqual(window.entry.subject, "Commit 1")
        XCTAssertNil(window.detail, "the ninth was dropped")
        await r.until("the dropped commit is asked again") { self.requests(r).count == 11 }
        XCTAssertEqual(try fields(requests(r)[10].1)["sha"] as? String, Self.hash(1))
    }

    func testTheArrowsStopAtBothEnds() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r, count: 3, at: 0)
        XCTAssertEqual([window.canMove(-1), window.canMove(1)], [false, true])
        window.move(-1)
        XCTAssertEqual(window.position, "1 of 3", "a step past the first stays on it")
        window.move(1)
        window.move(1)
        XCTAssertEqual(window.position, "3 of 3")
        XCTAssertEqual([window.canMove(-1), window.canMove(1)], [true, false])
        window.move(1)
        XCTAssertEqual(window.position, "3 of 3")
        XCTAssertEqual([r.github.viewer.canMove(-1), r.github.viewer.canMove(1)], [true, false], "the viewer's keys reach the card")
        r.github.viewer.move(-1)
        XCTAssertEqual(r.github.viewer.position, "2 of 3")
    }

    func testACommitWithOneFileOpensItAndOneWithMoreStartsFolded() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r)
        await r.until("the request") { self.requests(r).count == 1 }
        await answer(r, window, request: 2, detail(0))
        XCTAssertTrue(window.isOpen(0), "one file: open")
        window.toggle(0)
        XCTAssertFalse(window.isOpen(0), "the owner folds it")
        let two = #"{"path":"a","status":"M","added":1,"removed":0,"binary":false,"hunks":"@@ -1 +1 @@\n+x","cut":false},{"path":"b","status":"M","added":1,"removed":0,"binary":false,"hunks":"@@ -1 +1 @@\n+y","cut":false}"#
        window.move(1)
        await r.until("the next request") { self.requests(r).count == 2 }
        await answer(r, window, request: 3, detail(1, files: two))
        XCTAssertEqual([window.isOpen(0), window.isOpen(1)], [false, false], "more than one file: folded, and the set was reset by the move")
        window.toggle(1)
        XCTAssertEqual([window.isOpen(0), window.isOpen(1)], [false, true])
        window.move(-1)
        window.move(1)
        XCTAssertEqual([window.isOpen(0), window.isOpen(1)], [false, false], "the folds reset on every move")
    }

    func testTheCommitterShowsOnlyWhenItDiffersAndAMergeSaysSo() throws {
        let same = try XCTUnwrap(CommitDetail.read({ guard case .file(let d) = detail(0) else { return Data() }; return d }()))
        XCTAssertFalse(same.showsCommitter)
        XCTAssertFalse(same.isMerge)
        let other = try XCTUnwrap(CommitDetail.read({ guard case .file(let d) = detail(0, parents: "\"\(Self.hash(1))\",\"\(Self.hash(2))\"", committer: "Bob") else { return Data() }; return d }()))
        XCTAssertTrue(other.showsCommitter)
        XCTAssertTrue(other.isMerge)
    }

    // MARK: the bot, and its sentences

    func testABotWithoutCommitIsAskedNothingAndTheCardSaysToUpdate() async throws {
        let r = FilesPanelFixture(panelsServed: ["files", "github"])
        let window = try await opened(r)
        XCTAssertFalse(window.asking, "its profile lists no commit panel: nothing waits")
        XCTAssertTrue(requests(r).isEmpty)
        XCTAssertEqual(window.note, .update)
        XCTAssertEqual(CommitWords.update, "Update the bot to read a commit here.")
        XCTAssertEqual(window.entry.subject, "Commit 0", "the list's fields stay")
        window.move(1)
        XCTAssertFalse(window.asking)
        XCTAssertTrue(requests(r).isEmpty)
    }

    func testASettingTurnedOffWithTheCardOpenSaysSoWithNoReadAgain() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r)
        await r.until("the request") { self.requests(r).count == 1 }
        await answer(r, window, request: 2, detail(0))
        r.setting.on = false
        window.move(1)
        XCTAssertEqual(window.note, .sentence(CommitWords.off, again: false), "its own sentence, and nothing to read again while the panel is off")
        XCTAssertEqual(CommitWords.off, "The GitHub panel is turned off in Settings. Turn it on to read a commit.")
        XCTAssertFalse(window.asking)
        XCTAssertEqual(requests(r).count, 1, "nothing was sent")
        r.setting.on = true
        window.readAgain()
        XCTAssertEqual(window.note, .waiting("mini"), "turned on again, it asks")
    }

    func testASettingTurnedBackOnLeavesTheCardAWayToRead() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r)
        await r.until("the request") { self.requests(r).count == 1 }
        await answer(r, window, request: 2, detail(0))
        r.setting.on = false
        window.move(1)
        XCTAssertEqual(window.note, .sentence(CommitWords.off, again: false))
        r.setting.on = true
        // Before any `readAgain()`: the commit shown has no detail, no wait and no request, so the card must offer the way to ask.
        XCTAssertNil(window.detail)
        XCTAssertEqual(window.note, .sentence(CommitWords.notSent, again: true))
        window.readAgain()
        XCTAssertEqual(window.note, .waiting("mini"))
        await r.until("the request goes") { self.requests(r).count == 2 }
    }

    func testASettingTurnedOffWhileACommitWaitsGivesUpItsRequestAndTheNextCardSaysOff() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r)
        await r.until("the request") { self.requests(r).count == 1 }
        XCTAssertEqual(window.note, .waiting("mini"))
        r.setting.on = false
        window.move(1)
        XCTAssertEqual(window.note, .sentence(CommitWords.off, again: false), "the card shows the commit it is on, not the wait of the one it left")
        XCTAssertFalse(window.asking)
        XCTAssertEqual(requests(r).count, 1, "nothing was sent for the commit shown")
        // The request of the commit left is given up: it is deleted when the reading holds it, whatever the bot answers.
        let late = r.answer(request: 2, panel: "commit")
        r.github.sweep()
        await r.until("the request is deleted with its answer") { r.log.deleted.contains { $0.1.contains(late) } }
        XCTAssertNil(window.detail)
    }

    func testAnAnswerForAnotherCommitOfTheCardIsCachedUnderItsOwnHash() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r, at: 0)
        await r.until("the request") { self.requests(r).count == 1 }
        await answer(r, window, request: 2, detail(1))
        XCTAssertNil(window.detail, "the card shows the commit asked, never another")
        XCTAssertEqual(window.note, .sentence(CommitWords.unreadable, again: true))
        window.move(1)
        XCTAssertNotNil(window.detail, "the commit the bot did answer is one of the card's: it was kept, not thrown away")
        XCTAssertFalse(window.asking, "and it asks nothing")
        XCTAssertEqual(window.residentCount, 1)
    }

    func testTheNoteIsTrackedAgainWhenTheSettingChanges() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r)
        await r.until("the request") { self.requests(r).count == 1 }
        // The setting is a switch of the General pane, which nothing observes: the card is told when it changes (the view hears it from `@AppStorage`).
        let told = Told()
        withObservationTracking { _ = window.note } onChange: { told.value = true }
        r.setting.on = false
        XCTAssertFalse(told.value)
        window.settingChanged()
        XCTAssertTrue(told.value)
        // A card with its detail has no note to redraw, and is still told.
        await answer(r, window, request: 2, detail(0))
        let again = Told()
        withObservationTracking { _ = window.note } onChange: { again.value = true }
        window.settingChanged()
        XCTAssertTrue(again.value)
    }

    func testARefusalIsShownInTheBotsWordsWithNoReadAgainAndARestartOffersIt() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r)
        await r.until("the request") { self.requests(r).count == 1 }
        r.answer(request: 2, list: false, sentence: "git could not find this commit.", panel: "commit")
        await window.settle()
        XCTAssertEqual(window.note, .sentence("git could not find this commit.", again: false))
        window.move(1)
        await r.until("the next request") { self.requests(r).count == 2 }
        r.cut(request: 3, panel: "commit")
        await window.settle()
        XCTAssertEqual(window.note, .sentence("mini restarted before it answered. Read again.", again: true))
        window.readAgain()
        await r.until("asked again") { self.requests(r).count == 3 }
        XCTAssertEqual(try fields(requests(r)[2].1)["sha"] as? String, Self.hash(1))
        XCTAssertEqual(window.note, .waiting("mini"))
    }

    // MARK: closing

    func testEveryClosingReachesTheOneCloseThatEndsTheRequest() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        var window = try await opened(r)
        await r.until("the request") { self.requests(r).count == 1 }
        // Close, Esc, a channel change and the window appearing again all call the viewer's close.
        r.github.viewer.close()
        XCTAssertNil(r.github.viewer.commit)
        XCTAssertFalse(r.github.viewer.isOpen)
        let prompt = r.answer(request: 2, panel: "commit")
        r.github.sweep()
        await r.until("closing while the request waited leaves no request and no answer") { r.log.deleted.contains { $0.1.contains(prompt) } }
        // A place change closes it too.
        window = try await opened(r)
        await r.until("the request") { self.requests(r).count == 2 }
        await r.github.follow(.init(channel: FilesPanelFixture.id(0x40), thread: nil, bot: r.mini)).value
        XCTAssertNil(r.github.viewer.commit, "another channel: no card")
        _ = window
    }

    func testClosingWithTheAnswerAlreadyOnTheRelayDeletesItUnread() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r)
        await r.until("the request") { self.requests(r).count == 1 }
        let prompt = r.answer(request: 2, panel: "commit") // the answer is in the reading; the card has not settled it
        r.github.viewer.close()
        XCTAssertNil(window.detail, "nothing was read")
        r.github.sweep()
        await r.until("the request and its answer are deleted") { r.log.deleted.contains { $0.1.contains(prompt) } }
        XCTAssertTrue(r.log.fetched.filter { $0.1 == Data(repeating: 0x72, count: 32) }.isEmpty, "the blob was never fetched")
    }

    func testClosingDropsTheCacheAndAnotherCardOpensWithNoneOfIt() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r)
        await r.until("the request") { self.requests(r).count == 1 }
        await answer(r, window, request: 2, detail(0))
        XCTAssertNotNil(window.detail)
        r.github.viewer.close()
        XCTAssertNil(window.detail, "the cache went with the card")
        r.github.open(commit: try XCTUnwrap(r.github.list?.commits.first))
        await r.until("a new card asks again") { self.requests(r).count == 2 }
    }

    func testAnIssueOpenedAfterACommitClosesTheCommitCard() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await opened(r)
        await r.until("the request") { self.requests(r).count == 1 }
        let issue = try XCTUnwrap(r.github.issues.first)
        r.github.open(issue: issue)
        XCTAssertNil(r.github.viewer.commit)
        XCTAssertEqual(r.github.viewer.shown?.number, issue.number)
        let prompt = r.answer(request: 2, panel: "commit")
        r.github.sweep()
        await r.until("the commit's request is deleted") { r.log.deleted.contains { $0.1.contains(prompt) } }
        _ = window
    }
}
