import JavaScriptCore
import XCTest

/// The CryptoKit and Foundation primitives (`src/platform-js/primitives.ts`), through the bridge,
/// against the protocol's vectors read from `test/protocol/vectors/`.
final class PrimitivesTests: XCTestCase {
    private func cases(_ name: String) throws -> [[String: Any]] {
        try XCTUnwrap(Repository.json("test/protocol/vectors/\(name).json")["cases"] as? [[String: Any]])
    }

    func testThePlatformVectorsThatThePrimitivesCover() throws {
        let link = try Harness().context()
        // The texts are read in the context: Foundation's JSON drops a byte order mark that opens a string.
        link.run("var vectors = JSON.parse(\(quoted(try Repository.text("test/protocol/vectors/platform.json")))).cases")
        var ran: [String: Int] = [:]
        for (index, vector) in try cases("platform").enumerated() {
            let name = vector["name"] as! String
            let field = { (key: String) in vector[key] as? String ?? "" }
            // A case that expects a refusal of the composition's own checks runs in CompositionTests.
            if vector["fails"] != nil && !["open-failed", "bad-input"].contains(field("fails")) { continue }
            switch vector["op"] as! String {
            case "sha256":
                XCTAssertEqual(link.string("hex(linkHost.crypto.sha256(unhex('\(field("input"))')))"), field("output"), name)
            case "hkdf":
                XCTAssertEqual(link.string("hex(linkHost.crypto.hkdfSha256(unhex('\(field("ikm"))'), unhex('\(field("info"))'), \(vector["length"] as! Int)))"), field("output"), name)
            case "aes-seal":
                XCTAssertEqual(link.string("hex(linkHost.crypto.aesGcmSeal(unhex('\(field("k"))'), unhex('\(field("nonce"))'), unhex('\(field("aad"))'), unhex('\(field("input"))')))"), field("output"), name)
            case "aes-open":
                let open = "linkHost.crypto.aesGcmOpen(unhex('\(field("k"))'), unhex('\(field("nonce"))'), unhex('\(field("aad"))'), unhex('\(field("input"))'))"
                if vector["fails"] != nil {
                    XCTAssertEqual(link.string("thrown(() => \(open))"), "Error", name)
                } else {
                    XCTAssertEqual(link.string("hex(\(open))"), field("output"), name)
                }
            case "verify":
                XCTAssertEqual(link.bool("linkHost.crypto.p256Verify(unhex('\(field("public"))'), unhex('\(field("message"))'), unhex('\(field("signature"))'))"), vector["valid"] as! Bool, name)
            case "sign-roundtrip":
                XCTAssertTrue(link.bool("(() => { const c = linkHost.crypto, p = c.p256Make(), m = unhex('\(field("message"))'), s = c.p256Sign(p, m); return s.length === 64 && c.p256Verify(p.pk, m, s); })()"), name)
            case "utf8":
                XCTAssertEqual(link.string("hex(linkHost.crypto.utf8Encode(vectors[\(index)].text))"), field("bytes"), name)
                XCTAssertTrue(link.bool("linkHost.crypto.utf8Decode(unhex('\(field("bytes"))')) === vectors[\(index)].text"), name)
            case "utf8-refuses":
                XCTAssertTrue(link.bool("linkHost.crypto.utf8Decode(unhex('\(field("bytes"))')) === undefined"), name)
            default:
                continue
            }
            ran[vector["op"] as! String, default: 0] += 1
        }
        XCTAssertEqual(Set(ran.keys), ["sha256", "hkdf", "aes-seal", "aes-open", "verify", "sign-roundtrip", "utf8", "utf8-refuses"])
    }

    /// `utf8.json`: texts as UTF-16 code units, since a lone surrogate is no JSON string everywhere.
    func testTheUtf8Vector() throws {
        let link = try Harness().context()
        let vectors = try cases("utf8")
        XCTAssertGreaterThan(vectors.count, 8)
        for vector in vectors {
            let name = vector["name"] as! String
            let bytes = vector["bytes"] as! String
            let units = vector["units"] as? [Int]
            if vector["op"] as! String == "encode" {
                XCTAssertEqual(link.string("hex(linkHost.crypto.utf8Encode(String.fromCharCode(...\(units!))))"), bytes, name)
            } else if let units {
                XCTAssertEqual(link.value("Array.from({ length: (t => t.length)(linkHost.crypto.utf8Decode(unhex('\(bytes)'))) }, (_, i) => linkHost.crypto.utf8Decode(unhex('\(bytes)')).charCodeAt(i))") as? [Int], units, name)
            } else {
                XCTAssertTrue(link.bool("linkHost.crypto.utf8Decode(unhex('\(bytes)')) === undefined"), name)
            }
        }
    }

    func testTheScalarsTheCurveTakes() throws {
        let link = try Harness().context()
        link.run("""
        const n = unhex('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
        const at = (last) => { const s = n.slice(); s[31] = last; return s; };
        const one = new Uint8Array(32); one[31] = 1;
        var point = (s) => linkHost.crypto.p256PublicPoint(s);
        events = [new Uint8Array(32), one, at(0x50), n, at(0x52), new Uint8Array(32).fill(255), new Uint8Array(31).fill(1), new Uint8Array(33).fill(1), new Uint8Array(0)].map((s) => { const p = point(s); return p === undefined ? "none" : String(p.length); });
        """)
        XCTAssertEqual(link.strings("events"), ["none", "65", "65", "none", "none", "none", "none", "none", "none"])
    }

    func testAgreementAndThePointCheck() throws {
        let link = try Harness().context()
        link.run("""
        var c = linkHost.crypto; var a = c.p256Make(); var b = c.p256Make();
        var off = a.pk.slice(); off[64] ^= 1;
        """)
        XCTAssertEqual(link.value("[a.sk.length, a.pk.length, a.pk[0]]") as? [Int], [32, 65, 4])
        XCTAssertEqual(link.string("hex(c.p256PublicPoint(a.sk))"), link.string("hex(a.pk)"))
        XCTAssertEqual(link.string("hex(c.p256Agree(a.sk, b.pk))"), link.string("hex(c.p256Agree(b.sk, a.pk))"))
        XCTAssertEqual(link.int("c.p256Agree(a.sk, b.pk).length"), 32)
        XCTAssertEqual(link.value("[c.p256OnCurve(a.pk), c.p256OnCurve(off), c.p256OnCurve(a.pk.subarray(0, 64)), c.p256OnCurve(new Uint8Array(0)), c.p256OnCurve(new Uint8Array(65))]") as? [Bool], [true, false, false, false, false])
        XCTAssertEqual(link.string("thrown(() => c.p256Agree(a.sk, off))"), "Error")
        XCTAssertEqual(link.value("[c.p256Verify(a.pk, new Uint8Array(1), new Uint8Array(63)), c.p256Verify(a.pk, new Uint8Array(1), new Uint8Array(64))]") as? [Bool], [false, false])
    }

    func testTheSizesAreChecked() throws {
        let link = try Harness().context()
        link.run("var c = linkHost.crypto, k = new Uint8Array(32), n = new Uint8Array(12), e = new Uint8Array(0)")
        for call in [
            "c.aesGcmSeal(new Uint8Array(16), n, e, e)",
            "c.aesGcmSeal(k, new Uint8Array(16), e, e)",
            "c.aesGcmOpen(k, n, e, new Uint8Array(15))",
            "c.hkdfSha256(k, e, 0)",
            "c.hkdfSha256(k, e, 8161)",
            "c.p256Sign({ sk: new Uint8Array(32), pk: new Uint8Array(65) }, e)",
        ] {
            XCTAssertEqual(link.string("thrown(() => \(call))"), "Error", call)
        }
        XCTAssertEqual(link.int("c.hkdfSha256(k, e, 8160).length"), 8160)
        XCTAssertEqual(link.int("c.aesGcmSeal(k, n, e, e).length"), 16)
        XCTAssertEqual(link.int("c.aesGcmOpen(k, n, e, c.aesGcmSeal(k, n, e, e)).length"), 0)
        XCTAssertEqual(link.int("c.random(0).length"), 0)
        XCTAssertEqual(link.int("c.hmacSha256(k, e).length"), 32)
    }

    /// CryptoKit of iOS 26.0 traps on an AES-GCM seal or open whose text or authenticated data is
    /// empty and has no address, as an HPKE seal gives it. macOS does not, so the address is checked.
    func testAnEmptyArrayIsViewedAtAnAddress() throws {
        let context = try XCTUnwrap(JSContext())
        let values = Values(context: context)
        defer { values.erase() }
        for script in ["new Uint8Array(0)", "new Uint8Array(8).subarray(8)"] {
            let view = try values.view(XCTUnwrap(context.evaluateScript(script)))
            XCTAssertEqual(view.count, 0, script)
            XCTAssertNotNil(view.baseAddress, script)
        }
    }

    func testNowIsWholeMilliseconds() throws {
        let link = try Harness().context()
        link.run("var a = linkHost.crypto.now(), b = Date.now()")
        XCTAssertTrue(link.bool("Number.isInteger(a) && Math.abs(b - a) < 5000"))
    }

    /// The built-ins shared code takes in place of `Buffer` (interface, section 4).
    func testTheContextHasTheByteBuiltins() throws {
        let link = try Harness().context()
        XCTAssertEqual(link.string("Uint8Array.fromBase64(Uint8Array.fromHex('00ff10').toBase64()).toHex()"), "00ff10")
    }
}
