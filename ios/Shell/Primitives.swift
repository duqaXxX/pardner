// The primitives of the platform's composition (`src/platform-js/primitives.ts`) on CryptoKit and
// Foundation. Nothing here is a cipher or a key exchange of our own (`crypto.md`). Keys are read
// from the context's memory into CryptoKit's own types, which zero themselves, and results are
// written straight into memory the script can zero.
import CryptoKit
import Foundation
import JavaScriptCore
import Security

enum PrimitivesObject {
    /// `crypto` of `LinkHost`. It holds no state and touches no file, so it needs no token.
    static func make(_ values: Values) -> JSValue {
        let crypto = values.object()
        values.method(crypto, "sha256") { v, a in
            try v.bytes(SHA256.hash(data: v.borrow(a[0])))
        }
        values.method(crypto, "sha3_256") { v, a in
            try v.bytes(SHA3_256.hash(data: v.borrow(a[0])))
        }
        values.method(crypto, "hmacSha256") { v, a in
            try v.bytes(HMAC<SHA256>.authenticationCode(for: v.view(a[1]), using: SymmetricKey(data: v.view(a[0]))))
        }
        values.method(crypto, "hkdfSha256") { v, a in
            let length = try v.count(a[2])
            // CryptoKit traps past 8,160.
            guard (1...8160).contains(length) else { throw HostFault("hkdf: a length outside 1 to 8,160") }
            return try v.bytes(HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: v.view(a[0])), salt: Data(), info: v.view(a[1]), outputByteCount: length))
        }
        values.method(crypto, "random") { v, a in
            try v.array(v.count(a[0])) { out in
                guard SecRandomCopyBytes(kSecRandomDefault, out.count, out.baseAddress!) == errSecSuccess else { throw HostFault("random: the system generator failed") }
            }
        }
        values.method(crypto, "p256Make") { v, _ in
            let key = P256.KeyAgreement.PrivateKey()
            var scalar = key.rawRepresentation
            defer { scalar.resetBytes(in: scalar.startIndex..<scalar.endIndex) }
            return try v.object([("sk", v.bytes(scalar)), ("pk", v.bytes(key.publicKey.x963Representation))])
        }
        values.method(crypto, "p256PublicPoint") { v, a in
            let scalar = try v.view(a[0])
            // CryptoKit refuses 0 and n or more; the length is checked first.
            guard scalar.count == 32, let key = try? P256.KeyAgreement.PrivateKey(rawRepresentation: scalar) else { return v.undefined }
            return try v.bytes(key.publicKey.x963Representation)
        }
        values.method(crypto, "p256Agree") { v, a in
            let key = try P256.KeyAgreement.PrivateKey(rawRepresentation: v.view(a[0]))
            let secret = try key.sharedSecretFromKeyAgreement(with: P256.KeyAgreement.PublicKey(x963Representation: point(v.view(a[1]))))
            return try v.bytes(secret)
        }
        values.method(crypto, "p256OnCurve") { v, a in
            let bytes = try v.view(a[0])
            guard let bytes = try? point(bytes) else { return v.bool(false) }
            return v.bool((try? P256.KeyAgreement.PublicKey(x963Representation: bytes)) != nil)
        }
        values.method(crypto, "p256Sign") { v, a in
            let pair = try v.record(a[0])
            let key = try P256.Signing.PrivateKey(rawRepresentation: v.view(pair.forProperty("sk")))
            return try v.bytes(key.signature(for: v.view(a[1])).rawRepresentation) // r then s
        }
        values.method(crypto, "p256Verify") { v, a in
            let key = try P256.Signing.PublicKey(x963Representation: point(v.view(a[0])))
            let signature = try v.view(a[2])
            guard signature.count == 64, let value = try? P256.Signing.ECDSASignature(rawRepresentation: signature) else { return v.bool(false) }
            return v.bool(try key.isValidSignature(value, for: v.view(a[1])))
        }
        // ML-KEM-768 (FIPS 203) and ML-DSA-65 (FIPS 204). A private key crosses as its seed, 64 and 32 bytes;
        // CryptoKit refuses any other length of an ML-DSA seed, a public key or a ciphertext; `mlkem` checks its own seed.
        values.method(crypto, "mlkemPublic") { v, a in
            try v.bytes(mlkem(v.view(a[0])).publicKey.rawRepresentation)
        }
        values.method(crypto, "mlkemEncapsulate") { v, a in
            let made = try MLKEM768.PublicKey(rawRepresentation: v.view(a[0])).encapsulate()
            return try v.object([("shared", v.bytes(made.sharedSecret)), ("ciphertext", v.bytes(made.encapsulated))])
        }
        values.method(crypto, "mlkemDecapsulate") { v, a in
            let key = try mlkem(v.view(a[0]))
            return try v.bytes(key.decapsulate(v.view(a[1])))
        }
        values.method(crypto, "mldsaPublic") { v, a in
            try v.bytes(mldsa(v.view(a[0])).publicKey.rawRepresentation)
        }
        values.method(crypto, "mldsaSign") { v, a in
            let key = try mldsa(v.view(a[0]))
            return try v.bytes(key.signature(for: v.view(a[1]))) // with an empty context
        }
        values.method(crypto, "mldsaVerify") { v, a in
            let key = try MLDSA65.PublicKey(rawRepresentation: v.view(a[0]))
            return try v.bool(key.isValidSignature(v.view(a[2]), for: v.view(a[1])))
        }
        values.method(crypto, "aesGcmSeal") { v, a in
            let (key, nonce) = try aes(v.view(a[0]), v.view(a[1]))
            let aad = try v.view(a[2]) // before the borrow, which no call of JavaScriptCore may follow
            let box = try AES.GCM.seal(v.borrow(a[3]), using: key, nonce: nonce, authenticating: aad)
            // Written where they end up: joined first, the ciphertext would be held once more.
            let (text, tag) = (box.ciphertext, box.tag)
            return try v.array(text.count + tag.count) { out in
                text.withUnsafeBytes { out.copyMemory(from: $0) }
                tag.withUnsafeBytes { UnsafeMutableRawBufferPointer(rebasing: out[text.count...]).copyMemory(from: $0) }
            }
        }
        values.method(crypto, "aesGcmOpen") { v, a in
            let (key, nonce) = try aes(v.view(a[0]), v.view(a[1]))
            let aad = try v.view(a[2])
            let sealed = try v.borrow(a[3])
            guard sealed.count >= 16 else { throw HostFault("aes-256-gcm: no tag") }
            let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: sealed.dropLast(16), tag: sealed.suffix(16))
            var plain = try AES.GCM.open(box, using: key, authenticating: aad)
            defer { plain.resetBytes(in: plain.startIndex..<plain.endIndex) }
            return try v.bytes(plain)
        }
        values.method(crypto, "utf8Encode") { v, a in
            try v.bytes(Data(v.string(a[0]).utf8))
        }
        values.method(crypto, "utf8Decode") { v, a in
            // Not `String(data:encoding:)`, which drops a byte order mark, nor `String(decoding:as:)`,
            // which takes bytes that are not UTF-8.
            guard let text = try String(validating: v.view(a[0]), as: UTF8.self) else { return v.undefined }
            return v.text(text)
        }
        values.method(crypto, "now") { v, _ in
            v.number((Date().timeIntervalSince1970 * 1000).rounded(.down))
        }
        return crypto
    }

    /// The seed of FIPS 203 is 64 bytes. CryptoKit of iOS 26.0 traps on another length, where a later system throws.
    private static func mlkem(_ seed: UnsafeRawBufferPointer) throws -> MLKEM768.PrivateKey {
        guard seed.count == 64 else { throw HostFault("ml-kem-768: a 64-byte seed") }
        return try MLKEM768.PrivateKey(seedRepresentation: seed, publicKey: nil)
    }

    private static func mldsa(_ seed: UnsafeRawBufferPointer) throws -> MLDSA65.PrivateKey {
        try MLDSA65.PrivateKey(seedRepresentation: seed, publicKey: nil)
    }

    /// An uncompressed point: 65 bytes starting with 4.
    private static func point(_ bytes: UnsafeRawBufferPointer) throws -> UnsafeRawBufferPointer {
        guard bytes.count == 65, bytes[0] == 4 else { throw HostFault("not an uncompressed point") }
        return bytes
    }

    /// AES-256 with a 12-byte nonce; CryptoKit would take a 16-byte key as AES-128.
    private static func aes(_ key: UnsafeRawBufferPointer, _ nonce: UnsafeRawBufferPointer) throws -> (SymmetricKey, AES.GCM.Nonce) {
        guard key.count == 32, nonce.count == 12 else { throw HostFault("aes-256-gcm: a 32-byte key and a 12-byte nonce") }
        return (SymmetricKey(data: key), try AES.GCM.Nonce(data: nonce))
    }
}
