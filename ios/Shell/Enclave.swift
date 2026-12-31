import Foundation
import JavaScriptCore

/// `linkHost.enclave` of the link's context, over the backend of `EnclaveBackend.swift`.
enum EnclaveObject {
    static func make(_ values: Values, _ host: ContextHost) -> JSValue {
        let backend = host.shell.seams.enclave
        let enclave = values.object()
        let live = { [weak host] in host?.live != nil }
        /// A method that gives bytes (`EnclaveMethods.give`).
        func method(_ name: String, _ body: @escaping (Values, Arguments) throws -> () throws -> Data) {
            EnclaveMethods.give(values, enclave, name, live: live, body)
        }
        values.method(enclave, "available") { v, _ in
            v.bool(live() && backend.available)
        }
        method("makeAgreement") { _, _ in { try backend.makeAgreement() } }
        method("makeMldsa") { _, _ in { try backend.makeMldsa() } }
        method("makeMlkem") { _, _ in { try backend.makeMlkem() } }
        method("mldsaPublic") { v, a in
            let blob = try Data(v.view(a[0]))
            return { try backend.mldsaPublic(blob) }
        }
        method("mlkemPublic") { v, a in
            let blob = try Data(v.view(a[0]))
            return { try backend.mlkemPublic(blob) }
        }
        method("mldsaSign") { v, a in
            let (blob, message) = (try Data(v.view(a[0])), try Data(v.view(a[1])))
            return { try backend.mldsaSign(blob, message: message) }
        }
        method("mlkemDecapsulate") { v, a in
            let (blob, ciphertext) = (try Data(v.view(a[0])), try Data(v.view(a[1])))
            return { try backend.mlkemDecapsulate(blob, ciphertext: ciphertext) }
        }
        EnclaveMethods.uses(values, enclave, backend, live: live)
        values.method(enclave, "excludeFromBackup") { [weak host] v, a in
            let path = try v.string(a[0])
            let fault = { (message: String) in v.outcome("fault", [("message", v.text(message))]) }
            guard host?.live != nil else { return fault("the context has ended (ENDED)") }
            do { _ = try PKKeyStore.excludeFromBackup(Data(path.utf8)) } catch { return fault((error as NSError).localizedDescription) }
            return v.outcome("ok")
        }
        return enclave
    }
}
