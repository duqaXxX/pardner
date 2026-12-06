// The pairing controller (device pairing design 3.5, 3.10, 4.1): each launch state, the setup flow with a decline and a confirmation,
// a stop at each step, the refusal of the secret, the removed device and the cancel rules. The connection is a stand-in; the
// real one is tried against a real relay by FirstDeviceRelayTests. Needs PARDNER_APP_SCRIPT, the package built from index.js (test/protocol/jsc.test.ts sets it).
import CryptoKit
import Foundation
import Platform
@testable import ProtocolHost
@testable import Relay
import XCTest

final class FakeLink: RelayLinking, @unchecked Sendable { // one test thread at a time
    let events: AsyncStream<RelayEvent>
    private let out: AsyncStream<RelayEvent>.Continuation
    var started = false, stopped = false
    var retyped: [Enrolment] = []
    var submitOutcome = SubmitOutcome.code(0)
    /// The device acts the controller asked for, and what each is answered: `buildOutcomes` in order, then busy; a check is `checkOutcome`.
    var builds: [DeviceAct] = []
    var buildOutcomes: [BuildOutcome] = []
    var checkOutcome = BuildOutcome.checked
    var buildGate: Latch?
    /// The builds waiting at `buildGate`: a test knows an act is suspended at the link.
    var buildsWaiting = 0
    /// The items sent, with what was answered: `submitOutcomes` in order, then `submitOutcome`. `onSubmit` runs as one is sent.
    var submitted: [(kind: UInt8, signed: Data, sig: Data)] = []
    var submitOutcomes: [SubmitOutcome] = []
    /// Thrown by `submit` once the item is recorded, as the connection does for an item the relay named invalid.
    var submitError: Error?
    var onSubmit: (() -> Void)?
    /// The channels and messages the controller asked for, and what each is answered.
    var createOutcome = CreateOutcome.created(channel: Data(repeating: 0xC1, count: 32))
    var sendOutcome = SendOutcome.queued(name: Data(repeating: 0xA1, count: 16))
    var creations: [String] = []
    var sends: [(channel: Data, draft: OutboxDraft)] = []
    private let putBack: Bool
    var stopGate: Latch?
    /// The recovery keys the controller gave the link to open with, what it reads back, and a hook run as one is given.
    var holds: [(id: Data, receiving: String)] = []
    var reading: RecoveryReading? = RecoveryReading()
    var onHold: ((Data) -> Void)?
    var holdResult = true
    /// Holds `recoveryReading` until the test lets it go, and counts the readings waiting: two evaluations can then be inside their await together.
    var readingGate: Latch?
    var readingsWaiting = 0

    /// `putBack`: the link store holds the put-back mark, which a real link delivers at its start and never dials (link.ts).
    init(putBack: Bool = false) {
        self.putBack = putBack
        (events, out) = AsyncStream.makeStream(of: RelayEvent.self)
    }
    func emit(_ event: RelayEvent) { out.yield(event) }
    func start() {
        started = true
        if putBack { out.yield(.delivered([.object(["do": .string("put-back")])])) }
    }
    func stop() async { await stopGate?.wait(); stopped = true; out.finish() }
    func enrol(_ enrolment: Enrolment) async -> Bool { retyped.append(enrolment); return true }
    func submit(kind: UInt8, signed: Data, sig: Data) async throws -> SubmitOutcome {
        submitted.append((kind, signed, sig))
        onSubmit?()
        if let submitError { throw submitError }
        return submitOutcomes.isEmpty ? submitOutcome : submitOutcomes.removeFirst()
    }
    /// Runs as `createChannel` is called, before it answers: the link tells its `creating` effect then.
    var onCreate: (() -> Void)?
    /// Holds `createChannel` after `onCreate` until the test lets it go: the link's effects reach the controller while the call is open.
    var createGate: Latch?
    func createChannel(name: String) async throws -> CreateOutcome {
        creations.append(name)
        onCreate?()
        await createGate?.wait()
        return createOutcome
    }
    /// What `aloneIn` answers per channel; a channel not listed is not alone.
    var alone: Set<Data> = []
    func aloneIn(channel: Data) async -> Bool { alone.contains(channel) }
    /// What `ownAloneNamed` answers for each name, and the names asked.
    var ownAlone: [String: [Data]] = [:]
    var ownAloneAsked: [String] = []
    func ownAloneNamed(name: String) async -> [Data] {
        ownAloneAsked.append(name)
        return ownAlone[name] ?? []
    }
    /// The pages, floors and drops the controller asked for (paged-history design 5), and what each is answered.
    var pagesAsked: [(channel: Data, root: MessageReference?)] = []
    var pageOutcome = PageOutcome.asked(page: 3)
    var floorAnswer: Int? = 42
    var droppedBy: [(channel: Data, upTo: Int, keep: [MessageReference])] = []
    func page(channel: Data, root: MessageReference?) async -> PageOutcome {
        pagesAsked.append((channel, root))
        return pageOutcome
    }
    func floor(channel: Data, root: MessageReference?) async -> Int? { floorAnswer }
    func drop(channel: Data, upTo: Int, keep: [MessageReference]) async { droppedBy.append((channel, upTo, keep)) }
    /// The search calls the controller made (search design 4.2), and what each is answered.
    var searchesListed: [(scope: SearchScope, filters: SearchFilters)] = []
    var searchesOpened: [(run: Int, positions: [Int])] = []
    var searchesStopped: [Int] = []
    var searchList = SearchListOutcome.refused("not-ready")
    var searchOpenOutcome = SearchOpenOutcome.asked
    func searchCandidates(scope: SearchScope, filters: SearchFilters) async -> SearchListOutcome {
        searchesListed.append((scope, filters))
        return searchList
    }
    func searchOpen(run: Int, positions: [Int]) async -> SearchOpenOutcome {
        searchesOpened.append((run, positions))
        return searchOpenOutcome
    }
    func searchStop(run: Int) async { searchesStopped.append(run) }
    var named: [(kind: Int, target: Data?, text: String)] = []
    func setName(kind: Int, target: Data?, text: String) async throws -> SendOutcome {
        named.append((kind, target, text))
        return sendOutcome
    }
    var profiled: [ProfilePatch] = []
    func setProfile(_ patch: ProfilePatch) async throws -> SendOutcome {
        profiled.append(patch)
        return sendOutcome
    }
    var arranged: [SectionAct] = []
    func arrange(_ act: SectionAct) async throws -> SendOutcome {
        arranged.append(act)
        return sendOutcome
    }
    func send(channel: Data, draft: OutboxDraft) async throws -> SendOutcome {
        sends.append((channel, draft))
        return sendOutcome
    }
    func post(channel: Data, draft: OutboxDraft) -> SendReply {
        sends.append((channel, draft))
        let reply = SendReply()
        Task { reply.complete(.success(sendOutcome)) }
        return reply
    }
    func holdRecovery(id: Data, receiving: String) async -> Bool {
        holds.append((id, receiving))
        onHold?(id)
        return holdResult
    }
    func recoveryReading() async -> RecoveryReading? {
        readingsWaiting += 1
        await readingGate?.wait()
        readingsWaiting -= 1
        return reading
    }
    func build(_ act: DeviceAct) async throws -> BuildOutcome {
        buildsWaiting += 1
        await buildGate?.wait()
        buildsWaiting -= 1
        builds.append(act)
        if case .check = act { return checkOutcome }
        return buildOutcomes.isEmpty ? .refused("busy") : buildOutcomes.removeFirst()
    }
}

/// Holds a host's making until the test lets it go, so a cancel can land at a known point of the setup.
actor Latch {
    private var isOpen = false
    private var waiting: [CheckedContinuation<Void, Never>] = []
    func wait() async { if !isOpen { await withCheckedContinuation { waiting.append($0) } } }
    func open() { isOpen = true; waiting.forEach { $0.resume() }; waiting = [] }
}

private final class Seen: @unchecked Sendable {
    private let lock = NSLock()
    private var phases: [PairingPhase] = []
    func add(_ phase: PairingPhase) { lock.lock(); phases.append(phase); lock.unlock() }
    var all: [PairingPhase] { lock.lock(); defer { lock.unlock() }; return phases }
}

private final class Harness: @unchecked Sendable {
    var links: [FakeLink] = []
    var enrolments: [Enrolment?] = []
    var typedNames: [String?] = []
    var hostsMade = 0
    var putBackStored = false // the mark a put-back leaves in the link store: every later link delivers it at its start
    var link: FakeLink { links.last! }
}

final class PairingControllerTests: XCTestCase {
    private let relayKey = P256.Signing.PrivateKey().publicKey.x963Representation
    private let secretHex = String(repeating: "ab", count: 32)

    private func folder(_ name: String) -> URL {
        let url = TestTemp.base.appendingPathComponent("pardner-controller-\(name)-\(UUID().uuidString)")
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    private struct Rig {
        let controller: PairingController
        let keys: SoftwareKeyStore
        let pairing: PairingStore
        let pairingFolder: URL
        let linkFolder: URL
        let harness: Harness
    }

    private func rig(keys: Bool = false, state: PairingState? = nil, rawStore: String? = nil, latch: Latch? = nil) throws -> Rig {
        let store = SoftwareKeyStore()
        store.refusesAbsentDelete = true
        if keys {
            _ = try store.make("device.sign", .sign)
            _ = try store.make("device.receive", .receive)
        }
        let pairingFolder = folder("pairing")
        let pairing = try PairingStore(folder: pairingFolder)
        if let state { try pairing.write(state) }
        if let rawStore { try rawStore.write(to: pairingFolder.appendingPathComponent("pairing.json"), atomically: true, encoding: .utf8) }
        let linkFolder = folder("link")
        let harness = Harness()
        let script = try XCTUnwrap(ProcessInfo.processInfo.environment["PARDNER_APP_SCRIPT"], "run test/protocol/jsc.test.ts")
        let controller = PairingController(
            keys: store, pairing: pairing, linkFolder: linkFolder,
            makeHost: { keys, person in
                harness.hostsMade += 1
                await latch?.wait()
                return try await ProtocolHost(scriptPath: script, store: keys, person: person)
            },
            connect: { _, _, _, _, _, enrolment, _, typed in
                let link = FakeLink(putBack: harness.putBackStored)
                harness.links.append(link)
                harness.enrolments.append(enrolment)
                harness.typedNames.append(typed)
                return link
            })
        return Rig(controller: controller, keys: store, pairing: pairing, pairingFolder: pairingFolder, linkFolder: linkFolder, harness: harness)
    }

    /// A second run of the app over the same keys and folders: the first one's stores are given back when its connection ends.
    private func relaunched(_ rig: Rig) throws -> (PairingController, Harness) {
        let harness = Harness()
        let script = try XCTUnwrap(ProcessInfo.processInfo.environment["PARDNER_APP_SCRIPT"])
        let controller = PairingController(
            keys: rig.keys, pairing: rig.pairing, linkFolder: rig.linkFolder,
            makeHost: { keys, person in try await ProtocolHost(scriptPath: script, store: keys, person: person) },
            connect: { _, _, _, _, _, enrolment, _, typed in
                let link = FakeLink(putBack: harness.putBackStored)
                harness.links.append(link)
                harness.enrolments.append(enrolment)
                harness.typedNames.append(typed)
                return link
            })
        return (controller, harness)
    }

    private func pairingFile(_ rig: Rig) -> URL { rig.pairingFolder.appendingPathComponent("pairing.json") }

    private var relay: PairingRelay { PairingRelay(host: "relay.example", port: 8443, key: relayKey) }
    private var person: Data { Data(repeating: 7, count: 32) }
    private var genesis: SignedEntry { SignedEntry(signed: Data(repeating: 1, count: 120), sig: Data(repeating: 1, count: 64), id: person) }
    private func stored(_ stage: PairingStage) -> PairingState {
        var state = PairingState(stage: stage, relay: relay, person: stage == .keysMade(.enrol) ? nil : person)
        if stage == .enrolling { state.genesis = genesis }
        return state
    }

    /// The phase, once it satisfies `matches`, or a failure after 20 s.
    private func wait(_ controller: PairingController, _ message: String, _ matches: (PairingPhase) -> Bool) async -> PairingPhase {
        let deadline = ContinuousClock.now.advanced(by: .seconds(20))
        while ContinuousClock.now < deadline {
            let phase = await controller.phase
            if matches(phase) { return phase }
            try? await Task.sleep(for: .milliseconds(10))
        }
        let last = await controller.phase
        XCTFail("\(message): the phase stayed \(last)")
        return last
    }

    private func sheet(_ controller: PairingController) async -> RecoverySheetRequest? {
        if case .showingSheet(let request) = await wait(controller, "no sheet", { if case .showingSheet = $0 { return true } else { return false } }) { return request }
        return nil
    }

    /// The setup of the standard form, on a task of its own: the sheet's answer comes from the test.
    private func begin(_ rig: Rig, name: String? = nil) -> Task<Void, Error> {
        let (controller, key, secret) = (rig.controller, hex(relayKey), secretHex)
        return Task { try await controller.setUp(address: "relay.example:8443", relayKey: key, enrolmentSecret: secret, name: name) }
    }

    private func relayText() -> String { "relay.example:8443" }
    private func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

    private func deliveredRefused(_ reason: Double) -> RelayEvent { .delivered([.object(["do": .string("refused"), "reason": .number(reason)])]) }

    // MARK: launch

    func testNoStoreAndNoKeysIsUnpaired() async throws {
        let rig = try rig()
        await rig.controller.launch()
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .unpaired(nil))
    }

    func testKeysWithNoStoreAreANamedFaultWhosOnlyActionIsPairAgain() async throws {
        let rig = try rig(keys: true)
        await rig.controller.launch()
        let phase = await rig.controller.phase
        guard case .fault(.keysWithoutStore, _) = phase else { return XCTFail("\(phase)") }
        XCTAssertTrue(rig.keys.has("device.sign"), "nothing is erased at launch")
        let paired = await rig.controller.pairAgain()
        XCTAssertTrue(paired)
        XCTAssertFalse(rig.keys.has("device.sign"))
        XCTAssertFalse(rig.keys.has("device.receive"))
        let after = await rig.controller.phase
        XCTAssertEqual(after, .unpaired(nil))
    }

    func testAMalformedStoreIsANamedFault() async throws {
        let rig = try rig(keys: true, rawStore: "{not json")
        await rig.controller.launch()
        let phase = await rig.controller.phase
        guard case .fault(.malformedStore, _) = phase else { return XCTFail("\(phase)") }
        XCTAssertTrue(rig.harness.links.isEmpty)
    }

    /// Design 4.1, two exits decided: a file that does not read is Pair again, with the warning that this Mac becomes a new device.
    func testAMalformedStoreOffersPairAgainAndErasesKeysLinkAndPairing() async throws {
        let rig = try rig(keys: true, rawStore: "{not json")
        try FileManager.default.createDirectory(at: rig.linkFolder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let linkFile = rig.linkFolder.appendingPathComponent("link.json")
        try Data("{}".utf8).write(to: linkFile)
        await rig.controller.launch()
        let phase = await rig.controller.phase
        guard case .fault(.malformedStore, let warning) = phase else { return XCTFail("\(phase)") }
        XCTAssertEqual(warning, PairingPhase.malformedStoreWarning)
        XCTAssertTrue(rig.keys.has("device.sign"), "nothing is erased at launch")
        let done = await rig.controller.pairAgain()
        XCTAssertTrue(done)
        XCTAssertFalse(rig.keys.has("device.sign"))
        XCTAssertFalse(rig.keys.has("device.receive"))
        XCTAssertFalse(FileManager.default.fileExists(atPath: linkFile.path))
        XCTAssertFalse(FileManager.default.fileExists(atPath: rig.pairingFolder.appendingPathComponent("pairing.json").path))
        let after = await rig.controller.phase
        XCTAssertEqual(after, .unpaired(nil))
    }

    /// Design 4.1: a file written by a newer app is the newer app's: nothing is erased and no action is offered but updating.
    func testANewerVersionStoreErasesNothingAndRefusesPairAgain() async throws {
        let rig = try rig(keys: true, rawStore: #"{"version": 6}"#)
        await rig.controller.launch()
        let phase = await rig.controller.phase
        guard case .fault(.newerStore, let advice) = phase else { return XCTFail("\(phase)") }
        XCTAssertEqual(advice, PairingPhase.newerStoreAdvice)
        let done = await rig.controller.pairAgain()
        XCTAssertFalse(done)
        let retried = await rig.controller.retry()
        XCTAssertFalse(retried)
        XCTAssertTrue(rig.keys.has("device.sign"))
        XCTAssertTrue(rig.keys.has("device.receive"))
        XCTAssertTrue(FileManager.default.fileExists(atPath: rig.pairingFolder.appendingPathComponent("pairing.json").path))
        let after = await rig.controller.phase
        XCTAssertEqual(after, phase)
    }

    /// The table's "stops before step 6": the keys go, then the store, and the person is told the sheet opens nothing.
    func testAStopAtKeysMadeStartsOverAndSaysTheSheetOpensNothing() async throws {
        let rig = try rig(keys: true, state: stored(.keysMade(.enrol)))
        await rig.controller.launch()
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .unpaired(.staleSheet))
        XCTAssertFalse(rig.keys.has("device.sign"))
        XCTAssertNil(try rig.pairing.load())
    }

    func testAStopAtKeysMadeBeforeTheKeysWereMadeIsTheSame() async throws {
        let rig = try rig(state: stored(.keysMade(.enrol)))
        await rig.controller.launch()
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .unpaired(.staleSheet))
        XCTAssertNil(try rig.pairing.load())
    }

    func testAStopWhileEnrollingResumesWithTheProofAlone() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .enrolling(asksSecret: false))
        XCTAssertEqual(rig.harness.enrolments.count, 1)
        XCTAssertNil(rig.harness.enrolments[0], "no secret is held after a restart")
        XCTAssertTrue(rig.harness.link.started)
    }

    func testServedAfterARestartMovesToPairedOnTheFirstRest() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        rig.harness.link.emit(.delivered([.object(["do": .string("incarnation")])]))
        rig.harness.link.emit(.delivered([.object(["do": .string("rest")])]))
        _ = await wait(rig.controller, "never paired") { $0 == .paired }
        let state = try XCTUnwrap(try rig.pairing.load())
        XCTAssertEqual(state.stage, .paired)
        XCTAssertNil(state.genesis, "entry 0 is dropped once placed")
    }

    /// The link's views of one effect list reach the controller as a batch: it reads them in order for its own state and gives the model the batch whole.
    func testABatchWithAnIncarnationMessagesAndARestLeavesTheSameStateAsTheViewsOneByOne() async throws {
        let views: [HostValue] = [
            .object(["do": .string("incarnation"), "changed": .bool(true)]),
            .object(["do": .string("message"), "position": .number(0)]),
            .object(["do": .string("message"), "position": .number(1)]),
            .object(["do": .string("rest")]),
        ]
        let batched = try rig(keys: true, state: stored(.enrolling))
        await batched.controller.launch()
        batched.harness.link.emit(.delivered(views))
        _ = await wait(batched.controller, "never paired") { $0 == .paired }
        let single = try rig(keys: true, state: stored(.enrolling))
        await single.controller.launch()
        for view in views { single.harness.link.emit(.delivered([view])) }
        _ = await wait(single.controller, "never paired") { $0 == .paired }
        let (a, b) = (try XCTUnwrap(try batched.pairing.load()), try XCTUnwrap(try single.pairing.load()))
        XCTAssertEqual([a.stage, b.stage], [.paired, .paired])
        XCTAssertNil(a.genesis, "entry 0 is dropped once the rest in the batch placed it")
        XCTAssertEqual(a.genesis, b.genesis)
        let given = await readings(batched.controller, 2)
        XCTAssertEqual(given, [.reset, .delivered(views)], "the batch goes whole, in its order")
        let oneByOne = await readings(single.controller, 5)
        XCTAssertEqual(oneByOne, [.reset] + views.map { .delivered([$0]) })
        await batched.controller.shutdown()
        await single.controller.shutdown()
    }

    /// The paged history's events reach the model's input as they are, in the connection's order, with the batches of views around them.
    func testThePagedHistorysEventsReachTheReadingsInOrder() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        let page = HostValue.object(["do": .string("page"), "page": .number(1), "channel": .bytes(Data(repeating: 1, count: 32)), "done": .bool(false)])
        let dropped = HostValue.object(["channel": .bytes(Data(repeating: 1, count: 32)), "gone": .array([])])
        let message = HostValue.object(["do": .string("message"), "position": .number(4)])
        rig.harness.link.emit(.delivered([message]))
        rig.harness.link.emit(.page(page))
        rig.harness.link.emit(.loaded)
        rig.harness.link.emit(.dropped(dropped))
        rig.harness.link.emit(.unreached(otherKey: false))
        let given = await readings(rig.controller, 6)
        XCTAssertEqual(given, [.reset, .delivered([message]), .page(page), .loaded, .dropped(dropped), .unreached])
        await rig.controller.shutdown()
    }

    /// A `found` effect reaches the model's input in the connection's order, between the batches of views around it (search design 4.2).
    func testAFoundEffectReachesTheReadingsInTheOrderOfTheDeliveriesAroundIt() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        let first = HostValue.object(["do": .string("message"), "position": .number(1)])
        let found = HostValue.object(["do": .string("found"), "run": .number(4), "position": .number(1), "text": .string("{}")])
        let deletion = HostValue.object(["do": .string("deletion"), "channel": .bytes(Data(repeating: 1, count: 32)), "scope": .string("channel"), "covered": .array([])])
        rig.harness.link.emit(.delivered([first]))
        rig.harness.link.emit(.found(found))
        rig.harness.link.emit(.delivered([deletion]))
        let given = await readings(rig.controller, 4)
        XCTAssertEqual(given, [.reset, .delivered([first]), .found(found), .delivered([deletion])])
        await rig.controller.shutdown()
    }

    func testTheSearchCallsGoToTheRunningConnectionAndNothingRunsBeforeIt() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        let channel = Data(repeating: 1, count: 32)
        let none = await rig.controller.searchCandidates(scope: .channel(channel), filters: SearchFilters())
        let noOpen = await rig.controller.searchOpen(run: 1, positions: [3])
        await rig.controller.searchStop(run: 1)
        XCTAssertEqual(none, .ended, "no connection runs before launch")
        XCTAssertEqual(noOpen, .ended)
        await rig.controller.launch()
        let link = rig.harness.link
        link.searchList = .candidates([])
        let filters = SearchFilters(from: [Data(repeating: 2, count: 32)], since: Date(timeIntervalSince1970: 5))
        let listed = await rig.controller.searchCandidates(scope: .everywhere, filters: filters)
        let opened = await rig.controller.searchOpen(run: 2, positions: [9, 5])
        await rig.controller.searchStop(run: 2)
        XCTAssertEqual(listed, .candidates([]))
        XCTAssertEqual(opened, .asked)
        XCTAssertEqual(link.searchesListed.map(\.scope), [.everywhere])
        XCTAssertEqual(link.searchesListed.map(\.filters), [filters])
        XCTAssertEqual(link.searchesOpened.map(\.positions), [[9, 5]])
        XCTAssertEqual(link.searchesStopped, [2])
        await rig.controller.shutdown()
    }

    func testAPageAFloorAndADropGoToTheRunningConnectionAndNothingRunsBeforeIt() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        let (channel, root) = (Data(repeating: 1, count: 32), MessageReference(device: Data(repeating: 2, count: 32), name: Data(repeating: 3, count: 16)))
        let none = await rig.controller.page(channel: channel, root: nil)
        let noFloor = await rig.controller.floor(channel: channel, root: nil)
        await rig.controller.drop(channel: channel, upTo: 5, keep: [])
        XCTAssertEqual(none, .ended, "no connection runs before launch")
        XCTAssertNil(noFloor)
        await rig.controller.launch()
        let asked = await rig.controller.page(channel: channel, root: root)
        let floor = await rig.controller.floor(channel: channel, root: nil)
        await rig.controller.drop(channel: channel, upTo: 7, keep: [root])
        XCTAssertEqual(asked, .asked(page: 3))
        XCTAssertEqual(floor, 42)
        XCTAssertEqual(rig.harness.link.pagesAsked.map(\.root), [root])
        XCTAssertEqual(rig.harness.link.droppedBy.map(\.upTo), [7])
        XCTAssertEqual(rig.harness.link.droppedBy.first?.keep, [root])
        await rig.controller.shutdown()
    }

    /// A final view inside a batch ends the connection where it stands: the views after it are not read for the state, as the next events would not be.
    func testAPutBackOrAFaultInsideABatchEndsTheConnectionBeforeTheViewsAfterIt() async throws {
        for ending in ["put-back", "fault"] {
            let rig = try rig(keys: true, state: stored(.enrolling))
            await rig.controller.launch()
            rig.harness.link.emit(.delivered([
                .object(["do": .string("message"), "position": .number(0)]),
                .object(["do": .string(ending)]),
                .object(["do": .string("rest")]),
            ]))
            let phase = await wait(rig.controller, "\(ending) not mapped") {
                switch $0 {
                case .putBack, .linkFaulted: return true
                default: return false
                }
            }
            if ending == "put-back" { guard case .putBack = phase else { return XCTFail("\(phase)") } }
            else { guard case .linkFaulted = phase else { return XCTFail("\(phase)") } }
            XCTAssertTrue(rig.harness.link.stopped, ending)
            XCTAssertEqual(try rig.pairing.load()?.stage, .enrolling, "the rest after the \(ending) did not place entry 0")
            await rig.controller.shutdown()
        }
    }

    func testServedAfterARestartMovesToPairedOnTheFirstDevicesEffect() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        let id = Data(repeating: 7, count: 32)
        rig.harness.link.emit(.devices(.object(["person": .bytes(id), "length": .number(1), "last": .bytes(id), "self": .bytes(id), "devices": .array([])])))
        _ = await wait(rig.controller, "never paired") { $0 == .paired }
        XCTAssertEqual(try rig.pairing.load()?.stage, .paired)
    }

    private func selfRead(_ me: Data) -> RelayEvent {
        let item = HostValue.object(["id": .bytes(me), "kind": .string("app"), "active": .bool(true), "short": .string("0707 0707 0707 0707"), "position": .number(0)])
        return .devices(.object(["person": .bytes(person), "length": .number(1), "last": .bytes(person), "self": .bytes(me), "devices": .array([item])]))
    }

    /// The first device keeps its own device id once its pairing completes (recovery follow-up P1).
    func testTheFirstDevicesPairingStoresItsOwnDeviceId() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        let me = Data(repeating: 9, count: 32)
        rig.harness.link.emit(.enrolled)
        rig.harness.link.emit(selfRead(me))
        _ = await wait(rig.controller, "never paired") { $0 == .paired }
        for _ in 0..<200 where try rig.pairing.load()?.device == nil { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(try rig.pairing.load()?.device, me)
    }

    /// G6: a Mac paired before this release stores its id at the first read that lists it.
    func testAMacPairedBeforeStoresItsDeviceIdAtTheFirstRead() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let me = Data(repeating: 9, count: 32)
        rig.harness.link.emit(selfRead(me))
        for _ in 0..<200 where try rig.pairing.load()?.device == nil { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(try rig.pairing.load()?.device, me)
    }

    /// G3: a failed write of the id is bookkeeping: the phase stays paired and the next read tries again.
    func testAFailedWriteOfTheDeviceIdFaultsNothingAndIsTriedAgain() async throws {
        let me = Data(repeating: 9, count: 32)
        var state = stored(.paired)
        state.seen[me] = 1 // the read's other bookkeeping has nothing to write, so only the id's write meets the failure
        let rig = try rig(keys: true, state: state)
        await rig.controller.launch()
        let folder = rig.pairingFolder
        try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder.path)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path) }
        rig.harness.link.emit(selfRead(me))
        try await Task.sleep(for: .milliseconds(300))
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .paired, "a write that failed faults nothing")
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path)
        rig.harness.link.emit(selfRead(me))
        for _ in 0..<200 where try rig.pairing.load()?.device == nil { try await Task.sleep(for: .milliseconds(10)) }
        XCTAssertEqual(try rig.pairing.load()?.device, me)
    }

    func testPairedRunsTheConnectionAndStaysPairedAcrossARestart() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .paired)
        XCTAssertTrue(rig.harness.link.started)
        await rig.controller.shutdown()
        XCTAssertEqual(try rig.pairing.load()?.stage, .paired)
    }

    func testAStoreWhoseKeysAreGoneIsKeysMissingAndNothingIsErased() async throws {
        for stage in [PairingStage.paired, .enrolling] {
            let rig = try rig(state: stored(stage))
            await rig.controller.launch()
            let phase = await rig.controller.phase
            XCTAssertEqual(phase, .keysMissing, "\(stage)")
            XCTAssertNotNil(try rig.pairing.load(), "the store stays until the person acts")
            XCTAssertTrue(rig.harness.links.isEmpty)
            let again = await rig.controller.pairAgain()
            XCTAssertTrue(again)
            XCTAssertNil(try rig.pairing.load())
        }
    }

    // MARK: setup

    func testTheFormIsCheckedBeforeAnythingIsWritten() async throws {
        let rig = try rig()
        await rig.controller.launch()
        let cases: [(String, String, String, PairingInputError)] = [
            ("relay.example", hex(relayKey), secretHex, .address),
            ("relay.example:0", hex(relayKey), secretHex, .address),
            (":8443", hex(relayKey), secretHex, .address),
            (relayText(), String(hex(relayKey).dropLast(2)), secretHex, .relayKey),
            (relayText(), "04" + String(repeating: "00", count: 64), secretHex, .relayKey), // not on the curve
            (relayText(), hex(relayKey), String(secretHex.dropLast()), .enrolmentSecret),
            (relayText(), hex(relayKey), String(repeating: "zz", count: 32), .enrolmentSecret),
        ]
        for (address, key, secret, error) in cases {
            do {
                try await rig.controller.setUp(address: address, relayKey: key, enrolmentSecret: secret, name: nil)
                XCTFail("\(address) was taken")
            } catch let thrown as PairingInputError { XCTAssertEqual(thrown, error, address) }
            XCTAssertNil(try rig.pairing.load(), "nothing was written")
            XCTAssertFalse(rig.keys.has("device.sign"))
        }
    }

    /// Steps 2 to 5: `keys-made` is on disk when the keys are made, and nothing carrying entry 0 is written before the sheet is confirmed.
    func testADeclineErasesTheKeysThenTheStoreAndSendsNothing() async throws {
        let rig = try rig()
        await rig.controller.launch()
        let setUp = begin(rig)
        let found = await sheet(rig.controller); let request = try XCTUnwrap(found)
        XCTAssertEqual(try rig.pairing.load()?.stage, .keysMade(.enrol), "the store says keys-made while the sheet shows")
        XCTAssertNil(try rig.pairing.load()?.genesis)
        XCTAssertTrue(rig.keys.has("device.sign") && rig.keys.has("device.receive"))
        XCTAssertTrue(request.context.contains("relay.example:8443"))
        XCTAssertTrue(request.context.contains(hex(relayKey)))
        XCTAssertEqual(request.withSecret { $0.count }, 32)
        request.answer(false)
        try await setUp.value
        let phase = await wait(rig.controller, "no unpaired") { $0 == .unpaired(nil) }
        XCTAssertEqual(phase, .unpaired(nil))
        XCTAssertFalse(rig.keys.has("device.sign"))
        XCTAssertNil(try rig.pairing.load())
        XCTAssertTrue(rig.harness.links.isEmpty, "nothing was sent")
        XCTAssertNil(request.withSecret { $0.count }, "the secret is out of reach once answered")
    }

    /// The name typed at setup (names design 4.2) is kept in the pairing file from `keys-made` on and given to the link as the person's name.
    func testTheNameTypedAtSetupIsKeptThroughTheStagesAndGivenToTheLink() async throws {
        let rig = try rig()
        await rig.controller.launch()
        let setUp = begin(rig, name: "Ada Lovelace")
        let found = await sheet(rig.controller); let request = try XCTUnwrap(found)
        XCTAssertEqual(try rig.pairing.load()?.name, "Ada Lovelace", "at keys-made, while the sheet shows")
        request.answer(true)
        try await setUp.value
        XCTAssertEqual(try rig.pairing.load()?.name, "Ada Lovelace", "at enrolling")
        XCTAssertEqual(rig.harness.typedNames.last, "Ada Lovelace")
    }

    /// The person's name is checked as kind 15 is read: 64 characters, not the pairing string's 64 bytes.
    func testAThirtyCharacterNameInAnotherScriptIsTakenAtSetup() async throws {
        let rig = try rig()
        await rig.controller.launch()
        let setUp = begin(rig, name: String(repeating: "\u{4E2D}", count: 30))
        let found = await sheet(rig.controller); let request = try XCTUnwrap(found)
        XCTAssertEqual(try rig.pairing.load()?.name, String(repeating: "\u{4E2D}", count: 30))
        request.answer(false)
        _ = try? await setUp.value
    }

    func testANameThatDoesNotFitIsRefusedBeforeAnythingIsWritten() async throws {
        let rig = try rig()
        await rig.controller.launch()
        for bad in ["", " Ada", "Ada\u{200B}", "Ada@home"] {
            do {
                try await rig.controller.setUp(address: relayText(), relayKey: hex(relayKey), enrolmentSecret: secretHex, name: bad)
                XCTFail("\(bad) was taken")
            } catch let thrown as PairingInputError { XCTAssertEqual(thrown, .name, bad) }
            XCTAssertNil(try rig.pairing.load(), "nothing was written")
        }
    }

    func testAConfirmationWritesEnrollingWithEntryZeroThenConnectsWithTheSecret() async throws {
        let rig = try rig()
        await rig.controller.launch()
        let setUp = begin(rig)
        let found = await sheet(rig.controller); let request = try XCTUnwrap(found)
        request.answer(true)
        try await setUp.value
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .enrolling(asksSecret: false))
        let state = try XCTUnwrap(try rig.pairing.load())
        XCTAssertEqual(state.stage, .enrolling)
        let entry = try XCTUnwrap(state.genesis)
        XCTAssertEqual(state.person, entry.id)
        XCTAssertTrue(request.context.contains(hex(entry.id)), "the sheet names the person id")
        let enrolment = try XCTUnwrap(try XCTUnwrap(rig.harness.enrolments.first))
        XCTAssertEqual(enrolment.secret, Data(repeating: 0xab, count: 32))
        XCTAssertEqual(enrolment.signed, entry.signed)
        let text = try String(contentsOf: pairingFile(rig), encoding: .utf8)
        XCTAssertFalse(text.contains(secretHex), "the enrolment secret is never stored")
        rig.harness.link.emit(.enrolled)
        _ = await wait(rig.controller, "never paired") { $0 == .paired }
        XCTAssertEqual(try rig.pairing.load()?.stage, .paired)
        XCTAssertNil(try rig.pairing.load()?.genesis)
    }

    /// A sheet that goes away with no answer (the app quitting) is a decline: the host thread is released. Nothing is erased while the
    /// process exits (design 3.5): the store stays at `keys-made`, and the next launch cleans up and says the sheet opens nothing.
    func testAStopWhileTheSheetShowsIsADeclineThatLeavesTheCleaningToTheNextLaunch() async throws {
        let rig = try rig()
        await rig.controller.launch()
        let setUp = begin(rig)
        _ = await sheet(rig.controller)
        await rig.controller.shutdown()
        try await setUp.value
        XCTAssertEqual(try rig.pairing.load()?.stage, .keysMade(.enrol))
        XCTAssertTrue(rig.keys.has("device.sign"))
        XCTAssertTrue(rig.keys.has("device.receive"))
        XCTAssertTrue(rig.harness.links.isEmpty)
        let (again, _) = try relaunched(rig)
        await again.launch()
        let phase = await again.phase
        XCTAssertEqual(phase, .unpaired(.staleSheet))
        XCTAssertFalse(rig.keys.has("device.sign"))
        XCTAssertNil(try rig.pairing.load())
        await again.shutdown()
    }

    func testACancelWhileTheSheetShowsDeclinesIt() async throws {
        let rig = try rig()
        await rig.controller.launch()
        let setUp = begin(rig)
        _ = await sheet(rig.controller)
        let outcome = await rig.controller.cancel()
        XCTAssertEqual(outcome, .abandoning)
        try await setUp.value
        let phase = await wait(rig.controller, "no unpaired") { $0 == .unpaired(nil) }
        XCTAssertEqual(phase, .unpaired(nil))
        XCTAssertNil(try rig.pairing.load())
    }

    func testACancelBeforeTheSheetNeverShowsIt() async throws {
        let latch = Latch()
        let rig = try rig(latch: latch)
        await rig.controller.launch()
        let phases = rig.controller.phases
        let seen = Seen()
        let watcher = Task { for await phase in phases { seen.add(phase) } }
        let setUp = begin(rig)
        _ = await wait(rig.controller, "never setting up") { $0 == .settingUp }
        let outcome = await rig.controller.cancel() // the host is not made yet: the cancel lands before the sheet can
        XCTAssertEqual(outcome, .abandoning)
        await latch.open()
        _ = await wait(rig.controller, "no unpaired") { $0 == .unpaired(nil) }
        try await setUp.value
        watcher.cancel()
        XCTAssertFalse(seen.all.contains { if case .showingSheet = $0 { return true } else { return false } }, "no sheet was shown: \(seen.all)")
        XCTAssertNil(try rig.pairing.load())
        XCTAssertFalse(rig.keys.has("device.sign"))
    }

    // MARK: refusal of the enrolment secret

    private func enrolling(_ rig: Rig) async throws {
        let setUp = begin(rig)
        let found = await sheet(rig.controller); let request = try XCTUnwrap(found)
        request.answer(true)
        try await setUp.value
    }

    func testARefusalTwoOnAConnectionThatCarriedEnrolAsksOnce() async throws {
        let rig = try rig()
        await rig.controller.launch()
        try await enrolling(rig)
        let seen = Seen()
        let phases = rig.controller.phases
        let watcher = Task { for await phase in phases { seen.add(phase) } }
        rig.harness.link.emit(.enrolRefused)
        rig.harness.link.emit(deliveredRefused(2)) // the link gives both for one refusal
        _ = await wait(rig.controller, "no ask") { $0 == .enrolling(asksSecret: true) }
        try await Task.sleep(for: .milliseconds(200))
        watcher.cancel()
        XCTAssertEqual(seen.all.filter { $0 == .enrolling(asksSecret: true) }.count, 1, "asked once: \(seen.all)")
        XCTAssertEqual(try rig.pairing.load()?.stage, .enrolling, "entry 0 and the keys stay")
        XCTAssertTrue(rig.keys.has("device.sign"))
        let taken = try await rig.controller.retypeSecret(String(repeating: "cd", count: 32))
        XCTAssertTrue(taken)
        XCTAssertEqual(rig.harness.link.retyped.first?.secret, Data(repeating: 0xcd, count: 32))
        XCTAssertEqual(rig.harness.link.retyped.first?.signed, try rig.pairing.load()?.genesis?.signed)
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .enrolling(asksSecret: false))
        let waits = await rig.controller.cancel()
        XCTAssertEqual(waits, .waitForAnswer, "the refusal said nothing of the new secret, so the cancel waits for its answer")
        // A second refusal of the new secret, on the dial that carried it, asks again.
        rig.harness.link.emit(.dialing)
        rig.harness.link.emit(.enrolRefused)
        rig.harness.link.emit(deliveredRefused(2))
        _ = await wait(rig.controller, "no second ask") { $0 == .enrolling(asksSecret: true) }
    }

    func testARefusalTwoAfterARestartWithNoSecretAsksForIt() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        rig.harness.link.emit(deliveredRefused(2))
        _ = await wait(rig.controller, "no ask") { $0 == .enrolling(asksSecret: true) }
    }

    func testARetypedSecretMustBeWellFormed() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        do {
            _ = try await rig.controller.retypeSecret("12")
            XCTFail("taken")
        } catch { XCTAssertEqual(error as? PairingInputError, .enrolmentSecret) }
        XCTAssertTrue(rig.harness.link.retyped.isEmpty)
    }

    // MARK: cancel

    func testACancelAtOnceAfterARefusalTwoErasesTheKeysThenTheStore() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        rig.harness.link.emit(deliveredRefused(2))
        _ = await wait(rig.controller, "no ask") { $0 == .enrolling(asksSecret: true) }
        let outcome = await rig.controller.cancel()
        XCTAssertEqual(outcome, .erased)
        XCTAssertFalse(rig.keys.has("device.sign"))
        XCTAssertNil(try rig.pairing.load())
        XCTAssertTrue(rig.harness.link.stopped)
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .unpaired(nil))
    }

    func testACancelWaitsForTheAnswerOfARelayThatCanBeReached() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        rig.harness.link.emit(.dialing)
        rig.harness.link.emit(.reached)
        try await Task.sleep(for: .milliseconds(200))
        let outcome = await rig.controller.cancel()
        XCTAssertEqual(outcome, .waitForAnswer)
        XCTAssertNotNil(try rig.pairing.load())
        XCTAssertTrue(rig.keys.has("device.sign"))
    }

    /// A dial in flight, and a dial that reached the relay after one that did not, say nothing of an unreachable relay.
    func testADialInFlightAndAConnectionThatReachedTheRelayAreReachable() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        for events in [[RelayEvent.dialing], [.dialing, .unreached(otherKey: false), .dialing, .reached]] {
            events.forEach(rig.harness.link.emit)
            try await Task.sleep(for: .milliseconds(150))
            let outcome = await rig.controller.cancel()
            XCTAssertEqual(outcome, .waitForAnswer, "\(events)")
        }
    }

    func testACancelWhileTheRelayAnswersNothingNeedsASecondConfirmation() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        rig.harness.link.emit(.dialing)
        rig.harness.link.emit(.unreached(otherKey: false))
        rig.harness.link.emit(.dialing) // the second dial is in flight: the first one ended without reaching the relay
        try await Task.sleep(for: .milliseconds(200))
        let first = await rig.controller.cancel()
        XCTAssertEqual(first, .confirmUnreachable)
        XCTAssertTrue(PairingController.unreachableWarning.contains("pardner relay init"))
        XCTAssertNotNil(try rig.pairing.load(), "nothing is erased before the confirmation")
        let second = await rig.controller.cancel(confirmedUnreachable: true)
        XCTAssertEqual(second, .erased)
        XCTAssertFalse(rig.keys.has("device.sign"))
        XCTAssertNil(try rig.pairing.load())
    }

    func testAnAnswerMakesTheRelayReachableAgain() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        rig.harness.link.emit(.dialing)
        rig.harness.link.emit(.unreached(otherKey: false))
        rig.harness.link.emit(.delivered([.object(["do": .string("incarnation")])]))
        rig.harness.link.emit(.dialing)
        try await Task.sleep(for: .milliseconds(200))
        let outcome = await rig.controller.cancel()
        XCTAssertEqual(outcome, .waitForAnswer)
    }

    func testPairedCannotBeCancelled() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let outcome = await rig.controller.cancel()
        XCTAssertEqual(outcome, .notCancellable)
    }

    // MARK: this device removed

    func testARefusalOneRemovesThisDeviceAndErasesNothingUntilPairAgain() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.emit(deliveredRefused(1))
        _ = await wait(rig.controller, "not removed") { $0 == .removed }
        XCTAssertNotNil(try rig.pairing.load())
        XCTAssertTrue(rig.keys.has("device.sign"))
        let notYet = await rig.controller.cancel()
        XCTAssertEqual(notYet, .notCancellable)
        // The next launch asks again.
        let (again, harness) = try relaunched(rig)
        await again.launch()
        harness.link.emit(deliveredRefused(1))
        _ = await wait(again, "not removed again") { $0 == .removed }
        XCTAssertNotNil(try rig.pairing.load(), "asked again, still nothing erased")
        await again.shutdown()
        let paired = await rig.controller.pairAgain()
        XCTAssertTrue(paired)
        XCTAssertFalse(rig.keys.has("device.sign"))
        XCTAssertNil(try rig.pairing.load())
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .unpaired(nil))
    }

    func testASubmitAnsweredRemovedIsThisDeviceRemoved() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.submitOutcome = .code(5)
        let outcome = try await rig.controller.submit(kind: 1, signed: Data(), sig: Data())
        XCTAssertEqual(outcome, .code(5))
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .removed)
    }

    // MARK: a new channel and the app's outbox (new channel design 3, 5)

    private func channelID(_ n: UInt8) -> Data { Data(repeating: n, count: 32) }

    private func outboxEffect(_ channel: Data, _ items: [HostValue]) -> RelayEvent {
        .outbox(.object(["do": .string("outbox"), "channel": .bytes(channel), "items": .array(items)]))
    }

    /// The link's `creating` effect; `name` is the stored creation's name, which the link tells at its start only.
    private func creatingEffect(_ channel: Data?, name: String? = nil) -> RelayEvent {
        guard let channel else { return .creating(.object(["do": .string("creating"), "channel": .null])) }
        var effect: [String: HostValue] = ["do": .string("creating"), "channel": .bytes(channel)]
        if let name { effect["name"] = .string(name) }
        return .creating(.object(effect))
    }

    private func outboxItem(_ n: UInt8, _ state: String, to: Data? = nil) -> HostValue {
        var item: [String: HostValue] = ["name": .bytes(Data(repeating: n, count: 16)), "kind": .number(2), "content": .string("{\"text\":\"hi \(n)\"}"), "state": .string(state)]
        if let to { item["to"] = .bytes(to) }
        return .object(item)
    }

    private func channelState(_ controller: PairingController, _ message: String, _ matches: (ChannelsState) -> Bool) async -> ChannelsState {
        let deadline = ContinuousClock.now.advanced(by: .seconds(20))
        while ContinuousClock.now < deadline {
            let state = await controller.channels
            if matches(state) { return state }
            try? await Task.sleep(for: .milliseconds(10))
        }
        XCTFail(message)
        return await controller.channels
    }

    func testCreateChannelAndSendGoThroughTheLink() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let bot = Data(repeating: 0xB0, count: 32)
        let created = try await rig.controller.createChannel(name: "docs")
        XCTAssertEqual(created, .created(channel: channelID(0xC1)))
        XCTAssertEqual(rig.harness.link.creations, ["docs"], "the name alone reaches the link")
        let draft = OutboxDraft(kind: 2, to: bot, content: "{\"text\":\"hi\"}")
        let sent = try await rig.controller.send(channel: channelID(0xC1), draft: draft)
        XCTAssertEqual(sent, .queued(name: Data(repeating: 0xA1, count: 16)))
        XCTAssertEqual(rig.harness.link.sends.first?.channel, channelID(0xC1))
        XCTAssertEqual(rig.harness.link.sends.first?.draft, draft)
    }

    func testAnOutboxItemsFilesAreItsRowsFilesByNameAndType() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let files = HostValue.array([.object(["name": .string("image-1.png"), "type": .string("image/png")]), .object(["name": .string("r.pdf"), "type": .string("application/pdf")])])
        guard case .object(var item) = outboxItem(1, "waiting") else { return XCTFail("an object") }
        item["files"] = files
        rig.harness.link.emit(outboxEffect(channelID(0xC1), [.object(item), outboxItem(2, "waiting")]))
        let state = await channelState(rig.controller, "the outbox is listed") { $0.outboxes[self.channelID(0xC1)]?.count == 2 }
        XCTAssertEqual(state.outboxes[channelID(0xC1)]?.map(\.files), [[OutboxFile(name: "image-1.png", type: "image/png"), OutboxFile(name: "r.pdf", type: "application/pdf")], []])
    }

    func testAnOutboxItemsShareSentIsDecodedAndAnItemWithNoFileHasNone() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        guard case .object(var item) = outboxItem(1, "waiting") else { return XCTFail("an object") }
        item["sent"] = .number(300)
        item["size"] = .number(1200)
        rig.harness.link.emit(outboxEffect(channelID(0xC1), [.object(item), outboxItem(2, "waiting")]))
        let state = await channelState(rig.controller, "the outbox is listed") { $0.outboxes[self.channelID(0xC1)]?.count == 2 }
        XCTAssertEqual(state.outboxes[channelID(0xC1)]?.map(\.sent), [300, nil])
        XCTAssertEqual(state.outboxes[channelID(0xC1)]?.map(\.size), [1200, nil])
    }

    func testARefusedCreationLeavesNoPendingChannel() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.createOutcome = .refused("busy")
        let created = try await rig.controller.createChannel(name: "docs")
        XCTAssertEqual(created, .refused("busy"))
        let creating = await rig.controller.channels.creating
        XCTAssertNil(creating)
    }

    // The app's own creation (the Panels channel, files and GitHub panels design, section 4): the sidebar's creating row and refusal leave it out.

    func testAQuietCreationShowsNeitherACreatingRowNorARefusal() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let link = rig.harness.link
        link.onCreate = { link.emit(self.creatingEffect(self.channelID(0xC1))) } // before the call answers
        let created = try await rig.controller.createChannel(name: "panels", quiet: true)
        XCTAssertEqual(created, .created(channel: channelID(0xC1)))
        link.emit(creatingEffect(nil))
        link.emit(.channelRefused(.object(["do": .string("channel-refused"), "channel": .bytes(channelID(0xC1)), "code": .number(1)])))
        link.emit(outboxEffect(channelID(0xC3), [outboxItem(1, "waiting")])) // the events are handled in order: once this shows, the earlier ones were
        let state = await channelState(rig.controller, "no outbox") { $0.outboxes[self.channelID(0xC3)] != nil }
        XCTAssertNil(state.creating, "no creating row")
        XCTAssertNil(state.refusal, "the quiet channel's refusal is not shown")
        link.emit(.channelRefused(.object(["do": .string("channel-refused"), "channel": .bytes(channelID(0xC2)), "code": .number(1)])))
        let ordinary = await channelState(rig.controller, "no refusal") { $0.refusal != nil }
        XCTAssertEqual(ordinary.refusal?.channel, channelID(0xC2), "an ordinary channel's refusal is shown")
    }

    func testAnOrdinaryCreationsRowAndRefusalShowDuringAQuietCreation() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let link = rig.harness.link
        let gate = Latch()
        link.createGate = gate
        // The ordinary channel's effects arrive while the quiet call is open, before its answer names the quiet channel.
        link.onCreate = {
            link.emit(self.creatingEffect(self.channelID(0xC1)))
            link.emit(self.creatingEffect(self.channelID(0xC2)))
            link.emit(.channelRefused(.object(["do": .string("channel-refused"), "channel": .bytes(self.channelID(0xC2)), "code": .number(1)])))
            link.emit(self.outboxEffect(self.channelID(0xC3), [self.outboxItem(1, "waiting")]))
        }
        let call = Task { try await rig.controller.createChannel(name: "panels", quiet: true) }
        _ = await channelState(rig.controller, "the effects were handled") { $0.outboxes[self.channelID(0xC3)] != nil }
        await gate.open()
        let created = try await call.value
        XCTAssertEqual(created, .created(channel: channelID(0xC1)))
        link.emit(outboxEffect(channelID(0xC4), [outboxItem(2, "waiting")]))
        let state = await channelState(rig.controller, "the later effect was handled") { $0.outboxes[self.channelID(0xC4)] != nil }
        XCTAssertEqual(state.creating?.channel, channelID(0xC2), "the ordinary creation's row shows")
        XCTAssertEqual(state.refusal?.channel, channelID(0xC2), "the ordinary creation's refusal shows")
    }

    func testAQuietCreationWhoseEffectIsHandledAfterTheCallStaysQuiet() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let link = rig.harness.link
        let created = try await rig.controller.createChannel(name: "panels", quiet: true)
        XCTAssertEqual(created, .created(channel: channelID(0xC1)))
        link.emit(creatingEffect(channelID(0xC1)))
        link.emit(creatingEffect(channelID(0xC2)))
        let state = await channelState(rig.controller, "no creation") { $0.creating != nil }
        XCTAssertEqual(state.creating?.channel, channelID(0xC2))
    }

    func testARefusedQuietCreationLeavesTheNextOrdinaryOneShown() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let link = rig.harness.link
        link.createOutcome = .refused("busy")
        let created = try await rig.controller.createChannel(name: "panels", quiet: true)
        XCTAssertEqual(created, .refused("busy"))
        link.emit(creatingEffect(channelID(0xC2)))
        let state = await channelState(rig.controller, "no creation") { $0.creating != nil }
        XCTAssertEqual(state.creating?.channel, channelID(0xC2), "nothing stays quiet after a creation that made no channel")
    }

    func testAQuietCreationAnsweredNotSavedStaysQuiet() async throws {
        // The effects of a creation whose write failed come all the same (its creating row, the refusal of the channel): they stay quiet too.
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let link = rig.harness.link
        link.createOutcome = .notSaved(channel: channelID(0xC1))
        link.onCreate = { link.emit(self.creatingEffect(self.channelID(0xC1))) }
        let created = try await rig.controller.createChannel(name: "panels", quiet: true)
        XCTAssertEqual(created, .notSaved(channel: channelID(0xC1)))
        link.emit(.channelRefused(.object(["do": .string("channel-refused"), "channel": .bytes(channelID(0xC1)), "code": .number(1)])))
        link.emit(outboxEffect(channelID(0xC3), [outboxItem(1, "waiting")]))
        let state = await channelState(rig.controller, "no outbox") { $0.outboxes[self.channelID(0xC3)] != nil }
        XCTAssertNil(state.creating, "no creating row")
        XCTAssertNil(state.refusal, "no refusal")
    }

    func testAPendingCreationNamedPanelsAfterARelaunchStaysQuiet() async throws {
        // The stored creation of an earlier run: the link tells it at its start with its name, and the memory of what was made quietly is gone.
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let link = rig.harness.link
        link.emit(creatingEffect(channelID(0xC1), name: "panels"))
        link.emit(.channelRefused(.object(["do": .string("channel-refused"), "channel": .bytes(channelID(0xC1)), "code": .number(1)])))
        link.emit(outboxEffect(channelID(0xC3), [outboxItem(1, "waiting")]))
        let quiet = await channelState(rig.controller, "no outbox") { $0.outboxes[self.channelID(0xC3)] != nil }
        XCTAssertNil(quiet.creating, "no creating row for the Panels channel")
        XCTAssertNil(quiet.refusal, "no refusal for it")
        // Another name, or none, is an ordinary creation: its row and refusal show.
        link.emit(creatingEffect(channelID(0xC2), name: "docs"))
        link.emit(outboxEffect(channelID(0xC4), [outboxItem(2, "waiting")]))
        let docs = await channelState(rig.controller, "no outbox") { $0.outboxes[self.channelID(0xC4)] != nil }
        XCTAssertEqual(docs.creating?.channel, channelID(0xC2))
        link.emit(creatingEffect(channelID(0xC5)))
        link.emit(outboxEffect(channelID(0xC6), [outboxItem(3, "waiting")]))
        let unnamed = await channelState(rig.controller, "no outbox") { $0.outboxes[self.channelID(0xC6)] != nil }
        XCTAssertEqual(unnamed.creating?.channel, channelID(0xC5), "a creation made now carries no name: it shows")
    }

    func testOwnAloneNamedIsTheLinksAnswerAndEmptyWithNoConnection() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.ownAlone = ["panels": [channelID(0xC1)]]
        let found = await rig.controller.ownAloneNamed(name: "panels")
        let none = await rig.controller.ownAloneNamed(name: "docs")
        XCTAssertEqual(found, [channelID(0xC1)])
        XCTAssertEqual(none, [])
        let unpaired = try self.rig()
        await unpaired.controller.launch()
        let nothing = await unpaired.controller.ownAloneNamed(name: "panels")
        XCTAssertEqual(nothing, [], "with no connection nothing is known")
    }

    func testAloneInIsTheLinksAnswerAndFalseWithNoConnection() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.alone = [channelID(0xC1)]
        let alone = await rig.controller.aloneIn(channel: channelID(0xC1))
        let other = await rig.controller.aloneIn(channel: channelID(0xC2))
        XCTAssertTrue(alone)
        XCTAssertFalse(other)
        let unpaired = try self.rig()
        await unpaired.controller.launch()
        let none = await unpaired.controller.aloneIn(channel: channelID(0xC1))
        XCTAssertFalse(none, "with no connection nothing is known")
    }

    func testCreateChannelAndSendWithNoConnectionAreEnded() async throws {
        let rig = try rig()
        await rig.controller.launch()
        let created = try await rig.controller.createChannel(name: "docs")
        let sent = try await rig.controller.send(channel: channelID(1), draft: OutboxDraft(kind: 2, content: "x"))
        XCTAssertEqual(created, .ended)
        XCTAssertEqual(sent, .ended)
    }

    func testTheOutboxEffectIsEachChannelsItemsWithTheirState() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let bot = Data(repeating: 0xB0, count: 32)
        rig.harness.link.emit(outboxEffect(channelID(1), [outboxItem(1, "waiting", to: bot), outboxItem(2, "sent")]))
        rig.harness.link.emit(outboxEffect(channelID(2), [outboxItem(3, "refused")]))
        let state = await channelState(rig.controller, "no outbox") { $0.outboxes.count == 2 }
        XCTAssertEqual(state.outboxes[channelID(1)]?.map(\.state), [.waiting, .sent])
        XCTAssertEqual(state.outboxes[channelID(1)]?.first?.to, bot)
        XCTAssertEqual(state.outboxes[channelID(1)]?.first?.name, Data(repeating: 1, count: 16))
        XCTAssertEqual(state.outboxes[channelID(1)]?.map(\.content), ["{\"text\":\"hi 1\"}", "{\"text\":\"hi 2\"}"], "the body the owner wrote, to draw it until it is read back")
        XCTAssertEqual(state.outboxes[channelID(2)]?.map(\.state), [.refused])
        rig.harness.link.emit(outboxEffect(channelID(1), []))
        let after = await channelState(rig.controller, "the empty list stays") { $0.outboxes.count == 1 }
        XCTAssertNil(after.outboxes[channelID(1)], "a channel with nothing left in its outbox is not listed")
    }

    func testARefusedItemIsKeptUntilTheScreenAcknowledgesIt() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.emit(outboxEffect(channelID(1), [outboxItem(1, "refused")]))
        rig.harness.link.emit(outboxEffect(channelID(1), [outboxItem(2, "waiting")])) // the next effect replaces the channel's items
        let state = await channelState(rig.controller, "both effects") { $0.outboxes[self.channelID(1)]?.map(\.state) == [.waiting] }
        XCTAssertEqual(state.undelivered[channelID(1)]?.map(\.name), [Data(repeating: 1, count: 16)], "told once, kept for the screen")
        XCTAssertEqual(state.undelivered[channelID(1)]?.first?.content, "{\"text\":\"hi 1\"}")
        rig.harness.link.emit(outboxEffect(channelID(1), [outboxItem(1, "refused")]))
        rig.harness.link.emit(outboxEffect(channelID(1), []))
        let again = await channelState(rig.controller, "emptied") { $0.outboxes[self.channelID(1)] == nil }
        XCTAssertEqual(again.undelivered[channelID(1)]?.count, 1, "the same name is not kept twice")
        await rig.controller.acknowledgeUndelivered(channel: channelID(1), names: [Data(repeating: 1, count: 16)])
        let after = await rig.controller.channels
        XCTAssertNil(after.undelivered[channelID(1)], "the screen took it")
    }

    func testAStopKeepsTheRefusalsTheScreenHasNotTaken() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.emit(outboxEffect(channelID(1), [outboxItem(1, "refused")]))
        _ = await channelState(rig.controller, "refusal kept") { $0.undelivered[self.channelID(1)] != nil }
        await rig.controller.stopConnection()
        let after = await rig.controller.channels
        XCTAssertEqual(after.undelivered[channelID(1)]?.count, 1, "a stop does not lose what the screen has not taken")
        XCTAssertTrue(after.outboxes.isEmpty, "the rest of what the connection told goes")
    }

    func testTheCreatingEffectIsTheChannelBeingCreatedAndNullEndsIt() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.emit(creatingEffect(channelID(0xC1)))
        let state = await channelState(rig.controller, "no creation") { $0.creating != nil }
        XCTAssertEqual(state.creating, PendingChannel(channel: channelID(0xC1)))
        rig.harness.link.emit(creatingEffect(nil))
        _ = await channelState(rig.controller, "the creation stays") { $0.creating == nil }
    }

    func testAChannelTheRelayRefusedKeepsItsCodeUntilTheNextCreation() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.emit(creatingEffect(channelID(0xC1)))
        rig.harness.link.emit(creatingEffect(nil))
        rig.harness.link.emit(.channelRefused(.object(["do": .string("channel-refused"), "channel": .bytes(channelID(0xC1)), "code": .number(1)])))
        let state = await channelState(rig.controller, "no refusal") { $0.refusal != nil }
        XCTAssertEqual(state.refusal, CreationRefusal(channel: channelID(0xC1), code: 1))
        XCTAssertNil(state.creating)
        rig.harness.link.emit(creatingEffect(channelID(0xC2)))
        let next = await channelState(rig.controller, "no new creation") { $0.creating != nil }
        XCTAssertNil(next.refusal, "the refusal stands until the next creation")
        XCTAssertEqual(next.creating?.channel, channelID(0xC2))
    }

    func testAChannelFaultMarksTheChannel() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.emit(.channelFault(.object(["do": .string("channel-fault"), "channel": .bytes(channelID(4))])))
        let state = await channelState(rig.controller, "no fault") { !$0.faulted.isEmpty }
        XCTAssertEqual(state.faulted, [channelID(4)])
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .paired, "a channel's fault stops that channel alone")
    }

    func testAFaultDroppedAtRestUnmarksTheChannel() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.emit(.channelFault(.object(["do": .string("channel-fault"), "channel": .bytes(channelID(4))])))
        rig.harness.link.emit(.channelFault(.object(["do": .string("channel-fault"), "channel": .bytes(channelID(5))])))
        _ = await channelState(rig.controller, "no fault") { $0.faulted.count == 2 }
        rig.harness.link.emit(.channelFaultDropped(.object(["do": .string("channel-fault-dropped"), "channel": .bytes(channelID(4))])))
        let state = await channelState(rig.controller, "fault not dropped") { $0.faulted.count == 1 }
        XCTAssertEqual(state.faulted, [channelID(5)], "the space's fault is withdrawn, a conversation channel's stays")
    }

    func testTheChannelStatesAreStreamedAndOnlyTheNewestIsKept() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        for n: UInt8 in 1...3 { rig.harness.link.emit(outboxEffect(channelID(n), [outboxItem(n, "waiting")])) }
        _ = await channelState(rig.controller, "no outbox") { $0.outboxes.count == 3 }
        var newest: ChannelsState?
        for await state in rig.controller.channelStates { newest = state; break }
        XCTAssertEqual(newest?.outboxes.count, 3, "a stream read late gives the state now, not the road to it")
    }

    func testAFailedStoreWriteEndsTheConnectionWithTheRetryableFaultAndItsOwnText() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.emit(outboxEffect(channelID(1), [outboxItem(1, "waiting")]))
        _ = await channelState(rig.controller, "no outbox") { !$0.outboxes.isEmpty }
        rig.harness.link.emit(.storeFailed)
        let phase = await wait(rig.controller, "the store failure is not a fault") { if case .fault = $0 { return true } else { return false } }
        XCTAssertEqual(phase, .fault(.failed, PairingPhase.storeFailedAdvice))
        XCTAssertEqual(PairingPhase.storeFailedAdvice, "Pardner could not save what it is sending (the disk may be full). Nothing was lost on the relay.")
        XCTAssertTrue(rig.harness.link.stopped)
        let ended = await rig.controller.channels
        XCTAssertEqual(ended, ChannelsState(), "what the ended connection told is not drawn while it is a fault")
        // Retry builds a new connection, which loads the outbox again, and what the old one drew is gone.
        let retried = await rig.controller.retry()
        XCTAssertTrue(retried)
        XCTAssertEqual(rig.harness.links.count, 2)
        let channels = await rig.controller.channels
        XCTAssertEqual(channels, ChannelsState())
    }

    func testARemovedDeviceDrawsNoChannelsOfTheEndedConnection() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.emit(creatingEffect(channelID(0xC1)))
        rig.harness.link.emit(outboxEffect(channelID(0xC1), [outboxItem(1, "waiting")]))
        _ = await channelState(rig.controller, "no outbox") { $0.creating != nil && !$0.outboxes.isEmpty }
        rig.harness.link.emit(deliveredRefused(1))
        _ = await wait(rig.controller, "not removed") { $0 == .removed }
        let channels = await rig.controller.channels
        XCTAssertEqual(channels, ChannelsState())
    }

    func testRetryShowsTheStoredCreationAgainWhenTheNewLinkTellsIt() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.emit(creatingEffect(channelID(0xC1)))
        _ = await channelState(rig.controller, "no creation") { $0.creating != nil }
        rig.harness.link.emit(.storeFailed)
        _ = await wait(rig.controller, "no fault") { if case .fault = $0 { return true } else { return false } }
        let retried = await rig.controller.retry()
        XCTAssertTrue(retried)
        let cleared = await rig.controller.channels
        XCTAssertNil(cleared.creating, "the old connection's creation is gone until the new link tells its own")
        rig.harness.link.emit(creatingEffect(channelID(0xC1)))
        let state = await channelState(rig.controller, "the stored creation is not shown again") { $0.creating != nil }
        XCTAssertEqual(state.creating?.channel, channelID(0xC1))
    }

    func testPairAgainIsRefusedWhileNothingIsRemovedOrBroken() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let done = await rig.controller.pairAgain()
        XCTAssertFalse(done)
        XCTAssertTrue(rig.keys.has("device.sign"))
    }

    // MARK: a refusal speaks only for its own connection

    func testAStaleRefusalTwoAfterARetypeDoesNotRearmTheImmediateCancel() async throws {
        let rig = try rig()
        await rig.controller.launch()
        try await enrolling(rig)
        rig.harness.link.emit(.enrolRefused)
        rig.harness.link.emit(deliveredRefused(2))
        _ = await wait(rig.controller, "no ask") { $0 == .enrolling(asksSecret: true) }
        let taken = try await rig.controller.retypeSecret(String(repeating: "cd", count: 32))
        XCTAssertTrue(taken)
        // A proof-only connection already in flight is refused 2: it never carried the new secret.
        rig.harness.link.emit(deliveredRefused(2))
        try await Task.sleep(for: .milliseconds(200))
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .enrolling(asksSecret: false), "not asked again for a secret that was never tried")
        let stale = await rig.controller.cancel()
        XCTAssertEqual(stale, .waitForAnswer)
        // The next dial carries the new secret and places entry 0: the answer is lost, and the cancel still waits.
        rig.harness.link.emit(.dialing)
        rig.harness.link.emit(.reached)
        try await Task.sleep(for: .milliseconds(100))
        let after = await rig.controller.cancel()
        XCTAssertEqual(after, .waitForAnswer)
        XCTAssertNotNil(try rig.pairing.load())
        XCTAssertTrue(rig.keys.has("device.sign"))
    }

    func testARefusalTwoOnTheDialAfterARetypeIsHonouredAndLaterDialsDoNotClearIt() async throws {
        let rig = try rig()
        await rig.controller.launch()
        try await enrolling(rig)
        rig.harness.link.emit(deliveredRefused(2))
        _ = await wait(rig.controller, "no ask") { $0 == .enrolling(asksSecret: true) }
        _ = try await rig.controller.retypeSecret(String(repeating: "cd", count: 32))
        rig.harness.link.emit(.dialing)
        rig.harness.link.emit(deliveredRefused(2)) // this connection carried the new secret
        _ = await wait(rig.controller, "no second ask") { $0 == .enrolling(asksSecret: true) }
        // A later dial carries no `enrol` (the link dropped it after the refusal): the warning that the relay may hold entry 0 would be false.
        rig.harness.link.emit(.dialing)
        rig.harness.link.emit(.reached)
        try await Task.sleep(for: .milliseconds(150))
        let outcome = await rig.controller.cancel()
        XCTAssertEqual(outcome, .erased, "until the person types the secret again, the refusal stands")
    }

    // MARK: the connection light (connection lights design 2.1)

    private let rest = RelayEvent.delivered([.object(["do": .string("rest")])])
    private var lightMarks = 0

    /// Events reach the controller one at a time, in order: once the marker's effect shows, every event emitted before it was handled.
    private func lightAfter(_ rig: Rig, _ events: RelayEvent...) async -> LinkLight {
        for event in events { await settled(rig, event) }
        return await rig.controller.light
    }

    private func settled(_ rig: Rig, _ event: RelayEvent) async {
        rig.harness.link.emit(event)
        lightMarks += 1
        let marker = channelID(UInt8(0x80 + lightMarks))
        rig.harness.link.emit(.channelFault(.object(["do": .string("channel-fault"), "channel": .bytes(marker)])))
        _ = await channelState(rig.controller, "the event was not handled") { $0.faulted.contains(marker) }
    }

    func testTheLightIsReconnectingFromTheStartOfAConnectionAndGreenAtItsFirstRest() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        let before = await rig.controller.light
        XCTAssertEqual(before, .reconnecting, "no connection yet")
        await rig.controller.launch()
        let started = await rig.controller.light
        XCTAssertEqual(started, .reconnecting)
        let reached = await lightAfter(rig, .dialing, .reached)
        XCTAssertEqual(reached, .reconnecting, "TLS is up, nothing is proven yet")
        let connected = await lightAfter(rig, rest)
        XCTAssertEqual(connected, .connected)
    }

    func testAConnectionThatDropsAtRestShowsReconnectingAtItsNextDialAndGreenAtItsNextRest() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        _ = await lightAfter(rig, rest)
        let dialing = await lightAfter(rig, .dialing)
        XCTAssertEqual(dialing, .reconnecting)
        let again = await lightAfter(rig, .reached, rest)
        XCTAssertEqual(again, .connected)
    }

    func testAnUnreachedConnectionIsRedFromAnyState() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let first = await lightAfter(rig, .dialing, .unreached(otherKey: false))
        XCTAssertEqual(first, .unreached)
        let fromRest = await lightAfter(rig, rest, .unreached(otherKey: false))
        XCTAssertEqual(fromRest, .unreached, "a socket that closes before it was ever ready")
    }

    /// The red stays through the back-off and the next dials, so a relay that keeps failing does not blink red, amber, red.
    func testTheLightNeverShowsReconnectingAfterTheFirstRedWhileTheRelayKeepsFailing() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        var seen: [LinkLight] = []
        for event in [RelayEvent.dialing, .unreached(otherKey: false), .dialing, .unreached(otherKey: false), .dialing, .reached, .unreached(otherKey: false)] {
            seen.append(await lightAfter(rig, event))
        }
        XCTAssertEqual(seen, [.reconnecting, .unreached, .unreached, .unreached, .unreached, .unreached, .unreached])
    }

    func testARelayThatAnswersAndServesNothingKeepsTheLightRedThroughItsNextDials() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        var seen: [LinkLight] = []
        for event in [RelayEvent.dialing, .reached, deliveredRefused(2), .dialing, .reached] {
            seen.append(await lightAfter(rig, event))
        }
        XCTAssertEqual(seen, [.reconnecting, .reconnecting, .unreached, .unreached, .unreached])
        let served = await lightAfter(rig, rest)
        XCTAssertEqual(served, .connected, "the red goes at the rest")
    }

    /// The reading delivers `refused` for the reasons 1, 2, 3 and 5; reason 6 is a `put-back` (`reading.ts`, `#refused`): any delivered `refused` is red.
    func testAnyDeliveredRefusalIsRed() async throws {
        for reason in [1.0, 2, 3, 5] {
            let rig = try rig(keys: true, state: stored(.enrolling)) // not a stage whose device a refusal 1 removes
            await rig.controller.launch()
            let light = await lightAfter(rig, .dialing, .reached, deliveredRefused(reason))
            XCTAssertEqual(light, .unreached, "reason \(reason)")
            await rig.controller.shutdown()
        }
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        let served = await lightAfter(rig, rest)
        XCTAssertEqual(served, .connected)
        let refused = await lightAfter(rig, deliveredRefused(3))
        XCTAssertEqual(refused, .unreached, "a refusal after a rest too")
        await rig.controller.shutdown()
    }

    // MARK: a relay that answers with another key (#309, #310)

    /// The state a recreated relay leaves: the light is red with its own word, and no dial has reached the relay since.
    private func otherKeyRig() async throws -> Rig {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        _ = await lightAfter(rig, .dialing, .unreached(otherKey: true))
        return rig
    }

    func testAnotherKeyIsRedWithItsOwnStateHeldThroughTheBackOffAndClearedAtTheRest() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        var seen: [LinkLight] = []
        for event in [RelayEvent.dialing, .unreached(otherKey: true), .dialing, .unreached(otherKey: true), .dialing] {
            seen.append(await lightAfter(rig, event))
        }
        XCTAssertEqual(seen, [.reconnecting, .otherKey, .otherKey, .otherKey, .otherKey], "held red through the back-off, as `unreached` is")
        let served = await lightAfter(rig, rest)
        XCTAssertEqual(served, .connected, "a delivered rest clears it")
        let again = await lightAfter(rig, .unreached(otherKey: true))
        XCTAssertEqual(again, .otherKey, "from a rest too")
        let corrected = await lightAfter(rig, .dialing, .unreached(otherKey: false))
        XCTAssertEqual(corrected, .unreached, "the next dial that answers nothing corrects it")
        await rig.controller.shutdown()
    }

    func testAnUnreachedWithAnotherKeyRunsEveryPathOfAnUnreached() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        _ = await lightAfter(rig, .dialing, .unreached(otherKey: true))
        let reachable = await rig.controller.reachable
        XCTAssertFalse(reachable, "a first pairing's Cancel answers confirmUnreachable, not waitForAnswer")
        let outcome = await rig.controller.cancel()
        XCTAssertEqual(outcome, .confirmUnreachable)
        let given = await readings(rig.controller, 2)
        XCTAssertEqual(given, [.reset, .unreached], "the reading model lifts the start cover for it, as for any unreached dial")
        await rig.controller.shutdown()
    }

    func testReachableIsPublishedBesideTheLightWithTheStoredRelay() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        let states = rig.controller.relayStates
        await rig.controller.launch()
        let first = await rig.controller.relayState
        XCTAssertEqual(first, RelayState(reachable: true, relay: relay), "the relay the store holds, from launch")
        _ = await lightAfter(rig, .dialing, .unreached(otherKey: true))
        let down = await rig.controller.relayState
        XCTAssertEqual(down, RelayState(reachable: false, relay: relay))
        var newest: RelayState?
        for await state in states where !state.reachable { newest = state; break }
        XCTAssertEqual(newest, down, "yielded on the stream, newest only")
        _ = await lightAfter(rig, .reached)
        let up = await rig.controller.relayState
        XCTAssertTrue(up.reachable)
        await rig.controller.shutdown()
    }

    func testPairAgainFromPairedErasesWhileAnotherKeyAnswers() async throws {
        let rig = try await otherKeyRig()
        let done = await rig.controller.pairAgain()
        XCTAssertTrue(done)
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .unpaired(nil))
        XCTAssertFalse(rig.keys.has("device.sign"))
        XCTAssertFalse(rig.keys.has("device.receive"))
        XCTAssertNil(try rig.pairing.load())
    }

    func testPairAgainFromPairedIsRefusedWhenNoOtherKeyAnswers() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        // Each run goes on from the state the one before left: reconnecting, red with nothing answering, connected, and another key that a pinned dial then follows.
        let runs: [[RelayEvent]] = [[.dialing], [.dialing, .unreached(otherKey: false)], [rest], [.dialing, .unreached(otherKey: true), .dialing, .reached]]
        for events in runs {
            for event in events { _ = await lightAfter(rig, event) }
            let done = await rig.controller.pairAgain()
            XCTAssertFalse(done, "\(events)")
            let phase = await rig.controller.phase
            XCTAssertEqual(phase, .paired, "the phase is left alone")
            XCTAssertTrue(rig.keys.has("device.sign"), "\(events)")
            XCTAssertNotNil(try rig.pairing.load(), "\(events)")
        }
        await rig.controller.shutdown()
    }

    /// A pair again that waits for the gate while the real relay answers erases nothing: the check is made again inside the gate.
    func testPairAgainThatWaitedForTheGateErasesNothingWhenTheRelayAnsweredMeanwhile() async throws {
        let rig = try await otherKeyRig()
        let latch = Latch()
        let holder = Task { await rig.controller.serially { await latch.wait() } }
        try await Task.sleep(for: .milliseconds(100))
        let waiting = Task { await rig.controller.pairAgain() }
        try await Task.sleep(for: .milliseconds(100))
        _ = await lightAfter(rig, .dialing, .reached) // the pinned key answered: reachable, the light still red until a rest
        await latch.open()
        await holder.value
        let done = await waiting.value
        XCTAssertFalse(done)
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .paired)
        XCTAssertTrue(rig.keys.has("device.sign"), "the good pairing is kept")
        XCTAssertNotNil(try rig.pairing.load())
        await rig.controller.shutdown()
    }

    func testARemovedDeviceEndsTheLightAndNoRedFollows() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.emit(deliveredRefused(1))
        _ = await wait(rig.controller, "not removed") { $0 == .removed }
        let light = await rig.controller.light
        XCTAssertEqual(light, .ended)
    }

    func testAPutBackAndAFaultAndAHostFaultAndAStoreFailureEndTheLight() async throws {
        let events: [(String, RelayEvent)] = [
            ("put-back", .delivered([.object(["do": .string("put-back")])])), ("fault", .delivered([.object(["do": .string("fault")])])),
            ("host fault", .faulted("the host faulted")), ("store failure", .storeFailed),
        ]
        for (name, event) in events {
            let rig = try rig(keys: true, state: stored(.paired))
            await rig.controller.launch()
            _ = await lightAfter(rig, rest)
            rig.harness.link.emit(event)
            let deadline = ContinuousClock.now.advanced(by: .seconds(20))
            while await rig.controller.light != .ended, ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(10)) }
            let light = await rig.controller.light
            XCTAssertEqual(light, .ended, name)
            XCTAssertTrue(rig.harness.link.stopped, name)
        }
    }

    func testAnEventOfAnEndedConnectionDoesNotMoveTheLight() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        rig.harness.link.emit(.delivered([.object(["do": .string("put-back")]), .object(["do": .string("rest")])]))
        _ = await wait(rig.controller, "put-back not mapped") { if case .putBack = $0 { return true } else { return false } }
        let light = await rig.controller.light
        XCTAssertEqual(light, .ended, "the rest after the put-back in its batch is not read")
        rig.harness.link.emit(.dialing)
        try await Task.sleep(for: .milliseconds(100))
        let later = await rig.controller.light
        XCTAssertEqual(later, .ended, "nothing of the stopped connection is handled")
    }

    func testAShutdownAndAnEraseEndTheLight() async throws {
        let running = try rig(keys: true, state: stored(.paired))
        await running.controller.launch()
        _ = await lightAfter(running, rest)
        await running.controller.shutdown()
        let down = await running.controller.light
        XCTAssertEqual(down, .ended)
        var joining = stored(.joining)
        (joining.proof, joining.name) = (Data(repeating: 3, count: 64), "this Mac")
        let erased = try rig(keys: true, state: joining)
        await erased.controller.launch()
        let outcome = await erased.controller.cancel()
        XCTAssertEqual(outcome, .erased)
        let light = await erased.controller.light
        XCTAssertEqual(light, .ended)
    }

    /// A retry is a new connection: the light starts again at reconnecting, and what the old link still says is not heard.
    func testANewConnectionAfterAnEndedOneStartsReconnectingAgain() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        rig.harness.link.emit(.faulted("the host faulted"))
        _ = await wait(rig.controller, "no fault") { if case .fault(.failed, _) = $0 { return true } else { return false } }
        let ended = await rig.controller.light
        XCTAssertEqual(ended, .ended)
        let retried = await rig.controller.retry()
        XCTAssertTrue(retried)
        let light = await rig.controller.light
        XCTAssertEqual(light, .reconnecting)
        rig.harness.links[0].emit(rest)
        try await Task.sleep(for: .milliseconds(100))
        let old = await rig.controller.light
        XCTAssertEqual(old, .reconnecting, "the first link's events are no longer heard")
        let served = await lightAfter(rig, rest)
        XCTAssertEqual(served, .connected)
    }

    func testTheLightsStreamGivesTheNewestValueOnly() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        _ = await lightAfter(rig, rest, .dialing, .unreached(otherKey: false))
        var newest: LinkLight?
        for await light in rig.controller.lights { newest = light; break }
        XCTAssertEqual(newest, .unreached, "a stream read late gives the light now, not the road to it")
    }

    func testTheLightsStreamGivesNoValueForALightThatDidNotChange() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let heard = Locked<[LinkLight]>([])
        let lights = rig.controller.lights
        let reader = Task { for await light in lights { heard.set(heard.get() + [light]) } }
        for _ in 1 ... 3 {
            _ = await lightAfter(rig, rest)
            try await Task.sleep(for: .milliseconds(50)) // the reader takes each value before the next
        }
        await rig.controller.shutdown()
        await reader.value
        XCTAssertEqual(heard.get(), [.connected, .ended], "every rest after the first leaves the light as it is: nothing is yielded for it")
    }

    // MARK: the bots' presence (connection lights design 3.4)

    private func present(_ bots: [UInt8]) -> RelayEvent {
        .delivered([.object(["do": .string("present"), "bots": .array(bots.map { .bytes(Data(repeating: $0, count: 32)) })])])
    }

    private func ids(_ bots: UInt8...) -> Set<Data> { Set(bots.map { Data(repeating: $0, count: 32) }) }

    func testPresentIsUnknownUntilTheRelayTellsAndThenHoldsTheNewestSetRaw() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let before = await rig.controller.present
        XCTAssertNil(before)
        _ = await lightAfter(rig, rest)
        let still = await rig.controller.present
        XCTAssertNil(still, "a rest is not a `present`: the set is unknown until the relay answers `watch`")
        _ = await lightAfter(rig, present([1, 2]))
        let first = await rig.controller.present
        XCTAssertEqual(first, ids(1, 2))
        _ = await lightAfter(rig, present([3]))
        let newest = await rig.controller.present
        XCTAssertEqual(newest, ids(3), "the newest set replaces the last, it is not merged")
        _ = await lightAfter(rig, present([]))
        let none = await rig.controller.present
        XCTAssertEqual(none, [], "an empty set is every bot off, not unknown")
    }

    /// A `present` is an answer and goes before the follow's passes (outbox.ts:93-103): the set that names a new bot can arrive before the entry that adds it.
    func testAPresentThatNamesABotBeforeItsEntryIsKeptWhole() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        _ = await lightAfter(rig, rest, present([5]))
        let me = Data(repeating: 9, count: 32), bot = Data(repeating: 5, count: 32)
        let item = { (id: Data, kind: String, position: Double) in
            HostValue.object(["id": .bytes(id), "kind": .string(kind), "active": .bool(true), "short": .string("0505 0505 0505 0505"), "position": .number(position)])
        }
        let log = { (devices: [HostValue]) in
            RelayEvent.devices(.object(["person": .bytes(self.person), "length": .number(Double(devices.count)), "last": .bytes(self.person), "self": .bytes(me), "devices": .array(devices)]))
        }
        _ = await lightAfter(rig, log([item(me, "app", 0)]))
        let before = await rig.controller.present
        XCTAssertEqual(before, [bot], "the set is not filtered by the log read so far")
        _ = await lightAfter(rig, log([item(me, "app", 0), item(bot, "bot", 1)]))
        let after = await rig.controller.present
        XCTAssertEqual(after, [bot])
        let listed = await rig.controller.deviceList.rows.filter { $0.kind == .bot && $0.active }.map(\.id)
        XCTAssertEqual(listed, [bot], "and the entry has landed: the bot is listed, so its light draws online")
    }

    func testPresentGoesBackToUnknownAtEachDialAndAtAStop() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        _ = await lightAfter(rig, rest, present([1]))
        _ = await lightAfter(rig, .dialing)
        let dialed = await rig.controller.present
        XCTAssertNil(dialed, "a new dial asks again")
        _ = await lightAfter(rig, .reached, present([2]))
        _ = await lightAfter(rig, .reached)
        let reached = await rig.controller.present
        XCTAssertEqual(reached, ids(2), "TLS up is not a new connection's start")
        _ = await lightAfter(rig, .unreached(otherKey: false))
        let unreached = await rig.controller.present
        XCTAssertEqual(unreached, ids(2), "the next dial clears it, the unreached event does not")
        await rig.controller.shutdown()
        let stopped = await rig.controller.present
        XCTAssertNil(stopped, "a stop")
    }

    func testAPutBackAndAnEventOfAnEndedConnectionLeavePresentUnknown() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        _ = await lightAfter(rig, rest, present([1]))
        rig.harness.link.emit(.delivered([.object(["do": .string("put-back")]), .object(["do": .string("present"), "bots": .array([.bytes(Data(repeating: 4, count: 32))])])]))
        _ = await wait(rig.controller, "put-back not mapped") { if case .putBack = $0 { return true } else { return false } }
        let after = await rig.controller.present
        XCTAssertNil(after, "the stop cleared it and the `present` after the put-back in its batch is not read")
    }

    func testAPresentWithNoListOrWithItemsThatAreNotIdsKeepsTheLastSetOrSkipsTheItems() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        _ = await lightAfter(rig, rest, present([1]))
        _ = await lightAfter(rig, .delivered([.object(["do": .string("present")])]))
        let kept = await rig.controller.present
        XCTAssertEqual(kept, ids(1), "a view that holds no list says nothing: it is not every bot off")
        _ = await lightAfter(rig, .delivered([.object(["do": .string("present"), "bots": .array([.string("x"), .bytes(Data(repeating: 6, count: 32))])])]))
        let skipped = await rig.controller.present
        XCTAssertEqual(skipped, ids(6))
    }

    func testThePresentsStreamGivesTheNewestValueAndOnlyChanges() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let heard = Locked<[Set<Data>?]>([])
        let stream = rig.controller.presents
        let reader = Task { for await set in stream { heard.set(heard.get() + [set]) } }
        // The stream keeps the newest value only, so each expected value is waited for before the next event: the reader is then parked in `next()`
        // and a value that should not be yielded would reach it before the event after it has been handled.
        func heardCount(_ count: Int) async -> Bool {
            let deadline = ContinuousClock.now.advanced(by: .seconds(20))
            while heard.get().count < count, ContinuousClock.now < deadline { try? await Task.sleep(for: .milliseconds(10)) }
            return heard.get().count >= count
        }
        _ = await lightAfter(rig, present([1]))
        let first = await heardCount(1)
        XCTAssertTrue(first, "the first set is yielded")
        _ = await lightAfter(rig, present([1]))
        _ = await lightAfter(rig, .dialing)
        let second = await heardCount(2)
        XCTAssertTrue(second, "the dial's unknown is yielded")
        await rig.controller.shutdown()
        await reader.value
        XCTAssertEqual(heard.get(), [ids(1), nil], "the second identical set yields nothing; the dial yields unknown; the stop after it changes nothing")
    }

    // MARK: faults, put-back and Pair again

    func testATransientFaultOffersRetryAndNeverPairAgain() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        rig.harness.link.emit(.faulted("the host faulted"))
        _ = await wait(rig.controller, "no fault") { if case .fault(.failed, _) = $0 { return true } else { return false } }
        XCTAssertTrue(rig.harness.link.stopped, "a host fault stops the link")
        let done = await rig.controller.pairAgain()
        XCTAssertFalse(done)
        XCTAssertTrue(rig.keys.has("device.sign"))
        XCTAssertEqual(try rig.pairing.load()?.stage, .enrolling)
        let retried = await rig.controller.retry()
        XCTAssertTrue(retried)
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .enrolling(asksSecret: false), "resumes as the table says")
        XCTAssertEqual(rig.harness.links.count, 2)
        XCTAssertEqual(rig.harness.hostsMade, 2, "the faulted host was dropped")
    }

    func testAStoreAtJoiningResumesTheJoinWithTheProofAlone() async throws {
        var state = stored(.joining)
        (state.proof, state.name) = (Data(repeating: 3, count: 64), "this Mac")
        let rig = try rig(keys: true, state: state)
        await rig.controller.launch()
        guard case .joining(let info) = await rig.controller.phase else { return XCTFail("not joining") }
        XCTAssertFalse(info.waiting)
        XCTAssertEqual(rig.harness.links.count, 1)
        XCTAssertEqual(rig.harness.enrolments.count, 1)
        XCTAssertNil(rig.harness.enrolments[0], "a join carries no enrolment")
        let cancelled = await rig.controller.cancel()
        XCTAssertEqual(cancelled, .erased)
        XCTAssertNil(try rig.pairing.load())
        XCTAssertFalse(rig.keys.has("device.sign"))
    }

    func testAStoreAtJoiningWhoseKeysAreGoneIsKeysMissing() async throws {
        var state = stored(.joining)
        (state.proof, state.name) = (Data(repeating: 3, count: 64), "this Mac")
        let rig = try rig(state: state)
        await rig.controller.launch()
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .keysMissing)
        XCTAssertNotNil(try rig.pairing.load(), "nothing is erased")
    }

    func testALinkFaultOffersPairAgainAndRefusesRetry() async throws {
        for stage in [PairingStage.enrolling, .paired] {
            let rig = try rig(keys: true, state: stored(stage))
            await rig.controller.launch()
            rig.harness.link.emit(.delivered([.object(["do": .string("fault")])]))
            let phase = await wait(rig.controller, "fault not mapped") { if case .linkFaulted = $0 { return true } else { return false } }
            guard case .linkFaulted(let advice) = phase else { return XCTFail("\(phase)") }
            XCTAssertEqual(advice, PairingPhase.linkFaultAdvice)
            XCTAssertTrue(rig.harness.link.stopped)
            let cancelled = await rig.controller.cancel()
            XCTAssertEqual(cancelled, .notCancellable)
            XCTAssertTrue(rig.keys.has("device.sign"))
            XCTAssertNotNil(try rig.pairing.load())
            // The relay's fault would come again from the same link store: retry() is refused, as for a put-back.
            let retried = await rig.controller.retry()
            XCTAssertFalse(retried)
            let done = await rig.controller.pairAgain()
            XCTAssertTrue(done)
            XCTAssertFalse(rig.keys.has("device.sign"))
            XCTAssertNil(try rig.pairing.load())
            let after = await rig.controller.phase
            XCTAssertEqual(after, .unpaired(nil))
        }
    }

    /// SD 5.11: a relay put back leaves its mark in the link store, so a new link delivers it at once and never dials: retry() would loop.
    /// The way out is a new relay (`pardner relay init`) and a new enrolment: pair again erases.
    func testAPutBackOffersPairAgainNotRetryBecauseTheMarkSurvivesInTheStore() async throws {
        for stage in [PairingStage.enrolling, .paired] {
            let rig = try rig(keys: true, state: stored(stage))
            await rig.controller.launch()
            rig.harness.putBackStored = true
            rig.harness.link.emit(.delivered([.object(["do": .string("put-back")])]))
            let phase = await wait(rig.controller, "put-back not mapped") { if case .putBack = $0 { return true } else { return false } }
            guard case .putBack(let advice) = phase else { return XCTFail("\(phase)") }
            XCTAssertTrue(advice.contains("pardner relay init"), advice)
            XCTAssertTrue(rig.harness.link.stopped)
            let cancelled = await rig.controller.cancel()
            XCTAssertEqual(cancelled, .notCancellable)
            let retried = await rig.controller.retry()
            XCTAssertFalse(retried, "a retry would meet the stored mark again")
            XCTAssertEqual(rig.harness.links.count, 1, "nothing was started")
            XCTAssertTrue(rig.keys.has("device.sign"))
            XCTAssertNotNil(try rig.pairing.load())
            try Data("x".utf8).write(to: rig.linkFolder.appendingPathComponent("link.json"))
            let done = await rig.controller.pairAgain()
            XCTAssertTrue(done)
            XCTAssertFalse(rig.keys.has("device.sign"))
            XCTAssertFalse(rig.keys.has("device.receive"))
            XCTAssertFalse(FileManager.default.fileExists(atPath: rig.linkFolder.appendingPathComponent("link.json").path), "the link store goes")
            XCTAssertNil(try rig.pairing.load())
            let after = await rig.controller.phase
            XCTAssertEqual(after, .unpaired(nil))
        }
    }

    /// A launch over a store that carries the put-back mark lands on `putBack` again, so the person never loops through retry.
    func testALaunchOverAStoredPutBackMarkEndsOnPutBack() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        rig.harness.putBackStored = true
        await rig.controller.launch()
        _ = await wait(rig.controller, "put-back not mapped") { if case .putBack = $0 { return true } else { return false } }
        let retried = await rig.controller.retry()
        XCTAssertFalse(retried)
    }

    /// Two retries from one fault with a live link make one launch: the first claims before its first await.
    func testTwoRetriesAtOnceFromAFaultMakeOneLaunch() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        // A pairing store that cannot be written: the first `enrolled` is a fault with the link still live.
        try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: rig.pairingFolder.path)
        addTeardownBlock { try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: rig.pairingFolder.path) }
        rig.harness.link.emit(.enrolled)
        _ = await wait(rig.controller, "no fault") { if case .fault(.failed, _) = $0 { return true } else { return false } }
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: rig.pairingFolder.path)
        let gate = Latch()
        rig.harness.link.stopGate = gate
        let controller = rig.controller
        let (one, two) = (Task { await controller.retry() }, Task { await controller.retry() })
        try await Task.sleep(for: .milliseconds(150))
        await gate.open()
        let results = [await one.value, await two.value]
        XCTAssertEqual(results.filter { $0 }.count, 1, "one retry runs, the other finds one in flight")
        let phase = await rig.controller.phase
        XCTAssertEqual(phase, .enrolling(asksSecret: false))
        XCTAssertEqual(rig.harness.links.count, 2)
        rig.harness.link.emit(.enrolled)
        _ = await wait(rig.controller, "entry 0 not recorded: the state was lost") { $0 == .paired }
    }

    // MARK: launch twice, shutdown during launch

    func testTwoLaunchesAtOnceStartOneConnection() async throws {
        let latch = Latch()
        let rig = try rig(keys: true, state: stored(.enrolling), latch: latch)
        let controller = rig.controller
        let (one, two) = (Task { await controller.launch() }, Task { await controller.launch() })
        try await Task.sleep(for: .milliseconds(100))
        await latch.open()
        await one.value
        await two.value
        XCTAssertEqual(rig.harness.links.count, 1)
        XCTAssertEqual(rig.harness.hostsMade, 1)
    }

    func testAShutdownWhileTheHostIsMadeStartsNoConnection() async throws {
        let latch = Latch()
        let rig = try rig(keys: true, state: stored(.enrolling), latch: latch)
        let controller = rig.controller
        let launching = Task { await controller.launch() }
        try await Task.sleep(for: .milliseconds(100))
        await controller.shutdown()
        await latch.open()
        await launching.value
        XCTAssertTrue(rig.harness.links.isEmpty)
    }

    // MARK: the address and the streams

    func testTheAddressTakesHostPortAndBracketedIPv6Only() throws {
        let key = hex(relayKey)
        for (text, host, port) in [("relay.example:8443", "relay.example", UInt16(8443)), ("10.0.0.5:1", "10.0.0.5", 1), ("[::1]:65535", "::1", 65535), ("localhost:80", "localhost", 80)] {
            let relay = try PairingController.relay(address: text, key: key)
            XCTAssertEqual(relay.host, host); XCTAssertEqual(relay.port, port)
        }
        for text in ["https://h:8443", "wss://h:1", "h:8443/", "h:8443/x", "::1:8443", "fe80::1:8443", "h", "h:0", "h:65536", "h:-1", "h:+1", ":8443", "[::1]", "[::1]8443", "[h]:80", "[::1]:", "h :80", "h..x:80", "-h:80", "h:80:80"] {
            XCTAssertThrowsError(try PairingController.relay(address: text, key: key), text) { XCTAssertEqual($0 as? PairingInputError, .address, text) }
        }
    }

    func testAPhaseStreamKeepsOnlyTheNewest() async throws {
        let rig = try rig()
        await rig.controller.launch()
        try await enrolling(rig)
        var iterator = rig.controller.phases.makeAsyncIterator()
        let first = await iterator.next()
        XCTAssertEqual(first, .enrolling(asksSecret: false), "a late reader gets the state now")
    }

    /// The first `count` readings, or fewer if 20 s pass first.
    private func readings(_ controller: PairingController, _ count: Int) async -> [ReadingEvent] {
        let stream = controller.readings
        let reader = Task {
            var got: [ReadingEvent] = []
            for await event in stream {
                got.append(event)
                if got.count == count { break }
            }
            return got
        }
        let timer = Task { try? await Task.sleep(for: .seconds(20)); reader.cancel() }
        let got = await reader.value
        timer.cancel()
        return got
    }

    func testReadingsCarryEveryDeliveryAndProfileInTheLinksOrderAndNothingElse() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let message = HostValue.object(["do": .string("message"), "position": .number(4)])
        let profile = HostValue.object(["bot": .bytes(Data(repeating: 3, count: 32)), "profile": .null])
        let rest = HostValue.object(["do": .string("rest")])
        rig.harness.link.emit(.delivered([message]))
        rig.harness.link.emit(.reached)
        rig.harness.link.emit(.profile(profile))
        rig.harness.link.emit(.devices(.object(["person": .bytes(person), "length": .number(1), "last": .bytes(person), "self": .bytes(person), "devices": .array([])])))
        rig.harness.link.emit(.delivered([rest]))
        let got = await readings(rig.controller, 4)
        XCTAssertEqual(got, [.reset, .delivered([message]), .profile(profile), .delivered([rest])], "a reach and the devices are not the reading model's")
        await rig.controller.shutdown()
    }

    func testAUsageReachesTheReadingsInTheLinksOrder() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let usage = HostValue.object(["do": .string("usage"), "bot": .bytes(Data(repeating: 3, count: 32)), "usage": .null])
        let message = HostValue.object(["do": .string("message"), "position": .number(4)])
        rig.harness.link.emit(.delivered([message]))
        rig.harness.link.emit(.usage(usage))
        let got = await readings(rig.controller, 3)
        XCTAssertEqual(got, [.reset, .delivered([message]), .usage(usage)])
        await rig.controller.shutdown()
    }

    func testAnArrangementReachesTheReadingsAfterTheResetOfItsConnection() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let first = HostValue.object(["do": .string("arrangement"), "sections": .null, "current": .bool(false), "behind": .bool(false), "notApplied": .bool(false)])
        let second = HostValue.object(["do": .string("arrangement"), "sections": .array([]), "current": .bool(true), "behind": .bool(false), "notApplied": .bool(false)])
        rig.harness.link.emit(.arrangement(first))
        rig.harness.link.emit(.faulted("the host faulted"))
        _ = await wait(rig.controller, "no fault") { if case .fault(.failed, _) = $0 { return true } else { return false } }
        let retried = await rig.controller.retry()
        XCTAssertTrue(retried)
        rig.harness.link.emit(.arrangement(second))
        let got = await readings(rig.controller, 4)
        XCTAssertEqual(got, [.reset, .arrangement(first), .reset, .arrangement(second)], "each connection's arrangement follows its own reset")
        await rig.controller.shutdown()
    }

    func testAProfileWriteReachesTheReadingsAfterTheResetOfItsConnection() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let first = HostValue.object(["do": .string("profile-write"), "current": .bool(false), "behind": .bool(false), "base": .bool(false), "pending": .null, "notApplied": .bool(false)])
        let second = HostValue.object(["do": .string("profile-write"), "current": .bool(true), "behind": .bool(false), "base": .bool(true), "pending": .null, "notApplied": .bool(false)])
        rig.harness.link.emit(.profileWrite(first))
        rig.harness.link.emit(.faulted("the host faulted"))
        _ = await wait(rig.controller, "no fault") { if case .fault(.failed, _) = $0 { return true } else { return false } }
        let retried = await rig.controller.retry()
        XCTAssertTrue(retried)
        rig.harness.link.emit(.profileWrite(second))
        let got = await readings(rig.controller, 4)
        XCTAssertEqual(got, [.reset, .profileWrite(first), .reset, .profileWrite(second)], "each connection's profile-write follows its own reset")
        await rig.controller.shutdown()
    }

    func testAProfileSaveOnTheControllerGoesToTheLinkAndEndsWithNoConnection() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        let none = try await rig.controller.setProfile(ProfilePatch(name: "Ada"))
        XCTAssertEqual(none, .ended, "no connection runs before launch")
        await rig.controller.launch()
        let patch = ProfilePatch(name: "Ada", picture: .remove)
        let outcome = try await rig.controller.setProfile(patch)
        XCTAssertEqual(outcome, rig.harness.link.sendOutcome)
        XCTAssertEqual(rig.harness.link.profiled, [patch])
        await rig.controller.shutdown()
    }

    func testAnActOnTheControllerGoesToTheLinkAndEndsWithNoConnection() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        let none = try await rig.controller.arrange(.removeSection(section: "ab"))
        XCTAssertEqual(none, .ended, "no connection runs before launch")
        await rig.controller.launch()
        let act = SectionAct.moveChannel(channel: Data(repeating: 1, count: 32), section: nil, before: nil)
        let outcome = try await rig.controller.arrange(act)
        XCTAssertEqual(outcome, rig.harness.link.sendOutcome)
        XCTAssertEqual(rig.harness.link.arranged, [act])
        await rig.controller.shutdown()
    }

    func testEveryNewConnectionStartsTheModelAgainBeforeItsFirstDelivery() async throws {
        let rig = try rig(keys: true, state: stored(.paired))
        await rig.controller.launch()
        let first = HostValue.object(["do": .string("message"), "position": .number(0)])
        rig.harness.link.emit(.delivered([first]))
        rig.harness.link.emit(.faulted("the host faulted"))
        _ = await wait(rig.controller, "no fault") { if case .fault(.failed, _) = $0 { return true } else { return false } }
        let retried = await rig.controller.retry()
        XCTAssertTrue(retried)
        XCTAssertEqual(rig.harness.links.count, 2)
        rig.harness.link.emit(.delivered([first])) // the new link reads from position 0 again
        let got = await readings(rig.controller, 4)
        XCTAssertEqual(got, [.reset, .delivered([first]), .reset, .delivered([first])], "rebuilt from empty, never patched over the last connection")
        await rig.controller.shutdown()
    }

    // It proves the erase's reset is there, after what the connection gave; not its place against a `handle` suspended across the
    // erase, which the yields' position before any suspension in `handle` keeps (ledger of the branch, row 3).
    func testAnEraseResetsTheModelAfterWhatItsConnectionGave() async throws {
        let rig = try rig(keys: true, state: stored(.enrolling))
        await rig.controller.launch()
        let message = HostValue.object(["do": .string("message"), "position": .number(0)])
        rig.harness.link.emit(.delivered([message]))
        rig.harness.link.emit(deliveredRefused(2))
        _ = await wait(rig.controller, "no ask") { $0 == .enrolling(asksSecret: true) }
        let outcome = await rig.controller.cancel()
        XCTAssertEqual(outcome, .erased)
        await rig.controller.shutdown()
        let got = await readings(rig.controller, 99) // the stream ends at the shutdown
        XCTAssertEqual(got, [.reset, .delivered([message]), .delivered([.object(["do": .string("refused"), "reason": .number(2)])]), .reset])
    }

    // MARK: the sheet's contract

    func testTheSecondAnswerOfASheetChangesNothing() {
        let gate = SheetGate()
        gate.answer(true)
        gate.answer(false)
        XCTAssertTrue(gate.wait())
    }

    func testTheSecretIsGoneOnceTheSheetIsAnswered() {
        let bytes = [UInt8](repeating: 9, count: 32)
        bytes.withUnsafeBytes { raw in
            let request = RecoverySheetRequest(context: "c", secret: raw, gate: SheetGate())
            XCTAssertEqual(request.withSecret { $0.count }, 32)
            request.answer(false)
            XCTAssertNil(request.withSecret { $0.count })
        }
    }

    /// The view may answer from inside the draw (the last key typed matched while the secret is on screen).
    func testAnsweringFromInsideWithSecretDoesNotDeadlockAndHoldsTheHostThreadUntilTheDrawEnds() {
        let bytes = [UInt8](repeating: 9, count: 32)
        bytes.withUnsafeBytes { raw in
            let gate = SheetGate()
            let request = RecoverySheetRequest(context: "c", secret: raw, gate: gate)
            let released = Locked(false), drawEnded = Locked(false)
            let host = Thread {
                _ = gate.wait()
                released.set(true)
                XCTAssertTrue(drawEnded.get(), "the host thread was released before the draw ended")
            }
            let done = DispatchSemaphore(value: 0)
            host.start()
            let draw = Thread {
                _ = request.withSecret { _ in
                    request.answer(true)
                    Thread.sleep(forTimeInterval: 0.2) // the pointer is still read here
                    drawEnded.set(true)
                }
                done.signal()
            }
            draw.start()
            XCTAssertEqual(done.wait(timeout: .now() + 10), .success, "answer inside withSecret deadlocked")
            let deadline = Date().addingTimeInterval(10)
            while !released.get(), Date() < deadline { Thread.sleep(forTimeInterval: 0.01) }
            XCTAssertTrue(released.get())
        }
    }

    /// Only a backstop: nothing drops a request the controller's phase holds, but one released before any view saw it is a decline.
    func testARequestReleasedUnpresentedIsADeclineBackstop() {
        let bytes = [UInt8](repeating: 9, count: 32)
        bytes.withUnsafeBytes { raw in
            let gate = SheetGate()
            var request: RecoverySheetRequest? = RecoverySheetRequest(context: "c", secret: raw, gate: gate)
            XCTAssertNotNil(request)
            request = nil
            XCTAssertFalse(gate.wait())
        }
    }
}

private final class Locked<T>: @unchecked Sendable {
    private let lock = NSLock()
    private var value: T
    init(_ value: T) { self.value = value }
    func get() -> T { lock.lock(); defer { lock.unlock() }; return value }
    func set(_ new: T) { lock.lock(); value = new; lock.unlock() }
}
