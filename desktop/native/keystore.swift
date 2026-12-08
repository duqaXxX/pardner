// The Secure Enclave keys through CryptoKit, for the Node-API bridge (`bridge.mm`). A key is a blob only this
// Mac's enclave can use; the bridge keeps none. The mechanism is the prototype's (`k-enclave/addon`, measured
// 2026-12-06), with what the Swift app's `SecureEnclaveKeyStore` does and the prototype did not: the access
// control (usable after the first unlock since boot, only on this device, never a prompt: decision D1) and
// the raw signature, r then s.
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

    @objc public static func available() -> Bool { SecureEnclave.isAvailable }

    @objc public static func makeSigning() throws -> Data {
        try guarded { try SecureEnclave.P256.Signing.PrivateKey(accessControl: access()).dataRepresentation }
    }

    @objc public static func makeAgreement() throws -> Data {
        try guarded { try SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: access()).dataRepresentation }
    }

    @objc public static func publicKey(_ blob: Data, receive: Bool) throws -> Data {
        try guarded {
            receive
                ? try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: blob).publicKey.x963Representation
                : try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: blob).publicKey.x963Representation
        }
    }

    /// r then s, 64 bytes (`rawRepresentation`), which `ieee-p1363` reads.
    @objc public static func sign(_ blob: Data, message: Data) throws -> Data {
        try guarded { try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: blob).signature(for: message).rawRepresentation }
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

    /// The same call as the Swift app's: a restored backup must not carry state bound to keys that are not there.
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
