// One connection to a relay over Network.framework (interface 3.4), from `RelayConnection.swift` of
// the old Mac app: TLS 1.3, no check of the certificate, which is a throwaway of the relay's start,
// and the two exporters of this connection: the one that binds a proof to it, and the one the relay's
// signature is over. The link sends nothing until that signature holds (keys design 6).
import Foundation
import Network
import Security

enum SocketEvent: Sendable {
    case opened(Data, Data)
    case received(Data)
    case failed
    case closed
}

enum RelaySocketOptions {
    static func parameters(queue: DispatchQueue) -> NWParameters {
        let tls = NWProtocolTLS.Options()
        let security = tls.securityProtocolOptions
        sec_protocol_options_set_min_tls_protocol_version(security, .TLSv13)
        sec_protocol_options_set_max_tls_protocol_version(security, .TLSv13)
        // No session is resumed, as no dial of Node resumes one.
        sec_protocol_options_set_tls_resumption_enabled(security, false)
        sec_protocol_options_set_verify_block(security, { _, _, complete in complete(true) }, queue)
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
    private let relayLabel: String
    private let sink: @Sendable (SocketEvent) -> Void
    private var ready = false

    /// `nil` for a host or a port no connection can be made of.
    init?(host: String, port: Int, label: String, relayLabel: String, sink: @escaping @Sendable (SocketEvent) -> Void) {
        guard !host.isEmpty, (1...65535).contains(port), let port = NWEndpoint.Port(rawValue: UInt16(port)) else { return nil }
        self.label = label
        self.relayLabel = relayLabel
        self.sink = sink
        connection = NWConnection(
            host: NWEndpoint.Host(host), port: port,
            using: RelaySocketOptions.parameters(queue: queue))
    }

    func start() {
        connection.stateUpdateHandler = { [self] state in
            switch state {
            case .ready:
                guard !ready else { return }
                ready = true
                guard let meta = connection.metadata(definition: NWProtocolTLS.definition) as? NWProtocolTLS.Metadata,
                      let binding = exported(meta, label), let relayBinding = exported(meta, relayLabel)
                else {
                    sink(.failed) // no binding, no proof
                    return connection.cancel()
                }
                sink(.opened(binding, relayBinding))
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

    /// The connection's exporter under `label`, 32 bytes.
    private func exported(_ meta: NWProtocolTLS.Metadata, _ label: String) -> Data? {
        sec_protocol_metadata_create_secret(meta.securityProtocolMetadata, label.utf8.count, label, 32)
            .map { Data($0 as DispatchData) }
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
