import Foundation
import JavaScriptCore

/// A connection a context holds: its callbacks, and whether the script closed it.
final class DialedSocket {
    let relay: RelaySocket
    let events: JSValue
    var closedByScript = false
    var writes: [Int: JSValue] = [:]

    init(relay: RelaySocket, events: JSValue) {
        self.relay = relay
        self.events = events
    }
}

/// `dial` of `LinkHost`.
enum DialObject {
    static func dial(_ values: Values, _ arguments: Arguments, _ host: ContextHost?) throws -> JSValue {
        let options = try values.record(arguments[0])
        let address = try values.string(options.forProperty("host"))
        let port = try values.double(options.forProperty("port"))
        let label = try values.string(options.forProperty("exporterLabel"))
        let relayLabel = try values.string(options.forProperty("relayExporterLabel"))
        let events = try values.record(arguments[1])
        let failed = values.outcome("failed")
        guard let host = host?.live, let number = Int(exactly: port) else { return failed }
        let id = host.nextId()
        guard let relay = RelaySocket(host: address, port: number, label: label, relayLabel: relayLabel, sink: { [weak host, shell = host.shell] event in
            shell.submit { [weak host] in if let host { deliver(event, to: id, of: host) } }
        }) else { return failed }
        host.sockets[id] = DialedSocket(relay: relay, events: events)
        relay.start()
        return values.outcome("socket", [("socket", socket(values, host, id))])
    }

    private static func deliver(_ event: SocketEvent, to id: Int, of host: ContextHost) {
        guard let socket = host.sockets[id], let context = host.context else { return }
        let values = Values(context: context)
        let call = { (name: String, arguments: [Any]) in
            host.enter { socket.events.invokeMethod(name, withArguments: arguments) }
        }
        if case .closed = event {
            host.sockets[id] = nil
            return call("closed", [])
        }
        if socket.closedByScript { return }
        switch event {
        case .opened(let binding, let relayBinding):
            guard let bytes = try? values.bytes(binding), let relay = try? values.bytes(relayBinding) else { return }
            call("opened", [bytes, relay])
        case .received(let data):
            guard let bytes = try? values.bytes(data) else { return socket.relay.cancel() }
            call("received", [bytes])
            if host.sockets[id] != nil && !socket.closedByScript { socket.relay.receiveNext() }
        case .failed:
            call("failed", [])
        case .closed:
            break
        }
    }

    /// The `RelaySocket` a `dial` answers.
    private static func socket(_ values: Values, _ host: ContextHost, _ id: Int) -> JSValue {
        let object = values.object()
        values.method(object, "send") { [weak host] v, a in
            let bytes = try Data(v.view(a[0]))
            let written = a[1].isUndefined ? nil : try v.function(a[1])
            guard let host = host?.live, let socket = host.sockets[id], !socket.closedByScript else { return v.undefined }
            let write = host.nextId()
            if let written { socket.writes[write] = written }
            socket.relay.send(bytes) { [weak host, shell = host.shell] in
                shell.submit { [weak host] in
                    guard let host, let socket = host.sockets[id], !socket.closedByScript,
                          let written = socket.writes.removeValue(forKey: write) else { return }
                    host.enter { written.call(withArguments: []) }
                }
            }
            return v.undefined
        }
        values.method(object, "close") { [weak host] v, _ in
            if let socket = host?.live?.sockets[id] {
                socket.closedByScript = true
                socket.writes = [:]
                socket.relay.cancel()
            }
            return v.undefined
        }
        return object
    }
}
