// The addon's shape over keys in memory, for a simulator or a CI Mac with no Secure Enclave (design
// section 8). A blob holds the private key itself: this file is in no build for a device and in no
// Release build.
#if SOFTWARE_ENCLAVE && (targetEnvironment(simulator) || os(macOS))
import CryptoKit
import Foundation

struct SoftwareEnclave: EnclaveBackend {
    private static let magic = Data("pardner-software-key".utf8)

    var available: Bool { true }

    /// The use is not in the blob, as the Secure Enclave's does not hold it either: the key store
    /// keeps it in the file's name.
    private func scalar(_ blob: Data) throws -> Data {
        guard blob.count == Self.magic.count + 32, blob.starts(with: Self.magic)
        else { throw EnclaveError.fault("the software key store failed (not a key)") }
        return Data(blob.suffix(32))
    }

    func makeSigning() throws -> Data { Self.magic + P256.Signing.PrivateKey().rawRepresentation }
    func makeAgreement() throws -> Data { Self.magic + P256.KeyAgreement.PrivateKey().rawRepresentation }

    func publicKey(_ blob: Data, receive: Bool) throws -> Data {
        receive
            ? try P256.KeyAgreement.PrivateKey(rawRepresentation: scalar(blob)).publicKey.x963Representation
            : try P256.Signing.PrivateKey(rawRepresentation: scalar(blob)).publicKey.x963Representation
    }

    func sign(_ blob: Data, message: Data) throws -> Data {
        try P256.Signing.PrivateKey(rawRepresentation: scalar(blob)).signature(for: message).rawRepresentation
    }

    func agree(_ blob: Data, peer: Data) throws -> Data {
        guard peer.count == 65, let point = try? P256.KeyAgreement.PublicKey(x963Representation: peer) else { throw EnclaveError.badPeer }
        let secret = try P256.KeyAgreement.PrivateKey(rawRepresentation: scalar(blob)).sharedSecretFromKeyAgreement(with: point)
        return secret.withUnsafeBytes { Data($0) }
    }
}
#endif
