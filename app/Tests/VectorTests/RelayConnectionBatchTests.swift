// How a connection hands the views of an effect list on: one batch for each run of consecutive `deliver` effects, in the list's order
// among the other events (paged history design 8a). No relay: the effects are given to `perform` as a test of the recovery host gives them.
// Needs PARDNER_APP_SCRIPT, as the controller's tests do.
import Foundation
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
}
