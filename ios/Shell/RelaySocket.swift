// One connection to a relay over Network.framework (interface 3.4), from `RelayConnection.swift` of
// the old Mac app: TLS 1.3, the relay's key pinned from the pairing, no chain, name or date check,
// and the exporter that binds a proof to this connection.
import Foundation
import Network
import Security

enum SocketEvent: Sendable {
    case opened(Data)
    case received(Data)
    /// The certificate's key is not the pin; whether a certificate was read.
    case unpinned(read: Bool)
    case failed
    case closed
}

enum RelaySocketOptions {
    /// `unpinned` runs on `queue`, during the handshake, for a certificate whose key is not `pin`.
    static func parameters(pin: Data, queue: DispatchQueue, unpinned: @escaping @Sendable (Bool) -> Void) -> NWParameters {
        let tls = NWProtocolTLS.Options()
        let security = tls.securityProtocolOptions
        sec_protocol_options_set_min_tls_protocol_version(security, .TLSv13)
        sec_protocol_options_set_max_tls_protocol_version(security, .TLSv13)
        // Every connection shows its certificate to the check, as every dial of Node does.
        sec_protocol_options_set_tls_resumption_enabled(security, false)
        sec_protocol_options_set_verify_block(security, { _, trust, complete in
            let chain = SecTrustCopyCertificateChain(sec_trust_copy_ref(trust).takeRetainedValue()) as? [SecCertificate] ?? []
            guard let first = chain.first, let key = SecCertificateCopyKey(first), let raw = SecKeyCopyExternalRepresentation(key, nil) as Data?
            else {
                unpinned(false)
                return complete(false)
            }
            if raw != pin { unpinned(true) }
            complete(raw == pin)
        }, queue)
        let tcp = NWProtocolTCP.Options()
        tcp.enableKeepalive = true
        tcp.keepaliveIdle = 30
        tcp.keepaliveInterval = 1 // with the count, what libuv sets behind Node's `setKeepAlive`
        tcp.keepaliveCount = 10
        let parameters = NWParameters(tls: tls, tcp: tcp)
        parameters.preferNoProxies = true // as Node's `tls.connect`, which reads no system proxy
        return parameters
    }
}

/// The connection and its events, in the order they happened. `closed` comes exactly once, whatever
/// ended it, and never during `cancel()`.
final class RelaySocket: @unchecked Sendable { // sound: the mutable state is the queue's alone
    private let connection: NWConnection
    private let queue = DispatchQueue(label: "pardner.relay-socket")
    private let label: String
    private let sink: @Sendable (SocketEvent) -> Void
    private var ready = false

    /// `nil` for a host or a port no connection can be made of.
    init?(host: String, port: Int, pin: Data, label: String, sink: @escaping @Sendable (SocketEvent) -> Void) {
        guard !host.isEmpty, (1...65535).contains(port), let port = NWEndpoint.Port(rawValue: UInt16(port)) else { return nil }
        self.label = label
        self.sink = sink
        connection = NWConnection(
            host: NWEndpoint.Host(host), port: port,
            using: RelaySocketOptions.parameters(pin: pin, queue: queue) { sink(.unpinned(read: $0)) })
    }

    func start() {
        connection.stateUpdateHandler = { [self] state in
            switch state {
            case .ready:
                guard !ready else { return }
                ready = true
                guard let meta = connection.metadata(definition: NWProtocolTLS.definition) as? NWProtocolTLS.Metadata,
                      let secret = sec_protocol_metadata_create_secret(meta.securityProtocolMetadata, label.utf8.count, label, 32)
                else {
                    sink(.failed) // no binding, no proof
                    return connection.cancel()
                }
                sink(.opened(Data(secret as DispatchData)))
                receive()
            case .waiting, .failed:
                connection.cancel() // a drop: the link dials again itself
            case .cancelled:
                connection.stateUpdateHandler = nil
                sink(.closed)
            default:
                break
            }
        }
        connection.start(queue: queue)
    }

    /// Asked once the previous chunk was handed to the script, so that a slow link holds the relay
    /// back.
    func receiveNext() {
        queue.async { [self] in receive() }
    }

    private func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [self] data, _, isComplete, error in
            if let data, !data.isEmpty { sink(.received(data)) }
            if isComplete || error != nil { return connection.cancel() }
            if data?.isEmpty != false { receive() }
        }
    }

    /// Queued in order. `done(true)` once the stack took the bytes; a failure drops the connection.
    func send(_ data: Data, done: @escaping @Sendable () -> Void) {
        connection.send(content: data, completion: .contentProcessed { [self] error in
            if error != nil { connection.cancel() } else { done() }
        })
    }

    func cancel() { connection.cancel() }
}
