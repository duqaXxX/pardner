// A sent message reaches the connection without the main thread (#320): a controller over a real `RelayConnection` on the stand-in link of
// `OutboxCallTests`, and a main thread that stays blocked after the press. Needs PARDNER_JOINED_SCRIPT (test/protocol/jsc.test.ts sets it).
import CryptoKit
import Foundation
import Platform
@testable import ProtocolHost
@testable import Relay
import XCTest

/// Blocks the calling thread until `semaphore` is signalled or `seconds` pass: a synchronous helper, since Swift 6 refuses `DispatchSemaphore.wait` in an async context.
private func block(_ semaphore: DispatchSemaphore, seconds: Double) -> DispatchTimeoutResult { semaphore.wait(timeout: .now() + seconds) }

@MainActor
final class SendHandOffTests: XCTestCase {
    private let channel = Data(repeating: 0xC1, count: 32)
    private let draft = OutboxDraft(kind: 2, content: "{\"text\":\"hi\"}")

    /// A launched controller whose connection is a real one over a link that answers a send with a first outbox write; `wrote` is signalled
    /// by each write, off whichever thread the run task is on.
    private func launched(wrote: DispatchSemaphore) async throws -> PairingController {
        let script = try XCTUnwrap(ProcessInfo.processInfo.environment["PARDNER_JOINED_SCRIPT"], "run test/protocol/jsc.test.ts")
        let store = SoftwareKeyStore()
        _ = try store.make("device.sign", .sign)
        _ = try store.make("device.receive", .receive)
        func folder(_ name: String) -> URL {
            let url = TestTemp.base.appendingPathComponent("pardner-handoff-\(name)-\(UUID().uuidString)")
            addTeardownBlock { try? FileManager.default.removeItem(at: url) }
            return url
        }
        let pairing = try PairingStore(folder: folder("pairing"))
        let person = Data(repeating: 7, count: 32)
        let relay = PairingRelay(host: "127.0.0.1", port: 1, key: P256.Signing.PrivateKey().publicKey.x963Representation)
        try pairing.write(PairingState(stage: .paired, relay: relay, person: person))
        let write = "{ do: 'write', outbox: { pending: { signed: new Uint8Array(70), sig: new Uint8Array(64) }, channels: [], faults: [] } }"
        let link = "send: function () { return { name: new Uint8Array(16), effects: [\(write)] }; }, written: function () { return []; }"
        let controller = PairingController(
            keys: store, pairing: pairing, linkFolder: folder("link"),
            makeHost: { keys, person in
                let host = try await ProtocolHost(scriptPath: script, store: keys, person: person)
                try await host.perform { state in
                    _ = state.context!.evaluateScript("protocol.appLink = function (platform, o) { return { exporterLabel: function () { return 'label'; }, start: function () { return []; }, stop: function () { return []; }, \(link) }; };")
                }
                return host
            },
            connect: { host, keys, person, endpoint, linkStore, _, _, _ in
                linkStore.beforeOutboxWrite = { wrote.signal() }
                return try RelayConnection(host: host, store: keys, person: person, endpoint: endpoint, linkStore: linkStore, constants: [:])
            })
        await controller.launch()
        return controller
    }

    /// The press is on the main thread and the thread then stays busy (a long layout, a modal run loop): the outbox write starts anyway
    /// (the `beforeOutboxWrite` hook fires), since the hand-off into the connection's feed is done by the press itself and the run task
    /// writes off the main thread. The test proves the start of the write, not that the bytes are on the disk.
    func testTheOutboxWriteStartsWhileTheMainThreadIsBlocked() async throws {
        let wrote = DispatchSemaphore(value: 0)
        let controller = try await launched(wrote: wrote)
        let (channel, draft) = (channel, draft)
        let reply = controller.lane.post(channel: channel, draft: draft)
        XCTAssertTrue(Thread.isMainThread, "the block holds the main thread, not a pool thread")
        XCTAssertEqual(block(wrote, seconds: 5), .success, "the outbox write waited for the main thread")
        let outcome = try await reply.outcome()
        XCTAssertEqual(outcome, .queued(name: Data(repeating: 0, count: 16)))
        await controller.shutdown()
    }

    /// The lane holds no connection once it stopped: the reply is `.ended` at once, as `PairingController.send` answers.
    func testAPostAfterTheConnectionStoppedIsEnded() async throws {
        let wrote = DispatchSemaphore(value: 0)
        let controller = try await launched(wrote: wrote)
        let running = try await controller.lane.post(channel: channel, draft: draft).outcome()
        XCTAssertEqual(running, .queued(name: Data(repeating: 0, count: 16)), "a connection runs")
        await controller.shutdown()
        let stopped = try await controller.lane.post(channel: channel, draft: draft).outcome()
        XCTAssertEqual(stopped, .ended)
    }
}
