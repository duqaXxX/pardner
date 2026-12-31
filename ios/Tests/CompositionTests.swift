import JavaScriptCore
import XCTest

/// The platform's composition (`src/platform-js/`) over the CryptoKit primitives in a JSContext:
/// the RFC 9180 vector and every vector of the protocol, as on Node (crypto.md 11). The script is
/// built from the repository by `test-support/build-composition.mjs`.
final class CompositionTests: XCTestCase {
    nonisolated(unsafe) private static var script: Result<String, Error>?

    private static func composition() throws -> String {
        if let script { return try script.get() }
        let built = Result { () -> String in
            let out = FileManager.default.temporaryDirectory.appendingPathComponent("pardner-composition-\(UUID().uuidString)")
            try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
            defer { try? FileManager.default.removeItem(at: out) }
            try Repository.runNode([Repository.support + "/build-composition.mjs", Repository.root, out.path])
            return try String(contentsOf: out.appendingPathComponent("composition.js"), encoding: .utf8)
        }
        script = built
        return try built.get()
    }

    private func composed() throws -> (Harness, TestContext) {
        let harness = try Harness()
        let link = harness.context()
        let script = try Self.composition()
        link.run(script + "\nglobalThis.composition = composition;")
        return (harness, link)
    }

    func testTheHpkeVectorOfRFC9180() throws {
        let (harness, link) = try composed()
        defer { withExtendedLifetime(harness) {} }
        let vector = try Repository.text("test/protocol/vectors/hpke-rfc9180.json")
        link.run("""
        var v = (\(vector)).vector, hpke = composition.createHpke(linkHost.crypto), e = v.encryptions[0];
        var recipient = hpke.deriveKeyPair(unhex(v.ikmR)), oneTime = hpke.deriveKeyPair(unhex(v.ikmE));
        var sealed = hpke.sealWith(oneTime, recipient.pk, unhex(v.info), unhex(e.aad), unhex(e.pt));
        """)
        XCTAssertEqual(link.value("[hex(recipient.sk) === v.skRm, hex(recipient.pk) === v.pkRm, hex(oneTime.sk) === v.skEm, hex(oneTime.pk) === v.pkEm]") as? [Bool], [true, true, true, true])
        XCTAssertEqual(link.value("[hex(sealed.enc) === v.enc, hex(sealed.sealed) === e.ct]") as? [Bool], [true, true])
        XCTAssertTrue(link.bool("hex(hpke.open(recipient, unhex(v.enc), unhex(v.info), unhex(e.aad), unhex(e.ct))) === e.pt"))
    }

    /// `hybrid.json` is of the primitives and the hybrid seal's parts, which `Platform` does not reach: its runner is
    /// the one the Node tests use.
    func testTheHybridVectors() throws {
        let (harness, link) = try composed()
        defer { withExtendedLifetime(harness) {} }
        let runner = try Repository.text("test/support/hybrid-vectors.js")
        let file = try Repository.text("test/protocol/vectors/hybrid.json")
        link.run("var failedHybrid = " + runner)
        link.run("var file = JSON.parse(\(quoted(file)))")
        XCTAssertGreaterThan(link.value("file.cases.length") as? Int ?? 0, 20)
        XCTAssertEqual(link.strings("failedHybrid(composition.createHpke(linkHost.crypto), linkHost.crypto, file)"), [])
    }

    func testEveryVectorOfTheProtocol() throws {
        let (harness, link) = try composed()
        defer { withExtendedLifetime(harness) {} }
        link.run("""
        var make = (person) => composition.createPlatform(linkHost.crypto, undefined, undefined, person);
        var secretPlatform = (secret) => make({ show: () => true, enter: () => secret });
        var failures = (file) => { const platform = make(); return Array.from(composition.runVectors(platform, file, platform.importKey, secretPlatform)); };
        """)
        let folder = Repository.root + "/test/protocol/vectors"
        let names = try FileManager.default.contentsOfDirectory(atPath: folder)
            .filter { $0.hasSuffix(".json") && $0 != "hpke-rfc9180.json" && $0 != "utf8.json" && $0 != "hybrid.json" }
        XCTAssertGreaterThan(names.count, 20)
        for name in names.sorted() {
            let file = try String(contentsOfFile: folder + "/" + name, encoding: .utf8)
            link.run("var file = JSON.parse(\(quoted(file)))")
            XCTAssertEqual(link.strings("failures(file)"), [], name)
        }
    }
}
