// What the owner is told of between two readings (menu bar item design 4.3 and 7): each row of the table, the gate's position rule, a channel made after the start set, a page of older history and a request that waits again. Over
// synthetic channels built message by message (`Deck`); no window, no notification centre.
import Conversation
import Foundation
import ProtocolHost
@testable import Screens
import XCTest

@MainActor
final class NotificationPlanTests: XCTestCase {
    private let one = Data(repeating: 0x11, count: 32), two = Data(repeating: 0x22, count: 32)

    private static func arrangement(panels: Data) -> HostValue {
        .object(["sections": .null, "panels": .string(String(repeating: "33", count: 32)), "current": .bool(true), "behind": .bool(false), "notApplied": .bool(false)])
    }

    private func bash(_ command: String) -> [String: Any] { ["type": "permission", "toolName": "Bash", "input": ["command": command]] }

    private func changes(_ old: ReadingModel, _ new: ReadingModel, seen: [Data: Int]? = nil, raised: Set<MessageRef> = [], again: Set<MessageRef> = []) -> [Change] {
        NotificationPlan.changes(from: old, to: new, seen: seen ?? NotificationPlan.newest(in: old), raised: raised, again: again)
    }

    private func place(_ channel: Data, _ root: MessageRef) -> ThreadPlace { ThreadPlace(channel: channel, key: root.hex) }

    private func message(_ ref: MessageRef, in reading: ReadingModel, _ channel: Data) -> Message {
        reading.channels[channel]!.messages.first { $0.ref == ref }!
    }

    /// A session of `one` that waits on a command, the request's ref and the root's.
    private func waiting(_ deck: inout Deck, in channel: Data? = nil, at seconds: Double = 0) -> (root: MessageRef, request: MessageRef) {
        let channel = channel ?? one
        let root = deck.prompt("deploy", in: channel, at: seconds)
        deck.start(root, in: channel, at: seconds + 1)
        return (root, deck.request(bash("npm run deploy"), root: root, in: channel, at: seconds + 2))
    }

    // MARK: waiting

    func testTheStartSetRaisesNothing() {
        var deck = Deck()
        _ = waiting(&deck)
        let busy = deck.prompt("busy", in: two, at: 9)
        deck.start(busy, in: two, at: 10)
        XCTAssertEqual(changes(deck.model, deck.model), [], "what the start set holds is judged by position: nothing is above `seen`")
    }

    func testALiveRequestRaisesWaitingWithItsMessage() {
        var deck = Deck()
        deck.ended("earlier", in: one, at: 0, answered: 5)
        let old = deck.model
        let (root, request) = waiting(&deck, at: 10)
        XCTAssertEqual(changes(old, deck.model), [.waiting(place(one, root), message(request, in: deck.model, one))])
    }

    func testARequestThatIsNoPermissionOrShellIsRaisedToo() {
        var deck = Deck()
        let root = deck.prompt("ask", in: one, at: 0)
        deck.start(root, in: one, at: 1)
        let old = deck.model
        let request = deck.request(["type": "question", "questions": [["header": "Pick", "text": "Which?", "multiSelect": false, "options": [["label": "A"]]]]], root: root, in: one, at: 2)
        XCTAssertEqual(changes(old, deck.model), [.waiting(place(one, root), message(request, in: deck.model, one))])
    }

    func testARequestOfAPageOfOlderHistoryRaisesNothing() {
        var deck = Deck()
        _ = waiting(&deck)
        // Positions at or below `seen` are the start set's or an older page's: a page read after the start set brings requests below what was judged.
        XCTAssertEqual(changes(ReadingModel(), deck.model, seen: [one: 1_000]), [])
    }

    func testAChannelMadeAfterTheStartSetIsAllLive() {
        var deck = Deck()
        _ = waiting(&deck)
        let old = deck.model
        let (root, request) = waiting(&deck, in: two, at: 20)
        let seen = NotificationPlan.newest(in: old)
        XCTAssertNil(seen[two], "the channel had no message when the start set was judged")
        XCTAssertEqual(changes(old, deck.model, seen: seen), [.waiting(place(two, root), message(request, in: deck.model, two))])
    }

    func testARequestInTheChannelOfPanelsIsNotListed() {
        var deck = Deck()
        let panels = Data(repeating: 0x33, count: 32)
        let old = deck.model
        _ = waiting(&deck, in: panels)
        var reading = deck.model
        reading.take(arrangement: Self.arrangement(panels: panels))
        XCTAssertEqual(changes(old, reading), [], "as the board and the panel list no session of it")
    }

    func testARequestAlreadyRaisedIsNotRaisedTwice() {
        var deck = Deck()
        let old = deck.model
        let (_, request) = waiting(&deck, at: 10)
        XCTAssertEqual(changes(old, deck.model, raised: [request]), [], "its notification may be on screen")
    }

    func testARequestThatWaitsAgainIsRaisedWhateverItsPosition() {
        var deck = Deck()
        let (root, request) = waiting(&deck)
        let asked = deck.model
        // The owner replied (replied), the bot refused (open again).
        let reply = deck.send(10, in: one, from: deck.alice, ["thread": root.hex, "answer": ["type": "permission", "allow": true]], at: 10, to: deck.bot, re: request)
        let replied = deck.model
        XCTAssertEqual(replied.channels[one]?.threads[root.hex]?.requests[request], .replied)
        deck.send(5, in: one, from: deck.bot, ["thread": root.hex, "markdown": "Not allowed here."], at: 11, re: reply)
        let refused = deck.model
        XCTAssertEqual(refused.channels[one]?.threads[root.hex]?.requests[request], .open)
        let seen = NotificationPlan.newest(in: asked)
        XCTAssertEqual(changes(replied, refused, seen: seen.mapValues { $0 + 1 }, again: [request]), [.waiting(place(one, root), message(request, in: refused, one))])
        XCTAssertEqual(changes(replied, refused, seen: seen.mapValues { $0 + 1 }), [], "with no sign that it waited before, an old request is the start set's")
    }

    func testChangesAreOrderedByPositionWithinAChannelAndByTheChannelsOrderAcrossChannels() {
        var deck = Deck()
        let old = deck.model
        // The channel listed second holds the lower positions: positions are each channel's own, so they say nothing across channels.
        let later = waiting(&deck, in: two, at: 0)
        let first = waiting(&deck, in: one, at: 10)
        let second = waiting(&deck, in: one, at: 20)
        XCTAssertEqual(changes(old, deck.model), [.waiting(place(one, first.root), message(first.request, in: deck.model, one)),
                                                  .waiting(place(one, second.root), message(second.request, in: deck.model, one)),
                                                  .waiting(place(two, later.root), message(later.request, in: deck.model, two))])
    }

    // MARK: done

    func testARunningSessionThatIsAnsweredRaisesDoneWithThePrompt() {
        var deck = Deck()
        let root = deck.prompt("fix it", in: one, at: 0)
        deck.start(root, in: one, at: 1)
        let old = deck.model
        deck.answer(root, root: root, in: one, at: 30)
        XCTAssertEqual(changes(old, deck.model), [.done(place(one, root), message(root, in: deck.model, one))])
    }

    func testATurnWhoseTextCameInPartsRaisesDoneAtItsAnswer() {
        var deck = Deck()
        let root = deck.prompt("fix it", in: one, at: 0)
        deck.start(root, in: one, at: 1)
        let answer = Data(repeating: 0xAA, count: 16)
        deck.part("Fixed the test.", of: answer, root: root, in: one, at: 20)
        let old = deck.model
        XCTAssertEqual(old.channels[one]?.threads[root.hex]?.state, .running)
        deck.answer(root, root: root, in: one, at: 30, name: answer, markdown: "")
        XCTAssertEqual(deck.model.channels[one]?.threads[root.hex]?.items.count, old.channels[one]?.threads[root.hex]?.items.count, "the answer joins the part: no new item")
        XCTAssertEqual(changes(old, deck.model), [.done(place(one, root), message(root, in: deck.model, one))], "the answer that ends the turn is live, though it adds no item")
    }

    func testAMessageOfAnotherThreadDoesNotEndASessionFilledInFromHistory() {
        var deck = Deck()
        let root = deck.prompt("fix it", in: one, at: 0)
        deck.start(root, in: one, at: 1)
        let old = deck.model
        deck.answer(root, root: root, in: one, at: 30)
        let seen = [one: deck.position(of: root, in: one) + 2]
        deck.prompt("other", in: one, at: 40)
        XCTAssertEqual(changes(old, deck.model, seen: seen), [], "the channel is live by another thread's message; the session's own end is below `seen`")
    }

    func testAnInterruptedSessionRaisesNoDone() {
        var deck = Deck()
        let root = deck.prompt("fix it", in: one, at: 0)
        deck.start(root, in: one, at: 1)
        let old = deck.model
        deck.cut(root, in: one, at: 30)
        XCTAssertEqual(deck.model.channels[one]?.threads[root.hex]?.state, .idle)
        XCTAssertEqual(changes(old, deck.model), [], "a cut run ended no work (D2c)")
    }

    func testAPromptTheBotNeverReadRaisesNoDone() {
        var deck = Deck()
        let root = deck.prompt("fix it", in: one, at: 0)
        let old = deck.model
        deck.notRead(root, in: one, at: 1)
        XCTAssertEqual(changes(old, deck.model), [])
    }

    func testASessionThatWasWaitingAndEndsInOneBatchRaisesNoDone() {
        var deck = Deck()
        let (root, request) = waiting(&deck)
        let old = deck.model
        // Answered on another Mac while this one slept: only running to idle counts.
        deck.send(11, in: one, from: deck.bot, ["thread": root.hex, "answered": true], at: 10, re: request)
        deck.answer(root, root: root, in: one, at: 20)
        XCTAssertEqual(deck.model.channels[one]?.threads[root.hex]?.state, .idle)
        XCTAssertEqual(changes(old, deck.model), [])
    }

    func testAWordTypedDuringTheTurnDoesNotHideTheEndOfTheWork() {
        var deck = Deck()
        let root = deck.prompt("fix it", in: one, at: 0)
        deck.start(root, in: one, at: 1)
        // `/model sonnet` gets a text of the bot's and no start: it stays sent for good.
        let word = deck.prompt("/model sonnet", in: one, at: 5, thread: root)
        deck.send(1, in: one, from: deck.bot, ["thread": root.hex, "markdown": "Model set.", "say": "notice"], at: 6, re: word)
        let old = deck.model
        XCTAssertEqual(old.channels[one]?.threads[root.hex]?.state, .running)
        deck.answer(root, root: root, in: one, at: 30)
        XCTAssertEqual(deck.model.channels[one]?.threads[root.hex]?.prompts[word], .sent)
        XCTAssertEqual(changes(old, deck.model), [.done(place(one, root), message(root, in: deck.model, one))], "the newest prompt the bot started is the root, answered")
    }

    func testNoDoneForTheStartSetOrForAnEndedSessionThatStaysEnded() {
        var deck = Deck()
        deck.ended("old", in: one, at: 0, answered: 5)
        XCTAssertEqual(changes(deck.model, deck.model), [])
        let old = deck.model
        let busy = deck.prompt("again", in: two, at: 10)
        deck.start(busy, in: two, at: 11)
        XCTAssertEqual(changes(old, deck.model), [], "a session that starts running is no end")
    }

    func testNoDoneForAPageOfOlderHistory() {
        var deck = Deck()
        let root = deck.prompt("fix it", in: one, at: 0)
        deck.start(root, in: one, at: 1)
        let old = deck.model
        deck.answer(root, root: root, in: one, at: 30)
        XCTAssertEqual(changes(old, deck.model, seen: [one: 1_000]), [], "nothing of the change is above `seen`: the thread was filled in from history")
    }

    // MARK: gone

    func testARequestAnsweredElsewhereOrWithdrawnIsGone() {
        var deck = Deck()
        let (root, request) = waiting(&deck)
        let old = deck.model
        deck.send(11, in: one, from: deck.bot, ["thread": root.hex, "withdrawn": true], at: 10, re: request)
        XCTAssertEqual(changes(old, deck.model, raised: [request]), [.gone(request)])
    }

    func testARequestTheOwnerRepliedToIsGone() {
        var deck = Deck()
        let (root, request) = waiting(&deck)
        let old = deck.model
        deck.send(10, in: one, from: deck.alice, ["thread": root.hex, "answer": ["type": "permission", "allow": true]], at: 10, to: deck.bot, re: request)
        XCTAssertEqual(changes(old, deck.model, raised: [request]), [.gone(request)])
    }

    func testARequestWhoseThreadWasDeletedIsGone() {
        var deck = Deck()
        let (_, request) = waiting(&deck)
        XCTAssertEqual(changes(deck.model, ReadingModel(), raised: [request]), [.gone(request)], "absence is gone: the caller keeps the plan away from a reset's empty reading")
    }

    func testARequestStillOpenIsNotGone() {
        var deck = Deck()
        let (_, request) = waiting(&deck)
        XCTAssertEqual(changes(deck.model, deck.model, raised: [request]), [])
    }

    // MARK: the positions the gate keeps

    func testTheNewestPositionOfEachListedChannelButTheChannelOfPanels() {
        var deck = Deck()
        _ = waiting(&deck)
        let panels = Data(repeating: 0x33, count: 32)
        _ = waiting(&deck, in: panels)
        var reading = deck.model
        reading.take(arrangement: Self.arrangement(panels: panels))
        let newest = NotificationPlan.newest(in: reading)
        XCTAssertEqual(newest[one], reading.channels[one]?.messages.last?.position)
        XCTAssertNil(newest[panels])
    }
}
