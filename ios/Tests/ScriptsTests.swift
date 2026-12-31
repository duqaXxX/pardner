import CryptoKit
import JavaScriptCore
import XCTest

/// The two scripts a phone runs, built from `app/` by `ios/build-contexts.ts`, over the Swift host
/// objects: the main half forks the link, and the link enters by a text, which makes the keys, writes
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

    func testTheBuiltScriptsStartAndTheLinkEnters() throws {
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

        // A new device's text for a relay at 127.0.0.1:1, all of it made up.
        let text = "AQsxMjcuMC4wLjE6MQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwNHeang"
        main.run("""
        var answer;
        PardnerMain.main.link.enterText({ id: 1, kind: "main", binding: null }, { text: "\(text)", pasted: false })
          .then((value) => { answer = JSON.stringify(value); }, (error) => { answer = String(error); });
        """)
        main.until("exited || answer !== undefined")
        XCTAssertEqual(main.string("answer"), "{}")
        // Nothing listens there: the knock's dial fails, and the phase says so.
        main.until("told.some((m) => m.event === 'link:phase' && (m.payload.unanswered || m.payload.is === 'fault'))")
        XCTAssertEqual(main.strings("[...new Set(told.filter((m) => m.event === 'link:phase').map((m) => m.payload.is))].filter((is) => is !== 'unpaired' && is !== 'starting')"), ["setting-up", "entering"])
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: harness.path("keys")).filter { !$0.hasPrefix(".") }.count, 2)
        XCTAssertFalse(main.bool("exited"))
        XCTAssertEqual(harness.mainFaults.all, [])
        XCTAssertFalse(harness.words.all.contains("call-failed"))
    }
}
