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
        var signing = e.makeSigning(), agreement = e.makeAgreement();
        var signer = e.publicKey(signing.bytes, "sign"), receiver = e.publicKey(agreement.bytes, "receive");
        var message = ascii("message"), signed = e.sign(signing.bytes, message);
        var peer = c.p256Make(), agreed = e.agree(agreement.bytes, peer.pk);
        var off = peer.pk.slice(); off[64] ^= 1;
        var garbage = ascii("not a blob");
        """)
        XCTAssertTrue(link.bool("e.available()"))
        XCTAssertEqual(link.value("[signing.is, agreement.is, signer.is, receiver.is, signed.is, agreed.is]") as? [String], Array(repeating: "ok", count: 6))
        XCTAssertEqual(link.value("[signer.bytes.length, receiver.bytes.length, signed.bytes.length, agreed.bytes.length]") as? [Int], [65, 65, 64, 32])
        XCTAssertTrue(link.bool("c.p256Verify(signer.bytes, message, signed.bytes)"))
        XCTAssertTrue(link.bool("hex(agreed.bytes) === hex(c.p256Agree(peer.sk, receiver.bytes))"))
        XCTAssertEqual(link.string("e.agree(agreement.bytes, off).is"), "bad-peer")
        // The peer is read before the blob (`keystore.swift`).
        XCTAssertEqual(link.string("e.agree(garbage, off).is"), "bad-peer")
        for call in ["e.publicKey(garbage, 'sign')", "e.sign(garbage, message)", "e.agree(garbage, peer.pk)", "e.publicKey(new Uint8Array(0), 'receive')"] {
            XCTAssertEqual(link.string("\(call).is"), "fault", call)
            XCTAssertFalse(link.string("\(call).message").isEmpty, call)
        }
        XCTAssertEqual(link.string("thrown(() => e.publicKey(signing.bytes, 'other'))"), "Error")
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
