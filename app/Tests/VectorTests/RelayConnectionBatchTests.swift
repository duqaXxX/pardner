// How a connection hands the views of an effect list on: one batch for each run of consecutive `deliver` effects, in the list's order
// among the other events (paged history design 8a). No relay: the effects are given to `perform` as a test of the recovery host gives them.
// Needs PARDNER_APP_SCRIPT, as the controller's tests do.
import Foundation
import os
@testable import Platform
@testable import ProtocolHost
@testable import Relay
import XCTest

final class RelayConnectionBatchTests: XCTestCase {
    private func connection() async throws -> RelayConnection {
        let script = try XCTUnwrap(ProcessInfo.processInfo.environment["PARDNER_APP_SCRIPT"], "run test/protocol/jsc.test.ts")
        let store = SoftwareKeyStore()
        _ = try store.make("device.sign", .sign)
        _ = try store.make("device.receive", .receive)
        let host = try await ProtocolHost(scriptPath: script, store: store, person: .typing(Data((1...32).map { UInt8($0) })))
        let endpoint = RelayEndpoint(host: "127.0.0.1", port: 1, pin: Data(repeating: 4, count: 65))
        let folder = TestTemp.base.appendingPathComponent("pardner-batch-\(UUID().uuidString)")
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        let linkStore = try LinkStore(folder: folder, identity: LinkIdentity(signing: try store.publicKey("device.sign"), receiving: try store.publicKey("device.receive"), relay: endpoint.pin))
        return try RelayConnection(host: host, store: store, person: Data(repeating: 1, count: 32), endpoint: endpoint, linkStore: linkStore)
    }

    private func deliver(_ kind: String, _ position: Double = 0) -> HostValue {
        .object(["do": .string("deliver"), "out": .object(["do": .string(kind), "position": .number(position)])])
    }

    private func view(_ kind: String, _ position: Double = 0) -> HostValue { .object(["do": .string(kind), "position": .number(position)]) }

    func testARunOfDeliveriesIsOneBatchFlushedBeforeAnotherEffectAndAtTheEnd() async throws {
        let connection = try await connection()
        let profile = HostValue.object(["do": .string("profile"), "bot": .bytes(Data(repeating: 3, count: 32)), "profile": .null])
        try await connection.perform([deliver("message", 0), deliver("message", 1), profile, deliver("message", 2)])
        await connection.stop() // ends the stream: everything performed is in it
        var got: [RelayEvent] = []
        for await event in connection.events { got.append(event) }
        guard got.count == 3, case .delivered(let first) = got[0], case .profile(let shown) = got[1], case .delivered(let last) = got[2] else {
            return XCTFail("two batches around the profile event, in the list's order: \(got)")
        }
        XCTAssertEqual(first, [view("message", 0), view("message", 1)])
        XCTAssertEqual(shown, profile)
        XCTAssertEqual(last, [view("message", 2)])
    }

    func testADeliverWithNoViewAndAnEmptyListYieldNoBatch() async throws {
        let connection = try await connection()
        try await connection.perform([])
        try await connection.perform([.object(["do": .string("deliver")])])
        await connection.stop()
        var got: [RelayEvent] = []
        for await event in connection.events { got.append(event) }
        XCTAssertTrue(got.isEmpty, "\(got)")
    }

    /// A `put-back` or a `fault` among the views still makes the connection final: its stream ends at the first socket event after it, here the
    /// dial to a closed port being refused, with no relay to wait for.
    func testAPutBackOrAFaultInsideABatchEndsTheConnection() async throws {
        for ending in ["put-back", "fault"] {
            let connection = try await connection()
            try await connection.perform([deliver("message", 0), deliver(ending), deliver("message", 1)])
            connection.start()
            let ended = Task { () -> ([RelayEvent], Bool) in
                var got: [RelayEvent] = []
                for await event in connection.events { got.append(event) }
                return (got, !Task.isCancelled)
            }
            let timeout = Task { try await Task.sleep(for: .seconds(15)); ended.cancel() }
            let (got, finished) = await ended.value
            timeout.cancel()
            guard case .delivered(let views)? = got.first else {
                await connection.stop()
                return XCTFail("\(ending): \(got)")
            }
            XCTAssertEqual(views, [view("message", 0), view(ending), view("message", 1)], "the batch is whole, in order")
            XCTAssertTrue(finished, "the stream of a connection that is final ends by itself after the \(ending)")
            await connection.stop()
        }
    }

    /// A `refused` is not final, unlike a `put-back` or a `fault`: the views that follow it in the list (a message whose key came in the same call, #314)
    /// stay in the one batch, and the connection goes on past its next socket event, here the dial to a closed port being refused.
    func testARefusedInsideABatchKeepsTheBatchWholeAndDoesNotEndTheConnection() async throws {
        final class Flag: @unchecked Sendable {
            private let lock = NSLock()
            private var set = false
            var isSet: Bool { lock.withLock { set } }
            func raise() { lock.withLock { set = true } }
        }
        let connection = try await connection()
        try await connection.perform([deliver("message", 0), deliver("refused"), deliver("message", 1)])
        connection.start()
        let reached = Flag()
        let consumer = Task { () -> [RelayEvent] in
            var got: [RelayEvent] = []
            for await event in connection.events {
                got.append(event)
                if case .unreached = event { reached.raise() }
            }
            return got
        }
        for _ in 0..<300 where !reached.isSet { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertTrue(reached.isSet, "the dial to the closed port was handled")
        // A final connection ends right after that event and answers `ended`; one that runs answers as the link does before `loaded`.
        let page = await connection.page(channel: Data(repeating: 1, count: 32), root: nil)
        XCTAssertEqual(page, .refused("not-ready"), "a refused does not end the connection")
        await connection.stop()
        let got = await consumer.value
        guard case .delivered(let views)? = got.first else { return XCTFail("\(got)") }
        XCTAssertEqual(views, [view("message", 0), view("refused"), view("message", 1)], "the batch is whole, in order")
    }

    // MARK: the paged history (design 5)

    func testTheLoadedAndPageEffectsAreEventsInTheListsOrderBetweenTheBatches() async throws {
        let connection = try await connection()
        let page = HostValue.object(["do": .string("page"), "page": .number(1), "channel": .bytes(Data(repeating: 1, count: 32)), "done": .bool(true)])
        try await connection.perform([deliver("message", 0), page, .object(["do": .string("loaded")]), deliver("message", 1)])
        await connection.stop()
        var got: [RelayEvent] = []
        for await event in connection.events { got.append(event) }
        guard got.count == 4, case .delivered(let first) = got[0], case .page(let effect) = got[1], case .loaded = got[2], case .delivered(let last) = got[3] else {
            return XCTFail("a batch, the page, loaded, a batch: \(got)")
        }
        XCTAssertEqual(first, [view("message", 0)])
        XCTAssertEqual(effect, page)
        XCTAssertEqual(last, [view("message", 1)])
    }

    /// Through the real link of the joined script: before `loaded` a page is refused (`not-ready`), the floor of a channel is the head's number, and a drop gives nothing back
    /// (so no event). The arguments reach the package in the shapes it reads: a missing channel is the link's `bad-input` once it is loaded, which a relay test reaches.
    func testPageFloorAndDropReachTheLinkInTheShapesItReads() async throws {
        let connection = try await connection()
        connection.start()
        let channel = Data(repeating: 1, count: 32)
        let root = MessageReference(device: Data(repeating: 2, count: 32), name: Data(repeating: 3, count: 16))
        let page = await connection.page(channel: channel, root: nil)
        let threadPage = await connection.page(channel: channel, root: root)
        let floor = await connection.floor(channel: channel, root: nil)
        let threadFloor = await connection.floor(channel: channel, root: root)
        await connection.drop(channel: channel, upTo: 5, keep: [root])
        await connection.stop()
        XCTAssertEqual(page, .refused("not-ready"))
        XCTAssertEqual(threadPage, .refused("not-ready"))
        XCTAssertNotNil(floor, "a number, as the package answers it")
        XCTAssertEqual(floor, threadFloor, "a thread with no floor of its own has its channel's")
        var got: [RelayEvent] = []
        for await event in connection.events { got.append(event) }
        XCTAssertFalse(got.contains { if case .dropped = $0 { true } else { false } }, "nothing was dropped: no event")
        let after = await connection.page(channel: channel, root: nil)
        let afterFloor = await connection.floor(channel: channel, root: nil)
        await connection.drop(channel: channel, upTo: 1, keep: [])
        XCTAssertEqual(after, .ended, "a stopped connection asks nothing")
        XCTAssertNil(afterFloor)
    }

    // MARK: the message search (search design 3.2, 4.2)

    /// A `found` effect is an event of its own: the pending batch of views goes first, and what comes after it is another batch, so a deletion told after a found message
    /// reaches the model after it.
    func testAFoundEffectFlushesThePendingBatchAndIsAnEventInTheListsOrder() async throws {
        let connection = try await connection()
        let found = HostValue.object(["do": .string("found"), "run": .number(2), "position": .number(1), "text": .string("{}")])
        let end = HostValue.object(["do": .string("found"), "run": .number(2), "done": .bool(true)])
        try await connection.perform([deliver("message", 0), found, deliver("deletion", 1), deliver("message", 2), end])
        await connection.stop()
        var got: [RelayEvent] = []
        for await event in connection.events { got.append(event) }
        guard got.count == 4, case .delivered(let first) = got[0], case .found(let one) = got[1], case .delivered(let second) = got[2], case .found(let last) = got[3] else {
            return XCTFail("a batch, the found, a batch, the end: \(got)")
        }
        XCTAssertEqual(first, [view("message", 0)])
        XCTAssertEqual(one, found)
        XCTAssertEqual(second, [view("deletion", 1), view("message", 2)])
        XCTAssertEqual(last, end)
    }

    /// Through the real link of the joined script: before `loaded` the candidates and a batch are refused (`not-ready`), a stop answers nothing, and a stopped connection asks nothing.
    func testTheSearchCallsReachTheLinkAndAStoppedConnectionAsksNothing() async throws {
        let connection = try await connection()
        connection.start()
        let channel = Data(repeating: 1, count: 32)
        let root = MessageReference(device: Data(repeating: 2, count: 32), name: Data(repeating: 3, count: 16))
        let filters = SearchFilters(from: [Data(repeating: 5, count: 32)], since: Date(timeIntervalSince1970: 1_700_000_000))
        let everywhere = await connection.searchCandidates(scope: .everywhere, filters: filters)
        let thread = await connection.searchCandidates(scope: .thread(channel: channel, root: root), filters: SearchFilters())
        let open = await connection.searchOpen(run: 1, positions: [4, 2])
        await connection.searchStop(run: 1)
        await connection.stop()
        XCTAssertEqual(everywhere, .refused("not-ready"))
        XCTAssertEqual(thread, .refused("not-ready"))
        XCTAssertEqual(open, .refused("not-ready"))
        let after = await connection.searchCandidates(scope: .everywhere, filters: SearchFilters())
        let afterOpen = await connection.searchOpen(run: 2, positions: [1])
        await connection.searchStop(run: 2)
        XCTAssertEqual(after, .ended)
        XCTAssertEqual(afterOpen, .ended)
    }

    /// A search call that is queued when the connection ends is answered like one made after it, and none hangs: the stop of the run returns too.
    func testTheSearchCallsQueuedWhenTheConnectionEndsAreAnswered() async throws {
        let connection = try await connection() // not started: `stop()` ends it for good, draining what is queued
        let answers = OSAllocatedUnfairLock(initialState: [String]())
        let calls = [
            Task { let r = await connection.searchCandidates(scope: .everywhere, filters: SearchFilters()); answers.withLock { $0.append("list \(r)") } },
            Task { let r = await connection.searchOpen(run: 1, positions: [1]); answers.withLock { $0.append("open \(r)") } },
            Task { await connection.searchStop(run: 1); answers.withLock { $0.append("stop") } },
        ]
        // The calls queue their events before they wait; nothing shows that they have, so the connection ends after they had the time to.
        try await Task.sleep(for: .milliseconds(200))
        await connection.stop()
        for _ in 0..<400 where answers.withLock({ $0.count }) < 3 { try await Task.sleep(for: .milliseconds(5)) }
        let got = answers.withLock { $0.sorted() }
        XCTAssertEqual(got, ["list ended", "open ended", "stop"], "every queued search call returned")
        _ = calls
    }
}
