// The message search's model (search design 3.3, 3.4, 4.3): the run's batches, the routing of `found` by run, the match, the cache with its timer, its pressure source and
// its invalidation table. A stand-in link answers the calls; the test tells the `found` effects the link would. Synthetic content.
@testable import Conversation
import Foundation
import ProtocolHost
@testable import Relay
@testable import Screens
import XCTest

@MainActor
private final class FakeSearch: SearchSource {
    var list = SearchListOutcome.candidates([])
    /// What the next candidate calls answer, before `list`.
    var listOutcomes: [SearchListOutcome] = []
    /// The candidate calls wait here until the test lets them go.
    var holdList = false
    var held: [CheckedContinuation<Void, Never>] = []
    var lists = 0
    var opens: [(run: Int, positions: [Int])] = []
    /// What each open is answered, in order; `.asked` after them. `refuse` answers an open first when it returns something.
    var outcomes: [SearchOpenOutcome] = []
    var refuse: (([Int]) -> SearchOpenOutcome?)?
    var stops: [Int] = []
    /// Runs while an open is out: the link tells something in the meantime.
    var onOpen: (() -> Void)?

    func searchCandidates(scope: SearchScope, filters: SearchFilters) async -> SearchListOutcome {
        lists += 1
        if holdList { await withCheckedContinuation { held.append($0) } }
        return listOutcomes.isEmpty ? list : listOutcomes.removeFirst()
    }

    func searchOpen(run: Int, positions: [Int]) async -> SearchOpenOutcome {
        opens.append((run, positions))
        onOpen?()
        onOpen = nil
        if let answer = refuse?(positions) { return answer }
        return outcomes.isEmpty ? .asked : outcomes.removeFirst()
    }

    func searchStop(run: Int) async { stops.append(run) }
}

/// The 10 minute wait of the cache: a sleep that ends when the test fires it, or throws when its task is cancelled.
private final class IdleClock: @unchecked Sendable {
    private let lock = NSLock()
    private var waiters: [UUID: CheckedContinuation<Void, Error>] = [:]
    private var asked: [Duration] = []

    var durations: [Duration] { lock.withLock { asked } }
    var sleeping: Int { lock.withLock { waiters.count } }

    func sleep(_ duration: Duration) async throws {
        let id = UUID()
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
                lock.lock()
                if Task.isCancelled {
                    lock.unlock()
                    return c.resume(throwing: CancellationError())
                }
                asked.append(duration)
                waiters[id] = c
                lock.unlock()
            }
        } onCancel: {
            let c = lock.withLock { waiters.removeValue(forKey: id) }
            c?.resume(throwing: CancellationError())
        }
    }

    func fire() {
        let all = lock.withLock { () -> [CheckedContinuation<Void, Error>] in
            defer { waiters = [:] }
            return Array(waiters.values)
        }
        for c in all { c.resume() }
    }
}

@MainActor
final class SearchModelTests: XCTestCase {
    private let a = Data(repeating: 0xA, count: 32)
    private let b = Data(repeating: 0xB, count: 32)
    private let alice = Data(repeating: 2, count: 32)
    private var src: FakeSearch!
    private var clock: IdleClock!
    private var pressure: (@Sendable () -> Void)?
    private var model: SearchModel!

    override func setUp() async throws {
        src = FakeSearch()
        clock = IdleClock()
        pressure = nil
        let clock = clock!
        model = SearchModel(sleep: { try await clock.sleep($0) }, watchPressure: { [self] handler in
            pressure = handler
            return NSObject()
        })
        model.source = src
    }

    // MARK: fixtures

    private func name(_ p: Int) -> Data { Data([UInt8(p >> 8), UInt8(p & 255)] + [UInt8](repeating: 7, count: 14)) }
    private func ref(_ p: Int) -> MessageRef { MessageRef(device: alice, name: name(p)) }

    private func cand(_ p: Int, in channel: Data? = nil, kind: Int = 1, thread: MessageReference? = nil) -> SearchCandidate {
        SearchCandidate(position: p, channel: channel ?? a, thread: thread, sender: alice, time: Date(timeIntervalSince1970: 1_700_000_000 + Double(p)), kind: kind, name: name(p))
    }

    private func json(_ fields: [String: Any]) -> String {
        String(decoding: try! JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys]), as: UTF8.self)
    }

    private func say(_ words: String) -> String { json(["say": "say", "markdown": words]) }

    private func found(_ run: Int, _ p: Int, _ text: String) -> HostValue {
        .object(["do": .string("found"), "run": .number(Double(run)), "position": .number(Double(p)), "text": .string(text)])
    }

    private func unread(_ run: Int, _ p: Int, _ why: String = "no-key") -> HostValue {
        .object(["do": .string("found"), "run": .number(Double(run)), "position": .number(Double(p)), "unread": .string(why)])
    }

    private func done(_ run: Int, unsearched: Int? = nil) -> HostValue {
        var fields: [String: HostValue] = ["do": .string("found"), "run": .number(Double(run)), "done": .bool(true)]
        if let unsearched { fields["unsearched"] = .number(Double(unsearched)) }
        return .object(fields)
    }

    private func deletion(_ channel: Data, covering refs: [MessageRef]? = nil) -> HostValue {
        .object([
            "do": .string("deletion"), "channel": .bytes(channel), "scope": .string(refs == nil ? "channel" : "messages"),
            "covered": .array((refs ?? []).map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) }),
        ])
    }

    /// A delivered message, as the link tells it to the screens.
    private func delivered(_ p: Int, in channel: Data? = nil, kind: Int = 1, text: String) -> HostValue {
        .object([
            "do": .string("message"), "position": .number(Double(p)), "channel": .bytes(channel ?? a), "sender": .bytes(alice), "name": .bytes(name(p)),
            "time": .number(1_700_000_000_000 + Double(p) * 1000), "kind": .number(Double(kind)), "text": .string(text), "again": .bool(false),
        ])
    }

    private func settle() async { for _ in 0..<40 { await Task.yield() } }

    private func until(_ what: String, _ ok: () -> Bool) async {
        for _ in 0..<400 where !ok() { try? await Task.sleep(for: .milliseconds(5)) }
        XCTAssertTrue(ok(), what)
    }

    /// Starts a run over `candidates` and waits for its first batch.
    @discardableResult
    private func begin(_ candidates: [SearchCandidate], _ query: String = "needle", scope: SearchScope = .everywhere) async -> Int {
        src.list = .candidates(candidates)
        let before = src.opens.count
        model.start(query: query, scope: scope)
        await until("the first batch is asked") { self.src.opens.count > before || self.model.state == .done }
        return src.opens.last?.run ?? 0
    }

    // MARK: batches

    func testCandidatesGoInBatchesOfAtMost256NewestFirstOneInFlight() async {
        let all = (401...1000).reversed().map { cand($0) }
        let run = await begin(all)
        await settle()
        XCTAssertEqual(src.opens.count, 1, "one batch in flight at a time")
        XCTAssertEqual(src.opens[0].positions, Array((745...1000).reversed()), "the newest 256")
        XCTAssertEqual(model.total, 600)
        for p in src.opens[0].positions { model.take(found: found(run, p, say("nothing"))) }
        await settle()
        XCTAssertEqual(src.opens.count, 1, "the next batch waits for the end of this one")
        model.take(found: done(run))
        await until("the second batch") { self.src.opens.count == 2 }
        XCTAssertEqual(src.opens[1].positions, Array((489...744).reversed()))
        model.take(found: done(run))
        await until("the third batch") { self.src.opens.count == 3 }
        XCTAssertEqual(src.opens[2].positions.count, 88)
        XCTAssertEqual(model.state, .running)
        model.take(found: done(run))
        XCTAssertEqual(model.state, .done)
        XCTAssertEqual(src.opens.map(\.run), [run, run, run], "one run number for all the batches")
    }

    func testProgressCountsWhatIsOpenedAndWhatTheLinkDropped() async {
        let run = await begin([cand(3), cand(2), cand(1)])
        XCTAssertEqual(model.progress, 0)
        model.take(found: found(run, 1, say("a")))
        XCTAssertEqual(model.progress, 1.0 / 3.0, accuracy: 0.001)
        model.take(found: done(run)) // 2 and 3 were dropped by the link's own checks: handled, not searched
        XCTAssertEqual(model.progress, 1)
        XCTAssertEqual(model.state, .done)
        XCTAssertEqual(model.unsearched, 0, "a message the reading dropped is passed, not counted")
    }

    func testNoCandidatesIsTheEmptyStateAndAnEmptyQueryClosesTheSearch() async {
        await begin([])
        XCTAssertEqual(model.state, .done)
        XCTAssertEqual(model.results, [])
        XCTAssertEqual(model.progress, 1)
        XCTAssertTrue(src.opens.isEmpty)
        model.start(query: "  ", scope: .everywhere)
        XCTAssertFalse(model.isOpen)
        XCTAssertEqual(model.state, .idle)
    }

    func testAChannelOrThreadTheLinkNoLongerHoldsIsTheEmptyState() async {
        src.list = .refused("bad-input")
        model.start(query: "x", scope: .channel(a))
        await until("done") { self.model.state == .done }
        XCTAssertEqual(model.results, [])
    }

    // MARK: runs

    func testAFoundOfAnotherRunIsIgnored() async {
        let first = await begin([cand(2), cand(1)])
        let second = await begin([cand(2), cand(1)])
        XCTAssertGreaterThan(second, first)
        XCTAssertEqual(src.stops, [first], "a new run drops the old one at the link")
        model.take(found: found(first, 2, say("needle")))
        model.take(found: done(first))
        XCTAssertEqual(model.results, [], "a late answer of the old run adds nothing")
        XCTAssertEqual(model.opened, 0)
        model.take(found: found(second, 2, say("needle")))
        XCTAssertEqual(model.results.map(\.position), [2])
    }

    func testRunNumbersNeverRepeatAndAResetEmptiesTheModelWithoutReplacingIt() async {
        let first = await begin([cand(1)])
        model.reset()
        XCTAssertEqual(model.state, .stopped, "the run stopped: the list reads that the history changed")
        model.take(found: found(first, 1, say("needle")))
        XCTAssertEqual(model.results, [], "a found of the stopped run is ignored")
        let second = await begin([cand(1)])
        XCTAssertGreaterThan(second, first, "the number goes on after a reset")
        let conversation = ConversationModel()
        let search = conversation.search
        conversation.apply(.reset)
        XCTAssertTrue(conversation.search === search, "emptied, never replaced")
    }

    func testAnAnswerThatArrivesAfterANewRunIsDiscarded() async {
        src.holdList = true
        src.list = .candidates([cand(9)])
        model.start(query: "needle", scope: .everywhere)
        await until("the first call waits") { self.src.held.count == 1 }
        src.list = .candidates([cand(5)])
        model.start(query: "needle", scope: .everywhere)
        await until("the second call waits") { self.src.held.count == 2 }
        src.holdList = false
        src.held[0].resume() // the old run's candidates come back last: the model holds the new run's
        await settle()
        XCTAssertTrue(src.opens.isEmpty, "the old run opens nothing")
        src.held[1].resume()
        await until("the new run's batch") { self.src.opens.count == 1 }
        XCTAssertEqual(src.opens[0].positions, [5])
    }

    func testACandidateListAnsweredAfterAResetOpensNothing() async {
        src.holdList = true
        src.list = .candidates([cand(1)])
        model.start(query: "needle", scope: .everywhere)
        await until("the call waits") { self.src.held.count == 1 }
        model.reset()
        src.holdList = false
        src.held[0].resume()
        await settle()
        XCTAssertTrue(src.opens.isEmpty, "the run was dropped: the answer is not used")
        XCTAssertEqual(model.state, .stopped)
    }

    func testAnOpenAnsweredAfterTheSearchWasClosedChangesNothing() async {
        src.outcomes = [.refused("not-ready")]
        let run = await begin([cand(1)])
        model.close()
        await settle()
        XCTAssertEqual(model.state, .idle)
        model.takeLoaded()
        await settle()
        XCTAssertEqual(src.opens.count, 1, "no retry for a closed search")
        XCTAssertEqual(src.stops, [run])
    }

    // MARK: what the link refuses

    func testNotReadyWaitsForLoadedAndAsksAgain() async {
        src.list = .refused("not-ready")
        model.start(query: "needle", scope: .everywhere)
        await until("waiting") { self.model.state == .waiting }
        src.list = .candidates([cand(1)])
        model.takeLoaded()
        await until("the batch") { self.src.opens.count == 1 }
        XCTAssertEqual(src.lists, 2, "listed again at loaded, once")
        XCTAssertEqual(model.state, .running)
        model.takeLoaded()
        await settle()
        XCTAssertEqual(src.lists, 2, "a loaded outside a wait changes nothing")
    }

    func testALoadedToldWhileACallIsOutAndAnsweredNotReadyIsNotLost() async {
        src.holdList = true
        src.listOutcomes = [.refused("not-ready")]
        src.list = .candidates([cand(1)])
        model.start(query: "needle", scope: .everywhere)
        await until("the call waits") { self.src.held.count == 1 }
        model.takeLoaded() // the link loaded while its answer was on the way
        src.holdList = false
        src.held[0].resume()
        await until("asked again, and the batch sent") { self.src.lists == 2 && self.src.opens.count == 1 }
        XCTAssertEqual(model.state, .running)
    }

    func testALoadedToldWhileAnOpenIsOutAndAnsweredNotReadyIsNotLostEither() async {
        src.outcomes = [.refused("not-ready")]
        src.onOpen = { self.model.takeLoaded() }
        await begin([cand(2), cand(1)])
        await until("sent again with no wait") { self.src.opens.count == 2 }
        XCTAssertEqual(src.opens[1].positions, [2, 1])
    }

    func testNotReadyOnABatchKeepsItAndSendsItAgainAtLoaded() async {
        src.outcomes = [.refused("not-ready")]
        await begin([cand(2), cand(1)])
        await until("waiting") { self.model.state == .waiting }
        await settle()
        XCTAssertEqual(src.opens.count, 1, "no resend by itself")
        model.takeLoaded()
        await until("sent again") { self.src.opens.count == 2 }
        XCTAssertEqual(src.opens[1].positions, [2, 1])
    }

    func testBusyKeepsTheBatchUntilTheLastOneEnds() async {
        src.outcomes = [.refused("busy")]
        let run = await begin([cand(2), cand(1)])
        await settle()
        XCTAssertEqual(src.opens.count, 1, "no loop on busy")
        model.take(found: done(run)) // the batch the link still held ends
        await until("sent again") { self.src.opens.count == 2 }
        XCTAssertEqual(src.opens[1].positions, [2, 1])
    }

    func testABatchWithADeletedChannelIsSplitByChannelAndTheRestGoesOn() async {
        src.refuse = { $0.contains(100) ? .refused("bad-input") : nil } // position 100 is of the channel `a`, deleted since the candidates were listed
        let run = await begin([cand(101, in: b), cand(100, in: a), cand(99, in: b)])
        await until("the first share") { self.src.opens.count == 2 }
        XCTAssertEqual(src.opens[0].positions, [101, 100, 99], "the whole batch first, refused")
        XCTAssertEqual(src.opens[1].positions, [101, 99], "then the channel b's share, alone")
        model.take(found: found(run, 101, say("needle")))
        model.take(found: found(run, 99, say("needle")))
        model.take(found: done(run))
        await until("the deleted channel's share") { self.src.opens.count == 3 }
        XCTAssertEqual(src.opens[2].positions, [100], "refused again, and counted")
        await until("the run ends") { self.model.state == .done }
        XCTAssertEqual(src.opens.count, 3, "a refused share is not sent again")
        XCTAssertEqual(model.results.map(\.position), [101, 99])
        XCTAssertEqual(model.unsearched, 1)
        XCTAssertEqual(model.progress, 1)
    }

    func testTheDeletionOfAChannelDropsItsCandidatesBeforeTheirBatchAndFoundResults() async {
        let run = await begin((1...300).reversed().map { cand($0, in: $0 % 2 == 0 ? a : b) })
        for p in src.opens[0].positions where p % 2 == 0 { model.take(found: found(run, p, say("needle"))) }
        XCTAssertFalse(model.results.isEmpty)
        let total = model.total
        model.take(views: [deletion(a)])
        XCTAssertTrue(model.results.isEmpty, "the channel's results leave")
        XCTAssertLessThan(model.total, total, "and its candidates not yet asked")
        model.take(found: done(run))
        await until("the next batch") { self.src.opens.count == 2 }
        XCTAssertTrue(src.opens[1].positions.allSatisfy { $0 % 2 == 1 }, "none of the deleted channel's positions is asked")
    }

    func testARefusalWithUnsearchedCountsTheUnheardPositions() async {
        let run = await begin([cand(3), cand(2), cand(1)])
        model.take(found: found(run, 3, say("needle")))
        model.take(found: done(run, unsearched: 2))
        XCTAssertEqual(model.unsearched, 2)
        XCTAssertEqual(model.progress, 1)
        XCTAssertEqual(model.results.map(\.position), [3])
    }

    func testAnUnreadMessageIsCountedAndNotCached() async {
        let run = await begin([cand(2), cand(1)])
        model.take(found: unread(run, 2, "no-key"))
        model.take(found: unread(run, 1, "unopened"))
        model.take(found: unread(run, 1, "unopened"))
        model.take(found: done(run))
        XCTAssertEqual(model.unsearched, 2)
        XCTAssertTrue(model.cache.isEmpty)
        XCTAssertEqual(model.opened, 2, "counted once, though told twice")
    }

    /// No link yet (the connection is still starting): the list call answers `.ended`, and that is a wait for the first `loaded`, never the history-changed text.
    func testASearchStartedWithNoLinkYetWaitsForLoadedAndRunsThen() async {
        src.list = .ended
        model.start(query: "needle", scope: .everywhere)
        await until("waiting") { self.model.state == .waiting }
        XCTAssertEqual(model.progress, 0, "the list is not known")
        src.list = .candidates([cand(1)])
        model.takeLoaded()
        await until("the batch") { self.src.opens.count == 1 }
        XCTAssertEqual(model.state, .running)
        XCTAssertEqual(src.lists, 2)
    }

    func testASearchStartedBeforeTheModelHasASourceWaitsToo() async {
        model.source = nil
        model.start(query: "needle", scope: .everywhere)
        await until("waiting") { self.model.state == .waiting }
        model.source = src
        src.list = .candidates([cand(1)])
        model.takeLoaded()
        await until("the batch") { self.src.opens.count == 1 }
    }

    /// The link is gone under a running search: its list is emptied as on any change of the history, so the stopped text never stands over a full list.
    func testAnEndedBatchEmptiesTheResultsAndTheCacheAsAChangedHistoryDoes() async {
        src.outcomes = [.asked, .ended]
        let run = await begin((1...300).reversed().map { cand($0) })
        model.take(found: found(run, 300, say("needle")))
        XCTAssertEqual(model.results.count, 1)
        model.take(found: done(run)) // the 44 left go in a second batch, which the link no longer takes
        await until("the second batch is out") { self.src.opens.count == 2 }
        await until("stopped") { self.model.state == .stopped }
        XCTAssertEqual(model.results, [])
        XCTAssertTrue(model.cache.isEmpty)
        XCTAssertEqual(model.opened, 0)
        XCTAssertEqual(model.progress, 0)
        await until("the run is dropped at the link") { self.src.stops.contains(run) }
    }

    func testTheProgressIsZeroWhileTheListIsAskedAndOnceItIsKnownWhole() async {
        src.holdList = true
        src.list = .candidates([])
        model.start(query: "needle", scope: .everywhere)
        await until("the call waits") { self.src.held.count == 1 }
        XCTAssertEqual(model.state, .listing)
        XCTAssertEqual(model.progress, 0, "listing")
        src.holdList = false
        src.held[0].resume()
        await until("done") { self.model.state == .done }
        XCTAssertEqual(model.progress, 1, "an empty list is a whole bar")
    }

    func testTheProgressIsZeroWhileTheLinkIsNotReady() async {
        src.list = .refused("not-ready")
        model.start(query: "needle", scope: .everywhere)
        await until("waiting") { self.model.state == .waiting }
        XCTAssertEqual(model.progress, 0)
    }

    // MARK: a channel deleted during the run

    /// The deletion view reaches the model while the batch is out, then the batch is refused: the deleted channel's candidates have left the run, so none counts as unsearched.
    func testADeletionToldWhileTheBatchIsOutCountsNoMessageOfTheDeletedChannel() async {
        src.refuse = { $0.contains(100) ? .refused("bad-input") : nil }
        src.onOpen = { self.model.take(views: [self.deletion(self.a)]) }
        let run = await begin([cand(101, in: b), cand(100, in: a), cand(99, in: b)])
        await until("the channel b's share") { self.src.opens.count == 2 }
        XCTAssertEqual(src.opens.map(\.positions), [[101, 100, 99], [101, 99]], "the deleted channel's share is not sent again")
        model.take(found: found(run, 101, say("needle")))
        model.take(found: found(run, 99, say("needle")))
        model.take(found: done(run))
        await until("the run ends") { self.model.state == .done }
        XCTAssertEqual(src.opens.count, 2)
        XCTAssertEqual(model.unsearched, 0, "a message of a deleted channel is not a message that could not be searched")
        XCTAssertEqual(model.progress, 1)
        XCTAssertEqual(model.total, 2)
    }

    /// The deletion view comes after the split: the deleted channel's share leaves the groups waiting, and the run still ends at a full bar.
    func testADeletionToldAfterTheSplitLeavesTheProgressWhole() async {
        src.refuse = { $0.contains(100) ? .refused("bad-input") : nil }
        let run = await begin([cand(101, in: b), cand(100, in: a), cand(99, in: b)])
        await until("the channel b's share") { self.src.opens.count == 2 }
        model.take(views: [deletion(a)])
        model.take(found: found(run, 101, say("needle")))
        model.take(found: found(run, 99, say("needle")))
        model.take(found: done(run))
        await until("the run ends") { self.model.state == .done }
        XCTAssertEqual(src.opens.count, 2, "the deleted channel's share is never asked")
        XCTAssertEqual(model.unsearched, 0)
        XCTAssertEqual(model.total, 2)
        XCTAssertEqual(model.progress, 1, "opened \(model.opened) of total \(model.total) at the end of the run")
    }

    /// The batch in flight holds the deleted channel's candidates: they leave `total`, and the end of the batch counts only what is left.
    func testADeletionLowersTheTotalByTheCandidatesOfTheBatchInFlight() async {
        let run = await begin([cand(3, in: a), cand(2, in: b), cand(1, in: a)])
        model.take(views: [deletion(a)])
        XCTAssertEqual(model.total, 1)
        model.take(found: found(run, 3, say("needle"))) // told before the deletion was read: the position is no longer in the batch
        XCTAssertEqual(model.opened, 0)
        model.take(found: done(run))
        await until("the run ends") { self.model.state == .done }
        XCTAssertEqual(model.opened, 1)
        XCTAssertEqual(model.progress, 1)
        XCTAssertEqual(model.unsearched, 0)
    }

    /// A batch the link asks again later (not ready, busy) goes without the channel deleted meanwhile.
    func testABatchSentAgainAfterADeletionLeavesTheDeletedChannelOut() async {
        src.outcomes = [.refused("not-ready")]
        src.onOpen = { self.model.take(views: [self.deletion(self.a)]) }
        await begin([cand(3, in: b), cand(2, in: a), cand(1, in: b)])
        await until("waiting") { self.model.state == .waiting }
        model.takeLoaded()
        await until("sent again") { self.src.opens.count == 2 }
        XCTAssertEqual(src.opens[1].positions, [3, 1])
        XCTAssertEqual(model.total, 2)
    }

    /// A batch with nothing left of it is not queued as an empty group: the run ends at the next `loaded` with no empty batch asked.
    func testABatchOfADeletedChannelAloneIsNotSentAgain() async {
        src.outcomes = [.refused("not-ready")]
        src.onOpen = { self.model.take(views: [self.deletion(self.a)]) }
        await begin([cand(2, in: a), cand(1, in: a)])
        await until("waiting") { self.model.state == .waiting }
        model.takeLoaded()
        await until("done") { self.model.state == .done }
        XCTAssertEqual(src.opens.count, 1, "no second batch, and never an empty one")
        XCTAssertEqual(model.total, 0)
        XCTAssertEqual(model.progress, 1)
    }

    /// A refusal that ends the batch for good counts only the candidates still in the run: the deleted channel's are not messages that could not be searched.
    func testARefusedBatchCountsNoCandidateOfAChannelDeletedMeanwhile() async {
        src.outcomes = [.refused("malformed")]
        src.onOpen = { self.model.take(views: [self.deletion(self.a)]) }
        await begin([cand(3, in: b), cand(2, in: a)])
        await until("the run ends") { self.model.state == .done }
        XCTAssertEqual(model.unsearched, 1, "the channel b's message only")
        XCTAssertEqual(model.total, 1)
        XCTAssertEqual(model.progress, 1)
    }

    /// A deletion told while the candidates are being listed: the list that comes back holds the channel, and the run drops it.
    func testACandidateListAnsweredAfterTheChannelsDeletionLeavesItOut() async {
        src.holdList = true
        src.list = .candidates([cand(3, in: b), cand(2, in: a), cand(1, in: b)])
        model.start(query: "needle", scope: .everywhere)
        await until("the call waits") { self.src.held.count == 1 }
        model.take(views: [deletion(a)])
        src.holdList = false
        src.held[0].resume()
        await until("the batch") { self.src.opens.count == 1 }
        XCTAssertEqual(src.opens[0].positions, [3, 1])
        XCTAssertEqual(model.total, 2)
    }

    /// A deletion of an earlier run does not follow the search into the next one: its list is the link's own.
    func testTheDeletedChannelsOfARunDoNotLeaveTheNextRun() async {
        await begin([cand(1, in: a)])
        model.take(views: [deletion(a)])
        await begin([cand(2, in: a)])
        XCTAssertEqual(src.opens.last?.positions, [2])
    }

    // MARK: match

    func testAResultIsKeptByPositionNewestFirstAndAHeardTwiceAddsNothing() async {
        let run = await begin((1...7).reversed().map { cand($0) })
        for p in [1, 2, 3, 4, 5, 6, 7] { model.take(found: found(run, p, say("a needle \(p)"))) }
        model.take(found: found(run, 4, say("a needle 4")))
        XCTAssertEqual(model.results.map(\.position), [7, 6, 5, 4, 3, 2, 1], "newest first")
        XCTAssertEqual(model.top.map(\.position), [7, 6, 5, 4, 3], "the dropdown holds five")
        XCTAssertEqual(model.opened, 7)
    }

    func testAnUnmatchedTextAddsNoResultAndAFoundOutsideTheBatchAddsNothing() async {
        let run = await begin([cand(2), cand(1)])
        model.take(found: found(run, 2, say("nothing here")))
        model.take(found: found(run, 77, say("needle")))
        XCTAssertEqual(model.results, [])
        XCTAssertEqual(model.opened, 1)
    }

    func testTheMatchIgnoresCaseAndAccentsAsTheSystemDoes() async {
        let run = await begin([cand(2), cand(1)], "citta")
        model.take(found: found(run, 1, say("La CITTÀ vecchia")))
        model.take(found: found(run, 2, say("niente")))
        XCTAssertEqual(model.results.map(\.position), [1])
        XCTAssertEqual(model.results[0].highlights(of: "citta").map { String(model.results[0].snippet[$0]) }, ["CITTÀ"])
    }

    func testTheTextOfEachKindIsWhatDesign33Says() async {
        let kinds: [(kind: Int, body: String, hit: Bool, why: String)] = [
            (1, say("needle in a text"), true, "kind 1 markdown"),
            (1, json(["say": "file", "title": "needle.txt"]), true, "a file's title"),
            (1, json(["say": "task", "task": ["title": "needle call", "status": "complete", "details": "x", "output": "y"]]), true, "a task line's title"),
            (1, json(["say": "task", "task": ["title": "other", "status": "complete", "details": "needle", "output": "needle"]]), false, "not its details or output"),
            (2, json(["text": "needle prompt"]), true, "kind 2 text"),
            (4, json(["markdown": "needle part"]), true, "kind 4 markdown"),
            (5, json(["markdown": "needle answer"]), true, "kind 5 markdown"),
            (9, json(["title": "needle?", "request": ["type": "ask"], "extra": "x"]), true, "kind 9 title"),
            (9, json(["title": "other", "request": ["type": "ask", "text": "needle"]]), false, "not a request's body"),
        ]
        for (i, k) in kinds.enumerated() {
            let run = await begin([cand(i + 1, kind: k.kind)]) // a position of its own: the cache keeps what an earlier case read there
            model.take(found: found(run, i + 1, k.body))
            XCTAssertEqual(model.results.count == 1, k.hit, "case \(i): \(k.why)")
        }
    }

    func testWhatTheBodyAloneSaysIsNeverARowIsSkippedAndTheRestIsSearched() async {
        let skipped: [(Int, String, String)] = [
            (1, json(["say": "title", "markdown": "needle title"]), "the session's title"),
            (1, json(["say": "footer", "markdown": "needle"]), "the footer"),
            (2, json(["text": "/model needle", "control": true]), "a control word"),
            (2, json(["text": "needle", "open": true]), "a click on a path"),
        ]
        for (i, (kind, body, why)) in skipped.enumerated() {
            let run = await begin([cand(50 + i, kind: kind)])
            model.take(found: found(run, 50 + i, body))
            XCTAssertEqual(model.results, [], why)
        }
        // A confirmation of a control word and a text a later message withdrew are bodies the conversation hides because of another message: results (S9).
        let run = await begin([cand(2), cand(1)])
        model.take(found: found(run, 2, json(["say": "say", "markdown": "New threads here start with the needle model", "defaults": ["model": "opus"]])))
        model.take(found: found(run, 1, say("a withdrawn needle")))
        XCTAssertEqual(model.results.map(\.position), [2, 1])
    }

    func testABareModelWordIsAControlAtTheTopOfAChannelAndTheAgentsOwnInAThread() async {
        let word = json(["text": "/model", "control": true])
        let top = await begin([cand(1, kind: 2)], "model")
        model.take(found: found(top, 1, word))
        XCTAssertEqual(model.results, [], "at the top of a channel it is a control: skipped")
        let root = MessageReference(device: alice, name: name(9))
        let inThread = await begin([cand(2, kind: 2, thread: root)], "model")
        model.take(found: found(inThread, 2, word))
        XCTAssertEqual(model.results.count, 1, "in a thread the conversation draws it: searched")
    }

    func testTheSnippetIsAShortLineAroundTheMatchAndHighlightsAreMadeOnDemand() async {
        let long = String(repeating: "word ", count: 80) + "the NEEDLE here\nand a second line " + String(repeating: "tail ", count: 80)
        let run = await begin([cand(1)])
        model.take(found: found(run, 1, say(long)))
        let r = model.results[0]
        XCTAssertTrue(r.snippet.hasPrefix("…") && r.snippet.hasSuffix("…"))
        XCTAssertLessThan(r.snippet.count, 210)
        XCTAssertFalse(r.snippet.contains("\n"))
        XCTAssertEqual(r.highlights(of: "needle").map { String(r.snippet[$0]) }, ["NEEDLE"])
        XCTAssertEqual(SearchModel.snippet(of: "short needle", around: "needle"), "short needle")
    }

    // MARK: the cache

    func testTheTextsOfAnOpenedBatchAreCachedByPositionAndASecondRunAsksOnlyWhatTheCacheLacks() async {
        let run = await begin([cand(3), cand(2), cand(1)])
        model.take(found: found(run, 2, say("a needle")))
        model.take(found: found(run, 1, say("other")))
        model.take(found: unread(run, 3))
        model.take(found: done(run))
        XCTAssertEqual(Set(model.cache.keys), [1, 2])
        let before = src.opens.count
        let second = await begin([cand(3), cand(2), cand(1)], "other")
        XCTAssertEqual(src.opens.count, before + 1)
        XCTAssertEqual(src.opens.last?.positions, [3], "only the one the cache lacks")
        XCTAssertEqual(model.results.map(\.position), [1], "the held ones matched at once")
        XCTAssertEqual(model.opened, 2)
        model.take(found: done(second))
        XCTAssertEqual(model.state, .done)
    }

    func testAMessageOfTheCacheAtAPositionOfAnotherMessageIsNotTrusted() async {
        let run = await begin([cand(1)])
        model.take(found: found(run, 1, say("needle")))
        model.take(found: done(run))
        let other = SearchCandidate(position: 1, channel: a, sender: alice, time: Date(), kind: 1, name: Data(repeating: 9, count: 16))
        await begin([other])
        XCTAssertEqual(src.opens.last?.positions, [1], "asked again: the cache held another message there")
    }

    func testTheTimerRunsOnlyAfterTheSearchIsClosedAndEmptiesTheCache() async {
        let run = await begin([cand(1)])
        model.take(found: found(run, 1, say("needle")))
        model.take(found: done(run))
        await settle()
        XCTAssertTrue(clock.durations.isEmpty, "no timer while a list is shown")
        model.close()
        await until("the timer started") { self.clock.sleeping == 1 }
        XCTAssertEqual(clock.durations, [.seconds(600)])
        XCTAssertFalse(model.cache.isEmpty)
        model.close() // Escape twice
        XCTAssertEqual(clock.durations.count, 1, "a second close starts no second timer")
        await begin([cand(1)], "x") // the owner searches again: the timer is cancelled
        await until("the timer was cancelled") { self.clock.sleeping == 0 }
        clock.fire()
        await settle()
        XCTAssertFalse(model.cache.isEmpty, "a cancelled timer empties nothing")
        model.close()
        await until("a new timer") { self.clock.sleeping == 1 }
        clock.fire()
        await until("the cache goes after the wait") { self.model.cache.isEmpty }
    }

    func testMemoryPressureEmptiesTheCacheAtOnceAndTheShownResultsStayWhole() async {
        let run = await begin([cand(2), cand(1)])
        model.take(found: found(run, 2, say("needle two")))
        let handler = try? XCTUnwrap(pressure, "the source is watched once the search starts")
        handler?()
        XCTAssertTrue(model.cache.isEmpty)
        XCTAssertEqual(model.results.map(\.snippet), ["needle two"], "a shown result keeps its own copy")
        XCTAssertEqual(model.results[0].highlights(of: "needle").count, 1)
        model.take(found: found(run, 1, say("needle one")))
        XCTAssertTrue(model.cache.isEmpty, "a run that goes on keeps no more texts")
        XCTAssertEqual(model.results.map(\.position), [2, 1], "and still lists what it finds")
        model.close()
        await settle()
        XCTAssertEqual(clock.sleeping, 0, "nothing is left to time")
    }

    func testTheCacheTakesTheDeliveredTextsWhileItLivesOfChannelsARunListed() async {
        model.take(views: [delivered(5, text: say("needle early"))])
        XCTAssertTrue(model.cache.isEmpty, "no cache lives before a search")
        let run = await begin([cand(1)])
        model.take(found: found(run, 1, say("x")))
        model.take(found: done(run))
        model.take(views: [delivered(8, text: say("needle live")), delivered(9, in: b, text: say("another channel")), delivered(10, kind: 4, text: json(["markdown": "part"]))])
        XCTAssertEqual(Set(model.cache.keys), [1, 8, 10], "a text of a listed channel, a part included, and not another channel's")
        model.close()
        model.take(views: [delivered(11, text: say("while the timer runs"))])
        XCTAssertNotNil(model.cache[11], "it lives until the timer ends")
        await until("timer") { self.clock.sleeping == 1 }
        clock.fire()
        await until("emptied") { self.model.cache.isEmpty }
        model.take(views: [delivered(12, text: say("after"))])
        XCTAssertTrue(model.cache.isEmpty, "nothing joins a cache that is gone")
        // A text that arrived after the run is found by the next one without asking the link.
        await begin([cand(1)])
        model.take(found: found(src.opens.last!.run, 1, say("x")))
        model.take(found: done(src.opens.last!.run))
        model.take(views: [delivered(20, text: say("needle arrived later"))])
        await begin([cand(20), cand(1)])
        XCTAssertEqual(model.results.map(\.position), [20])
        XCTAssertEqual(model.state, .done, "both were held: nothing to ask")
    }

    // MARK: the invalidation table

    private func seeded() async -> Int {
        let run = await begin([cand(3), cand(2), cand(1)])
        model.take(found: found(run, 3, say("needle 3")))
        model.take(found: found(run, 2, say("needle 2")))
        return run
    }

    func testADeletionOfMessagesTakesThemOutOfTheCacheAndTheResults() async {
        _ = await seeded()
        model.take(views: [deletion(a, covering: [ref(3)])])
        XCTAssertEqual(model.results.map(\.position), [2])
        XCTAssertEqual(Set(model.cache.keys), [2])
        XCTAssertEqual(model.state, .running, "the run goes on")
    }

    func testADeletionAfterAFoundRemovesItInTheOrderTheLinkTellsThem() async {
        let conversation = ConversationModel()
        conversation.search.source = src
        src.list = .candidates([cand(1)])
        conversation.search.start(query: "needle", scope: .everywhere)
        await until("batch") { self.src.opens.count == 1 }
        let run = src.opens[0].run
        conversation.apply(.found(found(run, 1, say("needle"))))
        XCTAssertEqual(conversation.search.results.count, 1)
        conversation.apply(.delivered([deletion(a, covering: [ref(1)])]))
        XCTAssertEqual(conversation.search.results, [], "a deletion after the found view removes the result")
        conversation.apply(.found(done(run)))
        XCTAssertEqual(conversation.search.state, .done)
    }

    func testADeletionOfAChannelTakesItsEntriesOut() async {
        let run = await begin([cand(2, in: b), cand(1, in: a)])
        model.take(found: found(run, 2, say("needle")))
        model.take(found: found(run, 1, say("needle")))
        model.take(views: [deletion(a)])
        XCTAssertEqual(model.results.map(\.position), [2])
        XCTAssertEqual(Set(model.cache.keys), [2])
    }

    func testEachViewThatEndsTheHistoryStopsTheRunAndEmptiesTheCacheAndTheResults() async {
        let changed = HostValue.object(["do": .string("incarnation"), "changed": .bool(true), "first": .bool(false)])
        for view in [changed, .object(["do": .string("put-back")]), .object(["do": .string("fault")]), .object(["do": .string("refused")])] {
            let run = await seeded()
            model.take(views: [view])
            let name = view["do"]?.stringValue ?? ""
            XCTAssertEqual(model.state, .stopped, name)
            XCTAssertEqual(model.results, [], name)
            XCTAssertTrue(model.cache.isEmpty, name)
            await until("\(name): the link's run is dropped") { self.src.stops.contains(run) }
            model.take(found: found(run, 1, say("needle")))
            XCTAssertEqual(model.results, [], "\(name): a found of the stopped run is ignored")
            model.close()
        }
    }

    func testAnIncarnationThatDidNotChangeChangesNothing() async {
        _ = await seeded()
        model.take(views: [.object(["do": .string("incarnation"), "changed": .bool(false), "first": .bool(false)]), .object(["do": .string("rest")])])
        XCTAssertEqual(model.results.count, 2)
        XCTAssertEqual(model.state, .running)
    }

    func testTheLinksOwnStopEmptiesTheSearchAndASearchAgainRuns() async {
        let run = await seeded()
        model.take(found: .object(["do": .string("found"), "run": .number(Double(run)), "stopped": .bool(true)]))
        XCTAssertEqual(model.state, .stopped)
        XCTAssertEqual(model.results, [])
        XCTAssertTrue(model.cache.isEmpty)
        XCTAssertEqual(model.query, "needle", "kept, to search again")
        let again = await begin([cand(1)])
        XCTAssertGreaterThan(again, run)
        XCTAssertEqual(model.state, .running)
    }

    func testAResetWhileTheSearchIsClosedEmptiesTheCacheAndStopsItsTimer() async {
        let run = await begin([cand(1)])
        model.take(found: found(run, 1, say("needle")))
        model.close()
        await until("timer") { self.clock.sleeping == 1 }
        model.reset()
        XCTAssertTrue(model.cache.isEmpty)
        XCTAssertEqual(model.state, .idle)
        await until("the timer was cancelled") { self.clock.sleeping == 0 }
    }

    func testClosingStopsTheRunAtTheLinkAndEmptiesTheList() async {
        let run = await seeded()
        model.close()
        await until("stopped at the link") { self.src.stops == [run] }
        XCTAssertEqual(model.results, [])
        XCTAssertEqual(model.state, .idle)
        XCTAssertFalse(model.isOpen)
        XCTAssertEqual(model.query, "")
    }

    // MARK: through the conversation model

    func testTheConversationModelRoutesFoundBeforeAndAfterItsDeliveries() async {
        let conversation = ConversationModel()
        conversation.search.source = src
        src.list = .candidates([cand(2), cand(1)])
        conversation.search.start(query: "needle", scope: .everywhere)
        await until("batch") { self.src.opens.count == 1 }
        let run = src.opens[0].run
        conversation.apply(.found(found(run, 2, say("needle"))))
        conversation.apply(.loaded)
        XCTAssertEqual(conversation.search.results.map(\.position), [2])
        conversation.apply(.reset)
        XCTAssertEqual(conversation.search.state, .stopped)
        XCTAssertEqual(conversation.search.results, [])
    }
}
