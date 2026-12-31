// The Secure Enclave keys through CryptoKit, for the desktop app's Node-API bridge (`bridge.mm`) and for the
// iPhone app, and the one hash Electron's Node has not. A key is a blob only the enclave of the device that made
// it can use; this file keeps none. The mechanism is the prototype's (`k-enclave/addon`, measured 2026-12-06),
// with what the prototype did not have: the access control (usable after the first unlock since boot, only on this
// device, never a prompt: decision D1) and the raw signature, r then s.
import CryptoKit
import Foundation
import Security

/// An error the bridge throws on: `badPeer` is a point that is not on the curve, everything else a fault, worded
/// by its domain and code (the system's own description prints as a dump).
@objc(PKError) public final class PKError: NSObject {
    @objc public static let badPeer = 1
    @objc public static let fault = 2
}

@objc(PKKeyStore) public final class PKKeyStore: NSObject {
    private static func failure(_ code: Int, _ message: String) -> NSError {
        NSError(domain: "PKKeyStore", code: code, userInfo: [NSLocalizedDescriptionKey: message])
    }

    /// The error as a sentence that holds no dump: a CryptoKit status, else the domain and code.
    private static func fault(_ error: Error) -> NSError {
        let known = error as NSError
        if known.domain == "PKKeyStore" { return known }
        var reason = "\(known.domain) code \(known.code)"
        if case CryptoKitError.underlyingCoreCryptoError(let status) = error { reason = "CryptoKit status \(status)" }
        return failure(PKError.fault, "the Secure Enclave key store failed (\(reason))")
    }

    private static func guarded<T>(_ body: () throws -> T) throws -> T {
        do { return try body() } catch { throw fault(error) }
    }

    private static func access() throws -> SecAccessControl {
        var error: Unmanaged<CFError>?
        guard let control = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, .privateKeyUsage, &error) else {
            throw error.map { $0.takeRetainedValue() as Error } ?? failure(PKError.fault, "the access control cannot be made")
        }
        return control
    }

    // CryptoKit ends the process, with no error to catch, when the enclave's blob of one algorithm is read as
    // another's (measured 2026-12-30, macOS 27.3). The blob of an ML key says which it is, so that only its own
    // calls hand it over, and behind the tag the P-256 calls refuse it with an error.
    private static let mldsaTag = Data("mldsa65:".utf8)
    private static let mlkemTag = Data("mlkem768:".utf8)

    private static func untagged(_ blob: Data, _ tag: Data) throws -> Data {
        guard blob.starts(with: tag) else { throw failure(PKError.fault, "the Secure Enclave key store failed (not a key of this kind)") }
        return Data(blob.dropFirst(tag.count))
    }

    private static func mldsa(_ blob: Data) throws -> SecureEnclave.MLDSA65.PrivateKey {
        try SecureEnclave.MLDSA65.PrivateKey(dataRepresentation: untagged(blob, mldsaTag))
    }

    private static func mlkem(_ blob: Data) throws -> SecureEnclave.MLKEM768.PrivateKey {
        try SecureEnclave.MLKEM768.PrivateKey(dataRepresentation: untagged(blob, mlkemTag))
    }

    @objc public static func available() -> Bool { SecureEnclave.isAvailable }

    @objc public static func makeAgreement() throws -> Data {
        try guarded { try SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: access()).dataRepresentation }
    }

    @objc public static func makeMldsa() throws -> Data {
        try guarded { try mldsaTag + SecureEnclave.MLDSA65.PrivateKey(accessControl: access()).dataRepresentation }
    }

    @objc public static func makeMlkem() throws -> Data {
        try guarded { try mlkemTag + SecureEnclave.MLKEM768.PrivateKey(accessControl: access()).dataRepresentation }
    }

    /// The 1,952-byte ML-DSA-65 public key.
    @objc public static func mldsaPublic(_ blob: Data) throws -> Data {
        try guarded { try mldsa(blob).publicKey.rawRepresentation }
    }

    /// The 1,184-byte ML-KEM-768 encapsulation key.
    @objc public static func mlkemPublic(_ blob: Data) throws -> Data {
        try guarded { try mlkem(blob).publicKey.rawRepresentation }
    }

    /// The 65-byte public key of a P-256 agreement key.
    @objc public static func publicKey(_ blob: Data) throws -> Data {
        try guarded { try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: blob).publicKey.x963Representation }
    }

    /// ML-DSA-65 with an empty context, 3,309 bytes.
    @objc public static func mldsaSign(_ blob: Data, message: Data) throws -> Data {
        try guarded { try mldsa(blob).signature(for: message) }
    }

    /// The 32-byte shared secret; a ciphertext that is not 1,088 bytes is a fault.
    @objc public static func mlkemDecapsulate(_ blob: Data, ciphertext: Data) throws -> Data {
        try guarded {
            let secret = try mlkem(blob).decapsulate(ciphertext)
            return secret.withUnsafeBytes { Data($0) }
        }
    }

    /// SHA3-256, written into the 32 bytes of `out`. The input holds shared secrets (the two-lock seal mixes
    /// them), so it is read where it is and nothing is copied on the way.
    @objc(sha3:count:into:) public static func sha3(_ bytes: UnsafeRawPointer?, count: Int, into out: UnsafeMutableRawPointer) {
        SHA3_256.hash(data: UnsafeRawBufferPointer(start: bytes, count: count)).withUnsafeBytes {
            out.copyMemory(from: $0.baseAddress!, byteCount: $0.count)
        }
    }

    /// The 32-byte x coordinate of the shared point. The peer is read before the blob, so that a point off the
    /// curve is answered as such whatever the blob is.
    @objc public static func agree(_ blob: Data, peer: Data) throws -> Data {
        guard let point = try? P256.KeyAgreement.PublicKey(x963Representation: peer) else {
            throw failure(PKError.badPeer, "the point is not on the curve")
        }
        return try guarded {
            let secret = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: blob).sharedSecretFromKeyAgreement(with: point)
            return secret.withUnsafeBytes { Data($0) }
        }
    }

    /// Kept out of backups: a restored backup must not carry state bound to keys that are not there.
    @objc public static func excludeFromBackup(_ path: Data) throws -> NSNumber {
        try guarded {
            var url = URL(fileURLWithPath: String(decoding: path, as: UTF8.self))
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try url.setResourceValues(values)
            return true
        }
    }
}
