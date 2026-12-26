import CryptoKit
import JavaScriptCore
import XCTest

/// The two scripts a phone runs, built from `app/` by `ios/build-contexts.ts`, over the Swift host
/// objects: the main half forks the link, and the link starts a join, which makes the keys, writes
/// the stores and dials. A member a script needs and a host object lacks, or gives in another shape,
/// fails here.
final class ScriptsTests: XCTestCase {
    private func built() throws -> ShellScripts {
        let out = FileManager.default.temporaryDirectory.appendingPathComponent("pardner-contexts-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: out) }
        try Repository.runNode([Repository.root + "/ios/build-contexts.ts", out.path])
        let script = { (name: String) in try String(contentsOf: out.appendingPathComponent(name), encoding: .utf8) }
        return ShellScripts(main: try script("main.js"), link: try script("link.js"))
    }

    func testTheBuiltScriptsStartAndTheLinkJoins() throws {
        let scripts = try built()
        // The shell's own main context runs nothing: the test's own takes the script, to be read.
        let harness = try Harness(enclave: SoftwareEnclave(), scripts: ShellScripts(main: "", link: scripts.link))
        let main = harness.context(.main)
        main.run("""
        var told = [], exited = false, fork = mainHost.forkLink;
        mainHost.forkLink = (events) => fork({
          message: (text, beside) => { told.push(JSON.parse(text)); events.message(text, beside); },
          exit: () => { exited = true; events.exit(); },
        });
        """)
        main.run(scripts.main)
        main.until("exited || told.some((m) => m.is === 'ready')")
        XCTAssertFalse(main.bool("exited"), "the link's context failed")

        let relayKey = P256.Signing.PrivateKey().publicKey.x963Representation.map { String(format: "%02x", $0) }.joined()
        main.run("""
        var answer;
        PardnerMain.main.link.join({ id: 1, kind: "main", binding: null }, { address: "127.0.0.1:1", relayKey: "\(relayKey)", person: "\(String(repeating: "9f", count: 32))", name: "Phone" })
          .then((value) => { answer = JSON.stringify(value); }, (error) => { answer = String(error); });
        """)
        main.until("exited || answer !== undefined")
        XCTAssertEqual(main.string("answer"), "{}")
        main.until("told.some((m) => m.event === 'link:phase' && m.payload.is === 'joining')")
        // A connection that cannot start ends in a fault after `joining`: wait for the dial's own outcome.
        main.run("var after = () => told.slice(told.findIndex((m) => m.event === 'link:phase' && m.payload.is === 'joining'));")
        main.until("after().some((m) => m.event === 'link:relay' || m.payload?.is === 'fault')")
        XCTAssertEqual(main.strings("after().filter((m) => m.event === 'link:phase').map((m) => m.payload.is)"), ["joining"])
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: harness.path("keys")).filter { !$0.hasPrefix(".") }.count, 2)
        XCTAssertFalse(main.bool("exited"))
        XCTAssertEqual(harness.mainFaults.all, [])
        XCTAssertFalse(harness.words.all.contains("call-failed"))
    }
}
