// A paired Mac changes the relay's address (connection notices design 4.3): the address is validated by the pairing's own rule, written through `save()` on the
// controller's queue, and the connection is restarted on it. The connection is a stand-in; the link store is the real one, so what is in transit is read back from disk.
// Needs PARDNER_APP_SCRIPT, the package built from index.js (test/protocol/jsc.test.ts sets it).
import CryptoKit
import Foundation
import Platform
@testable import ProtocolHost
@testable import Relay
import XCTest

final class RelayAddressControllerTests: XCTestCase {
    private let relayKey = P256.Signing.PrivateKey().publicKey.x963Representation
    private var person: Data { Data(repeating: 0x42, count: 32) }

    private final class Connections: @unchecked Sendable {
        var links: [FakeLink] = []
        var endpoints: [RelayEndpoint] = []
        var identities: [LinkIdentity] = []
        /// Runs as each connection is made, with the link store the controller opened for it and the connection's number from 1; a throw is the connection's.
        var onConnect: ((LinkStore, Int) throws -> Void)?
    }

    private struct Rig {
        let controller: PairingController
        let pairing: PairingStore
        let pairingFolder: URL
        let linkFolder: URL
        let connections: Connections
    }

    private func folder(_ name: String) -> URL {
        let url = TestTemp.base.appendingPathComponent("pardner-relay-address-\(name)-\(UUID().uuidString)")
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    /// A paired Mac with its keys, on `relay.example:8443`, launched unless `launch` is false: one connection is made.
    private func rig(launch: Bool = true) async throws -> Rig {
        let script = try XCTUnwrap(ProcessInfo.processInfo.environment["PARDNER_APP_SCRIPT"], "run test/protocol/jsc.test.ts")
        let keys = SoftwareKeyStore()
        _ = try keys.make("device.sign", .sign)
        _ = try keys.make("device.receive", .receive)
        let pairingFolder = folder("pairing")
        let pairing = try PairingStore(folder: pairingFolder)
        try pairing.write(PairingState(stage: .paired, relay: PairingRelay(host: "relay.example", port: 8443, key: relayKey), person: person))
        let (connections, linkFolder) = (Connections(), folder("link"))
        let controller = PairingController(
            keys: keys, pairing: pairing, linkFolder: linkFolder,
            makeHost: { keys, person in try await ProtocolHost(scriptPath: script, store: keys, person: person) },
            connect: { _, _, _, endpoint, linkStore, _, _, _ in
                connections.endpoints.append(endpoint)
                connections.identities.append(linkStore.identity)
                try connections.onConnect?(linkStore, connections.endpoints.count)
                let link = FakeLink()
                connections.links.append(link)
                return link
            },
            clock: { Date(timeIntervalSince1970: 1_000) })
        if launch { await controller.launch() }
        return Rig(controller: controller, pairing: pairing, pairingFolder: pairingFolder, linkFolder: linkFolder, connections: connections)
    }

    private func stored(_ rig: Rig) throws -> PairingState { try XCTUnwrap(try rig.pairing.load()) }

    // MARK: a change

    func testANewAddressIsKeptAndTheConnectionRestartsOnIt() async throws {
        let rig = try await rig()
        let before = await rig.controller.phase
        XCTAssertEqual(before, .paired)
        let first = rig.connections.links[0]
        try await rig.controller.changeRelayAddress("relay2.example:9443")
        XCTAssertTrue(first.stopped, "the old connection ends")
        XCTAssertEqual(rig.connections.links.count, 2)
        XCTAssertTrue(rig.connections.links[1].started, "and a new one starts")
        XCTAssertEqual([rig.connections.endpoints[1].host, "\(rig.connections.endpoints[1].port)"], ["relay2.example", "9443"])
        XCTAssertEqual(rig.connections.endpoints[1].pin, relayKey, "the key is what identifies the relay: it stays")
        let state = try stored(rig)
        XCTAssertEqual([state.relay.host, "\(state.relay.port)"], ["relay2.example", "9443"], "the file holds it")
        XCTAssertEqual(state.relay.key, relayKey)
        let (handoff, held, light, after) = await (rig.controller.handoffValues(), rig.controller.stored, rig.controller.light, rig.controller.phase)
        XCTAssertEqual(handoff?.relayAddress, "relay2.example:9443", "a device added from here is given the new address")
        XCTAssertEqual(held?.relay.address, "relay2.example:9443", "the copy later saves start from carries it")
        XCTAssertEqual(light, .reconnecting)
        XCTAssertEqual(after, .paired)
        let shown = await rig.controller.relayState
        XCTAssertEqual(shown.relay?.address, "relay2.example:9443", "what the Relay pane reads follows")
    }

    func testTheSameAddressDoesNothingEvenWithBlanksAround() async throws {
        let rig = try await rig()
        try await rig.controller.changeRelayAddress("relay.example:8443")
        try await rig.controller.changeRelayAddress("  relay.example:8443\n")
        XCTAssertEqual(rig.connections.links.count, 1, "no new connection")
        XCTAssertFalse(rig.connections.links[0].stopped, "and the old one runs on")
        try await rig.controller.changeRelayAddress("relay2.example:9443")
        try await rig.controller.changeRelayAddress("relay2.example:9443")
        XCTAssertEqual(rig.connections.links.count, 2, "a repeated change is not made twice")
    }

    func testAnIPv6AddressIsKeptInBrackets() async throws {
        let rig = try await rig()
        try await rig.controller.changeRelayAddress(" [::1]:9443 ")
        XCTAssertEqual(rig.connections.endpoints[1].host, "::1")
        let handoff = await rig.controller.handoffValues()
        XCTAssertEqual(handoff?.relayAddress, "[::1]:9443")
        XCTAssertEqual(try stored(rig).relay.address, "[::1]:9443")
    }

    /// DNS names are case-insensitive: another letter case is the same address, and the host is kept lowercased. An IPv6 literal is left as typed.
    func testAnotherLetterCaseOfTheHostIsTheSameAddress() async throws {
        let rig = try await rig()
        try await rig.controller.changeRelayAddress("RELAY.Example:8443")
        XCTAssertEqual(rig.connections.links.count, 1, "no new connection")
        XCTAssertFalse(rig.connections.links[0].stopped)
        try await rig.controller.changeRelayAddress("Relay2.EXAMPLE:9443")
        XCTAssertEqual(try stored(rig).relay.host, "relay2.example", "kept lowercased")
        XCTAssertEqual(rig.connections.endpoints[1].host, "relay2.example")
        try await rig.controller.changeRelayAddress("relay2.EXAMPLE:9443")
        XCTAssertEqual(rig.connections.links.count, 2, "a repeated change in another case is not made twice")
        try await rig.controller.changeRelayAddress("[2001:DB8::A]:9443")
        XCTAssertEqual(try stored(rig).relay.address, "[2001:DB8::A]:9443", "an IPv6 literal is left as typed")
    }

    func testThePortsAtBothEndsOfTheRangeAreTaken() async throws {
        let rig = try await rig()
        try await rig.controller.changeRelayAddress("relay2.example:65535")
        XCTAssertEqual(try stored(rig).relay.port, 65535)
        try await rig.controller.changeRelayAddress("relay2.example:1")
        XCTAssertEqual(try stored(rig).relay.port, 1)
        XCTAssertEqual(rig.connections.links.count, 3)
    }

    // MARK: what is refused

    func testAnAddressThatDoesNotReadChangesNothing() async throws {
        let rig = try await rig()
        for text in ["", "   ", "relay.example", "relay.example:0", "relay.example:65536", "relay.example:-1", "https://relay.example:8443", "relay.example:8443/path",
                     "re lay.example:8443", "[::1]", "[not-an-address]:8443", "relay.example:8443:1", "-relay.example:8443", "rélay.example:8443"] {
            do {
                try await rig.controller.changeRelayAddress(text)
                XCTFail("`\(text)` was taken")
            } catch {
                XCTAssertEqual(error as? PairingInputError, .address, "`\(text)`")
            }
        }
        XCTAssertEqual(rig.connections.links.count, 1)
        XCTAssertFalse(rig.connections.links[0].stopped)
        XCTAssertEqual(try stored(rig).relay.address, "relay.example:8443")
    }

    func testAMacThatIsNotPairedRefusesAndWritesNothing() async throws {
        let rig = try await rig(launch: false) // still `starting`
        do {
            try await rig.controller.changeRelayAddress("relay2.example:9443")
            XCTFail("taken before the launch")
        } catch {
            XCTAssertEqual(error as? PairingInputError, .notReady)
        }
        XCTAssertEqual(try stored(rig).relay.address, "relay.example:8443")
        XCTAssertTrue(rig.connections.links.isEmpty)
        await rig.controller.launch()
        await rig.controller.markRemoved()
        do {
            try await rig.controller.changeRelayAddress("relay2.example:9443")
            XCTFail("taken once removed")
        } catch {
            XCTAssertEqual(error as? PairingInputError, .notReady)
        }
        XCTAssertEqual(try stored(rig).relay.address, "relay.example:8443")
    }

    /// Design 4.3: a removal may come while the change waits for the queue; the phase is read again inside it, as `confirmAdd` reads its stage. The change that
    /// found the Mac removed is not done: it throws, and the pane keeps its field open.
    func testAChangeWaitingOnTheQueueDoesNothingOnceTheMacIsRemoved() async throws {
        let rig = try await rig()
        let hold = Latch()
        rig.connections.links[0].stopGate = hold
        let (controller, connections) = (rig.controller, rig.connections)
        let first = Task { try await controller.changeRelayAddress("relay2.example:9443") } // inside the queue, held at the old link's stop
        while await !controller.gate.busy { try await Task.sleep(for: .milliseconds(5)) }
        let second = Task { try await controller.changeRelayAddress("relay3.example:7443") }
        while await controller.gate.waiters.isEmpty { try await Task.sleep(for: .milliseconds(5)) } // queued behind the first
        await controller.markRemoved()
        await hold.open()
        for change in [first, second] {
            do {
                try await change.value
                XCTFail("a change on a removed Mac was taken")
            } catch {
                XCTAssertEqual(error as? PairingInputError, .notReady)
            }
        }
        let phase = await controller.phase
        XCTAssertEqual(phase, .removed, "a removal in the gap after the stop stays")
        XCTAssertEqual(try stored(rig).relay.address, "relay2.example:9443", "the one that waited wrote nothing")
        XCTAssertEqual(connections.endpoints.map(\.host), ["relay.example"], "and neither started a connection")
    }

    // MARK: a change that is not made

    func testAnAddressThatCannotBeWrittenThrowsAndTheConnectionStaysAsItWas() async throws {
        let rig = try await rig()
        try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: rig.pairingFolder.path)
        addTeardownBlock { try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: rig.pairingFolder.path) }
        do {
            try await rig.controller.changeRelayAddress("relay2.example:9443")
            XCTFail("a change that could not be written was taken")
        } catch {
            XCTAssertNil(error as? PairingInputError, "not a refusal of the text: the write failed")
        }
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: rig.pairingFolder.path)
        let phase = await rig.controller.phase
        guard case .fault(.failed, let sentence) = phase else { return XCTFail("phase \(phase)") }
        XCTAssertTrue(sentence.contains("could not save the pairing"), sentence)
        XCTAssertEqual(try stored(rig).relay.address, "relay.example:8443")
        XCTAssertEqual(rig.connections.links.count, 1, "nothing restarted")
        XCTAssertFalse(rig.connections.links[0].stopped)
    }

    // MARK: a connection that does not start

    /// The address is kept and the phase is the fault, as before; the change is not reported as made, so the pane keeps its field open.
    func testAConnectionThatDoesNotStartIsAFaultWhoseRetryReadsTheFile() async throws {
        let rig = try await rig()
        struct Refused: Error {}
        rig.connections.onConnect = { _, count in if count == 2 { throw Refused() } }
        do {
            try await rig.controller.changeRelayAddress("relay2.example:9443")
            XCTFail("a connection that did not start was reported as a change made")
        } catch {
            XCTAssertTrue(error is Refused, "the start's own error")
        }
        let phase = await rig.controller.phase
        guard case .fault(.failed, let sentence) = phase else { return XCTFail("phase \(phase)") }
        XCTAssertTrue(sentence.contains("could not connect to the relay"), sentence)
        XCTAssertEqual(try stored(rig).relay.address, "relay2.example:9443", "the new address is on disk: Retry starts from it")
        rig.connections.onConnect = nil
        let retried = await rig.controller.retry()
        XCTAssertTrue(retried)
        let after = await rig.controller.phase
        XCTAssertEqual(after, .paired)
        XCTAssertEqual(rig.connections.endpoints.last?.host, "relay2.example")
        XCTAssertEqual(rig.connections.endpoints.last?.port, 9443)
    }

    // MARK: what is in transit

    private final class Reads: @unchecked Sendable { var outbox: HostValue? }

    /// The link store is keyed on the keys and the relay's key, never on the address: what the person sent and the relay has not taken is read again by the new connection.
    func testMessagesInTransitGoOnTheNewConnection() async throws {
        let rig = try await rig()
        let item = HostValue.object(["name": .bytes(Data(repeating: 2, count: 16)), "kind": .number(2), "content": .string("hello"), "files": .array([])])
        let outbox = HostValue.object(["pending": .null, "channels": .array([.object(["channel": .bytes(Data(repeating: 5, count: 32)), "items": .array([item])])]), "faults": .array([])])
        let read = Reads()
        rig.connections.onConnect = { store, count in if count == 2 { read.outbox = try store.loadOutbox() } }
        // The first connection's store is closed with it (a real connection does it as it ends): the outbox it wrote is on disk.
        let written = try LinkStore(folder: rig.linkFolder, identity: rig.connections.identities[0])
        try written.writeOutbox(outbox)
        written.close()
        try await rig.controller.changeRelayAddress("relay2.example:9443")
        XCTAssertEqual(rig.connections.identities[1], rig.connections.identities[0], "the new connection's store is the same pairing's")
        XCTAssertEqual(read.outbox, outbox, "it loads the outbox the old one left")
    }
}
