// A panel's request that was replaced, closed or given up is deleted with the bot's answers to it, also those that come after (files and GitHub panels design, D4;
// issue #357, review of U2, R1). The relay's echo of a request comes before the bot's start and its answer, so the first sweep finds the request alone: the entry stays
// until the bot's answer is final, and what the bot sends meanwhile goes too. Every panel asks through the same `FileOpener`, so each has its case. Synthetic content.
@testable import Conversation
import Foundation
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class PanelLateAnswerTests: XCTestCase {
    private static let served = ["files", "github", "commit"]
    private static func hash(_ n: Int) -> String { String(repeating: String(n, radix: 16), count: 40).prefix(40).description }

    private func deleted(_ r: FilesPanelFixture) -> Set<Data> { Set(r.log.deleted.flatMap { $0.1.map(\.name) }) }

    /// The echo of request `n` is read and swept: the request goes, and the bot has said nothing yet.
    private func echoed(_ r: FilesPanelFixture, request n: Int, panel: String, sweep: () -> Void) async -> MessageRef {
        let prompt = r.answer(request: n, panel: panel, started: false)
        sweep()
        await r.until("the request alone is deleted") { self.deleted(r).contains(prompt.name) }
        return prompt
    }

    /// The bot's start and answer come now: both are deleted, with the blob they carry.
    private func lateAnswerGoes(_ r: FilesPanelFixture, request n: Int, prompt: MessageRef, panel: String, sweep: () -> Void) async {
        let late = r.botAnswers(request: n, to: prompt, panel: panel)
        sweep()
        await r.until("the bot's start and answer are deleted") { Set(late).isSubset(of: self.deleted(r)) }
        XCTAssertEqual(r.opener.supersededKept, 0, "its answer is final: the entry goes")
    }

    func testTheFilesPanelDeletesAnAnswerThatComesAfterARefresh() async throws {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        r.model.refresh()
        await r.until("the second request") { r.log.sent.count == 2 }
        let prompt = await echoed(r, request: 1, panel: "files") { r.model.sweep() }
        XCTAssertEqual(r.opener.supersededKept, 1, "the bot has not answered: the entry stays")
        await lateAnswerGoes(r, request: 1, prompt: prompt, panel: "files") { r.model.sweep() }
    }

    func testTheGithubPanelDeletesAnAnswerThatComesAfterARefresh() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await r.github.follow(r.githubPlace, thread: "ab12").value
        r.github.refresh()
        await r.until("the second request") { r.log.sent.count == 2 }
        let prompt = await echoed(r, request: 1, panel: "github") { r.github.sweep() }
        await lateAnswerGoes(r, request: 1, prompt: prompt, panel: "github") { r.github.sweep() }
    }

    func testTheIssueFormDeletesAnAnswerThatComesAfterItClosed() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        await r.github.follow(r.githubPlace, thread: "ab12").value
        r.log.blobs = [FilesPanelFixture.githubBlob()]
        r.answer(panel: "github")
        await r.github.settleAnswered() // the panel's own request is read: only the issue's is left to count
        r.github.present = {}
        r.github.newIssue()
        let form = try XCTUnwrap(r.github.form)
        form.title = "T"
        form.create()
        await r.until("the issue request") { r.log.sent.contains { $0.1.content.contains("\"panel\":\"issue\"") } }
        let n = r.log.sent.count
        r.github.closeIssue()
        let prompt = await echoed(r, request: n, panel: "issue") { r.github.sweep() }
        await lateAnswerGoes(r, request: n, prompt: prompt, panel: "issue") { r.github.sweep() }
    }

    func testTheCommitCardDeletesAnAnswerThatComesAfterTheCardClosed() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        _ = try await openedCard(r)
        await r.until("the request") { self.commitRequests(r) == 1 }
        r.github.viewer.close()
        let prompt = await echoed(r, request: 2, panel: "commit") { r.github.sweep() }
        await lateAnswerGoes(r, request: 2, prompt: prompt, panel: "commit") { r.github.sweep() }
    }

    func testTheCommitCardDeletesAnAnswerThatComesAfterAMove() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served)
        let window = try await openedCard(r)
        await r.until("the request") { self.commitRequests(r) == 1 }
        window.move(1)
        await r.until("the next request") { self.commitRequests(r) == 2 }
        let prompt = await echoed(r, request: 2, panel: "commit") { r.github.sweep() }
        await lateAnswerGoes(r, request: 2, prompt: prompt, panel: "commit") { r.github.sweep() }
    }

    func testTheItemCardDeletesAnAnswerThatComesAfterTheCardClosedAndAfterAMove() async throws {
        let r = FilesPanelFixture(panelsServed: Self.served + ["github-item"])
        await r.github.follow(r.githubPlace, thread: "ab12").value
        r.log.blobs = [FilesPanelFixture.githubBlob()]
        r.answer(panel: "github")
        await r.github.settleAnswered()
        let items = r.github.viewer.items
        let requests = { r.log.sent.filter { $0.1.content.contains("\"panel\":\"github-item\"") }.count }
        r.github.open(pull: try XCTUnwrap(r.github.list?.prs.first))
        await r.until("the request") { requests() == 1 }
        items.show(ItemKey(kind: .pull, number: 19))
        await r.until("the next request") { requests() == 2 }
        let moved = await echoed(r, request: 2, panel: "github-item") { r.github.sweep() }
        await lateAnswerGoes(r, request: 2, prompt: moved, panel: "github-item") { r.github.sweep() }
        r.github.viewer.close()
        let closed = await echoed(r, request: 3, panel: "github-item") { r.github.sweep() }
        await lateAnswerGoes(r, request: 3, prompt: closed, panel: "github-item") { r.github.sweep() }
    }

    func testARefusalAndARestartAreFinalToo() async throws {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        r.model.refresh()
        await r.until("the second request") { r.log.sent.count == 2 }
        let prompt = await echoed(r, request: 1, panel: "files") { r.model.sweep() }
        r.deliver(kind: 6, from: r.mini, json: [:], name: Data(repeating: 0x31, count: 16), re: prompt)
        r.model.sweep()
        await r.until("the cut is deleted") { self.deleted(r).contains(Data(repeating: 0x31, count: 16)) }
        XCTAssertEqual(r.opener.supersededKept, 0, "a restart that cut the request ends the wait")
    }

    func testAMessageOfAnotherSenderToTheRequestIsLeftAlone() async throws {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        r.model.refresh()
        await r.until("the second request") { r.log.sent.count == 2 }
        let prompt = await echoed(r, request: 1, panel: "files") { r.model.sweep() }
        let stranger = Data(repeating: 0x99, count: 32), strangers = Data(repeating: 0x98, count: 16)
        r.deliver(kind: 5, from: stranger, json: ["markdown": "no", "panel": "files"], name: strangers, re: prompt)
        let late = r.botAnswers(request: 1, to: prompt, panel: "files")
        r.model.sweep()
        await r.until("the bot's are deleted") { Set(late).isSubset(of: self.deleted(r)) }
        XCTAssertFalse(deleted(r).contains(strangers), "only the bot the request went to is read")
        XCTAssertEqual(r.opener.supersededKept, 0)
    }

    /// `count` requests of the Files panel replaced and not held yet; none was read.
    private func queuedUnread(_ r: FilesPanelFixture, count: Int) -> [MessageRef] {
        let prompts = (0..<count).map { MessageRef(device: r.app, name: Data(repeating: UInt8($0 + 1), count: 16)) }
        for prompt in prompts { r.opener.supersede(channel: r.panels, prompt: prompt) }
        return prompts
    }

    private func echo(_ r: FilesPanelFixture, _ prompt: MessageRef) {
        r.deliver(kind: 2, from: r.app, json: ["text": "/files", "open": true, "panel": "files"], name: prompt.name, to: r.mini)
    }

    func testARequestNotHeldYetIsNeverDroppedWhateverTheCount() async throws {
        let r = FilesPanelFixture()
        // Offline: more moves than the cap, and no echo comes. Each entry is kept; the outbox that holds the requests bounds them (a move is one request), and a request the
        // relay refuses leaves the list below.
        let prompts = queuedUnread(r, count: FileOpener.supersededMost + 8)
        XCTAssertEqual(r.opener.supersededKept, prompts.count)
        // The oldest request's echo comes at last: it is deleted all the same.
        echo(r, prompts[0])
        r.opener.sweep()
        await r.until("the oldest request is deleted") { self.deleted(r).contains(prompts[0].name) }
    }

    func testARequestTheRelayRefusedLeavesTheList() async throws {
        let r = FilesPanelFixture()
        let prompts = queuedUnread(r, count: 3)
        r.opener.take(undelivered: [r.panels: [OutboxItemRow(name: prompts[1].name, kind: 2, to: r.mini, re: nil, content: "{}", state: .refused)]])
        XCTAssertEqual(r.opener.supersededKept, 2, "a request that is never read has no echo to wait for")
        r.opener.take(undelivered: [r.channel: [OutboxItemRow(name: prompts[0].name, kind: 2, to: r.mini, re: nil, content: "{}", state: .refused)]])
        XCTAssertEqual(r.opener.supersededKept, 2, "a refusal in another channel names no request of this one")
    }

    func testEntriesDeletedOnceAreBoundedAndTheOldestGoesFirst() async throws {
        let r = FilesPanelFixture()
        let prompts = queuedUnread(r, count: FileOpener.supersededMost + 8)
        for prompt in prompts { echo(r, prompt) }
        r.opener.sweep()
        await r.until("every request is deleted once") { prompts.allSatisfy { self.deleted(r).contains($0.name) } }
        XCTAssertEqual(r.opener.supersededKept, FileOpener.supersededMost, "the bots have not answered: the cap applies now, to what was deleted once")
        // The newest is still waited for, the oldest no longer.
        let (oldest, newest) = (try XCTUnwrap(prompts.first), try XCTUnwrap(prompts.last))
        let (kept, dropped) = (Data(repeating: 0xA1, count: 16), Data(repeating: 0xA2, count: 16))
        r.deliver(kind: 5, from: r.mini, json: ["markdown": "", "panel": "files"], name: kept, re: newest)
        r.deliver(kind: 5, from: r.mini, json: ["markdown": "", "panel": "files"], name: dropped, re: oldest)
        r.opener.sweep()
        await r.until("the newest's answer is deleted") { self.deleted(r).contains(kept) }
        XCTAssertFalse(deleted(r).contains(dropped))
    }

    func testTheOpenerNamesWhatItDeletedToThePanelsChannel() {
        let r = FilesPanelFixture()
        let prompt = MessageRef(device: r.app, name: Data(repeating: 0x5A, count: 16))
        r.opener.supersede(channel: r.panels, prompt: prompt)
        XCTAssertEqual(r.opener.panels?.lateReplyPrompts(), [prompt], "a late answer to it is panel traffic when the channel is chosen")
    }

    // MARK: the real reading (a deletion forgets the request)

    func testALateAnswerIsDeletedWithNoPanelViewToSweepIt() async throws {
        let r = FilesPanelFixture()
        r.deleteForReal()
        await r.model.follow(r.place()).value
        r.model.refresh()
        await r.until("the second request") { r.log.sent.count == 2 }
        // No `sweep()` is called from here on: nothing stands for a view.
        let prompt = r.answer(request: 1, panel: "files", started: false)
        await r.until("the request is deleted when the reading holds it") { self.deleted(r).contains(prompt.name) }
        let late = r.botAnswers(request: 1, to: prompt, panel: "files")
        await r.until("the late start and answer are deleted") { Set(late).isSubset(of: self.deleted(r)) }
        XCTAssertEqual(r.opener.supersededKept, 0)
    }

    func testAnEntryEndsOnAnyAnswerOfItsBotWhateverItsBody() async throws {
        for kind in [5, 6, 7] {
            let r = FilesPanelFixture()
            await r.model.follow(r.place()).value
            r.model.refresh()
            await r.until("the second request") { r.log.sent.count == 2 }
            let prompt = await echoed(r, request: 1, panel: "files") { r.model.sweep() }
            let name = Data(repeating: UInt8(0x40 + kind), count: 16)
            // No `markdown`: an answer that does not read as one (`.unreadable`) is the bot's last word all the same.
            r.deliver(kind: kind, from: r.mini, json: [:], name: name, re: prompt)
            r.model.sweep()
            await r.until("kind \(kind) is deleted") { self.deleted(r).contains(name) }
            XCTAssertEqual(r.opener.supersededKept, 0, "kind \(kind) ends the entry")
        }
    }

    func testALateReplyOfADeletedRequestStillReadsAsPanelTraffic() async throws {
        let r = FilesPanelFixture()
        r.deleteForReal()
        await r.model.follow(r.place()).value
        r.model.refresh()
        await r.until("the second request") { r.log.sent.count == 2 }
        let prompt = await echoed(r, request: 1, panel: "files") { r.model.sweep() }
        await r.until("the request is gone from the reading") { r.conversation.reading.channels[r.panels]?.panelPrompts.contains(prompt) == false }
        // The bot's start comes after the deletion; the entry is still waiting for its answer.
        r.deliver(kind: 3, from: r.mini, json: [:], name: Data(repeating: 0x11, count: 16), re: prompt)
        let channel = try XCTUnwrap(r.conversation.reading.channels[r.panels])
        XCTAssertFalse(channel.holdsOnlyPanelMessages(), "as the reading folds it, it is an ordinary message")
        XCTAssertTrue(channel.holdsOnlyPanelMessages(lateRepliesTo: r.opener.supersededPrompts), "the opener knows it answers a request it deleted")
    }

    // MARK: the card

    private func commitRequests(_ r: FilesPanelFixture) -> Int { r.log.sent.filter { $0.1.content.contains("\"panel\":\"commit\"") }.count }

    private func openedCard(_ r: FilesPanelFixture) async throws -> GithubCommitWindow {
        await r.github.follow(r.githubPlace, thread: "ab12").value
        let entries = (0..<3).map { #"{"sha":"\#(Self.hash($0))","author":"Ada","date":"2026-12-03T11:00:00+01:00","subject":"Commit \#($0)"}"# }
        r.log.blobs = [FilesPanelFixture.githubBlob(commits: entries.joined(separator: ","))]
        r.answer(panel: "github")
        await r.github.settleAnswered()
        r.github.open(commit: try XCTUnwrap(r.github.list?.commits.first))
        return try XCTUnwrap(r.github.viewer.commit)
    }
}
