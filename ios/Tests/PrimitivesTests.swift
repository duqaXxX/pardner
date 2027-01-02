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

    /// FIPS 202's digests (`node:crypto`), around the sponge's rate of 136 bytes, the last one large
    /// enough to be read where it is.
    func testSha3() throws {
        let link = try Harness().context()
        link.run("var c = linkHost.crypto")
        XCTAssertEqual(link.string("hex(c.sha3_256(ascii('abc')))"), "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532")
        for (length, digest) in [
            (0, "a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a"),
            (1, "3b0c4d506212cd7e7b88bc93b5b1811ab5de6796d2780e9de7378c87fe9a80a6"),
            (135, "62d49b9e0af835cdef6392775ba05f9c5367340e833844b333fafbcfca5c4b1e"),
            (136, "72127102e93af26aa06a3e096a4291d5b42049d61c5479d80540bfe279976545"),
            (137, "0e950fb40ad2cce4fada1ffca194c2081cca0772509209a82c05f9e9f6854dcb"),
            (100_000, "d27cbe6aa4babfcd52e1ab161b9acbc9108447dcbcf9e45667be380f834799f4"),
        ] {
            XCTAssertEqual(link.string("hex(c.sha3_256(new Uint8Array(\(length + 3)).fill(5).subarray(3)))"), digest, "\(length)")
        }
    }

    /// ML-KEM-768 and ML-DSA-65 on CryptoKit are those of Node: the keys of a seed, and what Node sends
    /// to them and signs with them.
    func testTheKeysOfASeedAreNodes() throws {
        let link = try Harness().context()
        link.run("""
        var c = linkHost.crypto, counted = (n) => Uint8Array.from({ length: n }, (_, i) => i);
        var kem = counted(64), dsa = counted(32);
        var ciphertext = Uint8Array.fromBase64(\(quoted(NodeMade.ciphertext)));
        var signature = Uint8Array.fromBase64(\(quoted(NodeMade.signature)));
        """)
        XCTAssertEqual(link.value("[c.mlkemPublic(kem).length, c.mldsaPublic(dsa).length]") as? [Int], [1184, 1952])
        XCTAssertEqual(link.string("hex(c.sha256(c.mlkemPublic(kem)))"), NodeMade.mlkemPublicSHA256)
        XCTAssertEqual(link.string("hex(c.sha256(c.mldsaPublic(dsa)))"), NodeMade.mldsaPublicSHA256)
        XCTAssertEqual(link.string("hex(c.mlkemDecapsulate(kem, ciphertext))"), NodeMade.shared)
        XCTAssertTrue(link.bool("c.mldsaVerify(c.mldsaPublic(dsa), ascii('message'), signature)"))
    }

    func testNodeReadsWhatThePhoneMakes() throws {
        let link = try Harness().context()
        link.run("""
        var c = linkHost.crypto, counted = (n) => Uint8Array.from({ length: n }, (_, i) => i);
        var sent = c.mlkemEncapsulate(c.mlkemPublic(counted(64)));
        var signature = c.mldsaSign(counted(32), ascii('message'));
        """)
        try Repository.runNode(["-e", """
        const { createPrivateKey, createPublicKey, decapsulate, verify } = require("node:crypto");
        const key = (length, asymmetricKeyType) => createPrivateKey({ format: "raw-seed", key: Buffer.from(Array.from({ length }, (_, i) => i)), asymmetricKeyType });
        const [signature, ciphertext, shared] = process.argv.slice(1).map((text) => Buffer.from(text, "base64"));
        if (!verify(null, Buffer.from("message"), createPublicKey(key(32, "ml-dsa-65")), signature)) throw new Error("signature");
        if (!decapsulate(key(64, "ml-kem-768"), ciphertext).equals(shared)) throw new Error("shared secret");
        """, link.string("signature.toBase64()"), link.string("sent.ciphertext.toBase64()"), link.string("sent.shared.toBase64()")])
    }

    func testEncapsulationAndSignature() throws {
        let link = try Harness().context()
        link.run("""
        var c = linkHost.crypto, kem = c.random(64), dsa = c.random(32), message = ascii('message'), e = new Uint8Array(0);
        var key = c.mlkemPublic(kem), sent = c.mlkemEncapsulate(key), again = c.mlkemEncapsulate(key);
        var signer = c.mldsaPublic(dsa), signature = c.mldsaSign(dsa, message);
        var changed = (bytes) => { const out = bytes.slice(); out[0] ^= 1; return out; };
        """)
        XCTAssertEqual(link.value("[sent.shared.length, sent.ciphertext.length, signature.length]") as? [Int], [32, 1088, 3309])
        XCTAssertTrue(link.bool("hex(c.mlkemDecapsulate(kem, sent.ciphertext)) === hex(sent.shared)"))
        XCTAssertFalse(link.bool("hex(sent.ciphertext) === hex(again.ciphertext) || hex(sent.shared) === hex(again.shared)"))
        // A changed ciphertext of the right length opens to another secret (FIPS 203, implicit rejection).
        XCTAssertFalse(link.bool("hex(c.mlkemDecapsulate(kem, changed(sent.ciphertext))) === hex(sent.shared)"))
        XCTAssertEqual(link.value("""
        [c.mldsaVerify(signer, message, signature), c.mldsaVerify(signer, e, c.mldsaSign(dsa, e)),
         c.mldsaVerify(signer, changed(message), signature), c.mldsaVerify(signer, message, changed(signature)),
         c.mldsaVerify(c.mldsaPublic(c.random(32)), message, signature), c.mldsaVerify(signer, message, signature.slice(1)),
         c.mldsaVerify(signer, message, e)]
        """) as? [Bool], [true, true, false, false, false, false, false])
        for call in [
            "c.mlkemPublic(e)", "c.mlkemPublic(new Uint8Array(32))", "c.mlkemPublic(new Uint8Array(65))",
            "c.mldsaPublic(new Uint8Array(31))", "c.mldsaPublic(new Uint8Array(33))", "c.mldsaSign(e, message)",
            "c.mlkemEncapsulate(key.slice(1))", "c.mlkemEncapsulate(new Uint8Array(1184).fill(255))",
            "c.mlkemDecapsulate(kem, sent.ciphertext.slice(1))", "c.mlkemDecapsulate(kem, new Uint8Array(1089))",
            "c.mlkemDecapsulate(kem, e)", "c.mlkemDecapsulate(e, sent.ciphertext)",
            "c.mldsaVerify(signer.slice(1), message, signature)",
        ] {
            XCTAssertEqual(link.string("thrown(() => \(call))"), "Error", call)
        }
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

/// Node 26.15.1 (`node:crypto`), 2026-12-30: the keys of the seeds 0, 1, 2 and on (64 bytes for ML-KEM, 32 for
/// ML-DSA), an encapsulation to the one and an empty-context signature of `message` by the other.
private enum NodeMade {
    static let mlkemPublicSHA256 = "0b7934c83125c788995e2ba6bd761e33046b3e40571be53e023309a29f398cc9"
    static let mldsaPublicSHA256 = "d666806e11cee19a7c989f7445f90dd419cf4d2d51db8c0fdb4c0f0a542238c9"
    static let shared = "7c736bb955a21c8ad73e3e8d6fdd9fc59f448dd7645cf29756f5c794891f127d"
    static let ciphertext = """
    8HEJCoz6oVuqjDvNeA5nz2VPI3DQawI5vKDYWt+/UhcWNFvhDrT3+jRn9B0Mw4D6qVZHKPSHe4/NsY/qffrRecZXyq7QJw7rXxxSZTFvq/y9AGhU6nyo299A
    PxEiARfaTVanfByG1GGETtqwyB+2hjXDtjjUA21PVhjE4K6UvpcXWrwt/FZMAu/7kRVwZDI+VqOKomHLTEKPaV3b7Hpub5+KnKxNGIvPYat+RIKK8hFs6I3s
    Ji3TiJH3Lyvciw71N46zb21Sg86ekHR2XocuBYK4h0ODyNbOBKNuJ0dK6k+rQNceUZNBcUrhMS2PM/3e+0/bEHDGavVwbAdaE24jftm16dO+jp9UXjLY3zUp
    L4YmTtng/luVt05Mu5MqLriBO+NPudVn553HpLIOsPi8gw2j84gQxc+0iujR/tclyAQb6IIAhGZQoz2k4vN3GNDTSif+RnfdP7EL9qpZtf6zTpcg8KOZ+fVE
    XRh9H7T1a4H8Dlr7zIem2ybNWzkB/aaDgREIWyq1tC2WVfgX5y2wc5j3wh9EdiNlhxI7UQmRGzZfKpt4w0Qhg15I+nmdaXkldEvJIoqs72+kksSt5u0Z8P2w
    h0nAYlmzabRQ8XjZhWuC4RFmg80hG2ogKmtMLOTFTq/U9CrE7XM+aNusr6ghfV2ysu6IErItNQS0UR3gfqPh6iox13ipVIv+cykruU/d8ChDwaXzgX/Oa952
    jG1zqmIvH6l6dFilc9pjQG98+8gGg56k3Igmu3L+JEY/VCESI9zq3N2OmY0WY4ZJdpjKdxVXVRKHyxhRXCFOcFasIf2aYqRCzHqzvFH1hjMk7vsZYNswz2Xc
    /yY4pPVJtdLaswULRuuKs0c3S7mVWj6e8LZO/VFUPh8IaxGP5Snu00wQ2ZFJl/5c0uZOpBULBRE1feoZE2KS4DoANc3QRhN+dBXK7U2l4r+JKsD3XYBQxc+h
    VfHk9dAgbsApyBQ0dQrWkX/nP7ZqdcetJZxqW7A5MywTFaCvHesDa+CNvtLBoN2cw+6SufB2zF5vQdqN3IueQ+0sbCsc+8viB+AznlX2b/EfPzxkgo1C9m0b
    yxDOSdKUuOayO8folb8rR5vgL2iuiXva9MTEOPNW1XX7FH5BNd/aFhN1c9klWtqY7wCbGiu70Ouwb7PguZvULA+sBcD37WdIvvE06AdHDYDe4eoI+4OnKjwo
    4hN70mvUK2yccsrTqSpAn98meGmIElkdq/HYmw3I5gj08fqPLjzooILgijkyN4c83q5z7cHTwkKdW6hD6Kz+M3Fq+PRfDvl+/s7iSGC2hMQAUMmR9ip+GfdK
    OklJCpF0u6Djemluch4Ybd0wHKrt022ImUcpCE8J/vPDARD9soaqrVNjnHaGazXhvXceli0OR/ZmcCRzSEOGv4ELHgK5vdqIzSf3dzaRd0sulG8j4xYkZJt4
    1Qf3BeoD3YY=
    """
    static let signature = """
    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
    """
}
