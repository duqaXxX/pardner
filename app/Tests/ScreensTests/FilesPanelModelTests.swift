// What the Files panel does with the bot (files and GitHub panels design, section 5): the request through the Panels channel only to a bot that serves the panel,
// its answer read from the panel's store, the list fetched and drawn as a tree, a click that opens a file, the deletion once read (D4). Over a stand-in link:
// the sender, the fetch and the deletion record what they are given; the bot's answers are delivered by the test as the link would.
@testable import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

@MainActor
final class FilesPanelModelTests: XCTestCase {
    private let app = FilesPanelFixture.id(1), mini = FilesPanelFixture.id(2), channel = FilesPanelFixture.id(0x3F), panels = FilesPanelFixture.id(0x50)

    private func fields(_ draft: OutboxDraft) throws -> [String: Any] { try XCTUnwrap(JSONSerialization.jsonObject(with: Data(draft.content.utf8)) as? [String: Any]) }

    // MARK: the request

    func testTheRequestIsATopLevelPanelPromptOfThePanelsChannelAboutTheThread() async throws {
        let r = FilesPanelFixture()
        let asking = r.model.follow(r.place())
        XCTAssertEqual(r.model.status, "Waiting for mini\u{2026}", "the bot has not answered")
        await asking.value
        await r.model.refresh().value
        XCTAssertEqual(r.log.sent.count, 2, "following asked once, and Refresh asked again")
        let (to, draft) = try XCTUnwrap(r.log.sent.last)
        XCTAssertEqual(to, panels, "never the channel the files are about")
        XCTAssertEqual([draft.kind, draft.to == mini ? 1 : 0], [2, 1])
        let f = try fields(draft)
        XCTAssertEqual(f["text"] as? String, "/files")
        XCTAssertEqual(f["panel"] as? String, "files")
        XCTAssertEqual(f["open"] as? Bool, true)
        XCTAssertNil(f["thread"], "no thread in the header: the Panels channel has none")
        XCTAssertEqual(f["about"] as? [String: String], ["channel": String(repeating: "3f", count: 32), "thread": "ab12"])
    }

    func testAChannelsRequestNamesNoThread() async throws {
        let r = FilesPanelFixture()
        await r.model.follow(r.place(thread: nil)).value
        await r.model.refresh().value
        XCTAssertEqual(try fields(try XCTUnwrap(r.log.sent.last).1)["about"] as? [String: String], ["channel": String(repeating: "3f", count: 32)])
    }

    func testFollowingTheSamePlaceAsksOnceAndANewPlaceForgetsTheOldList() async throws {
        let r = FilesPanelFixture()
        let asking = r.model.follow(r.place())
        r.model.follow(r.place())
        await asking.value
        XCTAssertEqual(r.log.sent.count, 1, "the same place is no new question")
        r.answer()
        r.log.blobs = [FilesPanelFixture.blob()]
        await r.model.settleAnswered()
        XCTAssertEqual(r.model.count, 2)
        r.model.follow(r.place(thread: nil))
        XCTAssertEqual(r.model.count, 0, "another folder is another list")
        XCTAssertNil(r.model.list)
        XCTAssertEqual(r.model.target, nil)
    }

    func testThePickerStartsOnTheOpenThread() {
        let r = FilesPanelFixture()
        r.model.follow(r.place(thread: "ab12"))
        XCTAssertEqual(r.model.target, "ab12")
        r.model.target = nil
        r.model.follow(r.place(thread: "ab12"))
        XCTAssertNil(r.model.target, "the owner's pick stays while the place does")
        r.model.follow(r.place(thread: "cd34"))
        XCTAssertEqual(r.model.target, "cd34", "and follows the thread the owner opens")
    }

    // CR2
    func testNothingIsAskedOfABotThatDoesNotServeFilesAndTheLineSaysSo() async {
        for names in [nil, [], ["github"]] as [[String]?] {
            let r = FilesPanelFixture(panelsServed: names)
            await r.model.follow(r.place()).value
            await r.model.refresh().value
            XCTAssertTrue(r.log.sent.isEmpty, "\(String(describing: names))")
            XCTAssertEqual(r.model.status, "Update the bot to see its files here.")
        }
    }

    func testABotWhoseProfileIsNotReadYetIsNotAskedAndTheProfileCominglater() async {
        let r = FilesPanelFixture()
        r.conversation.apply(.profile(.object(["do": .string("profile"), "bot": .bytes(mini), "profile": .null])))
        await r.model.follow(r.place()).value
        XCTAssertTrue(r.log.sent.isEmpty)
        XCTAssertNil(r.model.status, "not the update line: the profile may still come")
        r.tell(panels: ["files"])
        await r.model.follow(r.place()).value
        XCTAssertEqual(r.log.sent.count, 1, "the profile came: the panel asks")
    }

    func testNoBotMeansNoRequest() async {
        let r = FilesPanelFixture()
        r.model.follow(nil)
        await r.model.refresh().value
        XCTAssertTrue(r.log.sent.isEmpty)
        XCTAssertNil(r.model.status)
    }

    func testARequestWaitsForThePanelsChannelWhileTheArrangementIsNotRead() async {
        let r = FilesPanelFixture(current: false, named: false)
        await r.model.follow(r.place()).value
        XCTAssertTrue(r.log.sent.isEmpty)
        XCTAssertEqual(r.model.status, PanelsChannel.Words.notRead)
    }

    func testNothingIsSentWhenAnotherPersonIsInThePanelsChannel() async {
        let r = FilesPanelFixture(alone: false)
        await r.model.follow(r.place()).value
        XCTAssertTrue(r.log.sent.isEmpty, "R3-6: the request would be readable by that member")
        XCTAssertEqual(r.model.status, PanelsChannel.Words.notMade, "the channel is not the one it may use, and none can be made")
    }

    func testARequestTheLinkRefusesSaysSoAndRefreshAsksAgain() async {
        let r = FilesPanelFixture(outcome: .refused("fault"))
        await r.model.follow(r.place()).value
        XCTAssertEqual(r.model.status, FilesWords.notSent)
        XCTAssertEqual(r.log.sent.count, 1)
        await r.model.follow(r.place()).value
        XCTAssertEqual(r.log.sent.count, 1, "following again does not retry a refused request on its own")
        await r.model.refresh().value
        XCTAssertEqual(r.log.sent.count, 2, "Refresh does")
        XCTAssertEqual(r.model.status, FilesWords.notSent)
    }

    // MARK: the answer

    func testAListAnswerIsFetchedFromThePanelsChannelAndDrawnAsATree() async throws {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        let prompt = r.answer()
        XCTAssertNotNil(r.model.answered)
        r.log.blobs = [FilesPanelFixture.blob()]
        await r.model.settleAnswered()
        let (from, wanted) = try XCTUnwrap(r.log.fetched.first)
        XCTAssertEqual(from, panels, "the blob is fetched from the channel it travelled in")
        XCTAssertEqual(wanted, Data(repeating: 0x71, count: 32))
        XCTAssertEqual(r.model.list?.repository, "o/demo")
        XCTAssertEqual(r.model.list?.branch, "main")
        XCTAssertEqual(r.model.rows.map(\.name), ["src", "README.md"])
        XCTAssertNotNil(r.model.readAt)
        XCTAssertNil(r.model.status, "read: nothing to wait for")
        XCTAssertNil(r.model.answered)
        XCTAssertEqual(r.model.reference("src/a.ts"), .path("/work/demo/src/a.ts"))
        _ = prompt
    }

    func testTheRequestAndTheBotsMessagesAreDeletedOnceTheListIsRead() async throws {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        let prompt = r.answer()
        r.log.blobs = [FilesPanelFixture.blob()]
        XCTAssertTrue(r.log.deleted.isEmpty, "before the bytes are read nothing goes")
        await r.model.settleAnswered()
        for _ in 0..<400 where r.log.deleted.isEmpty { try? await Task.sleep(for: .milliseconds(5)) }
        let (from, refs) = try XCTUnwrap(r.log.deleted.first)
        XCTAssertEqual(from, panels)
        XCTAssertEqual(refs.first, prompt, "the request, then what the bot sent to it")
        XCTAssertEqual(refs.count, 3)
        // The reading lets them go and the panel keeps its list.
        r.conversation.apply(.delivered([.object(["do": .string("deletion"), "channel": .bytes(panels), "scope": .string("messages"),
                                                  "covered": .array(refs.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) })])]))
        XCTAssertEqual(r.model.count, 2)
        XCTAssertNil(r.model.status)
    }

    func testARefusalIsShownAsTextAndDeletedOnceRead() async throws {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        r.answer(list: false, sentence: "This channel has no folder.")
        await r.model.settleAnswered()
        XCTAssertEqual(r.model.status, "This channel has no folder.")
        XCTAssertNil(r.model.list)
        for _ in 0..<400 where r.log.deleted.isEmpty { try? await Task.sleep(for: .milliseconds(5)) }
        XCTAssertEqual(r.log.deleted.first?.1.count, 3, "a refusal is deleted once read")
        XCTAssertTrue(r.log.fetched.isEmpty, "no blob to fetch")
    }

    func testAnAnswerWithNoSentenceAndNoBlobIsTheUnreadableLine() async {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        r.answer(list: false, sentence: nil)
        await r.model.settleAnswered()
        XCTAssertEqual(r.model.status, FilesWords.unreadable)
    }

    func testABlobThatIsNoListOrIsGoneLeavesASentenceAndKeepsTheOldList() async throws {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        r.answer()
        r.log.blobs = [FilesPanelFixture.blob()]
        await r.model.settleAnswered()
        XCTAssertEqual(r.model.count, 2)
        for (n, outcome) in [(2, FetchOutcome.file(Data("not json".utf8))), (3, FetchOutcome.gone)] {
            await r.model.refresh().value
            r.answer(request: n)
            r.log.blobs = [outcome]
            await r.model.settleAnswered()
            XCTAssertEqual(r.model.status, FilesWords.unreadable, "request \(n)")
            XCTAssertEqual(r.model.count, 2, "the last list stays")
        }
    }

    func testABlobTheLinkCannotFetchYetIsAskedAgain() async {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        r.answer()
        r.log.blobs = [.ended, .ended, FilesPanelFixture.blob()]
        await r.model.settleAnswered()
        XCTAssertEqual(r.log.fetched.count, 3)
        XCTAssertEqual(r.model.count, 2)
    }

    func testARestartOrANotReadAnswerIsASentenceThatSaysToRefresh() async throws {
        for (kind, words) in [(6, "mini restarted before sending the list. Refresh to ask again."), (7, "mini could not read the request. Refresh to ask again.")] {
            let r = FilesPanelFixture()
            await r.model.follow(r.place()).value
            let prompt = MessageRef(device: app, name: Data(repeating: 0xE1, count: 16))
            r.deliver(kind: 2, from: app, json: ["text": "/files", "open": true, "panel": "files"], name: prompt.name, to: mini)
            r.deliver(kind: kind, from: mini, json: [:], name: Data(repeating: 0x30, count: 16), re: prompt)
            await r.model.settleAnswered()
            XCTAssertEqual(r.model.status, words, "kind \(kind)")
        }
    }

    func testANewerRequestsAnswerWinsAndAnOlderOnesIsIgnored() async throws {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        await r.model.refresh().value
        XCTAssertEqual(r.log.sent.count, 2)
        r.answer(request: 1)
        XCTAssertNil(r.model.answered, "the first request's answer is no longer the one waited for")
        r.answer(request: 2)
        r.log.blobs = [FilesPanelFixture.blob(#"{"path":"new.txt","size":1,"changed":false}"#)]
        await r.model.settleAnswered()
        XCTAssertEqual(r.model.rows.map(\.name), ["new.txt"])
    }

    func testAnAnswerFromAnotherBotFillsNothing() async {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        let prompt = MessageRef(device: app, name: Data(repeating: 0xE1, count: 16))
        r.deliver(kind: 2, from: app, json: ["text": "/files", "open": true, "panel": "files"], name: prompt.name, to: mini)
        r.deliver(kind: 5, from: FilesPanelFixture.id(8), json: ["markdown": "Here.", "panel": "files"], name: Data(repeating: 0x40, count: 16), re: prompt)
        XCTAssertNil(r.model.answered, "invariant 1: only the bot the request went to answers it")
        XCTAssertEqual(r.model.status, "Waiting for mini\u{2026}")
    }

    func testARefreshKeepsTheLastListWhileItWaits() async throws {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        r.answer()
        r.log.blobs = [FilesPanelFixture.blob()]
        await r.model.settleAnswered()
        await r.model.refresh().value
        XCTAssertEqual(r.model.status, "Waiting for mini\u{2026}")
        XCTAssertEqual(r.model.count, 2, "the last list shows with the waiting line")
    }

    // MARK: the tree

    func testTheFilterNarrowsAndAFolderOpensInPlace() async throws {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        r.answer()
        r.log.blobs = [FilesPanelFixture.blob()]
        await r.model.settleAnswered()
        XCTAssertEqual(r.model.rows.map(\.name), ["src", "README.md"])
        r.model.toggle(folder: "src")
        XCTAssertEqual(r.model.rows.map(\.name), ["src", "a.ts", "README.md"])
        r.model.toggle(folder: "src")
        XCTAssertEqual(r.model.rows.map(\.name), ["src", "README.md"])
        r.model.filter = "readme"
        XCTAssertEqual(r.model.rows.map(\.name), ["README.md"])
        r.model.filter = "nothing like it"
        XCTAssertTrue(r.model.rows.isEmpty)
    }

    func testTheOpenFoldersAndTheFilterSurviveARefreshAndAreResetByAnotherPlace() async throws {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        r.answer()
        r.log.blobs = [FilesPanelFixture.blob()]
        await r.model.settleAnswered()
        r.model.toggle(folder: "src")
        r.model.filter = "a"
        await r.model.refresh().value
        XCTAssertEqual(r.model.expanded, ["src"])
        XCTAssertEqual(r.model.filter, "a")
        r.model.follow(r.place(thread: nil))
        XCTAssertTrue(r.model.expanded.isEmpty)
        XCTAssertEqual(r.model.filter, "")
    }

    // MARK: opening a file

    func testAClickOpensTheFileInItsWindowThroughThePanelsChannelAboutThePlace() async throws {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        r.answer()
        r.log.blobs = [FilesPanelFixture.blob()]
        await r.model.settleAnswered()
        r.log.sent = []
        await r.model.open("src/a.ts").value
        let shown = try XCTUnwrap(r.opener.shown, "the viewer shows it")
        XCTAssertEqual(shown.channel, panels)
        XCTAssertEqual(shown.about, PanelAbout(channel: channel, thread: "ab12"))
        XCTAssertEqual(shown.source, .path("/work/demo/src/a.ts"), "the absolute path: the bot checks it against the folder it listed")
        XCTAssertEqual(shown.bot, mini)
        for _ in 0..<400 where r.log.sent.isEmpty { try? await Task.sleep(for: .milliseconds(5)) }
        let (to, draft) = try XCTUnwrap(r.log.sent.first)
        XCTAssertEqual(to, panels)
        let f = try fields(draft)
        XCTAssertEqual(f["text"] as? String, "/open /work/demo/src/a.ts")
        XCTAssertEqual(f["panel"] as? String, "open")
    }

    func testAClickBeforeAnyListOpensNothing() async {
        let r = FilesPanelFixture()
        r.model.follow(r.place())
        await r.model.open("a.txt").value
        XCTAssertNil(r.opener.shown)
    }

    // MARK: the panel shown again

    func testFollowingTheSamePlaceKeepsTheListAndRefreshAsksAgain() async {
        let r = FilesPanelFixture()
        await r.read()
        XCTAssertEqual(r.log.sent.count, 1)
        await r.model.follow(r.place()).value
        XCTAssertEqual(r.log.sent.count, 1, "the same place, a list held: no new question, as when the panel is shown again")
        await r.model.refresh().value
        XCTAssertEqual(r.log.sent.count, 2, "Refresh asks again")
        XCTAssertEqual(r.model.count, 2, "and the copy held is shown meanwhile")
        await r.model.refresh().value
        XCTAssertEqual(r.log.sent.count, 3, "a Refresh replaces the request that waits")
    }

    func testFollowingTheSamePlaceKeepsASentenceUntilRefresh() async {
        let r = FilesPanelFixture(outcome: .refused("fault"))
        await r.model.follow(r.place()).value
        XCTAssertEqual(r.model.status, FilesWords.notSent)
        await r.model.follow(r.place()).value
        XCTAssertEqual(r.log.sent.count, 1, "the sentence stays: Refresh retries")
        await r.model.refresh().value
        XCTAssertEqual(r.log.sent.count, 2)
    }

    // MARK: a request the panel replaced (design, section 4 and D4)

    private func ref(_ n: Int) -> MessageRef { MessageRef(device: app, name: Data(repeating: UInt8(0xE0 + n), count: 16)) }

    private func deleted(_ r: FilesPanelFixture, _ prompt: MessageRef) -> Bool { r.log.deleted.contains { $0.1.contains(prompt) } }

    func testARefreshDeletesTheOlderUnansweredRequestWhenItsEchoIsRead() async {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        await r.model.refresh().value
        XCTAssertEqual(r.log.sent.count, 2)
        r.answer(request: 1)
        r.answer(request: 2)
        r.log.blobs = [FilesPanelFixture.blob()]
        await r.model.settleAnswered()
        await r.until("the first request and its answer are deleted") { deleted(r, ref(1)) }
        await r.until("the newer one is read and deleted as always") { deleted(r, ref(2)) }
    }

    func testARefreshDeletesAnOlderRequestTheStoreAlreadyHolds() async {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        r.answer(request: 1, list: false)
        await r.model.refresh().value
        await r.until("deleted at once, not when the newer one is read") { deleted(r, ref(1)) }
        XCTAssertFalse(deleted(r, ref(2)))
    }

    func testARequestOfAPlaceThePanelLeftIsDeleted() async {
        let r = FilesPanelFixture()
        await r.model.follow(r.place(thread: "ab12")).value
        await r.model.follow(r.place(thread: "cd34")).value
        XCTAssertEqual(r.log.sent.count, 2)
        r.answer(request: 1)
        r.answer(request: 2)
        r.log.blobs = [FilesPanelFixture.blob()]
        await r.model.settleAnswered()
        await r.until("the left place's request is deleted") { deleted(r, ref(1)) }
    }

    func testARequestQueuedAfterTheOwnerRefreshedIsDeletedToo() async {
        let r = FilesPanelFixture()
        let first = FilesPanelGate()
        r.log.gates = [first]
        let slow = r.model.follow(r.place())
        await r.until("the first request is on its way") { first.waiting }
        await r.model.refresh().value
        first.open()
        await slow.value
        r.answer(request: 1)
        r.answer(request: 2)
        r.log.blobs = [FilesPanelFixture.blob()]
        await r.model.settleAnswered()
        await r.until("the stale request's prompt is deleted") { deleted(r, ref(1)) }
        XCTAssertEqual(r.model.status, nil)
        XCTAssertEqual(r.model.count, 2, "and the newer one is the list")
    }

    func testASecondClickOnAFileDeletesTheFirstClicksRequest() async {
        let r = FilesPanelFixture()
        let content = FileWindowContent(channel: panels, thread: "", bot: mini, source: .path("/work/demo/a.ts"), about: PanelAbout(channel: channel, thread: "ab12"))
        await r.opener.open(content).value
        r.answer(request: 1, list: false)
        await r.opener.open(content).value
        await r.until("the first click's request is deleted") { deleted(r, ref(1)) }
        XCTAssertFalse(deleted(r, ref(2)))
    }

    func testASecondClickDeletesTheFirstOnceItsEchoIsRead() async {
        let r = FilesPanelFixture()
        let content = FileWindowContent(channel: panels, thread: "", bot: mini, source: .path("/work/demo/a.ts"), about: PanelAbout(channel: channel, thread: "ab12"))
        await r.opener.open(content).value
        await r.opener.open(content).value
        XCTAssertTrue(r.log.deleted.isEmpty, "the first request is not read yet")
        r.answer(request: 1, list: false)
        r.opener.sweep()
        await r.until("deleted when read") { deleted(r, ref(1)) }
    }

    func testAClickWhoseSendWasStillInFlightWhenTheSecondCameIsDeleted() async {
        let r = FilesPanelFixture()
        let first = FilesPanelGate()
        r.log.gates = [first]
        let content = FileWindowContent(channel: panels, thread: "", bot: mini, source: .path("/work/demo/a.ts"), about: PanelAbout(channel: channel, thread: "ab12"))
        let slow = r.opener.open(content)
        await r.until("the first send waits") { first.waiting }
        await r.opener.open(content).value
        first.open()
        await slow.value
        r.answer(request: 1, list: false)
        r.opener.sweep()
        await r.until("deleted") { deleted(r, ref(1)) }
    }

    func testARequestReplacedWhileItsChannelIsBeingCheckedIsNotSent() async {
        let r = FilesPanelFixture()
        let gate = FilesPanelGate()
        var checks = 0
        // The first check is `target`'s, the second the first request's `allows`: it waits; every later one answers at once.
        r.opener.panels = PanelsChannel(conversation: r.conversation, create: { _ in .ended }, write: { _ in .ended }, alone: { _ in
            checks += 1
            if checks == 2 { await gate.wait() }
            return true
        }, found: { _ in [] })
        let slow = r.model.follow(r.place())
        await r.until("the first request's channel check waits") { gate.waiting }
        await r.model.refresh().value
        gate.open()
        await slow.value
        XCTAssertEqual(r.log.sent.count, 1, "only the newer request is sent: a replaced one that nobody waits for is not queued")
        XCTAssertNotNil(r.model.status)
    }

    // MARK: a request the relay refuses (CRf)

    private func refused(_ r: FilesPanelFixture, _ n: Int, in channel: Data? = nil) -> [Data: [OutboxItemRow]] {
        [channel ?? panels: [OutboxItemRow(name: ref(n).name, kind: 2, to: mini, re: nil, content: "{}", state: .refused)]]
    }

    func testARequestTheRelayRefusesLaterSaysSoAndRefreshAsksAgain() async {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        XCTAssertEqual(r.model.status, FilesWords.waiting("mini"))
        r.opener.take(undelivered: refused(r, 1))
        XCTAssertEqual(r.model.status, FilesWords.notSent)
        await r.model.refresh().value
        XCTAssertEqual(r.log.sent.count, 2, "Refresh retries")
        XCTAssertEqual(r.model.status, FilesWords.waiting("mini"))
    }

    func testARefusalToldBeforeTheCallReturnsItsNameIsNotLost() async {
        let r = FilesPanelFixture()
        let gate = FilesPanelGate()
        r.log.gates = [gate]
        let task = r.model.follow(r.place())
        await r.until("the send waits") { gate.waiting }
        r.opener.take(undelivered: refused(r, 1)) // the name the call will return
        gate.open()
        await task.value
        XCTAssertEqual(r.model.status, FilesWords.notSent)
    }

    func testARefusedItemThatIsNotThePanelsRequestChangesNothing() async {
        let r = FilesPanelFixture()
        await r.model.follow(r.place()).value
        r.opener.take(undelivered: refused(r, 7))
        r.opener.take(undelivered: refused(r, 1, in: channel))
        XCTAssertEqual(r.model.status, FilesWords.waiting("mini"))
    }

    func testARefusalToldAfterTheAnswerWasReadChangesNothing() async {
        let r = FilesPanelFixture()
        await r.read()
        r.opener.take(undelivered: refused(r, 1))
        XCTAssertNil(r.model.status)
        XCTAssertEqual(r.model.count, 2)
    }
}
