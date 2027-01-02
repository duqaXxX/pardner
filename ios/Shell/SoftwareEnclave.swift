// The addon's shape over keys in memory, for a simulator or a CI Mac with no Secure Enclave (design
// section 8). A blob holds the private key itself: this file is in no build for a device and in no
// Release build.
#if SOFTWARE_ENCLAVE && (targetEnvironment(simulator) || os(macOS))
import CryptoKit
import Foundation

struct SoftwareEnclave: EnclaveBackend {
    private static let magic = Data("pardner-software-key".utf8)
    private static let mldsaMagic = Data("pardner-software-mldsa".utf8)
    private static let mlkemMagic = Data("pardner-software-mlkem".utf8)

    var available: Bool { true }

    /// The scalar of a P-256 agreement key.
    private func scalar(_ blob: Data) throws -> Data { try held(blob, Self.magic, 32) }

    /// What follows `magic` in a blob of one kind.
    private func held(_ blob: Data, _ magic: Data, _ length: Int) throws -> Data {
        guard blob.count == magic.count + length, blob.starts(with: magic)
        else { throw EnclaveError.fault("the software key store failed (not a key)") }
        return Data(blob.suffix(length))
    }

    private func mldsa(_ blob: Data) throws -> MLDSA65.PrivateKey {
        try MLDSA65.PrivateKey(seedRepresentation: held(blob, Self.mldsaMagic, 32), publicKey: nil)
    }

    private func mlkem(_ blob: Data) throws -> MLKEM768.PrivateKey {
        try MLKEM768.PrivateKey(seedRepresentation: held(blob, Self.mlkemMagic, 64), publicKey: nil)
    }

    func makeMldsa() throws -> Data { try Self.mldsaMagic + MLDSA65.PrivateKey().seedRepresentation }
    func makeMlkem() throws -> Data { try Self.mlkemMagic + MLKEM768.PrivateKey().seedRepresentation }
    func mldsaPublic(_ blob: Data) throws -> Data { try mldsa(blob).publicKey.rawRepresentation }
    func mlkemPublic(_ blob: Data) throws -> Data { try mlkem(blob).publicKey.rawRepresentation }
    func mldsaSign(_ blob: Data, message: Data) throws -> Data { try mldsa(blob).signature(for: message) }

    func mlkemDecapsulate(_ blob: Data, ciphertext: Data) throws -> Data {
        try mlkem(blob).decapsulate(ciphertext).withUnsafeBytes { Data($0) }
    }

    func makeAgreement() throws -> Data { Self.magic + P256.KeyAgreement.PrivateKey().rawRepresentation }

    func publicKey(_ blob: Data) throws -> Data {
        try P256.KeyAgreement.PrivateKey(rawRepresentation: scalar(blob)).publicKey.x963Representation
    }

    func agree(_ blob: Data, peer: Data) throws -> Data {
        guard peer.count == 65, let point = try? P256.KeyAgreement.PublicKey(x963Representation: peer) else { throw EnclaveError.badPeer }
        let secret = try P256.KeyAgreement.PrivateKey(rawRepresentation: scalar(blob)).sharedSecretFromKeyAgreement(with: point)
        return secret.withUnsafeBytes { Data($0) }
    }
}
#endif
