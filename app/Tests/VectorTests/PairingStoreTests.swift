// The pairing store (device pairing design 4.1): every stage round-trips, a file that does not read is a fault, a stop
// between the temporary file and the rename leaves the old file, and the folder is checked as the link store's is.
import Foundation
import os
import ProtocolHost
@testable import Relay
import XCTest

final class PairingStoreTests: XCTestCase {
    private let relay = PairingRelay(host: "relay.example", port: 8443, key: Data(repeating: 3, count: 65))
    private let person = Data(repeating: 7, count: 32)

    private func folder() -> URL {
        let folder = TestTemp.base.appendingPathComponent("pardner-pairing-\(UUID().uuidString)")
        addTeardownBlock {
            try? FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: folder.path)
            try? FileManager.default.removeItem(at: folder)
        }
        return folder
    }

    private func entry(_ n: UInt8) -> SignedEntry { SignedEntry(signed: Data(repeating: n, count: 120), sig: Data(repeating: n, count: 64), id: Data(repeating: n, count: 32)) }

    /// Every stage with the fields it holds, and the extras of the paired one.
    private func states() -> [PairingState] {
        let genesis = entry(1)
        var enrolling = PairingState(stage: .enrolling, relay: relay, person: genesis.id) // the person is entry 0's id (design 3.5)
        enrolling.genesis = genesis
        var joining = PairingState(stage: .joining, relay: relay, person: person)
        (joining.proof, joining.name) = (Data(repeating: 5, count: 64), "Carol's Mac mini")
        var paired = PairingState(stage: .paired, relay: relay, person: person)
        paired.pending = entry(2)
        paired.labels = [Data(repeating: 8, count: 32): "Studio", Data(repeating: 9, count: 32): "Laptop"]
        paired.seen = [Data(repeating: 8, count: 32): 1_790_000_000.5]
        paired.removal = PairingRemoval(devices: [Data(repeating: 8, count: 32), Data(repeating: 9, count: 32)], length: 6, left: [Data(repeating: 7, count: 32)])
        let reset = PairingReset(key: Data(repeating: 4, count: 32), keepOthers: true, active: [Data(repeating: 8, count: 32), Data(repeating: 9, count: 32)],
                                 replacement: PairingRecoveryKeys(signing: Data(repeating: 6, count: 65), receiving: Data(repeating: 5, count: 65)),
                                 previous: [Data(repeating: 4, count: 32)])
        var recovering = PairingState(stage: .recovering, relay: relay, person: person)
        (recovering.proof, recovering.recovery) = (Data(repeating: 5, count: 64), PairingRecovery(made: [Data(repeating: 2, count: 32)], reset: reset))
        var recovered = recovering
        (recovered.stage, recovered.proof) = (.recovered, nil)
        var yes = recovering // the answer `Yes`: this device alone
        yes.recovery?.reset = PairingReset(key: reset.key, keepOthers: false, active: [], replacement: nil, previous: [])
        var started = PairingState(stage: .keysMade(.recover), relay: relay, person: person)
        started.recovery = PairingRecovery(made: [Data(repeating: 2, count: 32), Data(repeating: 3, count: 32)])
        return [
            PairingState(stage: .keysMade(.enrol), relay: relay),
            PairingState(stage: .keysMade(.join), relay: relay, person: person),
            enrolling, joining, paired,
            PairingState(stage: .paired, relay: relay, person: person),
            started, recovering, recovered, yes,
        ]
    }

    func testNoFileIsNoPairing() throws {
        XCTAssertNil(try PairingStore(folder: folder()).load())
    }

    func testEveryStageRoundTrips() throws {
        let place = folder()
        for state in states() {
            var store: PairingStore? = try PairingStore(folder: place)
            try store!.write(state)
            store = nil // releases the lock, as the end of the process does
            XCTAssertEqual(try PairingStore(folder: place).load(), state, "\(state.stage)")
        }
    }

    func testAWriteReplacesTheWholeFileAndEraseRemovesIt() throws {
        let store = try PairingStore(folder: folder())
        try store.write(states()[4])
        try store.write(states()[0])
        XCTAssertEqual(try store.load(), states()[0])
        try store.erase()
        XCTAssertNil(try store.load())
        try store.erase() // nothing to remove is not a failure
    }

    func testAStopBetweenTheTemporaryFileAndTheRenameLeavesTheOldFile() throws {
        let place = folder()
        let store = try PairingStore(folder: place)
        try store.write(states()[2])
        // What a crash leaves: a temporary file, half written, beside the file.
        try Data("{\"version\":1,\"sta".utf8).write(to: place.appendingPathComponent("pairing.json.tmp"))
        XCTAssertEqual(try store.load(), states()[2], "the old file is the pairing")
        try store.write(states()[4])
        XCTAssertEqual(try store.load(), states()[4], "the next write goes over the leftover")
        XCTAssertFalse(FileManager.default.fileExists(atPath: place.appendingPathComponent("pairing.json.tmp").path))
    }

    private func fault(_ text: String, file: StaticString = #filePath, line: UInt = #line) throws {
        let place = folder()
        let store = try PairingStore(folder: place)
        try Data(text.utf8).write(to: place.appendingPathComponent("pairing.json"))
        XCTAssertThrowsError(try store.load(), file: file, line: line) { XCTAssertTrue($0 is PairingFault, "\($0)", file: file, line: line) }
    }

    func testAFileThatDoesNotReadIsAFault() throws {
        let good = String(decoding: try PairingStore.encode(states()[4]), as: UTF8.self)
        try fault("")
        try fault("[]")
        try fault("{\"version\":1")
        try fault(good.replacingOccurrences(of: "\"version\":1", with: "\"version\":6"))
        try fault(good.replacingOccurrences(of: "\"stage\":\"paired\"", with: "\"stage\":\"done\""))
        try fault("{\"extra\":1," + good.dropFirst())
        try fault(good.replacingOccurrences(of: "\"port\":8443", with: "\"port\":70000"))
        try fault(good.replacingOccurrences(of: "\"host\":\"relay.example\"", with: "\"host\":\"\""))
        try fault(good.replacingOccurrences(of: String(repeating: "03", count: 65), with: "03"))
        try fault(good.replacingOccurrences(of: String(repeating: "07", count: 32), with: String(repeating: "0G", count: 32)))
    }

    func testAStageThatLacksOrHoldsTheWrongFieldsIsAFault() throws {
        for state in states() {
            var bare = state
            switch state.stage {
            case .keysMade(.enrol): bare.person = person
            case .keysMade(.join): bare.person = nil
            case .enrolling: bare.genesis = nil
            case .joining: bare.name = nil
            case .paired: bare.person = nil
            case .keysMade(.recover): bare.recovery = nil
            case .recovering: bare.proof = nil
            case .recovered: bare.recovery?.reset = nil
            }
            try faultFrom(bare)
        }
        var early = states()[0]
        early.pending = entry(1)
        try faultFrom(early)
        var stray = states()[5]
        stray.genesis = entry(1)
        try faultFrom(stray)
        // A recovery's ids belong to its stages alone, and a reset to `recovering` and `recovered` alone.
        for plain in states()[0..<6] {
            var holding = plain
            holding.recovery = PairingRecovery()
            try faultFrom(holding)
        }
        var started = states()[6]
        started.recovery?.reset = states()[7].recovery?.reset
        try faultFrom(started)
        var kept = states()[8]
        kept.proof = Data(repeating: 5, count: 64)
        try faultFrom(kept)
    }

    private func faultFrom(_ state: PairingState, line: UInt = #line) throws {
        try fault(String(decoding: try PairingStore.encode(state), as: UTF8.self), line: line)
    }

    func testTheFolderIsExcludedFromBackup() throws {
        let place = folder()
        _ = try PairingStore(folder: place)
        XCTAssertEqual(try place.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        let link = folder()
        _ = try LinkStore(folder: link, identity: LinkIdentity(signing: Data([1]), receiving: Data([2]), relay: Data([3])))
        XCTAssertEqual(try link.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true, "the link's folder too")
    }

    func testTheFolderIsCreatedPrivateAndHeldByOneProcess() throws {
        let place = folder()
        let store = try PairingStore(folder: place)
        XCTAssertEqual(try FileManager.default.attributesOfItem(atPath: place.path)[.posixPermissions] as? Int, 0o700)
        XCTAssertThrowsError(try PairingStore(folder: place)) { XCTAssertTrue($0 is StoreBusy) }
        _ = store
    }

    func testAFolderThatIsALinkHasOtherPermissionsOrIsAFileIsRefused() throws {
        let place = folder()
        let target = folder()
        try FileManager.default.createDirectory(at: target, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try FileManager.default.createDirectory(at: place.deletingLastPathComponent(), withIntermediateDirectories: true)
        try FileManager.default.createSymbolicLink(at: place, withDestinationURL: target)
        XCTAssertThrowsError(try PairingStore(folder: place)) { XCTAssertTrue($0 is StoreError, "a symbolic link") }

        let open = folder()
        try FileManager.default.createDirectory(at: open, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o755])
        XCTAssertThrowsError(try PairingStore(folder: open)) { XCTAssertTrue($0 is StoreError, "permissions other than 0700") }

        let file = folder()
        try Data().write(to: file)
        XCTAssertThrowsError(try PairingStore(folder: file)) { XCTAssertTrue($0 is StoreError, "a file") }
    }

    // MARK: what write refuses, what decode refuses, and the lock

    func testAWriteOfAStateTheFileWouldNotReadThrowsAndKeepsTheOldFile() throws {
        let store = try PairingStore(folder: folder())
        let old = states()[4]
        try store.write(old)
        var bad: [(String, PairingState)] = []
        func add(_ what: String, _ stage: PairingState, _ change: (inout PairingState) -> Void) { var s = stage; change(&s); bad.append((what, s)) }
        let all = states()
        add("join without a person", all[1]) { $0.person = nil }
        add("enrol with a person", all[0]) { $0.person = person }
        add("enrolling without a genesis", all[2]) { $0.genesis = nil }
        add("enrolling for another person", all[2]) { $0.person = person }
        add("empty host", all[5]) { $0.relay.host = "" }
        add("port 0", all[5]) { $0.relay.port = 0 }
        add("short relay key", all[5]) { $0.relay.key = Data(count: 64) }
        add("short person", all[5]) { $0.person = Data(count: 31) }
        add("empty name", all[3]) { $0.name = "" }
        add("short id", all[5]) { $0.pending = SignedEntry(signed: Data([1]), sig: Data(count: 64), id: Data(count: 31)) }
        add("empty removal", all[5]) { $0.removal = PairingRemoval(devices: [], length: 3) }
        add("a removal that left twice", all[5]) { $0.removal = PairingRemoval(devices: [Data(count: 32)], length: 3, left: [Data(repeating: 1, count: 32), Data(repeating: 1, count: 32)]) }
        add("a device both in the act and left", all[5]) { $0.removal = PairingRemoval(devices: [Data(count: 32)], length: 3, left: [Data(count: 32)]) }
        add("a short device that left", all[5]) { $0.removal = PairingRemoval(devices: [Data(count: 32)], length: 3, left: [Data(count: 31)]) }
        add("removal length 0", all[5]) { $0.removal = PairingRemoval(devices: [Data(count: 32)], length: 0) }
        add("a time that is not a number", all[5]) { $0.seen = [Data(count: 32): .nan] }
        add("an infinite time", all[5]) { $0.seen = [Data(count: 32): .infinity] }
        add("a negative time", all[5]) { $0.seen = [Data(count: 32): -1] }
        add("an empty label", all[5]) { $0.labels = [Data(count: 32): ""] }
        for (what, state) in bad {
            XCTAssertThrowsError(try store.write(state), what) { XCTAssertTrue($0 is PairingStateRefused, "\(what): \($0)") }
        }
        XCTAssertEqual(try store.load(), old, "the old file stays")
    }

    func testJSONBooleansAreNotNumbers() throws {
        let good = String(decoding: try PairingStore.encode(states()[4]), as: UTF8.self)
        try fault(good.replacingOccurrences(of: "\"version\":1", with: "\"version\":true"))
        try fault(good.replacingOccurrences(of: "\"port\":8443", with: "\"port\":true"))
        try fault(good.replacingOccurrences(of: "\"length\":6", with: "\"length\":true"))
        try fault(good.replacingOccurrences(of: "1790000000.5", with: "true"))
    }

    func testAnIntentBelongsToKeysMadeAlone() throws {
        for state in states() where ![.keysMade(.enrol), .keysMade(.join), .keysMade(.recover)].contains(state.stage) {
            let text = String(decoding: try PairingStore.encode(state), as: UTF8.self)
            try fault("{\"intent\":\"enrol\"," + text.dropFirst())
            try fault("{\"intent\":5," + text.dropFirst())
        }
    }

    /// The ids of keys made in recoveries that stopped must read back as the list they were, and a malformed one is a fault.
    func testARecoveryThatDoesNotReadIsAFault() throws {
        let good = String(decoding: try PairingStore.encode(states()[7]), as: UTF8.self)
        try fault(good.replacingOccurrences(of: String(repeating: "02", count: 32), with: "02"))
        try fault(good.replacingOccurrences(of: "\"keep\":true", with: "\"keep\":1"))
        try fault(good.replacingOccurrences(of: "\"made\":[\"" + String(repeating: "02", count: 32) + "\"]", with: "\"made\":[\"" + String(repeating: "02", count: 32) + "\",\"" + String(repeating: "02", count: 32) + "\"]"))
        try fault(good.replacingOccurrences(of: "\"recovery\":{", with: "\"recovery\":{\"extra\":1,"))
    }

    /// A recovery is version 2, so an app that reads version 1 only calls the file newer and erases nothing (design 4.1); every other state stays version 1.
    func testAFileThatHoldsARecoveryIsVersionTwoAndTheRestStayVersionOne() throws {
        for state in states() {
            let text = String(decoding: try PairingStore.encode(state), as: UTF8.self)
            XCTAssertTrue(text.contains(state.recovery == nil ? "\"version\":1" : "\"version\":2"), "\(state.stage)")
        }
        let recovering = String(decoding: try PairingStore.encode(states()[7]), as: UTF8.self)
        XCTAssertThrowsError(try PairingStore.decode(Data(recovering.replacingOccurrences(of: "\"version\":2", with: "\"version\":1").utf8))) { error in
            XCTAssertEqual((error as? PairingFault)?.isNewerVersion, false, "a recovery in a version 1 file is malformed, not newer")
        }
        XCTAssertThrowsError(try PairingStore.decode(Data(recovering.replacingOccurrences(of: "\"version\":2", with: "\"version\":6").utf8))) { error in
            XCTAssertEqual((error as? PairingFault)?.isNewerVersion, true)
        }
        let plain = String(decoding: try PairingStore.encode(states()[5]), as: UTF8.self)
        XCTAssertEqual(try PairingStore.decode(Data(plain.replacingOccurrences(of: "\"version\":1", with: "\"version\":2").utf8)), states()[5], "version 2 reads a plain state too")
    }

    /// A paired Mac that keeps the name typed at its join is version 3, so a build that does not know the field calls the file newer and erases nothing (design 4.1; names design 4.3).
    func testAPairedFileThatHoldsANameIsVersionThree() throws {
        var named = PairingState(stage: .paired, relay: relay, person: person)
        named.name = "Mac mini"
        let text = String(decoding: try PairingStore.encode(named), as: UTF8.self)
        XCTAssertTrue(text.contains("\"version\":3"))
        XCTAssertEqual(try PairingStore.decode(Data(text.utf8)), named, "every version is read")
        for old in ["1", "2"] {
            XCTAssertThrowsError(try PairingStore.decode(Data(text.replacingOccurrences(of: "\"version\":3", with: "\"version\":\(old)").utf8))) { error in
                XCTAssertEqual((error as? PairingFault)?.isNewerVersion, false, "a name at paired in version \(old) is malformed, not newer")
            }
        }
        XCTAssertThrowsError(try PairingStore.decode(Data(text.replacingOccurrences(of: "\"version\":3", with: "\"version\":6").utf8))) { error in
            XCTAssertEqual((error as? PairingFault)?.isNewerVersion, true)
        }
        let plain = String(decoding: try PairingStore.encode(PairingState(stage: .paired, relay: relay, person: person)), as: UTF8.self)
        XCTAssertTrue(plain.contains("\"version\":1"), "a paired file without a name stays version 1")
        XCTAssertEqual(try PairingStore.decode(Data(plain.replacingOccurrences(of: "\"version\":1", with: "\"version\":3").utf8)).name, nil, "version 3 reads a plain state too")
    }

    /// The name typed at setup is kept through the setup stages in a version 3 file, as the join's is once paired.
    func testTheSetupStagesMayHoldTheTypedNameInAVersionThreeFile() throws {
        for stage in [PairingStage.keysMade(.enrol), .enrolling] {
            var state = states().first { $0.stage == stage }!
            state.name = "Ada Lovelace"
            let text = String(decoding: try PairingStore.encode(state), as: UTF8.self)
            XCTAssertTrue(text.contains("\"version\":3"), "\(stage)")
            XCTAssertEqual(try PairingStore.decode(Data(text.utf8)), state)
            XCTAssertThrowsError(try PairingStore.decode(Data(text.replacingOccurrences(of: "\"version\":3", with: "\"version\":1").utf8))) { error in
                XCTAssertEqual((error as? PairingFault)?.isNewerVersion, false, "a name at \(stage) in version 1 is malformed")
            }
        }
        var join = states().first { $0.stage == .keysMade(.join) }!
        join.name = "Mac"
        XCTAssertThrowsError(try PairingStore.decode(try PairingStore.encode(join)), "a join's keys-made holds no name")
    }

    /// A paired Mac that keeps its own device id, or a recovery's earlier one, is version 4: a build that reads up to 3 calls the file newer and erases nothing.
    func testAFileThatHoldsADeviceIdIsVersionFourAndEveryVersionIsRead() throws {
        let device = Data(repeating: 0x7d, count: 32)
        var paired = PairingState(stage: .paired, relay: relay, person: person)
        paired.device = device
        paired.name = "Mac mini"
        var recovery = states().first { $0.stage == .keysMade(.recover) }!
        recovery.earlier = device
        var kept = PairingState(stage: .paired, relay: relay, person: person)
        kept.earlier = device
        for state in [paired, recovery, kept] {
            let text = String(decoding: try PairingStore.encode(state), as: UTF8.self)
            XCTAssertTrue(text.contains("\"version\":4"), "\(state.stage)")
            XCTAssertEqual(try PairingStore.decode(Data(text.utf8)), state)
            for old in ["1", "2", "3"] {
                XCTAssertThrowsError(try PairingStore.decode(Data(text.replacingOccurrences(of: "\"version\":4", with: "\"version\":\(old)").utf8))) { error in
                    XCTAssertEqual((error as? PairingFault)?.isNewerVersion, false, "a device id in version \(old) is malformed, not newer")
                }
            }
            XCTAssertThrowsError(try PairingStore.decode(Data(text.replacingOccurrences(of: "\"version\":4", with: "\"version\":6").utf8))) { error in
                XCTAssertEqual((error as? PairingFault)?.isNewerVersion, true)
            }
        }
        var named = PairingState(stage: .paired, relay: relay, person: person)
        named.name = "Mac mini"
        XCTAssertTrue(String(decoding: try PairingStore.encode(named), as: UTF8.self).contains("\"version\":3"), "a name alone stays version 3")
        var wrong = states().first { $0.stage == .enrolling }!
        wrong.device = device
        XCTAssertThrowsError(try PairingStore.decode(try PairingStore.encode(wrong)), "a device id belongs to a paired Mac")
        var early = states().first { $0.stage == .enrolling }!
        early.earlier = device
        XCTAssertThrowsError(try PairingStore.decode(try PairingStore.encode(early)), "an earlier device belongs to a recovery or to a paired Mac")
    }

    private let bot = Data(repeating: 0x2b, count: 32)

    /// A file that holds `bots` is version 5, so an app without the field calls it newer and erases nothing (bot display name design 3, round 2 S-A).
    func testAFileThatHoldsBotsIsVersionFiveAndEveryVersionIsRead() throws {
        var paired = PairingState(stage: .paired, relay: relay, person: person)
        paired.device = Data(repeating: 0x7d, count: 32)
        paired.bots = [bot: BotNote(name: "Mini", description: "The Mac mini in the study")]
        let text = String(decoding: try PairingStore.encode(paired), as: UTF8.self)
        XCTAssertTrue(text.contains("\"version\":5"), "a state with a device id and bots writes 5, not 4")
        XCTAssertEqual(try PairingStore.decode(Data(text.utf8)), paired)
        for old in ["1", "2", "3", "4"] {
            XCTAssertThrowsError(try PairingStore.decode(Data(text.replacingOccurrences(of: "\"version\":5", with: "\"version\":\(old)").utf8))) { error in
                XCTAssertEqual((error as? PairingFault)?.isNewerVersion, false, "bots in version \(old) are malformed, not newer")
            }
        }
        XCTAssertThrowsError(try PairingStore.decode(Data(text.replacingOccurrences(of: "\"version\":5", with: "\"version\":6").utf8))) { error in
            XCTAssertEqual((error as? PairingFault)?.isNewerVersion, true)
        }
    }

    /// A version 4 file with `device` and no `bots` is read as before: the device-id check is `< 4`, not `== 4`; and no bots means no field and no new version.
    func testAFileWithoutBotsKeepsItsVersionAndReadsUnderFive() throws {
        var paired = PairingState(stage: .paired, relay: relay, person: person)
        paired.device = Data(repeating: 0x7d, count: 32)
        let text = String(decoding: try PairingStore.encode(paired), as: UTF8.self)
        XCTAssertTrue(text.contains("\"version\":4"))
        XCTAssertFalse(text.contains("bots"), "an empty `bots` is not written")
        XCTAssertEqual(try PairingStore.decode(Data(text.utf8)), paired)
        XCTAssertEqual(try PairingStore.decode(Data(text.replacingOccurrences(of: "\"version\":4", with: "\"version\":5").utf8)), paired, "a version 5 file may hold a device id")
        var entryless = paired
        entryless.bots = [bot: BotNote()]
        XCTAssertFalse(String(decoding: try PairingStore.encode(entryless), as: UTF8.self).contains("bots"), "an entry with neither name nor description is not written")
    }

    /// The decoder reads the shape alone: a name the Edit rule would refuse today (a brand word added later) never makes the store unreadable.
    func testTheDecoderChecksTheShapeOfBotsAlone() throws {
        var paired = PairingState(stage: .paired, relay: relay, person: person)
        paired.bots = [bot: BotNote(name: "Claude Code", description: String(repeating: "x", count: 500))]
        XCTAssertEqual(try PairingStore.decode(try PairingStore.encode(paired)), paired)
        let object = try JSONSerialization.jsonObject(with: try PairingStore.encode(paired)) as! [String: Any]
        let id = StoreDisk.hex(bot)
        func changed(_ bots: Any) throws -> Data {
            var o = object
            o["bots"] = bots
            return try JSONSerialization.data(withJSONObject: o)
        }
        let bads: [Any] = [[String(repeating: "2b", count: 31): ["name": "x"]], [id: ["name": ""]], [id: ["name": 7]], [id: ["nick": "x"]], [id: ["description": ""]], [id: "x"], [String(repeating: "zz", count: 32): ["name": "x"]], [Any]()]
        for bad in bads {
            XCTAssertThrowsError(try PairingStore.decode(try changed(bad)), "\(bad)") { XCTAssertEqual(($0 as? PairingFault)?.isNewerVersion, false) }
        }
        try PairingStore(folder: folder()).write(paired)
    }

    func testEnrollingNamesTheGenesisIdAsThePerson() throws {
        var state = states()[2]
        state.person = person
        try faultFrom(state)
    }

    /// Two writes on one temporary name used to lose one and report both done.
    func testConcurrentWritesAndLoadsAreOneAfterAnother() throws {
        let place = folder()
        let store = try PairingStore(folder: place)
        let all = states()
        try store.write(all[0])
        let failures = OSAllocatedUnfairLock(initialState: [String]())
        let group = DispatchGroup()
        for i in 0..<64 {
            group.enter()
            DispatchQueue.global().async {
                defer { group.leave() }
                do {
                    if i % 4 == 3 { _ = try store.load() } else { try store.write(all[i % all.count]) }
                } catch { failures.withLock { $0.append("\(i): \(error)") } }
            }
        }
        group.wait()
        XCTAssertEqual(failures.withLock { $0 }, [], "no call fails")
        XCTAssertTrue(all.contains(try store.load()!), "the file decodes to one of the states written")
        XCTAssertFalse(FileManager.default.fileExists(atPath: place.appendingPathComponent("pairing.json.tmp").path))
    }

    // MARK: the avatars (bot avatar design 2)

    private func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }
    private func mode(_ url: URL) throws -> Int { try XCTUnwrap(FileManager.default.attributesOfItem(atPath: url.path)[.posixPermissions] as? Int) }

    func testAnAvatarIsKeptByBotInAFilePerBotAndReadBack() throws {
        let place = folder()
        let store = try PairingStore(folder: place)
        XCTAssertEqual(store.avatars(), [:], "no folder, no avatar")
        let other = Data(repeating: 0x2c, count: 32)
        try store.setAvatar(Data([1, 2, 3]), bot: bot)
        try store.setAvatar(Data([4, 5]), bot: other)
        XCTAssertEqual(store.avatars(), [bot: Data([1, 2, 3]), other: Data([4, 5])])
        try store.setAvatar(Data([9]), bot: bot)
        XCTAssertEqual(store.avatars()[bot], Data([9]), "the second replaces the first")
        let avatars = place.appendingPathComponent("avatars")
        XCTAssertEqual(try mode(avatars), 0o700, "its own folder is made 0700")
        XCTAssertEqual(try mode(avatars.appendingPathComponent("\(hex(bot)).png")), 0o600)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: avatars.path).count, 2, "no temporary file stays")
    }

    func testAnAvatarIsRemovedWithNilAndRemovingOneThatIsNotThereIsNoFailure() throws {
        let store = try PairingStore(folder: folder())
        try store.setAvatar(nil, bot: bot) // no folder at all
        try store.setAvatar(Data([1]), bot: bot)
        try store.setAvatar(nil, bot: bot)
        XCTAssertEqual(store.avatars(), [:])
        try store.setAvatar(nil, bot: bot)
    }

    /// Round 1 M6: a file that gives more than 1 MiB is skipped, one of exactly 1 MiB is read whole; a name that is not 64 hex digits and `.png` is skipped.
    func testTheReadSkipsWhatIsNoAvatarOfOurs() throws {
        let place = folder()
        let store = try PairingStore(folder: place)
        try store.setAvatar(Data([1]), bot: bot)
        let avatars = place.appendingPathComponent("avatars")
        let limit = 1 << 20
        let exact = Data(repeating: 7, count: limit)
        let big = Data(repeating: 8, count: limit + 1)
        let (exactBot, bigBot) = (Data(repeating: 0x31, count: 32), Data(repeating: 0x32, count: 32))
        try exact.write(to: avatars.appendingPathComponent("\(hex(exactBot)).png"))
        try big.write(to: avatars.appendingPathComponent("\(hex(bigBot)).png"))
        for name in ["\(hex(bot)).jpg", "\(hex(bot).uppercased()).png", "\(hex(bot).dropLast(2)).png", "notes.png", "\(hex(bot)).png.tmp", ".png"] {
            try Data([1]).write(to: avatars.appendingPathComponent(name))
        }
        XCTAssertEqual(store.avatars(), [bot: Data([1]), exactBot: exact], "1 MiB is read, 1 MiB and a byte is skipped, a stray name is skipped")
    }

    func testAnAvatarTheStoreCouldNotReadBackIsRefusedAtTheWrite() throws {
        let store = try PairingStore(folder: folder())
        XCTAssertThrowsError(try store.setAvatar(Data(repeating: 1, count: (1 << 20) + 1), bot: bot), "avatars() would skip it")
        XCTAssertThrowsError(try store.setAvatar(Data([1]), bot: Data(repeating: 1, count: 16)), "an id of another length would name no file the read accepts")
        XCTAssertNoThrow(try store.setAvatar(Data(repeating: 1, count: 1 << 20), bot: bot))
        XCTAssertEqual(store.avatars()[bot]?.count, 1 << 20)
    }

    func testEraseAvatarsRemovesTheFolderAndLeavesThePairingFile() throws {
        let place = folder()
        let store = try PairingStore(folder: place)
        try store.write(PairingState(stage: .paired, relay: relay, person: person))
        try store.eraseAvatars() // none yet
        try store.setAvatar(Data([1]), bot: bot)
        try store.eraseAvatars()
        XCTAssertFalse(FileManager.default.fileExists(atPath: place.appendingPathComponent("avatars").path))
        XCTAssertEqual(store.avatars(), [:])
        XCTAssertNotNil(try store.load(), "the pairing file is the pairing's own")
        try store.setAvatar(Data([2]), bot: bot)
        XCTAssertEqual(store.avatars(), [bot: Data([2])], "the folder is made again")
    }

    func testAnAvatarsFolderThatIsNoFolderOfOursRefusesTheWrite() throws {
        let place = folder()
        let store = try PairingStore(folder: place)
        try Data([1]).write(to: place.appendingPathComponent("avatars")) // a file where the folder goes
        XCTAssertThrowsError(try store.setAvatar(Data([1]), bot: bot))
        XCTAssertEqual(store.avatars(), [:])
        try FileManager.default.removeItem(at: place.appendingPathComponent("avatars"))
        try FileManager.default.createDirectory(at: place.appendingPathComponent("avatars"), withIntermediateDirectories: false, attributes: [.posixPermissions: 0o755])
        XCTAssertThrowsError(try store.setAvatar(Data([1]), bot: bot), "a folder with other permissions is refused as the store's own is")
    }
}
