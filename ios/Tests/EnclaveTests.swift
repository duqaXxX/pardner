import CryptoKit
import XCTest

/// `linkHost.enclave`, the shape of the Mac's addon: the Secure Enclave of `keystore.swift`, and the
/// software one the Debug build falls back to where there is none.
final class EnclaveTests: XCTestCase {
    func testTheSoftwareEnclaveHasTheAddonsShape() throws {
        try checkShape(Harness(enclave: SoftwareEnclave()))
    }

    func testTheSecureEnclaveOfTheMacsFile() throws {
        try XCTSkipUnless(SecureEnclave.isAvailable, "this Mac has no Secure Enclave")
        try checkShape(Harness(enclave: KeystoreEnclave()))
    }

    private func checkShape(_ harness: Harness) throws {
        let link = harness.context()
        link.run("""
        var e = linkHost.enclave, c = linkHost.crypto;
        var agreement = e.makeAgreement();
        var receiver = e.publicKey(agreement.bytes);
        var message = ascii("message");
        var peer = c.p256Make(), agreed = e.agree(agreement.bytes, peer.pk);
        var off = peer.pk.slice(); off[64] ^= 1;
        var garbage = ascii("not a blob");
        """)
        XCTAssertTrue(link.bool("e.available()"))
        XCTAssertEqual(link.value("[agreement.is, receiver.is, agreed.is]") as? [String], Array(repeating: "ok", count: 3))
        XCTAssertEqual(link.value("[receiver.bytes.length, agreed.bytes.length]") as? [Int], [65, 32])
        XCTAssertTrue(link.bool("hex(agreed.bytes) === hex(c.p256Agree(peer.sk, receiver.bytes))"))
        XCTAssertEqual(link.string("e.agree(agreement.bytes, off).is"), "bad-peer")
        // The peer is read before the blob (`keystore.swift`).
        XCTAssertEqual(link.string("e.agree(garbage, off).is"), "bad-peer")
        for call in ["e.publicKey(garbage)", "e.agree(garbage, peer.pk)", "e.publicKey(new Uint8Array(0))"] {
            XCTAssertEqual(link.string("\(call).is"), "fault", call)
            XCTAssertFalse(link.string("\(call).message").isEmpty, call)
        }
        checkTheMlKeys(link)
    }

    private func checkTheMlKeys(_ link: TestContext) {
        link.run("""
        var dsa = e.makeMldsa(), kem = e.makeMlkem();
        var dsaKey = e.mldsaPublic(dsa.bytes), kemKey = e.mlkemPublic(kem.bytes);
        var mlSigned = e.mldsaSign(dsa.bytes, message);
        var sent = c.mlkemEncapsulate(kemKey.bytes), opened = e.mlkemDecapsulate(kem.bytes, sent.ciphertext);
        """)
        XCTAssertEqual(link.value("[dsa.is, kem.is, dsaKey.is, kemKey.is, mlSigned.is, opened.is]") as? [String], Array(repeating: "ok", count: 6))
        XCTAssertEqual(link.value("[dsaKey.bytes.length, kemKey.bytes.length, mlSigned.bytes.length, opened.bytes.length]") as? [Int], [1952, 1184, 3309, 32])
        XCTAssertTrue(link.bool("c.mldsaVerify(dsaKey.bytes, message, mlSigned.bytes)"))
        XCTAssertTrue(link.bool("hex(opened.bytes) === hex(sent.shared)"))
        XCTAssertEqual(link.string("e.mlkemDecapsulate(kem.bytes, sent.ciphertext.slice(1)).is"), "fault")
        // CryptoKit ends the process when the enclave's blob of one algorithm is read as another's
        // (`keystore.swift`): every call on a key of another kind answers a fault.
        let p256 = ["agreement.bytes"]
        let none = ["garbage", "new Uint8Array(0)"]
        let calls: [(String, [String])] = [
            ("e.publicKey(%)", ["dsa.bytes", "kem.bytes"]),
            ("e.agree(%, peer.pk)", ["dsa.bytes", "kem.bytes"]),
            ("e.mldsaPublic(%)", p256 + ["kem.bytes"] + none),
            ("e.mldsaSign(%, message)", p256 + ["kem.bytes"] + none),
            ("e.mlkemPublic(%)", p256 + ["dsa.bytes"] + none),
            ("e.mlkemDecapsulate(%, sent.ciphertext)", p256 + ["dsa.bytes"] + none),
        ]
        for (call, blobs) in calls {
            for blob in blobs {
                let made = call.replacingOccurrences(of: "%", with: blob)
                XCTAssertEqual(link.string("\(made).is"), "fault", made)
                XCTAssertFalse(link.string("\(made).message").isEmpty, made)
            }
        }
    }

    func testAFolderIsExcludedFromBackup() throws {
        let harness = try Harness()
        let link = harness.context()
        let folder = harness.path("store é.d")
        try FileManager.default.createDirectory(atPath: folder, withIntermediateDirectories: true)
        XCTAssertEqual(link.string("linkHost.enclave.excludeFromBackup(\(quoted(folder))).is"), "ok")
        XCTAssertEqual(try URL(fileURLWithPath: folder).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
        XCTAssertEqual(link.string("linkHost.enclave.excludeFromBackup(\(quoted(folder + "/absent"))).is"), "fault")
    }
}
