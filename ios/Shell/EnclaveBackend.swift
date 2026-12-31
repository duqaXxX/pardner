import CryptoKit
import Foundation
import JavaScriptCore

/// The shape of the Mac's addon (`Addon`): keys made and used where they never leave, as opaque blobs.
protocol EnclaveBackend: Sendable {
    var available: Bool { get }
    func makeAgreement() throws -> Data
    /// A new ML-DSA-65 key.
    func makeMldsa() throws -> Data
    /// A new ML-KEM-768 key.
    func makeMlkem() throws -> Data
    /// 1,952 bytes.
    func mldsaPublic(_ blob: Data) throws -> Data
    /// 1,184 bytes.
    func mlkemPublic(_ blob: Data) throws -> Data
    /// 3,309 bytes, with an empty context.
    func mldsaSign(_ blob: Data, message: Data) throws -> Data
    /// The 32-byte shared secret.
    func mlkemDecapsulate(_ blob: Data, ciphertext: Data) throws -> Data
    /// The 65-byte public key of an agreement key.
    func publicKey(_ blob: Data) throws -> Data
    /// The 32-byte x coordinate; the peer is read before the blob.
    func agree(_ blob: Data, peer: Data) throws -> Data
}

enum EnclaveError: Error {
    case badPeer
    /// A sentence that holds no dump.
    case fault(String)
}

private let failed = "the Secure Enclave key store failed"

/// The Secure Enclave through `desktop/native/keystore.swift`, the Mac's own file.
struct KeystoreEnclave: EnclaveBackend {
    var available: Bool { PKKeyStore.available() }
    func makeAgreement() throws -> Data { try worded { try PKKeyStore.makeAgreement() } }
    func makeMldsa() throws -> Data { try worded { try PKKeyStore.makeMldsa() } }
    func makeMlkem() throws -> Data { try worded { try PKKeyStore.makeMlkem() } }
    func mldsaPublic(_ blob: Data) throws -> Data { try worded { try PKKeyStore.mldsaPublic(blob) } }
    func mlkemPublic(_ blob: Data) throws -> Data { try worded { try PKKeyStore.mlkemPublic(blob) } }
    func mldsaSign(_ blob: Data, message: Data) throws -> Data { try worded { try PKKeyStore.mldsaSign(blob, message: message) } }
    func mlkemDecapsulate(_ blob: Data, ciphertext: Data) throws -> Data { try worded { try PKKeyStore.mlkemDecapsulate(blob, ciphertext: ciphertext) } }
    func publicKey(_ blob: Data) throws -> Data { try worded { try PKKeyStore.publicKey(blob) } }
    func agree(_ blob: Data, peer: Data) throws -> Data { try worded { try PKKeyStore.agree(blob, peer: peer) } }

    private func worded<T>(_ body: () throws -> T) throws -> T {
        do { return try body() } catch {
            let known = error as NSError
            guard known.domain == "PKKeyStore" else { throw EnclaveError.fault(failed) }
            throw known.code == PKError.badPeer ? EnclaveError.badPeer : EnclaveError.fault(known.localizedDescription)
        }
    }
}

/// The Secure Enclave's, or in a Debug build on a Mac or a simulator with none, the software one
/// (design section 8). No build for a device holds the software one.
func systemEnclave() -> any EnclaveBackend {
    #if SOFTWARE_ENCLAVE && (targetEnvironment(simulator) || os(macOS))
    if !SecureEnclave.isAvailable { return SoftwareEnclave() }
    #endif
    return KeystoreEnclave()
}

/// The methods of a script's `enclave` that give bytes: the link's context has all of them
/// (`EnclaveObject`), the notification extension's the two uses of a key.
enum EnclaveMethods {
    /// Defines `object[name]`: `{is:"ok", bytes}`, `{is:"bad-peer"}` or `{is:"fault", message}`; a
    /// fault once `live` says no. `body` reads the arguments, a wrong type throwing whether live or
    /// not, and gives the use of the backend.
    static func give(_ values: Values, _ object: JSValue, _ name: String, live: @escaping () -> Bool,
                     _ body: @escaping (Values, Arguments) throws -> () throws -> Data) {
        values.method(object, name) { v, a in
            let use = try body(v, a)
            guard live() else { return v.outcome("fault", [("message", v.text("the context has ended (ENDED)"))]) }
            var bytes: Data
            do {
                bytes = try use()
            } catch EnclaveError.badPeer {
                return v.outcome("bad-peer")
            } catch EnclaveError.fault(let message) {
                return v.outcome("fault", [("message", v.text(message))])
            } catch {
                return v.outcome("fault", [("message", v.text(failed))])
            }
            defer { bytes.resetBytes(in: bytes.startIndex..<bytes.endIndex) } // an agreed secret is one of these
            return try v.outcome("ok", [("bytes", v.bytes(bytes))])
        }
    }

    /// `publicKey` and `agree` of `backend`.
    static func uses(_ values: Values, _ object: JSValue, _ backend: any EnclaveBackend, live: @escaping () -> Bool) {
        give(values, object, "publicKey", live: live) { v, a in
            let blob = try Data(v.view(a[0]))
            return { try backend.publicKey(blob) }
        }
        give(values, object, "agree", live: live) { v, a in
            let (blob, peer) = (try Data(v.view(a[0])), try Data(v.view(a[1])))
            return { try backend.agree(blob, peer: peer) }
        }
    }
}
